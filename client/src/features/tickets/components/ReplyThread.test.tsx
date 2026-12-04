import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { Reply } from "../api/get-replies";
import ReplyThread from "./ReplyThread";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

// No MemoryRouter here: the thread renders no links and reads no params — the
// ticket id arrives as a prop, which is the whole reason the page threads one
// value into both this and `ReplyForm`.
const SENDER_NAME = "Lena Hartman";

const AGENT_REPLY: Reply = {
  id: 1,
  body: "Looking into it now.",
  senderType: "agent",
  author: { name: "Ana Agent" },
  createdAt: "2026-11-20T09:00:00.000Z",
};

const CUSTOMER_REPLY: Reply = {
  id: 2,
  body: "Still nothing today.",
  senderType: "customer",
  author: null,
  createdAt: "2026-11-21T09:00:00.000Z",
};

function answerWith(replies: Reply[]) {
  vi.mocked(api.get).mockResolvedValue({
    data: { replies },
  } as AxiosResponse);
}

function renderThread(ticketId = "7") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ReplyThread ticketId={ticketId} senderName={SENDER_NAME} />
    </QueryClientProvider>,
  );
}

describe("ReplyThread", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("names the author of an agent reply", async () => {
    answerWith([AGENT_REPLY]);
    renderThread();

    expect(await screen.findByText(/Ana Agent/)).toBeInTheDocument();
    expect(screen.getByText(AGENT_REPLY.body)).toBeInTheDocument();
  });

  // **The assertion the `senderName` prop exists for.** A customer reply has no
  // `user` row, so its name can only come from the ticket — which lives in a
  // different query. Read `author` here instead and this is the test that goes
  // red; the discriminated union in `api/get-replies.ts` makes it a `tsc` error
  // first, and this is the backstop for the version of that mistake which
  // type-checks (`author?.name ?? "Agent"`).
  it("names a customer reply after the ticket's sender", async () => {
    answerWith([CUSTOMER_REPLY]);
    renderThread();

    expect(
      await screen.findByText(new RegExp(SENDER_NAME)),
    ).toBeInTheDocument();
  });

  // **Asserted as the attribution line rather than as a class.** The two sides
  // are also distinguished by a left border, and jsdom does no layout, so a
  // class-name assertion would claim something this environment cannot see. What
  // it *can* see is that each line says which side wrote it.
  it("says which side of the conversation each reply came from", async () => {
    answerWith([AGENT_REPLY, CUSTOMER_REPLY]);
    renderThread();

    expect(await screen.findByText(/Ana Agent · Agent ·/)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`${SENDER_NAME} · Customer ·`)),
    ).toBeInTheDocument();
  });

  // The order is the server's (`createdAt asc, id asc`) and the client must not
  // re-decide it, the same rule both tables follow.
  it("keeps the replies in the order the server sent them", async () => {
    answerWith([AGENT_REPLY, CUSTOMER_REPLY]);
    renderThread();

    const items = await screen.findAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(AGENT_REPLY.body);
    expect(items[1]).toHaveTextContent(CUSTOMER_REPLY.body);
  });

  // The ordinary state of every ticket the webhook creates, and one the real
  // stack will not hold still for: by the time a spec looks, somebody has
  // usually replied.
  it("says so when a ticket has no replies yet", async () => {
    answerWith([]);
    renderThread();

    expect(await screen.findByText("No replies yet.")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  // Held unanswered on purpose — a promise that never settles is the only way
  // to assert a loading state, since a real server answers before an assertion
  // can land on it.
  it("holds a placeholder while the thread is unanswered", () => {
    vi.mocked(api.get).mockReturnValue(new Promise(() => {}));
    const { container } = renderThread();

    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      4,
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("reports a thread it could not load, with no replies on screen", async () => {
    vi.mocked(api.get).mockRejectedValue(new Error("network down"));
    renderThread();

    expect(
      await screen.findByText("Could not load the conversation."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  // **Getting this wrong fails nowhere else.** Asking `/api/tickets/7` would
  // answer a ticket, `data.replies` would be `undefined`, and the thread would
  // throw — but only in a browser, because every other test here fakes the
  // answer rather than the URL.
  /**
   * The invariant the page cannot state: the button is offered exactly in the
   * branch where the route would accept the call, and the route refuses a
   * thread with nothing in it. Asserted for two of the branches that reach
   * that refusal, unanswered and empty; the failed branch is not covered here.
   */
  it("offers no way to summarize a thread it has nothing to show", async () => {
    answerWith([]);
    renderThread();

    expect(
      screen.queryByRole("button", { name: /Summarize conversation/ }),
    ).not.toBeInTheDocument();

    expect(await screen.findByText("No replies yet.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Summarize conversation/ }),
    ).not.toBeInTheDocument();
  });

  it("offers the summary button once the thread has replies", async () => {
    answerWith([
      {
        id: 1,
        body: "We found the cause.",
        createdAt: "2026-11-27T09:00:00.000Z",
        senderType: "agent",
        author: { name: "Agent" },
      },
    ]);
    renderThread();

    expect(
      await screen.findByRole("button", { name: "Summarize conversation" }),
    ).toBeEnabled();
  });

  it("asks the endpoint for the ticket in its props", async () => {
    answerWith([]);
    renderThread("42");

    await screen.findByText("No replies yet.");

    expect(vi.mocked(api.get)).toHaveBeenCalledWith("/api/tickets/42/replies", {
      signal: expect.any(AbortSignal),
    });
  });
});
