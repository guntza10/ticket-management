import { useTicketStats } from "@/features/tickets/api/get-ticket-stats";
import TicketsPerDayChart from "@/features/tickets/components/TicketsPerDayChart";
import TicketStatsCards from "@/features/tickets/components/TicketStatsCards";
import ErrorMessage from "@/components/ErrorMessage";
import NavBar from "@/components/NavBar";

// The page reads one query and arranges what came back: the five tiles and the
// chart under them. One request, so one loading state and one error to report.
// Nothing here is admin-only — the numbers are the queue's, which every
// signed-in role works.
export default function HomePage() {
  const { data: stats, isPending, error } = useTicketStats();

  return (
    <div className="min-h-screen bg-muted">
      <NavBar />
      <main className="mx-auto max-w-4xl p-6">
        <h1 className="font-heading mb-6 text-2xl font-medium">Dashboard</h1>
        {/* The same arrangement both lists use: the message sits above, and the
            guard below means a failed *first* load — nothing in flight, no
            numbers — draws no tiles and no empty chart. */}
        <ErrorMessage error={error} className="mb-4" />
        {(isPending || stats) && (
          <>
            <TicketStatsCards stats={stats} isPending={isPending} />
            <TicketsPerDayChart
              dailyVolume={stats?.dailyVolume}
              isPending={isPending}
            />
          </>
        )}
      </main>
    </div>
  );
}
