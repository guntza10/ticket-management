import axios from "axios";

// Base URL of the Express API, and the only place VITE_API_URL is read. Every
// other reader imports API_URL, so a change to it cannot move half the app onto
// a different server — and the fallback below is what a fresh clone runs on.
export const API_URL: string =
  import.meta.env.VITE_API_URL ?? "http://localhost:3000";

// One axios instance for every call to our own API. `withCredentials` is the
// reason it exists: the API is cross-origin, so without it the browser sends no
// session cookie and the server answers 401 — and setting that per call is
// exactly the kind of thing that gets forgotten on one endpoint out of twenty.
// axios also rejects on 4xx/5xx (fetch resolves), so callers don't check status
// by hand, and it parses the JSON body into `data` for them.
export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
});

// A session that is gone — expired, or signed out in another tab — answers 401
// to everything. Without this, the page stays on screen and every click
// produces an error with no explanation, which reads as the app being broken
// rather than as being signed out.
//
// Better Auth already handles the half it can see: its session store refetches
// on window focus and nulls itself on a 401, so ProtectedRoute sends the
// person to /login on the next reload or tab switch. What it cannot see is
// *this* instance — calls to our own /api/users never pass through Better
// Auth, so nothing there learns that the server refused one. That gap is the
// only reason this exists.
//
// Note which 401 can actually arrive here today: every call through this
// instance goes to the admin-only /api/users, so a *deleted* user never reaches
// one — an agent's clicks produce 403, and an admin cannot be soft-deleted at
// all. An earlier version of this comment listed that case anyway. It becomes
// real with the tickets domain, which gives an agent endpoints of their own.
// `e2e/session-expiry.spec.ts` drives the reachable case in a browser.
api.interceptors.response.use(undefined, (error: unknown) => {
  // 401 only. An agent reaching an admin-only route gets 403, which has to
  // reach the caller untouched — it means "signed in, not allowed", and
  // redirecting to a login page would be the wrong answer to it.
  //
  const status = responseStatus(error);

  // Already there — the login page itself makes no calls through this instance
  // today, but a future one would otherwise reload in a loop.
  const elsewhere = window.location.pathname !== "/login";

  if (status === 401 && elsewhere) {
    // `replace`, so the back button does not return to a page that cannot
    // load. No signOut() call: this module cannot import the auth client
    // without a cycle — auth-client.ts reads API_URL from here, and ES imports
    // hoist, so it would evaluate createAuthClient before API_URL exists — and
    // a full page load rebuilds that store from nothing anyway.
    window.location.replace("/login");
  }

  // Rethrow regardless, or every caller's catch receives undefined and React
  // Query treats a failed request as a successful one with no data.
  return Promise.reject(error);
});

/**
 * The HTTP status our API answered with, or `null` if it never answered.
 *
 * **One decision, stated once: read `.response`, not `.status`.** A rejection
 * carrying no response at all is a different thing from one carrying a status
 * code — a dropped connection, and the `CanceledError` a request React Query
 * aborts on unmount rejects with, both arrive that way, and every caller here
 * treats "no answer" differently from "an answer we did not like".
 *
 * It became a function on 2026-11-22, when the detail page made it the third
 * copy: the interceptor above, `shouldRetryRequest` below, and `isMissingTicket`
 * in `pages/TicketDetailPage.tsx` each spelled the same expression with the same
 * reasoning written out beside it. Three copies of a rule that must change
 * together is this repo's own test for when repetition is worth removing. The
 * page keeps its own predicate — "400 and 404 both mean the URL names no
 * ticket" is that page's policy and no other page should inherit it; what it
 * stopped owning is how to read a status, and it no longer imports axios.
 *
 * The two forms in `features/users/components/` are deliberately left alone:
 * they ask `=== 409` inline, which is readable, and changing them is churn in a
 * file this work does not otherwise touch.
 */
export function responseStatus(error: unknown): number | null {
  return axios.isAxiosError(error) && error.response
    ? error.response.status
    : null;
}

const MAX_RETRIES = 3;

/**
 * What `main.tsx` hands React Query's `retry` option. The rule it states is
 * **a 4xx is an answer, not a failure.**
 *
 * React Query's default is `retry: 3` with exponential backoff starting at
 * 1000ms (its own docs: *"Queries that fail are silently retried 3 times, with
 * exponential backoff delay before capturing and displaying an error to the
 * UI"*). For a dropped connection or a 500 that is the right default — the next
 * attempt can genuinely succeed. For a 4xx it is the wrong one: the server read
 * the request, understood it and refused it, so the same request earns the same
 * refusal three more times while the page sits on a loading state. Four
 * requests, ~7 seconds, one unchanged answer.
 *
 * **Found on `/tickets/:id`, and it was never that page's fault.** That route is
 * the first in the app to put a value a person typed into a request path, so it
 * is the first that can legitimately 4xx: `/tickets/abc` is `400
 * invalid_params` and `/tickets/2000000000` is `404 ticket_not_found`, and both
 * held a skeleton on screen for seven seconds before the message arrived.
 * `/users` and `/tickets` have carried this default since they were written —
 * nothing reaching them could 4xx without something else already being wrong.
 *
 * **A spec depends on this and cannot say so itself:**
 * `e2e/ticket-detail.spec.ts`, *"says a ticket id that names no ticket is not
 * found"*, opens `/tickets/2000000000` and waits for the message. Without this
 * predicate the four requests above take ~7 seconds to produce it and
 * Playwright's assertion times out at 5 — measured 2026-11-22 while splitting
 * this work into commits, which is the only reason it was noticed. The failure
 * is a locator timeout, so it reads as a broken spec and points nowhere near
 * here; written down because somebody weighing this function as a small
 * optimisation would have no other way to learn what it holds up.
 *
 * A failure carrying **no response at all** falls through to the count, which
 * keeps the useful half of the default: a dropped connection, and the
 * `CanceledError` an aborted request rejects with. For a cancelled request this
 * answer is ignored either way — query-core checks its own `isRetryCancelled`
 * beside this predicate's verdict.
 *
 * **Why it lives in this file and not somewhere about React Query.** This
 * module is where every decision taken from *the status our own API answered*
 * is made: the interceptor above decides whether to redirect, this decides
 * whether to ask again, and both read that status through `responseStatus`
 * below — which is the evidence they are one subject rather than two things
 * sharing a file. (Being testable is also true, and is not a reason: every
 * file is testable, so it chooses no home. Written inline in `main.tsx` it
 * would have no test, because every component test builds its own
 * `QueryClient` with `retry: false`.)
 *
 * **Trigger to move: a second named query default** — a `staleTime` policy, or
 * a retry rule for mutations. At that point `lib/query-defaults.ts` holds the
 * set and imports the status reader, instead of this file growing into a bin
 * for anything to do with making a request.
 */
export function shouldRetryRequest(failureCount: number, error: unknown) {
  const status = responseStatus(error);

  if (status !== null && status >= 400 && status < 500) {
    return false;
  }

  return failureCount < MAX_RETRIES;
}
