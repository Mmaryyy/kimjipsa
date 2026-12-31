import { getOptionLabel, type Recurrence } from "@/shared/lib";
import { lunarDatePart } from "../lib/lunar.utils";

export const recurrenceOptions = [
  { value: "none", label: "안 함" },
  { value: "daily", label: "매일" },
  { value: "weekly", label: "매주" },
  { value: "monthly", label: "매월" },
  { value: "yearly", label: "매년" },
  { value: "lunar_yearly", label: "매년 (음력)" },
] as const;

export function recurrenceLabel(rule?: Recurrence | null) {
  const lunar = lunarDatePart(rule);
  if (lunar) {
    const [month, day] = lunar.split("-").map(Number);
    return `매년 음력 ${month}월 ${day}일`;
  }
  return getOptionLabel<string>(rule ?? "none", recurrenceOptions, "안 함");
}
