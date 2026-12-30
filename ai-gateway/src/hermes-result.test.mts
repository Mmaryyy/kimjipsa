// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentResultSchema } from "../../src/entities/chat-message/model/chat.schema.ts";
import { configSchema } from "./config.mts";
import {
  contextSchema,
  HermesRuntime,
  runtimeConfigSchema,
} from "./hermes.mts";

const actorId = "30000000-0000-4000-8000-000000000003";
const context = contextSchema.parse({
  kind: "chat",
  actorId,
  visibility: "private",
  now: "2026-12-22T13:05:00Z",
  message: {
    text: "결혼 프로젝트 상견례 날짜를 3/27로 수정해줘",
    attachment_ids: [],
  },
  history: [],
  cart: [],
  events: [],
  eventCategories: [],
  calendarRange: { start: "2026-12-22", end: "2027-01-22" },
  memories: [],
  inventory: [],
  units: [],
  categories: [],
  locations: [],
  attachments: [],
});
const configuration = runtimeConfigSchema.parse({
  familyId: actorId,
  workerId: actorId,
  connectionMode: "local",
  capabilitiesVersion: 2,
  version: 1,
  memoryVersion: 1,
  name: "집사",
  memoryEnabled: false,
});
function runOutput(output: string) {
  const runtime = new HermesRuntime(
    configSchema.parse({
      appUrl: "http://localhost:3000",
      supabaseUrl: "https://example.com",
      supabaseAnonKey: "fixture",
      workerEmail: "worker@example.com",
      hermesCommand: "hermes",
      hermesPython: "python3",
      hermesProfile: "/unused",
    }),
    true,
  );
  vi.spyOn(runtime, "start").mockResolvedValue();
  vi.spyOn(runtime, "call").mockResolvedValue({ status: "completed", output });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ run_id: "fixture-run" })),
  );
  return runtime.run(
    "fixture-job",
    configuration,
    context,
    [],
    new AbortController().signal,
    async () => {},
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("BOT-07 프로젝트 조회 중간 응답", () => {
  it.each([undefined, "10000000-0000-4000-8000-000000000001"])(
    "모델이 조회에 text 빈 문자열을 반환해도 목록·상세 조회로 전달해요: %s",
    async (projectId) => {
      // Same shape observed in the approved synthetic live-model reproduction.
      const output = {
        kind: "projects",
        text: "",
        requestQuote: context.message.text,
        items: [],
        actions: [],
        memories: [],
        query: "",
        sources: [],
        choices: [],
        awaitingAnswer: false,
        ...(projectId ? { projectId } : {}),
      };
      await expect(runOutput(JSON.stringify(output))).resolves.toMatchObject(
        output,
      );
    },
  );
  it.each(["calendar", "search"])(
    "화면에 표시하지 않는 %s 조회도 빈 설명을 허용해요",
    (kind) => {
      expect(
        agentResultSchema.safeParse({ kind, text: "", choices: [] }).success,
      ).toBe(true);
    },
  );
  it.each(["reply", "summary", "action_proposal", "receipt"])(
    "사용자에게 표시하는 %s 최종 결과는 여전히 빈 답변을 거절해요",
    (kind) => {
      const result = agentResultSchema.safeParse({
        kind,
        text: "  ",
        actions: [{ domain: "cart", label: "추가", payload: {}, expected: {} }],
        items: [
          {
            name: "우유",
            quantity: 1,
            unit_id: null,
            inventory_item_id: null,
            category_id: null,
            location_id: null,
            expires_on: null,
          },
        ],
      });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(
          result.error.issues.some((issue) => issue.path[0] === "text"),
        ).toBe(true);
    },
  );
});
