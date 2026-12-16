import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { TicketDetail } from "../api/get-ticket";
import AssigneeSelect from "./AssigneeSelect";
import CategoryBadge from "./CategoryBadge";
import StatusBadge from "./StatusBadge";
import { CategorySelect, StatusSelect } from "./StatusAndCategorySelects";
import TicketBody from "./TicketBody";
import TicketSummaryPanel from "./TicketSummaryPanel";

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
 *
 * **Consts are half the answer and co-location is the other half** — which is
 * why both branches live in this file rather than in a `TicketDetailSkeleton.tsx`
 * beside it. A const stops the classes drifting; it does nothing about a row
 * added to one branch and not the other. See **A page's job** in the root
 * `CLAUDE.md`: two pieces that must agree on a shape go in one file, with a test
 * asserting the agreement. `UsersTable` is the worked example.
 */
const FIELD_GRID = "grid gap-6 sm:grid-cols-[minmax(0,20rem)_16rem]";
const MESSAGE_BLOCK = "space-y-2 border-t pt-4";

/**
 * One ticket: its facts, the three controls that change it, and its message —
 * or the skeleton that stands in for all of that.
 *
 * **Both branches are here on purpose.** They have to produce the same shape or
 * the skeleton becomes a spinner that also shifts the page, and nothing but
 * reading them side by side enforces that. Splitting them into two files would
 * put the agreement across a boundary with nothing saying when it broke, which
 * is worse than leaving both inline in the page — the rule is in the root
 * `CLAUDE.md` under **A page's job**.
 *
 * **Three controls here write**, all through `PATCH /api/tickets/:id`, which
 * makes this the only thing in the app that changes a ticket. This component
 * holds no mutation and knows nothing about the three writes: each control owns
 * its own `useUpdateTicket`, its own disabled state and its own failure
 * message. The cost is that three failures are reported separately — which is
 * the behaviour wanted, since they are three different writes.
 *
 * It takes `ticket` and `isPending` as props, the shape `UsersTable` uses, and
 * for the same two reasons: the page shows `error` above it so it has to call
 * the hook anyway, and props are what let every branch be reached from a test
 * with no faked request.
 */
