import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
} from "@playwright/test";
import { AGENT, API_URL, signInViaApi } from "./auth";
import {
  newInboundEmail,
  sendEmailExpectingNewTicket,
  type TicketResponse,
} from "./inbound-email";

export const TICKETS_URL = `${API_URL}/api/tickets`;

/**
 * Exactly the fields `GET /api/tickets` selects, hand-written and sorted — not
 * `Object.keys(TICKET_LIST_FIELDS)`, because a spec that read the value under
 * test could never notice the server reading the wrong one.
 *
 * **That last sentence used to end "— that constant is not exported for the
 * same reason", and it stopped being true on 2026-11-22**, when the three
 * ticket allow-lists moved into `server/src/tickets/ticket-fields.ts` and all
 * three were exported so one file could hold them. Nothing imports
 * `TICKET_LIST_FIELDS` outside the server, and nothing here may: the reason
 * this array is written by hand never depended on the constant being private.
 *
 * What is *absent* here is the point. `body` and `bodyHtml` are in the
 * webhook's answer (`ALLOWED_TICKET_FIELDS` in support/inbound-email.ts) and
 * deliberately not in this one: a list renders neither, and `bodyHtml` is
 * stored unsanitised. This array is the only thing stopping someone
 * "simplifying" the route into reusing the webhook's wider constant.
 * `assignedToId` and `updatedAt` are out too.
 */
export const ALLOWED_TICKET_LIST_FIELDS = [
  "category",
  "createdAt",
  "id",
  "senderEmail",
  "senderName",
  "status",
  "subject",
];

/**
 * Exactly the fields `GET /api/tickets/:id` selects, hand-written and sorted,
 * for the same reason as the array above.
 *
 * **The absences are the whole point, and they are not the list's absences.**
 * `body` and `bodyHtmlSanitized` are *here* and not in the list, because one
 * ticket has room for the customer's message and a table does not. What must
 * never appear is **`bodyHtml`**: the raw column the webhook stored, which
 * `server/src/tickets/sanitize-body-html.ts` says may be read by nothing. That
 * module had warned in advance that a detail route selecting the raw column
 * would pass every gate there was; this array is what closed it.
 *
 * (An earlier version of this comment put that warning in quotation marks as
 * though copied from the module. It was a paraphrase, and the sentence it
 * quoted existed in no file — checked at `bdbb2d0` and at HEAD. Flagged by the
 * Standards reviewer on 2026-11-22, and worth recording in a repo whose rules
 * turn on exact quoted claims.)
 *
 * `assignedTo` is the relation rather than the scalar `assignedToId`, so the
 * answer carries a name somebody can read. `subjectNormalized` is out, as
 * everywhere.
 *
 * **`updatedAt` joined this list on 2026-11-24 and is still out of the other
 * two**, which is what keeps the assertion sharp. It was absent from all three
 * while every ticket was written once by the webhook and never changed, so the
 * column equalled `createdAt` on every row and said nothing; assignment is the
 * first thing that moves it, and this is the only answer with a reader for it.
 * `PATCH /api/tickets/:id` selects the same constant, so both verbs are held to
 * this one array.
 */
export const ALLOWED_TICKET_DETAIL_FIELDS = [
  "assignedTo",
  "body",
  "bodyHtmlSanitized",
  "category",
  "createdAt",
  "id",
  "senderEmail",
  "senderName",
  "status",
  "subject",
  "updatedAt",
];

/**
 * Exactly the fields both reply routes select, hand-written and sorted — the
 * same rule the two arrays above follow, and for the same reason: a spec that
 * read `REPLY_FIELDS` could never notice the server reading the wrong one.
 *
 * **The fourth answer shape, and the first here that is not a ticket.** The
 * three arrays above cover the list, the webhook's echo and the detail (which
 * `PATCH` shares), and `server/src/tickets/ticket-fields.ts` warns twice that a
 * fourth inherits none of them. This array is what stands in front of it, for
 * both `GET` and `POST /api/tickets/:id/replies`.
 *
 * What is *absent* is the point again. `ticketId` is out — the caller named the
 * ticket in the path, so echoing it back is one more field that could disagree
 * with the request. `authorId` is out because `author` is the relation hop, and
 * that hop carries **`name` alone** where `assignedTo` carries `{ id, name }`:
 * a dropdown submits an id and a line in a thread has nothing to submit. Assert
 * the nested shape with `toEqual`, which is exact, so an `id` or an `email`
 * creeping in goes red.
 */
