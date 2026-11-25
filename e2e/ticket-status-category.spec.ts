import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { AGENT, signIn } from "./support/auth";
import { createTicketWithSubject, newSearchToken } from "./support/tickets";
import type { TicketResponse } from "./support/inbound-email";

/**
 * The Status and Category dropdowns on `/tickets/:id` in a real browser:
 * resolving a ticket, classifying one, putting a classification back to
 * nothing — and the one thing only this layer can show, that each choice is
 * still true after a reload.
 *
 * **The reload is the reason this file exists**, and it is the same argument
 * `ticket-assign.spec.ts` makes for the third dropdown.
 * `tickets-api-status-category.spec.ts` owns every status code, every refusal,
 * the stored value read back over HTTP and the field set, and
 * `StatusAndCategorySelects.test.tsx` owns which word each trigger shows, the
 * "Unclassified" fallback for a null column and that mounting writes nothing.
 * Neither can say a choice made *in the UI* reached the database: a component
 * test fakes the request, and an API spec never renders the control. A reload
 * throws away every piece of React state and every cache entry the page had,
 * so a trigger that still reads the chosen word has read it back off a row.
 *
 * **Clearing a category is a test of its own, because it is a second Prisma
 * branch.** The route writes a real member for a classification and `null` to
 * clear the column, and the second is reachable in a browser only by
 * classifying first — so that test does the setup through the same control
 * rather than over HTTP, which keeps this file to one way of writing a ticket.
 *
 * **There is no matching third test for the status**, and that is not an
 * omission: `status` is not nullable, so every member is the same `UPDATE` and
 * the route has no second branch to reach.
 *
 * **Every ticket here is created by this spec and found by a token no other
 * worker holds.** Five workers share one `ticket_management_test` database that
 * `globalSetup` truncates once per *run*, so `/tickets` holds every row every
 * spec posted and ten of them fit on a page. Nothing below asserts a count, a
 * length or a position.
 *
 * Nothing is asserted about the Received or Last updated lines: they render
 * through `toLocaleString()`, so their text depends on the machine's locale and
 * timezone rather than on the app. Nothing is asserted about the two badges
 * above the dropdowns either — those are `StatusBadge` and `CategoryBadge`,
 * which their own component tests own; the claim here is about what the control
 * somebody used says afterwards.
 */

/**
 * The row a ticket renders into, found by its subject rather than by position.
 *
 * **Counted rather than guessed, 2026-11-26, because two reviews got the number
 * wrong in opposite directions.** `ticketRow` is identical in **five** files —
 * `ticket-detail`, `ticket-assign`, `tickets-filter`, `tickets-pagination` and
 * this one — and it is one line. `openFreshTicket` below is a **second** copy,
 * not a third: `ticket-detail.spec.ts` has no such helper, because it drives
 * create/goto/assert/click inline four times over to compare two click paths.
 *
 * That is the whole argument for which of the two to move and when. `ticketRow`
 * has five callers and no API worth guessing, so it belongs in
 * `support/tickets.ts`; `openFreshTicket` has two, which is exactly the
 * evidence question 4 of **When to extract a unit** says is not enough.
 *
 * Both are left here for now deliberately: this file was written at the end of
 * the status/category change, and moving a helper out of five green spec files
 * at that point is a refactor of its own rather than a step of this one.
 */
function ticketRow(page: Page, subject: string) {
  return page.getByRole("row").filter({ hasText: subject });
}

/**
 * One of the detail page's writing dropdowns, by the words next to it.
 *
 * `combobox` + the name a real `<label htmlFor>` gives it — `TicketFieldSelect`
 * renders its own `<dt>`/`<dd>` pair precisely so these words are a label
 * rather than an `aria-label`, which would outrank the trigger's content and
 * hide the value every assertion below reads.
 *
 * **The name is never optional on this page.** Three of these comboboxes are on
 * screen now (Status, Category, Assigned to), so a bare `getByRole("combobox")`
 * is a strict-mode violation rather than a shortcut.
 */
function dropdown(page: Page, label: string) {
  return page.getByRole("combobox", { name: label });
}

/**
 * Opens one of the dropdowns and picks an option out of it.
 *
 * It is a Radix Select, not a native one: the trigger is a `button` and the
 * items are `option`s rendered into a portal, so both halves are located by
 * role. `exact: true` for the same reason `ticket-assign.spec.ts` needs it —
 * `getByRole`'s name match is a case-insensitive substring by default, and
 * "General Question" is a substring of nothing here only by luck.
 */
