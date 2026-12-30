import { AsyncLocalStorage } from "node:async_hooks";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import postgres, { type TransactionSql } from "postgres";
import type { AdapterPayload } from "oidc-provider";

export const readScope = "kimjipsa:read";
export const connectionLifetime = 90 * 86400;
export const oauthMount = "/api/mcp-oauth";
export const interactionPath = oauthMount + "/interaction";
export const oauthIssuerPath =
  "/.well-known/oauth-authorization-server" + oauthMount;
export const resourceMetadataPath =
  "/.well-known/oauth-protected-resource/api/mcp";

export function oauthEnabled() {
  return process.env.MCP_OAUTH_ENABLED === "true";
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("MCP OAuth configuration is incomplete");
  return value;
}

export function oauthOrigin() {
  const origin = new URL(required("MCP_OAUTH_ORIGIN"));
  if (
    origin.protocol !== "https:" ||
    origin.origin !== origin.href.slice(0, -1)
  )
    throw new Error("Invalid MCP OAuth origin");
  return origin.origin;
}

export function oauthUsers() {
  const users = required("MCP_OAUTH_USERS").split(",");
  if (
    new Set(users).size !== 2 ||
    users.length !== 2 ||
    users.some(
      (id) => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id),
    )
  )
    throw new Error("Invalid MCP OAuth user list");
  return users;
}

let pool: ReturnType<typeof postgres> | undefined;
const current = new AsyncLocalStorage<TransactionSql>();
function connectionPool() {
  if (pool) return pool;
  const connection = new URL(required("MCP_OAUTH_DATABASE_URL"));
  if (
    !/^kimjipsa_mcp_oauth(?:\.[a-z0-9]+)?$/.test(
      decodeURIComponent(connection.username),
    )
  )
    throw new Error("Invalid MCP database login");
  return (pool = postgres(connection.toString(), {
    ssl: { ca: required("MCP_OAUTH_DATABASE_CA"), rejectUnauthorized: true },
    max: 2,
    prepare: false,
    connect_timeout: 5,
    idle_timeout: 20,
    connection: { statement_timeout: 5000, lock_timeout: 3000 },
    onnotice() {},
  }));
}

export function database(): ReturnType<typeof postgres> {
  // postgres.js reserves the same callable SQL tag in a transaction; its Omit type drops the signatures.
  return (
    (current.getStore() as ReturnType<typeof postgres> | undefined) ??
    connectionPool()
  );
}

export async function atomic<T>(work: () => Promise<T>): Promise<T> {
  if (current.getStore()) return work();
  const sql = connectionPool();
  let result: T | undefined;
  await sql.begin(async (tx) => {
    // Two users share one lock so replay, grant revocation and token rotation serialize.
    result = await current.run(tx, async () => {
      await database()`select pg_advisory_xact_lock(186072421, 4121606)`;
      return work();
    });
  });
  return result as T;
}

export async function withDatabaseSavepoint<T>(work: () => Promise<T>) {
  const transaction = current.getStore();
  return transaction
    ? transaction.savepoint((savepoint) => current.run(savepoint, work))
    : work();
}

function encryptionKey() {
  const key = Buffer.from(required("MCP_OAUTH_STORAGE_KEY"), "base64");
  if (key.length !== 32) throw new Error("Invalid MCP OAuth storage key");
  return key;
}

function digest(id: string) {
  return createHash("sha256").update(id).digest("hex");
}

