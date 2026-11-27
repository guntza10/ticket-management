// What each of this module's four answers is allowed to select.
//
// An allow-list is not a convenience: a bare `findMany()` or `create()` returns
// every column the table happens to have, including whatever the next migration
// adds. Two rules decide what belongs in one of these:
//
//   1. A field earns its place by having a *reader*, not by having a column.
//   2. The costs of guessing wrong are not symmetric. Too narrow and `tsc`
//      fails on the client the moment something reads a field that is not
//      there. Too wide and nothing complains, ever — the field just travels to
//      every browser, and once shipped it is a contract someone may depend on.
//
// **Four constants, not one**, and that does not contradict the "one exported
// constant every verb imports" rule behind `PUBLIC_USER_FIELDS`. That rule
// exists to stop hand-kept copies of *the same* list from drifting, and all
// four `/api/users` verbs answer the same shape. A list row, a webhook's echo
// and a single ticket are different shapes on purpose, so one constant would be
// the bug. One constant per **answer shape** is the rule.
//
// **This file arrived with `GET /api/tickets/:id` (2026-11-22), and the reason
// `server/CLAUDE.md` wrote down in advance was the wrong one.** That trigger was
// "a genuine second reader across files", and it never fired: each of the three
// constants has exactly one importer today — two read by `tickets.routes.ts`,
// one by `inbound-email.routes.ts` — so by that rule each belongs in the route
// file that reads it, which is where two of them lived.
//
// What actually earns the file is weaker and worth naming honestly: the three
// are **compared**. They differ by exactly the column that may not travel, so
// the odd one out is legible only side by side, and one file answers "which
// columns may leave this server" for somebody asking that rather than reading
// three routers. Being in one file is legibility, not enforcement — the specs
// below are the half that can actually refuse a mistake.
//
// **No spec imports any of them.** `e2e/support/tickets.ts` and
// `e2e/support/inbound-email.ts` hand-write the field arrays they assert,
// because a spec that read the value under test could never notice the server
// reading the wrong one.
//
// **It was three, with four routes reading them, until 2026-11-27** — the
// assignment PATCH answers `TICKET_DETAIL_FIELDS` rather than a shape of its
// own, so the detail array in `e2e/support/tickets.ts` guards both and a column
// added for one of them cannot reach the other unnoticed.
//
// **`REPLY_FIELDS` is the fourth, and it is the shape the warning below was
// written for.** It is also the first here that is not a ticket: a reply is its
// own row on its own table, so there was no existing array it could be held to.
// It pays the price named below in full — a hand-written `ALLOWED_REPLY_FIELDS`
// in `e2e/support/tickets.ts` and its own key-set assertion in
// `e2e/tickets-api-replies.spec.ts`, for both of the routes that answer it.

// The list's answer: seven fields, and the narrowing is the point rather than
// an oversight.
//
// `id` is drawn nowhere and stays, because the row's React key reads it and so
// does the link to the detail page. `assignedToId` has no reader here — the
// table shows no Assigned column.
//
// `body` and `bodyHtml` fail rule 1 and would be expensive under rule 2: a list
// renders neither, and `bodyHtml` is the raw column that may be rendered
// nowhere (see `prisma/schema.prisma`). `bodyHtmlSanitized` is out for the same
// reason as `body` — a list has nowhere to put it. `updatedAt` and
// `subjectNormalized` stay out too, which is also what gives the specs' sorted
// key-set assertion teeth.
//
// **Two other lists have to stay a subset of this one, and nothing enforces
// either:** `TICKET_SORT_FIELDS` in `core/schemas/tickets.ts`, and the columns
// `searchFilter` matches on in `tickets.routes.ts`. Order rows by, or search
// in, a column this select refuses to return and the column leaks anyway —
// which rows come back, and now `total` as well, tells the caller what the
// hidden value holds. **Narrowing this list is the move that breaks that**, so
// check both before removing a field.
export const TICKET_LIST_FIELDS = {
  id: true,
  subject: true,
  status: true,
  category: true,
  senderName: true,
  senderEmail: true,
  createdAt: true,
};

