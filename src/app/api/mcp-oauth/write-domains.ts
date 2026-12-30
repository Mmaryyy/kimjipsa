import { z } from "zod";
import postgres from "postgres";
import { database, withDatabaseSavepoint } from "./store";

export const eventWriteScope = "kimjipsa:events:write";
export const writeDomains = ["todo", "shopping"] as const;
export type WriteDomain = (typeof writeDomains)[number];

export function writeScope(domain: WriteDomain) {
  return `kimjipsa:${domain}:write`;
}

export function writeEnabled() {
  return process.env.MCP_OAUTH_WRITE_ENABLED === "true";
}

export function enabledWriteScopes(domains: WriteDomain[]) {
  return [
    ...(writeEnabled() ? [eventWriteScope] : []),
    ...domains.map(writeScope),
  ];
}

export async function availableWrites(): Promise<WriteDomain[]> {
  if (!writeEnabled()) return [];
  try {
    return await withDatabaseSavepoint(async () => {
      const [row] =
        await database()`select mcp_oauth_private.available_writes() as domains`;
      return z.array(z.enum(writeDomains)).parse(row?.domains);
    });
  } catch (error) {
    if (!(error instanceof postgres.PostgresError) || error.code !== "42883")
      throw error;
    // The write migration may be absent during rollout. An undefined call inside
    // an installed function is a database failure, not a read-only fallback.
    const [row] =
      await database()`select to_regprocedure('mcp_oauth_private.available_writes()') is null as missing`;
    if (row?.missing !== true) throw error;
    return [];
  }
}

export function requestedWrites(scopes: string) {
  return writeDomains.filter((domain) =>
    scopes.split(/\s+/).includes(writeScope(domain)),
  );
}
