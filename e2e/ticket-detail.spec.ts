import { test, expect, type Page } from "@playwright/test";
import { AGENT, signIn } from "./support/auth";
import { createTicketWithSubject, newSearchToken } from "./support/tickets";
import type { TicketResponse } from "./support/inbound-email";

/**
 * `/tickets/:id` in a real browser: the two ways a row opens, what the page
 * prints, and the way back.
 *
 * **The round trip is the reason this file exists.** `GET /api/tickets/:id` has
 * its own spec (`tickets-api-detail.spec.ts`) for every status code and the
 * field set, `route-protection.spec.ts` owns the signed-out redirect, and
 * component tests own which column the body renders and the client-side
 * sanitiser pass — so nothing below asserts any of those. What no other layer
 * can show is that the list's query reaches the detail page and comes back:
 * `ticketDetailLink` puts `location.search` into React Router's link *state*,
 * `TicketsTable` and `SubjectCell` each hand it over, and
 * `ticketListLink` narrows it back into the "Back to tickets" target. Three
 * files, one shape, and a browser is the only place the chain is really joined.
 *
 * **Two click paths, deliberately both.** The whole `<tr>` has an `onClick`
 * *and* the subject cell is a real `<Link>` — the row makes anywhere a target,
 * the link is what a keyboard reaches, a screen reader announces and ctrl-click
 * can open. They are separate mechanisms in separate files, so one test each.
 *
 * **Every row here is found through a search token no other worker holds.**
 * `/tickets` answers ten rows a page and five workers share one
 * `ticket_management_test` database truncated once per *run*, so a ticket this
 * spec posts is on page one only by luck — see `newSearchToken` in
 * `support/tickets.ts`. Nothing below asserts a count, a length or a position.
 */

/** The row a ticket renders into, found by its subject rather than by position. */
function ticketRow(page: Page, subject: string) {
  return page.getByRole("row").filter({ hasText: subject });
}

/**
 * Opens the ticket by clicking the row *away from* the subject link — the
 * status cell, whose accessible name is the one word "Open".
 *
 * It has to be a cell holding no anchor and no button: the row's handler
 * returns early for a click that landed on one, because the subject link would
 * otherwise navigate and the handler then push a second, identical history
 * entry. So clicking the subject here would prove the link, not the row.
 */
async function clickRowAwayFromTheLink(page: Page, subject: string) {
  await ticketRow(page, subject)
    .getByRole("cell", { name: "Open", exact: true })
    .click();
}

/**
 * What the detail page prints for one ticket.
 *
 * The subject is asserted as plain text rather than through
 * `getByRole("heading")`: `CardTitle` renders a `div`, which is an app-wide gap
 * with its own row in the root `CLAUDE.md`. Nothing is asserted about the
 * Received line — it renders through `toLocaleString()`, so its text depends on
 * the machine's locale and timezone rather than on the app.
 */
async function expectTicketShown(page: Page, ticket: TicketResponse) {
  // **Gate on a label only this page draws, before asserting anything the list
  // also shows.** React Router pushes the new URL before React commits the new
  // route, so for an instant after a click `toHaveURL` is already satisfied
  // while the *list* is still the DOM on screen — and that row carries this
  // ticket's subject, sender name, address and the word "Open". Every
  // assertion below would then pass without the detail page ever rendering.
  // Measured, not feared: with this line absent, deleting the sender-address
  // span from `TicketDetailPage` left the subject-link test green while the
  // row-click test went red, which is the same assertion passing or failing on
  // timing alone. The list's header says "Sender", so this `<dt>` is the
  // cheapest thing on screen that only one of the two pages has.
  await expect(page.getByText("From", { exact: true })).toBeVisible();
  await expect(page.getByText(ticket.subject)).toBeVisible();
  await expect(page.getByText(ticket.senderName)).toBeVisible();
  await expect(page.getByText(ticket.senderEmail)).toBeVisible();
  // The message body, which the *list* endpoint deliberately does not return —
  // so this is also the one place in a browser that proves the detail endpoint
  // is the one being read.
  await expect(page.getByText(ticket.body)).toBeVisible();
  // **Status and category became dropdowns on 2026-11-26**, and the two badges
  // above them still carry the same words — so `getByText("Open", { exact })`
  // is now two elements and a strict-mode violation. These read the controls
  // instead, which is the stronger claim in any case: it says the visible word
  // really is each dropdown's *label*, and that the current value is selected
  // rather than merely offered. That the badges are on screen too is
  // `TicketDetailPage.test.tsx`'s claim, where both copies are counted.
  //
  // "Open", not `open`: the column is a Postgres enum and the sentence a person
  // reads is `statusLabel`'s job. "Unclassified" is the branch every ticket
  // this file posts is in — the webhook writes no category — and it is the one
  // place in a browser that proves the sentinel item is what a `null` column
  // selects, rather than Radix drawing a blank trigger.
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveText(
    "Open",
  );
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveText(
    "Unclassified",
  );
  // **The assignee is a dropdown since 2026-11-24, and this is the one place in
  // a browser that says so.** Located by role and name, so it fails on a
  // version that printed the name as text: a `<label htmlFor>` pointing at the
  // trigger is what gives it the accessible name "Assigned to", and jsdom can
  // pin that name but not that a screen reader reads the value out with it.
  // Every ticket this file posts is fresh, so "Unassigned" is the branch on
  // screen — a blank trigger, which is what Radix draws for a value with no
  // matching option, would fail it.
  await expect(
    page.getByRole("combobox", { name: "Assigned to" }),
  ).toHaveText("Unassigned");
  // The label only, not the timestamp: `toLocaleString()` makes its text depend
  // on the machine's locale and timezone. That it reads `updatedAt` rather than
  // `createdAt` is `TicketDetailPage.test.tsx`'s claim, where the fixture gives
  // the two different days.
  await expect(page.getByText("Last updated", { exact: true })).toBeVisible();
}

