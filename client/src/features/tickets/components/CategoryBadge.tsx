import { Badge } from "@/components/ui/badge";
import type { TicketCategory } from "../../../../../core/schemas/tickets.ts";
import { categoryLabel } from "../labels";

export default function CategoryBadge({
  category,
}: {
  category: TicketCategory | null;
}) {
  // An em dash, not nothing: nobody has classified this ticket yet, and a blank
  // reads as a cell or a field that failed to render. Every ticket is `null`
  // today — the webhook writes no category and the classifier is Phase 5 — so
  // this is the branch both callers actually show.
  //
  // The null case lives in here rather than at each call site precisely so the
  // table and the detail page cannot disagree about what "unclassified" looks
  // like. It is why this is a component and not an exported `categoryVariant`
  // map beside `statusVariant`.
  if (category === null) return "—";

  return <Badge variant="secondary">{categoryLabel[category]}</Badge>;
}
