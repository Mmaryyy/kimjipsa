// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { categoryColorHex } from "@/shared/lib";
import { oauthMcp } from "./resource";

const { sql, scopes } = vi.hoisted(() => ({
  sql: Object.assign(vi.fn(), { json: (value: unknown) => value }),
  scopes: new Set<string>(),
}));
const origin = "https://calendar.example.invalid";
const url = origin + "/api/mcp";
const user = "10000000-0000-4000-8000-000000000001";
const partner = "10000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000003";
const category = "10000000-0000-4000-8000-000000000004";
const state = "10000000-0000-4000-8000-000000000005";
const date = "2026-12-30";
const day = { start: date, end: date };
const event = {
  id,
  owner_id: partner,
  visibility: "shared",
  kind: "event",
  start_date: date,
  end_date: date,
  start_time: null,
  end_time: null,
  is_all_day: true,
  event_details: {
    title: "여행",
    category_id: category,
    memo: "비공개 메모",
    place: "장소 원문",
  },
};
const empty = { status: "ok", records: [], exceptions: [], categories: [] };
const write = "kimjipsa:events:write";

vi.mock("server-only", () => ({}));
vi.mock("./provider", () => ({
  resourceUrl: () => url,
  oauthProvider: () => ({
    AccessToken: {
      find: async () => ({
        accountId: user,
        grantId: "grant",
        clientId: "fixture-client",
        aud: url,
        scopes,
      }),
    },
  }),
  claudeOrigin: "https://claude.ai",
}));
vi.mock("./rate-limit", () => ({
  requestAllowed: async () => true,
  ipBucket: () => "fixture",
}));
vi.mock("./store", () => ({
  oauthEnabled: () => true,
  oauthOrigin: () => origin,
  oauthUsers: () => [user],
  readScope: "kimjipsa:read",
  resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
  readPage: async () => ({ status: "ok" }),
  database: () => sql,
}));

vi.mock("./write-domains", async (original) => ({
  ...(await original<object>()),
  availableWrites: async () => [],
  writeEnabled: () => true,
}));

beforeEach(() => {
  sql.mockReset();
  scopes.clear();
  scopes.add("kimjipsa:read");
});

async function invoke(name?: string, args = {}, extra = {}, modern = false) {
  const method = name ? "tools/call" : "tools/list";
  const version = "2026-07-28";
  const response = await oauthMcp(
    new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer fixture-not-a-real-credential",
        ...(modern && {
          "mcp-method": method,
          "mcp-name": name ?? "",
          "mcp-protocol-version": version,
        }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...(name && { name, arguments: args }),
          ...(modern && {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": version,
              "io.modelcontextprotocol/clientCapabilities": {
                elicitation: { form: {} },
              },
            },
          }),
          ...extra,
        },
      }),
    }),
  );
  const text = await response.text();
  expect(response.status, text.slice(0, 500)).toBe(200);
  const data =
    text
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice(5) ?? text;
  const message = JSON.parse(data);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(256 * 1024);
  return message.result ?? message;
}

function reply(data: unknown) {
  sql.mockResolvedValueOnce([{ data }]);
}

async function list(data: unknown, args = {}) {
  reply(data);
  const result = await invoke("list_events", { ...day, ...args });
  expect(result.content).toEqual([
    { type: "text", text: JSON.stringify(result.structuredContent) },
  ]);
  expect(result.structuredContent.nextCursor).toBeNull();
  return result.structuredContent.items;
}

