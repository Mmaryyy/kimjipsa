"use client";
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  invalidateAfterChange,
  useChangePolling,
} from "@/shared/api/change-signals";
import {
  fetchEvents,
  fetchEvent,
  fetchCategories,
  fetchSavedCategoryColors,
  fetchDdayDismissals,
  dismissDdayCard,
} from "../api/api";
import { eventPollingIntervalMs } from "./event.constants";
export const eventQueryKey = ["events"] as const;
export const savedCategoryColorsQueryKey = [
  "event-category-saved-colors",
] as const;
export const categoryQueryKey = ["event-categories"] as const;
export const eventsQueryOptions = queryOptions({
  queryKey: eventQueryKey,
  queryFn: () => fetchEvents(),
  staleTime: 30_000,
  retryOnMount: false,
});
export const categoriesQueryOptions = queryOptions({
  queryKey: categoryQueryKey,
  queryFn: fetchCategories,
  staleTime: 30_000,
  retryOnMount: false,
});
export const dismissalsQueryOptions = queryOptions({
  queryKey: ["dday-dismissals"],
  queryFn: fetchDdayDismissals,
  staleTime: 30_000,
  retryOnMount: false,
});
export function useEvents(range?: { start: string; end: string }) {
  return useQuery({
    queryKey: range
      ? [...eventQueryKey, "range", range.start, range.end]
      : eventQueryKey,
    queryFn: () => fetchEvents(range),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retryOnMount: false,
    ...useChangePolling(eventPollingIntervalMs),
  });
}
export function useEvent(id: string) {
  return useQuery({
    queryKey: [...eventQueryKey, id],
    queryFn: () => fetchEvent(id),
    ...useChangePolling(eventPollingIntervalMs),
  });
}
export function useEventCategories() {
  return useQuery({
    ...categoriesQueryOptions,
    ...useChangePolling(false),
  });
}
export function useSavedCategoryColors() {
  return useQuery({
    queryKey: savedCategoryColorsQueryKey,
    queryFn: fetchSavedCategoryColors,
    ...useChangePolling(false),
  });
}
export function useDdayDismissals() {
  return useQuery({
    ...dismissalsQueryOptions,
    ...useChangePolling(eventPollingIntervalMs),
  });
}
export function useDismissDdayCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: dismissalsQueryOptions.queryKey,
    mutationFn: dismissDdayCard,
    onSuccess: () =>
      invalidateAfterChange(queryClient, dismissalsQueryOptions.queryKey),
  });
}
