import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { AGENT, signIn } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingExistingTicket,
  sendEmailExpectingNewTicket,
  type TicketResponse,
} from "./support/inbound-email";
import { createOpenTicketFromEmail } from "./support/tickets";

/**
 * The Conversation card on `/tickets/:id` in a real browser: posting a reply,
 * reading a thread that holds both sides of the conversation, and the empty
 * state of a ticket nobody has answered.
 *
 * **Six tests, and each is here for something no other layer can show.**
 * `tickets-api-replies.spec.ts` owns every status code, the field set, the
 * author shapes, the ordering the server guarantees and every refusal;
 * `webhook-inbound-email-threading.spec.ts` owns the guard that turns a `Re:`
 * follow-up into a `customer` reply; `ReplyThread.test.tsx` and
 * `ReplyForm.test.tsx` own the states a real stack will not produce on demand —
 * a failed thread, a post in flight, a refused post, and every branch of the
 * Polish button. What none of them can say is that the box, the buttons, the
 * thread and the three endpoints are wired to each other at all.
 *
 * **The reload in the first test is the reason this file exists**, and it is the
 * same argument `ticket-assign.spec.ts` and `ticket-status-category.spec.ts`
 * make for the three dropdowns: a reload throws away every piece of React state
 * and every cache entry the page had, so a line still on the thread afterwards
 * was read back off a row. A form that cleared its box and rendered what it had
 * just typed passes every line before it and fails that one.
 *
 * **Every ticket here is created by this spec**, and each test creates its own,
 * so the thread on screen holds exactly the replies that test posted. That is
 * what makes an exact count and an exact order legal in a file whose siblings
 * may assert neither: five workers share one `ticket_management_test` database
 * that `globalSetup` truncates once per *run*, so nothing may claim anything
 * about the *list* of tickets — but a ticket id no other worker holds is a
 * thread no other worker can write to.
 *
 * **Nothing is read from `/tickets`.** Each test navigates straight to
 * `/tickets/${id}`: the list answers ten rows across five parallel workers, so
 * "my row is on the page" is not a claim this file needs to make — and
 * `ticket-detail.spec.ts` already owns the proof that a row opens this page.
 *
 * Nothing is asserted about a reply's timestamp: it renders through
 * `toLocaleString()`, so its text depends on the machine's locale and timezone
 * rather than on the app. What *is* asserted is the attribution either side of
 * it — `<name> · Agent|Customer` — which is the app's own words.
 */

/** The box an agent types a reply into, by the label beside it. */
function replyBox(page: Page) {
  return page.getByRole("textbox", { name: "Your reply" });
}

/** The button that posts it. */
function postButton(page: Page) {
  return page.getByRole("button", { name: "Post reply" });
}

/** The button that asks a model to rewrite it. */
function polishButton(page: Page) {
  return page.getByRole("button", { name: "Polish" });
}

/**
 * The lines of the thread, in the order they are drawn.
 *
 * `listitem` rather than anything scoped to the Conversation card, because the
 * thread is the only list on this page: the two fact lists are `<dl>`s, whose
 * children are terms and definitions, and the NavBar is a bare `<nav>`. So the
 * role is both the user-facing locator and, by itself, the scope — and an `<ol>`
 * replaced by a stack of `<div>`s would fail every assertion below rather than
 * quietly finding the text somewhere else on the page.
 */
function replyLines(page: Page) {
  return page.getByRole("listitem");
}

/**
 * Types a reply and posts it, without asserting the outcome.
 *
 * No wait after the click: the button reads "Posting…" while the request is
 * unanswered, and every caller's next line is a retrying `expect` on the thread
 * — which is also what proves the post was accepted.
 */
async function postReplyInBrowser(page: Page, body: string) {
  await replyBox(page).fill(body);
  await postButton(page).click();
}

