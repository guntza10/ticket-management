import type { TicketListQuery } from "../../../../../core/schemas/tickets.ts";

/**
 * Every cache key this feature owns, in one object.
 *
 * This is the shape TanStack Query's own docs call a **query factory**, and the
 * grouping is the point rather than tidiness. Two loose exports — a const for
 * the prefix and a function for the list — cannot be discovered from each
 * other: knowing one name tells you nothing about the other, and they end up
 * spelled in two different conventions because one is a const and one is a
 * function. `ticketKeys.` lists all of them.
 *
 * **`list()` spreads `all()` rather than restating `["tickets"]`.** That is what
 * makes the hierarchy real: every key this feature produces starts with what
 * `all()` returns, so a mutation invalidating `ticketKeys.all()` clears every
 * sort and, later, every detail — React Query matches a key by prefix, which its
 * docs spell out (`["todos"]` invalidates `["todos", { page: 1 }]` too).
 *
 * **The `"list"` segment earned its place on 2026-11-22, when `detail` arrived.**
 * Without it the two keys would both be two elements long —
 * `["tickets", { sortBy }]` against `["tickets", "427"]` — which still hash
 * apart but leave no way to invalidate only the lists, and nothing readable in
 * devtools. It was written in a week early, because adding it later changes
 * every cache key in flight.
 *
 * The sort is part of the key because the **server** decides the order: each
 * sort is a different answer and therefore a different entry. The query object
 * goes in as one element rather than spread into several, which is the safer
 * side of the hashing rule — object key order does not affect the hash, array
 * item order does.
 *
 * **Since 2026-11-19 the same object carries the three filters, for the same
 * reason and with nothing here needing to change** — `TicketListQuery` grew and
 * `list()` takes the whole of it. The server decides *which* rows exactly as it
 * decides their order, so each combination of filters is a different answer and
 * a different entry. Written down because the code no longer shows it: a reader
 * seeing only the sort mentioned could "simplify" this to
 * `list({ sortBy, sortOrder })`, which `tsc` would accept and which would then
 * serve one cache entry to two different searches.
 *
 * **`detail` takes the id as the `string` the URL spelled it**, not a number,
 * even though `Ticket.id` is an `Int` and `TicketRow.id` is a number. The id
 * reaching `useTicket` comes out of `useParams`, so a string is what there is;
 * converting here would put the conversion in two places (the key and the
 * request path) to buy a canonical key nobody reads. The cost is that
 * `/tickets/007` and `/tickets/427` are two entries for one ticket, which is a
 * duplicate fetch and never a wrong answer.
 *
 * **`stats` takes no argument**, because the endpoint behind it takes no
 * parameters. It sits under `all()` on purpose: resolving, closing or reopening
 * a ticket changes the numbers it holds, and `useUpdateTicket` invalidates
 * `all()` — so the dashboard refetches with no mutation being touched.
 * `useCreateReply` names the narrower `replies` key and is right not to reach
 * this: no number on the dashboard counts replies.
 *
 * **`replies` (2026-11-27) is a third class of key beside `list` and `detail`,
 * not a child of `detail(id)`** — and that is the decision rather than the
 * spelling. `[...detail(id), "replies"]` would make "invalidate this ticket's
 * row but not its thread" unexpressible, and that narrower key is exactly what
 * `useCreateReply` invalidates: posting a reply writes no column on the
 * `ticket` row, so refetching the detail would be asking for data that provably
 * did not change. It takes the id as the same `string` `detail` does, for the
 * same reason and at the same cost.
 */
export const ticketKeys = {
  all: () => ["tickets"] as const,
  list: (query: TicketListQuery) =>
    [...ticketKeys.all(), "list", query] as const,
  detail: (id: string) => [...ticketKeys.all(), "detail", id] as const,
  replies: (id: string) => [...ticketKeys.all(), "replies", id] as const,
  stats: () => [...ticketKeys.all(), "stats"] as const,
};
