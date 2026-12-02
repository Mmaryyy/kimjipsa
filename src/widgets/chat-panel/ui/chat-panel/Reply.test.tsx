import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Chat } from "@/entities/chat-message";
import { useChatReply } from "../../model/use-chat-reply";
import ChatMessages from "./Messages";
import { ChatReplyAnnouncement } from "./Reply";

vi.mock("@/features/account", () => ({
  useBotCharacter: () => ({ avatar: "/images/kimjipsa-avatar.png" }),
}));

const created_at = "2026-11-30T03:00:00Z";
const input: Chat["messages"][number] = {
  id: "input",
  sequence: 1,
  role: "user",
  text: "이번 주 토요일에 뭐 있어?",
  author: "나",
  created_at,
  visibility: "private",
  attachment_ids: [],
  sources: [],
  choices: [],
};
const output: Chat["messages"][number] = {
  ...input,
  id: "output",
  sequence: 2,
  role: "assistant",
  author: "김집사",
  text: "토요일에\n가족 산책이 있어요.",
};
const chat: Chat = {
  familyId: "family",
  name: "집사",
  sessionVersion: 1,
  workerOnline: true,
  nextBefore: null,
  expiresAt: null,
  messages: [input, output],
  runs: [
    {
      id: "run",
      input_message_id: input.id,
      status: "completed",
      created_at,
      progress: "",
      version: 1,
      error_code: null,
    },
  ],
  receipts: [],
  proposals: [],
  attachments: [],
};
function Conversation({
  data,
  runId,
  sendingSince,
  submittedAt,
}: {
  data: Chat;
  runId?: string;
  sendingSince?: number;
  submittedAt?: number;
}) {
  const { response, streaming, visibleText, thinkingSince, onSkipReply } =
    useChatReply(data, runId, sendingSince, submittedAt);
  const waiting = thinkingSince !== undefined;
  const reply =
    response || waiting
      ? { response, streaming, text: visibleText, thinkingSince }
      : undefined;
  return (
    <>
      <ChatReplyAnnouncement
        waiting={waiting}
        completed={streaming ? undefined : response}
      />
      <ol role="log">
        <ChatMessages
          name={data.name}
          displayName="마리"
          messages={data.messages}
          reply={reply}
        >
          {(message) => <li>{message.text}</li>}
        </ChatMessages>
      </ol>
      {streaming && <button onClick={onSkipReply}>답변 전체 보기</button>}
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("BOT-06 SCN-BOT-4 생각 중과 완성 답변만 기존 라이브 영역에 넣어요", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(created_at));
  const idle = { ...chat, messages: [input], runs: [] };
  const view = render(<Conversation data={idle} />);
  const status = screen.getByRole("status");
  const live = view.container.querySelector('[aria-live="polite"]');
  expect(status).toBeEmptyDOMElement();
  expect(live).toBeEmptyDOMElement();

  view.rerender(<Conversation data={idle} sendingSince={Date.now()} />);
  const bubble = screen.getByRole("log").lastElementChild;
  expect(bubble).toHaveAttribute("aria-hidden", "true");
  expect(
    bubble?.querySelectorAll(".animate-bounce, .motion-safe\\:animate-bounce"),
  ).toHaveLength(3);
  expect(screen.getByRole("status")).toBe(status);
  expect(status).toHaveTextContent("생각하는 중");

  view.rerender(<Conversation data={chat} runId="run" />);
  expect(status).toBeEmptyDOMElement();
  expect(live).toBeEmptyDOMElement();
  act(() => vi.advanceTimersByTime(39));
  expect(screen.queryByText("토요일")).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  const partial = screen.getByText("토요일");
  expect(partial.closest("li")).toBe(bubble);
  expect(partial).toHaveAttribute("aria-hidden", "true");
  expect(partial.querySelector("span")).toBeInTheDocument();
  expect(live).toBeEmptyDOMElement();

  act(() => vi.advanceTimersByTime(400));
  expect(view.container.querySelector('[aria-live="polite"]')).toBe(live);
  expect(live?.firstElementChild?.textContent).toBe(output.text);
  expect(partial.textContent).toBe(output.text);
  expect(partial).toHaveAttribute("aria-hidden", "true");
  expect(partial.querySelector("span")).toBeNull();
  expect(bubble?.querySelector("p.sr-only")?.textContent).toBe(output.text);
  expect(bubble).toHaveAttribute("aria-live", "off");
});

