import { ConfirmTestProvider as ConfirmProvider } from "@/shared/ui/confirm-test-provider";
import type { ReactElement } from "react";
import { readFileSync } from "node:fs";
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutConfirm,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CartItem } from "@/entities/cart-item";
import type * as CartEntity from "@/entities/cart-item";
import type { InventoryMeta } from "@/entities/inventory-item";
import { ToastProvider } from "@/shared/ui";
import CartPage from ".";

const render = (ui: ReactElement) =>
  renderWithoutConfirm(ui, { wrapper: ConfirmProvider });
const state = vi.hoisted(() => ({
  items: [] as CartItem[],
  write: vi.fn(),
  offline: false,
}));
const meta = JSON.parse(
  readFileSync("mocks/inventory-meta.json", "utf8"),
) as InventoryMeta;
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/entities/cart-item", async (original) => ({
  ...(await original<typeof CartEntity>()),
  useCart: () => ({
    data: { items: state.items, frequent: [], members: [] },
    offline: state.offline,
    syncedAt: 0,
  }),
  useCartActions: () => ({
    mutateAsync: state.write,
    pendingIds: [],
    isPending: false,
  }),
}));
vi.mock("@/entities/inventory-item", () => ({
  useInventoryMeta: () => ({ data: meta }),
  useInventory: () => ({ data: [] }),
  useInventoryActions: () => ({ meta: {} }),
}));
vi.mock("@/features/cart-add", () => ({
  useCartAdd: () => ({ pending: false }),
}));
const resizeObserver = globalThis.ResizeObserver;
afterEach(async () => {
  cleanup();
  // Sheet history cleanup finishes before the next overlay test starts.
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
  vi.stubGlobal("ResizeObserver", resizeObserver);
});
beforeEach(() => {
  state.offline = false;
  state.items = ["달걀", "두부"].map((name) => ({
    id: crypto.randomUUID(),
    name,
    quantity: 2,
    unit_id: meta.units[0]!.id,
    category_id: meta.categories[0]!.id,
    memo: "",
    link_url: "",
    added_by: null,
    checked_by: null,
    checked_at: null,
    is_checked: false,
    inventory_item_id: null,
    purchased_at: null,
    created_at: new Date().toISOString(),
  }));
  state.write.mockReset().mockImplementation(async (command) => {
    state.items = state.items.flatMap((item) => {
      if (command.action === "delete-selected" && command.ids.includes(item.id))
        return [];
      if (
        command.action === "clear-checked" &&
        item.is_checked &&
        command.ids.includes(item.id)
      )
        return [];
      if (item.id !== command.id) return [item];
      if (command.action === "delete") return [];
      if (command.action === "check")
        return [{ ...item, is_checked: command.checked }];
      if (command.action === "save") return [{ ...item, ...command.item }];
      return [item];
    });
    return { results: [] };
  });
});
const showCart = () =>
  render(
    <ToastProvider>
      <CartPage />
    </ToastProvider>,
  );
