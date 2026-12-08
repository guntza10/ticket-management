import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, signInViaApi } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingExistingTicket,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import { findAgentId } from "./support/users";
import {
  ALLOWED_REPLY_FIELDS,
  ALLOWED_TICKET_DETAIL_FIELDS,
  assignTicket,
  createOpenTicketFromEmail,
  postReply,
  readAllReplies,
  readReplies,
  readTicket,
} from "./support/tickets";

// GET and POST /api/tickets/:id/replies — a ticket's thread, and the app's
// first endpoint that needs to know *who* is calling.
//
// Every ticket here is created through the webhook rather than seeded, so each
// test owns its row and its thread: five workers share one truncated-per-run
// database, and an id is the only identity that cannot collide. Nothing here
// asserts a thread length across tickets for the same reason.
//
// A reply is the only row in the app a *person* creates from nothing, so the
// author assertions below are not ceremony: `authorId` comes off
// `res.locals.session`, which `requireAdmin` was the only reader of until this
// endpoint existed.

test.describe("Reply API — who may read a thread", () => {
  test("is 401 without a session", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-401"),
    );

    const response = await readReplies(request, ticket.id);

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // The same authorization decision the list and the detail made, asserted
  // again because this is a different router entry: `requireAuth` alone, no
  // `requireAdmin`. Replying to customers is listed for both roles in
  // `_resources/project/requirements.md` §1.
  test("answers an agent session", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-agent"),
    );

    await signInViaApi(request, AGENT);
    const response = await readReplies(request, ticket.id);

    expect(response.status()).toBe(200);
  });

  test("answers an admin session too", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-admin"),
    );

    await signInViaApi(request, ADMIN);
    const response = await readReplies(request, ticket.id);

    expect(response.status()).toBe(200);
  });

  // No per-row check, which is correct today: §2 puts tickets in a shared pool
  // any agent may work. **The day a ticket belongs to the person holding it,
  // this test is what has to change** rather than something that quietly goes
  // on passing for a new reason — the same role the detail route's equivalent
  // plays, and it is tracked in the root CLAUDE.md's Known gaps.
  test("lets an agent read the thread of a ticket somebody else is holding", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-not-mine"),
    );

    await signInViaApi(request, ADMIN);
    const adminId = await findAgentId(request, ADMIN.name);
    await assignTicket(request, ticket.id, adminId);

    await signInViaApi(request, AGENT);
    const response = await readReplies(request, ticket.id);

    expect(response.status()).toBe(200);
  });
});

test.describe("Reply API — what a thread answers", () => {
  // **200 with an empty array, not a 404**, and this is the test that proves the
  // route's one `findUnique` with a nested select earns its shape: a bare
  // `reply.findMany({ where: { ticketId } })` answers `[]` to a ticket that does
  // not exist *and* to one nobody has answered, and those are two different
  // things to tell a caller.
  test("answers an empty thread for a ticket nobody has replied to", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-empty"),
    );

    await signInViaApi(request, AGENT);
    const response = await readReplies(request, ticket.id);

    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ replies: [] });
  });

  // The key-set spec for the fourth answer shape. `ticket-fields.ts` warns
  // twice that a new shape inherits none of the three that existed, so this
  // and the nested assertion below are the whole of what stands in front of it.
  test("carries the reply fields and nothing else", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-fields"),
    );

    await signInViaApi(request, AGENT);
    await postReply(request, ticket.id, { body: "a reply" });

    const [reply] = await readAllReplies(request, ticket.id);

    expect(Object.keys(reply ?? {}).sort()).toEqual(ALLOWED_REPLY_FIELDS);
  });

  // `toEqual` is exact, so this is the *nested* key set as well as the value:
  // an `id` or an `email` appearing under `author` turns it red. That matters
  // because `assignedTo` next door does carry an id, so the narrower hop here
  // is a decision somebody could undo by copying the wrong neighbour.
  test("names the author of an agent reply and nothing else about them", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-author"),
    );

    await signInViaApi(request, AGENT);
    await postReply(request, ticket.id, { body: "mine" });

    const [reply] = await readAllReplies(request, ticket.id);

    expect(reply).toMatchObject({
      author: { name: AGENT.name },
      senderType: "agent",
    });
  });

  // The other half of the discriminated union the client models: a customer
  // reply has no `user` row to point at, and `senderType` is what says the null
  // author is the shape rather than a missing join. Written by the webhook,
  // which is the only thing that can produce one.
  test("leaves the author null on a customer reply", async ({ request }) => {
    const email = newInboundEmail("replies-customer");
    const ticket = await sendEmailExpectingNewTicket(request, email);

    // The webhook is the only thing that can write a customer reply, and
    // `sendEmailExpectingExistingTicket` is the duplicate guard matching —
    // which since 2026-11-27 means "appended to the thread" rather than
    // "discarded". The 200 that helper asserts *is* the guard firing.
    await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
      body: "the customer wrote again",
    });

    await signInViaApi(request, AGENT);
    const [reply] = await readAllReplies(request, ticket.id);

    expect(reply).toMatchObject({
      senderType: "customer",
      author: null,
      body: "the customer wrote again",
    });
  });

  // Oldest first, which is `createdAt asc, id asc`. The second key is not
  // decoration: three replies posted in one request each can share a
  // millisecond, and Postgres promises nothing inside an equal key.
  test("answers the thread oldest first", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("replies-order"),
    );

    await signInViaApi(request, AGENT);
    // Three statements rather than a loop or a `Promise.all`, because the
    // sequencing is the subject: posted in parallel they would race and the
    // order this test reads back would be whatever Postgres happened to write.
    // Writing them out also satisfies `no-await-in-loop` honestly instead of
    // disabling it.
    await postReply(request, ticket.id, { body: "first" });
    await postReply(request, ticket.id, { body: "second" });
    await postReply(request, ticket.id, { body: "third" });

    const replies = await readAllReplies(request, ticket.id);

    expect(replies.map((reply) => reply.body)).toEqual([
      "first",
      "second",
      "third",
    ]);
  });
});

