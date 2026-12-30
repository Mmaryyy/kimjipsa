// @vitest-environment node
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { NextApiRequest, NextApiResponse } from "next";
import Provider, { type AdapterPayload } from "oidc-provider";
import { afterEach, expect, it, vi } from "vitest";
import type * as OAuthStore from "./store";
// eslint-disable-next-line boundaries/no-unknown-dependencies -- Verify the production bundler configuration.
import nextConfig from "../../../../next.config";

const accountId = "fixture-account";
const { clients, artifacts, requestAllowed, availableWrites, database } =
  vi.hoisted(() => ({
    database: vi.fn<
      (
        query: TemplateStringsArray,
        ...values: unknown[]
      ) => Promise<{ user_id: string }[]>
    >(async () => [{ user_id: accountId }]),
    clients: new Map<string, AdapterPayload>(),
    artifacts: new Map<string, AdapterPayload>(),
    requestAllowed: vi.fn(async () => true),
    availableWrites: vi.fn<() => Promise<"todo"[]>>(async () => []),
  }));

vi.mock("./store", async (importOriginal) => ({
  ...(await importOriginal<typeof OAuthStore>()),
  oauthUsers: () => [accountId],
  database: () => database,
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
    async findByUid(uid: string) {
      return [...artifacts.entries()].find(
        ([id, payload]) => id.startsWith("Session:") && payload.uid === uid,
      )?.[1];
    }
    async destroy(id: string) {
      artifacts.delete(this.model + ":" + id);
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

vi.mock("server-only", () => ({}));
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
  authenticateAccountClient: async () => ({ user: { id: accountId } }),
}));
vi.mock("@/shared/config", () => ({
  getSupabaseConfig: () => ({ url: origin, key: "fixture" }),
}));

const claude = "https://claude.ai/api/mcp/auth_callback";
const chatgpt = "https://chatgpt.com/connector_platform_oauth_redirect";
const claudeCode = "http://localhost:3210/callback";
const codex = "http://127.0.0.1:65535/callback";
const loopbackLabel = "로컬 앱 (이름 미확인)";
const origin = "https://mcp.example.invalid";
afterEach(() => vi.unstubAllEnvs());

it("keeps OAuth storage model names consistent across the Pages and App Router builds", () => {
  expect(nextConfig).toMatchObject({
    serverExternalPackages: expect.arrayContaining(["oidc-provider"]),
  });
});

it("validates DCR callbacks and carries the MCP challenge through consent and token issuance", async () => {
  const jwk = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey.export({ format: "jwk" });
  vi.stubEnv("MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("MCP_OAUTH_ORIGIN", origin);
  vi.stubEnv("MCP_OAUTH_JWKS", JSON.stringify({ keys: [jwk] }));
  vi.stubEnv("MCP_OAUTH_CLIENTS", undefined);
  vi.stubEnv("MCP_OAUTH_COOKIE_KEY", "fixture-cookie-key".repeat(3));
  const { oauthProvider, registeredClientDetails, registeredClientLabel } =
    await import("./provider");
  const { mcpOAuthHandler } = await import("./handler");
  const { oauthMcp, protectedResource } = await import("./resource");
  const mount = "/api/mcp-oauth";
  const server = createServer((req, res) => {
    req.url = mount + req.url;
    Object.assign(req, { cookies: {} });
    const response = Object.assign(res, {
      status(code: number) {
        res.statusCode = code;
        return response;
      },
      json(body: object) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(body));
      },
    });
    void mcpOAuthHandler(req as NextApiRequest, response as NextApiResponse);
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
      [claudeCode, loopbackLabel],
      [codex, loopbackLabel],
    ]) {
      const response = await register([redirect], {
        sector_identifier_uri: "https://must-not-fetch.example.invalid/",
        ...(label === loopbackLabel
          ? {
              application_type: "native",
              client_name: redirect === codex ? "Codex" : "Claude Code",
            }
          : {}),
      });
      expect(response.status).toBe(201);
      const result = await response.json();
      expect(result).toMatchObject({
        client_name: label,
        redirect_uris: [redirect],
        application_type: "web",
        grant_types: ["authorization_code", "refresh_token"],
        scope: "kimjipsa:read offline_access",
      });
      expect(result).not.toHaveProperty("sector_identifier_uri");
      expect(result).not.toHaveProperty("registration_access_token");
      expect(await registeredClientLabel(result.client_id)).toBe(label);
      expect(await registeredClientDetails(result.client_id)).toEqual({
        label,
        ...(label === loopbackLabel && {
          loopbackAddress: new URL(redirect).host,
        }),
      });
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
      [claude, claudeCode],
      [claudeCode, codex],
      ["http://localhost/callback"],
      ["http://localhost:0/callback"],
      ["http://localhost:65536/callback"],
      ["http://localhost.evil.invalid:3210/callback"],
      ["http://localhost@evil.invalid:3210/callback"],
      ["http://evil.invalid@localhost:3210/callback"],
      ["http://127.1:3210/callback"],
      ["http://127.0.0.2:3210/callback"],
      ["http://[::1]:3210/callback"],
      ["https://localhost:3210/callback"],
      [claudeCode + "?other=1"],
      [claudeCode + "#fragment"],
      [claudeCode + "/other"],
      ["https://chatgpt.com/connector/oauth/another-id"],
    ]) {
      const response = await register(redirects);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: "invalid_client_metadata",
      });
    }

    const eventScope = "kimjipsa:events:write";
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
      scopes_supported: [...supported.split(" "), eventScope, writeScope],
    });
    const challenge = await oauthMcp(
      new Request(audience, {
        method: "POST",
      }),
    );
    expect(challenge.status).toBe(401);
    const header = challenge.headers.get("www-authenticate");
    const metadata = await protectedResource();
    expect(header?.match(/resource_metadata="([^"]+)"/)?.[1]).toBe(
      origin + "/.well-known/oauth-protected-resource/api/mcp",
    );
    const { scopes_supported: resourceScopes } = await metadata.json();
    expect(resourceScopes).toEqual(["kimjipsa:read", eventScope, writeScope]);
    // MCP scope selection gives the fresh challenge priority over metadata.
    const scope =
      header?.match(/scope="([^"]+)"/)?.[1] ?? resourceScopes.join(" ");
    const newRegistration = await register([claude], { scope });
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
      scopes_supported: [...supported.split(" "), eventScope],
    });

    const current = oauthProvider();
    availableWrites.mockResolvedValue(["todo"]);
    async function connect(
      writes: string[],
      eventAccess: "read" | "write",
      client = { id: clientId, redirect: claude, label: "Claude" },
    ) {
      const verifier = "w".repeat(43);
      const params = new URLSearchParams(allScopes);
      params.set(
        "scope",
        eventAccess === "write" ? scope : scope.replace(eventScope + " ", ""),
      );
      params.set("client_id", client.id);
      params.set("redirect_uri", client.redirect);
      const cookies = new Map<string, string>();
      async function navigate(path: string, init?: RequestInit) {
        const response = await fetch(base + path, {
          ...init,
          redirect: "manual",
          headers: {
            cookie: [...cookies.values()].join("; "),
            ...init?.headers,
          },
        });
        for (const raw of response.headers.getSetCookie()) {
          const cookie = raw.split(";")[0];
          if (!cookie.endsWith("=")) cookies.set(cookie.split("=")[0], cookie);
        }
        return response;
      }
      const authorize = await navigate("/auth?" + params);
      expect(authorize.headers.get("location")).toBe(mount + "/interaction");
      const login = await navigate("/interaction", {
        headers: { accept: "application/json" },
      });
      expect(login.status).toBe(200);
      const loginResult = await login.json();
      const resume = await navigate(
        new URL(loginResult.next, origin).pathname.slice(mount.length),
      );
      expect(resume.headers.get("location")).toBe(mount + "/interaction");
      const consent = await navigate("/interaction", {
        headers: { accept: "application/json" },
      });
      expect(consent.status).toBe(200);
      const details = await consent.json();
      expect(details).toMatchObject({
        client: client.label,
        writes: ["todo"],
        eventAccess,
      });
      if (client.redirect === codex) {
        expect(details.loopbackAddress).toBe("127.0.0.1:65535");
      } else {
        expect(details).not.toHaveProperty("loopbackAddress");
      }
      const approval = await navigate("/interaction", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          uid: details.uid,
          approve: true,
          writes,
          eventAccess: details.eventAccess,
        }),
      });
      expect(approval.status).toBe(200);
      const approved = await approval.json();
      const finish = await navigate(
        new URL(approved.next, origin).pathname.slice(mount.length),
      );
      expect(finish.status, await finish.text()).toBe(303);
      const redirect = new URL(finish.headers.get("location") ?? "");
      expect(redirect.origin + redirect.pathname).toBe(client.redirect);
      const code = redirect.searchParams.get("code");
      expect(code).toBeTruthy();
      function exchange(redirectUri: string) {
        return fetch(base + "/token", {
          method: "POST",
          body: new URLSearchParams({
            client_id: client.id,
            grant_type: "authorization_code",
            code: code ?? "",
            code_verifier: verifier,
            redirect_uri: redirectUri,
            resource: audience,
          }),
        });
      }
      if (client.redirect === codex) {
        const wrongPort = await exchange(codex.replace("65535", "65534"));
        expect(wrongPort.status).toBe(400);
        expect(await wrongPort.json()).toMatchObject({
          error: "invalid_grant",
        });
      }
      const token = await exchange(client.redirect);
      expect(token.status).toBe(200);
      return token.json();
    }

    const writeGrants = () =>
      database.mock.calls.filter(([query]) =>
        query.join("").includes("grant_writes"),
      );
    const readOnly = await connect([], "read");
    expect(readOnly.scope).toBe("kimjipsa:read");
    expect(writeGrants()).toHaveLength(0);
    const calendar = await connect([], "write");
    expect(calendar.scope).toBe("kimjipsa:read " + eventScope);
    expect(writeGrants()).toHaveLength(0);
    const connected = await connect(["todo"], "write");
    expect(connected.scope).toBe(
      "kimjipsa:read " + eventScope + " " + writeScope,
    );
    expect(writeGrants()).toEqual([
      [expect.anything(), expect.any(String), ["todo"]],
    ]);
    expect((await current.AccessToken.find(connected.access_token))?.aud).toBe(
      audience,
    );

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
    const enabledRefresh = await refresh(base, connected.refresh_token);
    expect(enabledRefresh.status).toBe(200);
    const enabledToken = await enabledRefresh.json();
    expect(enabledToken.scope).toBe(
      "kimjipsa:read " + eventScope + " " + writeScope,
    );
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

    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
    availableWrites.mockResolvedValue(["todo"]);
    const cliRegistration = await register([codex], {
      application_type: "native",
      client_name: "Claude",
      scope: scope + " offline_access",
    });
    expect(cliRegistration.status).toBe(201);
    const cliClientId = (await cliRegistration.json()).client_id;
    const mismatchedPort = new URLSearchParams(allScopes);
    mismatchedPort.set("client_id", cliClientId);
    mismatchedPort.set("redirect_uri", codex.replace("65535", "65534"));
    const denied = await fetch(base + "/auth?" + mismatchedPort, {
      redirect: "manual",
    });
    expect(denied.status).toBe(400);
    expect(denied.headers.get("location")).toBeNull();
    const cliToken = await connect(["todo"], "write", {
      id: cliClientId,
      redirect: codex,
      label: loopbackLabel,
    });
    expect(cliToken.scope).toBe(
      "kimjipsa:read " + eventScope + " " + writeScope,
    );
    expect((await current.AccessToken.find(cliToken.access_token))?.aud).toBe(
      audience,
    );
    clients.delete(cliClientId);

    requestAllowed.mockResolvedValueOnce(false);
    expect((await register([claude])).status).toBe(429);
    expect(clients.size).toBe(0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
