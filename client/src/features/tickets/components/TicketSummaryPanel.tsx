import { Button } from "@/components/ui/button";
import type { SummaryTarget } from "../../../../../core/schemas/summaries.ts";
import { useSummarizeTicket } from "../api/summarize-ticket";

// Keyed by the union rather than built from it, so a third target fails to
// compile until somebody writes its words.
const SUMMARY_WORDS: Record<
  SummaryTarget,
  { action: string; heading: string; failure: string }
> = {
  message: {
    action: "Summarize message",
    heading: "Message summary",
    failure: "Could not summarize this message. Please try again.",
  },
  conversation: {
    action: "Summarize conversation",
    heading: "Conversation summary",
    failure: "Could not summarize this conversation. Please try again.",
  },
};

/**
 * A button that asks a model to summarize one part of a ticket, and the panel
 * its answer lands in.
 *
 * Each press is a fresh request and replaces what the panel holds; nothing is
 * stored, so there is nothing to invalidate and nothing to go stale.
 */
export default function TicketSummaryPanel({
  ticketId,
  target,
}: {
  ticketId: string;
  target: SummaryTarget;
}) {
  const { mutate, data, isPending, error } = useSummarizeTicket(
    ticketId,
    target,
  );
  const words = SUMMARY_WORDS[target];
  // "again" once there is a summary on screen, because the next press
  // replaces it rather than adding to it.
  const action = data ? `${words.action} again` : words.action;

  return (
    <div className="space-y-2">
      {/* `type="button"`: a button inside a form submits it by default, and
          each label names what it summarizes, because the page holds two of
          these. The button keeps its place while the request is unanswered,
          per the loading-state rule. */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => mutate()}
        disabled={isPending}
      >
        {isPending ? "Summarizing…" : action}
      </Button>

      {/* Under the button rather than in a dialog: there is a control to sit
          beneath, and a previous summary stays readable above it. */}
      {error && <p className="text-destructive text-sm">{words.failure}</p>}

      {data && (
        <div className="bg-muted rounded-md border p-3">
          <p className="text-muted-foreground text-xs">{words.heading}</p>
          {/* Plain text in a `<p>`, never `dangerouslySetInnerHTML`: React
              escapes it, and `whitespace-pre-wrap` keeps the model's line
              breaks, which are the only formatting a summary carries. */}
          <p className="mt-1 whitespace-pre-wrap text-sm">{data.summary}</p>
          {/* Which half was dropped, not just that something was: a cut
              message and a dropped reply leave the reader in different
              places. */}
          {data.messageTruncated && (
            <p className="text-muted-foreground mt-2 text-xs">
              The first message was too long to read whole, so its later part
              is left out.
            </p>
          )}
          {data.omittedReplies > 0 && (
            <p className="text-muted-foreground mt-2 text-xs">
              The {data.omittedReplies} oldest{" "}
              {data.omittedReplies === 1 ? "reply" : "replies"} did not fit, so
              the summary covers the rest of the thread.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
