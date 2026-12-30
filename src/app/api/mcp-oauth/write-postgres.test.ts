// @vitest-environment node
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import postgres from "postgres";
import { afterEach, expect, it, vi } from "vitest";
import { oauthProvider, resourceUrl } from "./provider";
import { atomic, database, readPage, readScope } from "./store";
import { availableWrites } from "./write-domains";

const adminUrl = process.env.MCP_TEST_POSTGRES_ADMIN_URL;
const actor = "00000000-0000-4000-8000-000000000001";
const origin = "https://mcp.example.invalid";
const mount = "/api/mcp-oauth";
const redirect = "https://claude.ai/api/mcp/auth_callback";
afterEach(() => vi.unstubAllEnvs());

it.skipIf(!adminUrl)(
  "CAL-18: authorizes, issues and refreshes a read token with the write flag on and write SQL absent",
  async () => {
    const url = new URL(adminUrl!);
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.pathname).toBe("/mcp_write_test");
    expect(process.env.MCP_OAUTH_DATABASE_CA).toBeTruthy();

    const admin = postgres(url.href);
    const fixtureUrl = new URL(url.href);
    fixtureUrl.username = "kimjipsa_mcp_oauth";
    vi.stubEnv("MCP_OAUTH_DATABASE_URL", fixtureUrl.href);
    vi.stubEnv("MCP_OAUTH_ORIGIN", origin);
    vi.stubEnv(
      "MCP_OAUTH_USERS",
      actor + ",00000000-0000-4000-8000-000000000002",
    );
    vi.stubEnv("MCP_OAUTH_CLIENTS", undefined);
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    vi.stubEnv(
      "MCP_OAUTH_STORAGE_KEY",
      Buffer.alloc(32, 12).toString("base64"),
    );
    vi.stubEnv("MCP_OAUTH_COOKIE_KEY", "fixture-cookie-key".repeat(3));
    vi.stubEnv(
      "MCP_OAUTH_JWKS",
      JSON.stringify({
        keys: [
          generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export(
            { format: "jwk" },
          ),
        ],
      }),
    );

    await admin.unsafe(`
      create role kimjipsa_mcp_oauth login;
      create schema mcp_oauth_private;
      create table mcp_oauth_private.artifacts (
        model text, id text, data bytea, grant_id text, uid text,
        expires_at timestamptz, consumed_at integer, primary key (model, id)
      );
      create table mcp_oauth_private.request_limits (
        kind text primary key, window_started_at timestamptz, requests integer
      );
      create table mcp_oauth_private.connections (id text primary key, user_id uuid);
      create function mcp_oauth_private.list_todos(grant_id text, actor uuid, page_size integer, after_id uuid)
      returns jsonb language sql as $$
        select jsonb_build_object('status', case when exists (
          select 1 from mcp_oauth_private.connections c where c.id = grant_id and c.user_id = actor
        ) then 'ok' else 'denied' end)
      $$;
      grant usage on schema mcp_oauth_private to kimjipsa_mcp_oauth;
      grant select, insert, update, delete on all tables in schema mcp_oauth_private to kimjipsa_mcp_oauth;
    `);

    const provider = oauthProvider();
    const callback = provider.callback();
    let grantId = "";
    const server = createServer((req, res) => {
      req.headers["x-forwarded-host"] = new URL(origin).host;
      req.headers["x-forwarded-proto"] = "https";
      Object.assign(req, { baseUrl: mount });
      if (req.url !== "/interaction") {
        void callback(req, res);
        return;
      }
      // Stand in for the signed-in browser. OIDC, token storage, and all SQL are real.
      void (async () => {
        const { prompt, params } = await provider.interactionDetails(req, res);
        if (prompt.name === "login") {
          await provider.interactionFinished(req, res, {
            login: { accountId: actor },
          });
          return;
        }
        const grant = new provider.Grant({
          accountId: actor,
          clientId: String(params.client_id),
        });
        grant.addOIDCScope(readScope + " offline_access");
        grant.addResourceScope(resourceUrl(), readScope);
        grantId = await grant.save();
        await database()`insert into mcp_oauth_private.connections values (${grantId}, ${actor})`;
        await provider.interactionFinished(
          req,
          res,
          { consent: { grantId } },
          { mergeWithLastSubmission: true },
        );
      })().catch(() => {
        res.statusCode = 500;
        res.end();
      });
    }).listen(0, "127.0.0.1");

    try {
      await once(server, "listening");
      await expect(
        database()`select mcp_oauth_private.available_writes()`,
      ).rejects.toMatchObject({ code: "42883" });
      await atomic(async () => {
        expect(await availableWrites()).toEqual([]);
        expect(await database()`select 1 as alive`).toEqual([{ alive: 1 }]);
      });

      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing HTTP fixture address");
      const base = "http://127.0.0.1:" + address.port;
      const registration = await fetch(base + "/reg", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          redirect_uris: [redirect],
          token_endpoint_auth_method: "none",
        }),
      });
      expect(registration.status).toBe(201);
      const { client_id: clientId } = await registration.json();
      const verifier = "p".repeat(43);
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: "code",
        prompt: "consent",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        resource: resourceUrl(),
        scope: readScope + " offline_access kimjipsa:todo:write",
      });
      const cookies = new Map<string, string>();
      let next = "/auth?" + params;
      let code: string | null = null;
      for (let step = 0; step < 6; step++) {
        const response = await fetch(base + next, {
          redirect: "manual",
          headers: {
            cookie: [...cookies]
              .map(([key, value]) => key + "=" + value)
              .join("; "),
          },
        });
        expect(response.status).toBe(303);
        for (const cookie of response.headers.getSetCookie()) {
          const separator = cookie.indexOf("=");
          cookies.set(
            cookie.slice(0, separator),
            cookie.slice(separator + 1).split(";")[0]!,
          );
        }
        const destination = new URL(response.headers.get("location")!, origin);
        if (destination.origin !== origin) {
          expect(destination.origin + destination.pathname).toBe(redirect);
          code = destination.searchParams.get("code");
          break;
        }
        next = destination.pathname.slice(mount.length) + destination.search;
      }
      expect(code).toBeTruthy();

      const token = (body: Record<string, string>) =>
        fetch(base + "/token", {
          method: "POST",
          body: new URLSearchParams({ client_id: clientId, ...body }),
        });
      const issued = await token({
        grant_type: "authorization_code",
        code: code!,
        code_verifier: verifier,
        redirect_uri: redirect,
      });
      expect(issued.status).toBe(200);
      const initial = await issued.json();
      expect(initial.scope).toBe(readScope);
      const refreshed = await token({
        grant_type: "refresh_token",
        refresh_token: initial.refresh_token,
      });
      expect(refreshed.status).toBe(200);
      const rotated = await refreshed.json();
      expect(rotated.scope).toBe(readScope);
      expect(rotated.refresh_token).not.toBe(initial.refresh_token);
      expect(
        (await provider.AccessToken.find(rotated.access_token))?.scopes,
      ).toEqual(new Set([readScope]));
      expect(await readPage("todos", grantId, actor, 0)).toEqual({
        status: "ok",
      });

      await admin.unsafe(`
        create function mcp_oauth_private.available_writes() returns text[]
        language plpgsql as $$ begin perform nonexistent_fixture_function(); return '{}'; end $$;
      `);
      await expect(atomic(availableWrites)).rejects.toMatchObject({
        code: "42883",
      });
      await admin.unsafe(
        "revoke execute on function mcp_oauth_private.available_writes() from public",
      );
      await expect(atomic(availableWrites)).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await database().end();
      await admin.end();
    }
  },
);
