import { expect, it, vi } from "vitest";
const readProject = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/entities/project/index.server", () => ({ readProject }));
import { legacyChoicePath } from "./project-list-route";
it("옛 후보 주소는 새 상세로 연결하고 조회 실패·명단은 기존 화면으로 넘긴다", async () => {
  readProject.mockResolvedValueOnce({
    decisions: [{ id: "choice", candidate_list_id: "list" }],
  });
  expect(await legacyChoicePath("project", "list")).toBe(
    "/projects/project/choices/choice",
  );
  readProject.mockResolvedValueOnce({ decisions: [] });
  expect(await legacyChoicePath("project", "people")).toBeNull();
  readProject.mockRejectedValueOnce(new Error("조회 실패"));
  expect(await legacyChoicePath("project", "list")).toBeNull();
});
