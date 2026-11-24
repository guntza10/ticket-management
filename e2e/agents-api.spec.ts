import { test, expect } from "@playwright/test";
import { ADMIN, AGENT, API_URL, signInViaApi } from "./support/auth";
import {
  AGENTS_URL,
  ALLOWED_AGENT_FIELDS,
  createUserViaApi,
  readAgents,
} from "./support/users";

// GET /api/agents — everybody a ticket can be handed to, as an id and a name.
// The list behind the assignee dropdown on /tickets/:id and nothing else.
//
// It reads the `user` table, so its module sits in `src/users/`, but it is a
// second router there because every route in `users.routes.ts` is admin-only
// and this one must not be. That is what the first describe below is about.
//
// No spec here asserts how many people the list holds: five workers share one
// database that `globalSetup` truncates once per *run*, so another worker's
// `createUserViaApi` can appear between any two requests. Every assertion is
// "this name is offered" or "this name is not".

test.describe("Agents API — who may read the list", () => {
  test("is 401 without a session", async ({ request }) => {
    const response = await request.get(AGENTS_URL);

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });

  // **The reason this endpoint exists at all.** `GET /api/users` is behind
  // `requireAdmin`, so an agent reading the roster gets a 403 — and assigning a
  // ticket is an agent's job. A `requireAdmin` added to this router by habit
  // would leave the dropdown empty for exactly the people the feature is for,
  // and this is the test that would say so.
  test("answers an agent session", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const { agents } = await readAgents(request);

    expect(agents.map((agent) => agent.name)).toContain(AGENT.name);
  });

  test("answers an admin session too", async ({ request }) => {
    await signInViaApi(request, ADMIN);

    const { agents } = await readAgents(request);

    expect(agents.map((agent) => agent.name)).toContain(AGENT.name);
  });
});

test.describe("Agents API — what it returns", () => {
  // "Agent" in the URL means "somebody who works tickets", not `role: "agent"`.
  // An admin can do everything an agent can
  // (`_resources/project/requirements.md` §1), so a list that filtered by role
  // would refuse to hand a ticket to a person who is allowed to work it —
  // including the only account a one-admin team has.
  test("offers admins as well as agents", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const { agents } = await readAgents(request);
    const names = agents.map((agent) => agent.name);

    expect(names).toContain(AGENT.name);
    expect(names).toContain(ADMIN.name);
  });

  test("carries an id and a name and nothing else", async ({ request }) => {
    await signInViaApi(request, AGENT);

    const { agents } = await readAgents(request);

    // Every row, not the first: a `select` is per query, but a route that built
    // its answer some other way could narrow one row and not another. The whole
    // sorted key set, so a route selecting every column cannot satisfy it.
    expect(agents.length).toBeGreaterThan(0);
    for (const agent of agents) {
      expect(Object.keys(agent).sort()).toEqual(ALLOWED_AGENT_FIELDS);
    }
  });

  // The one place this list disagrees with the roster, which goes on showing a
  // deleted account muted and badged so an admin can see why its address is
  // still taken. Here it would be somebody you could still hand work to.
  // `deletedAt: null` is also what `PATCH /api/tickets/:id` checks against, so
  // this is half of "the dropdown offers exactly what the assign endpoint
  // accepts" — the other half is in `tickets-api-assign.spec.ts`.
  test("leaves out an account that has been deleted", async ({ request }) => {
    await signInViaApi(request, ADMIN);
    const created = await createUserViaApi(request, "agents-deleted");

    // Asserted *before* the delete as well, which is what makes the absence
    // below a narrowing rather than a name that was never there.
    const before = await readAgents(request);
    expect(before.agents.map((agent) => agent.name)).toContain(created.name);

    const deleted = await request.delete(`${API_URL}/api/users/${created.id}`);
    expect(deleted.status()).toBe(200);

    const after = await readAgents(request);
    expect(after.agents.map((agent) => agent.name)).not.toContain(created.name);
  });

  // **No query parameters and no pagination, deliberately**, unlike both list
  // endpoints beside it: a picker that could only offer the first ten people
  // would silently refuse the eleventh. So `?page=` is not a bad value here,
  // it is a parameter this route has never heard of — ignored, not a 400 and
  // not a second page.
  //
  // The seeded accounts are the oldest two rows, so they are what a paginated
  // version would push off every page but the first. Asserting they are still
  // offered is what fails the day somebody adds a `skip`.
  test("ignores a page parameter instead of slicing or refusing", async ({
    request,
  }) => {
    await signInViaApi(request, AGENT);

    for (const page of ["2", "abc"]) {
      // eslint-disable-next-line no-await-in-loop
      const response = await request.get(AGENTS_URL, { params: { page } });

      expect(response.status(), `?page=${page}`).toBe(200);
      // eslint-disable-next-line no-await-in-loop
      const { agents } = (await response.json()) as {
        agents: { name: string }[];
      };
      expect(agents.map((agent) => agent.name)).toContain(ADMIN.name);
    }
  });
});
