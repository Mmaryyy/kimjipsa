"use client";

import { useId, useState } from "react";
import { useProjectWrite, type ProjectListItem } from "@/entities/project";
import { Checkbox, Sheet, TextButton } from "@/shared/ui";
import type { ChoiceCandidate } from "./ChoiceCards";

export default function ChoiceRecipients({
  projectId,
  choiceId,
  candidate,
  people,
  assignedTo,
  sourceLabel,
  onClose,
}: {
  projectId: string;
  choiceId: string;
  candidate: ChoiceCandidate;
  people: ProjectListItem[];
  assignedTo: Map<string, ProjectListItem | undefined>;
  sourceLabel: string;
  onClose: () => void;
}) {
  const write = useProjectWrite();
  const groupId = useId();
  const [selected, setSelected] = useState(
    () => new Set(candidate.people.map(({ id }) => id)),
  );

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !write.isPending) onClose();
      }}
      title={`받을 사람 · ${candidate.item.title}`}
      description="선택한 후보를 받을 사람을 정해요."
      leadingAction={() => (
        <TextButton disabled={write.isPending} onClick={onClose}>
          취소
        </TextButton>
      )}
      action={
        <TextButton
          disabled={write.isPending}
          onClick={() =>
            write.mutate(
              {
                action: "set_choice_recipients",
                projectId,
                id: choiceId,
                candidateId: candidate.item.id,
                personIds: [...selected],
              },
              { onSuccess: onClose },
            )
          }
        >
          저장
        </TextButton>
      }
    >
      <p className="mb-2 break-keep wrap-anywhere text-caption text-muted-foreground">
        {sourceLabel} {people.length}명 · 한 사람은 후보 하나만
      </p>
      {people.length === 0 && (
        <p className="py-4 text-body-sm text-muted-foreground">
          받을 사람이 없어요.
        </p>
      )}
      <ul className="divide-y divide-border">
        {people.map(({ id, title }) => {
          const other = assignedTo.get(id);
          const checked = selected.has(id);
          const controlId = `${groupId}-${id}`;
          return (
            <li key={id} className="flex items-center gap-3">
              <Checkbox
                id={controlId}
                checked={checked}
                disabled={write.isPending}
                onCheckedChange={(checked) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    if (checked === true) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
              />
              <label
                htmlFor={controlId}
                className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2"
              >
                <span className="wrap-anywhere">{title}</span>
                {other && other.id !== candidate.item.id && (
                  <span className="text-right text-caption text-muted-foreground">
                    {checked
                      ? `${other.title}에서 이동`
                      : `${other.title}에 배정됨`}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {write.isError && (
        <p role="alert" className="mt-2 text-body-sm text-destructive">
          {write.error.message}
        </p>
      )}
    </Sheet>
  );
}
