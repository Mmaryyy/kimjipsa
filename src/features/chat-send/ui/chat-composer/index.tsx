"use client";

import { ArrowUp, FastForward, Paperclip, PlusIcon, X } from "lucide-react";
import {
  Button,
  Loader,
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  Text,
} from "@/shared/ui";

import type { useChatSend } from "../../model/use-chat-send";
import { useRef, useState } from "react";

const maxPhotos = 4;

interface Props {
  reply: ReturnType<typeof useChatSend>;
  disabled?: boolean;
  sendDisabled?: boolean;
  onSkipReply?: () => void;
}
const ChatComposer = ({
  disabled = false,
  sendDisabled = false,
  onSkipReply,
  reply,
}: Props) => {
  const { text, photos, onText, onRemove, send, upload } = reply;
  const fileInput = useRef<HTMLInputElement>(null);
  const [photoLimitExceeded, setPhotoLimitExceeded] = useState(false);
  const pending = send.isPending || upload.isPending;
  const remainingPhotos = maxPhotos - photos.length;
  const canAttach = !disabled && !pending && remainingPhotos > 0;
  const canSend =
    !disabled &&
    !sendDisabled &&
    !pending &&
    (!!text.trim() || photos.length > 0);
  const sendLabel = send.isPending ? "보내는 중" : "보내기";
  const error = send.error ?? upload.error;
  return (
    <PromptInput
      data-od-id="chat-input"
      aria-label="집사에게 메시지 보내기"
      className="space-y-2 rounded-[36px]!"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) {
          setPhotoLimitExceeded(false);
          send.mutate();
        }
      }}
    >
      {photos.length > 0 && (
        <ul aria-label="전송할 사진" className="flex flex-wrap gap-2">
          {photos.map((id, index) => (
            <li key={id} className="flex items-center gap-1 text-caption">
              <Paperclip
                className="size-3 text-[var(--icon-secondary)]"
                aria-hidden="true"
              />
              사진 {index + 1}
              <Button
                variant="gray"
                size="icon-sm"
                aria-label={`사진 ${index + 1} 빼기`}
                disabled={pending}
                onClick={() => {
                  setPhotoLimitExceeded(false);
                  onRemove(id);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor="chat-message" className="sr-only">
        집사에게 보낼 메시지
      </label>
      <PromptInputTextarea
        id="chat-message"
        rows={2}
        value={text}
        maxLength={10000}
        disabled={disabled || pending}
        className="max-h-40 resize-none text-body-sm leading-[1.55] placeholder:text-body-sm [field-sizing:content]"
        placeholder="무엇을 도와드릴까요?"
        enterKeyHint="send"
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229
          ) {
            event.preventDefault();
            if (canSend) event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <PromptInputFooter>
        <input
          ref={fileInput}
          className="sr-only"
          tabIndex={-1}
          aria-label="사진 선택"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={!canAttach}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (!canAttach || files.length === 0) return;
            setPhotoLimitExceeded(files.length > remainingPhotos);
            upload.mutate(files.slice(0, remainingPhotos));
          }}
        />
        <Button
          variant="gray"
          size="icon-sm"
          disabled={!canAttach}
          aria-label="사진 첨부"
          data-od-id="chat-attach"
          onClick={() => fileInput.current?.click()}
        >
          {upload.isPending ? (
            <Loader />
          ) : (
            <PlusIcon className="size-4" aria-hidden="true" />
          )}
        </Button>
        <PromptInputSubmit
          data-od-id="chat-send"
          aria-label={onSkipReply ? "답변 전체 보기" : sendLabel}
          type={onSkipReply ? "button" : "submit"}
          disabled={!onSkipReply && !canSend}
          onClick={onSkipReply}
          size="icon-sm"
        >
          {!onSkipReply && pending && <Loader />}
          {onSkipReply && <FastForward className="size-4" aria-hidden="true" />}
          {!pending && !onSkipReply && (
            <ArrowUp className="size-4" aria-hidden="true" />
          )}
        </PromptInputSubmit>
      </PromptInputFooter>
      {photoLimitExceeded && (
        <Text as="p" role="status">
          사진은 한 번에 {maxPhotos}장까지 보낼 수 있어요.
        </Text>
      )}
      {error && (
        <Text as="p" role="alert" className="text-error-text">
          {error.message}
        </Text>
      )}
    </PromptInput>
  );
};
export default ChatComposer;