export const ALLOWED_REPLY_FIELDS = [
  "author",
  "body",
  "createdAt",
  "id",
  "senderType",
];

/**
 * One reply as the API answers it.
 *
 * Hand-written like the arrays above, and for the softer half of the same
 * reason: it is what the specs read through, so deriving it from the client's
 * `Reply` type would let one wrong shape satisfy both. `author` is loose here —
 * a `Record` rather than the client's discriminated union — because half these
 * specs assert the *pairing* of `senderType` with `author`, and a type that
 * already guaranteed it would make those assertions unwritable.
 */
export type ReplyResponse = {
  id: number;
  body: string;
  senderType: string;
  author: { name: string } | null;
  createdAt: string;
};

/** The thread of one ticket. The status is the caller's to assert. */
export function readReplies(request: APIRequestContext, id: string | number) {
  return request.get(`${TICKETS_URL}/${id}/replies`);
}

/**
 * `POST /api/tickets/:id/replies` with whatever body a spec wants to send.
 *
 * An open record for the same reason `patchTicket` takes one: half these specs
 * post `{}`, a blank body, or a key the schema strips, and proving the refusal
 * or the strip should not need a cast at the call site.
 */
export function postReply(
  request: APIRequestContext,
  id: string | number,
  data: Record<string, unknown>,
) {
  return request.post(`${TICKETS_URL}/${id}/replies`, { data });
}

/**
 * The thread, asserted to have been answered, as an array.
 *
 * **No paging, unlike `readAllTickets`**, because the endpoint takes no
 * `?page=` — a thread answers whole. If that changes, this is the helper that
 * has to learn about it, and every `toContain` in the reply specs depends on it.
 */
export async function readAllReplies(
  request: APIRequestContext,
  id: string | number,
) {
  const response = await readReplies(request, id);

  expect(response.status()).toBe(200);

  const body = (await response.json()) as { replies: ReplyResponse[] };

  return body.replies;
}

/**
 * `POST /api/tickets/:id/polish-reply` with whatever body a spec wants to send.
 *
 * An open record for the same reason `postReply` takes one: most of these specs
 * send a draft the schema refuses, or a key it strips.
 *
 * **No helper asserts a 200 here, because the E2E run cannot reach a model.**
 * `server/.env.test` points `OPENAI_BASE_URL` at a dead port, so every call on
 * this route answers `502 polish_failed` — which is what makes the refusals
 * above it worth asserting: each one has to be decided before the provider is
 * ever dialled.
 */
export function polishReply(
  request: APIRequestContext,
  id: string | number,
  data: Record<string, unknown>,
) {
  return request.post(`${TICKETS_URL}/${id}/polish-reply`, { data });
}

/**
 * `POST /api/tickets/:id/summary` with whatever body a spec wants to send.
 *
 * An open record for the same reason `polishReply` takes one: most of these
 * specs send a target the schema refuses, or no target at all.
 *
 * **No helper asserts a 200 here either, and the reason is the same one.**
 * `server/.env.test` points `OPENAI_BASE_URL` at a dead port, so a request that
 * passes every check answers `502 summary_failed` — which is what makes the
 * refusals worth asserting one at a time: each has to be decided before the
 * provider is dialled, and a 400 or a 404 says where it stopped.
 *
 * The text being summarized is never in this body — the route reads it off the
 * rows — so a spec that wants different content creates a different ticket.
 */
