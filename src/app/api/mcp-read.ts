import "server-only";
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/shared/api";
import { getSupabaseConfig } from "@/shared/config";
import { todoFields } from "@/entities/todo/index.server";
import { cartInputSchema } from "@/entities/cart-item/index.server";

const secretSchema = z.string().regex(/^[0-9a-f]{64}$/);
const pageInput = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.uuid().optional(),
});
const todoOutput = todoFields.extend({ completed: z.boolean() });
const cartOutput = cartInputSchema
  .pick({ name: true, quantity: true })
  .extend({ unit: z.string().nullable(), is_checked: z.boolean() });
const statusSchema = z.object({
  status: z.enum(["ok", "denied", "invalid", "limited"]),
});
export const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const tools = [
  {
    name: "list_todos",
    description: "공유 할 일과 내 개인 할 일을 조회합니다.",
    rpc: "mcp_list_todos",
    item: todoOutput,
  },
  {
    name: "list_shopping_items",
    description: "우리 가정의 미구매 장바구니 품목을 조회합니다.",
    rpc: "mcp_list_shopping_items",
    item: cartOutput,
  },
] as const;

const responseHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
const transportHeaders = [
  "accept",
  "content-type",
  "mcp-protocol-version",
  "mcp-method",
  "mcp-name",
  "mcp-param",
] as const;

function failure(status: number) {
  return new Response(null, {
    status,
    headers: {
      ...responseHeaders,
      ...(status === 429 ? { "Retry-After": "60" } : {}),
    },
  });
}

export async function mcpRead(
  request: Request,
  context: { params: Promise<{ secret: string }> },
) {
  if (process.env.MCP_READ_ENABLED !== "true") return failure(404);
  try {
    const secret = secretSchema.safeParse((await context.params).secret);
    if (!secret.success) return failure(404);
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== url.origin) return failure(403);

    const { url: databaseUrl, key } = getSupabaseConfig();
    const client = createClient<Database>(databaseUrl, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const access = await client
      .rpc("mcp_list_todos", { secret: secret.data, page_size: 0 })
      .abortSignal(AbortSignal.timeout(5_000));
    if (access.error) return failure(503);
    const accessStatus = statusSchema.parse(access.data).status;
    if (accessStatus === "limited") return failure(429);
    if (accessStatus !== "ok") return failure(404);

    return await readMcpTransport(request, async (rpc, limit, cursor) => {
      const result = await client
        .rpc(rpc, {
          secret: secret.data,
          page_size: limit,
          after_id: cursor,
        })
        .abortSignal(AbortSignal.timeout(5_000));
      return result.error ? null : result.data;
    });
  } catch {
    return failure(503);
  }
}

export async function readMcpTransport(
  request: Request,
  read: (
    rpc: (typeof tools)[number]["rpc"],
    limit: number,
    cursor?: string,
  ) => Promise<unknown>,
  register?: (server: McpServer) => void,
  authInfo?: AuthInfo,
) {
  const url = new URL(request.url);
  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: "kimjipsa", version: "1.0.0" });
      for (const tool of tools) {
        const output = z.object({
          items: z.array(tool.item).max(50),
          nextCursor: z.uuid().nullable(),
        });
        server.registerTool(
          tool.name,
          {
            description: tool.description,
            inputSchema: pageInput,
            annotations: readOnlyAnnotations,
          },
          async ({ limit, cursor }) => {
            try {
              const result = await read(tool.rpc, limit, cursor);
              const { status } = statusSchema.parse(result);
              if (status === "ok") {
                const page = output.parse(result);
                return {
                  structuredContent: page,
                  content: [{ type: "text", text: JSON.stringify(page) }],
                };
              }
              if (status === "limited") {
                return {
                  isError: true,
                  content: [
                    { type: "text", text: "잠시 뒤 다시 조회해 주세요." },
                  ],
                };
              }
            } catch {
              // Provider and validation errors can carry request data.
            }
            return {
              isError: true,
              content: [{ type: "text", text: "조회할 수 없어요." }],
            };
          },
        );
      }
      register?.(server);
      return server;
    },
    { logger: {}, maxRequestBodySize: 8_192, maxSubscriptions: 0 },
  );

  const headers = new Headers();
  for (const name of transportHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // The protocol library receives no secret path or request credentials.
  const transportOptions: RequestInit & { duplex: "half" } = {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal,
    duplex: "half",
  };
  const transportRequest = new Request(
    new URL("/api/mcp", url.origin),
    transportOptions,
  );
  const response = await handler.fetch(transportRequest, { authInfo });
  const outgoing = new Headers(response.headers);
  for (const [name, value] of Object.entries(responseHeaders)) {
    outgoing.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    headers: outgoing,
  });
}
