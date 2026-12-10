import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import type { DailyTicketVolume } from "../api/get-ticket-stats";

// `theme` rather than `color` because this theme's chart ramp is greyscale:
// `--chart-1` is a light grey that reads on a dark card and nearly vanishes on
// a light one, so each mode takes the step that contrasts with its own surface.
const chartConfig = {
  tickets: {
    label: "Tickets",
    theme: { light: "var(--chart-3)", dark: "var(--chart-1)" },
  },
} satisfies ChartConfig;

/**
 * A `YYYY-MM-DD` key as the day a reader means by it.
 *
 * The `T00:00:00` is what keeps it that day: with no time part the string is
 * parsed as UTC midnight, which is the evening before for anybody west of
 * Greenwich. The server built these keys off its own calendar, so they are
 * calendar dates rather than instants.
 */
function parseDay(date: string): Date {
  return new Date(`${date}T00:00:00`);
}

/**
 * How many tickets arrived on each of the last thirty days.
 *
 * **Bars, not a line:** each day is a count that stands on its own, where a
 * line would draw a slope between two days and invite reading a trend into it.
 */
export default function TicketsPerDayChart({
  dailyVolume,
  isPending,
}: {
  dailyVolume: DailyTicketVolume[] | undefined;
  isPending: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tickets per day</CardTitle>
        <CardDescription>Last 30 days</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending || !dailyVolume ? (
          <Skeleton className="h-[260px] w-full" />
        ) : (
          <ChartContainer config={chartConfig} className="h-[260px] w-full">
            <BarChart accessibilityLayer data={dailyVolume}>
              {/* Horizontal rules only: the vertical ones would add thirty
                  lines behind thirty bars. */}
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                // Thirty labels do not fit, so recharts is told to keep the
                // ends and drop whatever else collides rather than rotating
                // them all.
                interval="preserveStartEnd"
                minTickGap={24}
                tickFormatter={(date: string) =>
                  parseDay(date).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })
                }
              />
              {/* `allowDecimals={false}`: the axis measures whole tickets, and
                  on a quiet queue recharts would otherwise tick 0, 0.5, 1. */}
              <YAxis
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                width={28}
                allowDecimals={false}
              />
              {/* The label reaching a formatter is the x value, so it is the
                  `date` key: spelled in full here, because a tooltip is where
                  somebody checks which day a bar is. */}
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(label: unknown) =>
                      typeof label === "string"
                        ? parseDay(label).toLocaleDateString(undefined, {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                          })
                        : ""
                    }
                  />
                }
              />
              {/* Rounded only at the top, where the bar ends; the bottom is the
                  baseline and a radius there would lift it off the axis. */}
              <Bar
                dataKey="tickets"
                fill="var(--color-tickets)"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
