"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { projectChoiceInput, type ProjectChoice } from "@/entities/project";
import { FormField, TextButton } from "@/shared/ui";
import ProjectDateControl from "../project-date-control";
import ProjectFormSheet from "../project-form-sheet";

type ChoiceFields = z.infer<typeof projectChoiceInput>;
const Field = FormField<ChoiceFields>;

export function ChoiceEditor({
  projectId,
  choice,
  onClose,
  onHold,
}: {
  projectId: string;
  choice?: ProjectChoice;
  onClose: () => void;
  onHold?: () => void;
}) {
  const form = useForm<ChoiceFields>({
    resolver: zodResolver(projectChoiceInput),
    defaultValues: {
      question: choice?.question ?? "",
      due_on: choice?.due_on ?? null,
      area_id: choice?.area_id ?? null,
      task_id: choice?.task_id ?? null,
    },
  });
  return (
    <ProjectFormSheet
      form={form}
      title={choice ? "고르기 설정" : "새 고르기"}
      submitLabel={choice ? "저장" : "만들기"}
      odId="prj-choice-editor"
      onClose={onClose}
      savedPath={
        choice ? undefined : (id) => `/projects/${projectId}/choices/${id}`
      }
      command={(item) => ({
        action: "save_choice",
        projectId,
        id: choice?.id,
        item,
      })}
    >
      <Field
        name="question"
        label="무엇을 고를까요?"
        inputProps={{ maxLength: 100 }}
      />
      <Field
        name="due_on"
        label="기한"
        render={(field) => <ProjectDateControl {...field} label="기한" />}
      />
      {onHold && (
        <TextButton
          type="button"
          size="touch"
          disabled={form.formState.isDirty}
          onClick={onHold}
        >
          보류
        </TextButton>
      )}
    </ProjectFormSheet>
  );
}

export function ChoiceOpinionEditor({
  choice,
  opinion,
  onClose,
}: {
  choice: ProjectChoice;
  opinion: string;
  onClose: () => void;
}) {
  const form = useForm({ defaultValues: { opinion } });
  return (
    <ProjectFormSheet
      form={form}
      title="내 의견"
      odId="prj-choice-opinion"
      onClose={onClose}
      command={(item) => ({
        action: "save_choice_opinion",
        projectId: choice.project_id,
        id: choice.id,
        item,
      })}
    >
      <FormField<{ opinion: string }>
        name="opinion"
        label="의견"
        inputProps={{ maxLength: 1000 }}
      />
    </ProjectFormSheet>
  );
}
