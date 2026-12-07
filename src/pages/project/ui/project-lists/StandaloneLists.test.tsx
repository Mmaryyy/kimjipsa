import type * as ProjectEntity from "@/entities/project";
import type { ProjectDetail } from "@/entities/project";
import { projectModuleLabels } from "@/entities/project";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ProjectLists from "./index";
import OverviewModules from "../project-overview/OverviewModules";

const { useProject } = vi.hoisted(() => ({ useProject: vi.fn() }));
vi.mock("@/entities/project", async (importOriginal) => ({
  ...(await importOriginal<typeof ProjectEntity>()),
  useProject,
  useProjectWrite: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/features/project-edit", () => ({
  ListEditor: ({ kind }: { kind: string }) => <p>새 목록 종류: {kind}</p>,
  ListItemEditor: () => null,
}));
afterEach(cleanup);
const list = {
  project_id: "project",
  kind: "candidates" as const,
  columns: [],
  tags: [],
  quantity_list_id: null,
  quantity_tag_key: null,
  sort_order: 0,
};
const data: ProjectDetail = {
  familyId: "family",
  project: {
    id: "project",
    title: "준비",
    description: "",
    status: "active",
    starts_on: null,
    target_on: null,
    modules: ["lists"],
    budget_limit: null,
  },
  lists: [
    { ...list, id: "independent", name: "여행 희망지", choice_id: null },
    { ...list, id: "linked", name: "답례품", choice_id: "choice" },
  ],
  decisions: [],
  members: [],
  areas: [],
  milestones: [],
  tasks: [],
  reservations: [],
  itinerary: [],
  expenses: [],
  listItems: [],
  photos: [],
  candidateRecipients: [],
  candidateVotes: [],
};
it("보이는 결정 배열이 비어 있어도 연결 목록은 숨기고 새 목록을 만든다", () => {
  useProject.mockReturnValue({ data, isPending: false });
  render(<ProjectLists id="project" />);
  expect(screen.getByRole("heading", { name: "목록" })).toBeInTheDocument();
  expect(projectModuleLabels.lists).toBe("목록");
  expect(screen.getByRole("link", { name: "여행 희망지" })).toHaveAttribute(
    "href",
    "/projects/project/lists/independent",
  );
  expect(
    screen.queryByRole("link", { name: "답례품" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "추가" }));
  expect(screen.getByText("새 목록 종류: candidates")).toBeInTheDocument();
});

it("개요의 목록·명단 이름을 구분하고 구성 항목이 없으면 제목도 숨긴다", () => {
  const view = render(<OverviewModules data={data} amountFormat="won" />);
  expect(
    screen.getByRole("heading", { name: "구성 요소" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "목록 1개" })).toHaveAttribute(
    "href",
    "/projects/project/lists",
  );
  expect(
    screen.getByRole("link", { name: "명단 아직 명단이 없어요" }),
  ).toHaveAttribute("href", "/projects/project/lists?kind=people");
  view.rerender(
    <OverviewModules
      data={{ ...data, project: { ...data.project, modules: ["decisions"] } }}
      amountFormat="won"
    />,
  );
  expect(
    screen.queryByRole("heading", { name: "구성 요소" }),
  ).not.toBeInTheDocument();
  expect(view.container).toBeEmptyDOMElement();
});
it("연결 목록 상세를 독립 목록 편집으로 열지 않는다", () => {
  useProject.mockReturnValue({ data, isPending: false });
  render(<ProjectLists id="project" listId="linked" />);
  expect(screen.getByText("목록을 찾을 수 없어요.")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "추가" }),
  ).not.toBeInTheDocument();
});
