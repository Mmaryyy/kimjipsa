"use client";

import { useId } from "react";
import type { AgentAction } from "@/entities/chat-message";
import { Button, Text } from "@/shared/ui";
import { DateTimeInput } from "@/shared/ui/date-time-input";

type Dates = AgentAction["payload"];
interface Props {
  dates: Dates;
  onChange: (dates: Dates) => void;
}

const ChatProjectProposalDates = ({ dates, onChange }: Props) => {
  const inputId = useId();
  const fields = [
    ["starts_on", "시작일"],
    ["ends_on", "종료일"],
    ["target_on", "목표일"],
    ["due_on", "마감일"],
  ] as const;

  return (
    <div className="space-y-3">
      {fields.map(([key, label]) => {
        if (!Object.hasOwn(dates, key)) return null;
        const date = typeof dates[key] === "string" ? dates[key] : "";
        return (
          <div className="space-y-1" key={key}>
            <Text as="p" variant="caption">
              {label}
            </Text>
            <DateTimeInput
              label={label}
              controlProps={{ id: `${inputId}-${key}` }}
              range={{
                startDate: date,
                endDate: date,
                startTime: "",
                endTime: "",
              }}
              dateOnly
              singleDate
              onConfirm={(next) =>
                onChange({ ...dates, [key]: next.startDate })
              }
            />
            {date && (
              <Button
                type="button"
                variant="gray"
                size="sm"
                aria-label={`${label} 비우기`}
                onClick={() => onChange({ ...dates, [key]: null })}
              >
                날짜 비우기
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ChatProjectProposalDates;
