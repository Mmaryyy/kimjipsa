"use client";

import { useFormContext, useWatch } from "react-hook-form";
import {
  lunarDatePart,
  lunarMonthDay,
  lunarRule,
  LunarDateField,
  recurrenceOptions,
} from "@/entities/event";
import { FormField, Select } from "@/shared/ui";
import type { EventFormInput } from "../../model/event-form.schema";

const EventRecurrence = () => {
  const { control, setValue } = useFormContext<EventFormInput>();
  const [rule, start] = useWatch({
    control,
    name: ["recurrence", "startDate"],
  });
  const lunar = lunarDatePart(rule);
  return (
    <>
      <FormField<EventFormInput, "recurrence">
        label="반복"
        name="recurrence"
        render={({ value, onChange, ...field }) => (
          <Select
            {...field}
            variant="row"
            data-od-id="f-recurrence"
            value={lunar ? "lunar_yearly" : (value ?? "none")}
            onChange={(event) => {
              const choice = event.target.value;
              if (choice === "lunar_yearly") {
                onChange(lunarRule(lunarMonthDay(start) ?? "01-01"));
              } else onChange(choice === "none" ? null : choice);
            }}
          >
            {recurrenceOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      />
      {lunar && (
        <LunarDateField
          lunar={lunar}
          start={start}
          onChange={(day) =>
            setValue("recurrence", lunarRule(day), {
              shouldDirty: true,
              shouldValidate: true,
            })
          }
        />
      )}
    </>
  );
};

export default EventRecurrence;
