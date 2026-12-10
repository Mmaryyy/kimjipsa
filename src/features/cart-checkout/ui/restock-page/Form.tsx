"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FormProvider,
  useForm,
  useWatch,
  type SubmitHandler,
} from "react-hook-form";
import {
  useCartActions,
  type CartCommand,
  type CartItem,
  type CartWriteResult,
  type RestockEntry,
} from "@/entities/cart-item";
import type { InventoryItem, InventoryMeta } from "@/entities/inventory-item";
import { compareItemNames, normalizeItemName } from "@/shared/lib";
import { cartRoutes } from "@/shared/config";
import { Button, useConfirm, useConfirmDisabled } from "@/shared/ui";
import RestockItem, { type RestockFormValues } from "./Item";
export type RestockResults = (NonNullable<
  CartWriteResult["results"]
>[number] & { existing: boolean; locationName: string })[];
export type RestockDone = (
  results: RestockResults,
  undoToken: string | undefined,
  total: number,
) => void;
interface Props {
  items: CartItem[];
  inventory: InventoryItem[];
  meta: InventoryMeta;
  disabled: boolean;
  closePending?: boolean;
  onDone: RestockDone;
  onClose?: () => void;
  onPendingChange?: (pending: boolean) => void;
}
const RestockForm = ({
  items,
  inventory,
  meta,
  disabled,
  closePending = false,
  onDone,
  onClose,
  onPendingChange,
}: Props) => {
  // Freeze the reviewed selection. Concurrent unchecks/purchases are rejected by the RPC.
  const [snapshot] = useState(() =>
    items.map((item) => ({
      item,
      existing: [...inventory]
        .sort((a, b) => a.id.localeCompare(b.id))
        .find((stock) =>
          item.inventory_item_id
            ? stock.id === item.inventory_item_id
            : compareItemNames(stock.name, item.name) === "same",
        ),
    })),
  );
  const form = useForm<RestockFormValues>({
    defaultValues: {
      entries: snapshot.map(({ item, existing }) => ({
        id: item.id,
        stock: true,
        quantity: item.quantity,
        unit_id: existing?.unit_id ?? item.unit_id ?? meta.units[0]?.id ?? "",
        category_id: existing?.category_id ?? item.category_id ?? "",
        location_id: existing?.location_id ?? "",
        expires_on: null,
      })),
    },
  });
  const rows = useWatch({ control: form.control, name: "entries" });
  const hasStock = rows.some((entry) => entry.stock);
  const leaders = snapshot.map(({ item, existing }, index) =>
    existing || !rows[index]?.stock
      ? index
      : snapshot.findIndex(
          (candidate, candidateIndex) =>
            rows[candidateIndex]?.stock &&
            !candidate.existing &&
            normalizeItemName(candidate.item.name) ===
              normalizeItemName(item.name),
        ),
  );
  const action = useCartActions();
  const router = useRouter();
  const writing = useRef(false);
  const confirming = useRef(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const confirmDisabled = useConfirmDisabled(disabled);
  const footerButtonSize = onClose ? "compact" : "md";
  const confirmClose = () =>
    confirm({
      disabled: confirmDisabled,
      title: "반영하지 않고 닫을까요?",
      description: "재고는 바뀌지 않고, 담은 항목은 장바구니에 그대로 남아요.",
      destructive: false,
      confirmLabel: "닫기",
      onConfirm: () => router.push(cartRoutes.cart),
    });
  async function write(
    command: Extract<CartCommand, { action: "checkout" | "restock" }>,
  ) {
    if (writing.current || confirmDisabled())
      throw new Error(
        "지금은 실행할 수 없어요. 연결이나 진행 중인 작업을 확인해 주세요.",
      );
    writing.current = true;
    onPendingChange?.(true);
    setError("");
    try {
      return await action.mutateAsync(command);
    } finally {
      writing.current = false;
      onPendingChange?.(confirming.current);
    }
  }
  const completeOnly = async () => {
    if (disabled || writing.current || confirming.current) return;
    const command: Extract<CartCommand, { action: "checkout" }> = {
      action: "checkout",
      entries: snapshot.map(({ item }) => ({
        id: item.id,
        stock: false as const,
      })),
    };
    try {
      let result: CartWriteResult | undefined;
      if (hasStock) {
        confirming.current = true;
        onPendingChange?.(true);
        const accepted = await confirm({
          disabled: confirmDisabled,
          title: "재고에 넣지 않고 구매 완료할까요?",
          description: "모든 항목을 구매 이력에 남겨요. 재고는 그대로예요.",
          confirmLabel: "구매 완료만",
          destructive: false,
          onConfirm: async () => {
            result = await write(command);
          },
        });
        if (!accepted) return;
      } else {
        result = await write(command);
      }
      if (result) onDone([], result.undoToken, snapshot.length);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "구매를 완료하지 못했어요.",
      );
    } finally {
      confirming.current = false;
      onPendingChange?.(false);
    }
  };
  const submit: SubmitHandler<RestockFormValues> = async (values) => {
    if (disabled || writing.current || confirming.current || !hasStock) return;
    const entries = values.entries.map(
      (
        { stock, ...entry },
        index,
      ): RestockEntry | { id: string; stock: false } => {
        if (!stock) return { id: entry.id, stock: false };
        const leader = values.entries[leaders[index]!]!;
        return {
          ...entry,
          unit_id: leader.unit_id,
          category_id: leader.category_id,
          location_id:
            leaders[index] === index ? entry.location_id : leader.location_id,
          // The RPC replaces expiry, so a blank existing item must send its saved date.
          expires_on:
            (leaders[index] === index ? entry.expires_on : leader.expires_on) ||
            snapshot[index]?.existing?.expires_on ||
            null,
        };
      },
    );
    const stocked = entries.flatMap((entry, index) =>
      "stock" in entry ? [] : [{ entry, index }],
    );
    let invalid = false;
    stocked.forEach(({ entry, index }) => {
      for (const [field, label] of [
        ["unit_id", "단위"],
        ["category_id", "카테고리"],
        ["location_id", "보관 장소"],
      ] as const)
        if (!entry[field]) {
          form.setError(`entries.${index}.${field}`, {
            message: `${label}를 선택해 주세요.`,
          });
          invalid = true;
        }
      if (!Number.isFinite(entry.quantity) || entry.quantity <= 0) {
        form.setError(`entries.${index}.quantity`, {
          message: "수량은 0보다 커야 해요.",
        });
        invalid = true;
      }
    });
    if (invalid) return;
    try {
      const result = await write(
        onClose
          ? { action: "checkout", entries }
          : { action: "restock", entries: stocked.map(({ entry }) => entry) },
      );
      onDone(
        stocked.flatMap(({ entry, index }, resultIndex) => {
          const row = result.results?.[resultIndex];
          return row
            ? [
                {
                  ...row,
                  existing:
                    !!snapshot[index]?.existing || leaders[index] !== index,
                  locationName:
                    meta.locations.find(
                      (location) => location.id === entry.location_id,
                    )?.name ?? "보관 장소 없음",
                },
              ]
            : [];
        }),
        result.undoToken,
        snapshot.length,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "반영하지 못했어요.");
    }
  };
  return (
    <FormProvider {...form}>
      <form
        data-od-id="restock-form"
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
      >
        {snapshot.map(({ item, existing }, index) => (
          <RestockItem
            key={item.id}
            item={item}
            existing={existing}
            leaderIndex={leaders[index] !== index ? leaders[index] : undefined}
            index={index}
            meta={meta}
            form={form}
            disabled={disabled || action.isPending}
            checkout={!!onClose}
          />
        ))}
        {error && (
          <p role="alert" className="mt-3 text-error-text">
            {error}
          </p>
        )}
        <div
          className={
            onClose
              ? "mt-6 grid grid-cols-3 gap-2"
              : "mt-6 grid grid-cols-2 gap-2"
          }
        >
          <Button
            type="button"
            variant="gray"
            size={footerButtonSize}
            data-od-id="restock-skip"
            disabled={action.isPending || closePending}
            onClick={() => {
              if (onClose) onClose();
              else if (!writing.current) void confirmClose();
            }}
          >
            {onClose ? "나중에 할게요" : "반영 없이 닫기"}
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="gray"
              size={footerButtonSize}
              disabled={disabled || action.isPending}
              onClick={() => void completeOnly()}
            >
              구매 완료만
            </Button>
          )}
          <Button
            type="submit"
            size={footerButtonSize}
            data-od-id="restock-apply"
            disabled={disabled || action.isPending || !hasStock}
          >
            {action.isPending ? "반영하고 있어요" : "재고에 반영"}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
};
export default RestockForm;