describe("CART-03 CART-07 CART-13 CART-14 제자리 처리", () => {
  it("체크해도 원래 행을 유지하며 처리 개수가 바뀌고 해제하면 숨겨요", async () => {
    const view = showCart();
    const row = screen
      .getByRole("checkbox", { name: "달걀 담음" })
      .closest("li");
    expect(
      screen.queryByRole("button", { name: /구매 완료/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "달걀 담음" }));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    view.rerender(
      <ToastProvider>
        <CartPage />
      </ToastProvider>,
    );
    expect(screen.getByRole("button", { name: "구매 완료(1)" })).toBeVisible();
    const actions = document.querySelector('[data-od-id="cart-actions"]')!;
    expect(actions).toHaveAttribute("data-cart-actions-visible", "true");
    expect(actions).not.toHaveAttribute("inert");
    expect(
      screen.getByRole("checkbox", { name: "달걀 담음" }).closest("li"),
    ).toBe(row);
    expect(screen.queryByText("담은 항목")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "편집" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "달걀 담음" }));
    await waitFor(() => expect(state.write).toHaveBeenCalledTimes(2));
    view.rerender(
      <ToastProvider>
        <CartPage />
      </ToastProvider>,
    );
    expect(
      screen.queryByRole("button", { name: /구매 완료/ }),
    ).not.toBeInTheDocument();
    expect(actions).toHaveAttribute("data-cart-actions-visible", "false");
    expect(actions).toHaveAttribute("inert");
    expect(actions).toHaveAttribute("aria-hidden", "true");
  });
  it("SCN-CART-5 나중에 하기는 확인 없이 닫고 체크와 포커스를 복원해요", async () => {
    state.items[0]!.is_checked = true;
    showCart();
    const opener = screen.getByRole("button", { name: "구매 완료(1)" });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole("dialog", { name: "재고 반영" });
    fireEvent.click(screen.getByRole("button", { name: "나중에 할게요" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state.write).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "달걀 담음" })).toBeChecked();
  });
  it.each([1, 2])(
    "CART-13 체크 %s개 삭제도 확인 후 실행해요",
    async (count) => {
      state.items.slice(0, count).forEach((item) => {
        item.is_checked = true;
      });
      showCart();
      fireEvent.click(screen.getByRole("button", { name: "삭제" }));
      expect(state.write).not.toHaveBeenCalled();
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "취소하기",
        }),
      );
      expect(state.write).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "삭제" }));
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "삭제",
        }),
      );
      await waitFor(() =>
        expect(state.write).toHaveBeenCalledWith({
          action: "clear-checked",
          ids: expect.any(Array),
        }),
      );
      expect(state.items).toHaveLength(2 - count);
    },
  );
  it("CART-06 SCN-CART-1 링크를 수정해 저장 명령으로 보내요", async () => {
    showCart();
    fireEvent.click(screen.getByRole("button", { name: "달걀" }));
    fireEvent.change(screen.getByRole("textbox", { name: "쇼핑몰 링크" }), {
      target: { value: "https://example.com/eggs" },
    });
    fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", {
        name: "저장",
      })[0]!,
    );
    await waitFor(() =>
      expect(state.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "save",
          item: expect.objectContaining({
            link_url: "https://example.com/eggs",
          }),
        }),
      ),
    );
  });
  it("CART-06 SCN-CART-1 바꾸고 닫으면 저장 확인을 보여요", async () => {
    showCart();
    fireEvent.click(screen.getByRole("button", { name: "달걀" }));
    fireEvent.change(screen.getByRole("textbox", { name: "쇼핑몰 링크" }), {
      target: { value: "https://example.com/eggs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(
      await screen.findByRole("alertdialog", {
        name: /변경 사항.*저장할까요\?/,
      }),
    ).toBeVisible();
    expect(state.write).not.toHaveBeenCalled();
  });
  it("수량만 변경해 저장해요", async () => {
    showCart();
    fireEvent.click(
      screen.getByRole("button", { name: "달걀 수량 2개, 눌러서 바꾸기" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "달걀 늘리기" }));
    await waitFor(() =>
      expect(state.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "save",
          item: expect.objectContaining({ quantity: 3 }),
        }),
      ),
    );
  });
  it("CART-01 수량을 펼쳐 직접 입력하고 다른 항목이나 Esc로 접어요", async () => {
    showCart();
    const quantity = () =>
      screen.getByRole("button", { name: /달걀 수량 .*눌러서 바꾸기/ });
    expect(quantity()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(quantity());
    expect(screen.getByRole("button", { name: "달걀 늘리기" })).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "달걀 수량 직접 입력" }),
    );
    const input = screen.getByRole("textbox", { name: "달걀 수량" });
    fireEvent.change(input, { target: { value: "3.5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(state.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "save",
          item: expect.objectContaining({ quantity: 3.5 }),
        }),
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /두부 수량 .*눌러서 바꾸기/ }),
    );
    expect(quantity()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "두부 늘리기" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.getByRole("button", { name: /두부 수량 .*눌러서 바꾸기/ }),
    ).toHaveAttribute("aria-expanded", "false");
  });
  it("오프라인에서는 수량과 처리를 막아요", () => {
    state.items[0]!.is_checked = true;
    state.offline = true;
    showCart();
    expect(
      screen.getByRole("button", { name: "달걀 수량 2개, 눌러서 바꾸기" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "구매 완료(1)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "삭제" })).toBeDisabled();
  });
});

describe("CART-07 INV-12 SCN-CART-4 반영 시트 되돌리기 토스트", () => {
  it.each([false, true])(
    "되돌리기 요청과 결과를 보여 줘요 (충돌: %s)",
    async (conflict) => {
      state.items.forEach((item) => {
        item.is_checked = true;
      });
      const token = crypto.randomUUID();
      state.write.mockImplementation(async (command) => {
        if (command.action === "checkout") {
          const purchased = [...state.items];
          state.items = [];
          return {
            undoToken: token,
            results: purchased.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              status: "enough",
              unit_id: item.unit_id,
            })),
          };
        }
        if (conflict) throw new Error("다른 변경이 있어 되돌릴 수 없어요.");
        return {};
      });
      showCart();
      fireEvent.click(screen.getByRole("button", { name: "구매 완료(2)" }));
      await screen.findByRole("dialog", { name: "재고 반영" });
      for (const select of screen.getAllByLabelText("보관 장소"))
        fireEvent.change(select, {
          target: {
            value: meta.locations.find((location) => location.enabled)!.id,
          },
        });
      fireEvent.click(screen.getByRole("button", { name: "재고에 반영" }));
      const undo = await screen.findByRole("button", { name: "되돌리기" });
      const command = state.write.mock.calls[0]![0];
      expect(command.action).toBe("checkout");
      expect(command.entries).toHaveLength(2);
      expect(
        command.entries.every((entry: object) => !("stock" in entry)),
      ).toBe(true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("checkbox", { name: "달걀 담음" }),
      ).not.toBeInTheDocument();
      fireEvent.click(undo);
      await waitFor(() =>
        expect(state.write).toHaveBeenLastCalledWith({
          action: "undo-restock",
          token,
        }),
      );
      expect(
        await screen.findByText(
          conflict
            ? "다른 변경이 있어 되돌릴 수 없어요."
            : "재고 반영을 되돌렸어요",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "되돌리기" }),
      ).not.toBeInTheDocument();
    },
  );
});

