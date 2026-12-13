import { Router } from "express";
import { z } from "zod";
import prisma from "../db.ts";
// A value import, not `import type`, because the PATCH below needs
// `instanceof` to recognise a Prisma error. The list and the detail route only
// need the namespace's types, which is what this used to be.
import { Prisma } from "../generated/prisma/client.ts";
import { requireAuth } from "../require-auth.ts";
import {
  HUMAN_TICKET_STATUSES,
  TICKET_CATEGORIES,
  ticketListQuerySchema,
  type TicketSortField,
} from "../../../core/schemas/tickets.ts";
import {
  createReplySchema,
  REPLY_BODY_MAX_LENGTH,
} from "../../../core/schemas/replies.ts";
import { hasNulByte } from "../../../core/schemas/no-nul-byte.ts";
import { summarizeTicketSchema } from "../../../core/schemas/summaries.ts";
import { PAGE_SIZE } from "../../../core/schemas/pagination.ts";
import {
  REPLY_FIELDS,
  TICKET_DETAIL_FIELDS,
  TICKET_LIST_FIELDS,
} from "./ticket-fields.ts";
import { polishReply } from "./polish-reply.ts";
import { enqueueReplyEmail } from "./reply-email-queue.ts";
import { getTicketStats } from "./ticket-stats.ts";
import { visibleText } from "./prompt-text.ts";
import {
  summarizeConversation,
  summarizeMessage,
} from "./summarize-ticket.ts";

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
// requireAdmin is simply not imported, because nothing in this file uses it.
//
// **That last sentence read "deliberately not imported here, so nobody can add
// it by accepting an autocomplete suggestion" until 2026-11-24, and it credited
// a guard that does not exist** — typing the name in an editor *offers* the
// auto-import, and an unused import would be a lint error rather than a shipped
// bug. What actually refuses an admin-only ticket list is a test:
// tickets-api.spec.ts's "answers an agent session". Flagged by
// clean-code-reviewer; the same sentence had been copied into
// users/agents.routes.ts and is fixed there in the same pass.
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
    //
    // **`status` is the one that does not get that treatment.** An absent
    // `?status=` is not "no filter" here: it is the human half. A ticket the
    // auto-resolve worker is still deciding about has no category yet, no
    // answer yet, and may be resolved without a person seeing it — so the
    // default narrows rather than widens. The cost of hiding them is named on
    // `Ticket.status` in schema.prisma.
    status: status ?? { in: [...HUMAN_TICKET_STATUSES] },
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

