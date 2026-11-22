/**
 * Where a ticket row leads, and what it carries with it.
 *
 * Three files have to agree about two things — the path `/tickets/:id` and the
 * shape of the state a link hands the next page — and until this file existed
 * nothing would have said when one of them stopped agreeing. That is the root
 * `CLAUDE.md` trigger verbatim: *two or more files that must agree on a shape,
 * with nothing enforcing it → move them into one file and assert the agreement
 * in a test.* The readers are `components/SubjectCell.tsx` (the subject link),
 * `components/TicketsTable.tsx` (the whole-row click) and
 * `pages/TicketDetailPage.tsx` (the link back).
 *
 * At the feature root for the same reason `labels.ts` is: `components/` and
 * `pages/` both read it, so neither folder owns it.
 *
 * **Why the list's query travels in link state rather than in the detail
 * page's URL.** The whole question `/tickets` is asking — the sort, three
 * filters and the page — lives in its search string, and a plain `/tickets`
 * link back would throw all of it away. The alternative was carrying it on the
 * detail URL (`/tickets/427?status=open&page=2`), which would survive a pasted
 * link but puts parameters on a page that reads none of them. State is
 * `history.state`, so it survives a reload and the back button and is lost only
 * when somebody opens the detail URL cold — which is exactly the case where
 * there is no list to go back to, and `/tickets` is the honest answer.
 */

export type TicketListState = {
  /** The list's search string, `location.search` spelling: `""` or `"?a=b"`. */
  from: string;
};

export function ticketDetailLink(id: number, listSearch: string) {
  return {
    to: `/tickets/${id}`,
    state: { from: listSearch } satisfies TicketListState,
  };
}

/**
 * The reverse: where "Back to tickets" points, given whatever
 * `useLocation().state` holds.
 *
 * Named to match `ticketDetailLink` rather than for what it returns — both
 * produce a value for a `<Link to=…>`, so symmetric names say they are two
 * directions of one thing without either docblock having to.
 *
 * Typed `unknown` because that is what it honestly is — React Router types
 * `location.state` as `any`, and a detail URL opened cold carries `null`. So
 * this narrows rather than casts, and the fallback is a bare `/tickets`.
 */
export function ticketListLink(state: unknown) {
  const from =
    typeof state === "object" &&
    state !== null &&
    "from" in state &&
    typeof state.from === "string"
      ? state.from
      : "";
  return { pathname: "/tickets", search: from };
}
