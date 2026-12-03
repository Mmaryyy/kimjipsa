"use client";

import { useLayoutEffect, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Link2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { type ProjectDetail, type projectCandidates } from "@/entities/project";
import { cn, formatAmount, type AmountFormat } from "@/shared/lib";
import { Button, StatusBadge, TextButton } from "@/shared/ui";
import CandidateMedia from "./CandidateMedia";

export type ChoiceCandidate = ReturnType<
  typeof projectCandidates
>["candidates"][number];

export default function ChoiceCards({
  data,
  candidates,
  activeId,
  targetId,
  canEdit,
  amountFormat,
  onSelect,
  onEdit,
  onRecipients,
}: {
  data: ProjectDetail;
  candidates: ChoiceCandidate[];
  activeId: string;
  targetId?: string;
  canEdit: boolean;
  amountFormat: AmountFormat;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  onRecipients?: (id: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const lastAlignment = useRef<{ candidateIds: string; targetId?: string }>(
    null,
  );
  const candidateIds = candidates.map(({ item }) => item.id).join(",");
  const index = candidates.findIndex(({ item }) => item.id === activeId);
  const photos = data.photos.filter(({ item_id }) =>
    candidates.some(({ item }) => item.id === item_id),
  );

  useLayoutEffect(() => {
    const previous = lastAlignment.current;
    if (
      previous?.candidateIds === candidateIds &&
      previous.targetId === targetId
    )
      return;
    lastAlignment.current = { candidateIds, targetId };

    // List changes follow the current selection, not an earlier table jump.
    const desired =
      previous?.targetId !== targetId ? (targetId ?? activeId) : activeId;
    const track = viewport.current;
    const slides = Array.from(track?.children ?? []).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    );
    const slide =
      slides.find((node) => node.dataset.candidate === desired) ??
      slides.find((node) => node.dataset.candidate === activeId);
    if (track && slide) track.scrollLeft = slide.offsetLeft;
  }, [activeId, candidateIds, targetId]);

  function goTo(step: number) {
    const track = viewport.current;
    const slide = track?.children[index + step];
    if (track && slide instanceof HTMLElement) {
      track.scrollLeft = slide.offsetLeft;
      const id = slide.dataset.candidate;
      if (id) onSelect(id);
    }
  }

  return (
    <div>
      <div
        ref={viewport}
        className={cn(
          "relative flex snap-x snap-mandatory gap-3 overflow-x-auto [scrollbar-width:none]",
          candidates.length > 1 && "pr-3",
        )}
        aria-label="후보 카드"
        onScroll={(event) => {
          const track = event.currentTarget;
          const nearest = Array.from(track.children)
            .filter((node): node is HTMLElement => node instanceof HTMLElement)
            .reduce<HTMLElement | undefined>(
              (closest, slide) =>
                !closest ||
                Math.abs(slide.offsetLeft - track.scrollLeft) <
                  Math.abs(closest.offsetLeft - track.scrollLeft)
                  ? slide
                  : closest,
              undefined,
            );
          if (nearest?.dataset.candidate) onSelect(nearest.dataset.candidate);
        }}
      >
        {candidates.map(({ item, status, votes, people }) => {
          const candidatePhotos = photos.filter(
            ({ item_id }) => item_id === item.id,
          );
          return (
            <article
              key={item.id}
              data-candidate={item.id}
              inert={item.id !== activeId}
              aria-label={item.title}
              className={cn(
                "min-w-0 shrink-0 snap-start",
                candidates.length > 1
                  ? "basis-[calc(100%_-_1.5rem)] last:mr-3"
                  : "basis-full",
              )}
            >
              {photos.length > 0 &&
                (candidatePhotos.length ? (
                  <CandidateMedia
                    projectId={data.project.id}
                    title={item.title}
                    photos={candidatePhotos}
                  />
                ) : (
                  <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-control bg-fill-quaternary text-muted-foreground">
                    <div className="flex items-center gap-2 text-caption">
                      <ImageIcon size={18} aria-hidden /> 사진 없음
                    </div>
                  </div>
                ))}
              <div
                className={cn(
                  "space-y-3 px-0.5 py-3",
                  !photos.length &&
                    "rounded-control bg-fill-quaternary px-4 py-5",
                )}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h2 className="min-w-0 flex-1 wrap-anywhere text-title font-semibold">
                    {item.title}
                  </h2>
                  {item.price !== null && (
                    <strong className="text-body tabular-nums">
                      {formatAmount(item.price, amountFormat)}
                    </strong>
                  )}
                </div>
                {status === "selected" && (
                  <div className="flex flex-wrap items-center gap-x-3">
                    <StatusBadge variant="success">선택</StatusBadge>
                    {onRecipients && (
                      <TextButton
                        size="touch"
                        onClick={() => onRecipients(item.id)}
                      >
                        받을 사람 · {people.length}명
                      </TextButton>
                    )}
                  </div>
                )}
                {status === "excluded" && (
                  <p className="text-caption text-muted-foreground">제외</p>
                )}
                <div className="flex flex-wrap items-center gap-x-3">
                  {item.links.map((link, linkIndex) => (
                    <TextButton
                      key={`${linkIndex}-${link}`}
                      asChild
                      size="touch"
                    >
                      <a
                        href={link}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 wrap-anywhere"
                      >
                        <Link2 size={15} aria-hidden />
                        {new URL(link).hostname.replace(/^www\./, "")}
                      </a>
                    </TextButton>
                  ))}
                  {canEdit && (
                    <TextButton
                      tone="muted"
                      size="touch"
                      onClick={() => onEdit(item.id)}
                    >
                      수정
                    </TextButton>
                  )}
                </div>
                {(Object.keys(item.values).length > 0 || item.memo) && (
                  <dl className="divide-y divide-border border-y border-border text-body-sm">
                    {data.lists
                      .find(({ id }) => id === item.list_id)
                      ?.columns.map(({ key, label, type }) => {
                        const value = item.values[key];
                        return value === undefined ? null : (
                          <div
                            className="flex justify-between gap-3 py-2"
                            key={key}
                          >
                            <dt className="shrink-0 text-muted-foreground">
                              {label}
                            </dt>
                            <dd className="wrap-anywhere text-right">
                              {type === "money" && typeof value === "number"
                                ? formatAmount(value, amountFormat)
                                : value}
                            </dd>
                          </div>
                        );
                      })}
                    {item.memo && (
                      <div className="flex justify-between gap-3 py-2">
                        <dt className="shrink-0 text-muted-foreground">메모</dt>
                        <dd className="wrap-anywhere text-right">
                          {item.memo}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
                <ul
                  aria-label="구성원 투표"
                  className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted-foreground"
                >
                  {data.members.map(({ user_id, display_name }) => {
                    const vote = votes.find(
                      (entry) => entry.user_id === user_id,
                    )?.vote;
                    return (
                      <li
                        key={user_id}
                        className="inline-flex items-center gap-1"
                      >
                        {vote === "up" && (
                          <ThumbsUp
                            size={14}
                            className="text-success"
                            aria-label="좋아요"
                          />
                        )}
                        {vote === "down" && (
                          <ThumbsDown
                            size={14}
                            className="text-warning"
                            aria-label="별로예요"
                          />
                        )}
                        {display_name}
                        {vote ? "" : " 아직"}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </article>
          );
        })}
      </div>
      {candidates.length > 1 && (
        <nav
          aria-label="후보 넘기기"
          className="mt-2 flex items-center justify-center gap-3"
        >
          <Button
            variant="gray"
            size="icon"
            aria-label="이전 후보"
            disabled={index <= 0}
            onClick={() => goTo(-1)}
          >
            <ChevronLeft size={19} aria-hidden />
          </Button>
          <div className="flex items-center gap-1.5">
            {candidates.map(({ item }, idx) => (
              <span
                key={item.id}
                aria-hidden
                className={cn(
                  "h-1.5 rounded-full",
                  index === idx
                    ? "w-4 bg-foreground/60"
                    : "w-1.5 bg-fill-secondary",
                )}
              />
            ))}
            <span aria-live="polite" className="sr-only">
              {index + 1} / {candidates.length}
            </span>
          </div>
          <Button
            variant="gray"
            size="icon"
            aria-label="다음 후보"
            disabled={index >= candidates.length - 1}
            onClick={() => goTo(1)}
          >
            <ChevronRight size={19} aria-hidden />
          </Button>
        </nav>
      )}
    </div>
  );
}
