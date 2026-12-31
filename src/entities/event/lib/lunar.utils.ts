import { lunarYears } from "./lunar-years.constants";
import type { Recurrence } from "@/shared/lib";

const firstYear = Number(lunarYears[0].slice(0, 4));
export const lunarLastDate = "2100-12-31";
const dayMs = 86_400_000;

// Use day numbers for civil dates. Historical KST offset changes must not
// move a lunar month by one day when converting between calendar labels.
function months(year: number) {
  const row = lunarYears[year - firstYear];
  if (!row) return [];
  const [newYear, ...lengths] = row.split(" ");
  let start = Date.parse(newYear);
  let number = 0;
  return lengths.map(Number).map((length) => {
    if (length > 0) number++;
    const month = { number, start, length: Math.abs(length), leap: length < 0 };
    start += month.length * dayMs;
    return month;
  });
}

export function lunarMonthDay(date: string) {
  if (date < "1900-01-01" || date > lunarLastDate) return null;
  const value = Date.parse(date);
  const year = Number(date.slice(0, 4));
  for (const month of [...months(year - 1), ...months(year)]) {
    const day = (value - month.start) / dayMs + 1;
    if (day >= 1 && day <= month.length)
      return [month.number, day]
        .map((part) => String(part).padStart(2, "0"))
        .join("-");
  }
  return null;
}

export function lunarRule(monthDay: string): Recurrence {
  return `lunar_yearly:${monthDay}`;
}

export function lunarDatePart(rule: Recurrence | null | undefined) {
  return rule?.startsWith("lunar_yearly:")
    ? rule.slice("lunar_yearly:".length)
    : null;
}

export function* lunarDates(
  monthDay: string,
  first: string,
  last = lunarLastDate,
) {
  const [number, day] = monthDay.split("-").map(Number);
  // January and February can still belong to the previous lunar year.
  const lower = Math.max(firstYear, Number(first.slice(0, 4)) - 1);
  const upper = Math.min(
    Number(last.slice(0, 4)),
    firstYear + lunarYears.length - 1,
  );
  for (let year = lower; year <= upper; year++) {
    const month = months(year).find(
      (entry) => entry.number === number && !entry.leap,
    );
    if (!month) continue;
    const value = month.start + (Math.min(day, month.length) - 1) * dayMs;
    const date = new Date(value).toISOString().slice(0, 10);
    if (date > last || date > lunarLastDate) break;
    if (date >= first && date >= "1900-01-01") yield date;
  }
}

export function nextLunarDate(monthDay: string, first: string) {
  if (first < "1900-01-01" || first > lunarLastDate) return null;
  return lunarDates(monthDay, first).next().value ?? null;
}
