import { z } from "zod";

export const solarRecurrenceSchema = z.enum([
  "daily",
  "weekly",
  "monthly",
  "yearly",
]);
export const lunarMonthDaySchema = z
  .string()
  .regex(
    /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$/,
    "음력 월과 일을 MM-DD로 입력해 주세요.",
  );

// A short month must not change the series' original day from 30 to 29.
export const recurrenceSchema = z.union([
  solarRecurrenceSchema,
  z.templateLiteral(["lunar_yearly:", lunarMonthDaySchema]),
]);
export type Recurrence = z.infer<typeof recurrenceSchema>;
