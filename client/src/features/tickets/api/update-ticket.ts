import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type {
  HumanTicketStatus,
  TicketCategory,
} from "../../../../../core/schemas/tickets.ts";
import { ticketKeys } from "./query-key";

/**
 * What one `PATCH /api/tickets/:id` may ask to change.
 *
 * Every field optional, because a caller changes one thing at a time — a
 * dropdown commits the moment it is touched. The server requires **at least
 * one** of them and answers `400 invalid_body` to a body with none, so an
 * object built from nothing is a refusal rather than a no-op.
 *
 * **`null` is a value in two of the three, and absent is not the same thing.**
 * `assignedToId: null` puts a ticket back in the shared pool and
 * `category: null` makes it unclassified again; leaving either key out means
 * "do not touch this column". `status` has no `null` because the column does
 * not. That is the mirror image of `UpdateUserInput`'s password, where an
 * absent field is the meaningful one — read both before copying either.
 *
 * Written out rather than imported from the server's `updateTicketSchema`,
 * which deliberately lives beside the route: the client validates nothing of
 * its own here, so there is a reader on one side only. What the two sides *do*
 * share is `TICKET_STATUSES` / `TICKET_CATEGORIES`, which is the half that
 * stops the dropdowns offering a value the route would refuse.
 */
export type TicketUpdate = {
  assignedToId?: string | null;
  // The human half, which `updateTicketSchema` validates against too — so a
  // worker status is a `tsc` error here rather than a 400 in a browser.
  status?: HumanTicketStatus;
  category?: TicketCategory | null;
};

/**
 * Changes one thing about a ticket.
 *
 * **It was the feature's only mutation until `useCreateReply` arrived on
 * 2026-11-27**, and it was `useAssignTicket` until
 * 2026-11-26 — the endpoint behind it grew `status` and `category`, and a hook
 * named for one of three fields would have been a worse name than a longer one.
 * Three controls on the detail page call it, each with its own `TicketUpdate`.
 *
 * It takes the id as a hook argument and the change as the `mutate` argument,
 * the shape `useUpdateUser` uses: the id is not part of what gets written, so
 * the body cannot disagree with the URL.
 *
 * **Each caller gets its own mutation state**, because each calls this hook
 * itself rather than being handed one instance. That is what lets the status
 * dropdown report a failed status write without greying out the category
 * dropdown beside it.
 *
 * **It invalidates `ticketKeys.all()`, not `detail(id)`.** The convention, and
 * `api/query-key.test.ts` already holds the prefix relationship that makes it
 * reach the detail entry. It matters more than it did when only the assignee
 * could change: `status` and `category` are both columns the **list** renders
 * and both are filtered and sorted by, so a change here can move a ticket off
 * the page it was opened from. The honest cost is still that every cached list
 * page refetches.
 *
 * `return`ed, like every mutation here, so `mutateAsync` settles only once the
 * refetch has landed and a caller that waits is looking at the new answer.
 */
export function useUpdateTicket(id: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (update: TicketUpdate) =>
      api.patch(`/api/tickets/${id}`, update),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ticketKeys.all() }),
  });
}
