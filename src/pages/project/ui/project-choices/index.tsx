"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import {
  projectChoiceResult,
  projectChoiceRow,
  projectToday,
  useProject,
  type ProjectChoice,
  type ProjectDetail,
} from "@/entities/project";
import { ChoiceEditor } from "@/features/project-edit";
import { ApiError } from "@/shared/api";
import {
  Button,
  EmptyState,
  ErrorState,
  List,
  ListSkeleton,
  PageLayout,
  SectionHeader,
} from "@/shared/ui";
import ProjectBackLink from "../project-header";
import ProjectTabs from "../project-header/ProjectTabs";
import DeadlineChip from "../project-header/DeadlineChip";
import OverviewSettings from "../project-overview/OverviewSettings";
import ChoicePhoto from "./ChoicePhoto";

function subscribeNotice(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function ChoiceRow({
  choice,
  data,
}: {
  choice: ProjectChoice;
  data: ProjectDetail;
}) {
  const candidates = data.listItems.filter(
    ({ list_id }) => list_id === choice.candidate_list_id,
  );
  const result = projectChoiceResult(choice, candidates, data.lists);
  const title =
    result?.kind === "candidate"
      ? result.candidate.title
      : result?.kind === "legacy"
        ? result.text
        : result?.kind === "quantity"
          ? candidates
              .filter(({ status }) => status === "selected")
              .map(({ title }) => title)
              .join(" · ")
          : "기존 결과 미기록";
  const photos = candidates.flatMap((item) => {
    if (result?.kind === "candidate" && item.id !== result.candidate.id)
      return [];
    const photo = data.photos.find(({ item_id }) => item_id === item.id);
    return photo ? [photo] : [];
  });
  const pending = data.members
    .filter(({ user_id }) =>
      candidates.some(
        ({ id }) =>
          !data.candidateVotes.some(
            (vote) => vote.user_id === user_id && vote.candidate_id === id,
          ),
      ),
    )
    .map(({ display_name }) => display_name);
  const area = data.areas.find(({ id }) => id === choice.area_id)?.name;

  return (
    <li>
      <Link
        href={`/projects/${choice.project_id}/choices/${choice.id}`}
        className="flex min-h-11 items-center gap-3 py-3"
      >
        {result && (
          <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-control bg-fill-quaternary text-muted-foreground">
            {photos[0] ? (
              <ChoicePhoto
                projectId={choice.project_id}
                photoId={photos[0].id}
              />
            ) : (
              <Check size={18} aria-hidden />
            )}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p
              className={
                result
                  ? "wrap-anywhere text-caption text-muted-foreground"
                  : "wrap-anywhere font-semibold"
              }
            >
              {choice.question}
            </p>
            {choice.due_on && choice.status === "discussing" && (
              <DeadlineChip date={choice.due_on} today={projectToday()} />
            )}
          </div>
          {result ? (
            <>
              <p className="wrap-anywhere font-semibold">
                {title || "정한 후보 없음"}
              </p>
              {result.kind === "legacy" && (
                <p className="text-caption text-muted-foreground">
                  기존에 정한 결과
                </p>
              )}
            </>
          ) : photos.length ? (
            <div className="my-2 flex items-center gap-2">
              {photos.slice(0, 4).map(({ id }) => (
                <span
                  key={id}
                  className="relative size-10 shrink-0 overflow-hidden rounded-control bg-fill-quaternary"
                >
                  <ChoicePhoto projectId={choice.project_id} photoId={id} />
                </span>
              ))}
              {photos.length > 4 && (
                <span className="text-caption text-muted-foreground">
                  +{photos.length - 4}
                </span>
              )}
            </div>
          ) : candidates.length > 0 ? (
            <p className="line-clamp-2 text-body-sm">
              {candidates.map(({ title }) => title).join(" · ")}
            </p>
          ) : null}
          <p className="mt-1 text-caption text-muted-foreground">
            {[
              area,
              `후보 ${candidates.length}`,
              !result && candidates.length
                ? pending.length
                  ? `투표 전 ${pending.join(", ")}`
                  : "모두 투표함"
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <ChevronRight
          size={16}
          className="shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
    </li>
  );
}

export default function ProjectChoices({
  id,
  initialTaskId,
}: {
  id: string;
  initialTaskId?: string;
}) {
  const query = useProject(id);
  const [dismissedProject, setDismissedProject] = useState<string>();
  const storedNoticeHidden = useSyncExternalStore(
    subscribeNotice,
    () => {
      try {
        return localStorage.getItem(`choice-merge:${id}`) === "hidden";
      } catch {
        return false;
      }
    },
    () => false,
  );
  const noticeHidden = dismissedProject === id || storedNoticeHidden;
  const [editorOpen, setEditorOpen] = useState(Boolean(initialTaskId));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const navigation = <ProjectBackLink href="/projects" label="프로젝트 목록" />;
  const unavailable =
    query.error instanceof ApiError && [403, 404].includes(query.error.status);
  const data = unavailable ? undefined : query.data;
  const enabled = data?.project.modules.includes("decisions");
  const choices = (enabled ? (data?.decisions ?? []) : []).flatMap((row) => {
    const parsed = projectChoiceRow.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const groups = [
    {
      label: "진행 중",
      rows: choices
        .filter(({ status }) => status === "discussing")
        .sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999")),
    },
    {
      label: "보류",
      rows: choices.filter(({ status }) => status === "on_hold"),
    },
    {
      label: "정함",
      rows: choices.filter(({ status }) => status === "decided"),
    },
  ];
  return (
    <PageLayout
      width="narrow"
      odId="prj-choices"
      header={{
        title: data?.project.title ?? "고르기",
        navigation,
        actions: data && (
          <>
            {enabled && (
              <Button variant="glass" onClick={() => setEditorOpen(true)}>
                추가
              </Button>
            )}
            <Button variant="glass" onClick={() => setSettingsOpen(true)}>
              설정
            </Button>
          </>
        ),
      }}
    >
      <ProjectTabs id={id} section="choices" />
      <div className="mt-5 space-y-5">
        {!data ? (
          query.isPending ? (
            <ListSkeleton />
          ) : (
            <ErrorState
              message={query.error?.message}
              onRetry={() => void query.refetch()}
            />
          )
        ) : !enabled ? (
          <EmptyState message="고르기 구성 요소가 꺼져 있어요." />
        ) : (
          <>
            {data.project.choice_merge_notice && !noticeHidden && (
              <div className="space-y-2 rounded-control bg-fill-quaternary p-3 text-caption text-muted-foreground">
                <p>
                  기존 결정과 후보 목록을 고르기에 모았어요. 이전에 숨겨 둔
                  항목도 표시돼요.
                </p>
                <Button
                  variant="gray"
                  size="sm"
                  onClick={() => {
                    setDismissedProject(id);
                    try {
                      localStorage.setItem(`choice-merge:${id}`, "hidden");
                    } catch {
                      /* Keep the current dismissal. */
                    }
                  }}
                >
                  안내 닫기
                </Button>
              </div>
            )}
            {choices.length === 0 ? (
              <div className="py-12 text-center">
                <EmptyState message="아직 고르기가 없어요." />
                <Button className="mt-4" onClick={() => setEditorOpen(true)}>
                  고르기 만들기
                </Button>
              </div>
            ) : (
              groups
                .filter(({ rows }) => rows.length)
                .map(({ label, rows }, index) => (
                  <section
                    key={label}
                    aria-labelledby={`prj-choice-group-${index}`}
                  >
                    <SectionHeader
                      id={`prj-choice-group-${index}`}
                      title={`${label} ${rows.length}`}
                    />
                    <List variant="divided">
                      {rows.map((choice) => (
                        <ChoiceRow
                          key={choice.id}
                          choice={choice}
                          data={data}
                        />
                      ))}
                    </List>
                  </section>
                ))
            )}
          </>
        )}
      </div>
      {editorOpen && enabled && data && (
        <ChoiceEditor
          data={data}
          initialTaskId={
            data.tasks.some(({ id }) => id === initialTaskId) &&
            !choices.some(({ task_id }) => task_id === initialTaskId)
              ? initialTaskId
              : undefined
          }
          onClose={() => setEditorOpen(false)}
        />
      )}
      {settingsOpen && data && (
        <OverviewSettings data={data} onClose={() => setSettingsOpen(false)} />
      )}
    </PageLayout>
  );
}