/**
 * A ticket of this spec's own, opened at its detail page.
 *
 * The webhook is the only thing that creates a ticket, so `label` must be safe
 * inside an email address — it becomes `sender-<label>-<uuid>@test.local`, and a
 * space in it makes the webhook answer 400 before a test reaches its own
 * assertion.
 *
 * **It gates on the reply box before handing the ticket back**, which is the
 * cheapest thing on screen that only this feature draws: `TicketConversation` is
 * mounted inside the page's `ticket &&` branch, so a visible box says the detail
 * request has answered *and* the conversation exists. Without it a broken thread
 * would fail later, on a locator timeout that says nothing about which half
 * broke.
 *
 * **Deliberately not `openFreshTicket` from `ticket-assign.spec.ts` or
 * `ticket-status-category.spec.ts`, and not a move into `support/tickets.ts`.**
 * Those two share one helper that finds a row on `/tickets?search=<token>` and
 * clicks its subject link; this one navigates straight to the id and needs no
 * token at all, so it is a different helper with a different argument. The
 * trigger those files registered — *"the third spec that opens a ticket from the
 * list"* — has therefore still not fired.
 */
async function openFreshTicket(
  page: Page,
  request: APIRequestContext,
  label: string,
): Promise<TicketResponse> {
  // **Opened, not merely created** (2026-12-08): a delivery lands in `new` and
  // the auto-resolve worker moves it to `processing`, so a freshly created
  // ticket's Status row draws a badge and a "the assistant is answering this"
  // line instead of the dropdown — and the dropdown is what the status test
  // below reads. `createOpenTicketFromEmail` in `support/tickets.ts` says why
  // that `PATCH` also ends the worker's claim rather than racing its retries.
  const ticket = await createOpenTicketFromEmail(request, newInboundEmail(label));

  await page.goto(`/tickets/${ticket.id}`);
  await expect(replyBox(page)).toBeVisible();

  return ticket;
}

