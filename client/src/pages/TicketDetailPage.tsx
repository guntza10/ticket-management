import { ArrowLeft } from "lucide-react";
import { Link, useLocation, useParams } from "react-router";
import { useTicket } from "@/features/tickets/api/get-ticket";
import AssigneeSelect from "@/features/tickets/components/AssigneeSelect";
import CategoryBadge from "@/features/tickets/components/CategoryBadge";
import StatusBadge from "@/features/tickets/components/StatusBadge";
import {
  CategorySelect,
  StatusSelect,
} from "@/features/tickets/components/StatusAndCategorySelects";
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
/**
 * The two class strings the loading card and the loaded card **must** agree on.
 *
 * Hoisted out of the JSX on 2026-11-26 (`clean-code-reviewer`), and the reason
 * is this repo's own trigger from **Surveying for candidates** — *"two or more
 * places that must agree on a shape, with nothing enforcing it"*. The skeleton's
 * whole job is that nothing moves when the data arrives, so a column width
 * changed in one branch and forgotten in the other produces exactly the jump it
 * exists to prevent. The comment above the skeleton claimed it used "the same
 * grid"; it was the same only because two literals happened to match.
 *
 * Full class names, not built by concatenation, so Tailwind v4 still sees them
 * in the source and does not purge them.
 */
const FIELD_GRID = "grid gap-6 sm:grid-cols-[minmax(0,20rem)_16rem]";
const MESSAGE_BLOCK = "space-y-2 border-t pt-4";

function isMissingTicket(error: unknown) {
  const status = responseStatus(error);
  return status === 400 || status === 404;
}

// One ticket. The first route in the app with a path parameter, and the first
// consumer anywhere of `bodyHtmlSanitized`.
//
// **Three controls here write** — `StatusSelect`, `CategorySelect` and
// `AssigneeSelect`, all through `PATCH /api/tickets/:id` — which makes this the
// only page in the app that changes a ticket. Everything else about one stays
// read-only, and not for want of an endpoint: a subject and a body come from an
// email and the product has no reason to let anybody edit them.
//
// The page itself holds no mutation and knows nothing about the three writes.
// It reads one query and arranges what came back; each control owns its own
// `useUpdateTicket`, its own disabled state and its own failure message, which
// is what keeps three mutations' worth of state out of here. The cost of one
// hook call per control is that three failures are reported separately — which
// is the behaviour wanted, since they are three different writes.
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
             shaped like what arrives: one line of heading, two badges, two
             columns of fields — three lines on the left, three controls on the
             right — then the labelled message. A skeleton whose shape does not
             match what replaces it is a spinner that also shifts the page,
             which is why both branches read `FIELD_GRID` and `MESSAGE_BLOCK`
             rather than each spelling the same classes out. See those consts
             for why that stopped being a matter of remembering. */
          <Card>
            <CardHeader>
              <Skeleton className="h-6 w-80" />
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex gap-2">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-5 w-28" />
              </div>
              <div className={FIELD_GRID}>
                <div className="space-y-2">
                  <Skeleton className="h-4 w-64" />
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-4 w-52" />
                </div>
                {/* A label *and* a trigger per control, which is what actually
                    arrives — three bare blocks would leave this column shorter
                    than the loaded one and move the message up. `h-8` is
                    `SelectTrigger`'s own height at its default size
                    (`data-[size=default]:h-8` in `ui/select.tsx`), read from
                    there rather than guessed. */}
                <div className="space-y-3">
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="space-y-1">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-8 w-full" />
                    </div>
                  ))}
                </div>
              </div>
              <div className={MESSAGE_BLOCK}>
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-24 w-full" />
              </div>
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
              {/* **Two lists side by side, split by who writes them.** The
                  left one is what nobody here can change — the sender came off
                  an email and the two timestamps are the database's. The right
                  one is every field staff decide, and all three of them write
                  through the same `PATCH /api/tickets/:id`.

                  They were one `sm:grid-cols-2` list until 2026-11-26, which
                  filled row by row and so dealt the six fields out as
                  From/Status, Category/Assigned to, Received/Last updated —
                  three rows each mixing a fact with a control, and no column
                  that meant anything. Two lists is also the honest markup: a
                  `<dl>` is a set of term/value pairs, and these are two sets.

                  `content-start` on both, or the shorter list stretches its
                  rows to match the taller one and the labels stop lining up.
                  The controls column is a fixed `16rem` rather than half the
                  card, because a dropdown that wide reads as an input somebody
                  types into.

                  **The left track is `minmax(0, 20rem)` and not `1fr`, which
                  is the whole difference between these two sitting beside each
                  other and sitting at opposite ends of the card.** `1fr` takes
                  every pixel the controls do not, so on a `max-w-4xl` card it
                  grew to about 520px around text that needs roughly 320 — and
                  the leftover appeared as a gulf *between* the two lists rather
                  than as margin after them. Fixed at `20rem` the spare width
                  lands at the right edge, where it reads as the card being
                  wider than its contents. `minmax(0, …)` rather than a bare
                  `20rem` so the track may still shrink: at the `sm` breakpoint
                  itself `20rem + 16rem + gap` is wider than the card. */}
              <div className={FIELD_GRID}>
                <dl className="grid content-start gap-2 text-sm">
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
                    <dt className="text-muted-foreground">Received</dt>
                    {/* toLocaleString, not toLocaleDateString as the list uses:
                        a list sorts by day, a single ticket is something
                        somebody wants the time of. */}
                    <dd>{new Date(ticket.createdAt).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Last updated</dt>
                    {/* Worth showing only because something can now change a
                        ticket: until assignment existed this equalled Received
                        on every row, and the endpoint deliberately did not send
                        it. `@updatedAt` in schema.prisma is what moves it. */}
                    <dd>{new Date(ticket.updatedAt).toLocaleString()}</dd>
                  </div>
                </dl>
                {/* Each of the three renders its own <dt>/<dd> pair — unlike
                    the three plain ones beside them — so the visible word can
                    be a real <label htmlFor> for the dropdown rather than a
                    <dt> with an sr-only copy of the same words next to it. The
                    reasoning is in the components.

                    Status and Category repeat what the two badges above already
                    say, which is a cost taken on purpose: the badges are what
                    the row in the list looks like and are worth keeping where
                    the eye lands, while a dropdown is what the hand reaches for.
                    The two cannot disagree — both read the same `ticket`. */}
                <dl className="grid content-start gap-3 text-sm">
                  <StatusSelect ticket={ticket} />
                  <CategorySelect ticket={ticket} />
                  <AssigneeSelect ticket={ticket} />
                </dl>
              </div>
              {/* **The body gets a label, because a wall of someone else's
                  prose under nothing at all does not say what it is.** The rule
                  above it is doing the same work: it separates the message from
                  the fields describing it.

                  **Deliberately a `<p>` and not an `<h2>`.** `CardTitle`
                  renders a `div`, so a heading here would be the *only* heading
                  on the page — a screen reader's heading list would offer
                  "Message" and not the ticket's subject, which is worse than
                  offering nothing. It becomes an `<h2>` on the day the
                  `CardTitle` row in the root CLAUDE.md's Known gaps is taken.

                  It also happens to be the first half of a remedy recorded in
                  that same table: a body that can fill its own card may still
                  pass itself off as app chrome, and a label *outside* the
                  contained element is something nothing inside can paint over.
                  The half still owed there is naming the sender beside it. */}
              <div className={MESSAGE_BLOCK}>
                <p className="text-muted-foreground text-sm">Message</p>
                <TicketBody ticket={ticket} />
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