describe.each([false, true])("KIMJIPSA-4 시트 닫기 (터치: %s)", (coarse) => {
  beforeEach(() => {
    vi.stubGlobal("PointerEvent", MouseEvent);
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(pointer: coarse)" && coarse,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  it("SCN-CART-5 바깥 누르기 취소는 시트로, 최종 닫기는 장바구니 동작으로 돌아가요", async () => {
    state.items[0]!.is_checked = true;
    showCart();
    const opener = screen.getByRole("button", { name: "구매 완료(1)" });
    opener.focus();
    fireEvent.click(opener);
    const sheet = await screen.findByRole("dialog", { name: "재고 반영" });
    const toggle = within(sheet).getByRole("switch");
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    const overlay = document.querySelector(".kj-overlay")!;
    fireEvent.pointerDown(overlay, { button: 0 });
    fireEvent.pointerUp(overlay, { button: 0 });
    fireEvent.click(overlay, { button: 0 });
    const confirmBox = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirmBox).getByRole("button", { name: "취소하기" }),
    );
    await waitFor(() =>
      expect(sheet.contains(document.activeElement)).toBe(true),
    );
    expect(toggle).not.toBeChecked();
    if (coarse) {
      const handle = sheet.querySelector("[data-vaul-handle]")!;
      Object.assign(handle, { setPointerCapture: vi.fn() });
      // Vaul ignores drags during its opening animation.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      fireEvent.pointerDown(handle, { clientY: 10 });
      fireEvent.pointerMove(handle, { clientY: 210 });
      expect(sheet.style.transform).toBe("translate3d(0, 200px, 0)");
      // JSDOM keeps translate3d instead of computing a transform matrix.
      sheet.style.transform = "matrix(1, 0, 0, 1, 0, 200)";
      fireEvent.pointerUp(handle, { clientY: 210 });
    } else {
      fireEvent.keyDown(sheet, { key: "Escape" });
    }
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "닫기",
      }),
    );
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state.write).not.toHaveBeenCalled();
    fireEvent.click(opener);
    expect(await screen.findByRole("switch")).toBeChecked();
  });

  it.each(["푸터", "Escape"])(
    "SCN-CART-5 미체크 스와이프를 %s로 닫을 때 복원을 기다리고 실패하면 재시도해요",
    async (trigger) => {
      const failed = Promise.withResolvers<void>();
      const retry = Promise.withResolvers<void>();
      const write = state.write.getMockImplementation()!;
      state.write.mockImplementation((command) => {
        if (command.action !== "check" || command.checked)
          return write(command);
        const rollback = state.write.mock.calls.length === 2 ? failed : retry;
        return rollback.promise.then(() => write(command));
      });
      showCart();
      const row = screen
        .getByRole("checkbox", { name: "달걀 담음" })
        .closest("li")!;
      row.focus();
      fireEvent.keyDown(row, { key: "ArrowLeft" });
      const opener = within(row).getByRole("button", {
        name: "달걀 구매 완료",
      });
      opener.focus();
      fireEvent.click(opener);
      const sheet = await screen.findByRole("dialog", { name: "재고 반영" });
      expect(state.items[0]?.is_checked).toBe(true);
      const skip = within(sheet).getByRole("button", { name: "나중에 할게요" });
      if (trigger === "푸터") {
        fireEvent.click(skip);
        expect(skip).toBeDisabled();
        expect(
          within(sheet).getByRole("button", { name: "구매 완료만" }),
        ).toBeDisabled();
        fireEvent.click(skip);
        fireEvent.keyDown(sheet, { key: "Escape" });
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      } else {
        fireEvent.keyDown(sheet, { key: "Escape" });
        const alert = screen.getByRole("alertdialog");
        fireEvent.click(within(alert).getByRole("button", { name: "닫기" }));
        expect(
          within(alert).getByRole("button", { name: "처리하고 있어요" }),
        ).toBeDisabled();
      }
      expect(state.write).toHaveBeenCalledTimes(2);
      expect(sheet).toBeInTheDocument();
      await act(async () => failed.reject(new Error("담음 상태 복원 실패")));
      const retrySurface =
        trigger === "푸터" ? sheet : screen.getByRole("alertdialog");
      expect(within(retrySurface).getByRole("alert")).toHaveTextContent(
        "담음 상태 복원 실패",
      );
      expect(state.items[0]?.is_checked).toBe(true);
      fireEvent.click(
        within(retrySurface).getByRole("button", {
          name: trigger === "푸터" ? "다시 시도하기" : "닫기",
        }),
      );
      expect(retrySurface).toBeInTheDocument();
      await act(async () => retry.resolve());
      await waitFor(() => expect(row).toHaveFocus());
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(sheet).not.toBeInTheDocument();
      expect(
        screen.getByRole("checkbox", { name: "달걀 담음" }),
      ).not.toBeChecked();
      expect(state.write).toHaveBeenCalledTimes(3);
    },
  );
});