// The dashboard's numbers. No parameters at all: the window is a module const
// where the queries live, and no control offers a choice.
//
// **Declared above `/:id` on purpose.** Express matches routes in the order
// they are declared, so below it this path would be read as an id and answer
// `400 invalid_params` — which is what `/stats` looks like to the schema above.
router.get("/stats", async (_req, res) => {
  res.json(await getTicketStats());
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

// What a caller may change about a ticket: who is working it, where it stands,
// and what kind of question it is. Nothing else — a subject and a body come
// from an email and stay as they arrived.
//
// **Every key is optional and at least one has to be present.** An empty body
// is not "change nothing", it is a request with no content, and a 400 says so
// rather than answering 200 to a write that changed no column and still moved
// `updatedAt`. That is the same contract the one-field version of this schema
// had; what widened is how many ways there are to satisfy it.
//
// `Object.keys` is sound here because of zod's **absent-key gate**: an absent
// `.optional()` key is dropped from the output rather than set to `undefined`
// (zod 4's own optionality notes — "the leading gate is what keeps an absent
// key absent"), so the parsed object holds exactly the fields the caller sent.
// It runs on the *output* rather than on `req.body` so that an unknown key,
// which zod strips, cannot pass for content: `{ "foo": 1 }` is as empty as `{}`.
//
// **Two of the three accept `null` and each means something different.**
// `assignedToId: null` is the shared pool; `category: null` is "nobody has
// classified this", which is what every ticket arrives as and therefore the
// state a mis-classification has to be able to go back to. `status` has no
// `null` at all — the column is `@default(open)` and not nullable, so there is
// no such state to express.
//
// **Absent means "leave it alone"; `null` is a value.** That is the opposite of
// `updateUserSchema`'s blank password, where "no change" has to travel as a
// *missing* field because the server hashes whatever it is sent and a second
// hash of the same string is a different hash. Here the distinction is free,
// because "nobody" is a state the columns hold. Worth reading both before
// copying either.
//
// **No transition rule on `status`:** any of the three may follow any other, so
// a closed ticket can be reopened and a mistake can be undone. A state machine
// was deliberately not built — it would need an `invalid_transition` code and a
// read of the current status before the write, which is the check-then-act
// shape the `WHERE` below exists to avoid.
//
// **Not in core/**, for the same reason `ticketIdParamSchema` above is not: the
// client sends what its dropdowns offer and validates nothing of its own, so
// this schema has a reader on one side only — which is that folder's own test
// for belonging in it. The two *enums* it checks against are shared, and that
// is the half that matters: `TICKET_STATUSES` and `TICKET_CATEGORIES` are the
// same arrays the dropdowns are built from, so a value the client can offer is
// a value this route accepts.
//
// **It was `assignTicketSchema`, with `assignedToId` required, until
// 2026-11-26**, and `tickets-api-assign.spec.ts` pinned that a body asking for
// `status: "closed"` was *ignored* and the ticket stayed open. That spec is now
// the opposite claim, which is the one visible cost of widening this route
// rather than adding a second one beside it.
const updateTicketSchema = z
  .object({
    assignedToId: z
      .string()
      // **The one character Postgres `text` cannot store, refused at the edge.**
      // Without it, U+0000 reached `connect` and the driver threw a
      // `DriverAdapterError` the catch below does not match, so the route
      // answered `500 internal_error` where it promises 400 or 404. Found by
      // `security-reviewer` on 2026-11-24, measured through the route; the
      // mechanism is written out in `core/schemas/no-nul-byte.ts`.
      //
      // **The predicate is shared** because three fields need it: a search
      // term, this id, and a reply body. It was a hand-written
      // `!id.includes("\u0000")` here while only two did, beside a `?search=`
      // that had no guard at all.
      //
      // It is the same shape as `.max(POSTGRES_INT4_MAX)` above: **a schema bound
      // that is not the column's bound is a 500 waiting in the gap between
      // them.** So this bound is the column's real one — `text` holds any valid
      // UTF-8 except this byte — rather than a tighter guess.
      //
      // **`z.uuid()` was the tighter guess, and measuring it is what refused
      // it.** It looks right: `users/create-user.ts` is the only writer of a
      // `user` row and it uses `crypto.randomUUID()`. But the dev database holds
      // an account whose id is a 32-character nanoid, written before public
      // sign-up was disabled (checked 2026-11-24, 7 rows), and `z.uuid()` would
      // make that person permanently unassignable. An id's *format* is a property
      // of whoever wrote the row; the NUL byte is a property of the column.
      //
      // `.refine` before `.nullable()`, so unassigning never runs the check —
      // `null` is a value this schema means. `.optional()` goes last for the
      // same reason: an absent key is never checked either.
      .refine((id) => !hasNulByte(id), {
        message: "assignedToId may not contain a NUL byte",
      })
      .nullable()
      .optional(),
    // No NUL guard on these two, and that is not an omission: a value here has
    // to be a member of a three-element array before it reaches Postgres, so
    // the byte that broke `assignedToId` cannot get past `z.enum`. The gap the
    // other field had was that *any* string parsed.
    // The human half only: writing `processing` by hand would claim work
    // nobody is doing, and `new` would ask for a model call nothing will make.
    status: z.enum(HUMAN_TICKET_STATUSES).optional(),
    category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "At least one field must be given",
  });

/**
 * What a change to `assignedToId` looks like to Prisma's relation API.
 *
 * Three inputs, three different kinds of answer, which is why this is a
 * function and not a ternary beside `status` and `category`: those two are
 * column values and can be handed to `data` as they arrive, while an assignee
 * is written through the relation and so its three cases are `undefined`, an
 * object that disconnects, and an object that connects.
 *
 * `deletedAt: null` rides along on the `connect`, which is the whole
 * authorization rule for this field: Postgres refuses a soft-deleted account,
 * rather than a read the handler did a moment earlier and has to trust.
 */
function assigneeWrite(assignedToId: string | null | undefined) {
  if (assignedToId === undefined) return undefined;
  if (assignedToId === null) return { disconnect: true };
  return { connect: { id: assignedToId, deletedAt: null } };
}

// Changing a ticket: its assignee, its status, its category, or any
// combination of the three in one request. The app's only write to a ticket
// from a person — everything else about one comes from the email it was made
// out of.
//
// **It stayed one route rather than growing a second.** `PATCH /api/tickets/:id`
// already answered `TICKET_DETAIL_FIELDS` and already had a key-set spec in
// front of that answer; a `/status` or `/category` sub-route would have been a
// second and a third place for the same four refusals (bad id, bad body,
// missing ticket, no session) to be got wrong independently. The cost is that
// one body can now ask for three changes and they are not independent — see the
// single `update` below, which is what keeps them one transaction's worth of
// work.
//
// Behind the same `router.use(requireAuth)` as the two reads above, with no
// admin check, which is the whole shape of the feature: a complex ticket goes
// into a shared pool any agent can pick up
// (`_resources/project/requirements.md` §2), so picking one up cannot be an
// admin's privilege. An admin may assign too, because an admin can do
// everything an agent can.
//
// **Assignment is not ownership.** Nothing downstream reads `assignedToId` to
// decide who may *read* a ticket — `GET /api/tickets/:id` still answers any
// signed-in agent, and `tickets-api-detail.spec.ts` pins that. The day a ticket
// belongs to the person it is assigned to, that is a second decision and a
// different diff.
//
// Params are parsed before the body so a caller fixing one mistake at a time is
// sent to the part of the request that is wrong: `invalid_params` for the path,
// `invalid_body` for the JSON. The guard runs before both, because it is on the
// router — a signed-out caller sending a nonsense id learns nothing about which
// ids are well-formed.
router.patch("/:id", async (req, res) => {
  const parsedParams = ticketIdParamSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const parsedBody = updateTicketSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const id = parsedParams.data.id;
  const { assignedToId, status, category } = parsedBody.data;

  try {
    // **One statement, and the rule lives in the WHERE** — the shape
    // `delete-user.ts` uses. `connect` takes the non-unique `deletedAt: null`
    // beside the unique `id`, so *Postgres* refuses a soft-deleted account
    // rather than a read this handler did a moment earlier and has to trust.
    // A findUnique first cannot close the gap between itself and the write, and
    // it would make the catch below look unreachable — which is how a catch
    // ends up untested and then wrong.
    //
    // `disconnect: true` rather than `assignedToId: null`, so both directions
    // go through the relation and read as the same kind of change.
    //
    // **`undefined` is how Prisma spells "leave this column alone"** — it drops
    // an `undefined` value out of the query it builds — which is the same fact
    // the list's `where` leans on for "no filter". So the three fields are
    // written as plain properties and nothing has to translate between "the
    // caller did not mention this" and "do not touch it". `assignedTo` needs
    // the extra arm because its two values are objects rather than the column's
    // own, so the absent case cannot simply be the value itself.
    //
    // One `update`, not one per field: three columns in one statement is one
    // round trip, one `updatedAt` bump and one atomic change, where three would
    // leave a ticket half-updated if the second failed.
    //
    // It answers TICKET_DETAIL_FIELDS — the shape the detail page already
    // holds, so this creates no fourth answer shape to put a spec in front of,
    // and the client can drop the answer straight into the cache entry it came
    // from. `updatedAt` is in that list as of this change, and `@updatedAt` in
    // schema.prisma is what moves it.
    const ticket = await prisma.ticket.update({
      where: { id },
      data: {
        status,
        category,
        assignedTo: assigneeWrite(assignedToId),
      },
      select: TICKET_DETAIL_FIELDS,
    });

    res.json({ ticket });
  } catch (err) {
    // P2025 is "something this operation needed was not found", and this
    // statement has two things it needs: the ticket, and the person being
    // connected. Prisma reports both the same way, so one diagnostic read tells
    // them apart — the same pattern softDeleteUser uses, and for the same
    // reason it is a read *after* the failed write rather than before it.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      const exists = await prisma.ticket.findUnique({
        where: { id },
        select: { id: true },
      });

      if (!exists) {
        res.status(404).json({ error: "ticket_not_found" });
        return;
      }

      // The ticket is there, so what was not found is the assignee: no such
      // user, or one whose account has been deleted. **400 rather than 404**,
      // because the thing that does not exist was named in the *body* — a 404
      // on a PATCH says the resource being patched is missing, and this one is
      // not. The client cannot normally produce it: the dropdown is built from
      // GET /api/agents, which applies the same `deletedAt: null`. It is
      // reachable when somebody is deleted between the list arriving and the
      // choice being made, and by anything calling this API by hand.
      res.status(400).json({ error: "invalid_assignee" });
      return;
    }

    // Not ours to interpret — rethrow, or a bug ships as a 400 about an
    // assignee.
    throw err;
  }
});

