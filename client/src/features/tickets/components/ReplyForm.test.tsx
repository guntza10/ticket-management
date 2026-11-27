import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import ReplyForm from "./ReplyForm";

vi.mock("@/lib/api", () => ({ api: { post: vi.fn() } }));

// **Every branch of this form is reachable here, which is new on this page.**
// The three dropdowns beside it cannot be driven in jsdom — Radix's Select needs
// pointer-capture APIs it does not implement — so their failure messages have no
// coverage anywhere. A textarea has no such problem, so the refused-post message
// below is the first one on `/tickets/:id` a component test can actually read.

function succeeds() {
  vi.mocked(api.post).mockResolvedValue({
    data: { reply: {} },
  } as AxiosResponse);
}

function renderForm(ticketId = "7") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

  render(
    <QueryClientProvider client={queryClient}>
      <ReplyForm ticketId={ticketId} />
    </QueryClientProvider>,
  );

  return { invalidateQueries };
}

function box() {
  return screen.getByRole("textbox", { name: "Your reply" });
}

function type(value: string) {
  fireEvent.change(box(), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Post reply" }));
}

describe("ReplyForm", () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
  });

  // The label is the only thing every other test here locates the box by, so
  // asserting it is what stops the `htmlFor`/`id` pair being dropped silently —
  // `Field` carries neither, by shadcn's design.
  it("names the box with a real label", () => {
    renderForm();

    expect(box()).toBeInTheDocument();
  });

  // The shared `createReplySchema` through `zodResolver`. Nothing is sent, which
  // is the half that matters: a form that posted an empty body and let the
  // server refuse it would work and still be wrong.
  it("refuses an empty reply without calling the server", async () => {
    renderForm();

    submit();

    expect(
      await screen.findByText("Write something before posting."),
    ).toBeInTheDocument();
    expect(vi.mocked(api.post)).not.toHaveBeenCalled();
  });

  // `.trim()` runs before `.min(1)`, which is what makes this a refusal rather
  // than a stored blank.
  it("refuses a reply of only spaces", async () => {
    renderForm();

    type("   ");
    submit();

    expect(
      await screen.findByText("Write something before posting."),
    ).toBeInTheDocument();
    expect(vi.mocked(api.post)).not.toHaveBeenCalled();
  });

  it("posts the reply to the ticket in its props", async () => {
    succeeds();
    renderForm("42");

    type("on it");
    submit();

    await waitFor(() =>
      expect(vi.mocked(api.post)).toHaveBeenCalledWith(
        "/api/tickets/42/replies",
        { body: "on it" },
      ),
    );
  });

  // The one assertion proving the schema's transform reaches the request rather
  // than only the validation.
  it("trims the reply before posting it", async () => {
    succeeds();
    renderForm();

    type("  padded  ");
    submit();

    await waitFor(() =>
      expect(vi.mocked(api.post)).toHaveBeenCalledWith(
        "/api/tickets/7/replies",
        { body: "padded" },
      ),
    );
  });

  it("clears the box after a successful post", async () => {
    succeeds();
    renderForm();

    type("sent");
    submit();

    await waitFor(() => expect(box()).toHaveValue(""));
  });

  // **The thing a person actually cares about after a failure.** `reset()` lives
  // inside the `try` and after the `await`; move it out of either and this is
  // the test that goes red rather than one about the message.
  it("keeps the text in the box when the post fails", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("network down"));
    renderForm();

    type("worth keeping");
    submit();

    expect(
      await screen.findByText("Could not save your reply. Please try again."),
    ).toBeInTheDocument();
    expect(box()).toHaveValue("worth keeping");
  });

  // Keeps its place with `disabled` and a present-tense label, never swapped
  // for a skeleton. Held unanswered by hand, because a real server answers
  // before an assertion can land on the pending state.
  it("disables the button while the post is in flight, keeping its place", async () => {
    let answer = () => {};
    vi.mocked(api.post).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ data: { reply: {} } } as AxiosResponse);
      }),
    );
    renderForm();

    type("in flight");
    submit();

    const posting = await screen.findByRole("button", { name: "Posting…" });
    expect(posting).toBeDisabled();

    answer();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Post reply" })).toBeEnabled(),
    );
  });

  // **The guard on the `return` in `useCreateReply`'s `onSuccess`.** Returning
  // the invalidation is what makes `mutateAsync` settle only once the thread has
  // refetched, so the box clears onto a thread that already holds the new reply
  // instead of racing it. Drop that `return` and this is the line that shows it:
  // every other test here sees both calls happen whichever order they run in.
  it("waits for the thread to refetch before clearing the box", async () => {
    succeeds();
    const { invalidateQueries } = renderForm();

    let releaseRefetch = () => {};
    invalidateQueries.mockReturnValue(
      new Promise<void>((resolve) => {
        releaseRefetch = resolve;
      }),
    );

    type("not yet");
    submit();

    await waitFor(() => expect(invalidateQueries).toHaveBeenCalled());
    expect(box()).toHaveValue("not yet");

    releaseRefetch();

    await waitFor(() => expect(box()).toHaveValue(""));
  });
});
