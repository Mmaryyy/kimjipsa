// @vitest-environment node
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import Provider, { type AdapterPayload } from "oidc-provider";
import { afterEach, expect, it, vi } from "vitest";
import type * as OAuthStore from "./store";
// eslint-disable-next-line boundaries/no-unknown-dependencies -- Verify the production bundler configuration.
import nextConfig from "../../../../next.config";

const { clients, artifacts, requestAllowed, availableWrites } = vi.hoisted(
  () => ({
    clients: new Map<string, AdapterPayload>(),
    artifacts: new Map<string, AdapterPayload>(),
    requestAllowed: vi.fn(async () => true),
    availableWrites: vi.fn<() => Promise<"todo"[]>>(async () => []),
  }),
);

vi.mock("./store", async (importOriginal) => ({
  ...(await importOriginal<typeof OAuthStore>()),
  atomic: (work: () => Promise<unknown>) => work(),
  OAuthAdapter: class {
    constructor(private model: string) {}
    async upsert(id: string, payload: AdapterPayload) {
      if (this.model === "Client") clients.set(id, payload);
      else artifacts.set(this.model + ":" + id, payload);
    }
    async find(id: string) {
      const payload =
        this.model === "Client"
          ? clients.get(id)
          : artifacts.get(this.model + ":" + id);
      return payload && { ...payload };
    }
    async consume(id: string) {
      const payload = artifacts.get(this.model + ":" + id);
      if (payload) payload.consumed = Math.floor(Date.now() / 1000);
    }
  },
}));
vi.mock("./write-domains", async (original) => ({
  ...(await original<object>()),
  availableWrites,
}));
vi.mock("./rate-limit", () => ({
  requestAllowed,
  ipBucket: (kind: string) => kind + ":fixture",
}));

const claude = "https://claude.ai/api/mcp/auth_callback";
const chatgpt = "https://chatgpt.com/connector_platform_oauth_redirect";
const origin = "https://mcp.example.invalid";
afterEach(() => vi.unstubAllEnvs());

it("keeps OAuth storage model names consistent across the Pages and App Router builds", () => {
  expect(nextConfig).toMatchObject({
    serverExternalPackages: expect.arrayContaining(["oidc-provider"]),
  });
});