test.describe("Reply API — posting one", () => {
  test("is 401 without a session", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-post-401"),
    );

    const response = await postReply(request, ticket.id, { body: "nope" });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  test("is 201 and attributes the reply to the caller", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-post-201"),
    );

    await signInViaApi(request, AGENT);
    const response = await postReply(request, ticket.id, { body: "on it" });

    expect(response.status()).toBe(201);
    const { reply } = (await response.json()) as {
      reply: Record<string, unknown>;
    };
    expect(Object.keys(reply).sort()).toEqual(ALLOWED_REPLY_FIELDS);
    expect(reply).toMatchObject({
      author: { name: AGENT.name },
      senderType: "agent",
      body: "on it",
    });
  });

  // The schema leaves both keys out, so zod strips them: a body asking to post
  // as somebody else, or as the customer, is **ignored rather than refused** —
  // the same decision `POST /api/users` makes about `role`. Asserted together
  // because they are one rule with two spellings, and the admin's real id is
  // used rather than a made-up one so the test cannot pass merely because the
  // value was invalid.
  test("ignores an authorId and a senderType sent in the body", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-post-strip"),
    );

    await signInViaApi(request, ADMIN);
    const adminId = await findAgentId(request, ADMIN.name);

    await signInViaApi(request, AGENT);
    const response = await postReply(request, ticket.id, {
      body: "whose is this",
      authorId: adminId,
      senderType: "customer",
    });

    expect(response.status()).toBe(201);
    const { reply } = (await response.json()) as {
      reply: Record<string, unknown>;
    };
    expect(reply).toMatchObject({
      author: { name: AGENT.name },
      senderType: "agent",
    });
  });

  // The house rule for a mutation spec: the answer agreeing with itself proves
  // nothing about what was written. A second read is what says the row landed.
  test("a second read agrees with what was answered", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-post-reread"),
    );

    await signInViaApi(request, AGENT);
    const response = await postReply(request, ticket.id, { body: "stored?" });
    const { reply } = (await response.json()) as { reply: { id: number } };

    const replies = await readAllReplies(request, ticket.id);

    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ id: reply.id, body: "stored?" });
  });

  // §2's shared pool on the *write* side. The equivalent in
  // `tickets-api-assign.spec.ts` exists only because this file's docs claimed
  // it did and the Standards reviewer checked, so it is written here from the
  // start rather than assumed.
  test("lets an agent reply to a ticket another agent is holding", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-post-not-mine"),
    );

    await signInViaApi(request, ADMIN);
    const adminId = await findAgentId(request, ADMIN.name);
    await assignTicket(request, ticket.id, adminId);

    await signInViaApi(request, AGENT);
    const response = await postReply(request, ticket.id, { body: "helping" });

    expect(response.status()).toBe(201);
  });

  // **The spec that pins "this route does not touch the ticket".** No status
  // change, no transaction, and therefore no `updatedAt` bump — measured
  // through the route on 2026-11-27, where a `PATCH` does move it and a reply
  // does not. Written because the consequence reads oddly on screen ("Last
  // updated" sits above a newer reply) and is the kind of thing somebody
  // later "fixes" without noticing it is a contract.
  test("leaves the ticket's status and updatedAt alone", async ({
    request,
  }) => {
    // Opened first, which is what makes "unchanged" measurable: a ticket in
    // `new` is one the auto-resolve worker is still writing to, so `updatedAt`
    // would move for a reason that is not the reply.
    const email = newInboundEmail("reply-post-untouched");
    const ticket = await createOpenTicketFromEmail(request, email);

    await signInViaApi(request, AGENT);
    const before = await readTicket(request, ticket.id);
    const beforeBody = (await before.json()) as {
      ticket: { status: string; updatedAt: string };
    };

    await postReply(request, ticket.id, { body: "does this change it" });

    const after = await readTicket(request, ticket.id);
    const afterBody = (await after.json()) as {
      ticket: { status: string; updatedAt: string };
    };

    expect(afterBody.ticket.status).toBe("open");
    expect(afterBody.ticket.updatedAt).toBe(beforeBody.ticket.updatedAt);
  });

  // The thread is reachable only through its own endpoint, which is the
  // decision this unit made deliberately — a reply is **not** a field on the
  // detail answer. Without this, "simplifying" the two into one would pass
  // every other spec in the suite.
  test("does not put the thread on GET /api/tickets/:id", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-not-nested"),
    );

    await signInViaApi(request, AGENT);
    await postReply(request, ticket.id, { body: "somewhere" });

    const response = await readTicket(request, ticket.id);
    const { ticket: detail } = (await response.json()) as {
      ticket: Record<string, unknown>;
    };

    expect(Object.keys(detail).sort()).toEqual(ALLOWED_TICKET_DETAIL_FIELDS);
    expect(detail).not.toHaveProperty("replies");
  });
});