function seal(payload: AdapterPayload, context: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([
    nonce,
    cipher.update(JSON.stringify(payload)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

function unseal(payload: Buffer, context: string): AdapterPayload {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    payload.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(payload.subarray(-16));
  return JSON.parse(
    Buffer.concat([
      decipher.update(payload.subarray(12, -16)),
      decipher.final(),
    ]).toString(),
  );
}

export class OAuthAdapter {
  constructor(private model: string) {}
  async upsert(id: string, payload: AdapterPayload, ttl?: number) {
    if (this.model === "Client") {
      await database()`delete from mcp_oauth_private.artifacts
        where model = 'Client' and expires_at <= now()`;
      ttl = 2 * connectionLifetime;
    }
    const key = digest(id);
    const data = seal(payload, this.model + ":" + key);
    await database()`insert into mcp_oauth_private.artifacts
      (model, id, data, grant_id, uid, expires_at)
      values (${this.model}, ${key}, ${data}, ${payload.grantId ?? null},
        ${payload.uid ? digest(payload.uid) : null}, now() + ${ttl ?? connectionLifetime} * interval '1 second')
      on conflict (model, id) do update set data = excluded.data, grant_id = excluded.grant_id,
        uid = excluded.uid, expires_at = excluded.expires_at, consumed_at = null`;
  }
  private async lookup(key: string, byUid = false) {
    const sql = database();
    const selector = byUid ? sql`uid = ${key}` : sql`id = ${key}`;
    const [row] = await sql<
      { id: string; data: Buffer; consumed_at: number | null }[]
    >`
      select id, data, consumed_at from mcp_oauth_private.artifacts
      where model = ${this.model} and ${selector} and expires_at > now() limit 1`;
    if (!row) return undefined;
    const context = this.model + ":" + row.id;
    const payload = unseal(row.data, context);
    if (this.model === "Client" && typeof payload.scope === "string") {
      // Persist the read-only registration shape so an older deployment can load it.
      const scope = payload.scope
        .split(/ +/)
        .filter((value) => value === readScope || value === "offline_access")
        .join(" ");
      if (scope !== payload.scope) {
        payload.scope = scope;
        await sql`update mcp_oauth_private.artifacts set data = ${seal(payload, context)}
          where model = 'Client' and id = ${row.id} and data = ${row.data}`;
      }
    }
    if (this.model === "AuthorizationCode" || this.model === "RefreshToken") {
      if (
        !payload.grantId ||
        !payload.accountId ||
        !oauthUsers().includes(payload.accountId)
      )
        return undefined;
      const active = await readPage(
        "todos",
        payload.grantId,
        payload.accountId,
        0,
      );
      if (
        !active ||
        typeof active !== "object" ||
        !("status" in active) ||
        active.status !== "ok"
      )
        return undefined;
    }
    if (row.consumed_at !== null) payload.consumed = row.consumed_at;
    return payload;
  }
  find(id: string) {
    return this.lookup(digest(id));
  }
  findByUid(uid: string) {
    return this.lookup(digest(uid), true);
  }
  async findByUserCode() {
    return undefined;
  }
  async consume(id: string) {
    const rows = await database()`update mcp_oauth_private.artifacts
      set consumed_at = floor(extract(epoch from clock_timestamp()))::integer
      where model = ${this.model} and id = ${digest(id)} and consumed_at is null
      and expires_at > clock_timestamp() returning id`;
    if (rows.length !== 1) throw new Error("MCP OAuth artifact unavailable");
  }
  async destroy(id: string) {
    await database()`delete from mcp_oauth_private.artifacts where model = ${this.model} and id = ${digest(id)}`;
  }
  async revokeByGrantId(grantId: string) {
    await database()`update mcp_oauth_private.connections set revoked_at = now() where id = ${grantId} and revoked_at is null`;
    await database()`delete from mcp_oauth_private.artifacts where grant_id = ${grantId}`;
  }
}

export async function readPage(
  operation: "todos" | "shopping",
  grant: string,
  user: string,
  limit: number,
  cursor?: string,
): Promise<unknown> {
  const sql = database();
  const page =
    operation === "todos"
      ? sql`select mcp_oauth_private.list_todos(${grant}, ${user}, ${limit}, ${cursor ?? null}) as data`
      : sql`select mcp_oauth_private.list_shopping(${grant}, ${user}, ${limit}, ${cursor ?? null}) as data`;
  const [row] = await page;
  return row?.data;
}
