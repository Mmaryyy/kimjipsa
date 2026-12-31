import "server-only";
import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  eventSchema,
  recurrenceLabel,
  lunarRule,
  nextLunarDate,
  alignLunarStart,
} from "@/entities/event/index.server";
import { lunarMonthDaySchema, solarRecurrenceSchema } from "@/shared/lib";
import { database } from "./store";
import { eventUrl, toolError, toolJson } from "./events";

const fields = eventSchema.shape;
const changes = z.strictObject({
  title: fields.title,
  start_date: fields.startDate.describe(
    "양력 시작일 (Asia/Seoul, YYYY-MM-DD). 음력 반복은 이 날부터 처음 돌아오는 음력 날짜에 시작합니다.",
  ),
  end_date: fields.endDate
    .describe("마지막 날 포함. 등록 시 생략하면 시작일과 같습니다.")
    .optional(),
  start_time: fields.startTime
    .describe("한국 시각 HH:mm, null로 시각 해제")
    .optional(),
  end_time: fields.endTime
    .describe("한국 시각 HH:mm, null로 시각 해제")
    .optional(),
  all_day: fields.isAllDay
    .describe("등록 시 시각을 생략하면 기본 종일입니다.")
    .optional(),
  visibility: fields.visibility
    .describe("등록 시 기본 공유(shared)")
    .optional(),
  category: z
    .string()
    .trim()
    .min(1)
    .describe("가정의 카테고리 이름. 등록 시 기본은 첫 카테고리")
    .optional(),
  place: fields.place.optional(),
  memo: fields.memo.optional(),
  remind_before: fields.remindBefore.removeDefault().optional(),
  recurrence: z
    .enum([...solarRecurrenceSchema.options, "lunar_yearly"])
    .nullable()
    .optional()
    .describe(
      "반복 간격. 음력 생신은 lunar_yearly와 lunar_date를 함께 지정하세요. null로 반복 해제",
    ),
  lunar_date: lunarMonthDaySchema
    .optional()
    .describe(
      "매년 음력 평달의 월·일 MM-DD. 예를 들어 음력 12월 29일은 12-29. 30일이 없는 달은 29일에 표시합니다.",
    ),
});
const updateFields = changes
  .partial()
  .extend({
    id: z.uuid().describe("list_events에서 확인한 일정 UUID"),
    occurrence_date: z.iso
      .date()
      .optional()
      .describe("반복 일정만 필수. 상세 URL의 ~ 뒤에 있는 원래 회차 날짜"),
    scope: fields.scope.describe(
      "반복 일정만 필수. 이번 회차(single) 또는 이후 전체(following)",
    ),
  })
  .refine(
    ({ occurrence_date, scope, ...patch }) =>
      Boolean(occurrence_date) === Boolean(scope) &&
      Object.keys(patch).length > 1,
    "변경할 값과 반복 일정의 회차·수정 범위를 확인해 주세요.",
  );
type Change = z.infer<typeof changes> | z.infer<typeof updateFields>;

function validLunarInput(input: Change) {
  if (input.recurrence !== "lunar_yearly")
    return input.lunar_date === undefined;
  const first =
    input.start_date ??
    ("occurrence_date" in input ? input.occurrence_date : undefined);
  return !!(
    first &&
    input.lunar_date &&
    !("scope" in input && input.scope === "single") &&
    (!input.end_date || input.end_date >= first) &&
    nextLunarDate(input.lunar_date, first)
  );
}
const lunarError =
  "음력 반복은 양력 시작일과 음력 월·일을 확인해 주세요. 반복 규칙은 이후 모든 일정에 적용합니다.";
const create = changes.refine(validLunarInput, lunarError);
const update = updateFields.refine(validLunarInput, lunarError);

function calendarCommand(input: Change) {
  if (input.recurrence !== "lunar_yearly") return input;
  const { lunar_date, ...command } = input;
  const lower =
    input.start_date ??
    ("occurrence_date" in input ? input.occurrence_date : undefined);
  if (!lower || !lunar_date) throw new Error(lunarError);
  const aligned = alignLunarStart({
    recurrence: lunarRule(lunar_date),
    startDate: lower,
    endDate: input.end_date ?? lower,
  });
  return {
    ...command,
    recurrence: aligned.recurrence,
    start_date: aligned.startDate,
    ...(input.end_date && { end_date: aligned.endDate }),
  };
}

