import type * as ProjectEntity from "@/entities/project";
import type { ProjectDetail } from "@/entities/project";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProjectLists from "./index";

const { useProject } = vi.hoisted(() => ({ useProject: vi.fn() }));
vi.mock("@/entities/project", async (importOriginal) => ({
  ...(await importOriginal<typeof ProjectEntity>()),
  useProject,
  useProjectWrite: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/features/project-edit", () => ({
  ListEditor: () => null,
  ListItemEditor: () => null,
}));

const affiliation = "00000000-0000-4000-8000-000000000001";
const relationship = "00000000-0000-4000-8000-000000000002";
const tag = "00000000-0000-4000-8000-000000000003";
const data: ProjectDetail = {
  familyId: "family",
  project: {
    id: "project",
    title: "결혼 준비",
    description: "",
    starts_on: null,
    target_on: null,
    status: "active",
    modules: ["lists"],
    budget_limit: null,
  },
  lists: [
    {
      id: "roster",
      project_id: "project",
      name: "결혼 소식 명단",
      kind: "people",
      columns: [
        {
          key: affiliation,
          label: "소속",
          type: "select",
          options: ["혜림", "태현"],
        },
        { key: relationship, label: "관계", type: "text", options: [] },
      ],
      tags: [{ key: tag, label: "답례품" }],
      quantity_list_id: null,
      quantity_tag_key: null,
      sort_order: 0,
    },
  ],
  listItems: [
    { id: "hong", title: "홍길동", group: "혜림", tagged: true },
    { id: "kim", title: "김다나", group: "태현", tagged: true },
    { id: "kang", title: "강보람", group: "혜림", tagged: false },
    { id: "empty", title: "가미정", group: undefined, tagged: true },
  ].map((person, sort_order) => ({
    id: person.id,
    title: person.title,
    list_id: "roster",
    status: null,
    price: null,
    links: [],
    values: {
      [relationship]: "가족",
      ...(person.group ? { [affiliation]: person.group } : {}),
    },
    tags: person.tagged ? [tag] : [],
    done_tags: [],
    memo: "",
    sort_order,
  })),
  areas: [],
  milestones: [],
  tasks: [],
  decisions: [],
  reservations: [],
  itinerary: [],
  photos: [],
  members: [],
  expenses: [],
  candidateRecipients: [],
  candidateVotes: [],
};
function order() {
  return [
    ...document.querySelectorAll('[data-od-id="prj-people-list"] > li'),
  ].map((row) => row.getAttribute("data-od-id"));
}
function open(value = data) {
  useProject.mockReturnValue({ data: value });
  return render(<ProjectLists id="project" listId="roster" />);
}
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("이름 가나다순으로 표시하고 기존 정렬 저장값을 읽지 않는다", () => {
  localStorage.setItem("project-people-sort", "affiliation");
  open();
  expect(order()).toEqual([
    "prj-person-empty",
    "prj-person-kang",
    "prj-person-kim",
    "prj-person-hong",
  ]);
  expect(
    screen.queryByRole("radiogroup", { name: "명단 정렬" }),
  ).not.toBeInTheDocument();
  expect(data.listItems.map(({ id }) => id)).toEqual([
    "hong",
    "kim",
    "kang",
    "empty",
  ]);
});
it("소속·태그를 AND로 적용하고 요약은 전체 집계를 유지한다", () => {
  open();
  const affiliationChips = within(
    screen.getByRole("group", { name: "소속으로 보기" }),
  );
  const tagChips = within(screen.getByRole("group", { name: "태그로 보기" }));
  fireEvent.click(affiliationChips.getByRole("button", { name: "혜림" }));
  expect(order()).toEqual(["prj-person-kang", "prj-person-hong"]);
  expect(
    affiliationChips.getByRole("button", { name: "혜림" }),
  ).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(tagChips.getByRole("button", { name: "답례품" }));
  expect(order()).toEqual(["prj-person-hong"]);
  expect(screen.getByRole("region", { name: "태그별 진행" })).toHaveTextContent(
    "4명",
  );
  expect(screen.getByRole("region", { name: "태그별 진행" })).toHaveTextContent(
    "0 / 3",
  );
  fireEvent.click(affiliationChips.getByRole("button", { name: "모두" }));
  expect(order()).toEqual([
    "prj-person-empty",
    "prj-person-kim",
    "prj-person-hong",
  ]);
});
it("관계 칸을 대체로 사용하고 필터 선택은 다시 열면 모두로 돌아온다", () => {
  const relationOnly: ProjectDetail = {
    ...data,
    lists: [{ ...data.lists[0], columns: [data.lists[0].columns[1]] }],
  };
  const first = open(relationOnly);
  const chips = within(screen.getByRole("group", { name: "소속으로 보기" }));
  fireEvent.click(chips.getByRole("button", { name: "가족" }));
  expect(order()).toHaveLength(4);
  first.unmount();
  open(relationOnly);
  expect(
    within(screen.getByRole("group", { name: "소속으로 보기" })).getByRole(
      "button",
      { name: "모두" },
    ),
  ).toHaveAttribute("aria-pressed", "true");
});
it("소속·관계 칸이 없으면 소속 필터를 숨긴다", () => {
  open({ ...data, lists: [{ ...data.lists[0], columns: [] }] });
  expect(
    screen.queryByRole("group", { name: "소속으로 보기" }),
  ).not.toBeInTheDocument();
  expect(order()[0]).toBe("prj-person-empty");
});
