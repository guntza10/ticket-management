import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ticketKeys } from "./query-key";

// The same guard as `features/users/api/query-key.test.ts`, and here it is
// entirely forward-looking: nothing writes a ticket from the UI yet, so no
// mutation invalidates anything. That is exactly why it is worth having now —
// the first mutation to arrive will call `ticketKeys.all()` and trust that it
// reaches the list, and this is what makes that true rather than hoped.
//
// Three entries in one test on purpose: the list key carries the sort and the
// page, so a mutation has to reach **every** combination of them, not whichever
// one happens to be on screen. The second page matters as much as the second
// sort — a ticket edited from page 3 has to invalidate page 1 too, since the
// row may well have moved there.
describe("ticketKeys", () => {
  it("puts every sorted and paged list underneath the key a mutation would invalidate", async () => {
    const newestFirst = {
      sortBy: "createdAt",
      sortOrder: "desc",
      page: 1,
    } as const;
    const bySubject = { sortBy: "subject", sortOrder: "asc", page: 1 } as const;
    const thirdPage = { ...newestFirst, page: 3 } as const;

    const queryClient = new QueryClient();
    queryClient.setQueryData(ticketKeys.list(newestFirst), []);
    queryClient.setQueryData(ticketKeys.list(bySubject), []);
    queryClient.setQueryData(ticketKeys.list(thirdPage), []);

    await queryClient.invalidateQueries({ queryKey: ticketKeys.all() });

    expect(
      queryClient.getQueryState(ticketKeys.list(newestFirst))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(ticketKeys.list(bySubject))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(ticketKeys.list(thirdPage))?.isInvalidated,
    ).toBe(true);
  });

  // `detail` arrived on 2026-11-22 and it is the first key here that is not a
  // list. The prefix relationship is the whole mechanism: a mutation that
  // resolves a ticket will invalidate `all()` and has to reach both the list
  // the row is on *and* the page showing that ticket. Nothing but this
  // asserts it — making `detail()` stop spreading `all()` is a one-line edit
  // that `tsc` and every other spec accept.
  it("puts a ticket's own page underneath that key too", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(ticketKeys.detail("427"), {});

    await queryClient.invalidateQueries({ queryKey: ticketKeys.all() });

    expect(
      queryClient.getQueryState(ticketKeys.detail("427"))?.isInvalidated,
    ).toBe(true);
  });

  // The other half, and it is the reason the `"list"` segment was written in a
  // week early: without it a list key and a detail key are both two elements
  // long, so invalidating the lists alone would take the detail with it. Asked
  // the way a mutation would ask — `invalidateQueries` with the list prefix,
  // not by comparing arrays — because the rule under test is React Query's
  // prefix matching rather than ours.
  it("leaves a ticket's own page alone when only the lists are invalidated", async () => {
    const listQuery = {
      sortBy: "createdAt",
      sortOrder: "desc",
      page: 1,
    } as const;

    const queryClient = new QueryClient();
    queryClient.setQueryData(ticketKeys.list(listQuery), []);
    queryClient.setQueryData(ticketKeys.detail("427"), {});

    await queryClient.invalidateQueries({
      queryKey: [...ticketKeys.all(), "list"],
    });

    expect(
      queryClient.getQueryState(ticketKeys.list(listQuery))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(ticketKeys.detail("427"))?.isInvalidated,
    ).toBe(false);
  });
  /**
   * **The thread is a third class of key, and a mutation on the ticket reaches
   * it.** `useUpdateTicket` invalidates `all()`, which has to clear the thread
   * too — not because posting a reply does (it invalidates the narrower key
   * instead), but because a status change could one day mean something to the
   * conversation and `all()` is the key that promises to reach everything.
   */
  it("puts a ticket's thread underneath that key too", async () => {
    const queryClient = new QueryClient();

    queryClient.setQueryData(ticketKeys.replies("427"), []);

    await queryClient.invalidateQueries({ queryKey: ticketKeys.all() });

    expect(
      queryClient.getQueryState(ticketKeys.replies("427"))?.isInvalidated,
    ).toBe(true);
  });

  /**
   * **The case that makes `useCreateReply` safe.** That hook invalidates
   * `replies(id)` rather than `all()`, deliberately: posting a reply writes no
   * column on the `ticket` row, so refetching the lists and the detail would be
   * asking for data that provably did not change. What has to be true for that
   * to be correct is that the narrow key reaches the thread and nothing else.
   */
  it("leaves the lists and a ticket's own page alone when only its thread is invalidated", async () => {
    const listQuery = {
      sortBy: "createdAt",
      sortOrder: "desc",
      page: 1,
    } as const;
    const queryClient = new QueryClient();

    queryClient.setQueryData(ticketKeys.list(listQuery), []);
    queryClient.setQueryData(ticketKeys.detail("427"), {});
    queryClient.setQueryData(ticketKeys.replies("427"), []);

    await queryClient.invalidateQueries({
      queryKey: ticketKeys.replies("427"),
    });

    expect(
      queryClient.getQueryState(ticketKeys.replies("427"))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(ticketKeys.list(listQuery))?.isInvalidated,
    ).toBe(false);
    expect(
      queryClient.getQueryState(ticketKeys.detail("427"))?.isInvalidated,
    ).toBe(false);
  });
  /**
   * **The only assertion here that depends on where `replies` sits in the
   * hierarchy.** `invalidateQueries` matches a key by prefix *downward* only, so
   * invalidating a child never reaches its parent — which means spelling the
   * thread as `[...detail(id), "replies"]`, or dropping the `"replies"`
   * segment, leaves every other case in this file green. This one goes red
   * under the nested spelling, because then invalidating a ticket's own page
   * would drag its thread along with it.
   *
   * Nothing in the app invalidates `detail(id)` today — every caller uses
   * `all()` or `replies(id)` — so this is a forward-looking guard rather than a
   * live one. It is here because the alternative is a hierarchy nothing checks.
   */
  it("leaves a ticket's thread alone when only its own page is invalidated", async () => {
    const queryClient = new QueryClient();

    queryClient.setQueryData(ticketKeys.detail("427"), {});
    queryClient.setQueryData(ticketKeys.replies("427"), []);

    await queryClient.invalidateQueries({ queryKey: ticketKeys.detail("427") });

    expect(
      queryClient.getQueryState(ticketKeys.detail("427"))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(ticketKeys.replies("427"))?.isInvalidated,
    ).toBe(false);
  });
});