const preview = z.object({
  confirmation: z.uuid(),
  title: z.string(),
  previous_title: z.string().nullable(),
  previous_date: z.iso.date().nullable(),
  start_date: fields.startDate,
  end_date: fields.endDate,
  start_time: fields.startTime,
  end_time: fields.endTime,
  all_day: fields.isAllDay,
  category: z.string(),
  visibility: fields.visibility,
  series_visibility: z.boolean(),
  made_shared: z.boolean(),
  kind: fields.kind,
  recurrence: fields.recurrence,
  remind_before: fields.remindBefore,
});
const confirm = z.object({
  confirm: z.boolean().describe("이대로 저장합니다."),
});
const formSupport = z.object({
  [CLIENT_CAPABILITIES_META_KEY]: z.object({
    elicitation: z.union([
      z.object({ form: z.object({}) }),
      z.strictObject({}),
    ]),
  }),
});

function question(event: z.infer<typeof preview>, input: Change) {
  const when = event.all_day
    ? `${event.start_date} ~ ${event.end_date} 종일`
    : `${event.start_date} ${event.start_time ?? "시각 미정"} ~ ${event.end_date} ${event.end_time ?? "시각 미정"} (한국 시간)`;
  const scope = "scope" in input ? input.scope : undefined;
  const interval =
    event.kind === "dday" ? "매년 D-day" : recurrenceLabel(event.recurrence);
  return [
    event.previous_title === null
      ? "일정을 등록할까요?"
      : `${event.previous_date} ${JSON.stringify(event.previous_title)} 일정을 수정할까요?`,
    `${JSON.stringify(event.title)} · ${when}`,
    `${JSON.stringify(event.category)} · ${event.visibility === "shared" ? "공유" : "개인"} · ${interval}`,
    event.remind_before === null
      ? "알림 없음"
      : `${event.remind_before}분 전 알림`,
    scope &&
      (scope === "single"
        ? "이번 회차만 수정"
        : "선택한 회차와 이후 모든 일정 수정"),
    event.series_visibility && "공개 범위는 이전 회차까지 전체에 적용됩니다.",
    event.made_shared && "공유로 바꾸면 기존 장소와 메모도 가정에 공개됩니다.",
    input.place !== undefined && `장소 ${JSON.stringify(input.place)}`,
    input.memo !== undefined && `메모 ${JSON.stringify(input.memo)}`,
    "내용을 바꾸려면 취소하고 다시 요청해 주세요.",
  ]
    .filter(Boolean)
    .join("\n");
}

async function changeEvent(
  grant: string,
  user: string,
  input: Change,
  { mcpReq }: ServerContext,
) {
  try {
    if (!formSupport.safeParse(mcpReq.envelope).success) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: "이 연결에서는 MCP 확인창을 열 수 없어 일정을 변경하지 않았어요.",
          },
        ],
      };
    }
    const state = z.uuid().optional().parse(mcpReq.requestState());
    if (!state && mcpReq.inputResponses) return toolError();
    const approved = state
      ? acceptedContent(mcpReq.inputResponses, "save", confirm)?.confirm ===
        true
      : null;
    const sql = database();
    const [row] = await sql`select mcp_oauth_private.change_event(
      ${grant}, ${user}, ${sql.json(calendarCommand(input))}, ${state ?? null}, ${approved}) as data`;
    const result = row?.data;
    if (result?.status === "pending" && !state) {
      const pending = preview.parse(result);
      return inputRequired({
        requestState: pending.confirmation,
        inputRequests: {
          save: inputRequired.elicit({
            message: question(pending, input),
            requestedSchema: confirm,
          }),
        },
      });
    }
    if (result?.status === "cancelled")
      return toolJson({ status: "cancelled" });
    if (result?.status === "saved" && approved) {
      const id = z.uuid().parse(result.id);
      const occurrence = z.iso.date().nullable().parse(result.occurrence_date);
      return toolJson({
        status: "saved",
        id,
        url: eventUrl(occurrence ? id + "~" + occurrence : id),
      });
    }
    return toolError(result?.status);
  } catch {
    return toolError();
  }
}

export function registerEventChanges(
  server: McpServer,
  grant: string,
  user: string,
) {
  const annotations = {
    readOnlyHint: false,
    openWorldHint: false,
    idempotentHint: false,
  };
  server.registerTool(
    "create_event",
    {
      description:
        "연결 앱에서 확인한 뒤 우리 가정의 공유 일정 또는 내 개인 일정을 등록합니다. 음력 생신은 lunar_yearly와 lunar_date로 매년 반복할 수 있습니다.",
      inputSchema: create,
      annotations: { ...annotations, destructiveHint: false },
    },
    (input, context) => changeEvent(grant, user, input, context),
  );
  server.registerTool(
    "update_event",
    {
      description:
        "연결 앱에서 확인한 뒤 공유 일정 또는 내 개인 일정을 수정합니다. 지정하지 않은 값은 유지합니다. 반복 일정은 회차와 범위를 지정하세요. 음력으로 바꿀 때는 lunar_yearly와 lunar_date를 사용하세요.",
      inputSchema: update,
      annotations: { ...annotations, destructiveHint: true },
    },
    (input, context) => changeEvent(grant, user, input, context),
  );
}
