import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, signInViaApi } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import {
  ALLOWED_TICKET_DETAIL_FIELDS,
  createOpenTicketFromEmail,
  patchTicket,
  readTicket,
} from "./support/tickets";

// PATCH /api/tickets/:id, the `status` and `category` half — added 2026-11-26,
// when the one-field assign route grew into the three-field update route.
//
// **A second file for one endpoint, split by field rather than by verb.** The
// alternative was adding fifteen tests to `tickets-api-assign.spec.ts`, which
// already holds twenty-five and sits just under the 300 code-line cap that
// `max-lines` enforces — a rule that fired once before on a spec file holding
// three verbs, and splitting it was right then too. What the two files share —
// the guard, the id parsing, the `404` — is asserted in that one; this one owns
// the two columns and the cases that only exist because a body can now carry
// more than one field.
//
// Every ticket here is created through the webhook, so each test owns its row:
// five workers share one truncated-per-run database and an id is the only
// identity that cannot collide. **The webhook writes `open` with no category on
// every ticket**, which is what makes these the first specs anywhere able to
// put a ticket into any other state — and therefore the first proof that the
// two columns hold anything but their defaults.

test.describe("Update API — who may change a status or a category", () => {
  test("is 401 without a session", async ({ request }) => {
    // Opened first, so that reading `open` back below says the refused
    // `PATCH` wrote nothing — rather than saying the auto-resolve worker had
    // not reached this row yet, which is what `new` would have left ambiguous.
    const created = await createOpenTicketFromEmail(
      request,
      newInboundEmail("update-401"),
    );

    const response = await patchTicket(request, created.id, {
      status: "closed",
    });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
    // The refusal is not the whole claim: a 401 that had already written the
    // column would be worse than a 200. The guard is on the router, so it
    // answers before the body is parsed — this is what says so. Signing in
    // afterwards is how the row is read back; the `PATCH` above went out
    // without a session, which is what was under test.
    await signInViaApi(request, AGENT);
    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.status).toBe("open");
  });

  // The authorization decision the whole feature turns on, and it has to be
  // asserted on this verb rather than inherited from the reads: resolving a
  // ticket is the ordinary work of an agent, so a `requireAdmin` on this router
  // would leave agents unable to finish anything they start.
  test("lets an agent resolve a ticket", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-agent-status"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      status: "resolved",
    });

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.status).toBe("resolved");
  });

  // An admin can do everything an agent can, which is the other half of having
  // no role check here rather than a second one.
  test("lets an admin classify a ticket", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-admin-category"),
    );

    await signInViaApi(request, ADMIN);
    const response = await patchTicket(request, created.id, {
      category: "refund_request",
    });

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.category).toBe("refund_request");
  });
});

