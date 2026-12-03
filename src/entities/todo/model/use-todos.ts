"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  useChangePolling,
  useInvalidateAfterChange,
} from "@/shared/api/change-signals";
import { fetchTodos, writeTodo } from "../api/api";

const key = ["todos"] as const;

export function useTodos() {
  return useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchTodos(signal),
    staleTime: 30_000,
    retryOnMount: false,
    ...useChangePolling(30_000),
  });
}

export function useTodoWrite() {
  const invalidateAfterChange = useInvalidateAfterChange();
  return useMutation({
    mutationKey: key,
    mutationFn: writeTodo,
    onSuccess: () => invalidateAfterChange(key),
  });
}
