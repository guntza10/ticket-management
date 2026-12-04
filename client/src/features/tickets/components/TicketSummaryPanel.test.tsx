import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { axiosErrorWithStatus } from "@/test/axios-error";
import type { SummaryTarget } from "../../../../../core/schemas/summaries.ts";
import TicketSummaryPanel from "./TicketSummaryPanel";

vi.mock("@/lib/api", () => ({ api: { post: vi.fn() } }));

// The E2E run cannot reach a model at all — `OPENAI_BASE_URL` points at a dead
// port there — so every state below the 502 is reachable only here.
function answers(
  summary: string,
  counts: { messageTruncated?: boolean; omittedReplies?: number } = {},
) {
  vi.mocked(api.post).mockResolvedValue({
    data: { summary, messageTruncated: false, omittedReplies: 0, ...counts },
  } as AxiosResponse);
}

function renderPanel(target: SummaryTarget = "message", ticketId = "7") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <TicketSummaryPanel ticketId={ticketId} target={target} />
    </QueryClientProvider>,
  );
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("TicketSummaryPanel", () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
  });

  it("offers a button and no panel until it is pressed", () => {
    renderPanel();

    expect(
      screen.getByRole("button", { name: "Summarize message" }),
    ).toBeEnabled();
    expect(screen.queryByText("Message summary")).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  // Each button names what it summarizes, because the page holds two of them
  // and "Summarize" twice is two controls a reader cannot tell apart.
  it.each([
    ["message", "Summarize message", "Message summary"],
    ["conversation", "Summarize conversation", "Conversation summary"],
  ] as const)(
    "names the %s button and its heading for that target",
    async (target, action, heading) => {
      answers("- the invite links expire at once");
      renderPanel(target);

      press(action);

      expect(await screen.findByText(heading)).toBeInTheDocument();
      expect(
        screen.getByText("- the invite links expire at once"),
      ).toBeInTheDocument();
    },
  );

  // The target reaches the server as the body rather than as a second route,
  // so this is the assertion that joins the prop to the request.
  it.each(["message", "conversation"] as const)(
    "asks the summary route for the %s of the ticket it was given",
    async (target) => {
      answers("- something");
      renderPanel(target, "42");

      press(target === "message" ? "Summarize message" : "Summarize conversation");

      await waitFor(() =>
        expect(api.post).toHaveBeenCalledWith("/api/tickets/42/summary", {
          target,
        }),
      );
    },
  );

  // Every press re-generates, which is the whole reason the answer is held by
  // the mutation and never cached.
  it("replaces the summary on a second press", async () => {
    answers("- first reading");
    renderPanel();

    press("Summarize message");
    expect(await screen.findByText("- first reading")).toBeInTheDocument();

    answers("- second reading");
    press("Summarize message again");

    expect(await screen.findByText("- second reading")).toBeInTheDocument();
    expect(screen.queryByText("- first reading")).not.toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(2);
  });

  // Held unanswered by hand: a real server answers before an assertion can
  // land on the pending state, and this is the state that says a paid request
  // is already on its way.
  it("keeps the button in place and dead while the request is unanswered", async () => {
    let answer = () => {};
    vi.mocked(api.post).mockReturnValue(
      new Promise((resolve) => {
        answer = () =>
          resolve({
            data: { summary: "- done", messageTruncated: false, omittedReplies: 0 },
          } as AxiosResponse);
      }),
    );
    renderPanel();

    press("Summarize message");

    const working = await screen.findByRole("button", { name: "Summarizing…" });
    expect(working).toBeDisabled();

    fireEvent.click(working);
    expect(api.post).toHaveBeenCalledTimes(1);

    answer();
    expect(await screen.findByText("- done")).toBeInTheDocument();
  });

  it("reports a refused request without claiming a summary", async () => {
    vi.mocked(api.post).mockRejectedValue(axiosErrorWithStatus(502));
    renderPanel("conversation");

    press("Summarize conversation");

    expect(
      await screen.findByText(
        "Could not summarize this conversation. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Conversation summary")).not.toBeInTheDocument();
  });

  // A summary of part of a ticket that does not say so is the lie this pair of
  // fields exists to prevent, and the two mean different things to a reader.
  it("says nothing about truncation when the whole ticket fitted", async () => {
    answers("- all of it");
    renderPanel("conversation");

    press("Summarize conversation");

    expect(await screen.findByText("- all of it")).toBeInTheDocument();
    expect(screen.queryByText(/too long to read whole/)).not.toBeInTheDocument();
    expect(screen.queryByText(/did not fit/)).not.toBeInTheDocument();
  });

  it("says the opening message was cut when it was", async () => {
    answers("- part of it", { messageTruncated: true });
    renderPanel("conversation");

    press("Summarize conversation");

    expect(
      await screen.findByText(/first message was too long to read whole/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/did not fit/)).not.toBeInTheDocument();
  });

  it.each([
    [1, "The 1 oldest reply did not fit"],
    [7, "The 7 oldest replies did not fit"],
  ])("counts the %i replies left out", async (omittedReplies, sentence) => {
    answers("- the recent turns", { omittedReplies });
    renderPanel("conversation");

    press("Summarize conversation");

    expect(await screen.findByText(new RegExp(sentence))).toBeInTheDocument();
    expect(
      screen.queryByText(/first message was too long/),
    ).not.toBeInTheDocument();
  });
});
