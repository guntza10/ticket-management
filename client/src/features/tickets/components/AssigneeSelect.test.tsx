import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { Agent } from "../api/get-agents";
import type { TicketDetail } from "../api/get-ticket";
import AssigneeSelect from "./AssigneeSelect";

// `@/lib/api` faked whole, unlike `TicketDetailPage.test.tsx` which keeps
// `responseStatus` real: nothing here branches on a status code, so there is no
// logic in that module this file needs.
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), patch: vi.fn() },
}));

const AGENTS: Agent[] = [
  { id: "u-ana", name: "Ana Agent" },
  { id: "u-ben", name: "Ben Agent" },
];

/** The two fields the control reads, which is all its prop type asks for. */
type AssignableTicket = Pick<TicketDetail, "id" | "assignedTo">;

const UNASSIGNED_TICKET: AssignableTicket = { id: 7, assignedTo: null };

const CONTROL = { name: "Assigned to" };

function answerWith(agents: Agent[]) {
  vi.mocked(api.get).mockResolvedValue({
    data: { agents },
  } as AxiosResponse);
}

function renderControl(ticket: AssignableTicket = UNASSIGNED_TICKET) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <dl>
        <AssigneeSelect ticket={ticket} />
      </dl>
    </QueryClientProvider>,
  );
}

/**
 * What the dropdown is showing, read from the trigger.
 *
 * **Every assertion here goes through the trigger, and that is a property of
 * Radix rather than a preference.** While a Select is closed its items are
 * mounted into a detached node, so `screen.getByText("Ana Agent")` finds
 * nothing even when that option exists — the one item whose `value` matches
 * portals its text into the trigger. Which is exactly what makes the
 * `withCurrentAssignee` test below able to fail: a value with no matching item
 * leaves the trigger blank.
 */
function trigger() {
  return screen.getByRole("combobox", CONTROL);
}

// **Opening the dropdown and clicking an option is deliberately not here**, the
// rule the root CLAUDE.md already states for `TicketsFilters`: Radix's Select
// needs pointer-capture APIs jsdom does not implement, so such a test spends
// most of its lines proving its own polyfills. `e2e/ticket-assign.spec.ts` is
// where a real click lives.
//
// **Two things therefore have no coverage at this layer and the honest place to
// say so is here**: that choosing a person sends that person's id (the browser
// spec and `tickets-api-assign.spec.ts` own it between them), and the
// "Could not change who this ticket is assigned to." message, which needs a
// refused `PATCH` and the only way to ask for one is a click. Nothing anywhere
// reaches that message — a gap recorded rather than papered over.
describe("AssigneeSelect", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("names nobody when the ticket is in the shared pool", async () => {
    answerWith(AGENTS);

    renderControl();

    // `assignedTo: null` selects the sentinel, whose item reads "Unassigned".
    // A blank trigger would read as "still loading" rather than as "nobody".
    await waitFor(() => {
      expect(trigger()).toHaveTextContent("Unassigned");
    });
  });

  it("names the person holding the ticket", async () => {
    answerWith(AGENTS);

    renderControl({ id: 7, assignedTo: { id: "u-ben", name: "Ben Agent" } });

    await waitFor(() => {
      expect(trigger()).toHaveTextContent("Ben Agent");
    });
  });

  it("still names an assignee the endpoint no longer offers", async () => {
    // The state `withCurrentAssignee` exists for, and it is reachable today:
    // `GET /api/agents` leaves out soft-deleted accounts while deleting a user
    // does not clear the tickets they hold. Without the function the trigger
    // sits blank on a ticket that *is* assigned, which reads as the opposite of
    // the truth — the one thing an admin needs to see before handing it on.
    answerWith(AGENTS);

    renderControl({ id: 7, assignedTo: { id: "u-dana", name: "Dana Deleted" } });

    await waitFor(() => {
      expect(trigger()).toHaveTextContent("Dana Deleted");
    });
  });

  it("asks the agents endpoint, not the roster", async () => {
    answerWith(AGENTS);

    renderControl();

    await waitFor(() => {
      expect(trigger()).toHaveTextContent("Unassigned");
    });
    // `/api/users` is admin-only and paginated to ten rows, so an agent
    // reading it gets a 403 and an admin gets a dropdown missing the eleventh
    // person. Getting this wrong fails nowhere else.
    expect(vi.mocked(api.get)).toHaveBeenCalledWith("/api/agents", {
      signal: expect.any(AbortSignal),
    });
  });

  it("refuses a click until the list of agents has arrived", async () => {
    // Held open by hand rather than with fake timers: what is under test is a
    // request that has not answered, and a `resolve` this test owns is the only
    // way to assert both sides of that in one case. A real server answers far
    // too fast for a browser spec to land either assertion.
    let answer = () => {};
    vi.mocked(api.get).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ data: { agents: AGENTS } } as AxiosResponse);
      }),
    );

    renderControl();

    // A dropdown that opened here would offer the sentinel and nothing else,
    // so unassigning a ticket would look available and assigning would not.
    expect(trigger()).toBeDisabled();

    answer();

    await waitFor(() => {
      expect(trigger()).toBeEnabled();
    });
  });

  it("says so when the list of agents cannot be loaded, and stays shut", async () => {
    // A state no browser spec can stage: the server does not fail on request.
    vi.mocked(api.get).mockRejectedValue(new Error("network down"));

    renderControl();

    expect(
      await screen.findByText("Could not load the list of agents."),
    ).toBeVisible();
    // The pair is the claim. A message beside a dropdown that still opens
    // would offer a list of exactly one option — "Unassigned" — and a click on
    // it would send a write nobody asked for.
    expect(trigger()).toBeDisabled();
  });
});
