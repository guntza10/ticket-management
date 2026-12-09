import type { SenderType } from "./api/get-replies";
import type {
  TicketCategory,
  TicketStatus,
} from "../../../../core/schemas/tickets.ts";

/**
 * What a status and a category are *called* on screen.
 *
 * Two readers, which is why this is a file rather than two consts inside
 * `components/columns.tsx` where it lived until 2026-11-19: the table's cells
 * print these, and `components/TicketsFilters.tsx` puts the same words in its
 * two dropdowns. A second copy beside the dropdown is a thing that has to agree
 * with this one and nothing would say when it stopped — rename a category and
 * the table and the filter would disagree about the same ticket.
 *
 * At the feature's root rather than in `components/`, because neither of the
 * two consumers owns it and neither is a component's detail. There is no
 * `types/` or `stores/` folder here for the same reason there is none in
 * `features/users/`: nothing has gone in them.
 *
 * **Keyed by the union, not built from the array.** A status added to
 * `TICKET_STATUSES` in core fails to compile here until somebody writes the
 * words for it — measured, both maps. Built with `.map()` off the array
 * instead, a new member would render as its raw enum spelling
 * (`refund_request`) and nothing would complain.
 *
 * The prose lives on the client on purpose: the server answers codes, the
 * client owns the words a person reads. That is the same split as
 * `invalid_body` versus the messages in `core/schemas/users.ts`.
 */
export const statusLabel: Record<TicketStatus, string> = {
  // Keyed over `TICKET_STATUSES`, what a ticket can *hold* — not over the
  // human half, which is what a control may offer. The detail page draws
  // whatever the row says, and a ticket arrives holding one of these two.
  new: "New",
  processing: "Processing",
  open: "Open",
  resolved: "Resolved",
  closed: "Closed",
};

export const categoryLabel: Record<TicketCategory, string> = {
  general_question: "General Question",
  technical_question: "Technical Question",
  refund_request: "Refund Request",
};

/**
 * Which side of the conversation wrote a reply.
 *
 * **The one map here whose union does not come from `core/`**, because that enum
 * has no reader on both sides of the wire: the server writes the two literals
 * and never accepts one, since zod strips a `senderType` a caller sends.
 * `TICKET_STATUSES` is the contrast — the dropdowns offer those values and the
 * route validates them.
 *
 * **`system` is the auto-resolve worker's reply** — the knowledge base answered
 * the customer and no person was in the loop. "AI Assistant" rather than
 * "System", because the word is read by an agent looking at a thread and what
 * matters to them is that a model wrote it, not which process did.
 *
 * Keyed by the union, so adding a sender to `SenderType` fails to compile here
 * until somebody writes its word. **What that does not catch is a sender added
 * to the Postgres enum and nowhere else**, and the cost is worse than for the
 * two maps above: an unknown status renders an empty badge, while an unknown
 * *sender* is also not `"agent"`, so the reply gets attributed to the customer.
 * A wrong name, silently, rather than a blank one.
 */
export const senderTypeLabel: Record<SenderType, string> = {
  agent: "Agent",
  customer: "Customer",
  system: "AI Assistant",
};