export function summarizeTicket(
  request: APIRequestContext,
  id: string | number,
  data: Record<string, unknown>,
) {
  return request.post(`${TICKETS_URL}/${id}/summary`, { data });
}

/**
 * `PATCH /api/tickets/:id` with whatever body a spec wants to send.
 *
 * The body is an open record so a spec can post `{}`, a wrong type, or a key
 * the schema does not know, and prove the refusal or the strip without a cast
 * at the call site — the same shape `postInboundEmail` takes and for the same
 * reason. Nothing is asserted about the status: half these specs are about the
 * status being a refusal.
 */
export function patchTicket(
  request: APIRequestContext,
  id: string | number,
  data: Record<string, unknown>,
) {
  return request.patch(`${TICKETS_URL}/${id}`, { data });
}

/**
 * Hands a ticket to somebody, or puts it back in the shared pool with `null`.
 *
 * One typed half of `patchTicket` above. `null` is a value the caller means
 * rather than a field left out, so it is spelled as an argument and not as an
 * absence — and that is still the distinction the endpoint draws, even though
 * **the key stopped being required on 2026-11-26**: a body changing only the
 * status names no assignee at all, while `{ assignedToId: null }` asks for the
 * shared pool.
 *
 * It is no longer the only body the app sends, which is why there is no
 * matching `updateStatus` helper beside it: the status and category specs pass
 * their bodies to `patchTicket` directly, because half of what they assert is
 * about bodies carrying more than one field.
 */
export function assignTicket(
  request: APIRequestContext,
  id: string | number,
  assignedToId: string | null,
) {
  return patchTicket(request, id, { assignedToId });
}

/** One ticket, by id. The status is the caller's to assert. */
export function readTicket(request: APIRequestContext, id: string | number) {
  return request.get(`${TICKETS_URL}/${id}`);
}

/** One page of the list, exactly as the endpoint answers it. */
export async function readTicketPage(
  request: APIRequestContext,
  params?: Record<string, string>,
) {
  const response = await request.get(TICKETS_URL, params && { params });

  // Asserted here so a failure lands on the line that broke rather than later
  // on a confusing `undefined`.
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    tickets: Record<string, unknown>[];
    total: number;
  };
}

/**
 * **Every row the list answers, across every page**, in the order the server
 * put them in.
 *
 * It lived in `tickets-api.spec.ts` until 2026-11-19, when
 * `tickets-api-filter.spec.ts` became a second caller — the same rule that put
 * `createUserViaApi` in support/users.ts. It read one request until
 * 2026-11-21, when `?page=` made that one request ten rows, and **every caller
 * here asks a question about the whole matching set**: "is the ticket I created
 * in the answer", "does AAA sort before ZZZ". Capping those at the first page
 * would not have failed loudly — `indexOf` answers `-1` for a row that was
 * simply on page 2, and `-1 < 4` is true, so a sorting test would have gone on
 * passing while proving nothing. Paging here keeps every existing assertion
 * meaning what it says.
 *
 * **In the default order, concurrent inserts can duplicate a row in this list
 * but cannot hide one.** A ticket another worker creates lands at the *front* of
 * `createdAt desc`, so the rows after it shift later and a page boundary
 * re-reads a row already collected; nothing moves a row earlier, so nothing is
 * skipped. A repeat is harmless to `toContain` and to a relative-order
 * assertion; **a count or a position would not be, and no caller may assert
 * one** — the rule `newSearchToken` above spells out.
 *
 * **That argument does not carry to `?sortBy=subject` or `?sortBy=senderName`,
 * and saying so is the whole point of this paragraph** (raised by
 * `clean-code-reviewer`, 2026-11-21). Another worker's ticket can sort
 * *between* rows already collected and push an unread row backwards across a
 * page boundary, where it is never read at all — and the assertion that then
 * passes vacuously is the ordinary one: `indexOf` answers `-1` for the missing
 * row and `-1 < 4` is true. So **a caller sorting by anything but the default
 * must narrow the answer to rows it created** (`search` with its own token, the
 * way the three sorting tests in tickets-api.spec.ts now do) and assert
 * `toContain` before comparing positions.
 *
 * `page` is sent as a plain number on every request, including the first, so a
 * caller's own `params` cannot collide with it silently.
 *
 * **Named `readAllTickets`, not `readTicketList`** (renamed 2026-11-21): it
 * makes one HTTP request per page, and the old name said nothing about that at
 * a call site. `readTicketPage` above is the single-request half, and the pair
 * now matches `readUserPage` / `readAllUsers` in support/users.ts.
 */
