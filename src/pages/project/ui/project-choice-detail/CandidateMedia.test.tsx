import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it } from "vitest";
import CandidateMedia from "./CandidateMedia";

it("썸네일은 카드 사진만 바꾸고 전체 화면에서 방향키로 넘긴 뒤 초점을 돌려준다", async () => {
  render(
    <CandidateMedia
      projectId="project"
      title="부케"
      photos={[
        { id: "one", item_id: "item" },
        { id: "two", item_id: "item" },
      ]}
    />,
  );
  const thumbnail = screen.getByRole("button", { name: "사진 2" });
  fireEvent.click(thumbnail);
  expect(thumbnail).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("dialog")).toBeNull();
  const trigger = screen.getByRole("button", {
    name: "부케 사진 전체 화면 보기",
  });
  trigger.focus();
  fireEvent.click(trigger);
  const viewer = screen.getByRole("dialog", { name: "부케" });
  expect(within(viewer).getByText("2/2")).toBeVisible();
  fireEvent.keyDown(viewer, { key: "ArrowLeft" });
  expect(within(viewer).getByText("1/2")).toBeVisible();
  fireEvent.click(
    within(viewer).getByRole("button", { name: "전체 화면 닫기" }),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(thumbnail).toHaveAttribute("aria-pressed", "true");
});
