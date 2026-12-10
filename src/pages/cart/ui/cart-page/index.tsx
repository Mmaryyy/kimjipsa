"use client";
import Link from "next/link";
import { useId, useRef } from "react";
import { groupCartItems, useCart, type CartItem } from "@/entities/cart-item";
import { useInventoryMeta } from "@/entities/inventory-item";
import { RestockSheet } from "@/features/cart-checkout";
import { markHistoryBack, cn } from "@/shared/lib";
import {
  cartRoutes,
  inventoryListPath,
  inventoryRoutes,
} from "@/shared/config";
import { ShoppingNavigation } from "@/widgets/shopping-navigation";
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  PageLayout,
  PullToAdd,
  Toast,
} from "@/shared/ui";
import { useCartPageActions } from "../../model/use-cart-page-actions";
import { useCartQuickAdd } from "../../model/use-cart-quick-add";
import { CartItemEditor } from "@/features/cart-item-edit";
import CartQuickAddForm from "./QuickAddForm";
import CartFrequentItems from "./FrequentItems";
import CartCheckedActions from "./CheckedActions";
import CartCategoryGroup from "./CategoryGroup";
import CartSkeleton from "./CartSkeleton";

const CartPage = () => {
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const checkoutOpener = useRef<HTMLElement | null>(null);
  const cart = useCart();
  const meta = useInventoryMeta();
  const actions = useCartPageActions(cart, Boolean(meta.data));
  const quickAdd = useCartQuickAdd(meta, actions.pending, actions.onMessage);
  const processItems = (items: CartItem[]) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement)
      checkoutOpener.current =
        active.closest<HTMLElement>("[data-cart-row]") ??
        (active.closest('[data-od-id="cart-actions"]') ? active : null);
    return actions.onProcessItems(items);
  };
  const restoreCheckoutFocus = () => {
    const opener = checkoutOpener.current;
    if (opener?.isConnected && !opener.closest("[inert], [disabled]"))
      opener.focus({ preventScroll: true });
    if (!opener || document.activeElement !== opener)
      document.getElementById(titleId)?.focus({ preventScroll: true });
  };
  let content;
  if ((cart.isError && !cart.data) || (meta.isError && !meta.data))
    content = (
      <ErrorState
        message={(cart.error ?? meta.error)?.message}
        onRetry={() => {
          void cart.refetch();
          void meta.refetch();
        }}
      />
    );
  else if (!cart.data || !meta.data) content = <CartSkeleton />;
  else {
    const { frequent, members } = cart.data;
    const { units } = meta.data;
    const categories = meta.data.categories;
    const groups = groupCartItems(actions.items, categories);
    content = (
      <>
        <CartQuickAddForm
          inputRef={inputRef}
          quickAdd={quickAdd}
          pending={actions.pending}
        />
        <CartFrequentItems
          frequent={frequent}
          disabled={actions.pending || quickAdd.add.pending}
          onAdd={(item) => quickAdd.add.onAdd(item, "ask", false)}
        />
        <div data-od-id="cart-list">
          {actions.items.length ? (
            groups.map((category, index) => (
              <CartCategoryGroup
                key={category.id}
                category={category}
                index={index}
                units={units}
                members={members}
                items={actions.items}
                rows={category.items}
                pending={actions.pending}
                busy={actions.busy}
                pendingIds={actions.pendingIds}
                openedRow={actions.openedRow}
                onOpenedRowChange={actions.onOpenedRowChange}
                onProcessItems={processItems}
                onWrite={actions.onWrite}
                onEdit={actions.onEdit}
              />
            ))
          ) : (
            <EmptyState message="장바구니가 비었어요" />
          )}
        </div>
        <CartCheckedActions
          count={actions.checked.length}
          busy={actions.busy}
          onPurchase={() => void processItems(actions.checked)}
          onDelete={actions.onClear}
        />
      </>
    );
  }
  return (
    <PullToAdd
      action="장바구니 담기"
      disabled={actions.pending || quickAdd.add.pending}
      onAdd={() => {
        inputRef.current?.focus({ preventScroll: true });
        inputRef.current?.scrollIntoView?.({ block: "nearest" });
      }}
    >
      <PageLayout
        width="narrow"
        odId="cart-main"
        className={cn([
          "flex min-h-[calc(100dvh-var(--bottom-navigation-offset)-env(safe-area-inset-bottom))] flex-col",
          "lg:min-h-[calc(100dvh-var(--sp-10))]",
          actions.checked.length > 0 ? "pb-20" : "pb-4 lg:pb-0",
        ])}
        header={
          <PageHeader
            title="장바구니"
            titleId={titleId}
            titleTabIndex={-1}
            odId="cart"
            actions={
              <>
                <Button variant="glass" asChild>
                  <Link
                    href={inventoryListPath("categories", "cart")}
                    onNavigate={() => {
                      markHistoryBack(inventoryRoutes.lists);
                    }}
                    aria-label="장바구니 카테고리 설정"
                  >
                    설정
                  </Link>
                </Button>
              </>
            }
          >
            {/* Slot keeps its height so the list never shifts when the bar appears. */}
            <div
              className="mt-2 h-0.5 overflow-hidden rounded-full"
              data-od-id="cart-sync-bar"
              role={cart.remoteSyncing ? "progressbar" : undefined}
              aria-label={
                cart.remoteSyncing ? "장바구니 변경 받는 중" : undefined
              }
              aria-hidden={cart.remoteSyncing ? undefined : true}
            >
              <div
                className={cn([
                  "h-full bg-primary transition-opacity duration-200",
                  cart.remoteSyncing
                    ? "animate-pulse motion-reduce:animate-none"
                    : "opacity-0",
                ])}
              />
            </div>
          </PageHeader>
        }
      >
        <ShoppingNavigation current={cartRoutes.cart} />
        {cart.offline && (
          <Banner
            variant="warning"
            title="연결이 끊겼어요."
            data-od-id="cart-offline-banner"
          >
            마지막으로 받은 목록을 보여 드려요. 연결되면 바로 최신 목록으로
            맞출게요.
          </Banner>
        )}
        {cart.isError && cart.data && !cart.offline && (
          <ErrorState
            message={cart.error.message}
            onRetry={() => void cart.refetch()}
          />
        )}
        {content}
        {actions.checkout && (
          <RestockSheet
            items={actions.checkout}
            disabled={cart.offline}
            onBeforeClose={actions.onBeforeCloseCheckout}
            onClose={actions.onCloseCheckout}
            restoreFocus={restoreCheckoutFocus}
            onDone={actions.onCheckoutDone}
          />
        )}
        {actions.editor && meta.data && (
          <CartItemEditor
            item={actions.editor}
            meta={meta.data}
            disabled={cart.offline}
            onClose={() => actions.onEdit(null)}
          />
        )}

        <Toast
          open={!!actions.toastMessage}
          onOpenChange={actions.onToastOpenChange}
          message={actions.toastMessage}
          action={actions.toastAction}
        />
      </PageLayout>
    </PullToAdd>
  );
};
export default CartPage;