it("CART-09 재고 없이 구매하면 장바구니 제목으로 포커스를 돌리고 한 번에 되돌려요", async () => {
  state.items[0]!.is_checked = true;
  const token = crypto.randomUUID();
  const before = structuredClone(state.items);
  state.write.mockImplementation(async (command) => {
    if (command.action === "checkout") {
      state.items = state.items.filter((item) => item.id !== before[0]!.id);
      return { undoToken: token, results: [] };
    }
    state.items = before;
    return {};
  });
  showCart();
  const opener = screen.getByRole("button", { name: "구매 완료(1)" });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.click(await screen.findByRole("switch"));
  fireEvent.click(screen.getByRole("button", { name: "구매 완료만" }));
  const undo = await screen.findByRole("button", { name: "되돌리기" });
  expect(screen.getByText("1개 품목을 구매 완료했어요")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "장바구니" })).toHaveFocus(),
  );
  fireEvent.click(undo);
  await waitFor(() =>
    expect(state.write).toHaveBeenLastCalledWith({
      action: "undo-restock",
      token,
    }),
  );
  expect(
    await screen.findByRole("checkbox", { name: "달걀 담음" }),
  ).toBeChecked();
  expect(screen.getByText("구매 완료를 되돌렸어요")).toBeInTheDocument();
});