// ---------------------------------------------------------------------------
// A ticket's thread.
//
// **Two routes in this file rather than a `replies.routes.ts`, and the trigger
// `server/CLAUDE.md` states is what decides it: two guards, not two hundred
// lines.** Both ask the same question at the door as the three routes above —
// `requireAuth` alone, because `_resources/project/requirements.md` §1 lists
// replying to customers for both roles. Three further costs a second file would
// have paid: `ticketIdParamSchema` and `POSTGRES_INT4_MAX` are module consts
// here, so a second reader of them would by this repo's own rule earn *them* a
// third file; the mount `/api/tickets` lives in `index.ts`, so a separate
// router would either duplicate that prefix or be imported by this one; and
// splitting on volume would make that bullet's "not two hundred lines" false
// for the next reader.
//
// **The trigger that would split them later**: a reply route needing a guard
// the three ticket routes do not. Per-row ownership is the likely one — "may
// this agent reply to this ticket?" is a different question from "is there a
// session?" — and it is tracked in the root CLAUDE.md's Known gaps.
//
// Registered below `/:id`, which Express is fine with: `/:id` matches one path
// segment, so `/7/replies` was never a candidate for it.
// ---------------------------------------------------------------------------

// The thread, oldest first.
//
// **Its own endpoint rather than a field on `GET /api/tickets/:id`.** That
// costs a second round trip and a fourth answer shape, and buys three things:
// the thread gets its own loading and error state in the browser, the detail
// answer's key-set spec stays about one ticket, and `?page=` has somewhere to
// live when a thread is long enough to need one.
//
// **No `?page=` today, deliberately** — no control offers a page of a thread,
// which is the same reason `?pageSize=` was left off both lists. It answers the
// whole thread; the Known-gaps row carries the trigger.
//
// **One statement, and `null` is the 404.** Reading the ticket and its replies
// as one `findUnique` with a nested select is what distinguishes "no such
// ticket" (404) from "a ticket nobody has answered yet" (`{ replies: [] }`) —
// a bare `reply.findMany({ where: { ticketId } })` answers `[]` to both. And it
// is a *read*, so this is a `null` check rather than `catch (P2025)`, for the
// same reason `GET /api/tickets/:id` above is: `findUnique` answers null and
// throws nothing, so there is no gap a read before a write would leave open.
router.get("/:id/replies", async (req, res) => {
  const parsed = ticketIdParamSchema.safeParse(req.params);

  if (!parsed.success) {
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: parsed.data.id },
    select: {
      replies: {
        select: REPLY_FIELDS,
        // **`id asc` is a second sort key, not a tiebreaker added where one
        // looked necessary** — the rule the list and both paginated endpoints
        // already follow. `createdAt @default(now())` means two replies can
        // share a millisecond and Postgres promises nothing inside an equal
        // key, so one thread could come back in two different orders. Reachable
        // rather than theoretical: `prisma/seed.ts` already writes two rows in
        // one millisecond, and a customer follow-up can land beside an agent's
        // reply. Ascending beside an ascending primary key, matching
        // `GET /api/users`.
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });

  if (!ticket) {
    res.status(404).json({ error: "ticket_not_found" });
    return;
  }

  // `{ replies }` and nothing else. No `total`, because nothing paginates; no
  // `ticketId`, because the caller sent it.
  res.json({ replies: ticket.replies });
});

