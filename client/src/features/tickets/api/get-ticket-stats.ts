import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ticketKeys } from "./query-key";

/** One bar of the daily series: a `YYYY-MM-DD` day and how many arrived in it. */
export type DailyTicketVolume = {
  date: string;
  tickets: number;
};

/**
 * What `GET /api/tickets/stats` answers.
 *
 * **`null` in either nullable field means "nothing to measure"** — nothing has
 * been resolved — and not "zero", which would read as a measurement. Seconds
 * rather than a formatted string, because the unit belongs to whoever renders.
 */
export type TicketStats = {
  totalTickets: number;
  openTickets: number;
  resolvedByAi: number;
  aiResolutionRate: number | null;
  avgResolutionSeconds: number | null;
  dailyVolume: DailyTicketVolume[];
};

async function getTicketStats(signal: AbortSignal): Promise<TicketStats> {
  const { data } = await api.get<TicketStats>("/api/tickets/stats", { signal });
  return data;
}

/**
 * The dashboard's numbers, in one request — one query for the tiles and the
 * chart, which are drawn together and share a loading state.
 */
export function useTicketStats() {
  return useQuery({
    queryKey: ticketKeys.stats(),
    queryFn: ({ signal }) => getTicketStats(signal),
  });
}
