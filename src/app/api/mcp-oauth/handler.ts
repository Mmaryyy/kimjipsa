import type { NextApiRequest, NextApiResponse } from "next";
import { createServerClient } from "@supabase/ssr";
import { authenticateAccountClient } from "@/entities/user/index.auth";
import { ApiError, type Database } from "@/shared/api";
import { getSupabaseConfig } from "@/shared/config";
import { z } from "zod";
import {
  availableWrites,
  requestedWrites,
  eventWriteScope,
  writeEnabled,
  writeDomains,
  writeScope,
} from "./write-domains";
import { ipBucket, requestAllowed } from "./rate-limit";
import {
  oauthProvider,
  registeredClientDetails,
  registeredClientLabel,
  resourceUrl,
} from "./provider";
import {
  atomic,
  database,
  interactionPath,
  oauthEnabled,
  oauthMount,
  oauthOrigin,
  oauthUsers,
  oauthIssuerPath,
  OAuthAdapter,
  readScope,
} from "./store";

const interactionInput = z.strictObject({
  uid: z.string().max(128),
  approve: z.boolean(),
  eventAccess: z.enum(["read", "write"]).optional(),
  writes: z.array(z.enum(writeDomains)).max(2).default([]),
});
const grantInput = z.strictObject({ grant: z.string().max(128) });
const uiPath = "/mcp-connect";

function eventAccess(scope: unknown) {
  return writeEnabled() && String(scope).split(" ").includes(eventWriteScope)
    ? "write"
    : "read";
}

async function account(req: NextApiRequest) {
  const { url, key } = getSupabaseConfig();
  const client = createServerClient<
    Database<"admin" | "member" | "child", "google" | "kakao">
  >(url, key, {
    cookies: {
      getAll: () =>
        Object.entries(req.cookies).flatMap(([name, value]) =>
          value === undefined ? [] : [{ name, value }],
        ),
      setAll() {},
    },
  });
  const { user } = await authenticateAccountClient(client);
  if (!oauthUsers().includes(user.id)) return null;
  const [allowed] =
    await database()`select user_id from mcp_oauth_private.allowed_users where user_id = ${user.id}`;
  if (!allowed) return null;
  const { data, error } = await client
    .from("memberships")
    .select("family_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: user.id,
    family: data.family_id,
    label: user.email || "카카오 계정",
  };
}

async function jsonBody(req: NextApiRequest) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 4096) throw new Error("MCP request too large");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function interaction(req: NextApiRequest, res: NextApiResponse) {
  if (
    req.method === "GET" &&
    !req.headers.accept?.includes("application/json")
  ) {
    res.redirect(303, uiPath);
    return;
  }
  const provider = oauthProvider();
  const identity = await account(req).catch((error) => {
    if (error instanceof ApiError && error.status === 401) return undefined;
    if (error instanceof ApiError && error.status < 500) return null;
    throw error;
  });
  const details = await provider.interactionDetails(req, res);
  if (identity === undefined) return res.status(401).end();
  if (
    !identity ||
    (details.session?.accountId && details.session.accountId !== identity.id)
  )
    return res.status(403).end();
  const clientId = details.params.client_id;
  if (typeof clientId !== "string") return res.status(403).end();
  const client = await registeredClientDetails(clientId);
  if (!client) return res.status(403).end();
  const requested = requestedWrites(String(details.params.scope ?? ""));
  const writes = requested.length
    ? (await availableWrites()).filter((domain) => requested.includes(domain))
    : [];
  if (req.method === "GET") {
    if (details.prompt.name === "login") {
      const next = await atomic(async () => {
        const refreshed = await provider.interactionDetails(req, res);
        if (refreshed.uid !== details.uid || refreshed.result) return null;
        return provider.interactionResult(
          req,
          res,
          { login: { accountId: identity.id } },
          { mergeWithLastSubmission: false },
        );
      });
      return next ? res.json({ next }) : res.status(409).end();
    }
    return res.json({
      uid: details.uid,
      client: client.label,
      loopbackAddress: client.loopbackAddress,
      account: identity.label,
      eventAccess: eventAccess(details.params.scope),
      requestedAt: details.iat ? details.iat * 1000 : null,
      ...(writes.length ? { writes } : {}),
    });
  }
  const body = interactionInput.parse(await jsonBody(req));
  const next = await atomic(async () => {
    const refreshed = await provider.interactionDetails(req, res);
    if (
      refreshed.uid !== body.uid ||
      refreshed.result ||
      (refreshed.session?.accountId &&
        refreshed.session.accountId !== identity.id)
    )
      return null;
    if (!body.approve)
      return provider.interactionResult(
        req,
        res,
        { error: "access_denied" },
        { mergeWithLastSubmission: false },
      );
    if (
      refreshed.prompt.name !== "consent" ||
      refreshed.session?.accountId !== identity.id ||
      body.eventAccess !== eventAccess(refreshed.params.scope)
    )
      return null;
    const grant = new provider.Grant({
      accountId: identity.id,
      clientId: clientId,
    });
    const refreshedWrites = requestedWrites(
      String(refreshed.params.scope ?? ""),
    );
    const approved = writes.filter(
      (domain) =>
        refreshedWrites.includes(domain) && body.writes.includes(domain),
    );
    const domainScopes = approved.map(writeScope);
    if (body.eventAccess === "write") domainScopes.unshift(eventWriteScope);
    grant.addResourceScope(
      resourceUrl(),
      [readScope, ...domainScopes].join(" "),
    );
    const declined = refreshedWrites.filter(
      (domain) => !approved.includes(domain),
    );
    // Record declined scopes so the provider can finish consent without granting them.
    if (declined.length)
      grant.rejectResourceScope(resourceUrl(), declined.map(writeScope));
    // oidc-provider checks requested server scopes separately from resource scopes.
    const scopes = String(refreshed.params.scope).split(" ");
    for (const scope of [readScope, "offline_access"]) {
      if (scopes.includes(scope)) grant.addOIDCScope(scope);
    }
    const grantId = await grant.save();
    await database()`insert into mcp_oauth_private.connections (id, user_id, family_id, client_id, event_access)
      values (${grantId}, ${identity.id}, ${identity.family}, ${clientId}, ${body.eventAccess})`;
    if (approved.length) {
      await database()`select mcp_oauth_private.grant_writes(${grantId}, ${approved}::text[])`;
    }
    return provider.interactionResult(
      req,
      res,
      { consent: { grantId } },
      { mergeWithLastSubmission: true },
    );
  });
  if (!next) return res.status(409).end();
  return res.json({ next });
}

