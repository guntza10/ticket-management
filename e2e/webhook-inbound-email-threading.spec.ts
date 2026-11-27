import { test, expect } from "@playwright/test";
import { AGENT, signInViaApi } from "./support/auth";
import {
  ALLOWED_TICKET_FIELDS,
  newInboundEmail,
  newSubject,
  sendEmailExpectingExistingTicket,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";
import {
  ALLOWED_REPLY_FIELDS,
  patchTicket,
  readAllReplies,
} from "./support/tickets";

// Threading: what `POST /api/webhooks/inbound-email` does when a follow-up
// matches a ticket that already exists.
//
// **Split out of `webhook-inbound-email.spec.ts` on 2026-11-27**, when four new
// cases pushed that file past `max-lines` (300 counted, a warning). The rule was
// kept in `.oxlintrc.json` because its one previous firing was a true positive —
// a spec file holding three verbs, which splitting fixed — and the config's own
// comment says that keeping a warning the house rule pre-commits to ignoring
// only teaches us to skim past lint output. So this is the second firing acted
// on rather than the first ignored.
//
// It is also a split along a real seam rather than an arbitrary one: the file
// left behind is about **refusing or accepting one delivery** — the secret,
// validation, the row it writes, the sanitiser — while this one is about **two
// deliveries and what joins them**. That seam is what the branch below stopped
// being: until this unit it was a *guard* that discarded the second body, and it
// writes a reply now.
//
// Like its sibling, most of these never sign in — the webhook is called by a
// machine. The ones that do are reading the thread back, which needs a session
// because `GET /api/tickets/:id/replies` is behind `requireAuth`.

test.describe("Inbound email webhook — the duplicate guard", () => {
  // **Threading since 2026-11-27.** A match answers 200 with the ticket that
  // already exists *and* appends the follow-up to its thread as a `customer`
  // reply. It was a guard rather than threading until then — the body went
  // nowhere, because there was no `Reply` model — which was a recorded gap
  // rather than intended behaviour.
  //
  // The 200-and-same-id contract is unchanged, which is why the test below is
  // untouched; what the three tests after it add is what the branch now writes.
  test("a Re: reply answers 200 with the same ticket", async ({ request }) => {
    const email = newInboundEmail("reply");
    const first = await sendEmailExpectingNewTicket(request, email);

    const second = await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
      body: "following up",
    });

    expect(second.id).toBe(first.id);
  });

  // One test per prefix rather than three requests inside one. They used to go
  // out together through Promise.all, which was a shape the linter asked for
  // (no-await-in-loop) and not one the test wanted: the comment claimed they
  // only read the ticket created above, and that is true *only while the guard
  // works* — which is the thing under test. With the guard broken the three
  // race to create tickets and the failure stops being deterministic. A
  // separate test per prefix also names which prefix failed for free.
  for (const { prefix, label } of [
    { prefix: "Fwd: ", label: "fwd" },
    { prefix: "re: ", label: "lowercase" },
    { prefix: "Re: Re: Re: ", label: "stacked" },
  ]) {
    test(`a "${prefix}" subject joins the open ticket`, async ({ request }) => {
      const email = newInboundEmail(`prefix-${label}`);
      const first = await sendEmailExpectingNewTicket(request, email);

      const matched = await sendEmailExpectingExistingTicket(request, {
        ...email,
        subject: `${prefix}${email.subject}`,
      });

      expect(matched.id).toBe(first.id);
    });
  }

  test("a Re: on a subject nobody has written about creates a ticket, with the prefix stripped", async ({
    request,
  }) => {
    const subject = newSubject("unseen");

    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("unseen"),
      subject: `Re: ${subject}`,
    });

    expect(ticket.subject).toBe(subject);
  });

  test("the same subject from a different sender is a different ticket", async ({
    request,
  }) => {
    const email = newInboundEmail("other-sender");
    const first = await sendEmailExpectingNewTicket(request, email);

    const second = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("other-sender-2"),
      subject: `Re: ${email.subject}`,
    });

    expect(second.id).not.toBe(first.id);
  });

  // The deviation from the course that matters most. The course matches any
  // subject, so these two unrelated emails would collapse into one ticket and
  // the second body would be lost. Widen the `REPLY_PREFIX.test(...)` condition
  // in inbound-email.routes.ts to always run and only this test fails.
  test("the same subject twice without a reply prefix is two tickets", async ({
    request,
  }) => {
    const email = {
      ...newInboundEmail("not-a-reply"),
      subject: newSubject("help"),
    };

    const first = await sendEmailExpectingNewTicket(request, email);
    const second = await sendEmailExpectingNewTicket(request, {
      ...email,
      body: "a different problem, same title",
    });

    expect(second.id).not.toBe(first.id);
  });

  // The duplicate guard's `where` takes a caller-controlled subject. While it
  // compared with Prisma's `mode: "insensitive"` — which compiles to SQL ILIKE
  // on Postgres — `%` stayed a wildcard, so this body read a stranger's open
  // ticket, body and all, without knowing its subject. Proven by hand against
  // the dev server before the fix: it answered 200 with the other ticket.
  test("a wildcard subject cannot reach another ticket", async ({
    request,
  }) => {
    const email = newInboundEmail("wildcard");
    const first = await sendEmailExpectingNewTicket(request, email);

    const probe = await sendEmailExpectingNewTicket(request, {
      ...email,
      fromName: "probe",
      subject: "Re: %",
      body: "probe",
    });

    expect(probe.id).not.toBe(first.id);
    // Stored as the literal it is, not as a pattern that matched something.
    expect(probe.subject).toBe("%");
  });

  // The other half of the same fix, and the half an escaping-based fix tends to
  // break: a subject that genuinely contains % must still thread with itself.
  test("a subject containing % still threads with its own reply", async ({
    request,
  }) => {
    const subject = `${newSubject("percent")} 100% off`;
    const email = { ...newInboundEmail("percent"), subject };
    const first = await sendEmailExpectingNewTicket(request, email);

    const reply = await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${subject}`,
    });

    expect(reply.id).toBe(first.id);
  });

  // **What the match now writes.** The ticket id staying the same was already
  // asserted above; this is the half that was a recorded gap, so it asserts the
  // row rather than the answer: one reply, from the customer, with no author,
  // carrying the body of the *follow-up* and not of the original.
  test("a matched follow-up lands on the thread as a customer reply", async ({
    request,
  }) => {
    const email = newInboundEmail("thread-customer");
    const first = await sendEmailExpectingNewTicket(request, email);

    await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
      body: "still not resolved",
    });

    await signInViaApi(request, AGENT);
    const replies = await readAllReplies(request, first.id);

    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      senderType: "customer",
      author: null,
      body: "still not resolved",
    });
  });

  // **`Reply` has no HTML columns, and this is what pins that.** The customer's
  // markup is dropped on the floor rather than stored in a column nothing may
  // render — the worse of the two, because an unread raw column is how "only
  // the derived one may be read" gets forgotten. The key-set assertion is how
  // the absence is checked: there is no `bodyHtml` to look for.
  test("drops the html part of a matched follow-up", async ({ request }) => {
    const email = newInboundEmail("thread-html");
    const first = await sendEmailExpectingNewTicket(request, email);

    await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
      body: "plain words",
      bodyHtml: "<p>plain <b>words</b></p>",
    });

    await signInViaApi(request, AGENT);
    const replies = await readAllReplies(request, first.id);

    expect(Object.keys(replies[0] ?? {}).sort()).toEqual(ALLOWED_REPLY_FIELDS);
    expect(replies[0]).toMatchObject({ body: "plain words" });
  });

  // **The guard's `status: "open"` branch, which had no test until this one.**
  // The note that stood here said so and named what would write it: nothing
  // could resolve a ticket, because no `PATCH` took a status and these specs
  // reach the database only over HTTP. The status half of
  // `PATCH /api/tickets/:id` landed on 2026-11-26 and this unit changed the
  // branch itself, so leaving it unasserted stopped being affordable — it is one
  // of the three the root `CLAUDE.md` tracks as *"specs this unit made possible
  // and did not write"*.
  //
  // Both halves matter: a *second* ticket, and the first ticket's thread left
  // empty. Without the second assertion a guard that matched anyway and wrote a
  // reply to the resolved ticket would still pass.
  test("a reply to a resolved ticket makes a new ticket and leaves the first thread empty", async ({
    request,
  }) => {
    const email = newInboundEmail("thread-resolved");
    const first = await sendEmailExpectingNewTicket(request, email);

    await signInViaApi(request, AGENT);
    const resolved = await patchTicket(request, first.id, {
      status: "resolved",
    });
    expect(resolved.status()).toBe(200);

    const second = await sendEmailExpectingNewTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
      body: "reopening this",
    });

    expect(second.id).not.toBe(first.id);
    expect(await readAllReplies(request, first.id)).toEqual([]);
  });

  // **The 200 path's key set, which nothing asserted before.** The 201 path has
  // had one since the webhook shipped; this branch answers the same constant and
  // was guarded by nothing, so "helpfully" adding the reply it now writes to the
  // webhook's answer would have created a fifth answer shape in silence.
  test("answers the same fields on the 200 path as on the 201 path", async ({
    request,
  }) => {
    const email = newInboundEmail("thread-fields");
    await sendEmailExpectingNewTicket(request, email);

    const matched = await sendEmailExpectingExistingTicket(request, {
      ...email,
      subject: `Re: ${email.subject}`,
    });

    expect(Object.keys(matched).sort()).toEqual(ALLOWED_TICKET_FIELDS);
  });
});
