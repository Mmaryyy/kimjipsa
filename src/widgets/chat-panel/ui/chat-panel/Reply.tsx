import { useEffect, useState } from "react";
import type { Chat } from "@/entities/chat-message";
import { Text } from "@/shared/ui";
import ChatBotMessage from "./BotMessage";
import ChatTime from "./Time";

const dotDelays = [0, 150, 300];
const thinkingLabel = "생각하는 중";

const ChatThinking = ({ since }: { since: number }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - since) / 1000);
  return (
    <div className="flex min-h-7 items-center gap-2 text-body-sm text-muted-foreground">
      <span className="flex gap-1">
        {dotDelays.map((delay) => (
          <span
            key={delay}
            className="size-1.5 rounded-full bg-current motion-safe:animate-bounce"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
      <span>{thinkingLabel}</span>
      {seconds >= 3 && <span className="tabular-nums">{seconds}초</span>}
    </div>
  );
};

export const ChatReplyAnnouncement = ({
  waiting,
  completed,
}: {
  waiting: boolean;
  completed?: Chat["messages"][number];
}) => (
  <>
    <div role="status" className="sr-only">
      {waiting && <span>{thinkingLabel}</span>}
    </div>
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {completed && <span key={completed.id}>{completed.text}</span>}
    </div>
  </>
);

interface Props {
  name: string;
  response?: Chat["messages"][number];
  text?: string;
  streaming: boolean;
  thinkingSince?: number;
}

const ChatReply = ({
  name,
  response,
  text,
  streaming,
  thinkingSince,
}: Props) => (
  <li
    data-message-id={response?.id}
    aria-live="off"
    aria-hidden={!response || undefined}
  >
    <ChatBotMessage name={name}>
      {!response && thinkingSince !== undefined && (
        <ChatThinking since={thinkingSince} />
      )}
      <div className={response && !streaming ? "mb-2" : undefined}>
        {response && (
          <Text
            as="p"
            variant="body-sm"
            className="whitespace-pre-wrap break-words leading-[1.55]"
            aria-hidden="true"
          >
            {text}
            {streaming && (
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-[1em] w-px align-text-bottom bg-current motion-safe:animate-pulse"
              />
            )}
          </Text>
        )}
        {response && !streaming && <p className="sr-only">{response.text}</p>}
      </div>
      {response && !streaming && <ChatTime value={response.created_at} />}
    </ChatBotMessage>
  </li>
);

export default ChatReply;
