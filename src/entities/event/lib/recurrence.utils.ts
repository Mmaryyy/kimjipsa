import {
  addDays,
  addMonths,
  addYears,
  differenceInCalendarDays,
  differenceInCalendarMonths,
  differenceInCalendarYears,
  format,
} from "date-fns";
import { TZDate } from "@date-fns/tz";
import type { Recurrence } from "@/shared/lib";
import { lunarDatePart, lunarDates, nextLunarDate } from "./lunar.utils";
export type { Recurrence };
export type RecurringDates = {
  startDate: string;
  endDate: string;
  recurrence?: Recurrence | null;
  recurrenceUntil?: string | null;
};
type RecurrenceException<T> = {
  originalDate: string;
  replacement: T | null;
};

// 회차는 시각과 무관한 한국 날짜다. 과거 한국 표준시 변경으로 자정이
// 전날로 밀리지 않도록 날짜 계산은 정오를 기준으로 한다.
function calendarDay(date: string) {
  return new TZDate(`${date}T12:00:00+09:00`, "Asia/Seoul");
}

export function shiftDate(date: string, days: number) {
  return format(addDays(calendarDay(date), days), "yyyy-MM-dd");
}

/** Keep a single override on its chosen day. New series start on a real occurrence. */
export function alignLunarStart<
  T extends RecurringDates & { scope?: "single" | "following" },
>(event: T): T {
  const lunar = lunarDatePart(event.recurrence);
  if (!lunar || event.scope === "single") return event;
  const first = nextLunarDate(lunar, event.startDate);
  if (!first || first === event.startDate) return event;
  const duration = differenceInCalendarDays(
    calendarDay(event.endDate),
    calendarDay(event.startDate),
  );
  return { ...event, startDate: first, endDate: shiftDate(first, duration) };
}

export function isRecurrenceDate(event: RecurringDates, date: string) {
  if (
    date < event.startDate ||
    (event.recurrenceUntil && date > event.recurrenceUntil)
  )
    return false;
  const lunar = lunarDatePart(event.recurrence);
  if (lunar) return nextLunarDate(lunar, date) === date;
  const days = differenceInCalendarDays(
    calendarDay(date),
    calendarDay(event.startDate),
  );
  switch (event.recurrence) {
    case "daily":
      return true;
    case "weekly":
      return days % 7 === 0;
    case "monthly":
      return date.slice(8) === event.startDate.slice(8);
    case "yearly":
      return date.slice(5) === event.startDate.slice(5);
    default:
      return date === event.startDate;
  }
}

function* recurrenceCandidates(
  event: RecurringDates,
  first: string,
  end: string,
) {
  const lunar = lunarDatePart(event.recurrence);
  if (lunar) {
    const until = event.recurrenceUntil;
    yield* lunarDates(lunar, first, until && until < end ? until : end);
    return;
  }
  const anchor = calendarDay(event.startDate);
  const lower = calendarDay(first);
  const kind = event.recurrence;
  let index =
    kind === "monthly"
      ? differenceInCalendarMonths(lower, anchor)
      : kind === "yearly"
        ? differenceInCalendarYears(lower, anchor)
        : Math.floor(
            differenceInCalendarDays(lower, anchor) /
              (kind === "weekly" ? 7 : 1),
          );
  if (!kind) {
    if (event.startDate >= first && event.startDate <= end)
      yield event.startDate;
    return;
  }
  for (index = Math.max(0, index); ; index++) {
    const candidate =
      kind === "monthly"
        ? addMonths(anchor, index)
        : kind === "yearly"
          ? addYears(anchor, index)
          : addDays(anchor, index * (kind === "weekly" ? 7 : 1));
    // 10000년부터는 네 자리 종료일과 문자열로 비교할 수 없다.
    if (candidate.getFullYear() > 9999) break;
    const date = format(candidate, "yyyy-MM-dd");
    if (date > end || (event.recurrenceUntil && date > event.recurrenceUntil))
      break;
    // date-fns의 월말 보정 결과는 원래 일자가 맞을 때만 회차로 인정한다.
    if (date >= first && isRecurrenceDate(event, date)) yield date;
  }
}

/** 원래 시작일을 기준으로 계산해 월말 보정과 회차 드리프트를 막는다. */
export function expandRecurrence<T extends RecurringDates>(
  event: T,
  start: string,
  end: string,
  exceptions: RecurrenceException<T>[] = [],
  regularLimit = Infinity,
): (T & { originalDate: string })[] {
  const duration = differenceInCalendarDays(
    calendarDay(event.endDate),
    calendarDay(event.startDate),
  );
  const overrides = new Map(
    exceptions.map((exception) => [
      exception.originalDate,
      exception.replacement,
    ]),
  );
  const result: (T & { originalDate: string })[] = [];
  const first = [event.startDate, shiftDate(start, -duration)].sort().at(-1)!;
  for (const date of recurrenceCandidates(event, first, end)) {
    if (overrides.has(date)) continue;
    result.push({
      ...event,
      startDate: date,
      endDate: shiftDate(date, duration),
      originalDate: date,
    });
    // 기간이 긴 반복 일정은 조회 첫날에 이미 수많은 회차가 겹칠 수 있다.
    // 이동 예외는 이 한도와 무관하게 아래에서 모두 합쳐 정렬한다.
    if (result.length >= regularLimit) break;
  }
  for (const { originalDate, replacement } of exceptions) {
    if (
      replacement &&
      isRecurrenceDate(event, originalDate) &&
      replacement.startDate <= end &&
      replacement.endDate >= start
    ) {
      result.push({ ...replacement, originalDate });
    }
  }
  return result.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.originalDate.localeCompare(b.originalDate),
  );
}

/** 첫 회차는 기존 규칙 자체를 바꾸고, 그 뒤 회차는 앞 규칙을 종료한다. */
export function splitRecurrence<T extends RecurringDates>(
  event: T,
  originalDate: string,
  replacement: T,
) {
  if (!event.recurrence || !isRecurrenceDate(event, originalDate))
    throw new Error("반복 회차를 확인해 주세요.");
  return {
    before:
      originalDate === event.startDate
        ? null
        : { ...event, recurrenceUntil: shiftDate(originalDate, -1) },
    after: replacement,
  };
}
