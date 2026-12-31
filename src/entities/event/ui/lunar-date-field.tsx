"use client";
import { useId, useRef, useState } from "react";
import { FormFieldRow, Sheet, Text, TextButton } from "@/shared/ui";
import { WheelPicker, WheelPickerWrapper } from "@/shared/ui/wheel-picker";
import { nextLunarDate } from "../lib/lunar.utils";

function options(count: number, unit: string) {
  return Array.from({ length: count }, (_, index) => ({
    label: `${index + 1}${unit}`,
    value: String(index + 1).padStart(2, "0"),
  }));
}
const months = options(12, "월");
const days = options(30, "일");

interface LunarDateFieldProps {
  lunar: string;
  start: string;
  onChange: (monthDay: string) => void;
}

export function LunarDateField({
  lunar,
  start,
  onChange,
}: LunarDateFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const dateId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = draft ?? lunar;
  const first = nextLunarDate(selected, start);
  const [month, day] = selected.split("-");
  const [savedMonth, savedDay] = lunar.split("-").map(Number);
  const note = first
    ? `시작일을 포함해 처음 돌아오는 날은 양력 ${first}이에요.`
    : "1900년부터 2100년 사이에 첫 일정이 있어야 해요.";

  return (
    <>
      <FormFieldRow label="음력 반복일" htmlFor={dateId}>
        {(props) => (
          <TextButton
            {...props}
            ref={trigger}
            aria-haspopup="dialog"
            aria-expanded={draft !== null}
            aria-label={`음력 반복일 ${savedMonth}월 ${savedDay}일`}
            onClick={() => setDraft(lunar)}
          >
            {savedMonth}월 {savedDay}일
          </TextButton>
        )}
      </FormFieldRow>
      <Text as="p" variant="caption" className="text-muted-foreground">
        {note} 윤달은 건너뛰고 30일이 없는 달은 29일에 표시해요.
      </Text>
      {draft && (
        <Sheet
          open
          title="음력 반복일"
          description="매년 반복할 음력 월과 일을 선택해 주세요."
          onOpenChange={(open) => {
            if (!open) setDraft(null);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
          }}
          leadingAction={() => (
            <TextButton onClick={() => setDraft(null)}>취소</TextButton>
          )}
          action={
            <TextButton
              disabled={!first}
              onClick={() => {
                onChange(draft);
                setDraft(null);
              }}
            >
              확인
            </TextButton>
          }
        >
          <div className="relative my-6" data-vaul-no-drag>
            <div
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-[var(--ctl-h)] w-full -translate-y-1/2 rounded-sm bg-muted"
            />
            <WheelPickerWrapper>
              <WheelPicker
                label="음력 월"
                options={months}
                value={month}
                onValueChange={(value) => setDraft(`${value}-${day}`)}
              />
              <WheelPicker
                label="음력 일"
                options={days}
                value={day}
                onValueChange={(value) => setDraft(`${month}-${value}`)}
              />
            </WheelPickerWrapper>
          </div>
          <Text as="p" role="status">
            {note}
          </Text>
        </Sheet>
      )}
    </>
  );
}
