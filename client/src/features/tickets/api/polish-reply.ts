import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";

type PolishReplyResponse = { polished: string };

/**
 * Asks the server to rewrite a draft reply and hands back the rewritten text.
 *
 * Invalidates nothing, because the route writes nothing.
 */
export function usePolishReply(id: string) {
  return useMutation({
    mutationFn: async (draft: string) => {
      const { data } = await api.post<PolishReplyResponse>(
        `/api/tickets/${encodeURIComponent(id)}/polish-reply`,
        { draft },
      );

      return data.polished;
    },
  });
}