test.describe("Reply API — what posting refuses", () => {
  // `.trim()` runs before `.min(1)`, which is what makes the spaces-only case
  // a refusal rather than a stored blank. All four are `invalid_body`: the body
  // is where the caller has to look.
  // `label` is separate from `name` because `newInboundEmail(label)` builds the
  // sender's address out of it — the same split `BLANK_SEARCHES` in
  // `tickets-api-filter.spec.ts` makes, and for the same reason: a space in it
  // produces an invalid email and the webhook answers 400 before the test
  // reaches its own assertion.
  const BAD_BODIES = [
    { name: "a body with no reply in it", label: "reply-bad-empty", data: {} },
    { name: "a blank reply", label: "reply-bad-blank", data: { body: "" } },
    {
      name: "a reply of only spaces",
      label: "reply-bad-spaces",
      data: { body: "   " },
    },
    // U+0000 is a legal JSON string and `.trim()` does not remove it, because
    // it is not JS whitespace. Postgres `text` cannot store it, so without the
    // `hasNulByte` refine in `core/schemas/replies.ts` this reaches the driver,
    // which throws a `DriverAdapterError` no catch here matches — and the route
    // answers 500. The third field in the app to need that guard, which is what
    // moved it into `core/`.
    {
      name: "a reply holding a byte Postgres cannot store",
      label: "reply-bad-nul",
      data: { body: "a\u0000b" },
    },
    // 64 KiB is the cap, so one past it. **Not the column's bound** — `text` has
    // none — which is the safe direction: a value this refuses would have stored
    // fine, so the gap is a 400 and never a 500.
    {
      name: "a reply past the length cap",
      label: "reply-bad-long",
      data: { body: "a".repeat(64 * 1024 + 1) },
    },
  ];

  for (const { name, label, data } of BAD_BODIES) {
    test(`is 400 for ${name}`, async ({ request }) => {
      const ticket = await sendEmailExpectingNewTicket(
        request,
        newInboundEmail(label),
      );

      await signInViaApi(request, AGENT);
      const response = await postReply(request, ticket.id, data);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  test("is 404 for a ticket that does not exist", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const response = await postReply(request, 2147483647, { body: "nobody" });

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "ticket_not_found" });
  });

  // Both routes parse the path with `ticketIdParamSchema`, and `2147483648` is
  // the case the detail route was shipped without: `Ticket.id` is `int4` while
  // zod's `.int()` is a *safe*-integer check, so everything in that gap used to
  // reach Prisma and answer 500. The lesson is the repo's own — a schema bound
  // that is not the column's bound is a 500 waiting in the gap between them.
  const BAD_IDS = ["abc", "0", "-1", "1.5", "2147483648"];

  for (const id of BAD_IDS) {
    test(`is 400 for a GET with an id of ${id}`, async ({ request }) => {
      await signInViaApi(request, AGENT);

      const response = await readReplies(request, id);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_params" });
    });

    test(`is 400 for a POST with an id of ${id}`, async ({ request }) => {
      await signInViaApi(request, AGENT);

      const response = await postReply(request, id, { body: "anywhere" });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_params" });
    });
  }
});