// Signing in is the only setup these tests share, and it is as an **agent**:
// answering a customer is ordinary work for the role the app exists for, so
// needing an admin here would be a bug rather than a detail. The tickets are
// not shared — a ticket created in a `beforeEach` would be a thread the next
// test found replies lying on rather than ones it posted.
test.describe("Ticket detail — the conversation", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, AGENT);
  });

  test("posts a reply, and the thread still holds it after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "reply-post");

    // The state every ticket the webhook creates starts in. Asserted before
    // posting because "the thread holds one line" below would also hold on a
    // page that had been showing somebody else's reply all along.
    await expect(page.getByText("No replies yet.")).toBeVisible();

    const body = "Thanks for writing in — we are looking into this now.";
    await postReplyInBrowser(page, body);

    // There is no optimistic update: `useCreateReply` returns its invalidation,
    // so the line appears only once the POST has answered and the thread has
    // refetched. This retrying assertion is therefore also what proves the post
    // was accepted.
    //
    // `AGENT.name · Agent` rather than either half alone, because the seeded
    // agent is called "Agent" and `senderTypeLabel.agent` is the same word — so
    // "Agent" on its own would be satisfied by the side label with no name
    // rendered at all.
    await expect(replyLines(page)).toHaveCount(1);
    await expect(replyLines(page).first()).toContainText(
      `${AGENT.name} · Agent`,
    );
    await expect(replyLines(page).first()).toContainText(body);
    // The sentence the empty thread showed is gone, rather than drawn above a
    // thread that now has a line in it.
    await expect(page.getByText("No replies yet.")).toBeHidden();

    await page.reload();

    // **The assertion this file was written for.** A reload rebuilds the React
    // tree and the query cache from nothing, so the only place these words can
    // come from is the row the server read back — which is the one claim
    // neither `ReplyForm.test.tsx` (its request is faked) nor
    // `tickets-api-replies.spec.ts` (it never renders the form) can make. A
    // form that rendered its own draft and posted nothing passes every line
    // above this one and fails this one.
    await expect(replyLines(page)).toHaveCount(1);
    await expect(replyLines(page).first()).toContainText(
      `${AGENT.name} · Agent`,
    );
    await expect(replyLines(page).first()).toContainText(body);
    // The box is empty again, so the reply on the thread is the one the server
    // answered rather than the text still sitting in the form.
    await expect(replyBox(page)).toHaveValue("");
  });

  test("shows a customer's follow-up beside the agent's reply, oldest first", async ({
    page,
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("reply-thread"),
    );

    // The duplicate guard, which has been *threading* since 2026-11-27: the
    // same sender, the same subject behind a `Re:` prefix, and an open ticket.
    // A match appends the follow-up as a `customer` reply and answers 200 with
    // the ticket it joined, which is why the id is asserted here — a 200 for
    // the wrong ticket, or a guard that stopped appending, has to fail on this
    // line rather than on an empty thread twenty lines down.
    const followUpBody = "Still broken this morning, here is what I tried.";
    const followUp = await sendEmailExpectingExistingTicket(request, {
      from: ticket.senderEmail,
      fromName: ticket.senderName,
      subject: `Re: ${ticket.subject}`,
      body: followUpBody,
    });

    expect(followUp.id).toBe(ticket.id);

    await page.goto(`/tickets/${ticket.id}`);

    // **The only place in the suite where both sides of the conversation meet
    // in a browser.** A customer reply has no `author` row — the union in
    // `api/get-replies.ts` pairs `senderType: "customer"` with a null one — so
    // the name has to come from the *ticket*, through `TicketConversation`'s
    // `senderName` prop. A thread reading `author.name` for both sides renders
    // nothing here, and this is the only test anywhere that would notice.
    await expect(replyLines(page).first()).toContainText(
      `${ticket.senderName} · Customer`,
    );
    await expect(replyLines(page).first()).toContainText(followUpBody);

    const replyBody = "Sorry about that — try the steps below and tell us.";
    await postReplyInBrowser(page, replyBody);

    // Oldest first, which is `createdAt asc` decided by the server: the webhook
    // wrote the follow-up before this browser posted anything, so the customer
    // line is index 0 and the agent's is index 1. The client sorts nothing, so
    // a route that answered them the other way round would be read the other
    // way round — which is what these two indexes are for.
    await expect(replyLines(page)).toHaveCount(2);
    await expect(replyLines(page).nth(0)).toContainText(
      `${ticket.senderName} · Customer`,
    );
    await expect(replyLines(page).nth(0)).toContainText(followUpBody);
    await expect(replyLines(page).nth(1)).toContainText(
      `${AGENT.name} · Agent`,
    );
    await expect(replyLines(page).nth(1)).toContainText(replyBody);
  });

  test("leaves the ticket's status alone when a reply is posted", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "reply-status");

    // The fixture above opened this ticket, so this is the state it is in
    // before the post — asserted first so the two assertions after it are
    // about something having *stayed* the same.
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveText(
      "Open",
    );

    const body = "Noted — leaving this open while we investigate.";
    await postReplyInBrowser(page, body);

    // Gate on the post having landed. Without it the two assertions below would
    // read an unchanged page and pass before the request was even answered,
    // which is the shape of a test that proves nothing.
    await expect(replyLines(page).first()).toContainText(body);

    // **The decision this test pins: `POST /api/tickets/:id/replies` writes a
    // reply and refuses to touch the ticket.** Answering a customer is not
    // resolving them, so nothing here auto-resolves, auto-reopens or stamps the
    // ticket — and that is exactly the kind of thing somebody later
    // "improves". `tickets-api-replies.spec.ts` holds the stored column with
    // *"leaves the ticket's status and updatedAt alone"*; this is the half that
    // says the page a person is looking at still reads the same word.
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveText(
      "Open",
    );
    // The badge above the dropdown is the second rendering of the same column,
    // and it carries the same word — so `getByText("Open", { exact: true })` is
    // two elements and a count is how both are claimed at once. The precedent
    // is `TicketDetailPage.test.tsx`, which counts the same two copies; reading
    // one of them by position would be a claim about the DOM's order rather
    // than about what is on screen.
    await expect(page.getByText("Open", { exact: true })).toHaveCount(2);
  });

  test("says so on a ticket nobody has replied to", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "reply-empty");

    // The ordinary state of every ticket the webhook creates, and the reason
    // this is a branch of its own rather than an error or an empty space: a
    // thread with nothing in it is not a failure.
    await expect(page.getByText("No replies yet.")).toBeVisible();
    // And the sentence stands *instead of* the lines rather than above them, so
    // a thread drawing both would fail here.
    await expect(replyLines(page)).toHaveCount(0);
    // The failure branch is a different sentence, so this says the thread
    // answered rather than fell over. `ReplyThread.test.tsx` owns the branch
    // itself — a real server will not fail on request.
    await expect(
      page.getByText("Could not load the conversation."),
    ).toBeHidden();
    // A ticket nobody has answered can still be answered, which is the whole
    // point of this state. It used to be asserted as Post being enabled on an
    // empty box; both buttons are now disabled until something is typed, so
    // the sentence is carried by the box taking text and Post coming alive
    // with it — which says more than the old line did, because it is the
    // transition rather than one end of it.
    await expect(postButton(page)).toBeDisabled();
    await replyBox(page).fill("first word on this ticket");
    await expect(postButton(page)).toBeEnabled();
  });
});

