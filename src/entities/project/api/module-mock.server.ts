import "server-only";
import { randomUUID } from "node:crypto";
import { ApiError } from "@/shared/api";
import { mockJson } from "@/shared/server";
import {
  projectCandidateTitle,
  projectQuantitySource,
} from "../model/project-list.utils";
import {
  itineraryRow,
  type ProjectChoice,
  type ProjectDecision,
  type ProjectMember,
} from "./type";
import type {
  ProjectChoiceCommand,
  ProjectModuleCommand,
} from "../model/project.schema";
import type { ProjectStore } from "./mock.server";
import {
  mockDeliveryFeeColumn,
  removeMockListItems,
  removeMockList,
  writeMockList,
} from "./list-mock.server";

export const mockRailReservationId = "66896973-6ded-4f75-b9f3-6e19e3a29a0b";

export function moduleFixtures(
  project_id: string,
  areas: { travel: string; photos: string; meeting: string },
  members: ProjectMember[],
  date: (offset: number) => string,
) {
  const [first, second] = members;
  function opinion(
    member: ProjectMember | undefined,
    text: string,
    reactions: ProjectDecision["opinions"][number]["reactions"] = [],
  ): ProjectDecision["opinions"] {
    return member
      ? [
          {
            id: randomUUID(),
            user_id: member.user_id,
            opinion: text,
            reactions,
          },
        ]
      : [];
  }
  const reservation = {
    project_id,
    area_id: areas.travel,
    kind: "lodging",
    starts_on: null,
    ends_on: null,
    reference_no: "",
    links: [],
    cancel_deadline: null,
    payment_deadline: null,
    total_amount: null,
    paid_amount: null,
    memo: "",
    event_id: null,
  } satisfies Partial<ProjectStore["reservations"][number]>;
  return {
    decisions: [
      {
        id: randomUUID(),
        project_id,
        question: "상견례 날짜를 언제로 할까?",
        status: "discussing",
        due_on: date(-2),
        options: "토요일 점심\n다음 주 토요일 저녁",
        final_choice: "",
        opinions: opinion(first, "첫 토요일이 부모님 일정상 더 편해요."),
      },
      {
        id: randomUUID(),
        project_id,
        question: "예식 시간대는?",
        status: "discussing",
        due_on: date(3),
        options: "11시\n13시 30분",
        final_choice: "",
        opinions: [
          ...opinion(
            first,
            "멀리서 오는 친척을 생각하면 13시 30분.",
            second ? [{ user_id: second.user_id, reaction: "up" }] : [],
          ),
          ...opinion(second, "식대가 싼 11시도 괜찮아."),
        ],
      },
      {
        id: randomUUID(),
        project_id,
        question: "폐백을 할까?",
        status: "on_hold",
        due_on: null,
        options: "한다\n안 한다",
        final_choice: "",
        opinions: [],
      },
      {
        id: randomUUID(),
        project_id,
        question: "신혼여행지",
        status: "decided",
        due_on: null,
        options: "파리 + 로마\n포르투갈 일주",
        final_choice: "파리 4박 + 로마 4박",
        opinions: [
          ...opinion(first, "파리는 꼭 가고 싶어요."),
          ...opinion(second, "로마도 넣자."),
        ],
      },
      {
        id: randomUUID(),
        project_id,
        question: "상견례 장소",
        status: "decided",
        due_on: null,
        options: "한정식집\n호텔 식당",
        final_choice: "한정식집",
        opinions: [],
      },
    ],
    reservations: [
      {
        ...reservation,
        id: randomUUID(),
        status: "booked",
        title: "파리 강변 숙소",
        starts_on: date(153),
        ends_on: date(157),
        reference_no: "HX-29481",
        links: ["https://example.com/reservation"],
        cancel_deadline: date(-2),
        payment_deadline: date(145),
        total_amount: 1840000,
        paid_amount: 600000,
        memo: "도착 시간 확인하기",
      },
      {
        ...reservation,
        id: randomUUID(),
        status: "reviewing",
        title: "파리 작은 호텔",
        starts_on: date(155),
        ends_on: date(157),
        total_amount: 980000,
        memo: "강변 숙소 대신 후보",
      },
      {
        ...reservation,
        id: mockRailReservationId,
        kind: "transport",
        status: "planned",
        title: "파리 → 로마 기차",
        starts_on: date(157),
        payment_deadline: date(14),
        total_amount: 312000,
        paid_amount: 100000,
      },
      {
        ...reservation,
        id: randomUUID(),
        status: "planned",
        title: "로마 숙소",
        starts_on: date(157),
        ends_on: date(161),
        cancel_deadline: date(5),
        payment_deadline: date(126),
        total_amount: 1260000,
        paid_amount: 260000,
      },
      {
        ...reservation,
        id: randomUUID(),
        area_id: areas.photos,
        kind: "activity",
        status: "booked",
        title: "웨딩스냅 스튜디오",
        starts_on: date(93),
        reference_no: "SN-0227",
        payment_deadline: date(86),
        total_amount: 1500000,
        paid_amount: 300000,
      },
      {
        ...reservation,
        id: randomUUID(),
        area_id: areas.meeting,
        kind: "restaurant",
        status: "reviewing",
        title: "상견례 한정식집",
        memo: "날짜 정해지면 예약",
      },
      {
        ...reservation,
        id: randomUUID(),
        status: "cancelled",
        title: "이전 숙소",
        starts_on: date(153),
        ends_on: date(156),
        total_amount: 1520000,
        paid_amount: 0,
      },
    ],
    itinerary: [
      { title: "파리 도착", starts_on: date(153), place: "샤를 드골 공항" },
      {
        title: "체크인 후 센강 산책",
        starts_on: date(153),
        place: "파리 강변 숙소",
      },
      {
        title: "오르세미술관",
        starts_on: date(154),
        place: "오르세미술관",
        memo: "온라인 예매",
      },
      { title: "몽마르트르 언덕", starts_on: date(155), place: "몽마르트르" },
      { title: "로마로 이동", starts_on: date(157), place: "파리 리옹역" },
      {
        title: "바티칸 투어",
        starts_on: date(158),
        ends_on: date(159),
        place: "바티칸",
      },
    ].map((row) => ({
      id: randomUUID(),
      project_id,
      ends_on: null,
      memo: "",
      links: [],
      event_id: null,
      ...row,
    })),
  } satisfies Pick<ProjectStore, "decisions" | "reservations" | "itinerary">;
}

