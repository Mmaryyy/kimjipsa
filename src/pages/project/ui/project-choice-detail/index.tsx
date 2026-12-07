"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import {
  Check,
  ChevronRight,
  ListChecks,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import {
  projectCandidates,
  projectCandidateSummary,
  projectChoiceResult,
  projectChoiceRow,
  projectDeadlineDays,
  projectToday,
  useProject,
  useProjectWrite,
  type CandidateVote,
  type ProjectChoice,
  type ProjectCommand,
  type ProjectDetail,
  type ProjectListDefinition,
} from "@/entities/project";
import { useAccount } from "@/features/account";
import {
  ChoiceEditor,
  ChoiceOpinionEditor,
  ListItemEditor,
} from "@/features/project-edit";
import { ApiError } from "@/shared/api";
import { cn, formatAmount } from "@/shared/lib";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  List,
  ListSkeleton,
  PageLayout,
  SectionHeader,
  SegmentedControl,
  TextButton,
  Toast,
} from "@/shared/ui";
import ProjectBackLink from "../project-header";
import ChoicePhoto from "../project-choices/ChoicePhoto";
import ChoiceCards from "./ChoiceCards";
import ChoiceRecipients from "./ChoiceRecipients";

type View = "card" | "table";
type Editor =
  { kind: "choice" | "opinion" } | { kind: "candidate"; id?: string };

export default function ProjectChoiceDetail({
  id,
  choiceId,
  backHref,
}: {
  id: string;
  choiceId: string;
  backHref: string;
}) {
  const query = useProject(id);
  const unavailable =
    query.error instanceof ApiError && [403, 404].includes(query.error.status);
  const data = unavailable ? undefined : query.data;
  const choice = projectChoiceRow.safeParse(
    data?.decisions.find((row) => row.id === choiceId),
  );
  const list = choice.success
    ? data?.lists.find(
        (row) =>
          row.kind === "candidates" && row.id === choice.data.candidate_list_id,
      )
    : undefined;
  const navigation = <ProjectBackLink href={backHref} label="뒤로" />;
  if (
    data &&
    choice.success &&
    list &&
    data.project.modules.includes("decisions")
  ) {
    return (
      <ChoiceDetail
        key={choiceId}
        data={data}
        choice={choice.data}
        list={list}
        backHref={backHref}
      />
    );
  }
  return (
    <PageLayout width="narrow" header={{ title: "고르기", navigation }}>
      {query.isPending ? (
        <ListSkeleton />
      ) : query.error ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <EmptyState message="고르기를 찾을 수 없어요." />
      )}
    </PageLayout>
  );
}

