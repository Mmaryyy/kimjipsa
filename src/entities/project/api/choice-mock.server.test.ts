import { expect, it, vi } from "vitest";
import {
  projectCandidates,
  projectChoiceResult,
} from "../model/project-list.utils";
import {
  projectCommand,
  type ProjectChoiceCommand,
} from "../model/project.schema";
import { readMockLists, writeMockList } from "./list-mock.server";
import { projectMock } from "./mock.server";
import {
  seedProjectChoices,
  writeProjectChoiceMock,
} from "./module-mock.server";
import { projectChoiceRow } from "./type";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/server", () => ({ mockJson: vi.fn() }));

const members = [
  { user_id: "d62fc727-1f04-4924-b703-afc0007bda2a", display_name: "지수" },
  { user_id: "d62fc727-1f04-4924-b703-afc0007bda2b", display_name: "민호" },
];

function setup() {
  const store = projectMock(new Map(), members);
  const projectId = store.projects[0].id;
  const [owner, partner] = members.map(({ user_id }) => user_id);
  const choice = (question: string) =>
    projectChoiceRow.parse(
      store.decisions.find((row) => row.question === question),
    );
  const write = (command: ProjectChoiceCommand, actor = owner) =>
    writeProjectChoiceMock(store, command, members, actor);
  return { store, projectId, owner, partner, choice, write };
}

it("이전 결과 글과 확정 후보 ID, 일반 목록의 선택 이력을 구분한다", () => {
  const { store, choice } = setup();
  expect(projectChoiceResult(choice("신혼여행지"), store.listItems)).toEqual({
    kind: "legacy",
    text: "파리 4박 + 로마 4박",
  });
  const matched = choice("상견례 장소");
  const result = projectChoiceResult(matched, store.listItems);
  expect(result).toMatchObject({
    kind: "candidate",
    candidate: { id: matched.selected_candidate_id, title: "한정식집" },
  });
  expect(choice("폐백을 할까?").status).toBe("on_hold");
  const history = choice("여행 일정 후보");
  const list = store.lists.find(({ id }) => id === history.candidate_list_id)!;
  const data = projectCandidates(list, { ...store, members });
  expect(history.selected_candidate_id).toBeNull();
  expect(data.previousSelections.map(({ title }) => title)).toEqual([
    "파리에서 출발",
    "로마에서 출발",
  ]);
  expect(data.candidates.map(({ status }) => status)).toEqual([
    "candidate",
    "candidate",
  ]);
});

it("100자가 넘는 이전 후보는 options에 원문을 두고 자르기 전에 최종 선택을 맞춘다", () => {
  const { store, projectId } = setup();
  const longTitle = `${"가".repeat(100)}나`;
  const options = `${longTitle}\n${"가".repeat(100)}다`;
  store.decisions = [
    {
      id: projectId,
      project_id: projectId,
      question: "일정",
      status: "decided",
      due_on: null,
      options,
      final_choice: longTitle,
      opinions: [],
    },
  ];
  store.lists = [];
  store.listItems = [];
  store.candidateVotes = [];

  seedProjectChoices(store, members);

  const choice = projectChoiceRow.parse(store.decisions[0]);
  expect(choice.options).toBe(options);
  expect(store.listItems.map(({ title }) => title)).toEqual([
    "가".repeat(100),
    "가".repeat(100),
  ]);
  expect(choice.selected_candidate_id).toBe(store.listItems[0].id);
});

it("두 사람의 투표와 의견을 나누고 보류·확정·되돌리기의 현재 상태를 검증한다", () => {
  const { store, projectId, owner, partner, write } = setup();
  const id = write({
    action: "save_choice",
    projectId,
    item: { question: "교통편", due_on: null, area_id: null, task_id: null },
  });
  const row = store.decisions.find((decision) => decision.id === id)!;
  const list = store.lists.find((list) => list.id === row.candidate_list_id)!;
  const candidateId = writeMockList(
    store,
    {
      action: "save_list_item",
      projectId,
      listId: list.id,
      item: {
        title: "기차",
        status: "candidate",
        price: null,
        links: [],
        values: {},
        tags: [],
        done_tags: [],
        memo: "",
      },
    },
    owner,
  );
  const status = () =>
    projectCandidates(list, { ...store, members }).candidates[0].status;
  for (const vote of ["up", "down"] as const) {
    for (const actor of [owner, partner]) {
      writeMockList(
        store,
        {
          action: "set_candidate_vote",
          id: candidateId,
          projectId,
          listId: list.id,
          vote,
        },
        actor,
      );
    }
    expect(status()).toBe(vote === "up" ? "candidate" : "excluded");
    expect(row.selected_candidate_id).toBeNull();
  }
  expect(() =>
    writeMockList(
      store,
      {
        action: "set_candidate_status",
        id: candidateId,
        projectId,
        listId: list.id,
        status: "selected",
      },
      owner,
    ),
  ).toThrow();
  const opinion = { action: "save_choice_opinion", projectId, id } as const;
  write({ ...opinion, item: { opinion: "좋아요" } });
  write({ ...opinion, item: { opinion: "나는 버스" } }, partner);
  write({ ...opinion, item: { opinion: "시간 확인" } });
  expect(row.opinions.map(({ opinion }) => opinion)).toEqual([
    "시간 확인",
    "나는 버스",
  ]);
  expect(
    projectCommand.safeParse({
      ...opinion,
      item: { opinion: "첫 줄\n둘째 줄" },
    }).success,
  ).toBe(false);

  const finish = {
    action: "finish_choice",
    candidateId,
    projectId,
    id,
  } as const;
  write({ action: "set_choice_on_hold", projectId, id, onHold: true });
  expect(() => write(finish)).toThrow();
  write({ action: "set_choice_on_hold", projectId, id, onHold: false });
  write(finish);
  expect(row.selected_candidate_id).toBe(candidateId);
  expect(store.listItems.find(({ id }) => id === candidateId)?.status).toBe(
    "candidate",
  );
  const oldUndo = {
    action: "reopen_choice",
    projectId,
    id,
    expectedDecisionAt: row.decided_at!,
  } as const;
  write(oldUndo);
  write(finish, partner);
  expect(() => write(oldUndo)).toThrow();
  expect(row.decided_by).toBe(partner);
});

it("답례품은 미배정 인원이 있어도 확정하고 명단과 고르기 접근을 구분한다", () => {
  const { store, projectId, choice, write } = setup();
  const gift = choice("답례품 후보");
  const list = store.lists.find((list) => list.id === gift.candidate_list_id)!;
  const data = projectCandidates(list, {
    ...store,
    ...readMockLists(store, projectId),
    members,
  });
  expect(
    data.candidates.filter(({ status }) => status === "selected"),
  ).toHaveLength(2);
  expect(data.people.length - data.assignedTo.size).toBe(1);
  write({ action: "finish_choice", projectId, id: gift.id, candidateId: null });
  expect(projectChoiceResult(choice("답례품 후보"), store.listItems)).toEqual({
    kind: "quantity",
  });
  store.projects[0].modules = ["decisions"];
  expect(readMockLists(store, projectId).photos.length).toBeGreaterThan(0);
  store.projects[0].modules = ["lists"];
  expect(readMockLists(store, projectId).lists.map(({ kind }) => kind)).toEqual(
    ["people"],
  );
  expect(readMockLists(store, projectId).photos).toEqual([]);
});
