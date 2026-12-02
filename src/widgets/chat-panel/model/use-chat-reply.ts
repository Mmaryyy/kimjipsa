import { useCallback, useEffect, useMemo, useState } from "react";
import type { Chat } from "@/entities/chat-message";
import { useMediaQuery } from "@/shared/lib";

const isActive = (run: Chat["runs"][number]) =>
  run.status === "queued" || run.status === "running";

// The chat response has no output message ID. Only animate an unambiguous reply
// to the latest input and leave cards and structured text intact.
function findReply(chat: Chat | undefined, runId: string | undefined) {
  if (!chat || !runId) return;
  const run = chat.runs.find((entry) => entry.id === runId);
  if (run?.status !== "completed") return;
  if (chat.receipts.some((receipt) => receipt.run_id === run.id)) return;
  if (chat.proposals.some((proposal) => proposal.run_id === run.id)) return;
  const input = chat.messages.findLast((message) => message.role === "user");
  if (input?.id !== run.input_message_id) return;
  const outputs = chat.messages.filter(
    (message) =>
      message.role === "assistant" &&
      message.sequence > input.sequence &&
      Date.parse(message.created_at) >= Date.parse(run.created_at),
  );
  if (outputs.length !== 1) return;
  const [output] = outputs;
  if (
    !output.text ||
    output.choices.length ||
    output.sources.length ||
    output.attachment_ids.length ||
    /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/m.test(
      output.text,
    ) ||
    /^\s*```/m.test(output.text)
  )
    return;
  return output;
}

export function useChatReply(
  chat: Chat | undefined,
  runId: string | undefined,
  sendingSince: number | undefined,
  submittedAt = sendingSince,
) {
  const response = useMemo(() => findReply(chat, runId), [chat, runId]);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const text = response?.text ?? "";
  const characters = useMemo(
    () =>
      typeof Intl.Segmenter === "function"
        ? Array.from(
            new Intl.Segmenter().segment(text),
            ({ segment }) => segment,
          )
        : Array.from(text),
    [text],
  );
  const responseId = response?.id;
  const [progress, setProgress] = useState({
    id: responseId,
    count: 0,
  });
  if (progress.id !== responseId) {
    setProgress({ id: responseId, count: 0 });
  }
  const count = progress.id === responseId ? progress.count : 0;
  const visibleCount = reducedMotion ? characters.length : count;
  if (count < visibleCount && progress.id === responseId) {
    setProgress({ ...progress, count: visibleCount });
  }
  const streaming = visibleCount < characters.length;
  useEffect(() => {
    if (!streaming) return;
    const timer = window.setInterval(() => {
      setProgress((current) =>
        current.id === responseId
          ? {
              ...current,
              count: Math.min(current.count + 3, characters.length),
            }
          : current,
      );
    }, 40);
    return () => window.clearInterval(timer);
  }, [responseId, characters.length, streaming]);
  const onSkipReply = useCallback(() => {
    setProgress({ id: responseId, count: characters.length });
  }, [responseId, characters.length]);

  const active = chat?.runs.filter(isActive);
  const firstActiveAt = active?.length
    ? Math.min(...active.map((run) => Date.parse(run.created_at)))
    : undefined;
  const acceptedRun = chat?.runs.find((run) => run.id === runId);
  const localThinkingSince = acceptedRun
    ? isActive(acceptedRun)
      ? submittedAt
      : undefined
    : sendingSince;
  const thinkingSince = localThinkingSince ?? firstActiveAt;
  return {
    response,
    thinkingSince,
    streaming,
    visibleText: response && characters.slice(0, visibleCount).join(""),
    onSkipReply,
  };
}
