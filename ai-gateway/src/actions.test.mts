// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AgentAction } from "../../src/entities/chat-message/model/chat.schema.ts";
import { withSnapshotChecks } from "./actions.mts";
import { projectSnapshotSchema } from "./hermes.mts";

const projectId = "10000000-0000-4000-8000-000000000001";
const itemId = "20000000-0000-4000-8000-000000000002";
const projectRevision = "a".repeat(32);
const taskRevision = "b".repeat(32);
const milestoneRevision = "c".repeat(32);
const snapshot = () =>
  projectSnapshotSchema.parse({
    project: { id: projectId, title: "결혼준비", revision: projectRevision },
    // Deliberately share IDs across sources; revision selection must honor targetType.
    tasks: [{ id: itemId, revision: taskRevision }],
    milestones: [{ id: itemId, title: "상견례", revision: milestoneRevision }],
  });
function action(targetType: string): AgentAction {
  return {
    domain: "project",
    label: "날짜 변경",
    payload: {
      action: "set_dates",
      projectId,
      targetType,
      id: targetType === "project" ? projectId : itemId,
      dates: { starts_on: "2027-03-27" },
    },
    expected: { [itemId]: "f".repeat(32) },
  };
}
const context = () => ({
  events: [],
  cart: [],
  inventory: [],
  projectSnapshots: [snapshot()],
});

describe("PRJ-14/BOT-07 날짜 수정 스냅샷 경계", () => {
  it.each([
    ["project", projectId, projectRevision],
    ["milestone", itemId, milestoneRevision],
    ["task", itemId, taskRevision],
  ])(
    "%s 리비전은 정확한 서버 조회에서만 가져와요",
    (targetType, id, revision) => {
      expect(
        withSnapshotChecks([action(targetType)], context())[0].expected,
      ).toEqual({ [id]: revision });
    },
  );
  it("주요 일정을 조회하지 않았으면 같은 ID 할 일 리비전을 사용하지 않아요", () => {
    const current = context();
    current.projectSnapshots = [
      projectSnapshotSchema.parse({
        project: { id: projectId },
        tasks: [{ id: itemId, revision: taskRevision }],
      }),
    ];
    expect(
      withSnapshotChecks([action("milestone")], current)[0].expected,
    ).toEqual({});
  });
  it("다른 프로젝트에서 얻은 리비전으로 수정하지 않아요", () => {
    const proposed = action("milestone");
    proposed.payload.projectId = "30000000-0000-4000-8000-000000000003";
    expect(withSnapshotChecks([proposed], context())[0].expected).toEqual({});
  });
  it("기존 할 일 완료의 서버 리비전 검사를 유지해요", () => {
    const proposed: AgentAction = {
      domain: "project",
      label: "완료",
      payload: { action: "set_task_done", projectId, id: itemId, done: true },
      expected: {},
    };
    expect(withSnapshotChecks([proposed], context())[0].expected).toEqual({
      [itemId]: taskRevision,
    });
  });
  it.each([
    { project: { id: projectId, revision: "bad" }, tasks: [] },
    {
      project: { id: projectId },
      tasks: [],
      milestones: [{ id: itemId, revision: "bad" }],
    },
  ])("유효하지 않은 서버 리비전 응답은 거절해요", (input) => {
    expect(projectSnapshotSchema.safeParse(input).success).toBe(false);
  });
});
