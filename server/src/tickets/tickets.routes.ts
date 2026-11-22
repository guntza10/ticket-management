import { Router } from "express";
import { z } from "zod";
import prisma from "../db.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { requireAuth } from "../require-auth.ts";
import {
  ticketListQuerySchema,
  type TicketSortField,
} from "../../../core/schemas/tickets.ts";
import { PAGE_SIZE } from "../../../core/schemas/pagination.ts";
import {
  TICKET_DETAIL_FIELDS,
  TICKET_LIST_FIELDS,
} from "./ticket-fields.ts";

// Mounted at /api/tickets by index.ts, so the two paths below are relative to
// that — "/" is the list and "/:id" is one ticket. A second router file in src/tickets/ rather than a second route inside
// inbound-email.routes.ts: same resource, but a different URL and a different
// question at the door — "is there a session?" here, "do you know the shared
// secret?" there. One `router.use` cannot ask both, and a file holding two
// guards is a file where a new route inherits the wrong one.
const router = Router();

// requireAuth alone, and the absence of requireAdmin is the decision.
// /api/users is admin-only because managing accounts is an admin's job;
// working tickets is what an agent is for (_resources/project/mvp.md: "Agent —
// can view and manage tickets"), and an admin can do everything an agent can.
// So this is the first route in the app behind requireAuth by itself.
//
// On the router rather than on the route, the shape users.routes.ts uses: the
// mistake that actually ships is a route added later without the guard.
// requireAdmin is deliberately not imported here, so nobody can add it by
// accepting an autocomplete suggestion.
router.use(requireAuth);

// One entry per sortable column, rather than the shorter `{ [sortBy]: order }`.
// A computed key type-checks against anything, so a field added to
// TICKET_SORT_FIELDS and forgotten here would reach Prisma as a key the model
// does not have — at runtime, from a request. Keyed by the union instead, `tsc`
// names the member that is missing.
//
// A function per column rather than a plain object because `category` needs a
// shape the others do not — see below. It would also be where a sort over a
// relation goes, but that is not why it is written this way.
//
// `category` is the one nullable column in the list, and Postgres puts nulls
// last on ASC but first on DESC. Sorting categories descending would therefore
// open with every ticket nobody has classified yet, which reads as a fault
// rather than as a sort. `nulls: "last"` pins them to the bottom either way.
const ORDER_BY: Record<
  TicketSortField,
  (direction: Prisma.SortOrder) => Prisma.TicketOrderByWithRelationInput
> = {
  subject: (direction) => ({ subject: direction }),
  senderName: (direction) => ({ senderName: direction }),
  status: (direction) => ({ status: direction }),
  category: (direction) => ({ category: { sort: direction, nulls: "last" } }),
  createdAt: (direction) => ({ createdAt: direction }),
};

// Postgres LIKE and ILIKE read `%` and `_` as wildcards, and **Prisma does not
// escape them for you.** Its own docs say so about the new query API — "you
// write the `%` wildcards yourself" — and `contains` on this client behaves the
// same way about the *value*: it wraps the string in `%…%` and passes whatever
// is inside through untouched.
//
// So this runs over every search term before it reaches `contains`. Two things
// it buys, and only the first is why it is here:
//
//   1. A search for `50%` means `50%`. Unescaped, the `%` matches any run of
//      characters, so it also returns "50 cents" and "5000 units" — a wrong
//      answer with nothing to show the person why.
//   2. It is what makes `mode: "insensitive"` safe to use at all here. The
//      repo's rule (server/CLAUDE.md → Tickets (inbound email)) was written
//      after `Re: %` turned the webhook's duplicate guard into a way to read
//      any open ticket; escaping is the half of the answer that applies when
//      the pattern is genuinely a search box rather than an identity check.
//
// The backslash has to be in the class and replaced too, or `\%` typed by hand
// would escape the escape. One pass over the three characters does that: `$&`
// is the matched character, so `\` → `\\`, `%` → `\%`, `_` → `\_`.
function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Which columns a search term is matched against: the subject, and both halves
// of who wrote in. Every one of them is in TICKET_LIST_FIELDS (now in
// ./ticket-fields.ts), and that is a rule rather than a coincidence — filtering on a column the answer
// refuses to return leaks it, because the set of rows that match tells you what
// the hidden value contains. Check that list before adding a field here.
//
// `mode: "insensitive"` on all three, which is only defensible because of
// escapeLike above: searching for "ANA" has to find "Ana Ruiz", and senderName
// is the one column of the three with no lower-cased copy stored beside it.
function searchFilter(needle: string): Prisma.TicketWhereInput[] {
  const contains = { contains: escapeLike(needle), mode: "insensitive" } as const;
  return [
    { subject: contains },
    { senderName: contains },
    { senderEmail: contains },
  ];
}

