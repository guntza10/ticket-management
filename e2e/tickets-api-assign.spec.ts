import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, API_URL, signInViaApi } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import {
  ALLOWED_TICKET_DETAIL_FIELDS,
  assignTicket,
  patchTicket,
  readTicket,
} from "./support/tickets";
import { createUserViaApi, findAgentId } from "./support/users";

// PATCH /api/tickets/:id — the app's first write to a ticket from a person.
// Every ticket before this was created by the webhook and then never changed.
//
// Behind `requireAuth` alone, like the two reads beside it: a complex ticket
// goes into a shared pool any agent may pick up, so picking one up cannot be an
// admin's privilege.
//
// Every ticket here is created through the webhook, so each test owns its row —
// five workers share one truncated-per-run database and an id is the only
// identity that cannot collide. The assignee id always comes from
// `GET /api/agents`, which is the list the dropdown is built from, so these
// specs choose from exactly what the UI could offer.

test.describe("Assign API — who may assign", () => {
  test("is 401 without a session", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-401"),
    );

    // The id is a plausible-looking string that is never looked up: the guard
    // is on the router, so it answers before the body is parsed.
    const response = await assignTicket(request, created.id, "no-such-user");

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // The authorization decision this feature turns on, and it has to be asserted
  // on this verb rather than inherited from the reads: a `requireAdmin` added
  // to the router would leave agents unable to pick up their own work.
  test("lets an agent assign a ticket", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-agent"),
    );

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    const response = await assignTicket(request, created.id, agentId);

    expect(response.status()).toBe(200);
    const { ticket } = await response.json();
    // The relation, not the scalar: the answer carries a name somebody can
    // read, which is what the detail page prints.
    expect(ticket.assignedTo).toEqual({ id: agentId, name: AGENT.name });
  });

  test("lets an admin assign a ticket too", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-admin"),
    );

    await signInViaApi(request, ADMIN);
    const agentId = await findAgentId(request, AGENT.name);
    const response = await assignTicket(request, created.id, agentId);

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.assignedTo.id).toBe(agentId);
  });

  // **The write half of the shared pool, and it exists because a sentence in the
  // root CLAUDE.md claimed it did** (added 2026-11-24, after the Standards
  // reviewer checked). Every other test in this file assigns a *fresh* webhook
  // ticket, which is always unassigned — so none of them said anything about
  // taking work somebody else is holding, which is the part a reader of that
  // Known-gaps row would most want pinned. It is the counterpart of
  // `tickets-api-detail.spec.ts`'s "lets an agent read a ticket that is not
  // theirs", and like that one it is **the test that has to change** the day a
  // ticket belongs to the person holding it.
  test("lets an agent take a ticket another agent is holding", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-steal"),
    );

    // Put it in somebody else's hands first, as that somebody else.
    await signInViaApi(request, ADMIN);
    const adminId = await findAgentId(request, ADMIN.name);
    const held = await assignTicket(request, created.id, adminId);
    expect(held.status()).toBe(200);

    // Now a different person takes it, with no handover of any kind.
    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    const response = await assignTicket(request, created.id, agentId);

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.assignedTo).toEqual({
      id: agentId,
      name: AGENT.name,
    });
  });

  // An admin may hand a ticket to themselves, which is the same rule read the
  // other way: the list offers admins, so the endpoint has to accept one.
  test("accepts an admin as the assignee", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-to-admin"),
    );

    await signInViaApi(request, AGENT);
    const adminId = await findAgentId(request, ADMIN.name);
    const response = await assignTicket(request, created.id, adminId);

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.assignedTo).toEqual({
      id: adminId,
      name: ADMIN.name,
    });
  });
});