// An agent's reply.
//
// **The first endpoint in the app that needs to know who is calling**, and
// `server/CLAUDE.md` pre-registered this exact case: the caller comes off
// `res.locals.session`, which `requireAuth` wrote, and never from a request
// body or a query parameter. Until now `requireAdmin` was the only reader of
// that object in the whole server.
//
// **It does not touch the ticket.** No status change, no auto-resolve, no
// transaction — the agent moves the ticket with the Status dropdown that
// already exists, and `requirements.md` §2's five-state lifecycle (which is
// where "a reply sent → Resolved" comes from) is deferred as a whole. The
// visible consequence is that `Ticket.updatedAt` does not move when a reply is
// posted, so the card says "Last updated" about the last status, category or
// assignee change while a newer reply sits below it. Recorded as a gap rather
// than papered over: moving it means writing a second row, which is the
// transaction this route deliberately does not have.
//
// **A `closed` ticket is not refused either**, though `requirements.md` §2
// calls that state terminal. Half of the rule is already honoured on the other
// side — the webhook's duplicate guard requires `status: "open"`, so a
// customer's follow-up to a closed ticket makes a new ticket — and refusing an
// agent here would make `closed` the one special case in a state graph where
// every transition is otherwise free. Known gaps carries it with the remedy.
router.post("/:id/replies", async (req, res) => {
  const parsedParams = ticketIdParamSchema.safeParse(req.params);

  if (!parsedParams.success) {
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const parsedBody = createReplySchema.safeParse(req.body);

  if (!parsedBody.success) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const id = parsedParams.data.id;

  try {
    const reply = await prisma.reply.create({
      data: {
        body: parsedBody.data.body,
        // A literal, never read off the body — the decision POST /api/users
        // makes about `role`. zod strips a `senderType` a caller sends, so a
        // body asking to impersonate the customer is ignored rather than
        // refused, and a spec pins that.
        senderType: "agent",
        // **The caller, off the session.** A body-supplied `authorId` is not in
        // the schema, so it never arrives.
        //
        // **Both relations go through `connect`, and that is Prisma's choice
        // rather than this route's.** Writing `authorId` as a scalar beside
        // `ticket: { connect }` is a `tsc` error: `ReplyCreateInput` and
        // `ReplyUncheckedCreateInput` are a union, so one object picks either
        // relation objects or scalar foreign keys for *all* of them, never a
        // mix. Measured here on 2026-11-27 — `Type '{ connect: … }' is not
        // assignable to type 'undefined'`, which is the union collapsing to the
        // unchecked half. So the earlier plan to keep the author scalar in
        // order to give `P2025` one meaning was not available, and the catch
        // below handles the ambiguity instead.
        author: { connect: { id: res.locals.session.user.id } },
        // `connect`, so *Postgres* refuses a ticket that does not exist — the
        // shape `delete-user.ts` and the assignment PATCH use. A `findUnique`
        // first cannot close the gap between itself and the write, and it would
        // make the catch below look unreachable.
        ticket: { connect: { id } },
      },
      select: REPLY_FIELDS,
    });

    // Enqueued rather than sent here, and the reply is answered either way:
    // mailing takes a network round trip to a third party, so posting a reply
    // would wait on it and fail on it — for work the row already records.
    //
    // The catch swallows instead of changing the answer, which no other catch
    // in this file does: the reply is committed by now, so refusing would have
    // an agent post it twice. What it costs is a customer who is never written
    // to while the thread says they were — a Known-gaps row rather than a 500.
    try {
      await enqueueReplyEmail(reply.id);
    } catch (err) {
      console.error("[reply-email] enqueue failed for reply", reply.id, err);
    }

    res.status(201).json({ reply });
  } catch (err) {
    // **P2025 can name either row this statement connects**, because both go
    // through the relation (see the `author` comment above for why that is not
    // a choice). One diagnostic read tells them apart, the same pattern the
    // assignment PATCH and `softDeleteUser` use — and for the same reason it is
    // a read *after* the failed write rather than before it.
    //
    // **Where this differs from the PATCH: only one of the two outcomes is the
    // caller's fault.** A missing ticket is a 404 somebody can act on. A
    // missing *author* means a session `requireAuth` validated a moment ago
    // points at no `user` row — which is unreachable today, because this app
    // only soft-deletes a user and a soft-deleted one is already 401ed. So it
    // is rethrown rather than reported as a 404: answering "ticket not found"
    // to a server bug would hide the bug behind a sentence about the ticket.
    // The day something hard-deletes a user, this is the branch that starts
    // firing, and a 500 with a log line is the right way to find that out.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      const ticketExists = await prisma.ticket.findUnique({
        where: { id },
        select: { id: true },
      });

      if (!ticketExists) {
        res.status(404).json({ error: "ticket_not_found" });
        return;
      }
    }

    throw err;
  }
});