export default function TicketDetailCard({
  ticket,
  isPending,
}: {
  ticket: TicketDetail | undefined;
  isPending: boolean;
}) {
  if (isPending) {
    // A skeleton rather than a spinner because the layout is known, and shaped
    // like what arrives: one line of heading, two badges, two columns of fields
    // — three lines on the left, three controls on the right — then the
    // labelled message.
    return (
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
                arrives — three bare blocks would leave this column shorter than
                the loaded one and move the message up. `h-8` is
                `SelectTrigger`'s own height at its default size
                (`data-[size=default]:h-8` in `ui/select.tsx`), read from there
                rather than guessed. */}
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
            <Skeleton className="h-24 w-full rounded-md" />
            {/* The summarize button, at `size="sm"`'s height. */}
            <Skeleton className="h-7 w-44" />
          </div>
        </CardContent>
      </Card>
    );
  }

  // Neither loading nor loaded: the request failed, and the page says so above
  // this card. Nothing here, rather than a card still holding the previous
  // ticket, which would read as a ticket that is fine with a message over it.
  if (!ticket) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        {/* CardTitle renders a div rather than a heading — an app-wide gap with
            its own row in the root CLAUDE.md. Left as it is on purpose: fixing
            it on this one page would make the heading structure inconsistent
            instead of correct. */}
        <CardTitle>{ticket.subject}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center gap-2">
          <StatusBadge status={ticket.status} />
          <CategoryBadge category={ticket.category} />
        </div>
        {/* **Two lists side by side, split by who writes them.** The left one is
            what nobody here can change — the sender came off an email and the
            two timestamps are the database's. The right one is every field
            staff decide, and all three of them write through the same
            `PATCH /api/tickets/:id`.

            They were one `sm:grid-cols-2` list until 2026-11-26, which filled
            row by row and so dealt the six fields out as From/Status,
            Category/Assigned to, Received/Last updated — three rows each mixing
            a fact with a control, and no column that meant anything. Two lists
            is also the honest markup: a `<dl>` is a set of term/value pairs,
            and these are two sets.

            `content-start` on both, or the shorter list stretches its rows to
            match the taller one and the labels stop lining up. The controls
            column is a fixed `16rem` rather than half the card, because a
            dropdown that wide reads as an input somebody types into.

            **The left track is `minmax(0, 20rem)` and not `1fr`, which is the
            whole difference between these two sitting beside each other and
            sitting at opposite ends of the card.** `1fr` takes every pixel the
            controls do not, so on a `max-w-4xl` card it grew to about 520px
            around text that needs roughly 320 — and the leftover appeared as a
            gulf *between* the two lists rather than as margin after them. Fixed
            at `20rem` the spare width lands at the right edge, where it reads as
            the card being wider than its contents. `minmax(0, …)` rather than a
            bare `20rem` so the track may still shrink: at the `sm` breakpoint
            itself `20rem + 16rem + gap` is wider than the card.

            **Neither `<dl>` is its own component**, and that is the five
            questions answered rather than an omission: both are markup with no
            state, no branches and one caller, so they score no on every one of
            them — and they are *parts of this card* rather than things of their
            own. The page-level rule that put this component here stops at the
            page; see the two limits recorded under **A page's job**. */}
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
              {/* toLocaleString, not toLocaleDateString as the list uses: a
                  list sorts by day, a single ticket is something somebody wants
                  the time of. */}
              <dd>{new Date(ticket.createdAt).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Last updated</dt>
              {/* Worth showing only because something can now change a ticket:
                  until assignment existed this equalled Received on every row,
                  and the endpoint deliberately did not send it. `@updatedAt` in
                  schema.prisma is what moves it — and **posting a reply does
                  not**, which is measured and recorded in Known gaps. */}
              <dd>{new Date(ticket.updatedAt).toLocaleString()}</dd>
            </div>
          </dl>
          {/* Each of the three renders its own <dt>/<dd> pair — unlike the three
              plain ones beside them — so the visible word can be a real
              <label htmlFor> for the dropdown rather than a <dt> with an
              sr-only copy of the same words next to it. The reasoning is in the
              components.

              Status and Category repeat what the two badges above already say,
              which is a cost taken on purpose: the badges are what the row in
              the list looks like and are worth keeping where the eye lands,
              while a dropdown is what the hand reaches for. The two cannot
              disagree — both read the same `ticket`. */}
          <dl className="grid content-start gap-3 text-sm">
            <StatusSelect ticket={ticket} />
            <CategorySelect ticket={ticket} />
            <AssigneeSelect ticket={ticket} />
          </dl>
        </div>
        {/* **The body gets a label, because a wall of someone else's prose under
            nothing at all does not say what it is.** The rule above it is doing
            the same work: it separates the message from the fields describing
            it.

            **Deliberately a `<p>` and not an `<h2>`.** `CardTitle` renders a
            `div`, so a heading here would be the *only* heading on the page — a
            screen reader's heading list would offer "Message" and not the
            ticket's subject, which is worse than offering nothing. It becomes an
            `<h2>` on the day the `CardTitle` row in the root CLAUDE.md's Known
            gaps is taken.

            It also happens to be the first half of a remedy recorded in that
            same table: a body that can fill its own card may still pass itself
            off as app chrome, and a label *outside* the contained element is
            something nothing inside can paint over. The half still owed there is
            naming the sender beside it. */}
        <div className={MESSAGE_BLOCK}>
          <p className="text-muted-foreground text-sm">Message</p>
          {/* A tinted, bordered box so the customer's own markup reads as
              quoted mail rather than as part of the app around it. */}
          <div className="bg-muted/50 rounded-md border p-4">
            <TicketBody ticket={ticket} />
          </div>
          {/* This card holds no URL id, and the request below is keyed by
              nothing, so either spelling of the id reaches the same row. */}
          <TicketSummaryPanel ticketId={String(ticket.id)} target="message" />
        </div>
      </CardContent>
    </Card>
  );
}