it("discovers and stores only approved DCR callbacks and enforces registration limits", async () => {
  const jwk = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey.export({ format: "jwk" });
  vi.stubEnv("MCP_OAUTH_ORIGIN", origin);
  vi.stubEnv("MCP_OAUTH_JWKS", JSON.stringify({ keys: [jwk] }));
  vi.stubEnv("MCP_OAUTH_CLIENTS", undefined);
  vi.stubEnv("MCP_OAUTH_COOKIE_KEY", "fixture-cookie-key".repeat(3));
  const { oauthProvider, registeredClientLabel } = await import("./provider");
  const callback = oauthProvider().callback();
  const mount = "/api/mcp-oauth";
  const server = createServer((req, res) => {
    req.headers["x-forwarded-host"] = new URL(origin).host;
    req.headers["x-forwarded-proto"] = "https";
    Object.assign(req, { baseUrl: mount });
    void callback(req, res);
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing fixture address");
    const base = "http://127.0.0.1:" + address.port;
    const discovery = await fetch(
      base + "/.well-known/oauth-authorization-server",
    );
    expect(discovery.status).toBe(200);
    expect(await discovery.json()).toMatchObject({
      issuer: origin + mount,
      authorization_response_iss_parameter_supported: true,
      registration_endpoint: origin + mount + "/reg",
    });

    function register(redirects: string[], metadata: object = {}) {
      return fetch(base + "/reg", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          redirect_uris: redirects,
          token_endpoint_auth_method: "none",
          client_name: "Untrusted name",
          ...metadata,
        }),
      });
    }

    for (const [redirect, label] of [
      [claude, "Claude"],
      [chatgpt, "ChatGPT"],
    ]) {
      const response = await register([redirect], {
        sector_identifier_uri: "https://must-not-fetch.example.invalid/",
      });
      expect(response.status).toBe(201);
      const result = await response.json();
      expect(result).toMatchObject({
        client_name: label,
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"],
        scope: "kimjipsa:read offline_access",
      });
      expect(result).not.toHaveProperty("sector_identifier_uri");
      expect(result).not.toHaveProperty("registration_access_token");
      expect(await registeredClientLabel(result.client_id)).toBe(label);
      const params = new URLSearchParams({
        client_id: result.client_id,
        redirect_uri: redirect,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update("x".repeat(43))
          .digest("base64url"),
        resource: origin + "/api/mcp",
        scope: "openid kimjipsa:read",
      });
      const authorization = await fetch(base + "/auth?" + params, {
        redirect: "manual",
      });
      const location = new URL(authorization.headers.get("location") ?? "");
      expect(location.origin + location.pathname).toBe(redirect);
      expect(location.searchParams.get("iss")).toBe(origin + mount);
      expect(location.searchParams.get("error")).toBe("invalid_scope");
      clients.delete(result.client_id);
      expect(await registeredClientLabel(result.client_id)).toBeUndefined();
    }

    for (const redirects of [
      [claude, chatgpt],
      [claude + "?other=1"],
      ["http://localhost:3210/callback"],
      ["https://chatgpt.com/connector/oauth/another-id"],
    ]) {
      const response = await register(redirects);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: "invalid_client_metadata",
      });
    }

    const writeScope = "kimjipsa:todo:write";
    const anotherScope = "kimjipsa:shopping:write";
    const supported = "kimjipsa:read offline_access";
    const audience = origin + "/api/mcp";
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    availableWrites.mockResolvedValue(["todo"]);
    expect(
      await (
        await fetch(base + "/.well-known/oauth-authorization-server")
      ).json(),
    ).toMatchObject({
      scopes_supported: [...supported.split(" "), writeScope],
    });
    const newRegistration = await register([claude], {
      scope: supported + " " + writeScope,
    });
    expect(newRegistration.status).toBe(201);
    const { client_id: clientId, scope: storedScope } =
      await newRegistration.json();
    expect(storedScope).toBe(supported);

    availableWrites.mockResolvedValue([]);
    const allScopes = new URLSearchParams({
      client_id: clientId,
      redirect_uri: claude,
      response_type: "code",
      prompt: "consent",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256")
        .update("w".repeat(43))
        .digest("base64url"),
      resource: audience,
      scope: supported + " " + writeScope + " " + anotherScope,
    });
    const disabledAuthorization = await fetch(base + "/auth?" + allScopes, {
      redirect: "manual",
    });
    expect(disabledAuthorization.headers.get("location")).toBe(
      mount + "/interaction",
    );
    expect(
      await (
        await fetch(base + "/.well-known/oauth-authorization-server")
      ).json(),
    ).toMatchObject({
      scopes_supported: supported.split(" "),
    });

    const current = oauthProvider();
    const client = await current.Client.find(clientId);
    if (!client) throw new Error("Missing fixture client");
    const accountId = "fixture-account";
    const grant = new current.Grant({ clientId, accountId });
    grant.addOIDCScope(supported);
    grant.addResourceScope(audience, "kimjipsa:read " + writeScope);
    const grantId = await grant.save();
    const refreshId = await new current.RefreshToken({
      client,
      accountId,
      grantId,
      gty: "authorization_code",
      resource: audience,
      scope: supported + " " + writeScope,
    }).save();

    function refresh(endpoint: string, token: string) {
      return fetch(endpoint + "/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: "refresh_token",
          refresh_token: token,
        }),
      });
    }
    availableWrites.mockResolvedValue(["todo"]);
    const enabledRefresh = await refresh(base, refreshId);
    expect(enabledRefresh.status).toBe(200);
    const enabledToken = await enabledRefresh.json();
    expect(enabledToken.scope).toBe("kimjipsa:read " + writeScope);
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "false");
    availableWrites.mockResolvedValue([]);
    expect(await registeredClientLabel(clientId)).toBe("Claude");
    const disabledRefresh = await refresh(base, enabledToken.refresh_token);
    expect(disabledRefresh.status).toBe(200);
    const disabledToken = await disabledRefresh.json();
    expect(disabledToken.scope).toBe("kimjipsa:read");
    expect(
      (await current.AccessToken.find(disabledToken.access_token))?.scopes,
    ).toEqual(new Set(["kimjipsa:read"]));

    const { OAuthAdapter } = await import("./store");
    const rollback = new Provider(origin + mount, {
      adapter: OAuthAdapter,
      jwks: { keys: [jwk] },
      scopes: supported.split(" "),
      clientAuthMethods: ["none"],
      features: {
        userinfo: { enabled: false },
        devInteractions: { enabled: false },
        resourceIndicators: {
          enabled: true,
          defaultResource: () => audience,
          useGrantedResource: () => true,
          getResourceServerInfo: () => ({ scope: "kimjipsa:read", audience }),
        },
      },
      findAccount: async (_ctx, id) => ({
        accountId: id,
        claims: async () => ({ sub: id }),
      }),
    });
    rollback.proxy = true;
    const rolledBackCallback = rollback.callback();
    const olderServer = createServer((req, res) => {
      req.headers["x-forwarded-host"] = new URL(origin).host;
      req.headers["x-forwarded-proto"] = "https";
      Object.assign(req, { baseUrl: mount });
      void rolledBackCallback(req, res);
    }).listen(0, "127.0.0.1");
    try {
      await once(olderServer, "listening");
      const olderAddress = olderServer.address();
      if (!olderAddress || typeof olderAddress === "string")
        throw new Error("Missing rollback fixture address");
      expect((await rollback.Client.find(clientId))?.redirectUris).toEqual([
        claude,
      ]);
      const restored = await refresh(
        "http://127.0.0.1:" + olderAddress.port,
        disabledToken.refresh_token,
      );
      expect(restored.status).toBe(200);
      expect(await restored.json()).toMatchObject({ scope: "kimjipsa:read" });
    } finally {
      await new Promise<void>((resolve) => olderServer.close(() => resolve()));
      clients.delete(clientId);
    }

    requestAllowed.mockResolvedValueOnce(false);
    expect((await register([claude])).status).toBe(429);
    expect(clients.size).toBe(0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
