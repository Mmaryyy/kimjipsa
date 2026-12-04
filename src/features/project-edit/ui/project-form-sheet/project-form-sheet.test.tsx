import type * as SharedUi from "@/shared/ui";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import ProjectFormSheet from "./index";
const state = vi.hoisted(() => ({ write: vi.fn(), confirm: vi.fn() }));
vi.mock("@/entities/project/api/api", () => ({ writeProject: state.write }));
vi.mock("@/shared/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedUi>()),
  useConfirm: () => state.confirm,
  FormSheet: ({
    children,
  }: {
    children: (id: string, finish: () => void) => ReactNode;
  }) => children("form", () => {}),
}));
it("삭제 갱신이 시트를 닫기 전에 시트 기록을 정리하고 목록으로 이동한다", async () => {
  const order: string[] = [];
  const originalWindow = window;
  const replace = vi.fn(() => order.push("navigate"));
  const history = {
    state: { formSheet: "sheet" },
    replaceState: vi.fn((next) => {
      history.state = next;
    }),
  };
  let confirmAction: () => Promise<void> = async () => {};
  let cancel: (value: boolean) => void = () => {};
  state.confirm.mockImplementation((options) => {
    confirmAction = options.onConfirm;
    return new Promise<boolean>((resolve) => {
      cancel = resolve;
    });
  });
  state.write.mockResolvedValue({ id: "choice" });
  function Example() {
    const form = useForm({ defaultValues: { title: "후보" } });
    return (
      <ProjectFormSheet
        form={form}
        title="고르기"
        odId="test"
        onClose={() => {}}
        command={() => ({
          action: "save_choice",
          projectId: "project",
          item: {
            question: "후보",
            due_on: null,
            area_id: null,
            task_id: null,
          },
        })}
        deletion={{
          command: {
            action: "delete_choice",
            projectId: "project",
            id: "choice",
          },
          name: "고르기",
          description: "삭제",
          deletedPath: "/projects/project/choices",
        }}
      >
        내용
      </ProjectFormSheet>
    );
  }
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Example />
    </QueryClientProvider>,
  );
  vi.spyOn(client, "invalidateQueries").mockImplementation(async () => {
    order.push("refresh");
    expect(history.state.formSheet).toBeUndefined();
    view.unmount();
    cancel(false);
  });
  try {
    fireEvent.click(screen.getByRole("button", { name: "고르기 삭제" }));
    vi.stubGlobal("window", {
      location: { replace },
      history,
      addEventListener: originalWindow.addEventListener.bind(originalWindow),
      removeEventListener:
        originalWindow.removeEventListener.bind(originalWindow),
    });
    await act(async () => {
      await confirmAction();
    });
    expect(replace).toHaveBeenCalledExactlyOnceWith(
      "/projects/project/choices",
    );
    expect(order).toEqual(["navigate", "refresh"]);
  } finally {
    vi.unstubAllGlobals();
  }
});
