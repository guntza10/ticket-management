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
});
