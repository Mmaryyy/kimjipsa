import { expect, it, vi } from "vitest";
import {
  projectCandidates,
  projectChoiceResult,
} from "../model/project-list.utils";
import {
  projectCommand,
  type ProjectChoiceCommand,
} from "../model/project.schema";
import {
  mockDeliveryFeeColumn,
  readMockLists,
  saveMockListPhoto,
  writeMockList,
} from "./list-mock.server";
import { projectMock, writeProjectMock } from "./mock.server";
import {
  seedProjectChoices,
  writeProjectChoiceMock,
} from "./module-mock.server";
import { projectListItemInput } from "../model/project-list.schema";
import { projectListItemRow, projectChoiceRow } from "./type";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/server", () => ({ mockJson: vi.fn() }));

const members = [
  { user_id: "d62fc727-1f04-4924-b703-afc0007bda2a", display_name: "지수" },
  { user_id: "d62fc727-1f04-4924-b703-afc0007bda2b", display_name: "민호" },
];

it("사진은 후보마다 10장까지만 저장하며 같은 업로드의 재시도는 중복되지 않는다", () => {
  const { store, projectId, owner, choice } = setup();
  store.projects[0].modules = ["decisions"];
  const listId = choice("답례품 후보").candidate_list_id;
  const id = store.listItems.find(({ list_id }) => list_id === listId)!.id;
  const otherId = store.listItems.find(
    (row) => row.list_id === listId && row.id !== id,
  )!.id;
  const bytes = new Blob(["photo"], { type: "image/jpeg" });
  const files: [Blob, Blob] = [bytes, bytes];
  const current = () =>
    readMockLists(store, projectId).photos.filter(
      ({ item_id }) => item_id === id,
    );
  const initial = current().length;

  const uploadKey = crypto.randomUUID();
  const retryId = saveMockListPhoto(
    store,
    projectId,
    listId,
    id,
    files,
    uploadKey,
  );
  expect(retryId).not.toBe(uploadKey);
  expect(
    saveMockListPhoto(store, projectId, listId, id, files, uploadKey),
  ).toBe(retryId);
  expect(current()).toHaveLength(initial + 1);
  for (let count = initial + 1; count < 10; count++)
    saveMockListPhoto(store, projectId, listId, id, files);
  expect(() => saveMockListPhoto(store, projectId, listId, id, files)).toThrow(
    "10장",
  );

  const photoIds = current()
    .map(({ id }) => id)
    .reverse();
  const reorder = {
    action: "reorder_list_photos",
    projectId,
    listId,
    id,
  } as const;
  const otherPhoto = saveMockListPhoto(
    store,
    projectId,
    listId,
    otherId,
    files,
    uploadKey,
  );
  expect(otherPhoto).not.toBe(retryId);
  expect(() =>
    writeMockList(
      store,
      { ...reorder, photoIds: [otherPhoto, ...photoIds.slice(1)] },
      owner,
    ),
  ).toThrow();
  writeMockList(store, { ...reorder, photoIds: photoIds.slice(1) }, owner);
  expect(current().map(({ id }) => id)).toEqual([
    ...photoIds.slice(1),
    photoIds[0],
  ]);
  writeMockList(store, { ...reorder, photoIds }, owner);
  expect(current().map(({ id }) => id)).toEqual(photoIds);
  writeMockList(
    store,
    {
      action: "delete_list_photo",
      projectId,
      listId,
      id,
      photoId: photoIds[0],
    },
    owner,
  );
  expect(current().map(({ id }) => id)).toEqual(photoIds.slice(1));

  const decision = store.decisions.find(
    (row) => row.candidate_list_id === listId,
  )!;
  decision.status = "decided";
  expect(() =>
    saveMockListPhoto(store, projectId, listId, otherId, files),
  ).toThrow();
  expect(() =>
    writeMockList(store, { ...reorder, photoIds: photoIds.slice(1) }, owner),
  ).toThrow();
  expect(() =>
    writeMockList(
      store,
      {
        action: "delete_list_photo",
        projectId,
        listId,
        id,
        photoId: photoIds[1],
      },
      owner,
    ),
  ).toThrow();
  store.projects[0].modules = ["lists"];
  expect(() =>
    saveMockListPhoto(store, projectId, listId, otherId, files),
  ).toThrow();
  expect(() =>
    writeMockList(store, { ...reorder, photoIds: photoIds.slice(1) }, owner),
  ).toThrow();
});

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

