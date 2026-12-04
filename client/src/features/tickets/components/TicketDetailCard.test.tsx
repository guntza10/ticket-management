import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { TicketDetail } from "../api/get-ticket";
import TicketDetailCard from "./TicketDetailCard";

// The card owns three dropdowns, and two of them read `/api/agents`, so the
// boundary has to be faked even though nothing here is about the dropdowns.
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), patch: vi.fn() },
}));

const TICKET: TicketDetail = {
  id: 7,
  subject: "Cannot reset my password",
  body: "I click the link and nothing happens.",
  bodyHtmlSanitized: null,
  status: "open",
  category: "technical_question",
  senderName: "Lena Hartman",
  senderEmail: "lena.hartman@example.com",
  assignedTo: null,
  // Different days on purpose: a card reading `createdAt` twice would pass with
  // one date and this is what makes the two lines separate claims.
  createdAt: "2026-11-20T09:00:00.000Z",
  updatedAt: "2026-11-24T15:30:00.000Z",
};

function renderCard(
  props: Partial<{ ticket: TicketDetail | undefined; isPending: boolean }> = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TicketDetailCard
        ticket={"ticket" in props ? props.ticket : TICKET}
        isPending={props.isPending ?? false}
      />
    </QueryClientProvider>,
  );
}

/** Every loading placeholder inside one render's own container. */
function placeholders(container: HTMLElement) {
  return container.querySelectorAll('[data-slot="skeleton"]');
}

/** The block holding the customer's message and whatever acts on it. */
function messageBlock(container: HTMLElement) {
  const block = container.querySelector<HTMLElement>(".border-t");

  if (!block) {
    throw new Error("the card rendered no message block");
  }

  return block;
}

describe("TicketDetailCard", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockResolvedValue({
      data: { agents: [] },
    } as AxiosResponse);
  });

  it("shows the ticket's facts and its message", async () => {
    renderCard();

    expect(screen.getByText(TICKET.subject)).toBeInTheDocument();
    expect(screen.getByText(/Lena Hartman/)).toBeInTheDocument();
    expect(screen.getByText(/lena\.hartman@example\.com/)).toBeInTheDocument();
    expect(screen.getByText(TICKET.body)).toBeInTheDocument();
    expect(await screen.findByText("Message")).toBeInTheDocument();
  });

  // Received and Last updated are drawn from **their own fields**, which the
  // fixture's two different days are what make assertable: a card reading
  // `createdAt` twice would show one date in both places and pass with equal
  // timestamps.
  it("draws Received and Last updated from their own fields", () => {
    renderCard();

    expect(
      screen.getByText(new Date(TICKET.createdAt).toLocaleString()),
    ).toBeInTheDocument();
    expect(
      screen.getByText(new Date(TICKET.updatedAt).toLocaleString()),
    ).toBeInTheDocument();
  });

  it("shows placeholders instead of a ticket while one is loading", () => {
    const { container } = renderCard({ isPending: true });

    expect(placeholders(container).length).toBeGreaterThan(0);
    expect(screen.queryByText(TICKET.subject)).not.toBeInTheDocument();
  });

  // Neither loading nor loaded: the request failed, and `ErrorMessage` above
  // this card is what says so. Nothing here rather than a card holding the
  // previous ticket.
  it("renders nothing when there is no ticket and nothing in flight", () => {
    const { container } = renderCard({ ticket: undefined });

    expect(container).toBeEmptyDOMElement();
  });

  /**
   * **The agreement assertion, which is the reason both branches live in one
   * file.** The skeleton's whole job is that nothing moves when the data
   * arrives, so its controls column has to hold one placeholder pair per control
   * the loaded card renders. Add a fourth dropdown to the card and forget the
   * skeleton — the failure the hoisted class consts cannot catch, because they
   * only stop the *classes* drifting — and this is what goes red.
   *
   * Counted against the **rendered** control count rather than against `3`,
   * which is the same move `UsersTable.test.tsx` makes when it compares every
   * body against the rendered `columnheader` count instead of a literal `5`.
   *
   * The skeleton's rows are located by class because they have no role to query:
   * a placeholder is deliberately not announced to anybody. `data-slot` is
   * shadcn's own attribute rather than markup added for this test, which is the
   * same hook `UsersTable.test.tsx` and `TicketDetailPage.test.tsx` already use.
   */
  it("gives the skeleton one placeholder pair per control the card renders", async () => {
    const loaded = renderCard();
    const controls = await screen.findAllByRole("combobox");
    loaded.unmount();

    const { container } = renderCard({ isPending: true });
    const controlRows = container.querySelectorAll(".space-y-3 > div");

    expect(controls.length).toBeGreaterThan(0);
    expect(controlRows).toHaveLength(controls.length);
    for (const row of controlRows) {
      expect(placeholders(row as HTMLElement)).toHaveLength(2);
    }
  });

  /**
   * The same agreement one block lower, and the mistake it catches is a button
   * added under the message with no placeholder behind it — which shifts the
   * page at the moment the data arrives, the one thing the skeleton exists to
   * prevent.
   *
   * The two is the label and the message itself; everything past them is one
   * placeholder per button, counted against the **rendered** buttons rather
   * than against a literal.
   */
  it("gives the skeleton a placeholder for every button under the message", async () => {
    const loaded = renderCard();
    await screen.findByText("Message");
    const buttons = messageBlock(loaded.container).querySelectorAll("button");
    loaded.unmount();

    const { container } = renderCard({ isPending: true });

    expect(buttons.length).toBeGreaterThan(0);
    expect(placeholders(messageBlock(container))).toHaveLength(
      2 + buttons.length,
    );
  });
});
