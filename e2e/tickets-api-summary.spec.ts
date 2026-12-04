import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, signInViaApi } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import {
  TICKETS_URL,
  postReply,
  readAllReplies,
  readTicket,
  summarizeTicket,
} from "./support/tickets";

// POST /api/tickets/:id/summary — the second route in the app that spends
// money, and the first whose input comes entirely off the rows: the body says
// *which part* of a ticket to summarize and nothing about what it says.
//
// **No test here reaches a model, which is the same situation
// `tickets-api-polish-reply.spec.ts` describes and for the same reason.**
// `server/.env.test` sets a fake key and points `OPENAI_BASE_URL` at a dead
// port, so the provider call always fails and the happy path is unreachable
// from this layer. What is reachable is every refusal — and on a route whose
// cost is per request, each one has to be decided *before* the provider is
// dialled.
//
// So `502 summary_failed` is the signal that a request got all the way through
// the guard, both parses, the ticket lookup and the "is there anything to read"
// check. A 400 or a 404 means it was refused on the way, and which of the two
// says where.
//
// Every ticket is created through the webhook rather than seeded, so each test
// owns its row: five workers share one truncated-per-run database.

test.describe("Summary API — who may call it", () => {
  test("is 401 without a session", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-401"),
    );

    const response = await summarizeTicket(request, ticket.id, {
      target: "message",
    });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // The guard is on the router, so it runs before either parse: a request that
  // is wrong in every other way still answers 401 rather than leaking which of
  // its other faults would have been reported first.
  test("is 401 before a bad id or a bad body is judged", async ({
    request,
  }) => {
    const response = await summarizeTicket(request, "abc", {
      target: "everything",
    });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // `requireAuth` alone, the same decision the rest of the resource makes:
  // reading a ticket is what an agent is for, so summarizing one cannot be an
  // admin's privilege.
  test("lets an agent through to the model", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-agent"),
    );

    await signInViaApi(request, AGENT);
    const response = await summarizeTicket(request, ticket.id, {
      target: "message",
    });

    expect(response.status()).toBe(502);
  });

  test("lets an admin through to the model too", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-admin"),
    );

    await signInViaApi(request, ADMIN);
    const response = await summarizeTicket(request, ticket.id, {
      target: "message",
    });

    expect(response.status()).toBe(502);
  });
});