it("독립 후보 목록은 lists 권한으로 생성·사진·투표·선택하고 다시 읽어도 고르기가 되지 않는다", () => {
  const values = new Map<string, unknown>();
  const store = projectMock(values, members);
  const project = store.projects[0];
  const actor = members[0].user_id;
  project.modules = ["lists"];
  const count = store.decisions.length;
  const listId = writeMockList(
    store,
    {
      action: "save_list",
      projectId: project.id,
      item: {
        kind: "candidates",
        name: "자료",
        columns: [],
        tags: [],
        quantity_list_id: null,
        quantity_tag_key: null,
      },
    },
    actor,
  );
  const id = writeMockList(
    store,
    {
      action: "save_list_item",
      projectId: project.id,
      listId,
      item: projectListItemInput.parse({
        title: "자료 하나",
        status: "selected",
        price: null,
        links: [],
        values: {},
        tags: [],
        done_tags: [],
        memo: "",
      }),
    },
    actor,
  );
  writeMockList(
    store,
    {
      action: "set_candidate_vote",
      projectId: project.id,
      listId,
      id,
      vote: "up",
    },
    actor,
  );
  const bytes = new Blob(["photo"], { type: "image/jpeg" });
  saveMockListPhoto(store, project.id, listId, id, [bytes, bytes]);
  expect(store.decisions).toHaveLength(count);
  expect(projectMock(values, members).decisions).toHaveLength(count);
  const read = readMockLists(store, project.id);
  expect(read.lists.find((row) => row.id === listId)?.choice_id).toBeNull();
  expect(read.photos.some((photo) => photo.item_id === id)).toBe(true);
  expect(read.candidateVotes).toContainEqual({
    candidate_id: id,
    user_id: actor,
    vote: "up",
  });
  expect(read.lists.every((row) => !row.choice_id)).toBe(true);
  project.modules = ["decisions"];
  expect(
    readMockLists(store, project.id).lists.some((row) => row.id === listId),
  ).toBe(false);
  expect(() =>
    writeMockList(
      store,
      { action: "delete_list", projectId: project.id, id: listId },
      actor,
    ),
  ).toThrow();
  project.modules = ["lists"];
  writeMockList(
    store,
    { action: "delete_list", projectId: project.id, id: listId },
    actor,
  );
  expect(store.listItems.some((row) => row.id === id)).toBe(false);
  expect(store.photos.some((photo) => photo.item_id === id)).toBe(false);
});

it("연결 목록은 목록 삭제로 우회할 수 없고 고르기 삭제는 그 목록만 지운다", () => {
  const { store, projectId, owner, choice, write } = setup();
  const row = choice("답례품 후보");
  const linked = store.lists.find((list) => list.id === row.candidate_list_id);
  const independent = store.lists.find((list) => list.name === "여행 희망지");
  if (!linked || !independent) throw new Error("fixture missing");
  const rosterId = linked.quantity_list_id;
  expect(() =>
    writeMockList(
      store,
      { action: "delete_list", projectId, id: linked.id },
      owner,
    ),
  ).toThrow();
  store.projects[0].modules = ["lists"];
  expect(
    readMockLists(store, projectId).lists.some((list) => list.id === linked.id),
  ).toBe(false);
  expect(() =>
    writeMockList(
      store,
      { action: "save_list", projectId, id: linked.id, item: linked },
      owner,
    ),
  ).toThrow();
  store.projects[0].modules = ["decisions", "lists"];
  write({ action: "delete_choice", projectId, id: row.id });
  expect(store.lists.some((list) => list.id === linked.id)).toBe(false);
  expect(store.lists.some((list) => list.id === independent.id)).toBe(true);
  expect(store.lists.some((list) => list.id === rosterId)).toBe(true);
});

