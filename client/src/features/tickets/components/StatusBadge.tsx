import { cn } from "cn";
import type { TicketStatus } from "../../../../../core/schemas/tickets.ts";
import { statusLabel } from "../labels";
import { statusTone, toneFillClass, tonePillClass } from "../tones";

// Its own pill rather than a shadcn `Badge` with colour classes on it: the
// client rule is that shadcn components keep their own look, and a status is
// the one place this app needs a colour shadcn's variants do not have.
export default function StatusBadge({ status }: { status: TicketStatus }) {
  const tone = statusTone[status];

  return (
    <span
      className={cn(
        "inline-flex h-5 w-fit shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
        tonePillClass[tone],
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", toneFillClass[tone])}
      />
      {statusLabel[status]}
    </span>
  );
}