// ---------------------------------------------------------------------------
// Polishing a draft reply
// ---------------------------------------------------------------------------

// The cap is the reply's own, imported rather than restated: a draft is a reply
// that has not been posted yet.
const polishReplySchema = z.object({
  draft: z
    .string()
    // On the raw value, which is the one the bill is proportional to. Stripping
    // below only ever shortens, so a raw value inside the cap stays inside it.
    .max(REPLY_BODY_MAX_LENGTH)
    .transform(visibleText)
    // After the transform, so a box holding nothing that renders is refused
    // rather than spending a paid request.
    .refine((draft) => draft.length > 0),
});

// A rewrite of what an agent has typed, with a greeting and a sign-off added.
// Writes nothing — see **Tickets (polishing a reply)** in `server/CLAUDE.md`
// for why it is a POST anyway, and for the rest of this route's reasoning.
router.post("/:id/polish-reply", async (req, res) => {
  const parsedParams = ticketIdParamSchema.safeParse(req.params);

  if (!parsedParams.success) {
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const parsedBody = polishReplySchema.safeParse(req.body);

  if (!parsedBody.success) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: parsedParams.data.id },
    // One column, because one is all the greeting needs — and a wider select
    // would put a column that may not travel one `res.json` away from doing so.
    select: { senderName: true },
  });

  // `findUnique` answers `null` rather than throwing, which is why this is a
  // null check and not the `catch (P2025)` the writes in this file use.
  if (!ticket) {
    res.status(404).json({ error: "ticket_not_found" });
    return;
  }

  try {
    const polished = await polishReply({
      draft: parsedBody.data.draft,
      senderName: ticket.senderName,
      agentName: res.locals.session.user.name,
    });

    // The draft is not echoed back: the caller sent it and still has it.
    res.json({ polished });
  } catch (err) {
    // 502, not the 500 the error handler would produce: what failed is
    // upstream of this route. Logged here because nothing is rethrown, so the
    // handler at the bottom of the app never sees it.
    console.error("[POST /api/tickets/:id/polish-reply]", err);
    res.status(502).json({ error: "polish_failed" });
  }
});

