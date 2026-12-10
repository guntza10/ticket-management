import prisma from "../db.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { HUMAN_TICKET_STATUSES } from "../../../core/schemas/tickets.ts";

/** How many days the daily-volume series covers, today included. */
const DAILY_VOLUME_DAYS = 30;

/**
 * The numbers the dashboard draws. The two nullable ones are `null` when
 * nothing has been resolved: a `0` there would draw as a measurement.
 */
export type TicketStats = {
  totalTickets: number;
  openTickets: number;
  resolvedByAi: number;
  /** Share of resolved tickets the worker answered, 0–100 with one decimal. */
  aiResolutionRate: number | null;
  avgResolutionSeconds: number | null;
  dailyVolume: { date: string; tickets: number }[];
};

// The two reads that cover the whole table narrow to the statuses a person
// works with — `totalTickets` and the series, so the tiles and the bars
// describe one population. The counts below name one status each, which is
// narrower than this by construction.
const VISIBLE_TO_PEOPLE: Prisma.TicketWhereInput = {
  status: { in: [...HUMAN_TICKET_STATUSES] },
};

/**
 * A ticket the auto-resolve worker answered: it resolved the ticket and posted
 * its answer as a `system` reply in one transaction, so that reply is the only
 * trace it leaves. Nothing stamps "who resolved this" on the row, so a ticket
 * the worker answered, a person reopened and a person then resolved again
 * counts here too.
 */
const RESOLVED_BY_WORKER: Prisma.TicketWhereInput = {
  status: "resolved",
  replies: { some: { senderType: "system" } },
};

/** `YYYY-MM-DD` in the server's own timezone, which is the day a reader means. */
function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * One entry per day of the window, oldest first.
 *
 * Built from the **window** rather than from the rows, so a quiet day is a zero
 * bar instead of a gap the chart closes up.
 */
function dailyVolumeFrom(
  rows: { createdAt: Date }[],
  windowStart: Date,
): { date: string; tickets: number }[] {
  const countsByDate = new Map<string, number>();
  for (const { createdAt } of rows) {
    const key = localDateKey(createdAt);
    countsByDate.set(key, (countsByDate.get(key) ?? 0) + 1);
  }

  return Array.from({ length: DAILY_VOLUME_DAYS }, (_, offset) => {
    const day = new Date(windowStart);
    day.setDate(day.getDate() + offset);
    const date = localDateKey(day);
    return { date, tickets: countsByDate.get(date) ?? 0 };
  });
}

/** `null` for a share of nothing — `0%` would claim the worker answered none. */
function percentWithOneDecimal(part: number, whole: number): number | null {
  if (whole === 0) return null;
  // `* 1000` then `/ 10` is the whole of "one decimal": `* 100` alone rounds to
  // a whole percent.
  return Math.round((part / whole) * 1000) / 10;
}

export async function getTicketStats(): Promise<TicketStats> {
  const windowStart = startOfLocalDay(new Date());
  windowStart.setDate(windowStart.getDate() - (DAILY_VOLUME_DAYS - 1));

  const [
    totalTickets,
    openTickets,
    resolvedTickets,
    resolvedByAi,
    resolutionRows,
    createdInWindow,
  ] = await Promise.all([
    prisma.ticket.count({ where: VISIBLE_TO_PEOPLE }),
    prisma.ticket.count({ where: { status: "open" } }),
    prisma.ticket.count({ where: { status: "resolved" } }),
    prisma.ticket.count({ where: RESOLVED_BY_WORKER }),
    // Raw, because the value is a difference between two columns and no Prisma
    // aggregate can average one. `::double precision` or EXTRACT's `numeric`
    // comes back as a Decimal object rather than the `number` typed here.
    prisma.$queryRaw<{ seconds: number | null }[]>`
      SELECT AVG(EXTRACT(EPOCH FROM ("updatedAt" - "createdAt")))::double precision AS seconds
      FROM ticket
      WHERE status = 'resolved'
    `,
    prisma.ticket.findMany({
      where: { ...VISIBLE_TO_PEOPLE, createdAt: { gte: windowStart } },
      select: { createdAt: true },
    }),
  ]);

  return {
    totalTickets,
    openTickets,
    resolvedByAi,
    aiResolutionRate: percentWithOneDecimal(resolvedByAi, resolvedTickets),
    // `AVG` over no rows still answers one row holding `NULL`, so the `??` is
    // for a result set that is empty, which this query cannot produce.
    avgResolutionSeconds: resolutionRows[0]?.seconds ?? null,
    dailyVolume: dailyVolumeFrom(createdInWindow, windowStart),
  };
}
