import type { EventEmitter } from "node:events";
import Provider, {
  errors,
  type ClientMetadata,
  type Configuration,
} from "oidc-provider";
import { z } from "zod";
import { ipBucket, requestAllowed } from "./rate-limit";

const tokenLimit = Symbol("token limit");
import {
  atomic,
  connectionLifetime,
  interactionPath,
  OAuthAdapter,
  oauthMount,
  oauthOrigin,
  readScope,
} from "./store";

const clientSettings = z.object({
  client_id: z.string().min(16),
  client_secret: z.string().min(32).optional(),
  client_secret_method: z
    .enum(["client_secret_basic", "client_secret_post"])
    .optional(),
  redirect_uri: z.string().url(),
});
const clientsSchema = z.object({
  claude: clientSettings,
  chatgpt: clientSettings,
});
export const resourceUrl = () => oauthOrigin() + "/api/mcp";
let provider: Provider | undefined;

export function oauthClients() {
  const { claude, chatgpt } = clientsSchema.parse(
    JSON.parse(process.env.MCP_OAUTH_CLIENTS ?? "{}"),
  );
  if (
    claude.client_id === chatgpt.client_id ||
    claude.redirect_uri !== "https://claude.ai/api/mcp/auth_callback" ||
    !/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/.test(
      chatgpt.redirect_uri,
    )
  )
    throw new Error("Invalid MCP OAuth client settings");
  return [
    { ...claude, client_name: "Claude" },
    { ...chatgpt, client_name: "ChatGPT" },
  ];
}

export function oauthProvider() {
  if (provider) return provider;
  const cookieKey = z.string().min(43).parse(process.env.MCP_OAUTH_COOKIE_KEY);
  const keys = JSON.parse(
    process.env.MCP_OAUTH_JWKS ?? "{}",
  ) as Configuration["jwks"];
  if (!keys?.keys.length || keys.keys.some((key) => !("d" in key)))
    throw new Error("Missing MCP OAuth signing keys");
  const clients: ClientMetadata[] = oauthClients().map((client) => ({
    client_id: client.client_id,
    client_secret: client.client_secret,
    client_name: client.client_name,
    redirect_uris: [client.redirect_uri],
    token_endpoint_auth_method: client.client_secret
      ? (client.client_secret_method ?? "client_secret_basic")
      : "none",
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    scope: readScope + " offline_access",
  }));

  const issuer = new Provider(oauthOrigin() + oauthMount, {
    adapter: OAuthAdapter,
    jwks: keys,
    clients,
    cookies: {
      keys: [cookieKey],
      short: { signed: true, secure: true, sameSite: "lax" },
      long: { signed: true, secure: true, sameSite: "lax" },
    },
    scopes: [readScope, "offline_access"],
    clientAuthMethods: ["none", "client_secret_basic", "client_secret_post"],
    responseTypes: ["code"],
    pkce: { required: () => true },
    ttl: {
      AccessToken: 300,
      AuthorizationCode: 120,
      Grant: connectionLifetime,
      Interaction: 600,
      RefreshToken: connectionLifetime,
      Session: 900,
    },
    interactions: { url: () => interactionPath },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      registration: { enabled: false },
      clientIdMetadataDocument: { enabled: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resourceUrl(),
        useGrantedResource: () => true,
        getResourceServerInfo(_ctx, requested) {
          if (requested !== resourceUrl()) throw new errors.InvalidTarget();
          return { scope: readScope, audience: resourceUrl() };
        },
      },
    },
    async loadExistingGrant(ctx) {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? ctx.oidc.provider.Grant.find(id) : undefined;
    },
    async findAccount(_ctx, accountId) {
      return { accountId, claims: async () => ({ sub: accountId }) };
    },
    issueRefreshToken: async () => true,
    rotateRefreshToken: true,
    renderError(ctx, output) {
      ctx.body = { error: output.error ?? "server_error" };
    },
  });
  issuer.proxy = true;
  (issuer as EventEmitter).on("error", () => {});
  issuer.use(async (ctx, next) => {
    ctx.set("Cache-Control", "private, no-store");
    ctx.set("Referrer-Policy", "no-referrer");
    const forwarded = ctx.req.headers["x-forwarded-for"];
    function tooManyRequests() {
      ctx.body = { error: "temporarily_unavailable" };
      ctx.status = 429;
      ctx.set("Retry-After", "60");
    }
    if (
      (ctx.path === "/auth" || ctx.path.startsWith("/auth/")) &&
      !(await requestAllowed(ipBucket("authorize", forwarded), 90))
    ) {
      tooManyRequests();
      return;
    }
    if (ctx.path === "/token" && ctx.method === "POST") {
      const failureBucket = ipBucket("token-failure", forwarded);
      if (!(await requestAllowed(failureBucket, 30, true))) {
        tooManyRequests();
        return;
      }
      try {
        await atomic(async () => {
          await next();
          // A claimed client ID must never spend another client's quota. The library
          // has authenticated the client and completed the grant before this succeeds.
          if (
            ctx.status === 200 &&
            !(await requestAllowed("token:" + ctx.oidc.client.clientId, 90))
          ) {
            throw tokenLimit; // Discard tokens and roll back code/refresh consumption.
          }
        });
      } catch (error) {
        if (error !== tokenLimit) throw error;
        tooManyRequests();
        return;
      }
      // The provider serializes OAuth errors in ctx.body. Commit replay revocation
      // above even on a failed grant, then charge only the requesting IP.
      if (ctx.status >= 400 && !(await requestAllowed(failureBucket, 30)))
        tooManyRequests();
      return;
    }
    if (ctx.path.startsWith("/auth/")) {
      await atomic(next);
      return;
    }
    await next();
  });
  provider = issuer;
  return issuer;
}
