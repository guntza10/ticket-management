import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { Agent } from "@/features/tickets/api/get-agents";
import type { Reply } from "@/features/tickets/api/get-replies";
import type { TicketDetail } from "@/features/tickets/api/get-ticket";
import TicketDetailPage from "@/pages/TicketDetailPage";
import { axiosErrorWithStatus } from "@/test/axios-error";

// **A partial fake, unlike the other page tests, and the partial part is the
// point.** `@/lib/api` holds two different things: the axios instance, which is
// the boundary a test must replace, and `responseStatus`, a pure reader of an
// axios rejection that `isMissingTicket` calls. Faking the whole module would
// stub out the very logic the 400/404 cases below exist to prove — the test
// would then be asserting that the fake returns what it was told to.
// `importOriginal` keeps everything real except the one export that reaches a
// server.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

// Answered as an **agent** rather than an admin, the same quiet assertion
// TicketsPage.test.tsx makes: neither this page nor the endpoint behind it
// needs an admin, and a test that only ever ran as one could not tell.
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { name: "Agent", role: "agent" } } }),
  signOut: vi.fn(),
}));

const TICKET: TicketDetail = {
  id: 7,
  subject: "Invoice looks wrong for November",
  body: "Hi,\n\nThe total does not match my order.",
  bodyHtmlSanitized: null,
  status: "open",
  category: "refund_request",
  senderName: "Ana Ruiz",
  senderEmail: "ana.ruiz@example.com",
  assignedTo: null,
  createdAt: "2026-02-20T09:30:00.000Z",
  // **Deliberately a different day from `createdAt`.** The page draws both, and
  // identical values would let it read the wrong field in either line without a
  // test noticing — which is exactly the mistake available here, since the two
  // were equal on every real row until assignment existed.
  updatedAt: "2026-02-21T14:05:00.000Z",
};

const AGENTS: Agent[] = [
  { id: "u-ana", name: "Ana Agent" },
  { id: "u-ben", name: "Ben Agent" },
];

/**
 * The page issues three requests, so the fake answers by URL rather than with
 * one canned value: the ticket, the agent list behind `AssigneeSelect`, and the
 * thread.
 *
 * **The `/replies` branch has to be tested before the fallback.** The fallback
 * answers `{ ticket }` to anything it does not recognise, so without the check
 * the thread receives the detail envelope, reads `data.replies` as `undefined`,
 * and throws on `replies.length`.
 *
 * `agents` and `replies` are parameters because two tests below hand the page a
 * thread; the page's own cases do not care what is in either.
 */
function respondWith(
  ticket: TicketDetail,
  agents: Agent[] = AGENTS,
  replies: Reply[] = [],
) {
  vi.mocked(api.get).mockImplementation((url: string) => {
    if (url === "/api/agents") {
      return Promise.resolve({ data: { agents } } as AxiosResponse);
    }
    if (url.endsWith("/replies")) {
      return Promise.resolve({ data: { replies } } as AxiosResponse);
    }
    return Promise.resolve({ data: { ticket } } as AxiosResponse);
  });
}

function failWith(status: number) {
  vi.mocked(api.get).mockRejectedValue(axiosErrorWithStatus(status));
}

/**
 * Mounted through a `<Routes>` table rather than rendered bare, because the
 * page reads its id out of `useParams` — a bare render would hand it `""` and
 * `useTicket` would never fetch.
 *
 * `state` is the second parameter because it is a real input to this page: it
 * is what a row click put in `history.state`, and the only thing that decides
 * where "Back to tickets" points.
 */