async function connections(req: NextApiRequest, res: NextApiResponse) {
  const identity = await account(req).catch(() => null);
  if (!identity) return res.status(401).end();
  if (req.method === "GET") {
    const grants =
      await database()`select id, client_id, approved_at from mcp_oauth_private.connections
      where user_id = ${identity.id} and revoked_at is null and expires_at > now()`;
    return res.json(
      await Promise.all(
        grants.map(async (grant) => ({
          id: grant.id,
          client: (await registeredClientLabel(grant.client_id)) ?? "연결",
          approvedAt: grant.approved_at,
        })),
      ),
    );
  }
  const { grant } = grantInput.parse(await jsonBody(req));
  await atomic(async () => {
    const [row] =
      await database()`update mcp_oauth_private.connections set revoked_at = now()
      where id = ${grant} and user_id = ${identity.id} and revoked_at is null returning id`;
    if (row) {
      await new OAuthAdapter("Grant").revokeByGrantId(grant);
      await oauthProvider()
        .Grant.find(grant)
        .then((stored) => stored?.destroy());
    }
  });
  return res.status(204).end();
}

export async function mcpOAuthHandler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!oauthEnabled()) return res.status(404).end();
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  try {
    const origin = oauthOrigin();
    const url = new URL(req.url ?? "", origin);
    if (url.pathname === oauthIssuerPath) {
      url.pathname = oauthMount + "/.well-known/oauth-authorization-server";
    }
    const path = url.pathname.slice(oauthMount.length);
    if (
      url.origin !== origin ||
      !url.pathname.startsWith(oauthMount + "/") ||
      url.search.length > 4096
    )
      return res.status(400).end();
    if (
      req.method === "POST" &&
      !(
        Number(req.headers["content-length"]) > 0 &&
        Number(req.headers["content-length"]) <= 8192
      )
    )
      return res.status(413).end();

    // The provider only sees the configured public host and scheme.
    req.headers["x-forwarded-proto"] = "https";
    req.headers["x-forwarded-host"] = new URL(origin).host;
    if (path === "/interaction" || path === "/connections") {
      if (req.method !== "GET" && req.method !== "POST")
        return res.status(405).end();
      if (
        req.method === "POST" &&
        (req.headers.origin !== origin ||
          !req.headers["content-type"]?.startsWith("application/json"))
      )
        return res.status(403).end();
      if (
        !(await requestAllowed(
          ipBucket("interaction", req.headers["x-forwarded-for"]),
          120,
        ))
      )
        return res.setHeader("Retry-After", "60").status(429).end();
      if (url.pathname === interactionPath) return await interaction(req, res);
      return await connections(req, res);
    }
    if (path === "/reg" && req.method !== "POST") return res.status(405).end();
    if (
      ![
        "/auth",
        "/auth/resume",
        "/token",
        "/reg",
        "/jwks",
        "/.well-known/oauth-authorization-server",
      ].includes(path) &&
      !/^\/auth\/[^/]+$/.test(path)
    )
      return res.status(404).end();
    req.url = path + url.search;
    Object.assign(req, { baseUrl: oauthMount });
    return await oauthProvider().callback()(req, res);
  } catch {
    if (!res.headersSent) res.status(503).end();
  }
}
