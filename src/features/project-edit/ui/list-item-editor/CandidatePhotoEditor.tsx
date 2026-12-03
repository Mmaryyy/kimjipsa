"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  GripVertical,
  X,
} from "lucide-react";
import { projectPhotoLimit, projectPhotoUrl } from "@/entities/project";
import { Button, Input } from "@/shared/ui";

export type DraftPhoto = { id: string; file?: File; failed?: boolean };
const photoTypes = "image/jpeg,image/png,image/webp";

function PhotoTile({
  photo,
  projectId,
  index,
  length,
  move,
  remove,
}: {
  photo: DraftPhoto;
  projectId: string;
  index: number;
  length: number;
  move: (from: number, to: number) => void;
  remove: (id: string) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: photo.id });
  const preview = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!photo.file) return;
    const url = URL.createObjectURL(photo.file);
    const node = preview.current;
    if (node) node.style.backgroundImage = `url("${url}")`;
    return () => {
      if (node) node.style.backgroundImage = "";
      URL.revokeObjectURL(url);
    };
  }, [photo.file]);
  const label = `사진 ${index + 1}`;
  return (
    <li
      ref={setNodeRef}
      className="relative min-w-0 rounded-control border border-border"
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 1 : undefined,
      }}
    >
      <button
        type="button"

        className="relative block aspect-square w-full touch-pan-y overflow-hidden rounded-t-control bg-fill-quaternary"
        aria-label={`${label}${index === 0 ? " · 대표" : ""} 순서 바꾸기`}
      >
        <span
          ref={preview}
          aria-hidden
          className="absolute inset-0 bg-cover bg-center"
          style={
            photo.file
              ? undefined
              : {
                  backgroundImage: `url("${projectPhotoUrl(projectId, photo.id, true)}")`,
                }
          }
        />
        {index === 0 && (
          <span className="absolute bottom-1 left-1 rounded-control bg-background px-1.5 py-0.5 text-caption font-semibold">
            대표
          </span>
        )}
      </button>
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`${label} 끌기 손잡이`}
        className="absolute top-1 right-1 touch-none rounded-control bg-background p-2"
      >
        <GripVertical size={16} aria-hidden />
      </button>
      {photo.failed && (
        <p
          role="status"
          className="px-1 text-caption text-warning-text break-keep [overflow-wrap:anywhere]"
        >
          업로드 실패 · 다시 저장해 주세요
        </p>
      )}
      <div className="flex justify-between border-t border-border">
        <Button
          variant="gray"
          size="icon"
          className="min-w-0 flex-1 rounded-none"
          aria-label={`${label} 앞으로 이동`}
          disabled={index === 0}
          onClick={() => move(index, index - 1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </Button>
        <Button
          variant="gray"
          size="icon"
          className="min-w-0 flex-1 rounded-none"
          aria-label={`${label} 뒤로 이동`}
          disabled={index === length - 1}
          onClick={() => move(index, index + 1)}
        >
          <ChevronRight size={16} aria-hidden />
        </Button>
        <Button
          variant="gray"
          size="icon"
          className="min-w-0 flex-1 rounded-none"
          aria-label={`${label} 빼기`}
          onClick={() => remove(photo.id)}
        >
          <X size={16} aria-hidden />
        </Button>
      </div>
    </li>
  );
}

export default function CandidatePhotoEditor({
  projectId,
  photos,
  onChange,
  error,
}: {
  projectId: string;
  error?: string;
  photos: DraftPhoto[];
  onChange: (photos: DraftPhoto[]) => void;
}) {
  const contextId = useId();
  const album = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [warning, setWarning] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 350, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const remaining = Math.max(0, projectPhotoLimit - photos.length);
  function add(files: FileList | null) {
    if (!files?.length) return;
    const incoming = Array.from(files);
    const accepted = incoming.filter((file) =>
      photoTypes.split(",").includes(file.type),
    );
    const available = accepted.slice(0, remaining);
    setWarning(
      accepted.length !== incoming.length
        ? "JPEG·PNG·WebP만 지원해요. 카메라가 HEIF 형식이면 호환 형식으로 설정해 주세요."
        : accepted.length > remaining
          ? `사진은 ${projectPhotoLimit}장까지 추가할 수 있어요.`
          : "",
    );
    if (available.length)
      onChange([
        ...photos,
        ...available.map((file) => ({ id: crypto.randomUUID(), file })),
      ]);
  }
  function move(from: number, to: number) {
    if (from >= 0 && to >= 0 && from !== to)
      onChange(arrayMove(photos, from, to));
  }

  return (
    <fieldset className="w-full min-w-0 overflow-x-clip space-y-2">
      <legend className="mb-2 text-body-sm font-semibold">
        사진 · {photos.length}/{projectPhotoLimit}
      </legend>
      <DndContext
        id={contextId}
        sensors={sensors}
        autoScroll={false}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over)
            move(
              photos.findIndex(({ id }) => id === active.id),
              photos.findIndex(({ id }) => id === over.id),
            );
        }}
      >
        <SortableContext items={photos} strategy={rectSortingStrategy}>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {photos.map((photo, index) => (
              <PhotoTile
                key={photo.id}
                photo={photo}
                projectId={projectId}
                index={index}
                length={photos.length}
                move={move}
                remove={(id) => {
                  setWarning("");
                  onChange(photos.filter((photo) => photo.id !== id));
                }}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <div className="flex flex-wrap gap-2">
        <Input
          ref={album}
          type="file"
          accept={photoTypes}
          multiple
          className="sr-only"
          aria-label="앨범 사진 파일"
          tabIndex={-1}
          onChange={(event) => {
            add(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />
        <Input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          aria-label="카메라 사진 파일"
          tabIndex={-1}
          onChange={(event) => {
            add(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />
        <Button
          variant="gray"
          disabled={!remaining}
          onClick={() => album.current?.click()}
        >
          <ImagePlus size={16} aria-hidden /> 앨범에서 선택
        </Button>
        <Button
          variant="gray"
          disabled={!remaining}
          onClick={() => camera.current?.click()}
        >
          <Camera size={16} aria-hidden /> 카메라
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        길게 눌러 순서를 바꿔요. 첫 장이 대표 사진이에요.
      </p>
      {error && (
        <p role="alert" className="text-caption text-warning-text">
          {error}
        </p>
      )}
      {warning && (
        <p role="status" className="text-caption text-warning-text">
          {warning}
        </p>
      )}
    </fieldset>
  );
}
