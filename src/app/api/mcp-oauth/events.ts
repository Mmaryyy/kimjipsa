import "server-only";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  lunarDatePart,
  mcpEventOccurrences,
} from "@/entities/event/index.server";
import { eventRoutes } from "@/shared/config";
import { categoryColorHex, type CategoryColor } from "@/shared/lib";
import { readOnlyAnnotations } from "../mcp-read";
import { database, oauthOrigin } from "./store";

const date = z.iso.date().refine((value) => !value.startsWith("0000"));
const rangeInput = z
  .strictObject({
    start: date.describe("Asia/Seoul 기준 시작일 (YYYY-MM-DD, 포함)"),
    end: date.describe("종료일 (YYYY-MM-DD, 포함). 시작일부터 최대 62일"),
    limit: z.number().int().min(1).max(200).default(100),
  })
  .refine(
    ({ start, end }) =>
      start <= end && Date.parse(end) - Date.parse(start) < 62 * 86_400_000,
    {
      path: ["end"],
      message: "시작일과 종료일을 포함해 1~62일을 지정해 주세요.",
    },
  );

export function toolError(status?: unknown) {
  const messages = new Map([
    ["limited", "잠시 뒤 다시 시도해 주세요."],
    [
      "consent_required",
      "연결 앱에서 김집사를 다시 연결하고 일정 권한을 허용해 주세요.",
    ],
    [
      "conflict",
      "확인이 만료됐거나 일정이 변경됐어요. 다시 조회하고 요청해 주세요.",
    ],
    ["category_not_found", "가정에 등록된 카테고리 이름을 확인해 주세요."],
    ["invalid", "일정의 날짜, 시각과 반복 범위를 확인해 주세요."],
  ]);
  const text =
    (typeof status === "string" && messages.get(status)) ||
    "일정을 처리할 수 없어요.";
  return { isError: true, content: [{ type: "text" as const, text }] };
}

export function toolJson(page: Record<string, unknown>) {
  return {
    structuredContent: page,
    content: [{ type: "text" as const, text: JSON.stringify(page) }],
  };
}

export function eventUrl(id: string) {
  return new URL(
    `${eventRoutes.calendar}?event=${encodeURIComponent(id)}`,
    oauthOrigin(),
  ).href;
}

function hex(color: CategoryColor | null) {
  if (color === null || color.startsWith("#")) return color;
  return categoryColorHex[color as keyof typeof categoryColorHex];
}

function eventPage(
  raw: unknown,
  user: string,
  range: z.infer<typeof rangeInput>,
) {
  const items = [];
  // JSON-RPC id는 요청 본문(최대 8 KiB)만큼 길 수 있다. 이중 인코딩된 text와 SSE 여유도 포함한다.
  let remaining = 256 * 1024 - 8192 - 1024;
  for (const { event, startDate, endDate, title, color } of mcpEventOccurrences(
    raw,
    user,
    range,
  )) {
    const lunar = lunarDatePart(event.recurrence);
    const item = {
      id: event.seriesId ?? event.id,
      title,
      all_day: event.isAllDay,
      start_date: startDate,
      end_date: endDate,
      start_at: event.startTime
        ? `${startDate}T${event.startTime}:00+09:00`
        : null,
      end_at: event.endTime ? `${endDate}T${event.endTime}:00+09:00` : null,
      color: hex(color),
      starred: false,
      visibility: event.visibility,
      url: eventUrl(event.id),
      ...(lunar && { recurrence: "lunar_yearly", lunar_date: lunar }),
    };
    const json = JSON.stringify(item);
    remaining -=
      Buffer.byteLength(json) + Buffer.byteLength(JSON.stringify(json));
    if (remaining < 0) break;
    items.push(item);
    if (items.length === range.limit) break;
  }
  return toolJson({ items, nextCursor: null });
}

export function registerListEvents(
  server: McpServer,
  grant: string,
  user: string,
) {
  server.registerTool(
    "list_events",
    {
      description:
        "우리 가정의 공유 일정과 내 개인 일정을 기간으로 조회합니다.",
      annotations: readOnlyAnnotations,
      inputSchema: rangeInput,
    },
    async (range) => {
      try {
        const [row] =
          await database()`select mcp_oauth_private.list_events(${grant}, ${user}, ${range.start}, ${range.end}) as data`;
        const result = row?.data;
        return result?.status === "ok"
          ? eventPage(result, user, range)
          : toolError(result?.status);
      } catch {
        return toolError();
      }
    },
  );
}
