import "server-only";
import {
  availableWrites,
  enabledWriteScopes,
  eventWriteScope,
  writeEnabled,
} from "./write-domains";
import { registerWriteTools } from "./write-tools";
import { ipBucket, requestAllowed } from "./rate-limit";
import { readMcpTransport } from "../mcp-read";
import { registerListEvents } from "./events";
import { registerEventChanges } from "./event-changes";
import {
  claudeOrigin,
  oauthProvider,
  registeredClientLabel,
  resourceUrl,
} from "./provider";
import {
  oauthEnabled,
  oauthMount,
  oauthOrigin,
  oauthUsers,
  readPage,
  readScope,
  resourceMetadataPath,
} from "./store";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
export async function protectedResource() {
  if (!oauthEnabled()) return new Response(null, { status: 404, headers });
  try {
    return Response.json(
      {
        resource: resourceUrl(),
        authorization_servers: [oauthOrigin() + oauthMount],
        scopes_supported: [
          readScope,
          ...enabledWriteScopes(await availableWrites()),
        ],
        bearer_methods_supported: ["header"],
      },
      { headers },
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}

export async function oauthMcp(request: Request) {
  if (!oauthEnabled()) return new Response(null, { status: 404, headers });
  try {
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== oauthOrigin() && origin !== claudeOrigin)
      return new Response(null, { status: 403, headers });
    function denied(reason: string, scope = readScope) {
      console.warn("mcp_oauth_denied " + reason);
      return new Response(null, {
        status: 401,
        headers: {
          ...headers,
          "WWW-Authenticate": `Bearer resource_metadata="${oauthOrigin() + resourceMetadataPath}", scope="${scope}"`,
        },
      });
    }
    const authorization = request.headers.get("authorization");
    const bearer = /^Bearer ([A-Za-z0-9_-]{20,512})$/i.exec(
      authorization ?? "",
    );
    if (authorization === null) {
      const scopes = [
        readScope,
        ...enabledWriteScopes(await availableWrites()),
      ];
      return denied("bearer_missing", scopes.join(" "));
    }
    if (!bearer) return denied("bearer_invalid");
    if (
      !(await requestAllowed(
        ipBucket("bearer", request.headers.get("x-forwarded-for")),
        120,
      ))
    ) {
      return new Response(null, {
        status: 429,
        headers: { ...headers, "Retry-After": "60" },
      });
    }
    const token = await oauthProvider().AccessToken.find(bearer[1]);
    if (!token) return denied("token_unavailable");
    if (!token.accountId || !token.grantId || !token.clientId)
      return denied("token_identity_missing");
    if (token.aud !== resourceUrl()) return denied("audience_mismatch");
    if (!token.scopes.has(readScope)) return denied("scope_mismatch");
    if (!oauthUsers().includes(token.accountId))
      return denied("account_not_allowed");
    if (
      origin === claudeOrigin &&
      (await registeredClientLabel(token.clientId)) !== "Claude"
    )
      return new Response(null, { status: 403, headers });
    const { accountId, grantId, clientId } = token;
    const active = await readPage("todos", grantId, accountId, 0);
    if (
      !active ||
      typeof active !== "object" ||
      !("status" in active) ||
      active.status !== "ok"
    )
      return denied("connection_not_active");
    const domains = await availableWrites();
    const read = (
      rpc: "mcp_list_todos" | "mcp_list_shopping_items",
      limit: number,
      cursor?: string,
    ) =>
      readPage(
        rpc === "mcp_list_todos" ? "todos" : "shopping",
        grantId,
        accountId,
        limit,
        cursor,
      );
    return await readMcpTransport(
      request,
      read,
      (server) => {
        registerListEvents(server, grantId, accountId);
        if (writeEnabled() && token.scopes.has(eventWriteScope))
          registerEventChanges(server, grantId, accountId);
        registerWriteTools(server, domains, token.scopes, {
          accountId,
          grantId,
          clientId,
        });
      },
      {
        token: "",
        clientId,
        scopes: [...token.scopes],
        resourceMetadataUrl: oauthOrigin() + resourceMetadataPath,
      },
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
