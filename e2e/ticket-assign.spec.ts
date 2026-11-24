import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { AGENT, signIn } from "./support/auth";
import { createTicketWithSubject, newSearchToken } from "./support/tickets";
import type { TicketResponse } from "./support/inbound-email";

/**
 * The assignee dropdown on `/tickets/:id` in a real browser: picking somebody,
 * putting the ticket back in the shared pool, and the one thing only this layer
 * can show — that either choice is still true after a reload.
 *
 * **The reload is the reason this file exists.** `PATCH /api/tickets/:id` has
 * its own spec (`tickets-api-assign.spec.ts`) for every status code, the stored
 * answer, the field set and every refusal, and `AssigneeSelect.test.tsx` owns
 * the states a real stack will not produce on demand — the agent list failing,
 * a write in flight, the control refusing a second click. Neither can say the
 * choice reached the database *through the UI*: a component test fakes the
 * request, and an API spec never renders the control. A reload throws away
 * every piece of React state and every cache entry the page had, so a trigger
 * that still reads the chosen name after one has read it back off a row.
 *
 * **Both directions are driven, because they are two Prisma branches.** The
 * route writes `connect` for a person and `disconnect` for nobody
 * (`tickets.routes.ts`), and the second is reachable in a browser only by
 * assigning first — so the unassign test does that through the same control
 * rather than over HTTP, which keeps this file to one way of writing a ticket.
 *
 * **Every ticket here is created by this spec and found by a token no other
 * worker holds.** Five workers share one `ticket_management_test` database that
 * `globalSetup` truncates once per *run*, so `/tickets` holds every row every
 * spec posted and ten of them fit on a page. Nothing below asserts a count, a
 * length or a position — not of the table and not of the dropdown, whose
 * options are every account in the database, including the ones other specs
 * create while this one runs.
 *
 * Nothing is asserted about the Received or Last updated lines: they render
 * through `toLocaleString()`, so their text depends on the machine's locale and
 * timezone rather than on the app.
 */

/**
 * The row a ticket renders into, found by its subject rather than by position.
 *
 * **This and `openFreshTicket` below are a second copy of what
 * `ticket-detail.spec.ts` holds, and moving both into `support/tickets.ts` was
 * raised and deferred** (`clean-code-reviewer`, 2026-11-24; decided by the user).
 * The finding is right about the cost: two files now agree, with nothing
 * enforcing it, that a row is found by its subject text and that the subject is
 * the link which opens the detail page. What declined the move is the same
 * reasoning that declined `useDebouncedSearch` — not restructuring at the end of
 * a change where everything else is settled and proven able to fail — plus the
 * `splitRows()` precedent, which tolerates exactly this shape of duplication
 * across two test files.
 *
 * **Trigger: the third spec that opens a ticket from the list.** At that point
 * the move is one import line into a module both files already import, and three
 * callers' worth of evidence about what the helper should take.
 */
function ticketRow(page: Page, subject: string) {
  return page.getByRole("row").filter({ hasText: subject });
}

/**
 * The dropdown saying who is working this ticket.
 *
 * `combobox` + the name a real `<label htmlFor>` gives it, the way
 * `tickets-filter.spec.ts` locates the toolbar's two selects. Located by role
 * so this cannot pass against a version that printed the assignee as text, and
 * by the label rather than by the value, which is the thing every assertion
 * below is about.
 */
function assignee(page: Page) {
  return page.getByRole("combobox", { name: "Assigned to" });
}

/**
 * Opens the dropdown and picks one of its options.
 *
 * It is a Radix Select, not a native one: the trigger is a `button` and the
 * items are `option`s rendered into a portal, so both halves are located by
 * role. **`exact: true` is load-bearing** — `getByRole`'s name match is a
 * case-insensitive substring by default, and the roster other specs write to
 * holds accounts called `Created agents-deleted` and `Created assign-deleted`,
 * each of which the dropdown offers and each of which contains "agent".
 * Without it this locator is a strict-mode violation that depends on which
 * worker ran first.
 */
async function chooseAssignee(page: Page, option: string) {
  await assignee(page).click();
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
    `Assign flow ${token}`,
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

// Signing in is the only setup these two tests share. The tickets are not: each
// test posts its own, because a ticket created in a `beforeEach` would be a row
// the next test found lying around rather than one it put there — and this file
// changes the rows it reads.
test.describe("Ticket detail — assignment", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, AGENT);
  });

  test("hands a ticket to an agent, and still says so after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "assign-pick");

    // The webhook writes no assignee, so this is the state every fresh ticket
    // starts in. Asserted before the click because "the trigger reads Agent"
    // below would also hold on a control that had been showing that name all
    // along.
    await expect(assignee(page)).toHaveText("Unassigned");

    await chooseAssignee(page, AGENT.name);

    // There is no optimistic update: the trigger goes on showing the old value
    // until the PATCH has answered and the detail query has refetched, so this
    // retrying assertion is also what proves the write was accepted.
    await expect(assignee(page)).toHaveText(AGENT.name);

    await page.reload();

    // **The assertion this file was written for.** A reload rebuilds the React
    // tree and the query cache from nothing, so the only place this name can
    // come from is the row the server read back — which is the one claim
    // neither `AssigneeSelect.test.tsx` (its request is faked) nor
    // `tickets-api-assign.spec.ts` (it never renders the control) can make.
    // A control holding the choice in component state passes every line above
    // this one and fails this one.
    await expect(assignee(page)).toHaveText(AGENT.name);
  });

  test("puts a ticket back in the shared pool, and still says so after a reload", async ({
    page,
    request,
  }) => {
    await openFreshTicket(page, request, "assign-clear");

    // Setup, not an assertion about unassigning: the route takes `disconnect`
    // only on a ticket that is currently connected, and the only writer a
    // browser has is this control. Driven through the UI rather than over HTTP
    // so the test needs no second signed-in request context.
    await chooseAssignee(page, AGENT.name);
    await expect(assignee(page)).toHaveText(AGENT.name);

    // **The setup is reloaded too, and that is what stops this test passing
    // vacuously.** Its own point is the last line — "Unassigned" after a
    // reload — which is also what a ticket that was *never* assigned reads,
    // so without this the whole test would stay green against an app that
    // writes nothing at all. Measured, not feared: with this reload absent,
    // the break that makes the control hold its choice locally and skip the
    // write turned the test above red and left this one green.
    await page.reload();
    await expect(assignee(page)).toHaveText(AGENT.name);

    await chooseAssignee(page, "Unassigned");

    // "Unassigned" is the sentinel option's label, never a value the column
    // holds — the handler turns anything that is not a real user id into
    // `null`, which is what reaches the server.
    await expect(assignee(page)).toHaveText("Unassigned");

    await page.reload();

    // The same proof as above for the other Prisma branch: `disconnect` really
    // cleared the column, rather than the trigger merely forgetting the name it
    // had been handed. Worth driving rather than assuming — this is a different
    // statement from the one the test above exercises.
    await expect(assignee(page)).toHaveText("Unassigned");
  });
});
