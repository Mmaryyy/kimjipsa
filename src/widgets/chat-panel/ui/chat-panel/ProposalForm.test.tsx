import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentAction } from "@/entities/chat-message";
import type { DateTimeInput } from "@/shared/ui/date-time-input";
import ChatProposalForm from "./ProposalForm";

vi.mock("@/shared/ui/date-time-input", () => ({
  DateTimeInput: ({
    label,
    range,
    onConfirm,
    controlProps,
  }: ComponentProps<typeof DateTimeInput>) => (
    <input
      id={controlProps.id}
      aria-label={label}
      value={range.startDate}
      onChange={(event) =>
        onConfirm({
          ...range,
          startDate: event.target.value,
          endDate: "2099-12-31",
        })
      }
    />
  ),
}));

const dateAction = (
  targetType: string,
  dates: AgentAction["payload"],
): AgentAction => ({
  domain: "project",
  label: "프로젝트 날짜를 수정할까요?",
  expected: { [`${targetType}-id`]: "a".repeat(32) },
  payload: {
    action: "set_dates",
    projectId: "project-id",
    targetType,
    id: `${targetType}-id`,
    dates,
  },
});

const editForm = (actions: AgentAction[]) => {
  const onSave = vi.fn();
  render(
    <ChatProposalForm
      actions={actions}
      pending={false}
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  return onSave;
};

const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "저장" }));

describe("BOT-07 프로젝트 날짜 제안 수정", () => {
  it("날짜를 비우는 버튼을 날짜별 접근성 이름으로 구분해요", () => {
    editForm([
      dateAction("milestone", {
        starts_on: "2027-03-27",
        ends_on: "2027-03-27",
      }),
    ]);
    expect(
      screen.getByRole("button", { name: "시작일 비우기" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "종료일 비우기" }),
    ).toBeInTheDocument();
  });
  it("포함된 종료일만 수정하고 대상과 다른 제안 정보는 그대로 저장해요", () => {
    const action = dateAction("milestone", { ends_on: "2026-12-24" });
    const untouched = dateAction("task", { due_on: null });
    const onSave = editForm([action, untouched]);

    expect(screen.queryAllByText(/완료할 항목을 바꾸려면/)).toHaveLength(0);
    expect(screen.queryByLabelText("시작일")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("목표일")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("제목")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("종료일"), {
      target: { value: "2026-12-28" },
    });
    save();

    expect(onSave).toHaveBeenCalledExactlyOnceWith([
      {
        ...action,
        payload: { ...action.payload, dates: { ends_on: "2026-12-28" } },
      },
      untouched,
    ]);
    expect(action.payload.dates).toEqual({ ends_on: "2026-12-24" });
  });

  it.each<[string, AgentAction["payload"], AgentAction["payload"]]>([
    [
      "project",
      { starts_on: null, target_on: "2026-12-24" },
      { starts_on: null, target_on: null },
    ],
    ["milestone", { ends_on: "2026-12-24" }, { ends_on: null }],
    [
      "task",
      { starts_on: "2026-12-24", due_on: null },
      { starts_on: null, due_on: null },
    ],
  ])(
    "%s 날짜를 비우면 생략된 키 없이 명시적인 null로 저장해요",
    (targetType, dates, cleared) => {
      const action = dateAction(targetType, dates);
      const onSave = editForm([action]);

      fireEvent.click(screen.getByRole("button", { name: /일 비우기$/ }));
      save();

      expect(onSave).toHaveBeenCalledExactlyOnceWith([
        { ...action, payload: { ...action.payload, dates: cleared } },
      ]);
    },
  );

  it.each([
    ["starts_on", "시작일", "2026-12-25"],
    ["ends_on", "종료일", "2026-12-23"],
  ])(
    "같은 날의 %s만 바꿔도 반대쪽 날짜는 조정하지 않아요",
    (key, label, next) => {
      const dates = { starts_on: "2026-12-24", ends_on: "2026-12-24" };
      const action = dateAction("milestone", dates);
      const onSave = editForm([action]);

      fireEvent.change(screen.getByLabelText(label), {
        target: { value: next },
      });
      save();

      expect(onSave).toHaveBeenCalledExactlyOnceWith([
        {
          ...action,
          payload: { ...action.payload, dates: { ...dates, [key]: next } },
        },
      ]);
    },
  );

  it.each([
    ["project", "starts_on", "시작일"],
    ["milestone", "ends_on", "종료일"],
    ["project", "target_on", "목표일"],
    ["task", "due_on", "마감일"],
  ])(
    "%s의 %s null을 다시 날짜로 바꾸어도 다른 날짜 키를 추가하지 않아요",
    (targetType, key, label) => {
      const action = dateAction(targetType, { [key]: null });
      const onSave = editForm([action]);

      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      expect(screen.getByLabelText(label)).toHaveValue("");
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: "2026-12-28" },
      });
      save();

      expect(onSave).toHaveBeenCalledExactlyOnceWith([
        {
          ...action,
          payload: { ...action.payload, dates: { [key]: "2026-12-28" } },
        },
      ]);
    },
  );

  it("수정하지 않고 저장하면 생략한 날짜와 명시적인 null을 구별해 유지해요", () => {
    const actions = [
      dateAction("project", { starts_on: null }),
      dateAction("milestone", { ends_on: null }),
    ];
    const onSave = editForm(actions);

    save();

    expect(onSave).toHaveBeenCalledExactlyOnceWith(actions);
  });

  it("서버 날짜 검증 오류를 표시하고 수정한 날짜를 유지해요", () => {
    const action = dateAction("project", { target_on: "2026-12-24" });
    const props = {
      actions: [action],
      pending: false,
      onSave: vi.fn(),
      onClose: vi.fn(),
    };
    const view = render(<ChatProposalForm {...props} />);

    fireEvent.change(screen.getByLabelText("목표일"), {
      target: { value: "2026-12-28" },
    });
    save();
    view.rerender(
      <ChatProposalForm
        {...props}
        error="프로젝트 기간 안의 날짜를 선택해 주세요."
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "프로젝트 기간 안의 날짜를 선택해 주세요.",
    );
    expect(screen.getByLabelText("목표일")).toHaveValue("2026-12-28");
  });

  it("처리 중에는 날짜 입력과 저장·취소를 비활성화해요", () => {
    render(
      <ChatProposalForm
        actions={[dateAction("task", { due_on: "2026-12-24" })]}
        pending
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("마감일")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "마감일 비우기" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "수정 취소" })).toBeDisabled();
  });

  it("수정 취소는 변경한 날짜를 저장하지 않아요", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const action = dateAction("task", { due_on: "2026-12-24" });
    render(
      <ChatProposalForm
        actions={[action]}
        pending={false}
        onSave={onSave}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText("마감일"), {
      target: { value: "2026-12-28" },
    });
    fireEvent.click(screen.getByRole("button", { name: "수정 취소" }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
    expect(action.payload.dates).toEqual({ due_on: "2026-12-24" });
  });
});
