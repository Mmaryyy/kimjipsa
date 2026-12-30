import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { oauthMcp, protectedResource } from "./resource";
import { confirmMcpWrite } from "./confirmation";

const { query, readPage, find, rpc, authenticate } = vi.hoisted(() => ({
  query: vi.fn(),
  readPage: vi.fn(),
  find: vi.fn(),
  rpc: vi.fn(),
  authenticate: vi.fn(),
}));
const origin = "https://mcp.example.invalid";
const resource = origin + "/api/mcp";
const actor = "d30e960b-f7e8-47f9-8975-6e8970b18aad";
const reference = "2b88b7ab-ce04-44b8-8838-0bd737d18dd2";
const read = "kimjipsa:read";
const todo = "kimjipsa:todo:write";

vi.mock("server-only", () => ({}));
vi.mock("./store", async (original) => ({
  ...(await original<object>()),
  oauthOrigin: () => origin,
  oauthUsers: () => [actor],
  database: () => query,
  readPage,
}));
vi.mock("./provider", () => ({
  claudeOrigin: "https://claude.ai",
  registeredClientLabel: async () => "Claude",
  oauthProvider: () => ({ AccessToken: { find } }),
  resourceUrl: () => resource,
}));
vi.mock("./rate-limit", () => ({
  requestAllowed: async () => true,
  ipBucket: () => "fixture",
}));
vi.mock("@/entities/user/index.server", () => ({
  authenticatedClient: authenticate,
}));

function postgresError(code: string, message: string) {
  return Object.setPrototypeOf(
    Object.assign(new Error(message), { code }),
    postgres.PostgresError.prototype,
  );
}

