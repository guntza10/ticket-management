import { cn } from "cn";
import { responseStatus } from "@/lib/api";

/**
 * Whether a failure means "the URL does not name a thing that exists".
 *
 * **400 and 404 deliberately read the same, and a server is still right to
 * separate them.** `GET /api/tickets/:id` answers `400 invalid_params` to an id
 * it cannot parse as a positive integer and `404 ticket_not_found` to one it
 * parsed and found no row for — two different things for a caller that can fix
 * its request. The person who mistyped a URL is not that caller: both are the
 * same typo from where they sit, and `invalid_params` is not a sentence to show
 * anybody.
 *
 * It takes a name rather than sitting inline in the JSX because the name is the
 * claim: without it the branch reads as two status codes somebody happened to
 * group, and the next person adds a third.
 */
function isMissingResource(error: unknown) {
  const status = responseStatus(error);
  return status === 400 || status === 404;
}

/**
 * Why something could not be loaded, or nothing.
 *
 * **Three callers, and they are what made this shared rather than a guess**
 * (2026-11-27). `UsersPage` and `TicketsPage` each had
 * `{error && <p className="text-destructive mb-4">{error.message}</p>}` written
 * out, and the ticket detail page had the same line plus the not-found mapping
 * above. The repo's **Surveying for candidates** trigger — *"two or more places
 * that must agree on a shape, with nothing enforcing it"* — had been firing on
 * those two pages since the ticket list shipped and nobody looked.
 *
 * **`notFoundMessage` is the prop that makes this an abstraction rather than an
 * extraction**, by the test in the root `CLAUDE.md`: it exists only because its
 * callers disagree. A detail route puts a person's typo in the request path, so
 * it can legitimately 4xx and wants a sentence for that; a list route cannot,
 * so passing one there would describe a state it has no way to reach. Left out,
 * every failure reads as the server failing, which for a list is the truth.
 *
 * **It renders nothing when handed no error, so no caller writes a condition** —
 * the same shape `FieldError` has, and it is what removed the `{error && …}`
 * branch from both list pages.
 *
 * `className` is the caller's, because *where* the line sits is genuinely theirs:
 * both lists put it inside a `CardContent` above a table and want `mb-4`, while
 * the detail page puts it above the card and wants none. What it *says* is this
 * component's. That split is why there is a `className` here and not in
 * `ErrorDialog`, which is a portal and has no position to argue about.
 *
 * **Not a replacement for `ErrorDialog`.** That one is for a failure with no
 * control to sit under — a rejected sign-in, a refused sign-out — and it
 * interrupts. This is a line in the layout, for a read that did not come back.
 */
export default function ErrorMessage({
  error,
  notFoundMessage,
  className,
}: {
  error: Error | null;
  notFoundMessage?: string;
  className?: string;
}) {
  if (!error) {
    return null;
  }

  // A 401 never reaches here: the interceptor in `lib/api.ts` has already sent
  // the browser to /login. A 403 reaches the caller untouched, which is why
  // `error.message` is the fallback rather than a sentence invented here.
  const message =
    notFoundMessage && isMissingResource(error)
      ? notFoundMessage
      : error.message;

  return <p className={cn("text-destructive", className)}>{message}</p>;
}