// One ticket, for the detail page. The list's seven plus the three things only
// a page showing one ticket has room for.
//
// **`bodyHtmlSanitized` is in and `bodyHtml` is not, which is the whole reason
// this constant is written out rather than spread from the webhook's.** The raw
// column may be rendered nowhere; the derived one is what a consumer reads.
// **Nothing in this file enforces that**, and the three lists sitting together
// is legibility rather than a gate: selecting the raw column here passes `tsc`,
// oxlint and Prisma alike. What refuses it is a spec per answer shape —
// `e2e/tickets-api-detail.spec.ts` since 2026-11-22, beside the list's in
// a spec of its own.
// Each asserts the whole sorted key set against a hand-written array in
// `e2e/support/`, never `Object.keys` of the constant under test.
//
// **So the gap that is left is the fourth shape.** Add one here and nothing
// stands in front of it until somebody writes its own array and asserts
// against it; the three that exist are not a rule a new one inherits.
//
// `assignedTo` is a relation hop rather than the scalar `assignedToId`, because
// the page prints a name and an id renders as nothing a person can read. It is
// the first nested `select` in this server. **Since `PATCH /api/tickets/:id`
// (2026-11-24) it is also what that route answers with**, so the one shape
// describes both reading a ticket and changing who holds it — which is why
// assignment added no fourth entry to this file.
//
// It carries no `deletedAt` filter, so a ticket assigned to somebody whose
// account was later deleted still reports that person's name. **Deliberate**:
// the ticket genuinely is assigned, and "Unassigned" would be a lie that hides
// the one thing worth doing about it, which is to hand the ticket to somebody
// who is still here. `GET /api/agents` does filter them out, so the name is
// shown and cannot be chosen — see `client/.../AssigneeSelect.tsx`, which keeps
// the current assignee as an option for exactly this case.
//
// **`updatedAt` landed here with that PATCH, which is what this comment said
// would happen.** It read "deliberately out: no endpoint can change a ticket,
// so it equals `createdAt` on every row and a 'Last updated' line would be
// telling the reader something untrue-by-accident. It lands with `PATCH`." An
// assignment is a change a reader can want the time of, and `@updatedAt` in
// `schema.prisma` is what moves the column. It stays out of the other two
// answers: a list has nowhere to put it, and the webhook's caller is told the
// row was created a moment ago.
// `subjectNormalized` stays out everywhere — it is the duplicate guard's
// working column, not anybody's answer.
export const TICKET_DETAIL_FIELDS = {
  id: true,
  subject: true,
  body: true,
  bodyHtmlSanitized: true,
  status: true,
  category: true,
  senderName: true,
  senderEmail: true,
  assignedTo: { select: { id: true, name: true } },
  createdAt: true,
  updatedAt: true,
};

// The webhook's answer, and the only one of the three that carries the raw
// `bodyHtml`.
//
// **It was `PUBLIC_TICKET_FIELDS` until 2026-11-21**, and the rename is about
// exactly that member: "public" reads as an invitation to reuse a constant for
// an answer it was not written for. This one describes *the webhook's* answer
// and nothing else.
//
// The raw column is in here because the caller already holds those bytes — it
// posted them a moment ago — and because a spec needs to read it back to prove
// the original was not sanitised in place. No other answer carries it.
export const WEBHOOK_ANSWER_FIELDS = {
  id: true,
  subject: true,
  body: true,
  bodyHtml: true,
  bodyHtmlSanitized: true,
  status: true,
  category: true,
  senderName: true,
  senderEmail: true,
  assignedToId: true,
  createdAt: true,
};

// A reply on a ticket's thread — **the fourth answer shape, and the first in
// this file that is not a ticket.**
//
// Both reply routes answer it, the way `GET` and `PATCH /api/tickets/:id` share
// `TICKET_DETAIL_FIELDS`, so one array guards reading a thread and posting to
// it. What it does *not* inherit is any of the three key-set specs above: this
// shape stands behind `ALLOWED_REPLY_FIELDS` in `e2e/support/tickets.ts` and
// nothing else.
//
// **`ticketId` is out, and that absence is what gives the assertion teeth** —
// the role `updatedAt` and `subjectNormalized` play for the three above. The
// caller named the ticket in the path, so echoing it back is one more field
// that could disagree with the request, which is the reasoning both paginated
// lists use for not echoing `page`.
//
// **`author` is the relation hop and `authorId` is out**, because a thread line
// prints a name and an id renders as nothing a person can read — the same
// decision `assignedTo` makes. It selects **`name` alone** where that one
// selects `{ id, name }`, and the difference is a reader: the assignee dropdown
// submits an id, a thread line has nothing to submit. `security-reviewer`
// already called the id in `assignedTo` "an opaque UUID that buys nothing", so
// the narrower hop is the better default; the id comes back the day something
// needs it.
//
// `author` is `null` on a customer reply, which is what `senderType` exists to
// explain. The client models the pair as a discriminated union so "an agent
// reply with no author" cannot be spelled there; nothing on this side enforces
// it, and the API spec is what asserts the two agree — in both directions.
export const REPLY_FIELDS = {
  id: true,
  body: true,
  senderType: true,
  author: { select: { name: true } },
  createdAt: true,
};
