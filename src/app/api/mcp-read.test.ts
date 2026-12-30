import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpRead } from "./mcp-read";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/shared/config", () => ({
  getSupabaseConfig: () => ({ url: "https://example.invalid", key: "fixture" }),
}));

const secret = "a".repeat(64);
const context = { params: Promise.resolve({ secret }) };
const invoke = (method: string, params = {}) =>
  mcpRead(
    new Request(`https://example.invalid/api/mcp/${secret}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    context,
  );

function reply(data: unknown) {
  rpc.mockReturnValueOnce({ abortSignal: async () => ({ data, error: null }) });
}

afterEach(() => {
  vi.unstubAllEnvs();
  rpc.mockReset();
});

describe("CAL-18 / CART-01 비밀 주소 MCP", () => {
  it("기본 비활성 상태에서는 DB를 조회하지 않는다", async () => {
    vi.stubEnv("MCP_READ_ENABLED", "");
    expect((await invoke("tools/list")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("폐기·한도 초과 상태에서는 도구를 공개하지 않는다", async () => {
    vi.stubEnv("MCP_READ_ENABLED", "true");
    reply({ status: "denied" });
    expect((await invoke("tools/list")).status).toBe(404);
    reply({ status: "limited" });
    expect((await invoke("tools/list")).status).toBe(429);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("mcp_list_todos", {
      secret,
      page_size: 0,
    });
  });

  it("조회 도구 두 개만 공개하고 사용자 인수는 거부한다", async () => {
    vi.stubEnv("MCP_READ_ENABLED", "true");
    reply({ status: "ok" });
    const listed = await (await invoke("tools/list")).text();
    expect(listed).toContain("list_todos");
    expect(listed).toContain("list_shopping_items");
    expect(listed.match(/"readOnlyHint":true/g)).toHaveLength(2);
    expect(listed).not.toContain("list_events");
    expect(listed).not.toContain("create_event");
    expect(listed).not.toContain("update_event");
    expect(listed).not.toContain(secret);
    expect(listed).not.toContain("write_");

    rpc.mockClear();
    reply({ status: "ok" });
    const rejected = await invoke("tools/call", {
      name: "list_todos",
      arguments: { user_id: "foreign-user" },
    });
    expect(await rejected.text()).toMatch(/error|isError/);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("DB가 반환한 비공개 필드는 응답에서 제거한다", async () => {
    vi.stubEnv("MCP_READ_ENABLED", "true");
    reply({ status: "ok" });
    reply({
      status: "ok",
      items: [
        {
          title: "fixture",
          due_on: null,
          visibility: "shared",
          completed: false,
          owner_id: "do-not-return",
          secret,
        },
      ],
      nextCursor: null,
    });
    const response = await invoke("tools/call", { name: "list_todos" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const text = await response.text();
    expect(text).toContain("fixture");
    expect(text).not.toContain("do-not-return");
    expect(text).not.toContain(secret);
  });
});