async function chooseOption(page: Page, label: string, option: string) {
  await dropdown(page, label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/**
 * A ticket of this spec's own, opened at its detail page from the list.
 *
 * The list is narrowed by `?search=<token>` straight in the URL rather than by
 * typing: the toolbar is not what this file is about, and `?search=` is read on
 * load, so one navigation puts the row on screen with no 300ms debounce to wait
 * out. The subject link is the click path — `ticket-detail.spec.ts` owns the
 * proof that the row handler and the link both lead here, so one is enough.
 */
async function openFreshTicket(
  page: Page,
  request: APIRequestContext,
  label: string,
): Promise<TicketResponse> {
  const token = newSearchToken();
  const ticket = await createTicketWithSubject(
    request,
    label,
    `Update flow ${token}`,
  );

  await page.goto(`/tickets?search=${token}`);

  // Assert the row arrived before clicking it, so a list that never rendered
  // the ticket fails here rather than later on a locator timeout that says
  // nothing about which half broke.
  await expect(ticketRow(page, ticket.subject)).toBeVisible();
  await ticketRow(page, ticket.subject)
    .getByRole("link", { name: ticket.subject })
    .click();
  await expect(page).toHaveURL(`/tickets/${ticket.id}`);

  return ticket;
}

// Signing in is the only setup these tests share, and it is as an **agent**:
// resolving and classifying a ticket is ordinary work for the role the app
// exists for, so needing an admin here would be a bug rather than a detail.
// The tickets are not shared: each test posts its own, because a ticket created
// in a `beforeEach` would be a row the next test found lying around rather than
// one it put there — and this file changes the rows it reads.
test.describe("Ticket detail — status and category", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, AGENT);
  });

  test("resolves a ticket, and still says so after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "status-pick");

    // The webhook writes `open` on every ticket, so this is the state each one
    // starts in. Asserted before the click because "the trigger reads Resolved"
    // below would also hold on a control that had been showing that word all
    // along.
    await expect(dropdown(page, "Status")).toHaveText("Open");

    await chooseOption(page, "Status", "Resolved");

    // There is no optimistic update: the trigger goes on showing the old word
    // until the PATCH has answered and the detail query has refetched, so this
    // retrying assertion is also what proves the write was accepted.
    await expect(dropdown(page, "Status")).toHaveText("Resolved");

    await page.reload();

    // **The assertion this file was written for.** A reload rebuilds the React
    // tree and the query cache from nothing, so the only place this word can
    // come from is the row the server read back. A control holding the choice
    // in component state passes every line above this one and fails this one.
    await expect(dropdown(page, "Status")).toHaveText("Resolved");
  });

  test("classifies a ticket, and still says so after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "category-pick");

    // Every ticket arrives with `category: null` — the webhook writes none and
    // the classifier is Phase 5 — and "Unclassified" is the word the sentinel
    // option gives that state. Asserted first for the same reason as above.
    await expect(dropdown(page, "Category")).toHaveText("Unclassified");

    await chooseOption(page, "Category", "Refund Request");

    await expect(dropdown(page, "Category")).toHaveText("Refund Request");

    await page.reload();

    // The same proof as the status test, for the other column: the word
    // survived a page that was rebuilt from the database.
    await expect(dropdown(page, "Category")).toHaveText("Refund Request");
  });

  test("puts a classification back to Unclassified, and still says so after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "category-clear");

    // Setup, not an assertion about clearing: `category: null` is a different
    // write from `category: "refund_request"`, and a ticket can only be cleared
    // once it has been classified. Driven through the same control rather than
    // over HTTP so the test needs no second signed-in request context.
    await chooseOption(page, "Category", "Refund Request");
    await expect(dropdown(page, "Category")).toHaveText("Refund Request");

    // **The setup is reloaded too, and that is what stops this test passing
    // vacuously.** Its own point is the last line — "Unclassified" after a
    // reload — which is also what a ticket that was *never* classified reads,
    // so without this the whole test would stay green against an app that
    // writes nothing at all. The same measurement `ticket-assign.spec.ts`
    // records for its unassign test.
    await page.reload();
    await expect(dropdown(page, "Category")).toHaveText("Refund Request");

    await chooseOption(page, "Category", "Unclassified");

    // "Unclassified" is the sentinel option's label, never a value the column
    // holds — `TicketFieldSelect` looks the chosen value up in
    // `TICKET_CATEGORIES` and anything that is not a member becomes `null`,
    // which is what reaches the server.
    await expect(dropdown(page, "Category")).toHaveText("Unclassified");

    await page.reload();

    // The branch that clears the column really cleared it, rather than the
    // trigger merely forgetting the word it had been handed.
    await expect(dropdown(page, "Category")).toHaveText("Unclassified");
  });
});
