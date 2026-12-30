import { z } from "zod";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import type { ScheduleSnapshot } from "./schedule.utils";

const areas = ["event", "todo", "due", "cart", "stock"] as const;
const rowSchema = z.object({
  area: z.enum(areas),
  title: z.string(),
  start: z.number().nullable().optional(),
  end: z.number().nullable().optional(),
  lowStock: z.boolean().optional(),
});
type Row = z.infer<typeof rowSchema>;
export const briefingDataSchema = z.array(
  rowSchema.omit({ start: true, end: true }).extend({
    id: z.uuid(),
    familyId: z.uuid(),
    date: z.iso.date().optional(),
    ownerId: z.uuid().optional(),
    recipientId: z.uuid().optional(),
  }),
);

const seoul = { in: tz("Asia/Seoul") };
const guide = " 자세한 내용은 앱에서 확인해 주세요.";
const quiet = "오늘은 조금 여유 있는 하루예요.";
const within = (limit: number, ...candidates: string[]) =>
  candidates.find((text) => Array.from(text).length <= limit)!;
const quote = (title: string) => `‘${title}’`;
const minutes = (time?: string | null) =>
  time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : null;
const clock = (time: number) =>
  `${time < 720 ? "오전" : "오후"} ${Math.floor(time / 60) % 12 || 12}시${time % 60 ? ` ${time % 60}분` : ""}`;
const timed = (a: Row, b: Row) => (a.start ?? 1440) - (b.start ?? 1440);

function related(rows: Row[]) {
  const events = rows.filter((row) => row.area === "event").sort(timed);
  const deadlines = rows.filter((row) => row.area === "due").sort(timed);
  const urgent = deadlines.find(
    (row) => row.start != null && row.start >= 600 && row.start <= 780,
  );
  for (const [index, a] of events.entries()) {
    if (a.start == null || a.end == null) continue;
    const b = events
      .slice(index + 1)
      .find((row) => row.start != null && row.start < a.end!);
    if (b) return { events, deadlines, urgent, overlap: [a, b] };
  }
  return { events, deadlines, urgent, overlap: [] };
}