describe("CAL-02/04/14 BOT-10 MCP 일정 조회", () => {
  it("조회 도구에 읽기 전용 힌트와 날짜·개수 스키마를 제공한다", async () => {
    const { tools } = await invoke();
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
      "list_todos",
      "list_shopping_items",
      "list_events",
    ]);
    for (const tool of tools)
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
    expect(tools[2]).toMatchObject({
      description:
        "우리 가정의 공유 일정과 내 개인 일정을 기간으로 조회합니다.",
      inputSchema: {
        required: ["start", "end"],
        properties: { limit: { minimum: 1, maximum: 200, default: 100 } },
      },
    });
  });

  it("CAL-14 음력 반복의 해당 연도 양력 회차만 반환하고 타인 개인 일정은 제외한다", async () => {
    const series = {
      ...event,
      recurrence: "lunar_yearly:12-29",
      start_date: "2027-02-05",
      end_date: "2027-02-05",
    };
    const data = {
      ...empty,
      records: [series, { ...series, id: state, visibility: "private" }],
    };
    const items = await list(data, { start: "2028-01-01", end: "2028-02-29" });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id,
      start_date: "2028-01-25",
      lunar_date: "12-29",
      recurrence: "lunar_yearly",
      url: origin + "/calendar?event=" + id + "~2028-01-25",
    });
  });

  it("빈 기간은 두 응답 모두 빈 배열을 포함한다", async () => {
    expect(await list(empty)).toEqual([]);
    expect(sql.mock.calls[0].slice(1)).toEqual(["grant", user, date, date]);
  });

  it("CAL-14 첫 회차를 취소한 장기 반복 일정도 시작 순으로 limit을 채운다", async () => {
    const series = {
      ...event,
      start_date: "2000-01-01",
      end_date: "2030-01-01",
      recurrence: "daily",
    };
    const items = await list(
      {
        ...empty,
        records: [series],
        exceptions: [
          {
            ...series,
            event_id: id,
            original_date: series.start_date,
            cancelled: true,
            event_details: null,
          },
        ],
      },
      { limit: 2 },
    );
    expect(
      items.map((item: { start_date: string }) => item.start_date),
    ).toEqual(["2000-01-02", "2000-01-03"]);
  });

  it("CAL-06/14 SCN-CAL-9 매년 기념일과 4자리 연도의 마지막 날을 전개한다", async () => {
    const items = await list(
      {
        ...empty,
        records: [
          {
            ...event,
            kind: "dday",
            start_date: "2025-12-31",
            end_date: "2025-12-31",
          },
          { ...event, recurrence: "daily" },
        ],
      },
      { start: "9999-12-31", end: "9999-12-31" },
    );
    expect(items).toHaveLength(2);
    expect(
      items.map((item: { start_date: string }) => item.start_date),
    ).toEqual(["9999-12-31", "9999-12-31"]);
  });

  it("SCN-CAL-1 여러 날 일정은 양쪽 경계에 걸쳐도 실제 날짜를 유지하고 한국 시작 시각 순으로 나열한다", async () => {
    const timed = {
      ...event,
      is_all_day: false,
      start_time: "14:00:00",
      end_time: "15:00:00",
    };
    const items = await list({
      ...empty,
      categories: [{ id: category, color: "sage" }],
      records: [
        timed,
        { ...event, start_date: "2026-12-29" },
        { ...timed, start_time: "09:30:00", end_date: "2027-01-01" },
        { ...event, start_date: "2026-12-31", end_date: "2026-12-31" },
      ],
    });
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      id,
      title: "여행",
      all_day: true,
      start_date: "2026-12-29",
      end_date: date,
      start_at: null,
      end_at: null,
      color: categoryColorHex.sage,
      starred: false,
      visibility: "shared",
      url: origin + "/calendar?event=" + id,
    });
    expect(items[1].start_at).toBe(date + "T09:30:00+09:00");
    expect(items[1].end_at).toBe("2027-01-01T15:00:00+09:00");
    expect(items[2].start_at).toBe(date + "T14:00:00+09:00");
    expect(JSON.stringify(items)).not.toMatch(/비공개 메모|장소 원문|owner_id/);
  });

  it("CAL-14 취소·이동한 반복 회차와 이전에 시작한 기간 회차를 펼친다", async () => {
    const series = {
      ...event,
      start_date: "2026-12-22",
      end_date: "2026-12-23",
      recurrence: "weekly",
    };
    const moved = {
      ...event,
      event_id: id,
      original_date: "2026-12-22",
      cancelled: false,
      start_date: "2026-12-31",
      end_date: "2026-12-31",
      event_details: { title: "이동", category_id: category },
    };
    const items = await list(
      {
        ...empty,
        records: [series],
        exceptions: [
          moved,
          {
            ...moved,
            original_date: "2027-01-05",
            cancelled: true,
            event_details: null,
          },
        ],
      },
      { end: "2027-01-12" },
    );
    expect(
      items.map((item: { start_date: string }) => item.start_date),
    ).toEqual(["2026-12-29", "2026-12-31", "2027-01-12"]);
    expect(items[1]).toMatchObject({
      id,
      title: "이동",
      url: origin + "/calendar?event=" + id + "~2026-12-22",
      color: null,
    });
  });

  it("SCN-CAL-2/4 DB 응답에 배우자 개인 일정과 예외가 섞여도 본인 개인 일정과 공유 일정만 반환한다", async () => {
    const secret = { ...event, visibility: "private", recurrence: "daily" };
    const items = await list({
      ...empty,
      records: [
        secret,
        { ...event, id: partner, visibility: "private", owner_id: user },
        { ...event, id: user },
      ],
      exceptions: [
        {
          ...event,
          event_id: id,
          original_date: date,
          cancelled: false,
          event_details: { ...event.event_details, title: "노출 금지" },
        },
      ],
    });
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(
      expect.objectContaining({ id: partner, visibility: "private" }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({ id: user, visibility: "shared" }),
    );
    expect(JSON.stringify(items)).not.toMatch(/노출 금지|000000000003/);
  });

  it.each([
    {},
    { start: date },
    { end: date },
    { ...day, end: "2026-12-29" },
    { ...day, start: "2026-02-29" },
    { start: "2026-12-01", end: "2027-02-01" },
    { ...day, limit: 0 },
    { ...day, limit: 201 },
    { ...day, limit: 1.2 },
    { ...day, user_id: partner },
  ])("잘못된 범위·인수 %o를 거부한다", async (args) => {
    expect(await invoke("list_events", args)).toMatchObject({ isError: true });
    expect(sql).not.toHaveBeenCalled();
  });

  it("양끝 포함 62일과 기본 100건, 최대 200건, 256 KiB를 지킨다", async () => {
    const data = { ...empty, records: Array(210).fill(event) };
    expect(
      await list(data, { start: "2026-12-01", end: "2027-01-31" }),
    ).toHaveLength(100);
    expect(await list(data, { limit: 200 })).toHaveLength(200);
    const long = {
      ...event,
      event_details: { ...event.event_details, title: '가"'.repeat(1500) },
    };
    const items = await list(
      { ...empty, records: Array(200).fill(long) },
      { limit: 200 },
    );
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(200);
  });
});

