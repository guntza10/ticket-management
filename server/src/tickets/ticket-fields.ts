// What each of this module's three answers is allowed to select.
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
// **Three constants, not one**, and that does not contradict the "one exported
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
// `tickets-api.spec.ts` and the webhook's in `webhook-inbound-email.spec.ts`.
// Each asserts the whole sorted key set against a hand-written array in
// `e2e/support/`, never `Object.keys` of the constant under test.
//
// **So the gap that is left is the fourth shape.** Add one here and nothing
// stands in front of it until somebody writes its own array and asserts
// against it; the three that exist are not a rule a new one inherits.
//
// `assignedTo` is a relation hop rather than the scalar `assignedToId`, because
// the page prints a name and an id renders as nothing a person can read. It is
// the first nested `select` in this server. Nothing can assign a ticket yet, so
// it is `null` on every row today and the page says "Unassigned" — the field is
// here because the page reads it, not because the data is interesting.
//
// `updatedAt` is deliberately out: no endpoint can change a ticket, so it
// equals `createdAt` on every row and a "Last updated" line would be telling
// the reader something untrue-by-accident. It lands with `PATCH`.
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