function backLink(page: Page) {
  return page.getByRole("link", { name: "Back to tickets" });
}

// Signing in is the only setup every test shares. The rows are not: each test
// posts its own, because a ticket created in a `beforeEach` would be a row the
// next test found lying around rather than one it put there.
test.describe("Ticket detail", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, AGENT);
  });

  test("opens the ticket whose row was clicked, with its sender and its message", async ({
    page,
    request,
  }) => {
    const token = newSearchToken();
    const ticket = await createTicketWithSubject(
      request,
      "detail-row",
      `Row click ${token}`,
    );

    // Straight to a filtered URL rather than typing into the search box: this
    // test is not about the toolbar, and `?search=` is read on load, so one
    // navigation puts the row on screen with no 300ms debounce to wait out.
    await page.goto(`/tickets?search=${token}`);

    // Assert the row arrived first. Without this the click below would fail on
    // a locator timeout rather than saying the list never rendered the ticket.
    await expect(ticketRow(page, ticket.subject)).toBeVisible();

    await clickRowAwayFromTheLink(page, ticket.subject);

    await expect(page).toHaveURL(`/tickets/${ticket.id}`);
    await expectTicketShown(page, ticket);
  });

  test("returns from the ticket to the list the row was clicked on, search and all", async ({
    page,
    request,
  }) => {
    const token = newSearchToken();
    const ticket = await createTicketWithSubject(
      request,
      "detail-back",
      `Round trip ${token}`,
    );

    await page.goto(`/tickets?search=${token}`);
    await expect(ticketRow(page, ticket.subject)).toBeVisible();
    await clickRowAwayFromTheLink(page, ticket.subject);
    await expect(page).toHaveURL(`/tickets/${ticket.id}`);

    await backLink(page).click();

    // **The assertion this file was written for.** The detail URL carries no
    // query of its own, so `?search=` can only be back because the row handed
    // it over in link state and `ticketListLink` read it out again. A plain
    // `/tickets` link — or state that never arrived — lands here on a bare,
    // unfiltered list, which is a URL this line refuses.
    await expect(page).toHaveURL(`/tickets?search=${token}`);
    // And the question is really being asked again, not merely spelled in the
    // address bar: the row is on screen because the server was sent the search.
    await expect(ticketRow(page, ticket.subject)).toBeVisible();
  });

  test("carries a sort back as well as the search", async ({
    page,
    request,
  }) => {
    const token = newSearchToken();
    const ticket = await createTicketWithSubject(
      request,
      "detail-sorted",
      `Sorted trip ${token}`,
    );

    await page.goto(`/tickets?search=${token}`);
    await expect(ticketRow(page, ticket.subject)).toBeVisible();

    // A header click rewrites the whole query, so the list is now holding two
    // parameters rather than one — which is the point: the state travelling to
    // the detail page is the list's entire search string, not the search term.
    await page.getByRole("button", { name: "Subject" }).click();
    await expect(page).toHaveURL(
      `/tickets?sortBy=subject&sortOrder=asc&search=${token}`,
    );

    await clickRowAwayFromTheLink(page, ticket.subject);
    await expect(page).toHaveURL(`/tickets/${ticket.id}`);

    await backLink(page).click();

    await expect(page).toHaveURL(
      `/tickets?sortBy=subject&sortOrder=asc&search=${token}`,
    );
    await expect(ticketRow(page, ticket.subject)).toBeVisible();
  });

  test("opens the same ticket from the subject link", async ({
    page,
    request,
  }) => {
    const token = newSearchToken();
    const ticket = await createTicketWithSubject(
      request,
      "detail-link",
      `Subject link ${token}`,
    );

    await page.goto(`/tickets?search=${token}`);

    // The link, not the row: a real `<a href>` is what a keyboard user tabs to
    // and what ctrl-click can open in a new tab, and it is a different file
    // (`SubjectCell.tsx`) from the row handler. Located by role so this cannot
    // pass against a `<span>` somebody styled to look like a link.
    await ticketRow(page, ticket.subject)
      .getByRole("link", { name: ticket.subject })
      .click();

    await expect(page).toHaveURL(`/tickets/${ticket.id}`);
    await expectTicketShown(page, ticket);
    // The link carries the list's query too, so both paths lead to the same
    // page *and* the same way back — otherwise the keyboard path would quietly
    // strand somebody on a bare list.
    await expect(backLink(page)).toBeVisible();
    await backLink(page).click();
    await expect(page).toHaveURL(`/tickets?search=${token}`);
  });

  test("says a ticket id that names no ticket is not found, and shows no ticket", async ({
    page,
  }) => {
    // Well past anything a run creates and still a valid positive int, so the
    // server reaches the database and answers 404 rather than refusing the
    // parse. The page shows one sentence for both, on purpose: `invalid_params`
    // and `ticket_not_found` are the same typo from where a person sits.
    await page.goto("/tickets/2000000000");

    await expect(page.getByText("Ticket not found.")).toBeVisible();

    // Not an empty page: the way out is still there. Asserted because "no
    // ticket content" below would also hold on a page that rendered nothing at
    // all, which is the one way this test could pass while proving nothing.
    await expect(backLink(page)).toBeVisible();

    // No card, proven by the three things only a loaded ticket draws. `From` is
    // the field label, so this fails on a card rendered from an empty object
    // just as it would on one holding a real ticket.
    await expect(page.getByText("From", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "Assigned to" }),
    ).toHaveCount(0);
    await expect(page.getByText("Received", { exact: true })).toHaveCount(0);
  });
});
