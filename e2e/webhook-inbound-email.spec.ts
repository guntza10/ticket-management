import { test, expect } from "@playwright/test";
import {
  ALLOWED_TICKET_FIELDS,
  WEBHOOK_SECRET,
  newInboundEmail,
  postInboundEmail,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";

// The first specs in this suite that never sign in. The webhook is called by a
// machine, so its guard is a shared secret rather than a session — there is no
// cookie to present and no origin header to satisfy.

test.describe("Inbound email webhook — the secret", () => {
  test("is 401 with no x-webhook-secret header", async ({ request }) => {
    const response = await postInboundEmail(
      request,
      newInboundEmail("no-secret"),
      {
        secret: null,
      },
    );

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_webhook_secret" });
  });

  test("is 401 with the wrong secret", async ({ request }) => {
    const response = await postInboundEmail(
      request,
      newInboundEmail("wrong-secret"),
      { secret: "not-the-secret" },
    );

    expect(response.status()).toBe(401);
  });

  // The course's guard also reads `req.query.secret`, so this request would be
  // accepted there. We refuse it: a credential in a URL lands in access logs,
  // proxy logs and error reports. Delete the `typeof provided !== "string"` /
  // header-only reading in require-webhook-secret.ts and only this test fails.
  test("is 401 when the secret is only in the query string", async ({
    request,
  }) => {
    const response = await postInboundEmail(
      request,
      newInboundEmail("query-secret"),
      { secret: null, querySecret: WEBHOOK_SECRET },
    );

    expect(response.status()).toBe(401);
  });

  // Until this existed, no spec in the suite reached timingSafeEqual at all:
  // every wrong secret sent was a different length, so the length comparison
  // in front of it short-circuited and the byte comparison never ran. Dropping
  // the `!` from `!timingSafeEqual(...)` left the whole suite green, which is
  // the regression this closes.
  test("is 401 for a wrong secret of exactly the same length", async ({
    request,
  }) => {
    const sameLength = `${WEBHOOK_SECRET.slice(0, -1)}X`;
    expect(sameLength).toHaveLength(WEBHOOK_SECRET.length);

    const response = await postInboundEmail(
      request,
      newInboundEmail("same-length"),
      {
        secret: sameLength,
      },
    );

    expect(response.status()).toBe(401);
  });

  // Node does not hand a duplicated header over as an array — it joins the
  // values with ", " — so this is the string the guard actually receives when a
  // caller sends x-webhook-secret twice. It is refused on length.
  test("is 401 when the secret header is sent twice", async ({ request }) => {
    const response = await postInboundEmail(request, newInboundEmail("twice"), {
      secret: `${WEBHOOK_SECRET}, junk`,
    });

    expect(response.status()).toBe(401);
  });
});

test.describe("Inbound email webhook — validation", () => {
  // **Three fields, one byte, and it answered 500 on all three until the shared
  // guard reached them.** Postgres `text` cannot store U+0000; `.trim()` does
  // not remove it because it is not JS whitespace, and `.min(1)` passes it, so
  // the value reached the insert and the driver threw a `DriverAdapterError` —
  // not a `PrismaClientKnownRequestError`, so nothing in a file with no
  // try/catch could match it. A 400 is what this route promises for a body it
  // cannot use, and the difference matters more than the status: once a mail
  // provider is in front of it, a permanent 500 is retried and then dropped,
  // which is the failure the uncapped `body` exists to avoid.
  for (const field of ["fromName", "subject", "body"] as const) {
    test(`is 400 for a NUL byte in ${field}`, async ({ request }) => {
      const response = await postInboundEmail(request, {
        ...newInboundEmail(`nul-${field.toLowerCase()}`),
        [field]: "bad\u0000byte",
      });

      expect(response.status()).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_body" });
    });
  }

  test("is 400 when `from` is not an email address", async ({ request }) => {
    const response = await postInboundEmail(request, {
      ...newInboundEmail("bad-from"),
      from: "not-an-email",
    });

    expect(response.status()).toBe(400);
    // The code, not a zod message: the client owns the prose, the API owns the
    // status code.
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  test("is 400 when the subject is empty", async ({ request }) => {
    const response = await postInboundEmail(request, {
      ...newInboundEmail("empty-subject"),
      subject: "",
    });

    expect(response.status()).toBe(400);
  });

  // Pins the order inside the schema: `.trim()` runs before `.min(1)`. Written
  // the other way round, this body would be accepted and stored as a ticket
  // whose subject is three spaces.
  test("is 400 when the subject is only whitespace", async ({ request }) => {
    const response = await postInboundEmail(request, {
      ...newInboundEmail("blank-subject"),
      subject: "   ",
    });

    expect(response.status()).toBe(400);
  });

  test("is 400 when the body is empty", async ({ request }) => {
    const response = await postInboundEmail(request, {
      ...newInboundEmail("empty-body"),
      body: "",
    });

    expect(response.status()).toBe(400);
  });

  test("is 400 when the request carries no body at all", async ({
    request,
  }) => {
    const response = await postInboundEmail(request, {});

    expect(response.status()).toBe(400);
  });

  // The course caps `body` at 1000 characters later in its build, which turns
  // any real support email into a flat 400 — and once a provider is posting,
  // a 400 means retried and then dropped. Add `.max(1000)` to the schema and
  // only this test fails.
  // The cap exists for CPU, not storage: `sanitizeBodyHtml` parses this string
  // on the one thread the server has. See BODY_HTML_MAX_LENGTH for the
  // measurements, and note what the pair below does **not** prove — that the
  // cap makes the pathological case fast. It does not; it bounds it.
  test("is 400 when the html part is longer than 64 KiB", async ({
    request,
  }) => {
    const response = await postInboundEmail(request, {
      ...newInboundEmail("html-too-long"),
      bodyHtml: `<p>${"a".repeat(64 * 1024)}</p>`,
    });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  test("accepts an html part just under the cap", async ({ request }) => {
    // 64 KiB exactly, so the pair brackets the boundary rather than testing one
    // side of it — an off-by-one in the `.max()` fails one of the two.
    const bodyHtml = `<p>${"a".repeat(64 * 1024 - 7)}</p>`;
    expect(bodyHtml).toHaveLength(64 * 1024);

    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("html-at-cap"),
      bodyHtml,
    });

    expect(ticket.bodyHtmlSanitized).toContain("<p>");
  });

  test("accepts a body far longer than a thousand characters", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("long-body"),
      body: "x".repeat(5000),
    });

    expect(ticket.body).toHaveLength(5000);
  });
});

