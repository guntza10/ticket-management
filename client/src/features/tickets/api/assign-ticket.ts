import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ticketKeys } from "./query-key";

/**
 * Hands a ticket to somebody, or puts it back in the shared pool.
 *
 * **The first mutation in this feature.** Until now a ticket's only writer was
 * the inbound-email webhook, so `features/tickets/api/` held nothing but
 * readers.
 *
 * It takes the id as a hook argument and the new assignee as the `mutate`
 * argument, the shape `useUpdateUser` uses: the id is not part of what gets
 * written, so the body cannot disagree with the URL.
 *
 * `null` is a value the caller means, not a missing field — it is how
 * "unassigned" reaches the server, and `assignTicketSchema` there requires the
 * key. That is the opposite of `updateUserSchema`'s blank password, which has
 * to travel as an *absent* field; worth knowing before copying either one.
 *
 * **It invalidates `ticketKeys.all()`, not `detail(id)`.** The convention, and
 * `api/query-key.test.ts` already holds the prefix relationship that makes it
 * reach the detail entry. The honest cost today is that every cached list page
 * refetches although no cell on any of them shows an assignee — which stops
 * being a cost the day the list grows that column, and is cheaper than a key
 * somebody has to remember to widen then.
 *
 * `return`ed, like every mutation here, so `mutateAsync` settles only once the
 * refetch has landed and a caller that waits is looking at the new answer.
 */
export function useAssignTicket(id: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (assignedToId: string | null) =>
      api.patch(`/api/tickets/${id}`, { assignedToId }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ticketKeys.all() }),
  });
}
