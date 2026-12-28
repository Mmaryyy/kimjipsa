import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const id = "00000000-0000-4000-8000-000000000001";
  const rpc = vi.fn().mockResolvedValue({ data: id, error: null });
  const membership = {
    maybeSingle: vi
      .fn()
      .mockResolvedValue({ data: { family_id: id }, error: null }),
  };
  const client = {
    auth: {
      getUser: vi
        .fn()
        .mockResolvedValue({ data: { user: { id } }, error: null }),
    },
    from: vi.fn(() => ({ select: () => ({ eq: () => membership }) })),
    rpc,
  };
  return { id, rpc, client };
});
vi.mock("server-only", () => ({}));
vi.mock("@/shared/server", () => ({
  createServerSupabaseClient: async () => mocks.client,
  mockContext: async () => null,
  mockJson: vi.fn(),
  throwDatabaseError: (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
  },
}));
import { writeProject } from "./server";

beforeEach(() => mocks.rpc.mockClear());
it("실서버 고르기와 사진 정렬을 새 RPC로 전달한다", async () => {
  for (const command of [
    {
      action: "finish_choice",
      projectId: mocks.id,
      id: mocks.id,
      candidateId: mocks.id,
    },
    {
      action: "reorder_list_photos",
      projectId: mocks.id,
      listId: mocks.id,
      id: mocks.id,
      photoIds: [mocks.id],
    },
  ]) {
    await expect(
      writeProject(
        { ...command, choicesContract: true, projectUnifyContract: true },
        vi.fn(),
      ),
    ).resolves.toEqual({ id: mocks.id });
    expect(mocks.rpc).toHaveBeenLastCalledWith("write_project_choice", {
      payload: {
        ...command,
        choicesContract: true,
        projectUnifyContract: true,
      },
    });
  }
});
it("PRJ-04 할 일은 기존 RPC로 저장한다", async () => {
  const command = {
    action: "save_task",
    projectId: mocks.id,
    item: {
      title: "할 일",
      area_id: null,
      assignee_kind: "unassigned",
      assignee_id: null,
      status: "todo",
      starts_on: null,
      due_on: null,
      depends_note: "",
      memo: "",
    },
  };
  await writeProject(command, vi.fn());
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("write_project", {
    payload: { ...command, choicesContract: true, projectUnifyContract: true },
  });
});
it("저장 계약 표식이 없는 옛 고르기 쓰기는 새로고침을 요구한다", async () => {
  await expect(
    writeProject(
      {
        action: "finish_choice",
        projectId: mocks.id,
        id: mocks.id,
        candidateId: mocks.id,
      },
      vi.fn(),
    ),
  ).rejects.toMatchObject({ code: "choices_reload_required" });
  expect(mocks.rpc).not.toHaveBeenCalled();
});
