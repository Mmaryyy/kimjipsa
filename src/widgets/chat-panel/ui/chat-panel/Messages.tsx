import { tz } from "@date-fns/tz";
import { format } from "date-fns";
import { Fragment, useState, type ComponentProps, type ReactNode } from "react";
import type { Chat } from "@/entities/chat-message";
import { Message, MessageContent } from "@/shared/ui";
import { chatFaqs } from "../../config/chat.constants";
import ChatBotMessage from "./BotMessage";
import ChatReply from "./Reply";
import ChatWelcome from "./Welcome";

const ChatDateSeparator = ({ date }: { date: string }) => (
  <li
    role="separator"
    aria-label={date}
    className="flex items-center gap-3 text-caption-sm text-muted-foreground"
  >
    <span aria-hidden="true" className="h-px flex-1 bg-[var(--separator)]" />
    <span>{date}</span>
    <span aria-hidden="true" className="h-px flex-1 bg-[var(--separator)]" />
  </li>
);

interface Props {
  name: string;
  displayName: string;
  messages: Chat["messages"];
  reply?: Omit<ComponentProps<typeof ChatReply>, "name">;
  children: (message: Chat["messages"][number]) => ReactNode;
}
const ChatMessages = ({
  name,
  displayName,
  messages,
  reply,
  children,
}: Props) => {
  const firstDate = format(
    messages[0] ? new Date(messages[0].created_at) : new Date(),
    "yyyy년 M월 d일",
    { in: tz("Asia/Seoul") },
  );
  const [replies, setReplies] = useState<
    { faqIndex: number; afterId: string | null }[]
  >([]);
  const renderReplies = (afterId: string | null) =>
    replies.map((reply, index) => {
      if (reply.afterId !== afterId) return null;
      const faq = chatFaqs[reply.faqIndex];
      return (
        <li key={index} className="space-y-6">
          <Message from="user">
            <MessageContent>
              <span className="sr-only">나</span>
              {faq.title}
            </MessageContent>
          </Message>
          <ChatBotMessage name={name}>{faq.answer}</ChatBotMessage>
        </li>
      );
    });
  // Keep each reply in place when the next request starts.
  const [delivered, setDelivered] = useState(() => new Map<string, string>());
  const replyId = reply?.response?.id;
  const previousReply = replyId ? delivered.get(replyId) : undefined;
  const replyKey = previousReply ?? `reply:${delivered.size}`;
  if (replyId && !previousReply) {
    setDelivered(new Map(delivered).set(replyId, replyKey));
  }
  const current = reply && <ChatReply name={name} {...reply} />;
  const rows = messages.map((message, index) => {
    const date = format(new Date(message.created_at), "yyyy년 M월 d일", {
      in: tz("Asia/Seoul"),
    });
    const previous = messages[index - 1];
    const previousDate = previous
      ? format(new Date(previous.created_at), "yyyy년 M월 d일", {
          in: tz("Asia/Seoul"),
        })
      : firstDate;
    const recorded = delivered.get(message.id);
    const isCurrent = message.id === replyId;
    let row: ReactNode;
    if (isCurrent) {
      row = current;
    } else if (recorded) {
      row = (
        <ChatReply
          name={name}
          response={message}
          text={message.text}
          streaming={false}
        />
      );
    } else {
      row = children(message);
    }
    return (
      <Fragment key={isCurrent ? replyKey : (recorded ?? message.id)}>
        {date !== previousDate && <ChatDateSeparator date={date} />}
        {row}
        {renderReplies(message.id)}
      </Fragment>
    );
  });
  if (!replyId && current) {
    rows.push(
      <Fragment key={replyKey}>
        {null}
        {current}
      </Fragment>,
    );
  }
  return (
    <>
      <ChatDateSeparator date={firstDate} />
      <ChatWelcome
        name={name}
        displayName={displayName}
        onFaq={(faqIndex) =>
          setReplies((current) => [
            ...current,
            { faqIndex, afterId: messages.at(-1)?.id ?? null },
          ])
        }
      />
      {renderReplies(null)}
      {rows}
    </>
  );
};
export default ChatMessages;
