import { beforeEach, expect, it, vi } from "vitest";
import { OAuthAdapter } from "./store";

const { postgres, sql } = vi.hoisted(() => ({
  postgres: vi.fn(),
  sql: vi.fn(),
}));
vi.mock("postgres", () => ({ default: postgres }));

beforeEach(() => {
  vi.stubEnv(
    "MCP_OAUTH_DATABASE_URL",
    "postgresql://kimjipsa_mcp_oauth@db.example.invalid/postgres",
  );
  vi.stubEnv("MCP_OAUTH_DATABASE_CA", "fixture CA");
  vi.stubEnv("MCP_OAUTH_STORAGE_KEY", Buffer.alloc(32, 12).toString("base64"));
  vi.stubEnv(
    "MCP_OAUTH_USERS",
    "00000000-0000-4000-8000-000000000001,00000000-0000-4000-8000-000000000002",
  );
  sql.mockReset();
  postgres.mockReturnValue(sql);
});

it.each(["AuthorizationCode", "RefreshToken"])(
  "cannot read a %s from a revoked grant",
  async (model) => {
    const adapter = new OAuthAdapter(model);
    const id = "test-artifact-id";
    const accountId = "00000000-0000-4000-8000-000000000001";
    sql.mockResolvedValueOnce([]);
    await adapter.upsert(id, { accountId, grantId: "revoked-grant" });
    const [, , key, data] = sql.mock.calls[0];
    sql
      .mockReturnValueOnce("fixture selector")
      .mockResolvedValueOnce([{ id: key, data, consumed_at: null }])
      .mockResolvedValueOnce([{ data: { status: "denied" } }]);
    await expect(adapter.find(id)).resolves.toBeUndefined();
    expect(sql.mock.calls[3].slice(1)).toEqual([
      "revoked-grant",
      accountId,
      0,
      null,
    ]);
  },
);

it("repairs stored write registration metadata without changing the expiry or grant", async () => {
  const adapter = new OAuthAdapter("Client");
  const id = "fixture-dcr-client";
  sql.mockResolvedValue([]);
  await adapter.upsert(id, {
    scope: "kimjipsa:read offline_access kimjipsa:todo:write",
  });
  const [, , key, data] = sql.mock.calls[1];
  sql
    .mockReturnValueOnce("fixture selector")
    .mockResolvedValueOnce([{ id: key, data, consumed_at: null }]);
  await expect(adapter.find(id)).resolves.toMatchObject({
    scope: "kimjipsa:read offline_access",
  });
  const [update, repaired] = sql.mock.calls[4];
  expect(update.join("")).toContain("and data =");
  expect(update.join("")).not.toContain("expires_at");
  sql
    .mockReturnValueOnce("fixture selector")
    .mockResolvedValueOnce([{ id: key, data: repaired, consumed_at: null }]);
  await expect(adapter.find(id)).resolves.toMatchObject({
    scope: "kimjipsa:read offline_access",
  });
  expect(sql).toHaveBeenCalledTimes(7);
});
