"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { projectPhotoUrl, type ProjectPhoto } from "@/entities/project";
import { cn } from "@/shared/lib";
import { Button } from "@/shared/ui";
import ChoicePhoto from "../project-choices/ChoicePhoto";

export default function CandidateMedia({
  projectId,
  title,
  photos,
}: {
  projectId: string;
  title: string;
  photos: ProjectPhoto[];
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [open, setOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const selected = photos.find(({ id }) => id === selectedId) ?? photos[0];
  const startIndex = selected ? photos.indexOf(selected) : 0;
  const current = Math.min(viewerIndex, Math.max(0, photos.length - 1));

  useLayoutEffect(() => {
    const viewport = track.current;
    if (open && viewport)
      viewport.scrollLeft = startIndex * viewport.clientWidth;
  }, [open, startIndex]);

  function move(index: number) {
    if (index < 0 || index >= photos.length || !track.current) return;
    track.current.scrollLeft = index * track.current.clientWidth;
    setViewerIndex(index);
  }

  if (!selected) return null;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setViewerIndex(startIndex);
        setOpen(next);
      }}
    >
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={`${title} 사진 전체 화면 보기`}
          className="relative block aspect-[4/3] w-full touch-pan-x overflow-hidden rounded-control bg-fill-quaternary"
        >
          <ChoicePhoto projectId={projectId} photoId={selected.id} large />
          {photos.length > 1 && (
            <span className="absolute right-2 bottom-2 rounded-control bg-[var(--media-viewer-bg)]/60 px-2 py-1 text-caption text-[color:var(--media-viewer-fg)]">
              {startIndex + 1}/{photos.length}
            </span>
          )}
        </button>
      </Dialog.Trigger>
      {photos.length > 1 && (
        <div
          role="group"
          aria-label="후보 사진 썸네일"
          className="mt-2 flex flex-wrap gap-2"
        >
          {photos.map(({ id }, index) => (
            <button
              key={id}
              type="button"
              aria-label={`사진 ${index + 1}`}
              aria-pressed={id === selected.id}
              onClick={() => setSelectedId(id)}
              className={cn(
                "relative size-11 overflow-hidden rounded-control bg-fill-quaternary",
                id === selected.id &&
                  "ring-2 ring-offset-2 ring-[var(--accent-text)]",
              )}
            >
              <ChoicePhoto projectId={projectId} photoId={id} />
            </button>
          ))}
        </div>
      )}
      <Dialog.Portal>
        <Dialog.Content
          className="fixed inset-0 z-90 grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto] bg-[var(--media-viewer-bg)] text-[color:var(--media-viewer-fg)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            move(current + (event.key === "ArrowLeft" ? -1 : 1));
          }}
        >
          <header className="flex items-center justify-between gap-2 px-3 py-2">
            <Dialog.Close asChild>
              <Button
                variant="gray"
                size="icon"
                className="bg-[var(--media-viewer-fg)]/10 text-[color:var(--media-viewer-fg)]!"
                aria-label="전체 화면 닫기"
              >
                <X size={21} aria-hidden />
              </Button>
            </Dialog.Close>
            <Dialog.Title className="min-w-0 flex-1 truncate text-center font-semibold">
              {title}
            </Dialog.Title>
            <span
              className="min-w-11 text-right text-caption tabular-nums"
              aria-live="polite"
            >
              {current + 1}/{photos.length}
            </span>
          </header>
          <Dialog.Description className="sr-only">
            사진을 좌우로 넘기거나 이전·다음 버튼을 사용하세요.
          </Dialog.Description>
          <div
            ref={track}
            className="flex h-full min-h-0 touch-pan-x snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
            aria-label="전체 화면 사진"
            onScroll={(event) => {
              const viewport = event.currentTarget;
              if (viewport.clientWidth)
                setViewerIndex(
                  Math.round(viewport.scrollLeft / viewport.clientWidth),
                );
            }}
          >
            {photos.map(({ id }, index) => (
              <div
                key={id}
                aria-hidden={index !== current}
                className="relative h-full w-full shrink-0 snap-start"
              >
                <Image
                  src={projectPhotoUrl(projectId, id)}
                  unoptimized
                  fill
                  sizes="100vw"
                  alt={`${title} 사진 ${index + 1}`}
                  draggable={false}
                  className="pointer-events-none object-contain"
                />
              </div>
            ))}
          </div>
          {photos.length > 1 && (
            <div
              className="flex items-center justify-center gap-3 px-3 py-2"
              aria-label="사진 넘기기"
            >
              <Button
                variant="gray"
                size="icon"
                className="bg-[var(--media-viewer-fg)]/10 text-[color:var(--media-viewer-fg)]!"
                aria-label="이전 사진"
                disabled={current === 0}
                onClick={() => move(current - 1)}
              >
                <ChevronLeft size={20} aria-hidden />
              </Button>
              {photos.map(({ id }, index) => (
                <span
                  key={id}
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full bg-[var(--media-viewer-fg)]/40",
                    index === current && "w-4 bg-[var(--media-viewer-fg)]",
                  )}
                />
              ))}
              <Button
                variant="gray"
                size="icon"
                className="bg-[var(--media-viewer-fg)]/10 text-[color:var(--media-viewer-fg)]!"
                aria-label="다음 사진"
                disabled={current >= photos.length - 1}
                onClick={() => move(current + 1)}
              >
                <ChevronRight size={20} aria-hidden />
              </Button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
