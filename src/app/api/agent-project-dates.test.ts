// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { parseAgentActions } from "./agent-actions.schema";
vi.mock("server-only", () => ({}));

const projectId = "10000000-0000-4000-8000-000000000001";
const itemId = "20000000-0000-4000-8000-000000000002";
function action(
  targetType: string,
  dates: Record<string, unknown>,
  extra = {},
) {
  return [
    {
      domain: "project",
      label: "상견례 날짜 변경",
      expected: {},
      payload: {
        action: "set_dates",
        projectId,
        targetType,
        id: targetType === "project" ? projectId : itemId,
        dates,
        ...extra,
      },
    },
  ];
}

describe("PRJ-14/BOT-07 SCN-PRJ-5 기존 항목 날짜 수정 명령", () => {
  it.each([
    ["project", { starts_on: "2027-01-01", target_on: "2027-06-01" }],
    ["milestone", { starts_on: "2027-03-27", ends_on: "2027-03-27" }],
    ["task", { due_on: "2027-03-27" }],
  ])("%s 날짜 수정을 기존 대상 ID와 함께 유지해요", (targetType, dates) => {
    const input = action(String(targetType), dates as Record<string, unknown>);
    expect(parseAgentActions(input)).toEqual(input);
  });
  it("명시한 날짜 해제만 전달하고 생략한 필드를 채우지 않아요", () => {
    expect(
      parseAgentActions(action("task", { due_on: null }))[0].payload.dates,
    ).toEqual({ due_on: null });
  });
  it.each([
    ["milestone", {}],
    ["task", { due_on: "2027-02-30" }],
    ["task", { due_on: "03/27" }],
    ["task", { due_on: 327 }],
    ["project", { due_on: "2027-03-27" }],
    ["milestone", { target_on: "2027-03-27" }],
    ["task", { ends_on: "2027-03-27" }],
    ["milestone", { starts_on: "2027-03-27", title: "몰래 변경" }],
    ["milestone", { starts_on: "2027-03-28", ends_on: "2027-03-27" }],
    ["task", { starts_on: "2027-03-28", due_on: "2027-03-27" }],
    ["project", { starts_on: "2027-03-28", target_on: "2027-03-27" }],
    ["reservation", { starts_on: "2027-03-27" }],
  ])("잘못된 %s 날짜 patch %j를 거절해요", (targetType, dates) => {
    expect(() =>
      parseAgentActions(
        action(String(targetType), dates as Record<string, unknown>),
      ),
    ).toThrow();
  });
  it("프로젝트 자체를 바꿀 때 다른 대상 ID를 지정할 수 없어요", () => {
    expect(() =>
      parseAgentActions(
        action("project", { target_on: "2027-03-27" }, { id: itemId }),
      ),
    ).toThrow();
  });
  it.each(["choicesContract", "choiceId"])(
    "모델이 날짜 명령에 내부 계약 필드 %s를 지정할 수 없어요",
    (field) => {
      expect(() =>
        parseAgentActions(
          action("project", { target_on: "2027-03-27" }, { [field]: true }),
        ),
      ).toThrow();
    },
  );
  it("날짜 명령에 다른 필드 변경 명령을 끼워 넣을 수 없어요", () => {
    expect(() =>
      parseAgentActions(
        action(
          "milestone",
          { starts_on: "2027-03-27" },
          { item: { title: "덮어쓰기" } },
        ),
      ),
    ).toThrow();
  });
});
