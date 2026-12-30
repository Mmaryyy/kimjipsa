import { Readable } from "node:stream";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpOAuthHandler } from "./handler";
import postgres from "postgres";
import { oauthMcp, protectedResource } from "./resource";
import { readMcpTransport } from "../mcp-read";

const {
  find,
  interactionDetails,
  requestAllowed,
  readPage,
  database,
  revoke,
  registeredClientLabel,
} = vi.hoisted(() => ({
  find: vi.fn(),
  interactionDetails: vi.fn(),
  requestAllowed: vi.fn(),
  readPage: vi.fn(),
  database: vi.fn(),
  revoke: vi.fn(),
  registeredClientLabel: vi.fn(),
}));
const grant = {
  addOIDCScope: vi.fn(),
  addResourceScope: vi.fn(),
  rejectResourceScope: vi.fn(),
  save: vi.fn(async () => "fixture-grant"),
};
const interactionResult = vi.fn(async () => "/api/mcp-oauth/auth/fixture");
const origin = "https://mcp.example.invalid";
const resource = origin + "/api/mcp";
const actor = "fixture-actor";

vi.mock("server-only", () => ({}));
vi.mock("./provider", () => ({
  claudeOrigin: "https://claude.ai",
  registeredClientDetails: async () => ({ label: "Claude" }),
  registeredClientLabel,
  oauthProvider: () => ({
    AccessToken: { find },
    interactionDetails,
    interactionResult,
    Grant: class {
      addOIDCScope = grant.addOIDCScope;
      addResourceScope = grant.addResourceScope;
      rejectResourceScope = grant.rejectResourceScope;
      save = grant.save;
    },
  }),
  resourceUrl: () => resource,
}));
vi.mock("./rate-limit", () => ({
  requestAllowed,
  ipBucket: () => "fixture-ip",
}));
vi.mock("./store", () => ({
  oauthEnabled: () => true,
  oauthOrigin: () => origin,
  oauthMount: "/api/mcp-oauth",
  oauthIssuerPath: "/.well-known/oauth-authorization-server/api/mcp-oauth",
  interactionPath: "/api/mcp-oauth/interaction",
  resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
  readScope: "kimjipsa:read",
  oauthUsers: () => [actor],
  database: () => database,
  readPage,
  atomic: (run: () => Promise<unknown>) => run(),
  withDatabaseSavepoint: (run: () => Promise<unknown>) => run(),
  OAuthAdapter: class {
    revokeByGrantId = revoke;
  },
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { family_id: "fixture-family" } }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/entities/user/index.auth", () => ({
  authenticateAccountClient: async (client: unknown) => ({
    client,
    user: { id: actor },
  }),
}));
vi.mock("@/shared/config", () => ({
  getSupabaseConfig: () => ({ url: origin, key: "fixture" }),
}));
vi.mock("../mcp-read", () => ({ readMcpTransport: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "false");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  requestAllowed.mockResolvedValue(true);
  registeredClientLabel.mockResolvedValue("Claude");
  database.mockResolvedValue([{ user_id: actor }]);
  readPage.mockResolvedValue({ status: "ok" });
  find.mockResolvedValue({
    accountId: actor,
    clientId: "fixture-client",
    grantId: "fixture-grant",
    aud: resource,
    scopes: new Set(["kimjipsa:read"]),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("MCP OAuth resource", () => {
  const headers = {
    Authorization: "Bearer fixture-token-not-a-real-credential",
  };

  it("accepts the hosted Claude Origin only with an authenticated Claude client", async () => {
    vi.mocked(readMcpTransport).mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    const request = (origin: string, authenticated = true) =>
      new Request(resource, {
        method: "POST",
        headers: { Origin: origin, ...(authenticated ? headers : {}) },
      });
    const claude = "https://claude.ai";
    expect((await oauthMcp(request(claude, false))).status).toBe(401);
    expect((await oauthMcp(request("null"))).status).toBe(403);
    expect(
      (await oauthMcp(request("https://other.example.invalid"))).status,
    ).toBe(403);
    registeredClientLabel.mockResolvedValueOnce("ChatGPT");
    expect((await oauthMcp(request(claude))).status).toBe(403);
    expect(readMcpTransport).not.toHaveBeenCalled();
    expect((await oauthMcp(request(claude))).status).toBe(200);
    expect(registeredClientLabel).toHaveBeenCalledWith("fixture-client");
  });

  it.each([
    [undefined, "bearer_missing"],
    ["Bearer fixture.bad", "bearer_invalid"],
  ])(
    "challenges invalid or missing authorization (%s)",
    async (authorization, reason) => {
      const response = await oauthMcp(
        new Request(resource, {
          headers:
            authorization === undefined ? {} : { Authorization: authorization },
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="kimjipsa:read"`,
      );
      expect(await response.text()).toBe("");
      expect(find).not.toHaveBeenCalled();
      expect(database).not.toHaveBeenCalled();
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        ["mcp_oauth_denied " + reason],
      ]);
    },
  );

  it.each([
    { domains: [] },
    { domains: ["todo"] },
    { domains: ["shopping"] },
    { domains: ["todo", "shopping"] },
  ])(
    "advertises exactly the active write domains on a fresh challenge (%j)",
    async ({ domains }) => {
      vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
      database.mockResolvedValue([{ domains }]);
      const response = await oauthMcp(new Request(resource));
      const scopes = [
        "kimjipsa:read",
        "kimjipsa:events:write",
        ...domains.map((domain) => `kimjipsa:${domain}:write`),
      ];
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        `scope="${scopes.join(" ")}"`,
      );
      expect(await (await protectedResource()).json()).toMatchObject({
        scopes_supported: scopes,
      });
      expect(find).not.toHaveBeenCalled();
    },
  );

  it("omits todo and shopping scopes when their SQL is absent", async () => {
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    database.mockRejectedValueOnce(
      Object.setPrototypeOf(
        Object.assign(new Error("fixture missing"), { code: "42883" }),
        postgres.PostgresError.prototype,
      ),
    );
    database.mockResolvedValueOnce([{ missing: true }]);
    const response = await oauthMcp(new Request(resource));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'scope="kimjipsa:read kimjipsa:events:write"',
    );
    expect(database).toHaveBeenCalledTimes(2);
  });

  it("returns an empty 503 when active write scopes cannot be read", async () => {
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    database.mockRejectedValue(new Error("fixture-sensitive-db-data"));
    const response = await oauthMcp(new Request(resource));
    expect(response.status).toBe(503);
    expect(response.headers.has("www-authenticate")).toBe(false);
    expect(await response.text()).toBe("");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, "token_unavailable"],
    [{ grantId: undefined }, "token_identity_missing"],
    [{ aud: "https://other.example.invalid/api/mcp" }, "audience_mismatch"],
    [{ scopes: new Set() }, "scope_mismatch"],
    [{ accountId: "outsider" }, "account_not_allowed"],
  ])("rejects an unauthorized token (%o)", async (override, reason) => {
    find.mockResolvedValueOnce(
      override && { ...(await find.getMockImplementation()?.()), ...override },
    );
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    const response = await oauthMcp(new Request(resource, { headers }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'scope="kimjipsa:read"',
    );
    expect(database).not.toHaveBeenCalled();
    expect(readPage).not.toHaveBeenCalled();
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["mcp_oauth_denied " + reason],
    ]);
  });

  it("rejects a revoked grant even while its access token exists", async () => {
    readPage.mockResolvedValueOnce({ status: "denied" });
    expect((await oauthMcp(new Request(resource, { headers }))).status).toBe(
      401,
    );
    expect(readPage).toHaveBeenCalledWith("todos", "fixture-grant", actor, 0);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["mcp_oauth_denied connection_not_active"],
    ]);
  });

  it("keeps storage failures as 503 without logging the original error", async () => {
    find.mockRejectedValueOnce(new Error("fixture-sensitive-token-data"));
    expect((await oauthMcp(new Request(resource, { headers }))).status).toBe(
      503,
    );
    readPage.mockRejectedValueOnce(new Error("fixture-sensitive-db-data"));
    expect((await oauthMcp(new Request(resource, { headers }))).status).toBe(
      503,
    );
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("limits Bearer lookups before reading the token", async () => {
    requestAllowed.mockResolvedValueOnce(false);
    expect((await oauthMcp(new Request(resource, { headers }))).status).toBe(
      429,
    );
    expect(find).not.toHaveBeenCalled();
  });
});

function apiRequest(
  path: string,
  method: "GET" | "POST",
  source?: string,
  body = "{}",
) {
  return Object.assign(Readable.from([body]), {
    url: "/api/mcp-oauth/" + path,
    method,
    cookies: {},
    headers: {
      accept: "application/json",
      "content-length": String(Buffer.byteLength(body)),
      "content-type": "application/json",
      origin: source,
    },
  }) as unknown as NextApiRequest;
}

function apiResponse() {
  const res = {
    setHeader: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    end: vi.fn(),
    json: vi.fn(),
  };
  return { res, response: res as unknown as NextApiResponse };
}

describe("MCP OAuth interaction and revocation", () => {
  it("CAL-05 요청한 일정 쓰기 범위를 같은 동의 화면에서 승인해야 연결에 저장한다", async () => {
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    interactionDetails.mockResolvedValue({
      uid: "fixture",
      session: { accountId: actor },
      prompt: { name: "consent" },
      params: {
        client_id: "fixture",
        scope: "kimjipsa:read kimjipsa:events:write",
      },
    });
    const { res, response } = apiResponse();
    await mcpOAuthHandler(apiRequest("interaction", "GET"), response);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ eventAccess: "write" }),
    );
    await mcpOAuthHandler(
      apiRequest(
        "interaction",
        "POST",
        origin,
        '{"uid":"fixture","approve":true,"eventAccess":"read"}',
      ),
      response,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(grant.save).not.toHaveBeenCalled();

    grant.save.mockResolvedValue("fixture-grant");
    interactionResult.mockResolvedValue("/api/mcp-oauth/auth/fixture");
    await mcpOAuthHandler(
      apiRequest(
        "interaction",
        "POST",
        origin,
        '{"uid":"fixture","approve":true,"eventAccess":"write"}',
      ),
      response,
    );
    expect(grant.addResourceScope).toHaveBeenCalledWith(
      resource,
      "kimjipsa:read kimjipsa:events:write",
    );
    expect(grant.addOIDCScope).not.toHaveBeenCalledWith(
      "kimjipsa:events:write",
    );
    expect(database).toHaveBeenLastCalledWith(
      expect.anything(),
      "fixture-grant",
      actor,
      "fixture-family",
      "fixture",
      "write",
    );
  });

  it("records the approved read scope on both sides of the consent check", async () => {
    const details = {
      uid: "fixture",
      session: { accountId: actor },
      prompt: { name: "consent" },
      params: { client_id: "fixture", scope: "kimjipsa:read offline_access" },
    };
    interactionDetails.mockResolvedValue(details);
    grant.save.mockResolvedValue("fixture-grant");
    interactionResult.mockResolvedValue("/api/mcp-oauth/auth/fixture");
    const { res, response } = apiResponse();
    await mcpOAuthHandler(
      apiRequest(
        "interaction",
        "POST",
        origin,
        '{"uid":"fixture","approve":true,"eventAccess":"read"}',
      ),
      response,
    );
    expect(grant.addResourceScope).toHaveBeenCalledWith(
      resource,
      "kimjipsa:read",
    );
    expect(grant.addOIDCScope.mock.calls).toEqual([
      ["kimjipsa:read"],
      ["offline_access"],
    ]);
    expect(interactionResult).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { consent: { grantId: "fixture-grant" } },
      { mergeWithLastSubmission: true },
    );
    expect(res.json).toHaveBeenCalledWith({
      next: "/api/mcp-oauth/auth/fixture",
    });
  });

  it.each([{ domains: [] }, { domains: ["todo"] }])(
    "grants read when other requested write domains are disabled (%j)",
    async ({ domains }) => {
      vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
      interactionDetails.mockResolvedValue({
        uid: "fixture",
        session: { accountId: actor },
        prompt: { name: "consent" },
        params: {
          client_id: "fixture",
          scope:
            "kimjipsa:read offline_access kimjipsa:todo:write kimjipsa:shopping:write",
        },
      });
      database.mockResolvedValue([{ user_id: actor, domains }]);
      const { res, response } = apiResponse();
      await mcpOAuthHandler(
        apiRequest(
          "interaction",
          "POST",
          origin,
          JSON.stringify({
            uid: "fixture",
            approve: true,
            eventAccess: "read",
            writes: ["todo", "shopping"],
          }),
        ),
        response,
      );
      expect(res.json).toHaveBeenCalled();
      expect(grant.addResourceScope).toHaveBeenCalledWith(
        resource,
        domains.length ? "kimjipsa:read kimjipsa:todo:write" : "kimjipsa:read",
      );
      expect(grant.addOIDCScope.mock.calls).toEqual([
        ["kimjipsa:read"],
        ["offline_access"],
      ]);
    },
  );

  it("rejects a different OAuth session user", async () => {
    interactionDetails.mockResolvedValueOnce({
      session: { accountId: "another-user" },
    });
    const { res, response } = apiResponse();
    await mcpOAuthHandler(apiRequest("interaction", "GET"), response);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it.each([undefined, "https://other.example.invalid"])(
    "rejects POST Origin %s",
    async (source) => {
      const { res, response } = apiResponse();
      await mcpOAuthHandler(
        apiRequest("interaction", "POST", source),
        response,
      );
      expect(res.status).toHaveBeenCalledWith(403);
      expect(interactionDetails).not.toHaveBeenCalled();
    },
  );

  it("does not revoke another user's connection", async () => {
    database
      .mockResolvedValueOnce([{ user_id: actor }])
      .mockImplementationOnce(
        (query: TemplateStringsArray, grant: string, owner: string) => {
          expect(query.join("?")).toContain(
            "where id = ? and user_id = ? and revoked_at is null",
          );
          expect(grant).toBe("foreign-grant");
          expect(owner).toBe(actor);
          return [];
        },
      );
    const { res, response } = apiResponse();
    await mcpOAuthHandler(
      apiRequest("connections", "POST", origin, '{"grant":"foreign-grant"}'),
      response,
    );
    expect(res.status).toHaveBeenCalledWith(204);
    expect(revoke).not.toHaveBeenCalled();
  });
});