function renderDetailPage(id = "7", state?: { from: string }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: `/tickets/${id}`, state }]}>
        <Routes>
          <Route path="/tickets/:id" element={<TicketDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// What only the page can answer. The two things it renders that have their own
// files are tested there instead: `TicketBody.test.tsx` owns which column is
// rendered and the second sanitiser pass, and `TicketsTable.test.tsx` owns the
// row click that arrives here.
describe("TicketDetailPage", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("shows every field of the ticket it fetched", async () => {
    respondWith(TICKET);

    renderDetailPage();

    // The whole answer reaching the screen, in one test rather than six: these
    // are not six behaviours, they are one render, and six tests of it would go
    // red together and say the same thing six times.
    expect(await screen.findByText(TICKET.subject)).toBeVisible();
    // **Status and category each appear twice since 2026-11-26, on purpose** —
    // once as the badge the ticket list also draws, once inside the dropdown
    // that writes — so these are `getAllByText`, and the count is part of the
    // claim rather than a way round an ambiguous query: remove either the
    // badges or the controls and this goes red instead of leaving a page that
    // quietly stopped offering one of them. The two can never disagree, since
    // both read the same `ticket`.
    expect(screen.getAllByText("Open")).toHaveLength(2);
    expect(screen.getAllByText("Refund Request")).toHaveLength(2);
    expect(screen.getByText(/Ana Ruiz/)).toBeVisible();
    expect(screen.getByText(/ana\.ruiz@example\.com/)).toBeVisible();
    expect(screen.getByText(/The total does not match my order/)).toBeVisible();
  });

  it("puts the assignee control on the page, naming who holds the ticket", async () => {
    respondWith(TICKET);

    renderDetailPage();

    // The page's half of assignment, and all of it: that the control is here
    // and is handed this ticket. **What it decides is `AssigneeSelect`'s own
    // test** — the deleted-assignee option, the three reasons it is disabled,
    // the two failure messages. Located by role and name, so the visible
    // "Assigned to" really is the dropdown's label rather than text beside it.
    expect(
      await screen.findByRole("combobox", { name: "Assigned to" }),
    ).toHaveTextContent("Unassigned");
  });

  it("puts the status and category controls on the page, holding this ticket", async () => {
    respondWith(TICKET);

    renderDetailPage();

    // The page's half of changing a ticket, and all of it: that both controls
    // are here, are told apart by name, and were handed *this* ticket rather
    // than a default. **What they decide is their own test** — the label maps,
    // the "Unclassified" option, and what a click sends.
    //
    // Located by role and name, so the visible words really are each
    // dropdown's label rather than text sitting beside it. That is a stronger
    // claim than the badge assertions above, which only prove the words are on
    // the page somewhere — and it is the assertion that fails if the two labels
    // are ever swapped.
    expect(
      await screen.findByRole("combobox", { name: "Status" }),
    ).toHaveTextContent("Open");
    expect(
      screen.getByRole("combobox", { name: "Category" }),
    ).toHaveTextContent("Refund Request");
  });

  it("draws Received and Last updated from their own fields", async () => {
    respondWith(TICKET);

    renderDetailPage();

    // Two lines, two fields, and the fixture gives them different days — so a
    // page reading `createdAt` into both would fail here. Dates are formatted
    // through `toLocaleString`, so the expected value is derived the same way
    // rather than written out: pinning a formatted string would make this test
    // about the machine's locale instead of about which field was read.
    expect(
      await screen.findByText(new Date(TICKET.createdAt).toLocaleString()),
    ).toBeVisible();
    expect(
      screen.getByText(new Date(TICKET.updatedAt).toLocaleString()),
    ).toBeVisible();
  });

  it("asks the endpoint for the id in the URL", async () => {
    respondWith(TICKET);

    renderDetailPage("7");

    await screen.findByText(TICKET.subject);
    // `/api/tickets/7`, not `/api/tickets` — which is the *list* endpoint and
    // would answer 200 with a different shape, so getting this wrong fails
    // nowhere else.
    expect(vi.mocked(api.get)).toHaveBeenCalledWith(
      "/api/tickets/7",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("reports a ticket that does not exist, with no ticket on screen", async () => {
    failWith(404);

    renderDetailPage("2000000000");

    expect(await screen.findByText("Ticket not found.")).toBeVisible();
    // The second half is the one worth asserting: a message *above* a card
    // still holding the previous ticket would be worse than no message.
    expect(screen.queryByText(TICKET.subject)).not.toBeInTheDocument();
  });

  it("reports an unparseable id the same way as a missing one", async () => {
    // The branch `isMissingTicket` exists for. The server separates these
    // deliberately — 400 for an id it cannot parse, 404 for one it looked up —
    // and the page deliberately does not: both are the same typo from where
    // the reader sits. Without this case a 400 shows axios's own
    // "Request failed with status code 400", which is what shipped first.
    failWith(400);

    renderDetailPage("99999999999999999999");

    expect(await screen.findByText("Ticket not found.")).toBeVisible();
  });

  it("shows the server's own failure for anything else", async () => {
    failWith(500);

    renderDetailPage();

    // Not "Ticket not found.": a 500 says the ticket may well exist and the
    // server is broken, which is a different thing to do about it.
    expect(
      await screen.findByText("Request failed with status code 500"),
    ).toBeVisible();
    expect(screen.queryByText("Ticket not found.")).not.toBeInTheDocument();
  });

  it("holds a placeholder while the request is unanswered", async () => {
    // A state no browser spec can land an assertion on: against a real server
    // it is gone in a few milliseconds. Held still here by a promise that
    // never settles.
    vi.mocked(api.get).mockReturnValue(new Promise(() => {}));

    const { container } = renderDetailPage();

    // `data-slot`, and this is the one assertion in the file that reads
    // markup. A skeleton is decoration: it has no role and no accessible name
    // on purpose, so there is nothing for `getByRole` to find. The claim that
    // carries the weight is the pair below it — neither the ticket nor an
    // error is on screen yet.
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(TICKET.subject)).not.toBeInTheDocument();
    expect(screen.queryByText("Ticket not found.")).not.toBeInTheDocument();
  });

  it("points back at a bare list when the page was opened cold", async () => {
    respondWith(TICKET);

    renderDetailPage("7");

    // No link state, which is what pasting or bookmarking a detail URL looks
    // like. There is no list to return to, so `/tickets` is the honest answer.
    expect(
      await screen.findByRole("link", { name: /Back to tickets/ }),
    ).toHaveAttribute("href", "/tickets");
  });

  it("points back at the list exactly as it was left", async () => {
    respondWith(TICKET);

    renderDetailPage("7", { from: "?status=open&sortBy=subject&page=2" });

    // The round trip the whole link-state decision exists for: the sort, the
    // filters and the page the row was clicked from all come back. Without it
    // "Back to tickets" throws away the question the person was asking.
    expect(
      await screen.findByRole("link", { name: /Back to tickets/ }),
    ).toHaveAttribute("href", "/tickets?status=open&sortBy=subject&page=2");
  });
  /**
   * **What the page contributes to the conversation, and all of it.** The thread
   * and the form each have their own file of tests for what they *decide*; what
   * only this layer can answer is that the card is on the page at all, under the
   * ticket, holding this ticket's thread and a box to add to it.
   *
   * Without this, the whole feature could be deleted from the page and every
   * other spec in the repo would stay green — the endpoints, the components and
   * the browser flow are all still correct, and nothing above them would notice
   * that nothing renders them.
   */
  it("puts the conversation under the ticket, holding this ticket's thread", async () => {
    respondWith(TICKET, AGENTS, [
      {
        id: 1,
        body: "Looking into it now.",
        senderType: "agent",
        author: { name: "Ana Agent" },
        createdAt: "2026-02-21T09:00:00.000Z",
      },
    ]);
    renderDetailPage();

    expect(await screen.findByText("Conversation")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Your reply" }),
    ).toBeInTheDocument();
    // A second `find`, not a `get`, and the reason is the cost this page takes
    // on purpose: the card's chrome arrives with the *ticket*, while the thread
    // is a separate query that has not answered yet at that point. A `get` here
    // fails, which is how the sequential pair shows up in a test.
    expect(await screen.findByText("Looking into it now.")).toBeInTheDocument();
  });

  /**
   * The conversation is mounted only once the ticket has arrived, because the
   * thread needs the sender's name to attribute a customer's reply. That makes
   * the thread's request a *sequential* one, which is a cost taken on purpose —
   * and this is the assertion that goes red if somebody "improves" it by
   * hoisting the card out of that branch to parallelise the two requests.
   */
  it("shows no conversation while the ticket is still loading", () => {
    vi.mocked(api.get).mockReturnValue(new Promise(() => {}));
    renderDetailPage();

    expect(screen.queryByText("Conversation")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Your reply" }),
    ).not.toBeInTheDocument();
  });

  /**
   * The other half of the same branch, and the sharper one: a reply box under
   * "Ticket not found." would invite somebody to write into a ticket that does
   * not exist.
   */
  it("shows no conversation for a ticket that does not exist", async () => {
    failWith(404);
    renderDetailPage();

    expect(await screen.findByText("Ticket not found.")).toBeInTheDocument();
    expect(screen.queryByText("Conversation")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Your reply" }),
    ).not.toBeInTheDocument();
  });
});