// The caller picks a column and a direction; the server still decides the order
// of rows. Two places deciding one order is how they come to disagree, and the
// server is the one that can still be right once this list is paginated — a
// client sorting what it was sent can only ever sort the page it can see.
//
// Filtering follows the same split: the caller says which rows it wants, the
// server decides what that means in SQL. All three filters are optional and
// combine with AND, because each one narrows a different question — a status, a
// category, and some text. `undefined` is how Prisma itself spells "no filter",
// so an absent parameter needs no condition around it; `OR` is the exception,
// since an empty array would match nothing instead of everything.
//
// An unknown column, direction, status or category is a 400 rather than a
// silent fall back to the default, matching what a body does: zod refuses a
// value outside an enum, and `POST /api/users` answers `invalid_body`.
// Defaulting quietly would let a client ship a typo for months and read it as
// working. `?search=` is the one exception and it is not an exception to that
// rule: an empty search is "not filtering", which is a thing the caller can
// legitimately mean, so the schema turns it into `undefined` rather than
// refusing it.
//
// `id` is a second sort key on *every* answer, not a tiebreaker added where one
// looked necessary. `status` and `category` hold three values each, so sorting
// by them leaves large groups whose internal order Postgres never promises:
// the same request can return the same rows in a different order twice. That is
// a deliberate change to this endpoint's contract, and the comment in
// e2e/tickets-api.spec.ts that warned against making it has been updated rather
// than ignored.
//
// Still nothing indexes any of these columns. That decision and its trigger
// live on the Ticket model in schema.prisma, which is the file somebody adding
// an index will open.
//
// No try/catch: there is no Prisma error here that should change the response,
// and Express 5 forwards a rejection to the error handler in index.ts on its
// own.
router.get("/", async (req, res) => {
  const parsed = ticketListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_query" });
    return;
  }
  const { sortBy, sortOrder, search, status, category, page } = parsed.data;

  // Named rather than written inline, because **the count has to be taken over
  // the same filters as the rows**. Two copies of this object is the one way
  // this endpoint can now lie: the page would hold the rows that match a search
  // while the footer counted every ticket in the table, so "Showing 1-10 of
  // 42" would sit under three rows. One value, read twice, cannot drift.
  const where: Prisma.TicketWhereInput = {
    // Written as plain properties rather than conditional spreads: Prisma
    // reads `undefined` as "this filter was not asked for", which is exactly
    // what an absent query parameter means.
    status,
    category,
    OR: search ? searchFilter(search) : undefined,
  };

  // Two queries, in parallel, because neither needs the other's answer. They
  // are **not** in a transaction: a ticket arriving between them could leave
  // the count one higher than the page proves, which at worst draws a page
  // number nobody can reach until the next refetch. A transaction would buy
  // consistency for one render and cost a connection held across two round
  // trips on every page load of a list anyone may be reading.
  const [tickets, total] = await Promise.all([
    prisma.ticket.findMany({
      where,
      select: TICKET_LIST_FIELDS,
      orderBy: [ORDER_BY[sortBy](sortOrder), { id: "desc" }],
      // `skip` is where the second sort key stops being a nicety. Paging is a
      // promise that row 11 is the row after row 10, and Postgres only keeps
      // that promise if the order is total: with `status` as the only key, two
      // tickets sharing a status may swap between the request for page 1 and
      // the request for page 2, so one of them is on both pages and the other
      // on neither. `id desc` is already on every answer for that reason.
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.ticket.count({ where }),
  ]);

  // `total` is the count of rows matching the filters, not the number on this
  // page — the client divides it by the page size it already shares with this
  // file. Neither `page` nor `pageSize` is echoed back: the caller sent the
  // first and the second is a constant both sides import, so repeating them
  // here would be two more fields that can disagree with the request.
  //
  // A page past the end answers `{ tickets: [], total: 42 }` rather than a 404
  // or a clamp. `?page=99` is reachable only by hand — the client disables the
  // buttons at the last page — and an empty list with an honest total is what
  // lets the UI say so instead of pretending the request was wrong.
  res.json({ tickets, total });
});

// The app's first path parameter, and the first thing in this server that has
// to coerce one. `/api/users/:id` hands `req.params.id` straight to Prisma
// because `User.id` is a `String @id`, so any string is a legal `where`.
// `Ticket.id` is an `Int`, so an uncoerced string would reach Prisma as the
// wrong type and answer 500 to `/api/tickets/abc`.
//
// `z.coerce` because Express gives every path parameter as a string — the same
// reason `pageQuerySchema` needs it. zod 4's `.int()` is a *safe*-integer
// check, so `1e400` and `Infinity` are refused here rather than becoming a
// `where` Postgres has to think about, and `.min(1)` refuses `0` and `-1`
// because the sequence starts at 1.
//
// **`.max()` is the column's own ceiling, and without it this route answered
// 500.** `Ticket.id` is a Prisma `Int`, which is Postgres `int4`, so the real
// domain stops at 2147483647 — while a *safe* integer runs to 9007199254740991,
// twenty-two orders of magnitude further. Everything in that gap parsed
// cleanly, reached `findUnique`, and threw out of Prisma: measured against the
// running server on 2026-11-22, `GET /api/tickets/2147483648` answered
// `500 internal_error` where this route's contract promises 400 or 404, and
// wrote a full Prisma error to the log on every request. Found by
// `security-reviewer`; the existing spec used `99999999999999999999`, which the
// safe-integer check catches, so the gap sat exactly between the two bounds no
// test named.
//
// Not in core/: the client sends the segment exactly as the URL spelled it and
// validates nothing, so this schema has a reader on one side only — which is
// that folder's own test for belonging in it.
const POSTGRES_INT4_MAX = 2_147_483_647;

const ticketIdParamSchema = z.object({
  id: z.coerce.number().int().min(1).max(POSTGRES_INT4_MAX),
});

// One ticket, for the detail page. Behind the same `router.use(requireAuth)` as
// the list and for the same reason: working tickets is what an agent is for.
//
// **No per-row authorization, and that is a decision rather than an
// omission.** Every signed-in agent may read every ticket by id, because a
// complex ticket goes into a shared pool any agent can pick up
// (`_resources/project/requirements.md` §2) — there is no "whose ticket is
// this?" to ask yet. The root CLAUDE.md names this route as where IDOR would
// land; the day a ticket belongs to one agent, this handler is the place that
// has to start asking.
//
// **A `null` check rather than `catch (P2025)`, which looks like it breaks the
// house rule and does not.** That rule is about *writes*: `update` and `delete`
// throw `P2025` when their `where` matches nothing, so a read before them
// cannot close the gap between the read and the write. `findUnique` has no such
// gap — it answers `null` and throws nothing, so there is no error to catch.
router.get("/:id", async (req, res) => {
  const parsed = ticketIdParamSchema.safeParse(req.params);
  if (!parsed.success) {
    // A third place a caller may have to look, beside `invalid_body` (the JSON
    // body) and `invalid_query` (the query string). Reusing either would send
    // somebody to read the wrong part of their request.
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: parsed.data.id },
    select: TICKET_DETAIL_FIELDS,
  });

  if (!ticket) {
    res.status(404).json({ error: "ticket_not_found" });
    return;
  }

  res.json({ ticket });
});

export default router;
