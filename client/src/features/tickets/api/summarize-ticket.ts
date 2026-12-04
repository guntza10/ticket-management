import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { SummaryTarget } from "../../../../../core/schemas/summaries.ts";

// Unexported, like the other wire shapes here: a reader outside this file
// would be a second copy of what the route answers.
type TicketSummary = {
  summary: string;
  /** The opening message was longer than its share of one call. */
  messageTruncated: boolean;
  /** Oldest replies left out of the prompt. */
  omittedReplies: number;
};

/**
 * Asks the server to summarize one part of a ticket and hands back its answer.
 *
 * Invalidates nothing, because the route writes nothing. The answer lives in
 * the mutation rather than the cache, so every call re-generates — which is
 * what the button that triggers it offers.
 */
export function useSummarizeTicket(id: string, target: SummaryTarget) {
  return useMutation({
    mutationFn: async () => {
      // `encodeURIComponent` for the reason `get-ticket.ts` gives: an id
      // spelled `..` or `1/2` would otherwise be pasted in as path structure.
      const { data } = await api.post<TicketSummary>(
        `/api/tickets/${encodeURIComponent(id)}/summary`,
        { target },
      );

      return data;
    },
  });
}