test.describe("Assign API — what it writes", () => {
  // The house rule for a mutation spec: a handler that echoed its own input
  // back would satisfy every assertion above this one. The second read is the
  // only thing that proves a column moved.
  test("stores the assignment rather than echoing it back", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-stored"),
    );

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    await assignTicket(request, created.id, agentId);

    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.assignedTo).toEqual({ id: agentId, name: AGENT.name });
  });

  // `null` is a value the caller means, not a field left out — the schema
  // requires the key — and `disconnect: true` is what the route does with it.
  // Swap `disconnect` and `connect` in that handler and this is the test that
  // goes red.
  test("puts a ticket back in the shared pool", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-unassign"),
    );

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    await assignTicket(request, created.id, agentId);

    const response = await assignTicket(request, created.id, null);

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.assignedTo).toBeNull();
    // Read back, for the same reason as the test above: unassigning is a write.
    const { ticket } = await (await readTicket(request, created.id)).json();
    expect(ticket.assignedTo).toBeNull();
  });

  // **Unassigning something nobody holds**, which is the idempotency question
  // `delete-user.ts` already answers for its own verb — and the one `null` case
  // the other two specs could not reach, because both of them assign first so
  // the relation is always connected when `disconnect` runs. Raised by
  // `security-reviewer` as a coverage gap it could not measure, being read-only.
  // The answer is that Prisma emits a plain `SET "assignedToId" = NULL` for an
  // optional to-one and raises nothing, so this is a 200 rather than a `P2025`
  // misreported as `invalid_assignee` for a request that named no assignee.
  test("unassigning a ticket nobody holds is a no-op, not a refusal", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-already-free"),
    );

    await signInViaApi(request, AGENT);
    const response = await assignTicket(request, created.id, null);

    expect(response.status()).toBe(200);
    expect((await response.json()).ticket.assignedTo).toBeNull();
  });

  test("answers the detail fields and nothing else", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("assign-field-set"),
      bodyHtml: "<p>Hello</p>",
    });

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    const response = await assignTicket(request, created.id, agentId);

    // The same constant `GET /api/tickets/:id` is held to, which is the point:
    // this verb selects `TICKET_DETAIL_FIELDS` rather than inventing a fourth
    // answer shape, so there is one array in front of both. `bodyHtml` being
    // absent is still the sharp end of it.
    const { ticket } = await response.json();
    expect(Object.keys(ticket).sort()).toEqual(ALLOWED_TICKET_DETAIL_FIELDS);
  });

  // `updatedAt` is in that answer *because* something can now change a ticket:
  // it equalled `createdAt` on every row while the webhook was the only writer,
  // which is why the endpoint did not send it before today.
  test("moves updatedAt past createdAt", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-updated-at"),
    );

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    const { ticket } = await (
      await assignTicket(request, created.id, agentId)
    ).json();

    // `@updatedAt` in schema.prisma is what moves it — nothing in the route
    // writes this column. **What this test owns is that the attribute is
    // working, not that it is present**, and the difference was measured
    // (`clean-code-reviewer`, 2026-11-24): `@updatedAt` is also what makes
    // `updatedAt` optional in `TicketCreateInput`, so deleting it stops the
    // webhook's `create` from compiling and takes the whole webhook suite with
    // it, long before this line runs. An earlier version of this comment said
    // "only this test would notice", which is the kind of sentence that talks
    // somebody into keeping a weaker test than they already have.
    expect(new Date(ticket.updatedAt).getTime()).toBeGreaterThan(
      new Date(ticket.createdAt).getTime(),
    );
  });

  // zod strips what it does not know, the same decision `POST /api/users` makes
  // about `role`. **Ignored, not refused**, as long as the body also carries
  // something the schema *does* know — a body of nothing but unknown keys
  // parses to `{}` and is a 400, which
  // `tickets-api-status-category.spec.ts` owns.
  //
  // **This test asserted the opposite about two of these keys until
  // 2026-11-26**, and the reversal is the one visible cost of widening this
  // route rather than adding a second one beside it. It was called *"ignores a
  // body asking for anything but the assignee"* and it pinned that
  // `status: "closed"` left the ticket `open` — true, and the right thing to
  // assert, while no endpoint anywhere could change a status. Now one can, and
  // both of those keys are honoured. What is left of the original claim is
  // `subject`, which is the key that still may not travel: a ticket's text
  // comes from an email and nothing in the product edits it.
  test("writes the three fields it knows and ignores the subject", async ({
    request,
  }) => {
    const email = newInboundEmail("assign-extra-keys");
    const created = await sendEmailExpectingNewTicket(request, email);

    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);
    const response = await patchTicket(request, created.id, {
      assignedToId: agentId,
      status: "closed",
      subject: "hijacked",
      category: "refund_request",
    });

    expect(response.status()).toBe(200);
    const { ticket } = await response.json();
    // All three in one request, which is the only place that combination is
    // asserted: the status-and-category file pairs those two and never names
    // an assignee.
    expect(ticket.assignedTo.id).toBe(agentId);
    expect(ticket.status).toBe("closed");
    expect(ticket.category).toBe("refund_request");
    // The one that did not move, and the reason this test still exists.
    expect(ticket.subject).toBe(email.subject);
  });
});