// ---------------------------------------------------------------------------
// Summarizing a ticket
// ---------------------------------------------------------------------------

// A summary of one part of a ticket, re-generated on every call.
//
// **The text comes off the rows and the body carries only which part is
// wanted**, so this is not a paid endpoint for summarizing anything at all.
// The rest of the reasoning is in `server/CLAUDE.md`.
router.post("/:id/summary", async (req, res) => {
  const parsedParams = ticketIdParamSchema.safeParse(req.params);

  if (!parsedParams.success) {
    res.status(400).json({ error: "invalid_params" });
    return;
  }

  const parsedBody = summarizeTicketSchema.safeParse(req.body);

  if (!parsedBody.success) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const id = parsedParams.data.id;
  const target = parsedBody.data.target;

  // Three columns, because three is what the prompt reads. `bodyHtmlSanitized`
  // is deliberately not one of them: a model reads text, and the markup would
  // be tokens the account pays for.
  const ticket = await prisma.ticket.findUnique({
    where: { id },
    select: { subject: true, senderName: true, body: true },
  });

  // `findUnique` answers `null` rather than throwing, which is why this is a
  // null check and not the `catch (P2025)` the writes in this file use.
  if (!ticket) {
    res.status(404).json({ error: "ticket_not_found" });
    return;
  }

  // A second read rather than a nested select, because the message target
  // never needs it — and outside the `try` below, so a database failure stays
  // a 500 instead of being reported as the model's fault.
  const replies =
    target === "conversation"
      ? await prisma.reply.findMany({
          where: { ticketId: id },
          select: {
            senderType: true,
            body: true,
            author: { select: { name: true } },
          },
          // Oldest first, and `id asc` beside it because two replies can share
          // a millisecond and Postgres promises nothing inside an equal key.
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
      : [];

  // Text that renders as nothing is a paid request that answers nothing. It is
  // reachable: a body of one space is a legal message, because the rule on it
  // is `.min(1)` with no trim.
  const readable = [ticket.body, ...replies.map((reply) => reply.body)].some(
    (text) => visibleText(text).length > 0,
  );

  // An empty thread holds nothing the message target does not already cover.
  if (!readable || (target === "conversation" && replies.length === 0)) {
    res.status(400).json({ error: "nothing_to_summarize" });
    return;
  }

  try {
    res.json(
      target === "message"
        ? await summarizeMessage(ticket)
        : await summarizeConversation({ ...ticket, replies }),
    );
  } catch (err) {
    // 502, not the 500 the error handler would produce: the route's own work
    // succeeded and a model did not answer. Logged here because nothing is
    // rethrown, so the handler at the bottom of the app never sees it.
    console.error("[POST /api/tickets/:id/summary]", err);
    res.status(502).json({ error: "summary_failed" });
  }
});

export default router;
