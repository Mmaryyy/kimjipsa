"use client";
import { useCallback, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { postChat, uploadPhoto } from "@/entities/chat-message";
import { compressPhoto } from "./photo.utils";
export function useChatSend(
  sessionVersion: number,
  onRunChange?: (id: string | undefined) => void,
) {
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [draftVersion, setDraftVersion] = useState(sessionVersion);
  if (draftVersion !== sessionVersion) {
    setDraftVersion(sessionVersion);
    setText("");
    setPhotos([]);
  }
  const requestId = useRef<string | null>(null);
  const client = useQueryClient();
  const send = useMutation({
    onMutate: () => onRunChange?.(undefined),
    mutationFn: async (reply?: string) => {
      requestId.current ??= crypto.randomUUID();
      return postChat({
        sessionVersion,
        text: reply ?? text,
        attachmentIds: reply === undefined ? photos : [],
        clientRequestId: requestId.current,
      });
    },
    onError: () => {
      requestId.current = null;
      return client.invalidateQueries({ queryKey: ["chat"] });
    },
    onSuccess: async (result) => {
      onRunChange?.(result.id);
      setText("");
      setPhotos([]);
      requestId.current = null;
      await client.invalidateQueries({ queryKey: ["chat"] });
    },
  });
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      let failure: { error: unknown } | undefined;
      for (const file of files) {
        try {
          const id = await uploadPhoto(await compressPhoto(file));
          setPhotos((current) => [...current, id]);
          requestId.current = null;
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure) throw failure.error;
    },
  });
  const onText = useCallback((value: string) => {
    setText(value);
    requestId.current = null;
  }, []);
  const onRemove = useCallback((id: string) => {
    setPhotos((current) => current.filter((photo) => photo !== id));
    requestId.current = null;
  }, []);
  return { text, photos, onText, onRemove, send, upload };
}
