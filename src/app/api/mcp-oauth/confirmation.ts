import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatedClient } from "@/entities/user/index.server";
import { ApiError } from "@/shared/api";
import { registeredClientLabel } from "./provider";
import { oauthEnabled, oauthOrigin, oauthUsers } from "./store";
import { writeEnabled } from "./write-domains";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "frame-ancestors 'none'",
};
const status = z.enum(["pending", "executed", "cancelled", "stale", "expired"]);
const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const details = z.record(z.string(), value);
const preview = z.union([details, z.array(details).max(40), z.null()]);
const resultSchema = z.object({
  status,
  proof: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  client: z.string().optional(),
  domain: z.enum(["todo", "shopping"]).optional(),
  action: z.string().optional(),
  before: preview.optional(),
  after: preview.optional(),
  undoAvailable: z.boolean().optional(),
});

function failure(status: number) {
  return new NextResponse(null, { status, headers });
}

export async function confirmMcpWrite(request: NextRequest) {
  if (!oauthEnabled() || !writeEnabled()) return failure(404);
  try {
    const decision =
      request.method === "POST"
        ? z
            .enum(["approve", "cancel"])
            .safeParse(request.headers.get("x-mcp-decision"))
        : undefined;
    if (
      decision &&
      (!decision.success || request.headers.get("origin") !== oauthOrigin())
    )
      return failure(403);
    const reference = z
      .uuid()
      .safeParse(request.headers.get("x-mcp-reference"));
    if (!reference.success) return failure(404);
    const cookie = "__Secure-mcp-confirm-" + reference.data;
    const proof = request.cookies.get(cookie)?.value;
    if (decision && !proof) return failure(403);
    const { client, user } = await authenticatedClient();
    if (!oauthUsers().includes(user.id)) return failure(404);
    const { data, error } = await client
      .rpc("mcp_write_confirmation", {
        reference: reference.data,
        ...(decision?.success ? { proof, decision: decision.data } : {}),
      })
      .abortSignal(AbortSignal.timeout(5000));
    if (error) return failure(error.code === "PGRST202" ? 404 : 503);
    if (!data) return failure(404);
    const {
      proof: issuedProof,
      client: clientId,
      ...result
    } = resultSchema.parse(data);
    const label = clientId ? await registeredClientLabel(clientId) : undefined;
    if (clientId && !label) return failure(404);
    const response = NextResponse.json(
      {
        ...result,
        ...(label
          ? { client: label, account: user.email || "카카오 계정" }
          : {}),
      },
      { headers },
    );
    if (issuedProof)
      response.cookies.set(cookie, issuedProof, {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        path: "/api/mcp/confirmation",
        maxAge: 300,
      });
    return response;
  } catch (error) {
    return failure(error instanceof ApiError ? error.status : 503);
  }
}