it("decisions만 켜도 새 고르기는 전용 목록과 함께 생성된다", () => {
  const { store, projectId, write } = setup();
  store.projects[0].modules = ["decisions"];
  const id = write({
    action: "save_choice",
    projectId,
    item: {
      question: "새 고르기",
      due_on: null,
      area_id: null,
      task_id: null,
    },
  });
  expect(
    readMockLists(store, projectId).lists.find((list) => list.choice_id === id)
      ?.name,
  ).toBe("새 고르기");
});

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
  expect(
    projectChoiceResult(choice("답례품 후보"), store.listItems, store.lists),
  ).toEqual({
    kind: "quantity",
  });
  store.projects[0].modules = ["decisions"];
  expect(readMockLists(store, projectId).photos.length).toBeGreaterThan(0);
  store.projects[0].modules = ["lists"];
  expect(readMockLists(store, projectId).lists.map(({ kind }) => kind)).toEqual(
    ["people", "candidates"],
  );
  expect(readMockLists(store, projectId).photos).toEqual([]);
});

it("답례품 배정은 한 사람을 한 후보에만 두고 확정 뒤에도 현재 명단을 따른다", () => {
  const { store, projectId, owner, partner, choice, write } = setup();
  const gift = choice("답례품 후보");
  const list = store.lists.find(({ id }) => id === gift.candidate_list_id)!;
  const roster = store.lists.find(({ id }) => id === list.quantity_list_id)!;
  const read = () => projectCandidates(list, { ...store, members });
  const [first, second] = read().candidates.filter(
    ({ status }) => status === "selected",
  );
  const person = first.people[0];
  const recipients = {
    action: "set_choice_recipients",
    projectId,
    id: gift.id,
    candidateId: second.item.id,
  } as const;
  expect(() =>
    write({ ...recipients, personIds: [person.id, person.id] }),
  ).toThrow();
  write({ ...recipients, personIds: [person.id] });
  expect(read().assignedTo.get(person.id)?.id).toBe(second.item.id);
  expect(
    read().candidates.find(({ item }) => item.id === first.item.id)?.people,
  ).not.toContainEqual(person);
  writeMockList(
    store,
    {
      action: "set_candidate_vote",
      projectId,
      listId: list.id,
      id: second.item.id,
      vote: "down",
    },
    partner,
  );
  expect(read().assignedTo.get(person.id)?.id).toBe(second.item.id);
  expect(second.item.status).toBe("selected");
  write({ action: "finish_choice", projectId, id: gift.id, candidateId: null });
  expect(() => write({ ...recipients, personIds: [] })).toThrow();
  const candidateInput = { projectId, listId: list.id, id: second.item.id };
  expect(() =>
    writeMockList(
      store,
      {
        ...candidateInput,
        action: "set_candidate_status",
        status: "candidate",
      },
      owner,
    ),
  ).toThrow();
  expect(() =>
    writeMockList(
      store,
      {
        ...candidateInput,
        action: "set_candidate_recipient",
        personId: person.id,
        assigned: false,
      },
      owner,
    ),
  ).toThrow();
  expect(second.item.status).toBe("selected");
  expect(read().assignedTo.get(person.id)?.id).toBe(second.item.id);
  writeMockList(
    store,
    {
      action: "save_list_item",
      projectId,
      listId: roster.id,
      id: person.id,
      item: { ...person, tags: [], done_tags: [] },
    },
    owner,
  );
  expect(read().people).not.toContainEqual(person);
  expect(read().assignedTo.has(person.id)).toBe(false);
  expect(choice("답례품 후보").status).toBe("decided");
  write({
    action: "reopen_choice",
    projectId,
    id: gift.id,
    expectedDecisionAt: choice("답례품 후보").decided_at,
  });
  writeMockList(
    store,
    {
      action: "set_candidate_status",
      projectId,
      listId: list.id,
      id: first.item.id,
      status: "candidate",
    },
    owner,
  );
  expect(
    read().candidates.find(({ item }) => item.id === first.item.id)?.people,
  ).toEqual([]);
});

