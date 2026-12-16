import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import { useReplies, type Reply, type SenderType } from "../api/get-replies";
import TicketSummaryPanel from "./TicketSummaryPanel";
import { senderTypeLabel } from "../labels";

/**
 * Who a line is from, or `null` when nobody wrote it: a customer's name comes
 * off the ticket, and a `system` reply has no writer to name at all.
 *
 * Early returns rather than a ternary chain, because each case narrows `reply`
 * differently — the union in `api/get-replies.ts` is what makes
 * `reply.author.name` legal on the first branch only.
 */
function writerName(reply: Reply, customerName: string) {
  if (reply.senderType === "agent") return reply.author.name;
  if (reply.senderType === "customer") return customerName;
  return null;
}

// A rule down each reply's left edge, coloured by who wrote it. `system` takes
// the AI tone the ticket list uses for the worker's statuses.
const SENDER_EDGE: Record<SenderType, string> = {
  customer: "border-muted-foreground/40",
  agent: "border-primary",
  system: "border-tone-ai",
};

/**
 * One message on the thread.
 *
 * **A local, non-exported component rather than its own file**, which is the
 * third time this repo has reached for that — `FilterSelect` inside
 * `TicketsFilters.tsx` (2026-11-19) and `TicketFieldSelect` inside
 * `StatusAndCategorySelects.tsx` (2026-11-26) are the other two, so it is a
 * settled pattern now rather than a pattern of one.
 *
 * Scored against the five questions in the root `CLAUDE.md`: it mirrors one
 * record, which is React's own criterion and the heaviest question for this kind
 * of component (Q1 yes); it owns the `senderType` branch, which decides *both*
 * the name shown and how the block is drawn, and reading `author` for a customer
 * reply is the specific mistake — made a `tsc` error by the discriminated union
 * in `api/get-replies.ts` (Q2 a weak yes); a test aims at both cases, though it
 * can reach them through a one-element array, which is the price
 * `TicketsTableRow` and `UsersTableRow` were *retired* to pay (Q3 yes, cheaply
 * either way); nothing else calls it (Q4 no, and for a data-shaped component
 * that counts for little); and it is twelve lines, so Q5 is a no.
 *
 * So the five questions say a unit should exist, and nothing says it has to be a
 * file. The test that actually decides it here is the one that always does —
 * **must the copies change together?** The agent line and the customer line are
 * two renderings of one thing: a change to the spacing, to how the timestamp
 * reads, to how the name is shown is wanted on both at once.
 *
 * **Trigger for promoting it to its own file: a second caller.** Phase 5's
 * AI-suggested reply, rendered in this same block shape, is the likely one.
 */
function ReplyItem({
  reply,
  customerName,
}: {
  reply: Reply;
  customerName: string;
}) {
  const name = writerName(reply, customerName);
  const side = senderTypeLabel[reply.senderType];

  return (
    <div className={cn("border-l-2 pl-3", SENDER_EDGE[reply.senderType])}>
      <p className="text-muted-foreground text-xs">
        {name === null ? side : `${name} · ${side}`} ·{" "}
        {new Date(reply.createdAt).toLocaleString()}
      </p>
      {/* `whitespace-pre-wrap` for the reason `TicketBody`'s plain-text
          fallback has it: the paragraphs somebody typed are the only
          formatting a reply carries, since Reply has no HTML column. React
          escapes the text, so there is nothing to sanitise here — which is
          most of what the plain-text decision bought. */}
      <p className="mt-1 whitespace-pre-wrap text-sm">{reply.body}</p>
    </div>
  );
}

/**
 * A ticket's conversation, oldest first.
 *
 * **It owns the query**, unlike `TicketsTable` which takes its rows as props.
 * The reason is the one the survey table in the root `CLAUDE.md` names: three or
 * more render states branching inside a page belong to the thing being
 * rendered, and this has four. The page is left reading one query and arranging
 * what came back.
 *
 * **`ticketId` is the string the page read out of `useParams`, and it has to be
 * the same value `ReplyForm` is given.** They are two different components
 * reading and writing one cache entry: this one reads
 * `ticketKeys.replies(ticketId)` and `useCreateReply` invalidates it, so a
 * disagreement about the spelling — `"007"` here against `"7"` there — would
 * leave a posted reply invisible until a reload. What enforces it is that
 * `TicketDetailPage` passes **one variable** to both, at one call site; there is
 * nothing else to keep in step, and deriving the id from `ticket.id` in one of
 * them is exactly how that would break.
 *
 * `senderName` comes as a prop rather than from a `useTicket` call of its own:
 * the page already holds the ticket, and a second query here would give this
 * component a second pending state to reason about for one string. It is
 * non-optional because the page only mounts the conversation inside its
 * `ticket &&` branch.
 */
export default function ReplyThread({
  ticketId,
  senderName,
}: {
  ticketId: string;
  senderName: string;
}) {
  const { data: replies, isPending, error } = useReplies(ticketId);

  // Above the rows, the way the page reports the ticket's own failure. No 404
  // branch: the thread only mounts once the ticket has loaded, so "no such
  // ticket" was answered one card up. A 401 never arrives — the interceptor in
  // lib/api.ts has already sent the browser to /login.
  if (error) {
    return (
      <p className="text-destructive text-sm">
        Could not load the conversation.
      </p>
    );
  }

  // Two blocks shaped like two replies. **Deliberately not the same height as
  // whatever arrives** — a thread has no fixed length, so this is the one place
  // in the app where the "match the real thing" rule is not available to
  // follow.
  if (isPending) {
    return (
      <div className="space-y-4">
        {[0, 1].map((row) => (
          <div key={row} className="space-y-1 border-l-2 border-transparent pl-3">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
      </div>
    );
  }

  // Not an error and not a skeleton: a ticket nobody has answered yet is the
  // ordinary state of every ticket the webhook creates.
  if (replies.length === 0) {
    return <p className="text-muted-foreground text-sm">No replies yet.</p>;
  }

  // An `<ol>` rather than a `<div>`: the thread is an ordered sequence and the
  // server guarantees the order (`createdAt asc, id asc`), so the markup says
  // so. The client sorts nothing, here as everywhere else in this feature.
  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        {replies.map((reply) => (
          <li key={reply.id}>
            <ReplyItem reply={reply} customerName={senderName} />
          </li>
        ))}
      </ol>
      {/* In this branch only, so the button is offered exactly when there are
          replies for it to read. The route refuses a thread with none. */}
      <TicketSummaryPanel ticketId={ticketId} target="conversation" />
    </div>
  );
}
