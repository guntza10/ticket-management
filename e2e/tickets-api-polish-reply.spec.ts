import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, signInViaApi } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import { polishReply, readAllReplies, readTicket } from "./support/tickets";

// POST /api/tickets/:id/polish-reply — the app's first route that spends money.
//
// **No test here reaches a model, and that is the point of the file.**
// `server/.env.test` sets a fake key and points `OPENAI_BASE_URL` at a dead
// port, so the provider call always fails and the happy path is unreachable
// from this layer. What is reachable is every refusal — and each one has to be
// decided *before* the provider is dialled, which is the whole contract of a
// route whose cost is per request.
//
// So `502 polish_failed` is the signal that a request got all the way through
// the guard, the two parses and the ticket lookup. A 400 or a 404 means it was
// refused on the way, and which of the two says where.
//
// Every ticket is created through the webhook rather than seeded, so each test
// owns its row: five workers share one truncated-per-run database.

// Hardcoded rather than imported from `core/`, the way both pagination specs
// hardcode `PAGE_SIZE`: a spec that read the value under test could never
// notice the server reading the wrong one. `ReplyForm.test.tsx` imports it
// instead, correctly — there the cap is the component's own input, not the
// thing being checked.
const REPLY_BODY_MAX_LENGTH = 64 * 1024;

test.describe("Polish API — who may call it", () => {
  test("is 401 without a session", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-401"),
    );

    const response = await polishReply(request, ticket.id, { draft: "hello" });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // The guard runs before either parse and before the lookup, so a request that
  // is wrong in every other way still answers 401 rather than leaking which of
  // its other faults would have been reported first.
  test("is 401 before a bad id or a bad body is judged", async ({ request }) => {
    const response = await polishReply(request, "abc", { draft: "" });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // The same authorization decision the rest of the resource makes:
  // `requireAuth` alone. Working tickets is what an agent is for, so polishing
  // a reply cannot be an admin's privilege.
  test("lets an agent through to the model", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-agent"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, {
      draft: "we will send a tech tomorrow",
    });

    expect(response.status()).toBe(502);
  });

  test("lets an admin through to the model too", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-admin"),
    );

    await signInViaApi(request, ADMIN);
    const response = await polishReply(request, ticket.id, {
      draft: "we will send a tech tomorrow",
    });

    expect(response.status()).toBe(502);
  });
});

test.describe("Polish API — what it refuses before calling the model", () => {
  // The same six ids every route under this mount refuses, because they go
  // through one `ticketIdParamSchema`. `2147483648` is a valid *safe* integer
  // one past `int4`, which answered 500 on the detail route until a `.max()`
  // was added.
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

      const response = await polishReply(request, id, { draft: "hello" });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_params" });
    });
  }

  test("is 404 for a ticket that does not exist", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const response = await polishReply(request, 2_147_483_647, {
      draft: "hello",
    });

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "ticket_not_found" });
  });

  // The body is parsed before the lookup, so a request that is wrong in both
  // ways reports the body. Asserted because the opposite order would mean a
  // caller probing for which ids exist could do it with an empty draft and
  // never pay — the lookup is cheap, but the order is still a contract.
  test("reports a bad body rather than a missing ticket", async ({
    request,
  }) => {
    await signInViaApi(request, AGENT);

    const response = await polishReply(request, 2_147_483_647, { draft: "" });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // One case per way a draft can hold nothing a person typed. The last two are
  // the ones `.trim()` alone does not catch: U+0000 and U+200B are not JS
  // whitespace, so each used to reach the model and cost a request.
  for (const [label, draft] of [
    ["empty", ""],
    ["only spaces", "   "],
    ["only a newline", "\n"],
    ["only a NUL byte", "\u0000"],
    ["only a zero-width space", "\u200b"],
    ["invisible characters mixed", "\u0000\u200b \t"],
  ] as const) {
    test(`is 400 for a draft that is ${label}`, async ({ request }) => {
      const ticket = await sendEmailExpectingNewTicket(
        request,
        newInboundEmail(`polish-blank-${label.replace(/\W+/g, "-")}`),
      );

      await signInViaApi(request, AGENT);
      const response = await polishReply(request, ticket.id, { draft });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  // The cap is the reply's own: a draft is a reply that has not been posted
  // yet, so polishing text nobody could submit is work with no destination.
  // It is also what bounds the bill, since the cost tracks the input.
  test("is 400 for a draft one character over the cap", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-too-long"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, {
      draft: "a".repeat(REPLY_BODY_MAX_LENGTH + 1),
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // **The cap is measured on the raw value, before invisible characters are
  // stripped**, which is the only reason it is on this route: the bill tracks
  // what arrives, not what survives. This draft is one byte over and the byte
  // is a NUL, so moving `.max()` below the transform makes it exactly at the
  // cap and the answer becomes 502 — measured, and the only case in the file
  // that tells the two orders apart.
  test("is 400 for a draft pushed over the cap by a NUL byte", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-over-cap-by-nul"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, {
      draft: "a".repeat(REPLY_BODY_MAX_LENGTH) + "\u0000",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  test("accepts a draft exactly at the cap", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-at-cap"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, {
      draft: "a".repeat(REPLY_BODY_MAX_LENGTH),
    });

    expect(response.status()).toBe(502);
  });

  for (const [label, body] of [
    ["no draft key", {}],
    ["a draft that is null", { draft: null }],
    ["a draft that is a number", { draft: 7 }],
    ["a draft that is an array", { draft: ["hello"] }],
  ] as const) {
    test(`is 400 for ${label}`, async ({ request }) => {
      const ticket = await sendEmailExpectingNewTicket(
        request,
        newInboundEmail(`polish-body-${label.replace(/\W+/g, "-")}`),
      );

      await signInViaApi(request, AGENT);
      const response = await polishReply(request, ticket.id, body);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  // Named for what it proves, which is narrower than it looks: the schema has
  // neither key, and zod drops an unknown key instead of refusing the body. It
  // cannot show the names are *unused* — the route would answer 502 either
  // way, and only a reachable model would tell the difference.
  test("ignores extra keys in the body rather than refusing them", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-strips-names"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, {
      draft: "on it",
      senderName: "Someone Else",
      agentName: "Not Me",
    });

    expect(response.status()).toBe(502);
  });
});

test.describe("Polish API — what it answers and what it leaves alone", () => {
  // The whole 502 body, so a field joining it has to be agreed to here. The
  // route logs the provider's error and answers this instead, which is what
  // keeps a key, a URL or a stack trace out of the response.
  test("answers only an error code when the model cannot be reached", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-502-shape"),
    );

    await signInViaApi(request, AGENT);
    const response = await polishReply(request, ticket.id, { draft: "on it" });

    expect(response.status()).toBe(502);
    expect(await response.json()).toEqual({ error: "polish_failed" });
  });

  // **A POST that is not a write**, which is the one thing about this route a
  // reader is likeliest to assume wrongly. Nothing is stored: no reply joins
  // the thread, and the ticket's own columns do not move — `@updatedAt` is the
  // sharp half, because it would change if the route touched the row at all.
  test("writes nothing at all", async ({ request }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("polish-writes-nothing"),
    );

    await signInViaApi(request, AGENT);

    const before = await readTicket(request, ticket.id);
    const beforeBody = await before.json();

    await polishReply(request, ticket.id, { draft: "on it" });
    await polishReply(request, ticket.id, { draft: "on it again" });

    expect(await readAllReplies(request, ticket.id)).toEqual([]);

    const after = await readTicket(request, ticket.id);

    expect(await after.json()).toEqual(beforeBody);
  });
});