function invoke(method: string, params = {}) {
  return oauthMcp(
    new Request(resource, {
      method: "POST",
      headers: {
        authorization: "Bearer fixture-token-not-a-real-credential",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
}

function token(...scopes: string[]) {
  find.mockResolvedValue({
    accountId: actor,
    grantId: "fixture-grant",
    clientId: "fixture-client",
    aud: resource,
    scopes: new Set(scopes),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "true");
  token(read);
  readPage.mockResolvedValue({ status: "ok", items: [], nextCursor: null });
  authenticate.mockResolvedValue({
    user: { id: actor, email: "fixture@example.invalid" },
    client: { rpc },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("CAL-18 / CART-01 / BOT-07 MCP 쓰기 배포 경계", () => {
  it("일정과 기존 조회·검색 도구는 쓰기 도구와 함께 노출돼도 읽기 전용이다", async () => {
    token(read, todo, "kimjipsa:events:write", "kimjipsa:shopping:write");
    query.mockResolvedValue([{ domains: ["todo", "shopping"] }]);
    const body = await (await invoke("tools/list")).text();
    const data =
      body
        .split("\n")
        .find((line) => line.startsWith("data:"))
        ?.slice(5) ?? body;
    const { tools } = JSON.parse(data).result;
    for (const name of [
      "list_events",
      "list_todos",
      "list_shopping_items",
      "find_todo",
      "find_shopping_item",
      "get_todo_write_status",
      "get_shopping_write_status",
    ]) {
      expect(tools).toContainEqual(
        expect.objectContaining({
          name,
          annotations: expect.objectContaining({
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
          }),
        }),
      );
    }
    for (const name of ["create_event", "update_event"]) {
      expect(tools).toContainEqual(
        expect.objectContaining({
          name,
          annotations: expect.objectContaining({ readOnlyHint: false }),
        }),
      );
    }
  });

  it("플래그가 꺼져 있으면 기존 조회와 발견 응답에 쓰기 SQL을 호출하지 않는다", async () => {
    vi.stubEnv("MCP_OAUTH_WRITE_ENABLED", "false");
    const list = await (await invoke("tools/list")).text();
    expect(list).toContain("list_todos");
    expect(list).toContain("list_shopping_items");
    expect(list).not.toContain("add_todo");
    expect((await (await protectedResource()).json()).scopes_supported).toEqual(
      [read],
    );
    expect(query).not.toHaveBeenCalled();
    expect(
      (await confirmMcpWrite(new NextRequest(resource + "/confirmation")))
        .status,
    ).toBe(404);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it("플래그가 켜져 있어도 SQL 미적용 시 기존 도구의 입출력은 유효하다", async () => {
    query
      .mockRejectedValueOnce(
        postgresError("42883", "fixture missing write function"),
      )
      .mockResolvedValueOnce([{ missing: true }]);
    const response = await invoke("tools/call", {
      name: "list_todos",
      arguments: { limit: 5 },
    });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('"items":[]');
    expect(body).not.toContain("fixture missing");
    expect(readPage).toHaveBeenLastCalledWith(
      "todos",
      "fixture-grant",
      actor,
      5,
      undefined,
    );
  });

  it("쓰기 기능 조회에서 권한 또는 설치된 함수 내부 오류는 읽기 전용으로 숨기지 않는다", async () => {
    query.mockRejectedValueOnce(postgresError("42501", "fixture denied"));
    expect((await invoke("tools/list")).status).toBe(503);
    expect(query).toHaveBeenCalledTimes(1);

    query
      .mockRejectedValueOnce(
        postgresError("42883", "fixture internal missing function"),
      )
      .mockResolvedValueOnce([{ missing: false }]);
    expect((await invoke("tools/list")).status).toBe(503);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("권한이 없는 읽기 토큰에 RFC 6750 재동의 범위를 반환한다", async () => {
    query.mockResolvedValue([{ domains: ["todo"] }]);
    const response = await invoke("tools/call", {
      name: "add_todo",
      arguments: {
        requestKey: reference,
        item: { title: "합성 할 일", due_on: null, visibility: "shared" },
      },
    });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain(
      "insufficient_scope",
    );
    expect(response.headers.get("www-authenticate")).toContain(todo);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("권한 토큰도 요청만 만들며 세션 확인 값은 모델에 반환하지 않는다", async () => {
    token(read, todo);
    query.mockResolvedValueOnce([{ domains: ["todo"] }]).mockResolvedValueOnce([
      {
        result: {
          id: reference,
          status: "pending",
          undoAvailable: false,
          proof: "fixture-private",
        },
      },
    ]);
    const response = await invoke("tools/call", {
      name: "add_todo",
      arguments: {
        requestKey: reference,
        item: { title: "  합성 할 일  ", due_on: null, visibility: "private" },
      },
    });
    const body = await response.text();
    expect(body).toContain("/mcp-connect#" + reference);
    expect(body).not.toContain("fixture-private");
    const proposal = query.mock.calls[1];
    expect(proposal?.[0].join("")).toContain("::text::jsonb");
    expect(proposal?.slice(1, 7)).toEqual([
      "fixture-grant",
      actor,
      "fixture-client",
      "todo",
      "add",
      reference,
    ]);
    expect(JSON.parse(proposal?.[7])).toEqual({
      item: { title: "합성 할 일", due_on: null, visibility: "private" },
    });
  });
});

describe("CAL-18 / CART-07 / BOT-07 브라우저 확인", () => {
  const path = resource + "/confirmation";
  const proof = "a".repeat(64);

  it("GET 미리보기의 세션 확인 값을 HttpOnly 쿠키에만 기록한다", async () => {
    rpc.mockReturnValue({
      abortSignal: async () => ({
        data: {
          status: "pending",
          client: "fixture-client",
          proof,
          domain: "todo",
          action: "add",
          after: { 제목: "합성 할 일" },
        },
      }),
    });
    const response = await confirmMcpWrite(
      new NextRequest(path, { headers: { "x-mcp-reference": reference } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=strict");
    expect(await response.json()).not.toHaveProperty("proof");
    expect(rpc).toHaveBeenCalledWith("mcp_write_confirmation", { reference });
  });

  it("다른 출처와 확인 쿠키 없는 실행을 거부한다", async () => {
    const headers = {
      "x-mcp-reference": reference,
      "x-mcp-decision": "approve",
    };
    const foreign = new NextRequest(path, {
      method: "POST",
      headers: {
        ...headers,
        origin: "https://other.example.invalid",
        cookie: `__Secure-mcp-confirm-${reference}=${proof}`,
      },
    });
    const missing = new NextRequest(path, {
      method: "POST",
      headers: { ...headers, origin },
    });
    expect((await confirmMcpWrite(foreign)).status).toBe(403);
    expect((await confirmMcpWrite(missing)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
