import { ArrowLeft } from "lucide-react";
import { Link, type To } from "react-router";

/**
 * A link back to where the reader came from, with the arrow and the spacing.
 *
 * **One caller today — `pages/TicketDetailPage.tsx` — so this is the weaker of
 * the two components promoted on 2026-11-27, and the asymmetry is worth stating
 * rather than smoothing over.** (A `BackToTicketsLink` wrapper in the tickets
 * feature held that call for one commit and was removed the same day, by the
 * user, for one fewer file; the page now reads `useLocation` and
 * `ticketListLink` itself.) `ErrorMessage` beside
 * it had three callers already written out; `ArrowLeft` appeared nowhere else in
 * `client/src` at all. By the rule in the root `CLAUDE.md` an abstraction waits
 * for the second caller, and by the rule in `client/CLAUDE.md` a file moves to
 * `components/` the day a second feature or page imports it. Neither condition
 * is met.
 *
 * **What makes it affordable anyway: there is almost nothing here to guess.**
 * The props are `to` and `children` — React Router's own `Link` API plus a
 * label — so the usual cost of a one-caller abstraction, an interface invented
 * from a single example and then wrong, has very little surface to be wrong on.
 * What it owns is the arrow, the size and the spacing, which is exactly the set
 * a second back link would have to match and could silently fail to.
 *
 * **The near trigger, which is already a row in the root `CLAUDE.md`'s Known
 * gaps:** the catch-all `*` route and its 404 page, which wants a way back and
 * has no feature to live in. A `/users` detail page is the other one.
 *
 * `to` is React Router's `To` rather than `string`, because that is what `Link`
 * accepts and narrowing it here would refuse a caller handing over a partial
 * path object for no reason of ours.
 */
export default function BackLink({
  to,
  children,
}: {
  to: To;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeft className="size-4" />
      {children}
    </Link>
  );
}