test.describe("Summary API — what it refuses before calling the model", () => {
  // The same six ids every route under this mount refuses, because they go
  // through one `ticketIdParamSchema`. `2147483648` is a valid *safe* integer
  // one past `int4`, which answered 500 on the detail route until a `.max()`
  // was added — the gap between a schema's bound and the column's.
  for (const id of [
    "abc",
    "1.5",
    "0",
    "-1",
    "2147483648",
    "99999999999999999999",
  ]) {
    test(`is 400 for an id of ${id}`, async ({ request }) => {
      await signInViaApi(request, AGENT);

      const response = await summarizeTicket(request, id, {
        target: "message",
      });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_params" });
    });
  }

  // The body is two words wide — `target`, and one of two values — so these are
  // every way of getting it wrong. The unknown-target case is the one that
  // matters most: the route reads the parsed value to choose which summarizer
  // to call, so a third word accepted here would reach that branch.
  for (const [label, body] of [
    ["no target key", {}],
    ["an unknown target", { target: "everything" }],
    ["a target in the wrong case", { target: "Message" }],
    ["a target that is null", { target: null }],
    ["a target that is a number", { target: 7 }],
    ["a target that is an array", { target: ["message"] }],
  ] as const) {
    test(`is 400 for ${label}`, async ({ request }) => {
      const ticket = await sendEmailExpectingNewTicket(
        request,
        newInboundEmail(`summary-body-${label.replace(/\W+/g, "-")}`),
      );

      await signInViaApi(request, AGENT);
      const response = await summarizeTicket(request, ticket.id, body);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  // No body at all, which is what a caller who forgot the payload sends rather
  // than an empty object. It reaches the same parse by a different route:
  // nothing is parsed, so there is no `target` to read.
  test("is 400 for a request carrying no body", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-no-body"),
    );

    await signInViaApi(request, AGENT);
    const response = await request.post(
      `${TICKETS_URL}/${ticket.id}/summary`,
      {},
    );

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // **Posted without the helper, because its record type cannot spell a body
  // that is not an object** — and an array rather than a bare `5`, which never
  // reaches this route at all: `express.json()` runs above every router with
  // `strict` on, so a top-level scalar is refused by the parser and the error
  // handler answers `500 internal_error` (measured through this route). That is
  // a recorded gap belonging to every route in the app, so this spec asserts
  // the half that is this route's: a body JSON accepts and the schema does not.
  test("is 400 for a body that is not an object", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-array-body"),
    );

    await signInViaApi(request, AGENT);
    const response = await request.post(
      `${TICKETS_URL}/${ticket.id}/summary`,
      { data: [{ target: "message" }] },
    );

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  test("is 404 for a ticket that does not exist", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const response = await summarizeTicket(request, 2_147_483_647, {
      target: "message",
    });

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "ticket_not_found" });
  });

  // Both parses run before the lookup, so a request that is wrong in both ways
  // reports the body. The order is a contract on a paid route: it is what says
  // the row is never read on behalf of a caller whose request could not have
  // been served anyway.
  test("reports a bad body rather than a missing ticket", async ({
    request,
  }) => {
    await signInViaApi(request, AGENT);

    const response = await summarizeTicket(request, 2_147_483_647, {
      target: "everything",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // A thread with nothing in it holds nothing the message target does not
  // already cover, so this is a refusal rather than a summary of the opening
  // message under the wrong heading. The browser half of the same rule is that
  // the conversation button is drawn only once there are replies.
  test("is 400 for a conversation on a ticket nobody has replied to", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-empty-thread"),
    );

    await signInViaApi(request, AGENT);
    const response = await summarizeTicket(request, ticket.id, {
      target: "conversation",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "nothing_to_summarize" });
  });

  // One case per way a stored body can hold nothing a person could read. These
  // are reachable rather than theoretical: the webhook's rule on `body` is
  // `.min(1)` with **no** `.trim()`, so each of these is a legal email, and
  // without the check the route would spend a paid request on a blank page.
  // A NUL byte is not among them — that one the webhook itself refuses, so no
  // ticket can hold it.
  for (const [label, body] of [
    ["a single space", " "],
    ["only whitespace", "  \n\t  "],
    ["only a zero-width space", "​"],
    ["invisible characters mixed", "​ \t­"],
  ] as const) {
    test(`is 400 for a message whose body is ${label}`, async ({ request }) => {
      const ticket = await sendEmailExpectingNewTicket(request, {
        ...newInboundEmail(`summary-blank-${label.replace(/\W+/g, "-")}`),
        body,
      });

      await signInViaApi(request, AGENT);
      const response = await summarizeTicket(request, ticket.id, {
        target: "message",
      });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "nothing_to_summarize" });
    });
  }

  // **The other side of the check above, and the reason it reads the replies
  // rather than only the body.** This ticket's opening message is blank, so the
  // message target refuses it — the test above proves that — while the thread
  // holds a sentence somebody wrote, which is a conversation worth summarizing.
  // A check written against `ticket.body` alone would answer 400 here.
  test("summarizes a conversation whose opening message is blank", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("summary-blank-but-answered"),
      body: " ",
    });

    await signInViaApi(request, AGENT);

    const posted = await postReply(request, ticket.id, {
      body: "We have asked the customer what they actually meant.",
    });

    expect(posted.status()).toBe(201);

    const response = await summarizeTicket(request, ticket.id, {
      target: "conversation",
    });

    expect(response.status()).toBe(502);
  });
});

test.describe("Summary API — what it answers and what it leaves alone", () => {
  // The whole 502 body, so a field joining it has to be agreed to here. The
  // route logs the provider's error and answers this instead, which is what
  // keeps a key, a URL, a model name or a stack trace out of the response —
  // and `toEqual` is exact, so the key set is part of the claim.
  test("answers only an error code when the model cannot be reached", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-502-shape"),
    );

    await signInViaApi(request, AGENT);
    const response = await summarizeTicket(request, ticket.id, {
      target: "message",
    });

    expect(response.status()).toBe(502);
    expect(await response.json()).toEqual({ error: "summary_failed" });
  });

  // **A POST that is not a write**, which is the one thing about this route a
  // reader is likeliest to assume wrongly — a summary looks like something
  // worth storing. Nothing is: no reply joins the thread, and the ticket's own
  // columns do not move. `updatedAt` is the sharp half, because `@updatedAt`
  // would change if the route touched the row at all.
  test("writes nothing at all", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-writes-nothing"),
    );

    await signInViaApi(request, AGENT);

    const before = await readTicket(request, ticket.id);
    const beforeBody = await before.json();

    await summarizeTicket(request, ticket.id, { target: "message" });
    await summarizeTicket(request, ticket.id, { target: "message" });

    expect(await readAllReplies(request, ticket.id)).toEqual([]);

    const after = await readTicket(request, ticket.id);

    expect(await after.json()).toEqual(beforeBody);
  });
});
