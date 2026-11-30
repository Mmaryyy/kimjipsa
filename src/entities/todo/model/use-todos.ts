"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  invalidateAfterChange,
  useChangePolling,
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
  const client = useQueryClient();
  return useMutation({
    mutationKey: key,
    mutationFn: writeTodo,
    onSuccess: () => invalidateAfterChange(client, key),
  });
}
