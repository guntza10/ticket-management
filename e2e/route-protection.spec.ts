import { test, expect, type Page } from "@playwright/test";
import { ADMIN, AGENT, signIn } from "./support/auth";

// The home page's own heading, not body copy. It used to be a sentence
// ("You are signed in."), which the dashboard replaced — and the dashboard's
// numbers are a request away, so asserting one of those would tie these specs
// to how many tickets the database happens to hold.
function homeHeading(page: Page) {
  return page.getByRole("heading", { name: "Dashboard" });
}

// Assert on a row the table actually renders, not on page chrome. These specs
// used to look for a placeholder sentence; the commit that replaced it with the
// real table never updated them, so two went red and the third ("not visible")
// passed for the wrong reason — the text was simply gone. Data is what makes
// this page correct, so data is what the assertions read.
function userRow(page: Page, email: string) {
  return page.getByRole("cell", { name: email });
}

test.describe("Route protection — signed out", () => {
  test("redirects a signed-out visitor from / to /login", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });

  test("redirects a signed-out visitor from /users to /login", async ({
    page,
  }) => {
    await page.goto("/users");

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });

  // /tickets is open to both roles, which is a different thing from being open
  // to nobody: it is still wrapped in ProtectedRoute, just without a `role`.
  //
  // Landing on /login does not on its own prove ProtectedRoute did it. Two
  // layers send a signed-out visitor there and the URL looks identical from
  // both: the route guard, which never mounts the page, and the 401
  // interceptor in client/src/lib/api.ts, which mounts it, lets it ask the
  // server, and redirects on the refusal. Delete <ProtectedRoute> from this
  // route and the URL assertion alone still passes — which is the shape of
  // mistake CLAUDE.md records about this very file.
  //
  // So the test watches for the request instead. A guarded route never mounts
  // TicketsPage, so useTickets never runs and nothing asks /api/tickets. This
  // is observation, not interception: no page.route(), nothing about the real
  // flow is altered.
  test("redirects a signed-out visitor from /tickets to /login", async ({
    page,
  }) => {
    const ticketRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/tickets")) {
        ticketRequests.push(request.url());
      }
    });

    await page.goto("/tickets");

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    // The assertion that tells the guard from the interceptor.
    expect(ticketRequests).toEqual([]);
  });

  // /tickets/:id is its own <Route> with its own <ProtectedRoute>, so it is
  // its own thing to forget — wrapping the list says nothing about the detail
  // page. Watched the same way and for the same reason: the URL alone cannot
  // tell the guard from the 401 interceptor, and `/api/tickets/7` is a request
  // an unguarded page would certainly make.
  test("redirects a signed-out visitor from a ticket's page to /login", async ({
    page,
  }) => {
    const ticketRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/tickets")) {
        ticketRequests.push(request.url());
      }
    });

    // The id need not exist: a guarded route refuses before anything looks it
    // up, which is itself part of the claim.
    await page.goto("/tickets/7");

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(ticketRequests).toEqual([]);
  });
});

test.describe("Route protection — signed in", () => {
  test("lets an admin open /users", async ({ page }) => {
    await signIn(page, ADMIN);

    await page.goto("/users");

    await expect(page).toHaveURL("/users");
    // Both seeded accounts, so this also proves the request carried the session
    // cookie: without it the API answers 401 and no row is rendered at all.
    await expect(userRow(page, ADMIN.email)).toBeVisible();
    await expect(userRow(page, AGENT.email)).toBeVisible();
  });

  test("sends an agent who opens /users home, not to /login", async ({
    page,
  }) => {
    await signIn(page, AGENT);

    await page.goto("/users");

    await expect(page).toHaveURL("/");
    await expect(homeHeading(page)).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });

  test("redirects a signed-in user away from /login", async ({ page }) => {
    await signIn(page, ADMIN);

    await page.goto("/login");

    await expect(page).toHaveURL("/");
    await expect(homeHeading(page)).toBeVisible();
  });
});

test.describe("Role-driven navigation", () => {
  test("shows the Users link to an admin", async ({ page }) => {
    await signIn(page, ADMIN);

    const usersLink = page.getByRole("link", { name: "Users" });
    await expect(usersLink).toBeVisible();

    await usersLink.click();
    await expect(page).toHaveURL("/users");
    await expect(userRow(page, ADMIN.email)).toBeVisible();
  });

  test("hides the Users link from an agent", async ({ page }) => {
    await signIn(page, AGENT);

    await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  });
});
