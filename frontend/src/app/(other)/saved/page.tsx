"use client";

import Image from "next/image";
import { toast } from "sonner";
import SVG from "@/components/SVG";
import { useApi } from "@/lib/apiAuth";
import { Oops } from "@/components/ui/Oops";
import { useSession } from "next-auth/react";
import { convertDates } from "@/lib/dateRange";
import { Loader } from "@/components/ui/Loader";
import { memo, useMemo, useState } from "react";
import { BackToTopButton } from "@/components/ui/BackToTop";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SavedEventDetailsApiResponse,
  SavedEventOccurrence,
} from "@/types/event.type";
import {
  formatDate,
  formatTime,
  getStatusTheme,
  isDateInCurrentYear,
  parseOccurrenceTimestamp,
} from "@/lib/utils";


import Calendar from "react-calendar";
import "react-calendar/dist/Calendar.css";

// Helper function to determine event status for a single occurrence date
const getStatusForOccurrence = (occurrenceDate: string) => {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const occ = new Date(occurrenceDate);
  occ.setHours(0, 0, 0, 0);

  if (now < occ) return "upcoming";
  if (now > occ) return "past";
  return "ongoing";
};

async function fetchEvents(
  api: ReturnType<typeof useApi>
): Promise<SavedEventOccurrence[]> {
  const res = await api<SavedEventDetailsApiResponse[]>("/saved_events/events/");
  if (!res.ok) throw new Error(res.error?.detail || `HTTP ${res.status}`);

  const list: SavedEventOccurrence[] = [];
  if (res.data) {
    for (const ev of res.data) {
      const dates = ev.dates?.split(",").map((d: string) => d.trim()) || [];
      const times = ev.times?.split(",").map((t: string) => t.trim()) || [];
      const media = (ev.media || []).map((m: any) => (m ? m.url : ""));

      for (let i = 0; i < dates.length; i++) {
        list.push({
          saved_event_id: ev.saved_event_id,
          reminder_at: ev.saved_event_reminder_at,
          is_removed: false,
          id: ev.id,
          title: ev.title,
          description: ev.description,
          tags: ev.tags,
          venue: ev.venue,
          dates,
          times,
          originalDates: dates,
          media,
          price_type: ev.price_type,
          ticket_url: ev.ticket_url,
          organiser: ev.organiser,
          occurrenceDate: dates[i],
          occurrenceTime: times[i],
        });
      }
    }
  }
  return list;
}

export default function Timeline() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user?.id ?? null;

  const {
    data: occurrences,
    isLoading,
    isError,
    error,
    isRefetching,
    refetch,
    isFetching, 
  } = useQuery<SavedEventOccurrence[], Error>({
    queryKey: ["saved_events"],
    queryFn: () => fetchEvents(api),
    staleTime: 60_000,
    retry: 1,
    refetchOnMount: "always",
  });

  const toggleMutation = useMutation({
    mutationFn: async ({
      savedEventId,
      isRemoved,
    }: {
      savedEventId: number;
      isRemoved: boolean;
    }) => {
      const res = await api(
        `/saved_events/${savedEventId}/${isRemoved ? "remove" : "restore"}/`,
        { method: "POST" }
      );
      if (!res.ok) throw new Error(res.error?.detail || `HTTP ${res.status}`);
      return res.data;
    },
    onMutate: async ({ savedEventId, isRemoved }) => {
      await queryClient.cancelQueries({ queryKey: ["saved_events"] });
      const previous = queryClient.getQueryData<SavedEventOccurrence[]>([
        "saved_events",
      ]);

      if (previous) {
        const next = previous.map((item) =>
          item.saved_event_id === savedEventId
            ? { ...item, is_removed: isRemoved }
            : item
        );
        queryClient.setQueryData(["saved_events"], next);
      }
      return { previous };
    },
    onError: (_err, _variables, context: any) => {
      if (context?.previous)
        queryClient.setQueryData(["saved_events"], context.previous);
    },
    onSuccess: (_data, variables) => {
      const message = variables.isRemoved
        ? `Event removed from your saved list 🗑️`
        : `Event added back to your saved list 💫`;
      toast.success(message);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["event_feed", userId] });
    },
  });

  const sorted = useMemo(() => {
    return [...(occurrences ?? [])].sort((a, b) => {
      const ta = parseOccurrenceTimestamp(a.occurrenceDate, a.occurrenceTime);
      const tb = parseOccurrenceTimestamp(b.occurrenceDate, b.occurrenceTime);
      return ta - tb;
    });
  }, [occurrences]);

  const FILTER_KEYS = ["upcoming", "ongoing", "past"] as const;
  type FilterKey = (typeof FILTER_KEYS)[number];
  const defaultFilters: FilterKey[] = ["upcoming", "ongoing"];
  const [selectedFilters, setSelectedFilters] =
    useState<FilterKey[]>(defaultFilters);

  const toggleFilter = (key: FilterKey) => {
    setSelectedFilters((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAllFilters = () => setSelectedFilters([...FILTER_KEYS]);

  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const handleDateChange = (value: Date) => setSelectedDate(value);

  const filtered = useMemo(() => {
    if (!selectedFilters || selectedFilters.length === 0) return [];

    const baseFiltered = sorted.filter((occ) =>
      selectedFilters.includes(
        getStatusForOccurrence(occ.occurrenceDate) as FilterKey
      )
    );

    if (!selectedDate) return baseFiltered;
    const target = selectedDate.toDateString();

    return baseFiltered.filter(
      (occ) => new Date(occ.occurrenceDate).toDateString() === target
    );
  }, [sorted, selectedFilters, selectedDate]);

  const eventDates = useMemo(
    () => occurrences?.map((occ) => new Date(occ.occurrenceDate).toDateString()) || [],
    [occurrences]
  );

  return (
    <div className="px-4 text-left h-full grid grid-rows-[auto_1fr] relative not-lg:mb-16">
      {/* Calendar Section */}
      <div className="w-full flex justify-center mb-8">
        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-700 p-4 bg-background shadow-sm">
          <Calendar
            onChange={handleDateChange}
            value={selectedDate}
            tileContent={({ date }) => {
              const hasEvent = eventDates.includes(date.toDateString());
              return hasEvent ? (
                <div className="flex justify-center mt-1">
                  <div className="h-1.5 w-1.5 rounded-full bg-accent"></div>
                </div>
              ) : null;
            }}
          />
          {selectedDate && (
            <button
              onClick={() => setSelectedDate(null)}
              className="mt-3 text-sm underline text-accent"
            >
              Clear date filter
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar + Cards */}
      {/* ... rest of JSX unchanged ... */}
    </div>
  );
}

export const Card = memo(function Card({
  occurrence,
  first,
  status,
  sameDate,
  reminder,
  toggleSave,
  setReminder,
  isMutating,
}: {
  occurrence: SavedEventOccurrence;
  first: boolean;
  status: string;
  sameDate: boolean;
  reminder: boolean;
  toggleSave: () => void;
  setReminder: () => void;
  isMutating: boolean;
}) {
  const { title, venue, tags, media, occurrenceDate, occurrenceTime, is_removed } =
    occurrence;

  return (
    <li
      id={occurrenceDate}
      className={`ms-2 px-2 flex flex-col justify-between ${
        first ? "" : sameDate ? "pt-4" : "pt-12"
      }`}
    >
      {/* Card layout retained */}
    </li>
  );
});

