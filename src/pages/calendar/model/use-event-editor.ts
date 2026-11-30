"use client";
import { invalidateAfterChange } from "@/shared/api/change-signals";
import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  saveEvent,
  deleteEvent,
  eventQueryKey,
  type EventInput,
} from "@/entities/event";
export function useEventEditor(id: string | undefined, onSaved: () => void) {
  const queryClient = useQueryClient();
  const onSuccess = async () => {
    await invalidateAfterChange(queryClient, eventQueryKey, {
      awaitRefetch: true,
    });
    onSaved();
  };
  const save = useMutation({
    mutationKey: eventQueryKey,
    mutationFn: (input: EventInput) => saveEvent(input, id),
    onSuccess,
  });
  const remove = useMutation({
    mutationKey: eventQueryKey,
    mutationFn: (scope?: "single" | "following") => deleteEvent(id!, scope),
    onSuccess,
  });
  const onDelete = useCallback(
    (scope?: "single" | "following") => {
      if (id) return remove.mutateAsync(scope);
    },
    [id, remove],
  );
  return {
    onSave: save.mutateAsync,
    onDelete,
    deleting: remove.isPending,
    deleteError: remove.error,
  };
}
