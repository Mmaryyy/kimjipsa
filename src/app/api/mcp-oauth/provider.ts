import type { EventEmitter } from "node:events";
import Provider, {
  errors,
  type ClientMetadata,
  type Configuration,
} from "oidc-provider";
import { z } from "zod";
import { ipBucket, requestAllowed } from "./rate-limit";

import {
  availableWrites,
  enabledWriteScopes,
  eventWriteScope,
  writeDomains,
  writeScope,
} from "./write-domains";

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
  claude: clientSettings.optional(),
  chatgpt: clientSettings.optional(),
});
export const claudeOrigin = "https://claude.ai";
const claudeRedirect = claudeOrigin + "/api/mcp/auth_callback";
const chatgptRedirect = "https://chatgpt.com/connector_platform_oauth_redirect";
const fixedChatgptRedirect =
  /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/;
const loopbackRedirect =
  /^http:\/\/((?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4}))\/callback$/;
const loopbackClientLabel = "로컬 앱 (이름 미확인)";
const clientScopes = [readScope, "offline_access"];
const clientScope = clientScopes.join(" ");
const registrationScopes = new Set([
  ...clientScopes,
  eventWriteScope,
  ...writeDomains.map(writeScope),
]);
const registrationPath = "/reg";
export const resourceUrl = () => oauthOrigin() + "/api/mcp";
let provider: Provider | undefined;

export function clientLabel(redirect: string | undefined, fixed = false) {
  if (redirect === claudeRedirect) return "Claude";
  if (
    redirect === chatgptRedirect ||
    (fixed && redirect && fixedChatgptRedirect.test(redirect))
  )
    return "ChatGPT";
}

function loopbackAddress(redirect: string) {
  const match = loopbackRedirect.exec(redirect);
  if (match?.[0] === redirect && Number(match[2]) <= 65535) return match[1];
}

function registrationLabel(redirect: string) {
  return loopbackAddress(redirect)
    ? loopbackClientLabel
    : clientLabel(redirect);
}

function oauthClients(): ClientMetadata[] {
  const { claude, chatgpt } = clientsSchema.parse(
    JSON.parse(process.env.MCP_OAUTH_CLIENTS ?? "{}"),
  );
  if (
    (claude && clientLabel(claude.redirect_uri) !== "Claude") ||
    (chatgpt && clientLabel(chatgpt.redirect_uri, true) !== "ChatGPT") ||
    (claude && chatgpt && claude.client_id === chatgpt.client_id)
  )
    throw new Error("Invalid MCP OAuth client settings");
  return [claude, chatgpt].flatMap((client) =>
    client
      ? [
          {
            client_id: client.client_id,
            client_secret: client.client_secret,
            redirect_uris: [client.redirect_uri],
            token_endpoint_auth_method: client.client_secret
              ? (client.client_secret_method ?? "client_secret_basic")
              : "none",
            response_types: ["code"],
            grant_types: ["authorization_code", "refresh_token"],
            scope: clientScope,
          },
        ]
      : [],
  );
}

const registrationMetadata = z.object({
  redirect_uris: z.tuple([z.string()]),
  application_type: z.enum(["web", "native"]).optional(),
  response_types: z.tuple([z.literal("code")]),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .max(2)
    .refine((grants) => grants.includes("authorization_code")),
  token_endpoint_auth_method: z.enum([
    "none",
    "client_secret_basic",
    "client_secret_post",
  ]),
  scope: z
    .string()
    .refine((value) =>
      value.split(/ +/).every((scope) => registrationScopes.has(scope)),
    )
    .optional(),
});

export async function registeredClientDetails(clientId: unknown) {
  if (typeof clientId !== "string") return undefined;
  const redirectUris = (await oauthProvider().Client.find(clientId))
    ?.redirectUris;
  if (redirectUris?.length !== 1) return undefined;
  // The provider can only load a per-app callback from a fixed registration.
  const redirect = redirectUris[0];
  const address = loopbackAddress(redirect);
  if (address) return { label: loopbackClientLabel, loopbackAddress: address };
  const label = clientLabel(redirect, true);
  if (label) return { label };
}

export async function registeredClientLabel(clientId: unknown) {
  return (await registeredClientDetails(clientId))?.label;
}

export function oauthProvider() {
  if (provider) return provider;
  const cookieKey = z.string().min(43).parse(process.env.MCP_OAUTH_COOKIE_KEY);
  const keys = JSON.parse(
    process.env.MCP_OAUTH_JWKS ?? "{}",
  ) as Configuration["jwks"];
  if (!keys?.keys.length || keys.keys.some((key) => !("d" in key)))
    throw new Error("Missing MCP OAuth signing keys");
  const issuer = new Provider(oauthOrigin() + oauthMount, {
    adapter: OAuthAdapter,
    jwks: keys,
    clients: oauthClients(),
    routes: { registration: registrationPath },
    extraClientMetadata: {
      properties: ["redirect_uris"],
      validator(ctx, _key, _value, metadata) {
        if (ctx?.oidc.route !== "registration") return;
        const parsed = registrationMetadata.safeParse(metadata);
        const redirect = parsed.data?.redirect_uris[0];
        const label = redirect && registrationLabel(redirect);
        if (
          !parsed.success ||
          !label ||
          (parsed.data.application_type === "native" &&
            label !== loopbackClientLabel)
        )
          throw new errors.InvalidClientMetadata(
            "Unsupported MCP client metadata",
          );
        const {
          client_id,
          client_id_issued_at,
          client_secret,
          client_secret_expires_at,
        } = metadata;
        // Only retain policy-controlled metadata and provider-issued credentials.
        for (const key of Object.keys(metadata)) delete metadata[key];
        Object.assign(metadata, parsed.data, {
          client_id,
          client_id_issued_at,
          client_secret,
          client_secret_expires_at,
          client_name: label,
          // oidc-provider ignores loopback port differences for native clients.
          application_type: "web",
          scope: clientScope,
          grant_types: ["authorization_code", "refresh_token"],
        });
      },
    },
    cookies: {
      keys: [cookieKey],
      short: { signed: true, secure: true, sameSite: "lax" },
      long: { signed: true, secure: true, sameSite: "lax" },
    },
    scopes: clientScopes,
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
      registration: { enabled: true, issueRegistrationAccessToken: false },
      registrationManagement: { enabled: false },
      clientIdMetadataDocument: { enabled: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resourceUrl(),
        useGrantedResource: () => true,
        async getResourceServerInfo(_ctx, requested) {
          if (requested !== resourceUrl()) throw new errors.InvalidTarget();
          return {
            scope: [
              readScope,
              ...enabledWriteScopes(await availableWrites()),
            ].join(" "),
            audience: resourceUrl(),
          };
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
    if (ctx.path === "/.well-known/oauth-authorization-server") {
      await next();
      if (ctx.status === 200 && ctx.body && typeof ctx.body === "object")
        Object.assign(ctx.body, {
          scopes_supported: [
            ...clientScopes,
            ...enabledWriteScopes(await availableWrites()),
          ],
        });
      return;
    }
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
    if (ctx.path === registrationPath && ctx.method === "POST") {
      if (
        !(await requestAllowed(ipBucket("registration", forwarded), 6)) ||
        !(await requestAllowed("registration:daily", 30, false, "day"))
      ) {
        tooManyRequests();
        return;
      }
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
