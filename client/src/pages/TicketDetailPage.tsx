import { useLocation, useParams } from "react-router";
import { useTicket } from "@/features/tickets/api/get-ticket";
import ReplyForm from "@/features/tickets/components/ReplyForm";
import ReplyThread from "@/features/tickets/components/ReplyThread";
import TicketDetailCard from "@/features/tickets/components/TicketDetailCard";
import { ticketListLink } from "@/features/tickets/detail-link";
import BackLink from "@/components/BackLink";
import ErrorMessage from "@/components/ErrorMessage";
import NavBar from "@/components/NavBar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// One ticket: one query, and an arrangement of what came back.
//
// It reads `useTicket` and lays out four things — a back link, the error line,
// the ticket's card, and the conversation. **Three of them are components and
// the conversation is not**, which is the honest split rather than a tidy one:
// the first three each own something (a hook, a status mapping, a three-way
// switch between skeleton, nothing and card), and the conversation owns a
// `Card` and two children.
//
// None of the three is an *abstraction* — every prop below exists because this
// one caller holds that value, not because two callers wanted different
// behaviour. `ErrorMessage` is the exception and is shared with both list
// pages: `notFoundMessage` exists because a route with an id in its path can
// 4xx on a typo and a list cannot.
//
// No `role` on its route in `App.tsx`, same as `/tickets`: working tickets is
// what an agent is for.
export default function TicketDetailPage() {
  // The default is here for the type — `useParams` types every parameter
  // optional whatever route it was read in. What makes `""` harmless is
  // `enabled` inside `useTicket`, which owns that reasoning; read it there
  // rather than keeping a second copy of it here.
  //
  // An early `return` before the hook would read better and is not available:
  // a conditional hook call is a `react/rules-of-hooks` error.
  const { id = "" } = useParams();
  // Where the list was when somebody clicked a row — its sort, filters and
  // page, as a search string. `null` when this URL was opened cold, which
  // `ticketListLink` turns into a bare /tickets.
  const { state } = useLocation();
  const { data: ticket, isPending, error } = useTicket(id);

  return (
    <div className="min-h-screen bg-muted">
      <NavBar />
      <main className="mx-auto max-w-4xl p-6">
        <BackLink to={ticketListLink(state)}>Back to tickets</BackLink>
        <ErrorMessage error={error} notFoundMessage="Ticket not found." />
        <TicketDetailCard ticket={ticket} isPending={isPending} />
        {/* **The conversation, written out here rather than behind a component
            of its own.** It is a `Card` around the thread and the form and
            nothing else — no state, no branch of its own, one caller — so a
            file for it would be the same JSX somewhere less convenient. The
            decision that looked like its reason belongs to this page anyway:
            the thread needs the sender's name to attribute a customer's reply,
            so it cannot exist before the ticket does, which makes the second
            request a *sequential* one. That cost is visible here and would have
            been hidden one file away.

            `id` — not `String(ticket.id)` — because the thread reads its cache
            entry under that string and the reply mutation invalidates the same
            one. Two spellings of the same id (a `/tickets/007` URL) would leave
            a posted reply invisible until a reload. Passing one variable to both
            children at one call site is what makes that impossible. */}
        {ticket && (
          <Card className="mt-6">
            <CardHeader>
              {/* A `CardTitle` renders a div, not a heading. Left as it is: a
                  real <h2> here would be the only heading on the page, so a
                  screen reader's heading list would offer "Conversation" and
                  not the ticket's subject. */}
              <CardTitle>Conversation</CardTitle>
            </CardHeader>
            {/* The thread above the box, oldest first, so posting reads as
                adding to the bottom of what is already there. */}
            <CardContent className="space-y-6">
              <ReplyThread ticketId={id} senderName={ticket.senderName} />
              <div className="border-t pt-4">
                <ReplyForm ticketId={id} />
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
