import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ticketKeys } from "./query-key";

/**
 * Which side of the conversation wrote a reply.
 *
 * **Hand-written here rather than imported from `core/`**, unlike
 * `TicketStatus` and `TicketCategory` in `get-tickets.ts`. The rule that moved
 * those two is a real reader on each side of the wire, and this enum has none:
 * the server writes the literals and never accepts one, because
 * `createReplySchema` leaves `senderType` out and zod strips it. So there is
 * nothing for a shared schema to validate, and no control offers the list as a
 * value. Nothing links it to `schema.prisma` either — the same recorded gap the
 * other two carry.
 */
export type SenderType = "agent" | "customer" | "system";

/**
 * One reply on a ticket's thread.
 *
 * **A discriminated union on `senderType`, so "an agent reply with no author"
 * is unspellable here.** The server's `REPLY_FIELDS` cannot express the pair —
 * `author` is nullable in Prisma because a customer reply needs it to be — so
 * without this the thread would carry an `author?.name ?? "…"` fallback for a
 * state that cannot happen. Same technique as `TicketDetail` deliberately not
 * carrying `bodyHtml`: make the mistake impossible to write rather than merely
 * forbidden.
 *
 * Nothing enforces that the server agrees. `e2e/tickets-api-replies.spec.ts`
 * asserts it in both directions — an object for an agent reply, `null` for a
 * customer one.
 *
 * **`author` carries a name and no id**, unlike `TicketDetail.assignedTo`: a
 * dropdown submits an id, a line in a thread has nothing to submit.
 */
export type Reply = { id: number; body: string; createdAt: string } & (
  | { senderType: "agent"; author: { name: string } }
  | { senderType: "customer"; author: null }
  // The auto-resolve worker's reply. It carries no author for a different
  // reason than a customer's does — not "this person has no row" but "no person
  // wrote this" — and keeping it as its own member is what let the agent branch
  // above stay exact. The alternative, writing these as `agent` with a null
  // author, would have widened that member until `author?.name ?? "Agent"` is
  // spellable again, which is the fallback this union exists to forbid. The
  // reasoning for the enum member itself is on `SenderType` in `schema.prisma`.
  | { senderType: "system"; author: null }
);

type RepliesResponse = {
  replies: Reply[];
};

async function getReplies(signal: AbortSignal, id: string): Promise<Reply[]> {
  // `encodeURIComponent` for the reason `get-ticket.ts` gives: `useParams`
  // hands back the decoded segment, so an id spelled `..` or `1/2` would
  // otherwise be pasted in as path structure.
  const { data } = await api.get<RepliesResponse>(
    `/api/tickets/${encodeURIComponent(id)}/replies`,
    { signal },
  );

  return data.replies;
}

/**
 * The thread of one ticket, oldest first.
 *
 * **Its own query rather than a field on `useTicket`**, which is what gives the
 * thread its own pending and error state: the detail card can render while the
 * replies are still in flight, and a thread the server could not answer leaves
 * the ticket on screen. The cost is a second round trip, and — because the
 * thread is only mounted inside the page's `ticket &&` branch — a *sequential*
 * one. See `ReplyThread.tsx` for why it is mounted there.
 *
 * `enabled` is the same guard `useTicket` carries, and for the same reason: the
 * page's `useParams` default is `""`, which must not become a request for
 * `/api/tickets//replies`.
 */
export function useReplies(id: string) {
  return useQuery({
    queryKey: ticketKeys.replies(id),
    queryFn: ({ signal }) => getReplies(signal, id),
    enabled: id !== "",
  });
}
