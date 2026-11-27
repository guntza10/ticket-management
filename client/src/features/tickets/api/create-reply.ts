import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { CreateReplyInput } from "../../../../../core/schemas/replies.ts";
import { ticketKeys } from "./query-key";

/**
 * Posts one reply to a ticket's thread.
 *
 * The feature's second mutation. It takes the id as a hook argument and the
 * body as the `mutate` argument — the shape `useUpdateTicket` and
 * `useUpdateUser` both use, so the payload cannot disagree with the URL. The id
 * is a `string` here where `useUpdateTicket` takes a `number`, because this one
 * is also the cache key and `ticketKeys.replies` takes the id as the URL spelled
 * it.
 *
 * **It invalidates `ticketKeys.replies(id)` and not `ticketKeys.all()`, which
 * is a deliberate exception to the convention in `client/CLAUDE.md`.** That
 * convention exists because most ticket writes move a row in the *list*:
 * `update-ticket.ts` says so in its own docblock — `status` and `category` are
 * rendered, sorted and filtered by, so a change there can move a ticket off the
 * page it was opened from, and only `all()` reaches every cached page. None of
 * that applies to a reply. It is an insert into another table: no column on the
 * `ticket` row changes, `@updatedAt` does not move (measured through the route
 * on 2026-11-27 — unchanged after a reply, moved after a `PATCH`), and nothing
 * the list or the detail card renders is different afterwards. `all()` would
 * refetch every list page and the detail entry to be handed back exactly what
 * they already hold, which is not only waste — it is a claim about what changed
 * that is false.
 *
 * **The visible consequence is recorded rather than hidden:** "Last updated" on
 * the card above goes on reporting the last status, category or assignee
 * change, so it and a newer reply below it disagree about when this ticket last
 * changed. Moving it would mean writing the ticket row in the same transaction,
 * which is the transaction this feature deliberately does not have. Known gaps.
 *
 * `return`ed, like every mutation here, so `mutateAsync` settles only once the
 * thread has refetched — which is what lets `ReplyForm` clear the box onto a
 * thread that already holds the new reply instead of racing it.
 */
export function useCreateReply(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateReplyInput) =>
      api.post(`/api/tickets/${encodeURIComponent(id)}/replies`, input),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ticketKeys.replies(id) }),
  });
}
