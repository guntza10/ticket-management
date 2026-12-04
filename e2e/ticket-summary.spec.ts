import { expect, test, type Page } from "@playwright/test";
import { AGENT, signIn } from "./support/auth";
import {
  newInboundEmail,
  sendEmailExpectingExistingTicket,
  sendEmailExpectingNewTicket,
} from "./support/inbound-email";

/**
 * The two Summarize buttons on `/tickets/:id` in a real browser.
 *
 * **Two tests, one per panel, and neither can reach a summary:**
 * `server/.env.test` points `OPENAI_BASE_URL` at a dead port, so every call
 * answers 502. `tickets-api-summary.spec.ts` owns every status code, every
 * refusal and the 502's field set; `TicketSummaryPanel.test.tsx` owns the
 * states a real stack will not produce on demand — a request in flight, an
 * answer in the panel, a truncated message, dropped replies. What neither can
 * say is that these two buttons reach the real route at all, which is the whole
 * of what these two are for.
 *
 * **The response is read, not only the sentence.** Both failure messages come
 * from `error &&` on a mutation that takes every rejection, so a 404 from a
 * route that was never mounted, or a path misspelled in `useSummarizeTicket`,
 * draws exactly the same words. The 502 is the only thing that says the request
 * crossed the guard, both parses, the lookup and the readable-text check — the
 * same argument `ticket-reply.spec.ts` makes for the Polish button.
 *
 * Each test creates its own ticket through the webhook and navigates straight
 * to `/tickets/:id`: five workers share one `ticket_management_test` database
 * that `globalSetup` truncates once per run, so a row this spec did not create
 * is a row it may not read — and `ticket-detail.spec.ts` already owns the proof
 * that clicking a list row opens this page.
 */

/** The response to whichever Summarize button was pressed. */
function summaryResponse(page: Page) {
  return page.waitForResponse((response) =>
    response.url().includes("/summary"),
  );
}

test.describe("Ticket detail — summarizing", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, AGENT);
  });

  test("reaches the real route from the message panel, which answers 502", async ({
    page,
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-message-browser"),
    );

    await page.goto(`/tickets/${ticket.id}`);

    const [response] = await Promise.all([
      summaryResponse(page),
      page.getByRole("button", { name: "Summarize message" }).click(),
    ]);

    expect(response.status()).toBe(502);

    await expect(
      page.getByText("Could not summarize this message. Please try again."),
    ).toBeVisible();
    // The button is live again rather than left reading "Summarizing…", so a
    // failed summary can be retried without a reload.
    await expect(
      page.getByRole("button", { name: "Summarize message" }),
    ).toBeEnabled();
  });

  test("reaches the real route from the conversation panel once the thread has a reply", async ({
    page,
    request,
  }) => {
    const ticket = await sendEmailExpectingNewTicket(
      request,
      newInboundEmail("summary-conversation-browser"),
    );

    // The thread has to hold something before this panel exists at all: the
    // button is rendered in `ReplyThread`'s replies branch, because the route
    // refuses a conversation with none. The webhook's duplicate guard is the
    // cheapest way to put a line on it — same sender, same subject behind a
    // `Re:` prefix — and it needs no session, unlike posting as an agent.
    const followUp = await sendEmailExpectingExistingTicket(request, {
      from: ticket.senderEmail,
      fromName: ticket.senderName,
      subject: `Re: ${ticket.subject}`,
      body: "Still broken this morning, here is what I tried.",
    });

    expect(followUp.id).toBe(ticket.id);

    await page.goto(`/tickets/${ticket.id}`);

    const [response] = await Promise.all([
      summaryResponse(page),
      page.getByRole("button", { name: "Summarize conversation" }).click(),
    ]);

    expect(response.status()).toBe(502);

    await expect(
      page.getByText(
        "Could not summarize this conversation. Please try again.",
      ),
    ).toBeVisible();
    // The two panels fail independently, each holding its own mutation, so the
    // message panel below says nothing about a conversation that failed.
    await expect(
      page.getByText("Could not summarize this message. Please try again."),
    ).toBeHidden();
  });
});