export async function readAllTickets(
  request: APIRequestContext,
  params?: Record<string, string>,
) {
  const rows: Record<string, unknown>[] = [];

  for (let page = 1; ; page += 1) {
    // A loop that reads a page, collects it and asks for the next one has to
    // end somewhere even if the endpoint answers something impossible. 50
    // pages is 500 rows, far past anything a run creates, so reaching it means
    // the exit conditions below are wrong rather than the data being large.
    expect(page, "readAllTickets paged far past the end").toBeLessThan(50);

    // `no-await-in-loop` is disabled for this one line, not for the file and
    // not in the config. The rule is about losing parallelism, and there is
    // none to lose here: the condition for asking for page N+1 is the answer
    // to page N — its rows and its total. `Promise.all` would need the page
    // count up front, which is the thing being read. The rule stays on
    // everywhere else, where it has real work to do: the filter spec fans out
    // one request per category with `Promise.all`.
    // eslint-disable-next-line no-await-in-loop
    const { tickets, total } = await readTicketPage(request, {
      ...params,
      page: String(page),
    });
    rows.push(...tickets);

    // Two exits, and both are needed. `rows.length >= total` is the ordinary
    // one; an empty page is the backstop for a `total` that disagrees with the
    // rows — without it a server answering `total: 999` and no rows would spin
    // to the cap above and fail with a confusing message.
    if (tickets.length === 0 || rows.length >= total) return rows;
  }
}

/**
 * A search term no other worker could be holding.
 *
 * Five workers share one `ticket_management_test` database that `globalSetup`
 * truncates once per *run*, so every ticket any spec posts is visible to every
 * other — `support/inbound-email.ts` spells that out at `newSubject`. A filter
 * is a property of the whole table, so a spec can only claim "the row I created
 * is in the answer" or "it is not", never a count or a position.
 *
 * A UUID is also what gives the negative assertions teeth: a search for a fresh
 * token can legitimately be expected to answer *nothing*, which a route or a
 * page that ignores the term fails immediately.
 *
 * It lived twice, as `searchToken()` in `tickets-api-filter.spec.ts` and
 * `filterToken()` in `tickets-filter.spec.ts`, until 2026-11-19 — two names for
 * one body, so `grep` on either found half the uses. Named once here on the
 * same rule that moved `readAllTickets` down: the second caller exists.
 */
export function newSearchToken() {
  return crypto.randomUUID();
}

/**
 * A new ticket whose subject is exactly what the caller asks for.
 *
 * `newInboundEmail(label)` builds the rest, so `label` must be safe inside an
 * email address — it becomes `sender-<label>-<uuid>@test.local`, and a space in
 * it makes the webhook answer 400 before a spec reaches its own assertion.
 */
export function createTicketWithSubject(
  request: APIRequestContext,
  label: string,
  subject: string,
) {
  return sendEmailExpectingNewTicket(request, {
    ...newInboundEmail(label),
    subject,
  });
}

