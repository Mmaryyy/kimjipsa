"use client";
import { useRef, useState } from "react";
import type { CartItem } from "@/entities/cart-item";
import { useInventory, useInventoryMeta } from "@/entities/inventory-item";
import { useConfirm, ErrorState, Sheet } from "@/shared/ui";
import RestockSkeleton from "../restock-page/Skeleton";
import RestockForm, { type RestockDone } from "../restock-page/Form";
interface Props {
  items: CartItem[];
  disabled: boolean;
  onBeforeClose: () => Promise<void>;
  onClose: () => void;
  restoreFocus: () => void;
  onDone: RestockDone;
}
const RestockSheet = ({
  items,
  disabled,
  onBeforeClose,
  onClose,
  restoreFocus,
  onDone,
}: Props) => {
  const inventory = useInventory();
  const meta = useInventoryMeta();
  const busy = useRef(false);
  const closing = useRef(false);
  const [closePending, setClosePending] = useState(false);
  const [closeError, setCloseError] = useState("");
  const sheet = useRef<HTMLElement>(null);
  const confirm = useConfirm();
  const confirmClose = async () => {
    if (busy.current || closing.current) return;
    closing.current = true;
    try {
      // A backdrop or touch tap can leave BODY as the confirmation's opener.
      const content = sheet.current;
      if (content && !content.contains(document.activeElement)) {
        const skip = content.querySelector<HTMLButtonElement>(
          '[data-od-id="restock-skip"]:enabled',
        );
        (skip ?? content).focus({ preventScroll: true });
      }
      const closed = await confirm({
        title: "반영하지 않고 닫을까요?",
        description:
          "재고는 바뀌지 않고, 담은 항목은 장바구니에 그대로 남아요.",
        destructive: false,
        confirmLabel: "닫기",
        onConfirm: onBeforeClose,
      });
      if (!closed) return;
    } finally {
      closing.current = false;
    }
    onClose();
  };
  const closeDirectly = async () => {
    if (busy.current || closing.current) return;
    closing.current = true;
    setClosePending(true);
    try {
      await onBeforeClose();
      onClose();
    } catch (reason) {
      setCloseError(
        reason instanceof Error
          ? reason.message
          : "담음 상태를 되돌리지 못했어요.",
      );
    } finally {
      closing.current = false;
      setClosePending(false);
    }
  };
  const error = inventory.error ?? meta.error;
  let content;
  if (error && (!inventory.data || !meta.data))
    content = (
      <ErrorState
        message={error.message}
        onRetry={() => {
          void inventory.refetch();
          void meta.refetch();
        }}
      />
    );
  else if (!inventory.data || !meta.data) content = <RestockSkeleton />;
  else
    content = (
      <RestockForm
        items={items}
        inventory={inventory.data}
        meta={meta.data}
        disabled={disabled || closePending}
        closePending={closePending}
        onDone={onDone}
        onClose={() => void closeDirectly()}
        onPendingChange={(pending) => {
          busy.current = pending;
        }}
      />
    );
  return (
    <Sheet
      open
      title="재고 반영"
      description="재고에 넣을 항목과 수량, 보관 장소, 유통기한을 확인해 주세요."
      odId="restock-main"
      onOpenAutoFocus={(event) => {
        if (event.target instanceof HTMLElement) sheet.current = event.target;
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestAnimationFrame(() => {
          if (!sheet.current?.isConnected) restoreFocus();
        });
      }}
      onOpenChange={(open) => {
        if (!open) void confirmClose();
      }}
    >
      {disabled && (
        <p role="status">연결이 돌아온 뒤 구매를 완료할 수 있어요.</p>
      )}
      {content}
      {closeError && (
        <ErrorState
          message={closeError}
          retrying={closePending}
          onRetry={() => void closeDirectly()}
        />
      )}
    </Sheet>
  );
};
export default RestockSheet;