const emptyChoiceResult = {
  selected_candidate_id: null,
  decided_at: null,
  decided_by: null,
};

function saveOpinion(
  opinions: ProjectDecision["opinions"],
  actor: string,
  opinion: string,
) {
  const prior = opinions.findIndex((entry) => entry.user_id === actor);
  if (opinion) {
    if (prior < 0)
      opinions.push({
        id: randomUUID(),
        user_id: actor,
        opinion,
        reactions: [],
      });
    else opinions[prior].opinion = opinion;
  } else if (prior >= 0) {
    opinions.splice(prior, 1);
  }
}

function createCandidateList(
  store: ProjectStore,
  decision: Pick<ProjectDecision, "project_id" | "question">,
  actor: string,
  quantity?: { listId: string; tagKey: string } | null,
) {
  return writeMockList(
    store,
    {
      action: "save_list",
      projectId: decision.project_id,
      item: {
        kind: "candidates",
        name: decision.question,
        columns: quantity ? [mockDeliveryFeeColumn] : [],
        tags: [],
        quantity_list_id: quantity?.listId ?? null,
        quantity_tag_key: quantity?.tagKey ?? null,
      },
    },
    actor,
    true,
  );
}

export function seedProjectChoices(
  store: ProjectStore,
  members: ProjectMember[],
) {
  for (const list of store.lists.filter(
    ({ kind, name }) => kind === "candidates" && name !== "여행 일정 후보",
  )) {
    store.decisions.push({
      ...emptyChoiceResult,
      id: randomUUID(),
      project_id: list.project_id,
      candidate_list_id: list.id,
      question: list.name,
      due_on: null,
      status: "discussing",
      area_id: null,
      task_id: null,
      options: "",
      final_choice: "",
      opinions: [],
    });
  }
  for (const decision of store.decisions) {
    if (decision.candidate_list_id) continue;
    const listId = createCandidateList(
      store,
      decision,
      members[0]?.user_id ?? "",
    );
    const options = decision.options
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const matches: string[] = [];
    for (const [sort_order, option] of options.entries()) {
      const id = randomUUID();
      if (option === decision.final_choice) matches.push(id);
      store.listItems.push({
        id,
        list_id: listId,
        title: projectCandidateTitle(option),
        sort_order,
        status: "candidate",
        price: null,
        links: [],
        values: {},
        tags: [],
        done_tags: [],
        memo: "",
      });
    }
    Object.assign(decision, emptyChoiceResult, {
      candidate_list_id: listId,
      selected_candidate_id:
        decision.status === "decided" && matches.length === 1
          ? matches[0]
          : null,
      area_id: null,
      task_id: null,
    });
  }
  for (const choice of store.decisions) {
    const completedAt =
      choice.status === "decided" ? (choice.decided_at ?? null) : null;
    const id = randomUUID();
    store.tasks.push({
      id,
      project_id: choice.project_id,
      title: choice.question,
      area_id: choice.area_id ?? null,
      assignee_kind: "unassigned",
      assignee_id: null,
      starts_on: null,
      due_on:
        choice.status === "decided" && !completedAt ? null : choice.due_on,
      status: completedAt
        ? "done"
        : choice.status === "discussing"
          ? "todo"
          : "on_hold",
      depends_note: "",
      memo: "",
      completed_at: completedAt,
      completed_by: choice.decided_by ?? null,
    });
    choice.task_id = id;
  }
  if (members.length === 0) return;
  const upVotes = Map.groupBy(
    store.candidateVotes.filter(({ vote }) => vote === "up"),
    ({ candidate_id }) => candidate_id,
  );
  for (const candidate of store.listItems) {
    const votes = upVotes.get(candidate.id);
    if (
      candidate.status === null &&
      votes &&
      members.every(({ user_id }) =>
        votes.some((vote) => vote.user_id === user_id),
      )
    ) {
      candidate.status = "selected";
    }
  }
}