/**
 * An agent session of this helper's own, signed in once per worker.
 *
 * **It exists so `createOpenTicket` below needs nothing of its caller.** A
 * webhook delivery needs no session and most specs sign in *after* creating
 * their rows, so a helper that patched through the caller's context would have
 * forced every one of them to reorder — against a PATCH that is setup rather
 * than anything they assert.
 *
 * **Memoized rather than one context per call, and that is not a
 * micro-optimisation.** Argon2 is deliberately slow and a flake already on
 * record (root `CLAUDE.md`, Known gaps) points at several workers' sign-ins
 * hashing at once; `tickets-api-pagination.spec.ts` creates eleven tickets in
 * one test, so a context per ticket would add eleven hashes to a run that is
 * already the suspect. One per worker process adds five to a whole run.
 *
 * Never disposed: a worker's teardown ends the process, and disposing it would
 * mean tracking whether another test in the same file still wants it.
 */
let agentApiPromise: Promise<APIRequestContext> | null = null;

function agentApi() {
  agentApiPromise ??= (async () => {
    const context = await playwrightRequest.newContext();
    await signInViaApi(context, AGENT);
    return context;
  })();

  return agentApiPromise;
}

/**
 * A ticket the list will actually show.
 *
 * **Since 2026-12-08 a webhook delivery does not produce one.** A new ticket
 * lands in `new`, the auto-resolve worker moves it to `processing`, and
 * `GET /api/tickets` hides both — so a spec about sorting, filtering,
 * pagination or opening a row from the list has to put its rows in a state a
 * person would see them in. That is this helper: create, then
 * `PATCH { status: "open" }`.
 *
 * **It also takes the ticket away from the worker**, which is what makes these
 * specs deterministic rather than merely passing. The E2E run points
 * `OPENAI_BASE_URL` at a dead port, so the worker fails three times and stamps
 * `open` itself a few seconds later — a spec that waited for that would be
 * racing a retry with backoff. `open` is outside the two statuses the worker's
 * `WHERE` accepts, so this PATCH ends its claim on the row.
 *
 * Who it is **not** for: the webhook's own specs, which are about what a
 * delivery answers, and the reply specs' `status` assertions, which are about
 * what posting a reply leaves alone. Both want the row exactly as it arrived.
 */
export async function createOpenTicket(
  request: APIRequestContext,
  label: string,
  subject: string,
): Promise<TicketResponse> {
  const ticket = await createTicketWithSubject(request, label, subject);

  return openTicket(ticket);
}

/**
 * The same thing for a caller that builds the email itself.
 *
 * Two creators, so two of these: `createOpenTicket` mirrors
 * `createTicketWithSubject` and this one mirrors `sendEmailExpectingNewTicket`,
 * with `openTicket` below as the half they share. Three names for one idea is
 * worth it here because it keeps every call site a one-word change from what it
 * said before — a `PATCH` that is setup should not restructure a spec.
 */
export async function createOpenTicketFromEmail(
  request: APIRequestContext,
  email: Parameters<typeof sendEmailExpectingNewTicket>[1],
): Promise<TicketResponse> {
  return openTicket(await sendEmailExpectingNewTicket(request, email));
}

/**
 * Moves one already-created ticket to `open` and answers it as it now stands.
 *
 * Split from `createOpenTicket` for the callers that build the email
 * themselves — a spec about searching by sender address needs that address to
 * be its own, which `newInboundEmail` does not let it choose.
 *
 * The answer is the webhook's own object with `status` corrected rather than
 * the PATCH's — those are two different answer shapes (`WEBHOOK_ANSWER_FIELDS`
 * against `TICKET_DETAIL_FIELDS`), and a caller that received the detail shape
 * here would quietly start depending on fields a delivery does not carry.
 */
export async function openTicket(
  ticket: TicketResponse,
): Promise<TicketResponse> {
  const response = await (await agentApi()).patch(`${TICKETS_URL}/${ticket.id}`, {
    data: { status: "open" },
  });

  // Asserted here so a failure lands on the line that broke rather than later
  // on an empty list, which reads as the feature being wrong.
  expect(response.status()).toBe(200);

  return { ...ticket, status: "open" };
}

/** The ids of every row the list answers, in the order it answered them. */
export async function readTicketIds(
  request: APIRequestContext,
  params?: Record<string, string>,
) {
  return (await readAllTickets(request, params)).map((ticket) => ticket.id);
}
