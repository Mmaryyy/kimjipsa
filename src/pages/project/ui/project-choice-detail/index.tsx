"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import { Check, Pencil, ThumbsDown, ThumbsUp } from "lucide-react";
import {
  projectCandidates,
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
  const [undo, setUndo] = useState<{ at: string; title: string }>();
  const { candidates, previousSelections } = projectCandidates(list, data);
  const active =
    candidates.find(({ item }) => item.id === currentId) ?? candidates[0];
  const result = projectChoiceResult(choice, data.listItems);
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
    if (!active || choice.status !== "discussing" || list.quantity_list_id)
      return;
    const candidate = active.item;
    try {
      await write.mutateAsync({
        action: "finish_choice",
        projectId,
        id,
        candidateId: candidate.id,
      });
    } catch {
      return;
    }
    const saved = cache
      .getQueryData<ProjectDetail>(["projects", projectId])
      ?.decisions.find((row) => row.id === id);
    setView("table");
    if (
      saved?.status === "decided" &&
      saved.selected_candidate_id === candidate.id &&
      saved.decided_at
    ) {
      setUndo({ at: saved.decided_at, title: candidate.title });
    }
    window.scrollTo({ top: 0 });
  }

  function reopen(expectedDecisionAt: string | null) {
    const command: ProjectCommand = {
      action: "reopen_choice",
      projectId,
      id,
      expectedDecisionAt,
    };
    write.mutate(command, {
      onSuccess: () => {
        setUndo(undefined);
        if (active) showCandidate(active.item.id);
        else setView("card");
      },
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
        {result && (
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
                    : result.kind === "quantity"
                      ? "답례품 정함"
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
        {previousSelections.length > 0 && (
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
                <tbody className="divide-y divide-border">
                  {candidates.map(({ item, status, votes }) => {
                    const photo = data.photos.find(
                      ({ item_id }) => item_id === item.id,
                    );
                    const chosen = item.id === choice.selected_candidate_id;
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
                            <span className="wrap-anywhere">
                              {item.title}
                              {chosen ? (
                                <span className="ml-1 text-caption text-success-text">
                                  정함
                                </span>
                              ) : (
                                status === "excluded" && (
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
            {!list.quantity_list_id && (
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
          projectId={projectId}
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
          photoPicker={
            data.photos.some(({ item_id }) => item_id === editor.id)
              ? "hidden"
              : "single"
          }
          onSaved={showCandidate}
        />
      )}
      {undo && (
        <Toast
          open
          onOpenChange={(open) => {
            if (!open) setUndo(undefined);
          }}
          message={`정한 후보 · ${undo.title}`}
          action={{ label: "되돌리기", onClick: () => reopen(undo.at) }}
        />
      )}
    </PageLayout>
  );
}
