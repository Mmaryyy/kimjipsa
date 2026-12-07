import type * as ProjectEntity from "@/entities/project";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ProjectDetail } from "@/entities/project";
import ProjectChoiceDetail from "./index";

const { useProject, mutate, mutateAsync } = vi.hoisted(() => ({
  useProject: vi.fn(),
  mutate: vi.fn(),
  mutateAsync: vi.fn(),
}));
vi.mock("@/entities/project", async (importOriginal) => ({
  ...(await importOriginal<typeof ProjectEntity>()),
  useProject,
  useProjectWrite: () => ({ mutate, mutateAsync }),
}));
vi.mock("@/features/account", () => ({
  useAccount: () => ({ data: { userId: "owner" } }),
}));
vi.mock("@/features/project-edit", () => ({
  ChoiceEditor: () => null,
  ChoiceOpinionEditor: () => null,
  ListItemEditor: () => null,
}));

const id = "db9b8d82-0384-4f9a-9c1e-756173fbf8d7";
const choiceId = "db9b8d82-0384-4f9a-9c1e-756173fbf8d8";
const listId = "db9b8d82-0384-4f9a-9c1e-756173fbf8d9";
const data: ProjectDetail = {
  familyId: id,
  project: {
    id,
    title: "결혼 준비",
    description: "",
    starts_on: null,
    target_on: null,
    status: "active",
    modules: ["decisions"],
    budget_limit: null,
  },
  decisions: [
    {
      id: choiceId,
      project_id: id,
      candidate_list_id: listId,
      selected_candidate_id: null,
      decided_at: null,
      decided_by: null,
      area_id: null,
      task_id: null,
      question: "예식 시간",
      status: "discussing",
      due_on: null,
      options: "",
      final_choice: "",
      opinions: [],
    },
  ],
  lists: [
    {
      id: listId,
      project_id: id,
      kind: "candidates",
      name: "예식 시간",
      sort_order: 0,
      columns: [],
      tags: [],
      quantity_list_id: null,
      quantity_tag_key: null,
    },
  ],
  listItems: ["11시", "13시", "15시"].map((title, sort_order) => ({
    id: String(sort_order),
    list_id: listId,
    title,
    sort_order,
    status: null,
    price: null,
    links: [],
    values: {},
    tags: [],
    done_tags: [],
    memo: "",
  })),
  members: [{ user_id: "owner", display_name: "지수" }],
  areas: [],
  milestones: [],
  tasks: [],
  reservations: [],
  itinerary: [],
  photos: [],
  candidateRecipients: [],
  candidateVotes: [],
  expenses: [],
};

it("가져온 참고 내용은 현재 후보와 같은 줄을 숨기고 원문을 유지한다", () => {
  const options = " 11시 \r\n13시\n15시\nwedd 참고: 촬영 시간 확인\n";
  const imported: ProjectDetail = {
    ...data,
    decisions: data.decisions.map((row) => ({ ...row, options })),
  };
  useProject.mockReturnValue({ data: imported });
  const client = new QueryClient();
  const app = (
    <QueryClientProvider client={client}>
      <ProjectChoiceDetail id={id} choiceId={choiceId} backHref="/projects" />
    </QueryClientProvider>
  );
  const view = render(app);
  const reference = screen.getByText("wedd 참고: 촬영 시간 확인");
  expect(reference).not.toHaveTextContent("11시");
  expect(reference).not.toHaveTextContent("13시");
  expect(reference).not.toHaveTextContent("15시");
  expect(imported.decisions[0]?.options).toBe(options);
  const candidatesOnly = imported.decisions.map((row) => ({
    ...row,
    options: "11시\r\n 13시 \n15시\n",
  }));
  useProject.mockReturnValue({
    data: { ...imported, decisions: candidatesOnly },
  });
  view.rerender(
    <QueryClientProvider client={client}>
      <ProjectChoiceDetail id={id} choiceId={choiceId} backHref="/projects" />
    </QueryClientProvider>,
  );
  expect(screen.queryByText("가져온 참고 내용")).not.toBeInTheDocument();
  expect(candidatesOnly[0]?.options).toBe("11시\r\n 13시 \n15시\n");
});

it("보고 있던 후보가 삭제되면 카드 위치와 투표·확정 대상이 함께 바뀐다", async () => {
  const offset = vi
    .spyOn(HTMLElement.prototype, "offsetLeft", "get")
    .mockImplementation(function (this: HTMLElement) {
      return Array.from(this.parentElement?.children ?? []).indexOf(this) * 280;
    });
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  useProject.mockReturnValue({ data });
  mutateAsync.mockResolvedValue({ id: choiceId });
  const client = new QueryClient();
  const app = (
    <QueryClientProvider client={client}>
      <ProjectChoiceDetail id={id} choiceId={choiceId} backHref="/projects" />
    </QueryClientProvider>
  );
  const screenView = render(app);
  try {
    fireEvent.click(screen.getByRole("radio", { name: "표" }));
    fireEvent.click(screen.getByRole("button", { name: "13시" }));
    const cards = screen.getByLabelText("후보 카드");
    expect(cards.scrollLeft).toBe(280);
    fireEvent.click(screen.getByRole("button", { name: "다음 후보" }));
    expect(cards.scrollLeft).toBe(560);

    useProject.mockReturnValue({
      data: { ...data, listItems: data.listItems.slice(0, 2) },
    });
    screenView.rerender(
      <QueryClientProvider client={client}>
        <ProjectChoiceDetail id={id} choiceId={choiceId} backHref="/projects" />
      </QueryClientProvider>,
    );
    expect(cards.scrollLeft).toBe(0);
    expect(screen.getByRole("article", { name: "11시" })).not.toHaveAttribute(
      "inert",
    );
    fireEvent.click(screen.getByRole("button", { name: "좋아요" }));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "set_candidate_vote",
        id: "0",
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "이걸로 정하기" }));
    });
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "finish_choice",
        candidateId: "0",
      }),
    );
  } finally {
    offset.mockRestore();
    scrollTo.mockRestore();
  }
});

it("확정 뒤 명단이 없으면 정한 후보 이름과 안내를 보여 주고 0원·0명·중복 이력을 숨긴다", () => {
  const gift: ProjectDetail = {
    ...data,
    decisions: data.decisions.map((row) => ({
      ...row,
      status: "decided",
      selected_candidate_id: null,
      decided_at: "2026-12-03T00:00:00Z",
    })),
    listItems: data.listItems.map((row, index) => ({
      ...row,
      status: index === 0 ? "selected" : "candidate",
      price: 10000,
    })),
  };
  useProject.mockReturnValue({ data: gift });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ProjectChoiceDetail id={id} choiceId={choiceId} backHref="/projects" />
    </QueryClientProvider>,
  );
  const result = screen.getByRole("region", { name: "정한 결과" });
  expect(result).toHaveTextContent("11시");
  expect(result).toHaveTextContent(
    "수량 기준 명단이 없어 배정 인원과 총액을 표시할 수 없어요.",
  );
  expect(result).not.toHaveTextContent("0원");
  expect(result).not.toHaveTextContent("0명");
  expect(screen.queryByText("기존 선택 이력")).not.toBeInTheDocument();
});