export function writeProjectChoiceMock(
  store: ProjectStore,
  command: ProjectChoiceCommand,
  members: ProjectMember[],
  actor: string,
) {
  const project_id = command.projectId;
  if (!members.some(({ user_id }) => user_id === actor))
    throw new ApiError("family_required", "가정에 먼저 참여해 주세요.", 403);
  const missing = () =>
    new ApiError("project_not_found", "고르기를 찾을 수 없어요.", 404);
  const invalid = () =>
    new ApiError("invalid_project", "고르기의 현재 상태를 확인해 주세요.", 400);
  const project = store.projects.find(
    (row) => row.id === project_id && row.modules.includes("decisions"),
  );
  if (!project) throw missing();
  if (command.action === "save_choice") {
    const previous = store.decisions.find(({ id }) => id === command.id);
    const taskId = previous?.task_id ?? command.item.task_id;
    const task = store.tasks.find(
      ({ id, project_id: parent }) => id === taskId && parent === project_id,
    );
    if (!task) throw invalid();
    command = {
      ...command,
      item: {
        task_id: task.id,
        question: task.title,
        area_id: task.area_id,
        due_on: task.due_on,
      },
    };
    validateChoiceLinks(store, project_id, command.id, command.item, invalid);
  }
  if (command.action === "save_choice" && !command.id) {
    const decision: ProjectChoice = {
      ...emptyChoiceResult,
      ...command.item,
      id: randomUUID(),
      project_id,
      candidate_list_id: createCandidateList(
        store,
        { project_id, question: command.item.question },
        actor,
        command.quantity,
      ),
      status: "discussing",
      options: "",
      final_choice: "",
      opinions: [],
    };
    store.decisions.push(decision);
    return decision.id;
  }
  const choice = store.decisions.find(
    (row) => row.id === command.id && row.project_id === project_id,
  );
  const list = store.lists.find(
    (row) =>
      row.id === choice?.candidate_list_id &&
      row.project_id === project_id &&
      row.kind === "candidates",
  );
  if (!choice || !list) throw missing();

  switch (command.action) {
    case "delete_choice":
      if (choice.status === "decided") throw invalid();
      removeMockList(store, list.id);
      store.decisions = store.decisions.filter((row) => row.id !== choice.id);
      break;
    case "save_choice": {
      const quantity = command.quantity;
      if (
        quantity !== undefined &&
        (list.quantity_list_id !== (quantity?.listId ?? null) ||
          list.quantity_tag_key !== (quantity?.tagKey ?? null))
      ) {
        const columns =
          quantity &&
          !list.columns.some(({ key }) => key === mockDeliveryFeeColumn.key)
            ? [...list.columns, mockDeliveryFeeColumn]
            : list.columns;
        writeMockList(
          store,
          {
            action: "save_list",
            projectId: project_id,
            id: list.id,
            item: {
              ...list,
              name: command.item.question,
              columns,
              quantity_list_id: quantity?.listId ?? null,
              quantity_tag_key: quantity?.tagKey ?? null,
            },
          },
          actor,
        );
      }
      Object.assign(choice, command.item);
      list.name = choice.question;
      break;
    }
    case "finish_choice":
      if (choice.status !== "discussing") throw invalid();
      if (list.quantity_list_id) {
        if (
          command.candidateId !== null ||
          !store.listItems.some(
            (row) => row.list_id === list.id && row.status === "selected",
          )
        )
          throw invalid();
      } else if (
        !store.listItems.some(
          (row) => row.list_id === list.id && row.id === command.candidateId,
        )
      ) {
        throw invalid();
      }
      store.lastChoiceDecisionTime = Math.max(
        Date.now(),
        store.lastChoiceDecisionTime + 1,
      );
      Object.assign(choice, {
        status: "decided",
        selected_candidate_id: command.candidateId,
        decided_at: new Date(store.lastChoiceDecisionTime).toISOString(),
        decided_by: actor,
      });
      break;
    case "set_choice_on_hold":
      if (choice.status === "decided") throw invalid();
      choice.status = command.onHold ? "on_hold" : "discussing";
      break;
    case "save_choice_opinion":
      saveOpinion(choice.opinions, actor, command.item.opinion);
      break;
    case "set_choice_recipients": {
      const source = projectQuantitySource(list, store.lists, store.listItems);
      const candidate = store.listItems.find(
        (row) => row.id === command.candidateId && row.list_id === list.id,
      );
      const people = new Set(command.personIds);
      if (
        choice.status === "decided" ||
        candidate?.status !== "selected" ||
        !source ||
        people.size !== command.personIds.length ||
        !command.personIds.every((personId) =>
          source.people.some(({ id }) => id === personId),
        )
      )
        throw invalid();
      store.candidateRecipients = store.candidateRecipients.filter(
        (row) =>
          row.list_id !== list.id ||
          (row.candidate_id !== candidate.id && !people.has(row.person_id)),
      );
      for (const person_id of people)
        store.candidateRecipients.push({
          list_id: list.id,
          candidate_id: candidate.id,
          person_id,
        });
      break;
    }
    case "reopen_choice":
      if (
        choice.status !== "decided" ||
        choice.decided_at !== command.expectedDecisionAt
      )
        throw invalid();
      Object.assign(choice, emptyChoiceResult, { status: "discussing" });
      break;
  }
  return choice.id;
}

