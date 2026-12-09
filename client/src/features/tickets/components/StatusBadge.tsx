import { Badge } from "@/components/ui/badge";
import type { TicketStatus } from "../../../../../core/schemas/tickets.ts";
import { statusLabel } from "../labels";

// Keyed by the union rather than built from the array, so a status added to
// core's TICKET_STATUSES fails to compile here until it is given a variant.
//
// **This map lived in `columns.tsx` until 2026-11-22**, on the reasoning that
// the colour of a status is "this table's business alone" while the *words*
// belong to the feature (which is why `statusLabel` moved to `../labels.ts` on
// 2026-11-19). The detail page is the second caller that reasoning was waiting
// for: it draws the same badge, and a copy of three colours beside it is a
// thing that has to agree with the table with nothing saying when it stopped.
//
// Nothing asserts a variant — it is a class — so what the tests hold is the
// word, in `TicketsTable.test.tsx` and `TicketDetailPage.test.tsx`.
const statusVariant: Record<
  TicketStatus,
  "default" | "secondary" | "outline"
> = {
  // The two statuses the auto-resolve worker owns, sharing `closed`'s variant
  // on purpose: neither state is one anybody has to act on, so only the word
  // tells them apart. `default` would make a row the list does not even show
  // look like the most urgent thing on the page.
  new: "outline",
  processing: "outline",
  open: "default",
  resolved: "secondary",
  closed: "outline",
};

export default function StatusBadge({ status }: { status: TicketStatus }) {
  return <Badge variant={statusVariant[status]}>{statusLabel[status]}</Badge>;
}