function copy(rows: Row[], count: number) {
  const { events, deadlines, urgent, overlap } = related(rows);
  const [a, b] = overlap;
  const [event] = events;
  const [deadline] = deadlines;
  const todos = rows.filter((row) => row.area === "todo");
  const [todo, nextTodo] = todos;
  const householdItem =
    rows.find((row) => row.area === "cart") ??
    rows.find((row) => row.area === "stock");
  const focus = urgent
    ? `${clock(urgent.start!)}까지 ${urgent.title} 마감이에요.`
    : a && b
      ? `${a.title}·${b.title} 일정이 겹쳐요.`
      : deadline
        ? `${deadline.title} 마감을 챙겨 주세요.`
        : event
          ? `${event.title} 일정이 있어요.`
          : todo
            ? `${todo.title}도 챙겨 주세요.`
            : `${householdItem?.title ?? ""}을 확인해 주세요.`;
  const busy = "오늘은 바쁜 날이에요. ";
  let push: string;
  if (!count) push = quiet;
  else if (count <= 5) {
    const pair =
      event && todo && !deadline && !a
        ? `오늘은 ${event.title} 일정이에요. ${todo.title}도 챙겨 주세요.`
        : focus;
    const pairWithTwo =
      event && todo && nextTodo && !deadline && !a
        ? `오늘은 ${event.title} 일정이에요. ${todo.title}·${nextTodo.title}도 챙겨 주세요.`
        : pair;
    push = within(
      54,
      pairWithTwo + guide,
      pair + guide,
      focus + guide,
      "오늘 챙길 일이 있어요." + guide,
    );
  } else {
    const fallback = urgent
      ? "가까운 마감부터 확인해 주세요."
      : a
        ? "겹치는 일정부터 확인해 주세요."
        : "중요한 일정을 먼저 확인해 주세요.";
    push = within(48, busy + focus, busy + fallback);
  }
  const names = (area: Row["area"]) =>
    rows
      .filter((row) => row.area === area)
      .map((row) => row.title)
      .join(", ");
  const cart = names("cart");
  const stock = rows
    .filter((row) => row.area === "stock" && !row.lowStock)
    .map((row) => row.title)
    .join(", ");
  const lowStock = rows
    .filter((row) => row.lowStock)
    .map((row) => row.title)
    .join(", ");
  const start = (row: Row) => (row.start == null ? "" : `${clock(row.start)} `);
  const cutoff = (row: Row) =>
    row.start == null ? "" : `${clock(row.start)}까지 `;
  const rest = deadlines.filter((row) => row !== urgent);
  const lead: string[] = [];
  if (urgent) {
    lead.push(
      `${cutoff(urgent)}${quote(urgent.title)} 마감이에요. 이 일부터 확인해 주세요.`,
    );
  }
  if (a && b) {
    const next =
      a.start === b.start
        ? `둘 다 ${clock(a.start!)}에 시작해요.`
        : "두 일정 중 하나를 먼저 조정해 주세요.";
    lead.push(
      `${quote(a.title)} 일정과 ${quote(b.title)} 일정이 겹쳐요. ${next}`,
    );
  }
  if (!lead.length) {
    if (event)
      lead.push(
        `오늘은 ${event.start == null ? "" : `${clock(event.start)}에 `}${quote(event.title)} 일정이 있어요.`,
      );
    else if (deadline)
      lead.push(`${cutoff(deadline)}${quote(deadline.title)} 마감이에요.`);
    else if (todo) lead.push(`오늘 할 일은 ${names("todo")}예요.`);
    else if (cart) lead.push(`오늘 장보실 때 ${cart}도 챙겨 주세요.`);
    else if (stock) lead.push(`${stock}이 떨어졌어요. 필요하시면 채워 주세요.`);
    else if (lowStock) lead.push(`${lowStock} 재고가 얼마 남지 않았어요.`);
    else
      lead.push(
        `${quiet} 일정, 할 일, 장보기, 재고에서 따로 챙기실 내용이 없어요.`,
      );
  }
  const recap = [
    events.length &&
      `일정은 ${events.map((row) => start(row) + quote(row.title)).join(", ")} 순이에요.`,
    rest.length &&
      (urgent || event || rest.length > 1) &&
      `프로젝트는 ${rest.map((row) => cutoff(row) + quote(row.title)).join(", ")} 마감이에요.`,
    todo &&
      `오늘 할 일도 챙겨 주세요. ${todos.map((row) => quote(row.title)).join(", ")}예요.`,
  ]
    .filter(Boolean)
    .join(" ");
  const household = [
    cart && `장보실 품목은 ${cart}이에요.`,
    stock && `${stock} 재고는 떨어졌어요.`,
    lowStock && `${lowStock} 재고가 얼마 남지 않았어요.`,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    push,
    opening: lead.join(" "),
    paragraphs: [recap, household].filter(Boolean),
  };
}