test.describe("Inbound email webhook — creating a ticket", () => {
  test("stores the email as a new, uncategorised, unassigned ticket", async ({
    request,
  }) => {
    const email = newInboundEmail("create");

    const ticket = await sendEmailExpectingNewTicket(request, email);

    // The allow-list, asserted as the whole sorted key set. `updatedAt` is a
    // real column deliberately left out of TICKET_FIELDS, so dropping the
    // `select` turns this line red.
    expect(Object.keys(ticket).sort()).toEqual(ALLOWED_TICKET_FIELDS);

    expect(ticket.subject).toBe(email.subject);
    expect(ticket.body).toBe(email.body);
    expect(ticket.senderName).toBe(email.fromName);
    expect(ticket.senderEmail).toBe(email.from);
    expect(ticket.bodyHtml).toBeNull();

    // The three fields the body cannot set. status comes from the column
    // default, and category/assignedToId stay null — uncategorised, and in the
    // shared pool.
    // `new`, not `open`: a delivery owes a model call before anybody sees it.
    // The auto-resolve worker moves the row on to `open` or `resolved`, and
    // this is the answer the webhook gives before any of that has run — which
    // is why it is asserted on the response rather than read back.
    expect(ticket.status).toBe("new");
    expect(ticket.category).toBeNull();
    expect(ticket.assignedToId).toBeNull();
  });

  test("keeps the html part when the email carries one", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("html"),
      bodyHtml: "<p>hello</p>",
    });

    expect(ticket.bodyHtml).toBe("<p>hello</p>");
    // Harmless markup is not the sanitiser's business, so the two columns agree
    // here. The three tests below are the cases where they must not.
    expect(ticket.bodyHtmlSanitized).toBe("<p>hello</p>");
  });

  // An `html` field sent empty is the same delivery as one that carries no
  // `html` field, because multipart cannot tell the two apart — so it lands on
  // the invariant a consumer's `if (bodyHtmlSanitized === null)` branch will
  // assume: the derived column is null **exactly** when the raw one is. The
  // test below sends no field at all and is what this one is paired with.
  test("an empty html part is the same as no html part", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("empty-html"),
      bodyHtml: "",
    });

    expect(ticket.bodyHtml).toBeNull();
    expect(ticket.bodyHtmlSanitized).toBeNull();
  });

  test("writes no sanitised html when the email carries none", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("no-html"),
    );

    // Null rather than an empty string: there was no HTML part, which is a
    // different thing from an HTML part that sanitised down to nothing.
    expect(ticket.bodyHtml).toBeNull();
    expect(ticket.bodyHtmlSanitized).toBeNull();
  });

  // zod strips keys it does not know, so a body asking for a closed, assigned,
  // pre-categorised ticket is ignored rather than refused — the same decision
  // POST /api/users makes about `role`.
  test("ignores status, category and assignee sent in the body", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("smuggle"),
      status: "closed",
      category: "refund_request",
      assignedToId: "someone",
    });

    // `new`, not `open`: a delivery owes a model call before anybody sees it.
    // The auto-resolve worker moves the row on to `open` or `resolved`, and
    // this is the answer the webhook gives before any of that has run — which
    // is why it is asserted on the response rather than read back.
    expect(ticket.status).toBe("new");
    expect(ticket.category).toBeNull();
    expect(ticket.assignedToId).toBeNull();
  });

  // Lowercased by the schema, which the course does not do. It matters because
  // the duplicate guard below compares senderEmail as bytes, so the same person
  // writing from two capitalisations would otherwise be two senders.
  test("lowercases the sender address", async ({ request }) => {
    const email = newInboundEmail("caps");
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...email,
      from: email.from.toUpperCase(),
    });

    expect(ticket.senderEmail).toBe(email.from.toLowerCase());
  });
});

