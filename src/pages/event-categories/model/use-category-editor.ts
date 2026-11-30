"use client";
import { invalidateAfterChange } from "@/shared/api/change-signals";
import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  saveCategory,
  deleteCategory,
  categoryQueryKey,
  savedCategoryColorsQueryKey,
  eventQueryKey,
  type EventCategoryInput,
} from "@/entities/event";
export function useCategoryEditor(id: string | undefined, onSaved: () => void) {
  const queryClient = useQueryClient();
  const onSuccess = async () => {
    await Promise.all(
      [categoryQueryKey, savedCategoryColorsQueryKey, eventQueryKey].map(
        (key) =>
          invalidateAfterChange(queryClient, key, { awaitRefetch: true }),
      ),
    );
    onSaved();
  };
  const save = useMutation({
    mutationKey: categoryQueryKey,
    mutationFn: (input: EventCategoryInput) => saveCategory(input, id),
    onSuccess,
  });
  const remove = useMutation({
    mutationKey: categoryQueryKey,
    mutationFn: () => deleteCategory(id!),
    onSuccess,
  });
  const onDelete = useCallback(() => {
    if (id) return remove.mutateAsync();
  }, [id, remove]);
  return {
    onSave: save.mutateAsync,
    onDelete,
    deleting: remove.isPending,
    deleteError: remove.error,
  };
}
