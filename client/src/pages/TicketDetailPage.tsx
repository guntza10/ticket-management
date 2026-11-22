import { ArrowLeft } from "lucide-react";
import { Link, useLocation, useParams } from "react-router";
import { useTicket } from "@/features/tickets/api/get-ticket";
import CategoryBadge from "@/features/tickets/components/CategoryBadge";
import StatusBadge from "@/features/tickets/components/StatusBadge";
import TicketBody from "@/features/tickets/components/TicketBody";
import { ticketListLink } from "@/features/tickets/detail-link";
import { responseStatus } from "@/lib/api";
import NavBar from "@/components/NavBar";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Whether this failure means "the URL does not name a ticket".
 *
 * **400 and 404 deliberately read the same here, and the server is still right
 * to separate them.** `GET /api/tickets/:id` answers `400 invalid_params` to an
 * id it cannot parse as a positive integer and `404 ticket_not_found` to one it
 * parsed and found no row for — two different things for a caller that can fix
 * its request. The person who mistyped a URL is not that caller: both are the
 * same typo from where they sit, and `invalid_params` is not a sentence to show
 * anybody.
 *
 * It takes a name rather than sitting inline in the JSX because the name is the
 * claim: without it the branch reads as two status codes somebody happened to
 * group, and the next person adds a third.
 */
function isMissingTicket(error: unknown) {
  const status = responseStatus(error);
  return status === 400 || status === 404;
}

// One ticket. The first route in the app with a path parameter, and the first
// consumer anywhere of `bodyHtmlSanitized`.
//
// Read-only, like the list and for the same reason: nothing can change a ticket
// yet. No status control, no assign control — assignment is the next unit, and
// `updatedAt` is deliberately not in the endpoint's answer because no endpoint
// can make it differ from `createdAt`.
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
        <Link
          to={ticketListLink(state)}
          className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm"
        >
          <ArrowLeft className="size-4" />
          Back to tickets
        </Link>
        {/* Two messages, not one, because they are two different things to do
            about it. A missing ticket is the one a person can act on — the URL
            is wrong, go back to the list — while anything else is the server
            failing, and `error.message` is what the rest of the app shows for
            that. See `isMissingTicket` for why 400 joins 404.
            A 401 never reaches here: the interceptor in lib/api.ts has already
            sent the browser to /login. A 403 cannot happen; this route is not
            admin-only. */}
        {error && (
          <p className="text-destructive">
            {isMissingTicket(error) ? "Ticket not found." : error.message}
          </p>
        )}
        {isPending && (
          /* A skeleton rather than a spinner because the layout is known, and
             shaped like what arrives: one line of heading, two badges, three
             lines of metadata, a block of message. A skeleton whose shape does
             not match what replaces it is a spinner that also shifts the page. */
          <Card>
            <CardHeader>
              <Skeleton className="h-6 w-80" />
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex gap-2">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-5 w-28" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-4 w-64" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-52" />
              </div>
              <Skeleton className="h-24 w-full" />
            </CardContent>
          </Card>
        )}
        {ticket && (
          <Card>
            <CardHeader>
              {/* CardTitle renders a div rather than a heading — an app-wide
                  gap with its own row in the root CLAUDE.md. Left as it is on
                  purpose: fixing it on this one page would make the heading
                  structure inconsistent instead of correct. */}
              <CardTitle>{ticket.subject}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center gap-2">
                <StatusBadge status={ticket.status} />
                <CategoryBadge category={ticket.category} />
              </div>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">From</dt>
                  <dd>
                    {ticket.senderName}
                    <span className="text-muted-foreground">
                      {" "}
                      ({ticket.senderEmail})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Assigned to</dt>
                  {/* Every ticket is unassigned today: a complex one goes into
                      a shared pool any agent can pick up, and the endpoint that
                      assigns is the next unit. */}
                  <dd>{ticket.assignedTo?.name ?? "Unassigned"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Received</dt>
                  {/* toLocaleString, not toLocaleDateString as the list uses: a
                      list sorts by day, a single ticket is something somebody
                      wants the time of. */}
                  <dd>{new Date(ticket.createdAt).toLocaleString()}</dd>
                </div>
              </dl>
              <TicketBody ticket={ticket} />
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