// **The sanitised column is the one every later consumer is allowed to read**,
// so these are the specs that make that worth relying on. They assert both
// columns every time: the sanitised one lost the dangerous part *and* the raw
// one kept it, because a sanitiser that rewrote the original in place would
// satisfy half of this and destroy the evidence of what was actually sent.
//
// Deliberately not a test of DOMPurify's allow-list — that library has been
// attacked for a decade and this suite is not going to improve on it. What is
// being proven is that it **runs**, on write, on this column, through this
// route: the three cases below are the ones that would reach a browser as
// script execution if it did not.
test.describe("Inbound email webhook — sanitising the html part", () => {
  test("strips a script tag, and keeps it in the raw column", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("script"),
      bodyHtml: "<p>hello</p><script>alert(1)</script>",
    });

    expect(ticket.bodyHtmlSanitized).toBe("<p>hello</p>");
    expect(ticket.bodyHtml).toContain("<script>");
  });

  test("strips an event-handler attribute, and keeps the element", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("onerror"),
      bodyHtml: '<img src="x" onerror="alert(1)">',
    });

    // The image survives and the handler does not: this is the case a
    // tag-level allow-list would pass and an attribute-level one catches.
    expect(ticket.bodyHtmlSanitized).toContain("<img");
    expect(ticket.bodyHtmlSanitized).not.toContain("onerror");
    expect(ticket.bodyHtml).toContain("onerror");
  });

  test("strips a javascript: link, and keeps the text around it", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("js-url"),
      bodyHtml: '<a href="javascript:alert(1)">click</a>',
    });

    expect(ticket.bodyHtmlSanitized).not.toContain("javascript:");
    expect(ticket.bodyHtmlSanitized).toContain("click");
    expect(ticket.bodyHtml).toContain("javascript:");
  });

  test("leaves an ordinary link and ordinary formatting alone", async ({
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(request, {
      ...newInboundEmail("ordinary"),
      bodyHtml:
        '<p><b>Order 4182</b> — see <a href="https://example.com/orders/4182">the order</a></p>',
    });

    // The other half of the claim: a sanitiser that stripped everything would
    // pass all three tests above and make the detail page useless.
    expect(ticket.bodyHtmlSanitized).toContain("<b>Order 4182</b>");
    expect(ticket.bodyHtmlSanitized).toContain(
      'href="https://example.com/orders/4182"',
    );
  });
});