function validateChoiceLinks(
  store: ProjectStore,
  projectId: string,
  choiceId: string | undefined,
  { area_id, task_id }: Pick<ProjectChoice, "area_id" | "task_id">,
  invalid: () => ApiError,
) {
  if (
    (area_id &&
      !store.areas.some(
        (row) => row.id === area_id && row.project_id === projectId,
      )) ||
    (task_id &&
      (!store.tasks.some(
        (row) => row.id === task_id && row.project_id === projectId,
      ) ||
        store.decisions.some(
          (row) =>
            row.project_id === projectId &&
            row.id !== choiceId &&
            row.task_id === task_id,
        )))
  )
    throw invalid();
}

export type CreateProjectMockEvent = (item: {
  title: string;
  place: string;
  memo: string;
  startDate: string;
  endDate: string;
}) => Promise<string>;

const pendingEvents = new WeakMap<object, Promise<string>>();

export async function clearMockProjectLinks(store: ProjectStore) {
  const sharedIds = new Set(
    (await mockJson("events"))
      .filter((event) => event.visibility === "shared")
      .map((event) => event.id),
  );
  for (const row of [
    ...store.milestones,
    ...store.reservations,
    ...store.itinerary,
  ]) {
    if (row.event_id && !sharedIds.has(row.event_id)) row.event_id = null;
  }
}

