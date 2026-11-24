import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type {
  TicketCategory,
  TicketStatus,
} from "../../../../../core/schemas/tickets.ts";
import { ticketKeys } from "./query-key";

/**
 * One ticket, as `GET /api/tickets/:id` answers it.
 *
 * Wider than `TicketRow` in `./get-tickets.ts` by three fields, and the gap is
 * deliberate on both sides: a list renders no message body, and a page showing
 * one ticket has room for it. Written out rather than extended from `TicketRow`
 * because the two are separate contracts with separate allow-lists on the
 * server (`server/src/tickets/ticket-fields.ts`), and `&`-ing them here would
 * read as though one endpoint produced both.
 *
 * **`bodyHtmlSanitized` is here and `bodyHtml` is not, and that is the point of
 * the whole feature.** The raw column may be rendered nowhere; this one is what
 * the server derived with DOMPurify on write. Leaving the raw one out of this
 * type is what makes the tempting `bodyHtmlSanitized ?? bodyHtml` fallback —
 * which would render unsanitised HTML for every row written before 2026-11-21 —
 * impossible to spell rather than merely forbidden. See `TicketBody.tsx`.
 *
 * `assignedTo` is the relation, not the scalar `assignedToId`, because the page
 * prints a name. **Since 2026-11-24 it can really be set** — `AssigneeSelect`
 * writes it through `PATCH /api/tickets/:id`, which answers this same shape.
 * **The reply is thrown away all the same:** `useAssignTicket` invalidates
 * `ticketKeys.all()`, so the new name reaches this query on a refetch rather
 * than out of the mutation. The matching shape is what would make a
 * `setQueryData` here available instead, and that is the trigger the
 * `queryOptions()` note in `client/CLAUDE.md` is already waiting on. It can
 * also name somebody whose account has since been deleted: the endpoint applies
 * no `deletedAt` filter here on purpose, because "Unassigned" would hide the one
 * thing worth doing about such a ticket.
 *
 * `updatedAt` arrived with that same PATCH and could not have come earlier:
 * until something could change a ticket it equalled `createdAt` on every row,
 * and a "Last updated" line would have been true by accident.
 */
export type TicketDetail = {
  id: number;
  subject: string;
  body: string;
  bodyHtmlSanitized: string | null;
  status: TicketStatus;
  category: TicketCategory | null;
  senderName: string;
  senderEmail: string;
  assignedTo: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
};

type TicketDetailResponse = {
  ticket: TicketDetail;
};

async function getTicket(
  signal: AbortSignal,
  id: string,
): Promise<TicketDetail> {
  // `encodeURIComponent` even though the id came out of the URL a moment ago:
  // `useParams` hands back the *decoded* segment, so a ticket id of `..` or
  // `1/2` would otherwise be re-inserted as path structure rather than as one
  // segment. The server refuses either, but it should not be the only thing
  // standing between a route param and the path it is pasted into.
  const { data } = await api.get<TicketDetailResponse>(
    `/api/tickets/${encodeURIComponent(id)}`,
    { signal },
  );
  // Unwrapped here rather than in the component: the `{ ticket }` envelope is
  // this endpoint's wire format, and nothing above this file should have to
  // know it.
  return data.ticket;
}

export function useTicket(id: string) {
  return useQuery({
    queryKey: ticketKeys.detail(id),
    queryFn: ({ signal }) => getTicket(signal, id),
    // `useParams` types every parameter optional whatever route it was read in,
    // so `TicketDetailPage` defaults it to `""`. `/tickets/:id` cannot match a
    // URL with no segment, so this guard covers a state the router does not
    // produce — it is here so that the default cannot turn into a request for
    // `/api/tickets/`, which is the *list* endpoint and would answer 200.
    enabled: id !== "",
    // No `placeholderData: keepPreviousData`, unlike `useTickets`. There it
    // keeps a sort click from falling back to the skeleton; here the previous
    // data is a *different ticket*, and showing one ticket's body under another
    // one's heading for a round trip is worse than a skeleton.
  });
}