export function morningBriefings(snapshot: ScheduleSnapshot) {
  const now = new Date(snapshot.now);
  const dateAt = (offset: number) =>
    format(new Date(now.getTime() + offset * 60000), "yyyy-MM-dd", seoul);
  const dates = new Set([dateAt(-5), dateAt(3)]);
  const candidates = snapshot.users.flatMap((user) =>
    [...dates].flatMap((date) => {
      const due = Date.parse(
        `${date}T${user.morningTime.slice(0, 5)}:00+09:00`,
      );
      const elapsed = now.getTime() - due;
      if (elapsed <= -180000 || elapsed >= 300000) return [];
      const shared: Row[] = [];
      const personal: Row[] = [];
      const personalEventIds: string[] = [];
      const personalTodoIds: string[] = [];
      const eventIds: string[] = [];
      const todoIds: string[] = [];
      const occurrences: { eventId: string; originalDate: string }[] = [];
      const personalOccurrences: typeof occurrences = [];
      for (const event of snapshot.events) {
        if (
          event.familyId !== user.familyId ||
          event.startDate > date ||
          event.endDate < date
        )
          continue;
        const row: Row = {
          area: "event",
          title: event.title,
          start: event.startDate === date ? minutes(event.startTime) : null,
          end: event.endDate === date ? minutes(event.endTime) : 1440,
        };
        if (event.visibility === "shared") {
          shared.push(row);
          eventIds.push(event.id);
          if (event.originalDate)
            occurrences.push({
              eventId: event.id,
              originalDate: event.originalDate,
            });
        } else if (event.ownerId === user.id) {
          personal.push(row);
          personalEventIds.push(event.id);
          if (event.originalDate)
            personalOccurrences.push({
              eventId: event.id,
              originalDate: event.originalDate,
            });
        }
      }
      for (const row of snapshot.briefingData ?? []) {
        if (
          row.familyId !== user.familyId ||
          (row.date && row.date !== date) ||
          (row.recipientId && row.recipientId !== user.id)
        )
          continue;
        const item = {
          area: row.area,
          title: row.title,
          ...(row.lowStock && { lowStock: true }),
        };
        if (!row.ownerId) {
          shared.push(item);
          if (row.area === "todo") todoIds.push(row.id);
        } else if (row.ownerId === user.id) {
          personal.push(item);
          personalTodoIds.push(row.id);
        }
      }
      const { events, deadlines, overlap, urgent } = related(shared);
      const sample = areas.map((area) => {
        const rows = shared.filter((row) => row.area === area);
        const priority =
          area === "event"
            ? [...overlap, ...events]
            : area === "due"
              ? [...(urgent ? [urgent] : []), ...deadlines]
              : rows;
        return {
          area,
          count: rows.length,
          items: [...new Set(priority)].slice(0, 3),
        };
      });
      const rules = copy(shared, shared.length);
      const modelRows = sample.flatMap(({ items }) => items);
      const draft = copy(
        modelRows.map((item, index) => ({ ...item, title: `{${index + 1}}` })),
        shared.length,
      );
      const factIds = (text: string) => [
        ...new Set(
          Array.from(text.matchAll(/\{(\d+)\}/g), (match) => Number(match[1])),
        ),
      ];
      const model = {
        sample,
        limit: shared.length === 0 ? 38 : shared.length <= 5 ? 54 : 48,
        required: {
          push: factIds(draft.push),
          opening: factIds(draft.opening),
        },
      };
      return [
        {
          userId: user.id,
          familyId: user.familyId,
          date,
          due: new Date(due).toISOString(),
          prepare: elapsed < 0,
          model,
          briefing: { ...rules, count: shared.length },
          eventIds,
          todoIds,
          occurrences,
          personalOccurrences,
          personalEventIds,
          personalTodoIds,
          personal: personal.map(({ area, title, start }) =>
            area === "todo"
              ? `오늘 개인 할 일은 ${quote(title)}예요.`
              : `${start == null ? "" : `${clock(start)}에 `}${quote(title)} 개인 일정이 있어요.`,
          ),
        },
      ];
    }),
  );
  return {
    prepare: candidates
      .filter(({ prepare }) => prepare)
      .map(
        ({
          userId,
          familyId,
          date,
          due,
          model,
          eventIds,
          todoIds,
          occurrences,
        }) => ({
          userId,
          familyId,
          date,
          due,
          model,
          eventIds,
          todoIds,
          occurrences,
        }),
      ),
    publish: candidates
      .filter(({ prepare }) => !prepare)
      .map(
        ({
          userId,
          familyId,
          date,
          due,
          model,
          briefing,
          eventIds,
          todoIds,
          occurrences,
          personalOccurrences,
          personalEventIds,
          personalTodoIds,
          personal,
        }) => ({
          userId,
          familyId,
          date,
          due,
          model,
          briefing,
          eventIds,
          todoIds,
          occurrences,
          personalOccurrences,
          personalEventIds,
          personalTodoIds,
          personal,
        }),
      ),
  };
}
