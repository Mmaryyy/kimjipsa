"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import {
  projectChoiceInput,
  type ProjectChoice,
  type ProjectDetail,
  type ProjectListDefinition,
} from "@/entities/project";
import { FormField, Select, Switch, TextButton } from "@/shared/ui";
import ProjectDateControl from "../project-date-control";
import ProjectFormSheet from "../project-form-sheet";

const choiceFields = projectChoiceInput
  .extend({
    multiple: z.boolean(),
    rosterId: z.uuid().nullable(),
    tagKey: z.uuid().nullable(),
  })
  .refine(
    ({ multiple, rosterId, tagKey }) =>
      !multiple || Boolean(rosterId && tagKey),
    {
      path: ["tagKey"],
      message: "수량 기준 명단과 태그를 함께 선택해 주세요.",
    },
  );
type ChoiceFields = z.infer<typeof choiceFields>;
const Field = FormField<ChoiceFields>;

export function ChoiceEditor({
  data,
  choice,
  list,
  initialTaskId,
  onClose,
  onHold,
}: {
  data: ProjectDetail;
  choice?: ProjectChoice;
  list?: ProjectListDefinition;
  initialTaskId?: string;
  onClose: () => void;
  onHold?: () => void;
}) {
  const projectId = data.project.id;
  const rosters = data.lists.filter(({ kind }) => kind === "people");
  const usedTasks = new Set(
    data.decisions
      .filter((row) => row.id !== choice?.id)
      .map(({ task_id }) => task_id),
  );
  const tasks = data.tasks.filter(({ id }) => !usedTasks.has(id));
  const quantityLocked = choice?.status === "decided";
  const form = useForm<ChoiceFields>({
    resolver: zodResolver(choiceFields),
    defaultValues: {
      question: choice?.question ?? "",
      due_on: choice?.due_on ?? null,
      area_id: choice?.area_id ?? null,
      task_id: choice?.task_id ?? initialTaskId ?? null,
      multiple: Boolean(list?.quantity_list_id),
      rosterId: list?.quantity_list_id ?? null,
      tagKey: list?.quantity_tag_key ?? null,
    },
  });
  const multiple = useWatch({ control: form.control, name: "multiple" });
  const rosterId = useWatch({ control: form.control, name: "rosterId" });
  const roster = rosters.find(({ id }) => id === rosterId);
  return (
    <ProjectFormSheet
      form={form}
      title={choice ? "고르기 설정" : "새 고르기"}
      submitLabel={choice ? "저장" : "만들기"}
      odId="prj-choice-editor"
      onClose={onClose}
      savedPath={
        choice
          ? undefined
          : (id) =>
              `/projects/${projectId}/choices/${id}${initialTaskId ? "?from=tasks" : ""}`
      }
      deletion={
        choice && !quantityLocked
          ? {
              command: { action: "delete_choice", projectId, id: choice.id },
              name: choice.question,
              description:
                "고르기와 연결된 후보·사진·의견을 모두 삭제해요. 받을 사람의 명단은 남아요.",
              deletedPath: `/projects/${projectId}/choices`,
            }
          : undefined
      }
      command={({ multiple, rosterId, tagKey, ...item }) => ({
        action: "save_choice",
        projectId,
        id: choice?.id,
        item,
        quantity: quantityLocked
          ? undefined
          : multiple && rosterId && tagKey
            ? { listId: rosterId, tagKey }
            : null,
      })}
    >
      <Field
        name="question"
        label="무엇을 고를까요?"
        inputProps={{ maxLength: 100 }}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          name="area_id"
          label="영역"
          type="select"
          noneLabel="영역 없음"
          inputProps={{ variant: "default" }}
          options={data.areas.map(({ id, name }) => ({
            value: id,
            label: name,
          }))}
        />
        <Field
          name="due_on"
          label="기한"
          render={(field) => <ProjectDateControl {...field} label="기한" />}
        />
      </div>
      <Field
        name="task_id"
        label="할 일과 연결"
        type="select"
        noneLabel="연결 안 함"
        inputProps={{ variant: "default" }}
        options={tasks.map(({ id, title }) => ({ value: id, label: title }))}
      />
      <Field
        name="multiple"
        label="여러 개 골라 나눠 주기"
        showLabel={false}
        render={({ id, value, onChange }) => (
          <div className="flex w-full items-center justify-between gap-3 py-1">
            <div className="min-w-0 break-keep wrap-anywhere">
              <label htmlFor={id} className="text-body-sm font-semibold">
                여러 개 골라 나눠 주기
              </label>
              <p
                id={`${id}-help`}
                className="text-caption text-muted-foreground"
              >
                답례품처럼 사람마다 다른 걸 줄 때
              </p>
            </div>
            <Switch
              id={id}
              aria-describedby={`${id}-help`}
              checked={value}
              onCheckedChange={onChange}
              disabled={quantityLocked}
            />
          </div>
        )}
      />
      {!multiple && list?.quantity_list_id && (
        <p className="text-caption text-muted-foreground">
          저장하면 선택한 후보와 받는 사람 배정이 모두 풀려요.
        </p>
      )}
      {multiple &&
        (quantityLocked ? (
          <p className="text-caption text-muted-foreground">
            수량 기준을 바꾸려면 다시 고르기를 눌러 주세요.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field
              name="rosterId"
              label="수량 기준 명단"
              render={({ value, onChange, ...field }) => (
                <Select
                  {...field}
                  variant="default"
                  value={value ?? ""}
                  onChange={(event) => {
                    onChange(event.target.value || null);
                    form.setValue("tagKey", null, { shouldDirty: true });
                  }}
                >
                  <option value="">명단 선택</option>
                  {rosters.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}
            />
            <Field
              name="tagKey"
              label="태그"
              type="select"
              noneLabel="태그 선택"
              inputProps={{ variant: "default" }}
              options={(roster?.tags ?? []).map(({ key, label }) => ({
                value: key,
                label,
              }))}
            />
          </div>
        ))}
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