test.describe("Update API — what it writes", () => {
  // The house rule for a mutation spec: a handler that echoed its own input
  // back would satisfy every assertion above this one. The second read is the
  // only thing that proves a column moved.
  test("stores the status rather than echoing it back", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-status-stored"),
    );

    await signInViaApi(request, AGENT);
    await patchTicket(request, created.id, { status: "closed" });

    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.status).toBe("closed");
  });

  test("stores the category rather than echoing it back", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-category-stored"),
    );

    await signInViaApi(request, AGENT);
    await patchTicket(request, created.id, { category: "technical_question" });

    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.category).toBe("technical_question");
  });

  // **`null` is a value the caller means, and this is the only test of it.**
  // `category` is the nullable column, so unclassifying is a real instruction
  // rather than the absence of one — and it is what undoes a mis-classification
  // once Phase 5's classifier is guessing. Drop `.nullable()` from the schema
  // and this is the one that goes red.
  test("clears a category back to unclassified", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-category-cleared"),
    );

    await signInViaApi(request, AGENT);
    await patchTicket(request, created.id, { category: "general_question" });

    const response = await patchTicket(request, created.id, { category: null });

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.category).toBeNull();
    // Read back, for the same reason as the two above: clearing is a write.
    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.category).toBeNull();
  });

  // **No transition rule, asserted rather than merely absent.** Any status may
  // follow any other, so a ticket closed by mistake can be reopened — the day
  // somebody builds a state machine, this is the test that has to change rather
  // than one that quietly goes on passing for a new reason.
  test("reopens a closed ticket", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-reopen"),
    );

    await signInViaApi(request, AGENT);
    await patchTicket(request, created.id, { status: "closed" });

    const response = await patchTicket(request, created.id, {
      status: "open",
    });

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.status).toBe("open");
  });

  // **The case that only exists because the body grew.** One request, two
  // columns, one `update` — so a handler that wrote them in two statements, or
  // let the second overwrite the first, is what this is in front of.
  test("writes a status and a category given together", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-both"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      status: "resolved",
      category: "refund_request",
    });

    expect(response.status()).toBe(200);
    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.status).toBe("resolved");
    expect(ticket.category).toBe("refund_request");
  });

  // **The other half of "every key is optional": a field left out is a field
  // left alone.** `undefined` is how Prisma spells that, and this is what
  // notices if somebody "tidies" the handler into writing each column
  // unconditionally — at which point a status change would wipe the category
  // beside it.
  test("leaves the field it was not given alone", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-one-at-a-time"),
    );

    await signInViaApi(request, AGENT);
    await patchTicket(request, created.id, { category: "general_question" });

    await patchTicket(request, created.id, { status: "closed" });

    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.status).toBe("closed");
    expect(ticket.category).toBe("general_question");
  });

  test("answers the detail fields and nothing else", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("update-field-set"),
      bodyHtml: "<p>Hello</p>",
    });

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      status: "resolved",
    });

    // The same constant `GET /api/tickets/:id` and the assign specs are held
    // to, which is the point: widening this route's *body* created no fourth
    // answer shape, so there is still one array in front of every answer it
    // gives. `bodyHtml` being absent is still the sharp end of it.
    const { ticket } = await response.json();
    expect(Object.keys(ticket).sort()).toEqual(ALLOWED_TICKET_DETAIL_FIELDS);
  });
});

test.describe("Update API — what it refuses", () => {
  test("is 400 for a status outside the enum", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-bad-status"),
    );

    await signInViaApi(request, AGENT);
    // `pending` is the plausible wrong one — a status this app does not have
    // and a reader might assume it does.
    const response = await patchTicket(request, created.id, {
      status: "pending",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  test("is 400 for a category outside the enum", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-bad-category"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      category: "billing_question",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // **The asymmetry between the two columns, asserted.** `category: null` is a
  // 200 above; `status: null` is a refusal, because that column is not nullable
  // and there is no such state to ask for. Add `.nullable()` to `status` and
  // this is the only thing that notices.
  test("is 400 for a null status", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-null-status"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, { status: null });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // **Every key being optional is what makes this test necessary.** While the
  // schema had one required field an empty body was refused by that field's
  // own rule; now nothing refuses it but the `.refine` counting the keys, and
  // without it `{}` would be a 200 that changed no column and still moved
  // `updatedAt`.
  test("is 400 for a body asking for nothing", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-empty-body"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {});

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // The same refusal reached the other way, and the reason the `.refine` counts
  // the keys of the **parsed** body rather than of `req.body`: zod strips what
  // it does not know, so a body of nothing but unknown keys parses to `{}`. Ask
  // the raw body instead and this one is a 200.
  test("is 400 for a body holding only keys it does not know", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("update-unknown-keys"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      subject: "hijacked",
      senderEmail: "someone@example.com",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
    // And nothing was written, which is the half a status code cannot say.
    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.subject).not.toBe("hijacked");
  });

  // 404 rather than the `invalid_assignee` its sibling answers: this body names
  // no second row, so there is nothing for the diagnostic read to disambiguate.
  test("is 404 for a status change to a ticket that does not exist", async ({
    request,
  }) => {
    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, 2147483647, {
      status: "closed",
    });

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "ticket_not_found" });
  });
});
