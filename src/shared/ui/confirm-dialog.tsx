"use client";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/shared/lib";

import { AlertDialog } from "radix-ui";
import { Button } from "./button";
import type { OverlayProps } from "./overlay.types";
import { useTopSheetLayer } from "./use-sheet-layer";
type ConfirmDialogProps = OverlayProps & {
  onCloseAutoFocus?: ComponentProps<
    typeof AlertDialog.Content
  >["onCloseAutoFocus"];
  children?: ReactNode;
  targetName?: string;
  titleClassName?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  pending?: boolean;
  cancelLabel?: string;
  secondaryAction?: { label: string; onClick: () => void };
  destructive?: boolean;
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  targetName,
  titleClassName,
  description,
  confirmLabel = "삭제",
  onConfirm,
  pending = false,
  destructive = true,
  cancelLabel = "취소하기",
  secondaryAction,
  trigger,
  theme,
  children,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const layer = Math.max(84, useTopSheetLayer() + 1);
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          className="kj-overlay z-84"
          style={{ zIndex: layer }}
        />
        <AlertDialog.Content
          style={{ zIndex: layer + 1 }}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
          className={cn([
            "fixed top-1/2 left-1/2 w-[min(calc(var(--sp-10)*7.5),calc(100%-var(--sp-6)*2))]",
            "surface-edge rounded-[var(--r-dialog)] border border-[var(--glass-border)]",
            "-translate-1/2 bg-popover p-4 text-center text-foreground",
            "[overflow-wrap:anywhere] [&_p]:mt-1",
          ])}
          data-theme={theme}
        >
          <AlertDialog.Title className={cn("text-headline", titleClassName)}>
            {targetName ? `‘${targetName}’ ${title}` : title}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-caption text-muted-foreground">
            {description}
          </AlertDialog.Description>
          {children}
          <div
            className={cn(
              "mt-4 grid gap-2",
              secondaryAction
                ? "grid-cols-3 [&_button]:px-1 [&_button]:text-caption"
                : "grid-cols-2",
            )}
          >
            <AlertDialog.Cancel asChild>
              <Button variant="gray" disabled={pending}>
                {cancelLabel}
              </Button>
            </AlertDialog.Cancel>
            {secondaryAction && (
              <Button
                variant="gray"
                disabled={pending}
                onClick={secondaryAction.onClick}
              >
                {secondaryAction.label}
              </Button>
            )}
            <Button
              variant={destructive ? "danger" : "primary"}
              disabled={pending}
              onClick={onConfirm}
            >
              {pending ? "처리하고 있어요" : confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