it("수량 기준을 끄면 선택과 배정이 풀리고 이름을 바꾼 배송비 칸은 중복되지 않는다", () => {
  const { store, projectId, choice, write } = setup();
  const gift = choice("답례품 후보");
  const list = store.lists.find(({ id }) => id === gift.candidate_list_id)!;
  const roster = store.lists.find(({ id }) => id === list.quantity_list_id)!;
  const tag = roster.tags.find(({ key }) => key === list.quantity_tag_key)!;
  const saveChoice = {
    action: "save_choice",
    projectId,
    id: gift.id,
    item: {
      question: gift.question,
      due_on: null,
      area_id: null,
      task_id: null,
    },
  } as const;
  const selected = store.listItems.filter(
    (item) => item.list_id === list.id && item.status === "selected",
  );
  expect(selected).toHaveLength(2);
  const fee = list.columns.find(
    ({ key }) => key === mockDeliveryFeeColumn.key,
  )!;
  list.columns = list.columns.map((column) =>
    column === fee ? { ...column, label: "택배비" } : column,
  );

  write({ ...saveChoice, quantity: null });
  expect(selected.map(({ status }) => status)).toEqual([
    "candidate",
    "candidate",
  ]);
  expect(
    store.candidateRecipients.some(({ list_id }) => list_id === list.id),
  ).toBe(false);
  const quantity = { listId: roster.id, tagKey: tag.key };
  write({ ...saveChoice, quantity });
  expect(list.columns.filter(({ key }) => key === fee.key)).toEqual([
    { ...fee, label: "택배비" },
  ]);
  expect(
    projectCandidates(list, { ...store, members }).candidates.filter(
      ({ status }) => status === "selected",
    ),
  ).toEqual([]);
});

it("할 일 연결은 한 고르기에만 저장하고 완료 후 다시 골라도 할 일은 유지한다", () => {
  const { store, projectId, owner, choice, write } = setup();
  const task = store.tasks.find(
    (row) => row.project_id === projectId && row.status !== "done",
  )!;
  const normal = choice("예식 시간대는?");
  const gift = choice("답례품 후보");
  const taskWrite = (command: Parameters<typeof writeProjectMock>[1]) =>
    writeProjectMock(
      store,
      command,
      owner,
      members.map(({ user_id }) => user_id),
    );
  taskWrite({
    action: "save_task",
    projectId,
    id: task.id,
    item: task,
    choiceId: normal.id,
  });
  expect(choice("예식 시간대는?").task_id).toBe(task.id);
  expect(() =>
    write({
      action: "save_choice",
      projectId,
      id: gift.id,
      item: {
        question: gift.question,
        due_on: null,
        area_id: null,
        task_id: task.id,
      },
    }),
  ).toThrow();
  const candidate = store.listItems.find(
    ({ list_id }) => list_id === normal.candidate_list_id,
  )!;
  write({
    action: "finish_choice",
    projectId,
    id: normal.id,
    candidateId: candidate.id,
  });
  taskWrite({ action: "set_task_done", projectId, id: task.id, done: true });
  write({
    action: "reopen_choice",
    projectId,
    id: normal.id,
    expectedDecisionAt: choice("예식 시간대는?").decided_at,
  });
  expect(store.tasks.find(({ id }) => id === task.id)?.status).toBe("done");
  taskWrite({ action: "delete_task", projectId, id: task.id });
  expect(choice("예식 시간대는?").task_id).toBeNull();
});

it("정한 후보가 사라진 일반 고르기를 답례품으로 표시하지 않는다", () => {
  const { store, choice } = setup();
  const row = choice("상견례 장소");
  const items = store.listItems.filter(
    (item) => item.id !== row.selected_candidate_id,
  );
  expect(projectChoiceResult(row, items, store.lists)).toEqual({
    kind: "missing",
  });
});

