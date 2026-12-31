// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recurrenceSchema } from "@/shared/lib";
import { lunarYears } from "./lunar-years.constants";
import { lunarMonthDay, lunarRule, nextLunarDate } from "./lunar.utils";
import {
  alignLunarStart,
  expandRecurrence,
  isRecurrenceDate,
} from "./recurrence.utils";

describe("CAL-14 매년 한국 음력 반복", () => {
  it.each([
    ["12-29", "2027-02-05", "2028-01-25"],
    ["04-23", "2027-05-28", "2028-05-17"],
    ["05-04", "2027-06-08", "2028-05-27"],
    ["09-15", "2027-10-14", "2028-11-01"],
  ])("음력 %s의 양력 날짜는 매년 다시 계산한다", (lunar, first, second) => {
    const rule = lunarRule(lunar);
    expect(recurrenceSchema.parse(rule)).toBe(rule);
    expect(nextLunarDate(lunar, "2026-12-31")).toBe(first);
    expect(lunarMonthDay(first)).toBe(lunar);
    const event = { startDate: first, endDate: first, recurrence: rule };
    expect(
      expandRecurrence(event, "2027-01-01", "2028-12-31").map(
        (e) => e.startDate,
      ),
    ).toEqual([first, second]);
    expect(isRecurrenceDate(event, second)).toBe(true);
    expect(isRecurrenceDate(event, "2028" + first.slice(4))).toBe(false);
  });

  it("윤5월에 다시 발생하지 않으며 작은 달 이후에는 원래 30일로 돌아간다", () => {
    expect(nextLunarDate("05-04", "2028-05-28")).toBe("2029-06-15");
    const first = nextLunarDate("01-30", "2027-02-07");
    expect(first).toBe("2027-03-07");
    expect(lunarMonthDay(first!)).toBe("01-29");
    expect(nextLunarDate("01-30", "2027-03-08")).toBe("2028-02-24");
    expect(nextLunarDate("01-30", "2028-02-25")).toBe("2029-03-14");
  });

  it("기간과 종료일을 유지하고 취소·이동은 원래 양력 회차에 한 번만 적용한다", () => {
    const event = alignLunarStart({
      recurrence: lunarRule("12-29"),
      startDate: "2026-12-31",
      endDate: "2027-01-02",
      recurrenceUntil: "2028-01-25",
    });
    expect(event).toMatchObject({
      startDate: "2027-02-05",
      endDate: "2027-02-07",
    });
    expect(expandRecurrence(event, "2027-02-07", "2027-02-07")).toHaveLength(1);
    const moved = alignLunarStart({
      ...event,
      scope: "single" as const,
      startDate: "2028-01-28",
      endDate: "2028-01-30",
    });
    expect(
      expandRecurrence(event, "2027-01-01", "2029-12-31", [
        { originalDate: "2027-02-05", replacement: null },
        { originalDate: "2028-01-25", replacement: moved },
      ]),
    ).toEqual([{ ...moved, originalDate: "2028-01-25" }]);
  });

  it.each(["1900-01-31", "2100-02-09"])(
    "지원 범위 양끝에서 음력 설날의 기간이 바뀌지 않는다 (%s)",
    (day) => {
      const event = {
        startDate: day,
        endDate: day,
        recurrence: lunarRule("01-01"),
      };
      expect(expandRecurrence(event, day, day)).toEqual([
        { ...event, originalDate: day },
      ]);
    },
  );

  it("잘못된 월·일과 지원 범위 밖의 시작일을 거절한다", () => {
    for (const value of ["00-12", "13-01", "11-00", "02-31", "2-3", "01-01x"])
      expect(recurrenceSchema.safeParse(lunarRule(value)).success).toBe(false);
    expect(nextLunarDate("01-01", "2100-12-31")).toBeNull();
    expect(nextLunarDate("01-01", "1800-01-01")).toBeNull();
  });

  it("앱과 DB가 같은 음력 기준표로 회차를 검증한다", () => {
    const sql = readFileSync(
      "supabase/migrations/20261231000000_lunar_recurrence.sql",
      "utf8",
    );
    const rows = [...sql.matchAll(/^    '([0-9]{4}-[0-9-]+ [0-9 -]+)'/gm)].map(
      (m) => m[1],
    );
    expect(rows).toEqual(lunarYears);
    for (const [index, row] of lunarYears.entries()) {
      const [date, ...months] = row.split(" ");
      expect(months.filter((m) => Number(m) > 0)).toHaveLength(12);
      const following = lunarYears[index + 1];
      if (following)
        expect(Date.parse(following.slice(0, 10)) - Date.parse(date)).toBe(
          months.reduce((sum, v) => sum + Math.abs(Number(v)), 0) * 86400000,
        );
    }
  });
});