it("BOT-06 SCN-BOT-4 서버 시각이 달라도 보낸 시각 기준으로 3초 뒤 경과 시간을 표시해요", () => {
  vi.useFakeTimers();
  const submittedAt = Date.parse(created_at) - 5000;
  vi.setSystemTime(submittedAt + 50);
  const idle = { ...chat, messages: [input], runs: [] };
  const waiting = {
    ...idle,
    runs: [{ ...chat.runs[0], status: "running" as const }],
  };
  const view = render(<Conversation data={idle} sendingSince={submittedAt} />);
  act(() => vi.advanceTimersByTime(2750));
  view.rerender(
    <Conversation data={waiting} runId="run" submittedAt={submittedAt} />,
  );
  expect(screen.queryByText("3초")).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(250));
  expect(screen.getByText("3초")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(/^생각하는 중$/);
});

it("BOT-06 SCN-BOT-4 전체 보기를 누르면 바로 완성 답변을 보여주고 다음 요청에도 유지해요", () => {
  vi.useFakeTimers();
  const view = render(<Conversation data={chat} runId="run" />);
  act(() => vi.advanceTimersByTime(40));
  const partial = screen.getByText("토요일");
  fireEvent.click(screen.getByRole("button", { name: "답변 전체 보기" }));
  expect(partial.textContent).toBe(output.text);
  const live = view.container.querySelector('[aria-live="polite"]');
  expect(live?.firstElementChild?.textContent).toBe(output.text);
  view.rerender(
    <Conversation data={chat} sendingSince={Date.parse(created_at)} />,
  );
  expect(partial).toBeInTheDocument();
  expect(partial.textContent).toBe(output.text);
  expect(live).toBeEmptyDOMElement();
  expect(screen.getByRole("status")).toHaveTextContent("생각하는 중");
});

it.each([
  { name: "지난 대화", runId: undefined, output },
  {
    name: "선택지",
    runId: "run",
    output: { ...output, choices: [{ label: "예", value: "yes" }] },
  },
  {
    name: "표",
    runId: "run",
    output: {
      ...output,
      text: "| 시간 | 일정 |\n| --- | --- |\n| 12시 | 점심 |",
    },
  },
  {
    name: "확인 카드",
    runId: "run",
    output,
    proposal: {
      id: "proposal",
      run_id: "run",
      status: "draft" as const,
      actions: [],
      version: 1,
      expires_at: created_at,
    },
  },
])(
  "BOT-06 SCN-BOT-4 $name 응답은 처음부터 전부 보여줘요",
  ({ runId, output, proposal }) => {
    const view = render(
      <Conversation
        data={{
          ...chat,
          messages: [input, output],
          proposals: proposal ? [proposal] : [],
        }}
        runId={runId}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "답변 전체 보기" }),
    ).not.toBeInTheDocument();
    expect(
      view.container.querySelector("ol")?.lastElementChild?.textContent,
    ).toBe(output.text);
  },
);

it("BOT-06 SCN-BOT-4 동작 줄이기에서는 전체 답변을 즉시 보여줘요", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const view = render(<Conversation data={chat} runId="run" />);
  expect(
    screen.queryByRole("button", { name: "답변 전체 보기" }),
  ).not.toBeInTheDocument();
  expect(
    view.container.querySelector('[aria-live="polite"] span')?.textContent,
  ).toBe(output.text);
});