test.describe("Assign API — what it refuses", () => {
  // **400, not 404**: the thing that does not exist was named in the body, and
  // a 404 on a PATCH says the resource being patched is missing. The ticket is
  // right there.
  test("is 400 for an assignee nobody is", async ({ request }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-unknown-user"),
    );

    await signInViaApi(request, AGENT);
    const response = await assignTicket(request, created.id, "no-such-user");

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_assignee" });
  });

  // The other half of "the dropdown offers exactly what this endpoint accepts".
  // `GET /api/agents` filters soft-deleted accounts out of the list; the
  // `connect` here carries the same `deletedAt: null`, so *Postgres* refuses
  // them rather than a read the handler did a moment earlier and has to trust.
  // Delete that one filter and this is the only test that goes red.
  test("is 400 for an assignee whose account has been deleted", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-deleted-user"),
    );

    await signInViaApi(request, ADMIN);
    const user = await createUserViaApi(request, "assign-deleted");
    // Proven assignable first, so the refusal below is the delete doing it and
    // not an id that was never valid.
    const before = await assignTicket(request, created.id, user.id);
    expect(before.status()).toBe(200);
    await assignTicket(request, created.id, null);

    const deleted = await request.delete(`${API_URL}/api/users/${user.id}`);
    expect(deleted.status()).toBe(200);

    const response = await assignTicket(request, created.id, user.id);

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_assignee" });
  });

  test("is 404 for a ticket that does not exist", async ({ request }) => {
    await signInViaApi(request, AGENT);
    const agentId = await findAgentId(request, AGENT.name);

    // Well past anything a run creates and under `int4`'s ceiling, so it
    // reaches the database and comes back empty — the 404 branch rather than
    // the parse one. The assignee is valid, which is what makes this test
    // about the ticket: both failures arrive as the same Prisma `P2025`, and
    // the diagnostic read is what tells them apart.
    const response = await assignTicket(request, 2_000_000_000, agentId);

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "ticket_not_found" });
  });

  // The same six ids `GET /api/tickets/:id` refuses, because they go through
  // the same `ticketIdParamSchema` — including `2147483648`, which is a valid
  // *safe* integer one past `int4`, and answered 500 on the read route until
  // the `.max()` was added.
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
      const agentId = await findAgentId(request, AGENT.name);

      const response = await assignTicket(request, id, agentId);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_params" });
    });
  }

  // One case per way *this key* can hold the wrong thing. `null` is
  // deliberately not here — it is the unassign request, and it has a test of
  // its own above.
  //
  // **`{}` left this loop on 2026-11-26**, when the route grew `status` and
  // `category`: an absent `assignedToId` is no longer a mistake, because a body
  // changing only the status does not name one. An empty body is still a 400,
  // for a new reason — nothing at all was asked for — and that case lives in
  // `tickets-api-status-category.spec.ts`, where the rule that refuses it is
  // explained.
  for (const [label, body] of [
    ["a number", { assignedToId: 5 }],
    ["an object", { assignedToId: {} }],
  ] as const) {
    test(`is 400 for a body with ${label}`, async ({ request }) => {
      const created = await sendEmailExpectingNewTicket(
        request,
        newInboundEmail(`assign-body-${label.replace(/\W+/g, "-")}`),
      );

      await signInViaApi(request, AGENT);
      const response = await patchTicket(request, created.id, body);

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  // **The spec for a bug this unit shipped and then fixed** (found by
  // `security-reviewer`, 2026-11-24). U+0000 is a legal JSON string and was a
  // legal `z.string()`, but Postgres `text` cannot store it, so the value
  // reached `connect` and the driver threw — as a `DriverAdapterError`, which
  // is not a `PrismaClientKnownRequestError`, so the route's catch did not
  // match and it answered **`500 internal_error`** with a driver error in the
  // log, repeatable because nothing rate-limits this route. Measured: with the
  // `.refine` removed from `updateTicketSchema` (`assignTicketSchema` as it was
  // then named), this test reads 500 and the others stay green.
  //
  // It is in its own test rather than in the loop above because the loop is
  // about *shapes* a body can have wrong, and this is about one byte the
  // column cannot hold — the same distinction the `2147483648` id case makes
  // against `abc`.
  test("is 400 for an assignee holding a byte Postgres cannot store", async ({
    request,
  }) => {
    const created = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("assign-nul-byte"),
    );

    await signInViaApi(request, AGENT);
    const response = await patchTicket(request, created.id, {
      assignedToId: "\u0000",
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  // The guard order, asserted on this verb too: `requireAuth` is on the router,
  // so a signed-out caller sending a nonsense id learns nothing about which ids
  // are well-formed — and nothing about which user ids exist either, which is
  // the sharper half on a write.
  test("refuses a signed-out caller before it judges the request", async ({
    request,
  }) => {
    const response = await patchTicket(request, "abc", {});

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });
});
