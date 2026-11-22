import { AxiosError } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, shouldRetryRequest } from "@/lib/api";
import { axiosErrorWithStatus } from "@/test/axios-error";

// The interceptor is the one piece of the signed-out story Better Auth cannot
// see: calls to our own API never pass through its client, so nothing there
// learns that the server refused one. These two tests are the whole contract —
// 401 leaves, everything else is handed back untouched.
//
// Driven through the instance's `adapter` rather than by reaching into
// `api.interceptors.handlers`: the adapter is the public seam, and going
// through it means the interceptor is exercised exactly as a real response
// would exercise it.
function answerWith(status: number) {
  api.defaults.adapter = () => Promise.reject(axiosErrorWithStatus(status));
}

function onPage(pathname: string) {
  const replace = vi.fn();
  vi.stubGlobal("location", { pathname, replace });
  return replace;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete api.defaults.adapter;
});

describe("the api instance", () => {
  it("sends the browser to the login page when the server says 401", async () => {
    const replace = onPage("/users");
    answerWith(401);

    // Still rejects: a caller that was waiting on this must not be handed a
    // resolved promise with no data, which is what swallowing the error here
    // would do to React Query.
    await expect(api.get("/api/users")).rejects.toThrow();

    expect(replace).toHaveBeenCalledWith("/login");
  });

  it("leaves a 403 alone", async () => {
    const replace = onPage("/users");
    answerWith(403);

    await expect(api.get("/api/users")).rejects.toThrow();

    // An agent reaching an admin-only route gets this. It means "signed in,
    // not allowed" — sending them to a login page would answer a question
    // nobody asked, and would bounce straight back off ProtectedRoute, which
    // can see they are signed in.
    //
    // This spec is the only thing that catches it, which was measured rather
    // than assumed: widening the interceptor to `401 || 403` leaves all 89 E2E
    // specs green. The API-level ones use Playwright's `request` fixture, so
    // they never travel through this axios instance at all, and
    // `route-protection.spec.ts` — which an earlier version of this comment
    // claimed depended on the 403 — never produces one, because
    // `ProtectedRoute` sends an agent off /users before UsersPage mounts and
    // `useUsers` can fire.
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not reload the login page it is already on", async () => {
    const replace = onPage("/login");
    answerWith(401);

    await expect(api.get("/api/users")).rejects.toThrow();

    expect(replace).not.toHaveBeenCalled();
  });
});

// The other half of this module, and it is a plain function rather than an
// interceptor: `main.tsx` hands it to React Query as the `retry` option. It is
// tested here rather than through a rendered page because every component test
// builds its own QueryClient with `retry: false` — the app's own client is the
// one thing no test renders.
//
// The `failureCount` React Query passes starts at 0 for the first retry
// decision, which is why the 4xx cases ask at 0: the question is whether to
// retry *at all*, not whether a cap has been reached.
describe("shouldRetryRequest", () => {
  it("does not retry a request the server refused", () => {
    // Both reachable from /tickets/:id, which is the route that found this:
    // 400 for an id the server cannot parse, 404 for one it parsed and found
    // no row for. The server gives the same answer to the same request every
    // time, so three more attempts buy ~7 seconds of skeleton and nothing else.
    expect(shouldRetryRequest(0, axiosErrorWithStatus(400))).toBe(false);
    expect(shouldRetryRequest(0, axiosErrorWithStatus(404))).toBe(false);
  });

  it("does not retry a 403 either, though the page keeps it", () => {
    // Worth its own case because 403 is the one 4xx the app deliberately hands
    // back untouched (see the interceptor above). "Show it to the caller" and
    // "ask again three times" are different decisions, and this is the second.
    expect(shouldRetryRequest(0, axiosErrorWithStatus(403))).toBe(false);
  });

  it("retries a server error up to three times and then stops", () => {
    // A 500 is the case the default exists for: the next attempt can genuinely
    // succeed. Asserted at the boundary on both sides rather than at one point,
    // so lowering or raising MAX_RETRIES turns this red.
    expect(shouldRetryRequest(0, axiosErrorWithStatus(500))).toBe(true);
    expect(shouldRetryRequest(2, axiosErrorWithStatus(500))).toBe(true);
    expect(shouldRetryRequest(3, axiosErrorWithStatus(500))).toBe(false);
  });

  it("retries a failure that never carried a response", () => {
    // A dropped connection and the CanceledError an aborted request rejects
    // with both arrive with no `.response` at all, which is why the predicate
    // reads that rather than `.status`. A non-axios rejection reaches the same
    // branch by the other short-circuit.
    expect(shouldRetryRequest(0, new AxiosError("Network Error"))).toBe(true);
    expect(shouldRetryRequest(0, new Error("boom"))).toBe(true);
  });
});
