import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { database } from "./store";

export function ipBucket(
  kind: string,
  forwarded: string | string[] | undefined | null,
) {
  // Vercel replaces caller-supplied x-forwarded-for. Never select from a proxy chain.
  const address = typeof forwarded === "string" ? forwarded.trim() : "";
  if (process.env.VERCEL !== "1" || !isIP(address)) return kind + ":unknown";
  const canonical =
    isIP(address) === 6 ? new URL(`http://[${address}]/`).hostname : address;
  return kind + ":" + createHash("sha256").update(canonical).digest("hex");
}

export async function requestAllowed(
  bucket: string,
  maximum: number,
  checkOnly = false,
  window: "minute" | "day" = "minute",
) {
  const sql = database();
  if (checkOnly) {
    const [limited] = await sql`select 1 from mcp_oauth_private.request_limits
      where kind = ${bucket} and window_started_at = date_trunc(${window}::text, now()) and requests >= ${maximum}`;
    return !limited;
  }
  const [row] = await sql`insert into mcp_oauth_private.request_limits
    (kind, window_started_at, requests) values (${bucket}, date_trunc(${window}::text, now()), 1)
    on conflict (kind) do update set window_started_at = excluded.window_started_at,
      requests = case when request_limits.window_started_at < excluded.window_started_at
        then 1 else request_limits.requests + 1 end
    where request_limits.window_started_at < excluded.window_started_at or request_limits.requests < ${maximum}
    returning requests`;
  return Boolean(row);
}