export async function writeProjectModuleMock(
  store: ProjectStore,
  command: ProjectModuleCommand,
  members: ProjectMember[],
  actor: string,
  createEvent: CreateProjectMockEvent,
) {
  const project_id = command.projectId;
  const project = store.projects.find((row) => row.id === project_id);
  const section =
    command.action === "add_project_event"
      ? command.source
      : command.action.endsWith("_decision") ||
          command.action === "save_decision_opinion" ||
          command.action === "set_decision_opinion_reaction"
        ? "decisions"
        : command.action.endsWith("_reservation")
          ? "reservations"
          : "itinerary";
  const missing = () =>
    new ApiError("project_not_found", "프로젝트 항목을 찾을 수 없어요.", 404);
  const invalid = () =>
    new ApiError(
      "invalid_project",
      "프로젝트 항목의 입력을 확인해 주세요.",
      400,
    );
  if (
    !project ||
    (section !== "milestones" && !project.modules.includes(section))
  )
    throw missing();
  const id = command.id ?? randomUUID();
  const matches = (row: { id: string; project_id: string }) =>
    row.id === id && row.project_id === project_id;
  const index = store[section].findIndex(matches);
  if (command.id && index < 0) throw missing();
  if (command.action === "add_project_event") {
    const row = store[command.source][index];
    await clearMockProjectLinks(store);
    if (!row.starts_on) throw invalid();
    if (!row.event_id) {
      const pending =
        pendingEvents.get(row) ??
        createEvent({
          title: row.title,
          place: "place" in row ? row.place : "",
          memo: row.memo,
          startDate: row.starts_on,
          endDate: row.ends_on ?? row.starts_on,
        });
      pendingEvents.set(row, pending);
      try {
        row.event_id = await pending;
      } finally {
        pendingEvents.delete(row);
      }
    }
    return id;
  }
  switch (command.action) {
    case "save_decision_opinion":
    case "set_decision_opinion_reaction": {
      if (!members.some(({ user_id }) => user_id === actor))
        throw new ApiError(
          "family_required",
          "가정에 먼저 참여해 주세요.",
          403,
        );
      const { opinions } = store.decisions[index];
      if (command.action === "save_decision_opinion") {
        saveOpinion(opinions, actor, command.item.opinion);
      } else {
        const target = opinions.find((entry) => entry.id === command.opinionId);
        if (!target?.user_id || target.user_id === actor) throw invalid();
        target.reactions = target.reactions.filter(
          ({ user_id }) => user_id !== actor,
        );
        if (command.reaction)
          target.reactions.push({ user_id: actor, reaction: command.reaction });
      }
      break;
    }
    case "save_decision": {
      const opinions = [...(store.decisions[index]?.opinions ?? [])];
      for (const { user_id, opinion } of command.item.opinions) {
        if (!members.some((member) => member.user_id === user_id))
          throw invalid();
        const prior = opinions.findIndex((entry) => entry.user_id === user_id);
        if (prior >= 0) {
          if (opinion) opinions[prior] = { ...opinions[prior], opinion };
          else opinions.splice(prior, 1);
        } else if (opinion) {
          opinions.push({ id: randomUUID(), user_id, opinion, reactions: [] });
        }
      }
      store.decisions.splice(
        index < 0 ? store.decisions.length : index,
        index < 0 ? 0 : 1,
        {
          ...store.decisions[index],
          ...command.item,
          id,
          project_id,
          opinions,
        },
      );
      break;
    }
    case "save_reservation": {
      const { area_id } = command.item;
      if (
        area_id &&
        !store.areas.some(
          (row) => row.id === area_id && row.project_id === project_id,
        )
      )
        throw invalid();
      const row = {
        ...command.item,
        id,
        project_id,
        event_id: store.reservations[index]?.event_id ?? null,
      };
      if (index < 0) store.reservations.push(row);
      else Object.assign(store.reservations[index], row);
      break;
    }
    case "save_itinerary": {
      const row = itineraryRow.parse({
        ...command.item,
        id,
        project_id,
        event_id: store.itinerary[index]?.event_id ?? null,
      });
      if (index < 0) store.itinerary.push(row);
      else Object.assign(store.itinerary[index], row);
      break;
    }
    case "delete_decision": {
      const { candidate_list_id } = store.decisions[index];
      if (candidate_list_id) {
        store.lists = store.lists.filter(({ id }) => id !== candidate_list_id);
        removeMockListItems(
          store,
          new Set(
            store.listItems
              .filter(({ list_id }) => list_id === candidate_list_id)
              .map(({ id }) => id),
          ),
        );
      }
      store.decisions.splice(index, 1);
      break;
    }
    case "delete_reservation":
      if (
        (store.reservations[index]?.paid_amount ?? 0) > 0 ||
        store.expenses.some(({ reservation_id }) => reservation_id === id)
      )
        throw new ApiError(
          "project_reservation_has_payment",
          "결제 기록이 남아 있는 예약은 삭제할 수 없어요.",
          409,
        );
      store.reservations.splice(index, 1);
      break;
    case "delete_itinerary":
      store[section].splice(index, 1);
      break;
  }
  return id;
}
