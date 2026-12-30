import "server-only";
import { ipBucket, requestAllowed } from "./rate-limit";
import { readMcpTransport } from "../mcp-read";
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
export function protectedResource() {
  if (!oauthEnabled()) return new Response(null, { status: 404, headers });
  try {
    return Response.json(
      {
        resource: resourceUrl(),
        authorization_servers: [oauthOrigin() + oauthMount],
        scopes_supported: [readScope],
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
    const denied = () =>
      new Response(null, {
        status: 401,
        headers: {
          ...headers,
          "WWW-Authenticate": `Bearer resource_metadata="${oauthOrigin() + resourceMetadataPath}", scope="${readScope}"`,
        },
      });
    const bearer = /^Bearer ([A-Za-z0-9_-]{20,512})$/i.exec(
      request.headers.get("authorization") ?? "",
    );
    if (!bearer) return denied();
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
    if (
      !token?.accountId ||
      !token.grantId ||
      token.aud !== resourceUrl() ||
      !token.scopes.has(readScope) ||
      !oauthUsers().includes(token.accountId)
    )
      return denied();
    if (
      origin === claudeOrigin &&
      (await registeredClientLabel(token.clientId)) !== "Claude"
    )
      return new Response(null, { status: 403, headers });
    const { accountId, grantId } = token;
    const active = await readPage("todos", grantId, accountId, 0);
    if (
      !active ||
      typeof active !== "object" ||
      !("status" in active) ||
      active.status !== "ok"
    )
      return denied();
    return await readMcpTransport(request, (rpc, limit, cursor) =>
      readPage(
        rpc === "mcp_list_todos" ? "todos" : "shopping",
        grantId,
        accountId,
        limit,
        cursor,
      ),
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