it("진행 중 고르기를 삭제하면 연결 후보 목록도 함께 삭제한다", () => {
  const { store, projectId, choice, write } = setup();
  const row = choice("답례품 후보");
  write({ action: "delete_choice", projectId, id: row.id });
  expect(store.decisions.some(({ id }) => id === row.id)).toBe(false);
  expect(store.lists.some(({ id }) => id === row.candidate_list_id)).toBe(
    false,
  );
  expect(
    store.listItems.some(({ list_id }) => list_id === row.candidate_list_id),
  ).toBe(false);
});

it("옛 결과 글은 재개해도 저장하고 진행 중에는 결과 카드에 표시하지 않는다", () => {
  const { store, choice, write, projectId } = setup();
  const row = choice("신혼여행지");
  write({
    action: "reopen_choice",
    projectId,
    id: row.id,
    expectedDecisionAt: row.decided_at,
  });
  const reopened = choice("신혼여행지");
  expect(reopened.final_choice).toBe(row.final_choice);
  expect(
    projectChoiceResult(reopened, store.listItems, store.lists),
  ).toBeNull();
});

it("확정 뒤 명단 태그가 삭제돼도 후보 선택은 유지하고 배정만 정리한다", () => {
  const { store, choice, write, projectId, owner } = setup();
  const gift = choice("답례품 후보");
  const list = store.lists.find(({ id }) => id === gift.candidate_list_id)!;
  const roster = store.lists.find(({ id }) => id === list.quantity_list_id)!;
  const selected = store.listItems
    .filter((item) => item.list_id === list.id && item.status === "selected")
    .map(({ id }) => id);
  write({ action: "finish_choice", projectId, id: gift.id, candidateId: null });
  writeMockList(
    store,
    {
      action: "save_list",
      projectId,
      id: roster.id,
      item: { ...roster, tags: [] },
    },
    owner,
  );
  expect(
    store.listItems
      .filter((item) => selected.includes(item.id))
      .every(({ status }) => status === "selected"),
  ).toBe(true);
  expect(
    store.candidateRecipients.filter(({ list_id }) => list_id === list.id),
  ).toEqual([]);
});

it("확정된 답례품의 명단을 삭제해도 선택된 후보로 수량 결과를 표시한다", () => {
  const { store, choice, write, projectId, owner } = setup();
  const gift = choice("답례품 후보");
  const list = store.lists.find(({ id }) => id === gift.candidate_list_id)!;
  const rosterId = list.quantity_list_id;
  if (!rosterId) throw new Error("답례품 명단이 필요해요.");
  write({ action: "finish_choice", projectId, id: gift.id, candidateId: null });
  writeMockList(
    store,
    { action: "delete_list", projectId, id: rosterId },
    owner,
  );
  expect(list.quantity_list_id).toBeNull();
  expect(
    projectChoiceResult(choice("답례품 후보"), store.listItems, store.lists),
  ).toEqual({ kind: "quantity" });
});

it("조회는 옛 제목을 입력용 trim·최소·최대 길이로 거절하지 않는다", () => {
  const { store } = setup();
  for (const title of [
    "",
    "\t\u00a0\u3000\ufeff",
    "😀".repeat(100),
    "가".repeat(101),
  ]) {
    const item = { ...store.listItems[0], title };
    expect(projectListItemRow.parse(item).title).toBe(title);
    if (!title.includes("😀"))
      expect(projectListItemInput.safeParse(item).success).toBe(false);
  }
});

it("공백 줄·이모지 후보 이전은 원문을 보존하고 UTF-16 제목과 확정 ID를 연결한다", () => {
  const { store, projectId } = setup();
  const original = "😀".repeat(51);
  const options = `\t\u00a0\u3000\ufeff\n\ufeff${original}\u3000\n${"가".repeat(101)}`;
  store.decisions = [
    {
      id: projectId,
      project_id: projectId,
      question: "기존 후보",
      status: "decided",
      due_on: null,
      options,
      final_choice: original,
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
    "😀".repeat(50),
    "가".repeat(100),
  ]);
  expect(choice.selected_candidate_id).toBe(store.listItems[0].id);
});
