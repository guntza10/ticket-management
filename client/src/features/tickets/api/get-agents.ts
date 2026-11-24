import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Somebody a ticket can be handed to, as `GET /api/agents` answers them.
 *
 * Two fields, which is the whole endpoint: a dropdown draws a name and submits
 * an id. The roster's `UserRow` carries an address, a role and a `deletedAt`
 * besides, and none of them has a reader here — an agent cannot read
 * `/api/users` at all, so this narrower answer is also the only user data the
 * app shows to somebody who is not an admin.
 *
 * **"Agent" includes admins.** The name follows the endpoint, and the endpoint
 * is named for the job rather than for `role`: an admin can do everything an
 * agent can, so leaving them out would refuse to hand a ticket to somebody
 * allowed to work it.
 */
export type Agent = {
  id: string;
  name: string;
};

type AgentListResponse = {
  agents: Agent[];
};

/**
 * This list's cache key, and the reason it is not in `./query-key.ts`.
 *
 * That file is `ticketKeys` — a hierarchy whose root exists so a ticket
 * mutation can invalidate every ticket query at once. Agents are a different
 * resource: putting them under `["tickets"]` would make assigning a ticket
 * refetch the list of people, and putting a second unrelated factory in that
 * file would make `ticketKeys.` stop meaning "every key this feature has".
 *
 * It lives in the tickets feature because that is its only reader today, and
 * because `client/.oxlintrc.json` forbids `features/tickets/` importing
 * `features/users/` outright. **Trigger for moving it:** a second reader — at
 * which point it is `lib/` or a feature of its own, with two callers' worth of
 * evidence rather than a guess.
 *
 * One flat key and no `list()`: there is one way to ask this question, so there
 * is no variant for a prefix to cover.
 */
export const agentKeys = {
  all: () => ["agents"] as const,
};

async function getAgents(signal: AbortSignal): Promise<Agent[]> {
  const { data } = await api.get<AgentListResponse>("/api/agents", { signal });
  // Unwrapped here, like `getTicket` does with its `{ ticket }` envelope:
  // the wire format is this file's business and nothing above it should have to
  // know the shape.
  return data.agents;
}

/**
 * Everyone a ticket can be assigned to.
 *
 * Takes no argument and has no variants, because the endpoint takes no query
 * parameters — not even `?page=`. A picker that could only offer the first ten
 * people would silently refuse the eleventh, which is the opposite of what
 * pagination is for; the ceiling here is the number of staff accounts.
 */
export function useAgents() {
  return useQuery({
    queryKey: agentKeys.all(),
    queryFn: ({ signal }) => getAgents(signal),
  });
}