/**
 * Driving the Polish button against the real route. **Neither test can reach a
 * polished reply:** `server/.env.test` points `OPENAI_BASE_URL` at a dead port,
 * so every call answers 502. What a browser adds is the status code — the
 * component test fakes `@/lib/api`, so it can say the hook was called and not
 * that anything answered it.
 */
test.describe("Ticket detail — polishing a draft", () => {
  test("reaches the real route, which answers 502, and keeps the draft", async ({
    page,
    request,
  }) => {
    await signIn(page, AGENT);
    await openFreshTicket(page, request, "polish-browser-fails");

    await replyBox(page).fill("tech will come tmrw");

    // **Read the response, not just the message.** That sentence comes from a
    // `catch` that takes every rejection, so a 404 from a route that was never
    // mounted, or a URL misspelled in `usePolishReply`, produces exactly the
    // same words. The 502 is the only thing that says the request crossed the
    // guard, both parses and the ticket lookup.
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/polish-reply")),
      polishButton(page).click(),
    ]);

    expect(response.status()).toBe(502);

    await expect(
      page.getByText("Could not polish your reply. Please try again."),
    ).toBeVisible();

    // The draft was never sent anywhere, so this is the only copy of it.
    await expect(replyBox(page)).toHaveValue("tech will come tmrw");
    await expect(polishButton(page)).toBeEnabled();
  });

  test("leaves the reply postable after a polish has failed", async ({
    page,
    request,
  }) => {
    await signIn(page, AGENT);
    const ticket = await openFreshTicket(
      page,
      request,
      "polish-browser-then-post",
    );

    await replyBox(page).fill("tech will come tmrw");
    await polishButton(page).click();
    await expect(
      page.getByText("Could not polish your reply. Please try again."),
    ).toBeVisible();

    await postButton(page).click();

    // The thread first, because this file's own rule is that the line after a
    // click is a retrying `expect` — navigating straight to the reload would
    // race the POST, and a cancelled request fails later in a way that cannot
    // be told apart from a row that was never stored.
    await expect(replyLines(page)).toHaveCount(1);

    // **Before the reload, where this can still go red.** `handleSubmit` drops
    // `errors.root` on every submit, so posting clears the polish failure; a
    // fresh document would have no such message whatever the code did.
    await expect(
      page.getByText("Could not polish your reply. Please try again."),
    ).toBeHidden();

    // Now the reload: it throws away every piece of React state and every
    // cache entry, so a line still here was read back off Postgres.
    await page.goto(`/tickets/${ticket.id}`);
    await expect(replyLines(page)).toHaveCount(1);
    await expect(replyLines(page).first()).toContainText("tech will come tmrw");
  });
});