describe("BOT-07 CAL-01/05 MCP 일정 등록과 수정", () => {
  const input = { title: "여행", start_date: date };
  const pending = {
    status: "pending",
    confirmation: state,
    ...input,
    end_date: date,
    previous_title: null,
    previous_date: null,
    all_day: true,
    start_time: null,
    end_time: null,
    category: "가족",
    visibility: "shared",
    recurrence: null,
    series_visibility: false,
    made_shared: false,
    remind_before: 30,
  };
  beforeEach(() => {
    scopes.add(write);
  });

  it("쓰기 권한으로만 등록·수정을 공개하고 확인을 지원하지 않는 요청과 직접 승인 인수를 거부한다", async () => {
    const { tools } = await invoke();
    expect(tools.slice(3)).toMatchObject([
      { name: "create_event", annotations: { readOnlyHint: false } },
      { name: "update_event", annotations: { readOnlyHint: false } },
    ]);
    for (const tool of tools.slice(3)) {
      expect(tool.inputSchema.properties.lunar_date.pattern).toBeTruthy();
      expect(JSON.stringify(tool.inputSchema.properties.recurrence)).toContain(
        "lunar_yearly",
      );
    }
    expect(await invoke("create_event", input)).toMatchObject({
      isError: true,
    });
    expect(
      await invoke("create_event", { ...input, confirmed: true }, {}, true),
    ).toMatchObject({ isError: true });
    expect(sql).not.toHaveBeenCalled();
  });

  it.each(["create_event", "update_event"])(
    "%s 확인창의 승인만 원래 요청과 함께 전달한다",
    async (name) => {
      const args = name === "create_event" ? input : { id, title: "여행" };
      reply(pending);
      const result = await invoke(name, args, {}, true);
      expect(result).toMatchObject({
        resultType: "input_required",
        requestState: state,
        inputRequests: { save: { method: "elicitation/create" } },
      });
      expect(result.inputRequests.save.params.message).toContain("여행");
      expect(sql.mock.calls[0].slice(-3)).toEqual([args, null, null]);
      reply({ status: "saved", id, occurrence_date: null });
      const saved = await invoke(
        name,
        args,
        {
          requestState: state,
          inputResponses: {
            save: { action: "accept", content: { confirm: true } },
          },
        },
        true,
      );
      expect(sql.mock.calls[1].slice(-2)).toEqual([state, true]);
      expect(saved.structuredContent).toEqual({
        status: "saved",
        id,
        url: origin + "/calendar?event=" + id,
      });
    },
  );

  it.each(["create_event", "update_event"])(
    "%s에서 원래 음력과 첫 양력 날짜를 확인한 뒤 같은 요청으로 저장한다",
    async (name) => {
      const args = {
        ...input,
        recurrence: "lunar_yearly",
        lunar_date: "12-29",
        ...(name === "update_event"
          ? { id, occurrence_date: date, scope: "following" }
          : {}),
      };
      reply({
        ...pending,
        recurrence: "lunar_yearly:12-29",
        start_date: "2027-02-05",
        end_date: "2027-02-05",
      });
      const result = await invoke(name, args, {}, true);
      expect(result.inputRequests.save.params.message).toContain(
        "매년 음력 12월 29일",
      );
      expect(result.inputRequests.save.params.message).toContain("2027-02-05");
      const command = sql.mock.calls[0][3];
      expect(command).toMatchObject({
        recurrence: "lunar_yearly:12-29",
        start_date: "2027-02-05",
      });
      expect(command).not.toHaveProperty("lunar_date");
      reply({ status: "saved", id, occurrence_date: "2027-02-05" });
      const done = await invoke(
        name,
        args,
        {
          requestState: state,
          inputResponses: {
            save: { action: "accept", content: { confirm: true } },
          },
        },
        true,
      );
      expect(done.structuredContent.status).toBe("saved");
      expect(sql.mock.calls[1].slice(-3)).toEqual([command, state, true]);
    },
  );

  it.each([
    { recurrence: "lunar_yearly" },
    { recurrence: "lunar_yearly", lunar_date: "13-01" },
    { recurrence: "lunar_yearly", lunar_date: "12-31" },
    { recurrence: "yearly", lunar_date: "12-29" },
  ])("음력 월·일이 빠졌거나 잘못된 조합을 거부한다 (%j)", async (fields) => {
    expect(
      await invoke("create_event", { ...input, ...fields }, {}, true),
    ).toMatchObject({ isError: true });
    expect(sql).not.toHaveBeenCalled();
  });

  it("기존 매년 반복을 바꿀 때 원래 회차부터 음력 날짜를 찾고 단일 변경은 거절한다", async () => {
    const args = {
      id,
      occurrence_date: "2027-05-01",
      scope: "following",
      recurrence: "lunar_yearly",
      lunar_date: "04-23",
    };
    expect(
      await invoke("update_event", { ...args, scope: "single" }, {}, true),
    ).toMatchObject({ isError: true });
    expect(sql).not.toHaveBeenCalled();
    reply({
      ...pending,
      recurrence: "lunar_yearly:04-23",
      start_date: "2027-05-28",
      end_date: "2027-05-28",
    });
    await invoke("update_event", args, {}, true);
    expect(sql.mock.calls[0][3]).toEqual({
      id,
      scope: "following",
      occurrence_date: "2027-05-01",
      start_date: "2027-05-28",
      recurrence: "lunar_yearly:04-23",
    });
  });

  it("확인 취소 시 저장하지 않는다", async () => {
    reply({ status: "cancelled" });
    const result = await invoke(
      "create_event",
      input,
      { requestState: state, inputResponses: { save: { action: "cancel" } } },
      true,
    );
    expect(result.structuredContent).toEqual({ status: "cancelled" });
    expect(sql.mock.calls[0].slice(-2)).toEqual([state, false]);
  });
});