function ChoiceDetail({
  data,
  choice,
  list,
  backHref,
}: {
  data: ProjectDetail;
  choice: ProjectChoice;
  list: ProjectListDefinition;
  backHref: string;
}) {
  const { data: account } = useAccount();
  const viewer = account?.userId;
  const amountFormat = account?.amountFormat ?? "won";
  const cache = useQueryClient();
  const write = useProjectWrite();
  const [view, setView] = useState<View>(
    choice.status === "decided" ? "table" : "card",
  );
  const [currentId, setCurrentId] = useState<string>();
  const [targetId, setTargetId] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  const [undo, setUndo] = useState<{ at: string; title: string | null }>();
  const [completionTaskId, setCompletionTaskId] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [recipientId, setRecipientId] = useState<string>();
  const { candidates, previousSelections, source, people, assignedTo } =
    projectCandidates(list, data);
  const candidateTitles = new Set(
    data.listItems
      .filter((item) => item.list_id === list.id)
      .map((item) => item.title.trim()),
  );
  const reference = choice.options
    .split(/\r?\n/)
    .filter((line) => line.trim() && !candidateTitles.has(line.trim()))
    .join("\n");
  const active =
    candidates.find(({ item }) => item.id === currentId) ?? candidates[0];
  const result = projectChoiceResult(choice, data.listItems, data.lists);
  const quantityResult = result?.kind === "quantity";
  const quantity = Boolean(list.quantity_list_id) || quantityResult;
  const missingQuantitySource = quantityResult && !source;
  const selected = candidates.filter(({ item }) => item.status === "selected");
  const { estimate } = projectCandidateSummary(selected);
  const unassigned = people.filter(({ id }) => !assignedTo.has(id)).length;
  const recipientCandidate = candidates.find(
    ({ item, status }) => item.id === recipientId && status === "selected",
  );
  const linkedTask = data.tasks.find(({ id }) => id === choice.task_id);
  const completionTask = data.tasks.find(
    ({ id }) => id === completionTaskId && id === choice.task_id,
  );
  const opinion = choice.opinions.find(
    ({ user_id }) => user_id === viewer,
  )?.opinion;
  const myVote = active?.votes.find(({ user_id }) => user_id === viewer)?.vote;
  const projectId = data.project.id;
  const id = choice.id;
  const days =
    choice.due_on && choice.status === "discussing"
      ? projectDeadlineDays(choice.due_on, projectToday())
      : null;
  const area = data.areas.find(({ id }) => id === choice.area_id)?.name;
  const subtitle = [
    data.project.title,
    area,
    days === null
      ? null
      : days < 0
        ? `${-days}일 지남`
        : days === 0
          ? "오늘"
          : `D-${days}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const showDock = active && !result && view === "card";
  const resultPhoto =
    result?.kind === "candidate"
      ? data.photos.find(({ item_id }) => item_id === result.candidate.id)
      : undefined;
  const showPrice = candidates.some(({ item }) => item.price !== null);
  const moneyColumns = list.columns.filter(({ type }) => type === "money");
  const tableGroups = quantity
    ? [
        { label: "선택", rows: selected },
        {
          label: "후보",
          rows: candidates.filter(
            ({ item, status }) =>
              item.status !== "selected" && status !== "excluded",
          ),
        },
        {
          label: "제외",
          rows: candidates.filter(
            ({ item, status }) =>
              item.status !== "selected" && status === "excluded",
          ),
        },
      ].filter(({ rows }) => rows.length > 0)
    : [{ label: "", rows: candidates }];
  const decidedBy = data.members.find(
    ({ user_id }) => user_id === choice.decided_by,
  )?.display_name;
  const decidedOn = choice.decided_at
    ? format(choice.decided_at, "M.d", { in: tz("Asia/Seoul") })
    : null;
  const resultCaption = [
    result?.kind === "candidate" && result.candidate.price !== null
      ? formatAmount(result.candidate.price, amountFormat)
      : null,
    decidedOn,
    decidedBy ? `${decidedBy} 님이 정함` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  function showCandidate(candidateId: string) {
    setCurrentId(candidateId);
    setTargetId(candidateId);
    setView("card");
  }

  function vote(value: CandidateVote["vote"]) {
    if (!active || !viewer) return;
    write.mutate({
      action: "set_candidate_vote",
      projectId,
      listId: list.id,
      id: active.item.id,
      vote: value === myVote ? null : value,
    });
  }

  async function finish() {
    if (
      choice.status !== "discussing" ||
      (quantity ? selected.length === 0 : !active)
    )
      return;
    const candidate = quantity ? null : active?.item;
    const candidateId = candidate?.id ?? null;
    try {
      await write.mutateAsync({
        action: "finish_choice",
        projectId,
        id,
        candidateId,
      });
    } catch {
      return;
    }
    const updated = cache.getQueryData<ProjectDetail>(["projects", projectId]);
    const saved = updated?.decisions.find((row) => row.id === id);
    setView("table");
    if (
      saved?.status === "decided" &&
      saved.selected_candidate_id === candidateId &&
      saved.decided_at
    ) {
      setNotice(undefined);
      setUndo({ at: saved.decided_at, title: candidate?.title ?? null });
      const task = updated?.tasks.find((row) => row.id === saved.task_id);
      setCompletionTaskId(task && task.status !== "done" ? task.id : undefined);
    }
    window.scrollTo({ top: 0 });
  }

  function reopen(expectedDecisionAt: string | null) {
    const completed = linkedTask?.status === "done";
    const command: ProjectCommand = {
      action: "reopen_choice",
      projectId,
      id,
      expectedDecisionAt,
    };
    write.mutate(command, {
      onSuccess: () => {
        setUndo(undefined);
        setCompletionTaskId(undefined);
        setNotice(
          completed
            ? "고르기를 되돌렸어요. 할 일 완료는 그대로예요."
            : undefined,
        );
        if (active) showCandidate(active.item.id);
        else setView("card");
      },
    });
  }

  function toggleSelection() {
    if (!active || !quantity || result || write.isPending) return;
    write.mutate({
      action: "set_candidate_status",
      projectId,
      listId: list.id,
      id: active.item.id,
      status: active.item.status === "selected" ? "candidate" : "selected",
    });
  }

  return (
    <PageLayout
      width="narrow"
      odId="prj-choice-detail"
      className={cn(showDock && "pb-[calc(5rem+env(safe-area-inset-bottom))]")}
      header={{
        title: choice.question,
        wrapTitle: true,
        subtitle,
        subtitleVariant: "context-muted",
        navigation: <ProjectBackLink href={backHref} label="뒤로" />,
        actions: (
          <>
            {!result && (
              <Button
                variant="glass"
                onClick={() => setEditor({ kind: "candidate" })}
              >
                추가
              </Button>
            )}
            <Button
              variant="glass"
              onClick={() => setEditor({ kind: "choice" })}
            >
              설정
            </Button>
          </>
        ),
      }}
    >
      <div className="mt-4 space-y-5">
        {reference && (
          <details className="rounded-control bg-fill-quaternary p-3">
            <summary className="cursor-pointer text-caption">
              가져온 참고 내용
            </summary>
            <p className="mt-2 whitespace-pre-wrap break-words text-caption text-muted-foreground">
              {reference}
            </p>
          </details>
        )}
        {linkedTask && (
          <TextButton
            asChild
            tone="neutral"
            size="touch"
            className="w-full justify-start gap-2 text-left"
          >
            <Link
              href={`/projects/${projectId}/tasks?task=${linkedTask.id}#prj-task-${linkedTask.id}`}
            >
              <ListChecks size={16} className="shrink-0" aria-hidden />
              <span className="shrink-0 text-caption text-muted-foreground">
                할 일
              </span>
              <span className="min-w-0 flex-1 truncate">
                {linkedTask.title}
              </span>
              {linkedTask.status === "done" && (
                <span className="text-caption">완료</span>
              )}
              <ChevronRight size={16} className="shrink-0" aria-hidden />
            </Link>
          </TextButton>
        )}
        {result && !quantityResult && (
          <section
            aria-label="정한 결과"
            className="flex flex-wrap items-center gap-3 rounded-control bg-fill-quaternary p-4"
          >
            <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-control bg-fill-tertiary">
              {resultPhoto ? (
                <ChoicePhoto projectId={projectId} photoId={resultPhoto.id} />
              ) : (
                <Check size={22} aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-caption text-success">
                {result.kind === "legacy" ? "기존에 정한 결과" : "정함"}
              </p>
              <p className="break-keep wrap-anywhere text-title font-semibold">
                {result.kind === "candidate"
                  ? result.candidate.title
                  : result.kind === "legacy"
                    ? result.text
                    : "기존 결과 미기록"}
              </p>
              {resultCaption && (
                <p className="text-caption text-muted-foreground">
                  {resultCaption}
                </p>
              )}
            </div>
            <TextButton
              size="touch"
              disabled={write.isPending}
              onClick={() => reopen(choice.decided_at)}
            >
              다시 고르기
            </TextButton>
          </section>
        )}
        {quantity && (
          <section
            aria-label={quantityResult ? "정한 결과" : "수량과 배정"}
            className="space-y-1 rounded-control bg-fill-quaternary p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1">
                {quantityResult ? (
                  <p className="text-caption text-success-text">정함</p>
                ) : (
                  <p className="text-caption text-muted-foreground">
                    선택한 후보 {selected.length}개 기준 예상 총액
                  </p>
                )}
                <p className="break-keep wrap-anywhere text-title font-semibold tabular-nums">
                  {missingQuantitySource
                    ? selected.map(({ item }) => item.title).join(" · ")
                    : estimate === null &&
                        selected.some(
                          ({ people, item }) =>
                            people.length > 0 && item.price === null,
                        )
                      ? "가격 미정"
                      : formatAmount(estimate ?? 0, amountFormat)}
                </p>
                {quantityResult && resultCaption && (
                  <p className="text-caption text-muted-foreground">
                    {resultCaption}
                  </p>
                )}
              </div>
              {quantityResult && (
                <TextButton
                  size="touch"
                  disabled={write.isPending}
                  onClick={() => reopen(choice.decided_at)}
                >
                  다시 고르기
                </TextButton>
              )}
            </div>
            {!missingQuantitySource &&
              estimate !== null &&
              selected.some(
                ({ people, item }) => people.length > 0 && item.price === null,
              ) && (
                <p className="text-caption text-muted-foreground">
                  가격 미정 후보가 있어요.
                </p>
              )}
            {source ? (
              <p className="text-caption text-muted-foreground">
                {source.roster} › {source.tag} {people.length}명 중{" "}
                {people.length - unassigned}명 배정
              </p>
            ) : (
              <p className="text-caption text-muted-foreground">
                {missingQuantitySource
                  ? "수량 기준 명단이 없어 배정 인원과 총액을 표시할 수 없어요."
                  : "수량 기준 명단 없음"}
              </p>
            )}
            {unassigned > 0 && (
              <p className="text-caption text-warning-text">
                아직 정하지 않은 사람 {unassigned}명
              </p>
            )}
            {result && !missingQuantitySource && selected.length > 0 && (
              <ul className="mt-2 divide-y divide-border">
                {selected.map(({ item, people, total }) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-body-sm"
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      {item.title}
                      {people.length > 0
                        ? ` · ${people.map(({ title }) => title).join(", ")}`
                        : ""}
                    </span>
                    <span className="shrink-0 text-caption text-muted-foreground">
                      {people.length}명
                      {total !== null
                        ? ` · ${formatAmount(total, amountFormat)}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {choice.status === "on_hold" && (
          <div className="flex items-center justify-between gap-2 rounded-control bg-fill-quaternary px-3">
            <p className="text-body-sm text-muted-foreground">보류 중</p>
            <TextButton
              size="touch"
              disabled={write.isPending}
              onClick={() =>
                write.mutate({
                  action: "set_choice_on_hold",
                  projectId,
                  id,
                  onHold: false,
                })
              }
            >
              재개
            </TextButton>
          </div>
        )}
        {!quantityResult && previousSelections.length > 0 && (
          <div className="rounded-control bg-fill-quaternary p-3 text-body-sm">
            <p className="text-caption text-muted-foreground">기존 선택 이력</p>
            <p className="wrap-anywhere">
              {previousSelections.map(({ title }) => title).join(" · ")}
            </p>
          </div>
        )}
        {active ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <SegmentedControl<View>
                label="비교 방식"
                options={[
                  { value: "card", label: "카드" },
                  { value: "table", label: "표" },
                ]}
                value={view}
                className="min-w-36"
                onValueChange={(next) => {
                  if (next === "card") showCandidate(active.item.id);
                  else setView(next);
                }}
              />
              <p className="text-caption text-muted-foreground tabular-nums">
                후보 {candidates.length}
                {candidates.some(({ status }) => status === "excluded")
                  ? ` · 제외 ${candidates.filter(({ status }) => status === "excluded").length}`
                  : ""}
              </p>
            </div>
            {view === "card" ? (
              <ChoiceCards
                data={data}
                candidates={candidates}
                activeId={active.item.id}
                targetId={targetId}
                amountFormat={amountFormat}
                canEdit={!result}
                onSelect={setCurrentId}
                onEdit={(id) => setEditor({ kind: "candidate", id })}
                onRecipients={source && !result ? setRecipientId : undefined}
              />
            ) : (
              <table className="w-full table-fixed border-collapse text-body-sm">
                <thead className="text-caption text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="py-2 text-left font-medium">
                      후보
                    </th>
                    {showPrice && (
                      <th
                        scope="col"
                        className="w-[26%] text-right font-medium"
                      >
                        가격
                      </th>
                    )}
                    {moneyColumns.map(({ key, label }) => (
                      <th
                        key={key}
                        scope="col"
                        className="w-[18%] text-right font-medium wrap-anywhere"
                      >
                        {label}
                      </th>
                    ))}
                    <th scope="col" className="w-10 text-right">
                      <ThumbsUp
                        size={16}
                        className="ml-auto"
                        aria-label="좋아요"
                      />
                    </th>
                    <th scope="col" className="w-10 text-right">
                      <ThumbsDown
                        size={16}
                        className="ml-auto"
                        aria-label="별로예요"
                      />
                    </th>
                  </tr>
                </thead>
                {tableGroups.map(({ label, rows }) => (
                  <tbody key={label} className="divide-y divide-border">
                    {label && (
                      <tr>
                        <th
                          scope="rowgroup"
                          colSpan={3 + Number(showPrice) + moneyColumns.length}
                          className="pt-3 pb-1 text-left text-caption font-semibold text-muted-foreground"
                        >
                          {label} {rows.length}
                        </th>
                      </tr>
                    )}
                    {rows.map(({ item, status, votes }) => {
                      const photo = data.photos.find(
                        ({ item_id }) => item_id === item.id,
                      );
                      const chosen =
                        item.id === choice.selected_candidate_id ||
                        (quantity &&
                          Boolean(result) &&
                          item.status === "selected");
                      return (
                        <tr
                          key={item.id}
                          className={chosen ? "font-semibold" : undefined}
                        >
                          <th
                            scope="row"
                            className={cn(
                              "text-left",
                              chosen ? "font-semibold" : "font-normal",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => showCandidate(item.id)}
                              className="flex min-h-11 w-full items-center gap-2 py-2 text-left"
                            >
                              {photo && (
                                <span className="relative size-8 shrink-0 overflow-hidden rounded-control">
                                  <ChoicePhoto
                                    projectId={projectId}
                                    photoId={photo.id}
                                  />
                                </span>
                              )}
                              <span className="break-keep wrap-anywhere">
                                {item.title}
                                {chosen ? (
                                  <span className="ml-1 text-caption text-success-text">
                                    정함
                                  </span>
                                ) : (
                                  status === "excluded" &&
                                  label !== "제외" && (
                                    <span className="ml-1 text-caption text-muted-foreground">
                                      제외
                                    </span>
                                  )
                                )}
                              </span>
                            </button>
                          </th>
                          {showPrice && (
                            <td className="text-right tabular-nums wrap-anywhere">
                              {item.price === null
                                ? "—"
                                : formatAmount(item.price, amountFormat)}
                            </td>
                          )}
                          {moneyColumns.map(({ key }) => {
                            const amount = item.values[key];
                            return (
                              <td
                                key={key}
                                className="text-right tabular-nums wrap-anywhere"
                              >
                                {typeof amount === "number"
                                  ? formatAmount(amount, amountFormat)
                                  : "—"}
                              </td>
                            );
                          })}
                          <td className="text-right tabular-nums">
                            {votes.filter(({ vote }) => vote === "up").length}
                          </td>
                          <td className="text-right tabular-nums">
                            {votes.filter(({ vote }) => vote === "down").length}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            )}
          </>
        ) : (
          <div className="py-8">
            <EmptyState
              message="아직 후보가 없어요."
              action={
                !result && (
                  <Button onClick={() => setEditor({ kind: "candidate" })}>
                    후보 추가
                  </Button>
                )
              }
            />
          </div>
        )}
        {write.isError && (
          <p role="alert" className="text-body-sm text-destructive">
            {write.error.message}
          </p>
        )}
        <section aria-labelledby="prj-choice-opinions">
          <SectionHeader title="한 줄 의견" id="prj-choice-opinions" />
          <List variant="divided">
            {data.members.map(({ user_id, display_name }) => {
              const text = choice.opinions.find(
                (entry) => entry.user_id === user_id,
              )?.opinion;
              const mine = viewer === user_id;
              return (
                <li
                  key={user_id}
                  className="flex min-h-11 items-center gap-3 py-2"
                >
                  <span className="w-16 shrink-0 wrap-anywhere text-caption text-muted-foreground">
                    {display_name}
                  </span>
                  <p
                    className={cn(
                      "min-w-0 flex-1 wrap-anywhere text-body-sm",
                      !text && "text-muted-foreground",
                    )}
                  >
                    {text ||
                      (mine ? "내 의견을 남겨 보세요" : "아직 의견이 없어요")}
                  </p>
                  {mine && (
                    <Button
                      variant="gray"
                      size="icon"
                      aria-label="내 의견 쓰기"
                      onClick={() => setEditor({ kind: "opinion" })}
                    >
                      <Pencil size={18} aria-hidden />
                    </Button>
                  )}
                </li>
              );
            })}
            {choice.opinions
              .filter(
                ({ user_id }) =>
                  !data.members.some((member) => member.user_id === user_id),
              )
              .map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-baseline gap-3 py-2 text-body-sm"
                >
                  <span className="shrink-0 text-caption text-muted-foreground">
                    탈퇴한 구성원
                  </span>
                  <p className="wrap-anywhere">{entry.opinion}</p>
                </li>
              ))}
          </List>
        </section>
      </div>
      {showDock && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:left-62">
          <div className="mx-auto flex max-w-[var(--content-max)] gap-2 px-4 py-3 lg:max-w-130 lg:px-0">
            <Button
              variant="gray"
              size="icon"
              aria-label="별로예요"
              aria-pressed={myVote === "down"}
              disabled={!viewer || write.isPending}
              className="aria-pressed:bg-warning/15 aria-pressed:text-warning"
              onClick={() => vote("down")}
            >
              <ThumbsDown size={20} aria-hidden />
            </Button>
            <Button
              variant="gray"
              size="icon"
              aria-label="좋아요"
              aria-pressed={myVote === "up"}
              disabled={!viewer || write.isPending}
              className="aria-pressed:bg-success/15 aria-pressed:text-success"
              onClick={() => vote("up")}
            >
              <ThumbsUp size={20} aria-hidden />
            </Button>
            {quantity ? (
              <>
                <Button
                  variant={
                    active.item.status === "selected" ? "gray" : "primary"
                  }
                  className="min-w-0 flex-1"
                  disabled={
                    write.isPending || choice.status !== "discussing" || !source
                  }
                  onClick={toggleSelection}
                >
                  {active.item.status === "selected" ? "선택 취소" : "선택하기"}
                </Button>
                {selected.length > 0 && (
                  <Button
                    variant="gray"
                    className="shrink-0 px-3"
                    disabled={write.isPending || choice.status !== "discussing"}
                    onClick={() => void finish()}
                  >
                    다 정했어요
                  </Button>
                )}
              </>
            ) : (
              <Button
                className="min-w-0 flex-1"
                disabled={write.isPending || choice.status === "on_hold"}
                onClick={() => void finish()}
              >
                이걸로 정하기
              </Button>
            )}
          </div>
        </div>
      )}
      {editor?.kind === "choice" && (
        <ChoiceEditor
          data={data}
          list={list}
          choice={choice}
          onClose={() => setEditor(undefined)}
          onHold={
            choice.status === "discussing"
              ? () => {
                  write.mutate(
                    {
                      action: "set_choice_on_hold",
                      projectId,
                      id,
                      onHold: true,
                    },
                    { onSuccess: () => setEditor(undefined) },
                  );
                }
              : undefined
          }
        />
      )}
      {editor?.kind === "opinion" && (
        <ChoiceOpinionEditor
          choice={choice}
          opinion={opinion ?? ""}
          onClose={() => setEditor(undefined)}
        />
      )}
      {editor?.kind === "candidate" && (
        <ListItemEditor
          list={list}
          item={candidates.find(({ item }) => item.id === editor.id)?.item}
          onClose={() => setEditor(undefined)}
          photos={data.photos.filter(({ item_id }) => item_id === editor.id)}
          onSaved={showCandidate}
        />
      )}
      {recipientCandidate && source && !result && (
        <ChoiceRecipients
          key={recipientCandidate.item.id}
          projectId={projectId}
          choiceId={id}
          candidate={recipientCandidate}
          people={people}
          assignedTo={assignedTo}
          sourceLabel={`${source.roster} › ${source.tag}`}
          onClose={() => setRecipientId(undefined)}
        />
      )}
      {completionTask && completionTask.status !== "done" && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !write.isPending) setCompletionTaskId(undefined);
          }}
          title="할 일도 완료로 바꿀까요?"
          targetName={completionTask.title}
          titleClassName="break-keep wrap-anywhere"
          description="고른 뒤 남은 일이 있으면 그대로 두세요."
          confirmLabel="완료로 바꾸기"
          cancelLabel="그대로 두기"
          destructive={false}
          pending={write.isPending}
          onConfirm={() =>
            write.mutate(
              {
                action: "set_task_done",
                projectId,
                id: completionTask.id,
                done: true,
              },
              { onSuccess: () => setCompletionTaskId(undefined) },
            )
          }
        >
          {write.isError && (
            <p role="alert" className="text-destructive">
              {write.error.message}
            </p>
          )}
        </ConfirmDialog>
      )}
      {notice && (
        <Toast
          open
          message={notice}
          onOpenChange={(open) => {
            if (!open) setNotice(undefined);
          }}
        />
      )}
      {undo && (!completionTask || completionTask.status === "done") && (
        <Toast
          open
          onOpenChange={(open) => {
            if (!open) setUndo(undefined);
          }}
          message={
            undo.title ? `정한 후보 · ${undo.title}` : "답례품을 정했어요."
          }
          action={{ label: "되돌리기", onClick: () => reopen(undo.at) }}
        />
      )}
    </PageLayout>
  );
}
