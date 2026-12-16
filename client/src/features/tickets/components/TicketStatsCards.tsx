import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import type { TicketStats } from "../api/get-ticket-stats";
import { toneFillClass, type Tone } from "../tones";

/**
 * Seconds as the longest two units that say something — `3d 4h`, `2h 15m`,
 * `15m`, `40s`.
 *
 * The seconds branch is not a formality: the auto-resolve worker answers in
 * two to six seconds, so a queue it handles well averages under a minute and
 * `0m` would read as nothing having been measured.
 */
function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${total}s`;
}

/**
 * One tile, and the owner of both ways it can hold no number: a `Skeleton`
 * while the request is in flight, and an em dash for a `value` of `undefined`,
 * which is what a caller passes when there is nothing to measure.
 *
 * Local and not exported because the five tiles below are the same markup five
 * times and must change together. `hint` exists because two of them have to say
 * what their number is a measure of, and `tone` because two of them count a
 * status the ticket list draws in that colour.
 */
function StatCard({
  label,
  value,
  hint,
  tone,
  isPending,
}: {
  label: string;
  value: string | undefined;
  hint?: string;
  tone?: Tone;
  isPending: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          {tone && (
            <span
              aria-hidden
              className={cn("size-2 rounded-full", toneFillClass[tone])}
            />
          )}
          {label}
        </CardDescription>
        {isPending ? (
          <Skeleton className="h-7 w-16" />
        ) : (
          <CardTitle className="text-2xl tabular-nums">
            {value ?? "—"}
          </CardTitle>
        )}
        {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      </CardHeader>
    </Card>
  );
}

/**
 * The dashboard's five numbers. It takes the whole `stats` object rather than
 * five props, because the tiles mirror one record.
 */
export default function TicketStatsCards({
  stats,
  isPending,
}: {
  stats: TicketStats | undefined;
  isPending: boolean;
}) {
  // Read out once so the two `== null` checks below narrow a plain local
  // instead of repeating `stats?.` on both sides of each ternary.
  const aiResolutionRate = stats?.aiResolutionRate;
  const avgResolutionSeconds = stats?.avgResolutionSeconds;

  return (
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      <StatCard
        label="Total tickets"
        value={stats?.totalTickets.toLocaleString()}
        isPending={isPending}
      />
      <StatCard
        label="Open tickets"
        value={stats?.openTickets.toLocaleString()}
        tone="open"
        isPending={isPending}
      />
      <StatCard
        label="Resolved by AI"
        value={stats?.resolvedByAi.toLocaleString()}
        tone="ai"
        isPending={isPending}
      />
      {/* These two are the only tiles whose number can be absent once the
          request has landed: the server sends `null` for a share of nothing and
          an average of nothing, and `undefined` is how that reaches the dash. */}
      <StatCard
        label="AI resolution rate"
        value={aiResolutionRate == null ? undefined : `${aiResolutionRate}%`}
        hint="of resolved tickets"
        isPending={isPending}
      />
      <StatCard
        label="Avg resolution time"
        value={
          avgResolutionSeconds == null
            ? undefined
            : formatDuration(avgResolutionSeconds)
        }
        hint="received → last change"
        isPending={isPending}
      />
    </div>
  );
}
