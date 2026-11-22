import { Link, useLocation } from "react-router";
import type { TicketRow } from "../api/get-tickets";
import { ticketDetailLink } from "../detail-link";

/**
 * The subject cell: the ticket's name, as a link to the ticket.
 *
 * **Its own file rather than a local component inside `columns.tsx`, and the
 * reason is a gate rather than taste.** The `FilterSelect`-inside-
 * `TicketsFilters` precedent did not transfer: `columns.tsx` exports only
 * non-components, so defining a component in it trips oxlint's
 * `react/only-export-components` ("fast refresh only works when a file only
 * exports components"). The house rule is that a warning the project
 * pre-commits to ignoring only teaches you to skim past lint output, so the
 * component moved rather than the warning being left standing.
 *
 * A component at all — rather than JSX inside the cell function — because it
 * calls a hook. `table.FlexRender` renders a cell function's *return value*, so
 * `useLocation` written inline would be a hook call in a plain function.
 *
 * **A real `<Link>`, and it is not redundant with the row's click handler.**
 * `TicketsTable` gives the whole row an `onClick` so clicking anywhere opens
 * the ticket; this is what makes the subject keyboard-reachable, announced as a
 * link, and openable in a new tab with ctrl-click. A row can be neither —
 * `tabIndex` plus `role="link"` would announce a link that ctrl-click still
 * could not open. The row handler ignores clicks that land on an anchor, so
 * this one navigates once rather than twice.
 */
export default function SubjectCell({ ticket }: { ticket: TicketRow }) {
  // The list's whole question — sort, filters, page — so "Back to tickets" on
  // the detail page returns to the list as it was rather than to a bare
  // /tickets. See ../detail-link.ts for why it travels as state.
  const { search } = useLocation();
  const { to, state } = ticketDetailLink(ticket.id, search);

  return (
    <Link to={to} state={state} className="font-medium hover:underline">
      {ticket.subject}
    </Link>
  );
}
