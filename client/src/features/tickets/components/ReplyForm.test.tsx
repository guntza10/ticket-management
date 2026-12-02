import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { REPLY_BODY_MAX_LENGTH } from "../../../../../core/schemas/replies.ts";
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

// Both buttons go through `api.post`, so a polish test has to answer per URL
// rather than per call order — the form decides which request to send and a
// test that assumed the order would pass while the wrong one was in flight.
function isPolishCall(url: string) {
  return url.endsWith("/polish-reply");
}

function polishAnswers(polished: string) {
  vi.mocked(api.post).mockImplementation(async (url: string) =>
    isPolishCall(url)
      ? ({ data: { polished } } as AxiosResponse)
      : ({ data: { reply: {} } } as AxiosResponse),
  );
}

function polish() {
  fireEvent.click(screen.getByRole("button", { name: "Polish" }));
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

  // **`toBeDisabled` is the whole claim.** Measured: remove `!hasDraft` from
  // the button and this goes red on that line, never on the call count —
  // `zodResolver` refuses an empty body anyway, so the click could not reach
  // the server either way. The click stays only to say the form is not
  // submitting behind the greyed button.
  it("refuses an empty reply without calling the server", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "Post reply" })).toBeDisabled();

    submit();

    expect(vi.mocked(api.post)).not.toHaveBeenCalled();
  });

  // The gate trims, which keeps it in step with the schema's own `.trim()`
  // before `.min(1)`. Measured: drop the `.trim()` from `hasDraft` and this is
  // the one test of the eighteen that goes red.
  it("refuses a reply of only spaces", () => {
    renderForm();

    type("   ");

    expect(screen.getByRole("button", { name: "Post reply" })).toBeDisabled();

    submit();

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

    // Back to its own label rather than to being enabled: a successful post
    // clears the box, and an empty box is what disables this button now. The
    // claim is that the button keeps its place through the whole round trip —
    // it is never swapped for a skeleton and never disappears.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Post reply" }),
      ).toBeInTheDocument(),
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

describe("ReplyForm — polishing a draft", () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
  });

  // The same gate Post has, and `toBeDisabled` is again the whole claim.
  // Measured: drop `!hasDraft` from this button and this is the one test that
  // goes red, on that line — `trigger("body")` in `onPolish` refuses an empty
  // box before any request, so the call count cannot catch it.
  it("refuses to polish an empty box without calling the server", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "Polish" })).toBeDisabled();

    polish();

    expect(vi.mocked(api.post)).not.toHaveBeenCalled();
  });

  // The draft is the whole request: the greeting's name and the signature's
  // name are read from a row and a session server-side, so a body carrying
  // either would be the client choosing who a reply claims to be from.
  it("sends only the draft, to the polish endpoint of the ticket in its props", async () => {
    polishAnswers("Hello Alice, we will send a tech tomorrow. Bob");
    renderForm("42");

    type("tech tmrw");
    polish();

    await waitFor(() =>
      expect(vi.mocked(api.post)).toHaveBeenCalledWith(
        "/api/tickets/42/polish-reply",
        { draft: "tech tmrw" },
      ),
    );
  });

  it("puts the rewritten reply in the box", async () => {
    polishAnswers("Hello Alice, a technician will visit tomorrow. Bob");
    renderForm();

    type("tech tmrw");
    polish();

    await waitFor(() =>
      expect(box()).toHaveValue(
        "Hello Alice, a technician will visit tomorrow. Bob",
      ),
    );
  });

  // **The thing a person cares about after a failed polish.** The draft was
  // never sent anywhere, so losing it would cost them the only copy — which is
  // why the failure path writes nothing into the box rather than writing "".
  it("keeps the draft when the polish fails", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("gateway"));
    renderForm();

    type("worth keeping");
    polish();

    expect(
      await screen.findByText("Could not polish your reply. Please try again."),
    ).toBeInTheDocument();
    expect(box()).toHaveValue("worth keeping");
  });

  // A separate sentence from the post's, because the two failures leave the
  // person in different places. **Measured in both directions, because the
  // first version of this comment claimed more than it holds:** give polish the
  // post's wording and this goes red; give *post* the polish wording and this
  // stays green while "keeps the text in the box when the post fails" goes red
  // instead. One of the two is always caught; this test owns one direction.
  it("does not report a failed polish as a failed post", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("gateway"));
    renderForm();

    type("anything");
    polish();

    await screen.findByText("Could not polish your reply. Please try again.");
    expect(
      screen.queryByText("Could not save your reply. Please try again."),
    ).not.toBeInTheDocument();
  });

  // Held unanswered by hand: a real server answers before an assertion can
  // land on the pending state, and this is the state that says a paid request
  // is already on its way.
  it("keeps Polish in place while it is working, and disables Post with it", async () => {
    let answer = () => {};
    vi.mocked(api.post).mockImplementation(
      (url: string) =>
        new Promise((resolve) => {
          if (!isPolishCall(url)) return;
          answer = () =>
            resolve({ data: { polished: "done" } } as AxiosResponse);
        }),
    );
    renderForm();

    type("tech tmrw");
    polish();

    const polishing = await screen.findByRole("button", {
      name: "Polishing…",
    });

    expect(polishing).toBeDisabled();
    // Posting mid-polish would send the words the rewrite is about to replace.
    expect(screen.getByRole("button", { name: "Post reply" })).toBeDisabled();

    answer();

    await waitFor(() => expect(box()).toHaveValue("done"));
  });

  // The other direction, and it is a different line of code: polishing
  // mid-post would write over a box that is about to clear.
  it("refuses to polish while a post is in flight", async () => {
    let answer = () => {};
    vi.mocked(api.post).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ data: { reply: {} } } as AxiosResponse);
      }),
    );
    renderForm();

    type("in flight");
    submit();

    await screen.findByRole("button", { name: "Posting…" });
    expect(screen.getByRole("button", { name: "Polish" })).toBeDisabled();

    answer();

    await waitFor(() => expect(box()).toHaveValue(""));
  });

  // **The schema runs before the request, not after the refusal.** Without the
  // `trigger` the server answers 400 and the person reads "try again", which
  // is advice that cannot work — the sentence that says what to do is in
  // `createReplySchema` and is what shows here instead.
  it("shows the schema's own sentence for an over-long draft, and sends nothing", async () => {
    polishAnswers("never asked for");
    renderForm();

    type("a".repeat(REPLY_BODY_MAX_LENGTH + 1));
    polish();

    expect(
      await screen.findByText("That reply is too long."),
    ).toBeInTheDocument();
    expect(vi.mocked(api.post)).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Could not polish your reply. Please try again."),
    ).not.toBeInTheDocument();
  });

  // **`shouldValidate` on the value the model wrote, which nothing else could
  // reach.** The rewrite is the one value in this form that arrives without
  // passing the schema, and the API and browser layers cannot see this at all
  // because neither can reach a model. Measured: without `shouldValidate`
  // every other test here stays green.
  it("validates the rewrite the model sent back", async () => {
    polishAnswers("a".repeat(REPLY_BODY_MAX_LENGTH + 1));
    renderForm();

    type("short draft");
    polish();

    expect(
      await screen.findByText("That reply is too long."),
    ).toBeInTheDocument();
  });

  // `clearErrors` sits *before* the request rather than after it resolves, so
  // the old failure is gone while the retry is still in flight. Move it below
  // the `await` and this is the test that goes red: a stale failure would sit
  // under a button that is visibly working.
  it("drops a previous failure before the retry answers", async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new Error("gateway"));
    renderForm();

    type("try me");
    polish();

    await screen.findByText("Could not polish your reply. Please try again.");

    let answer = () => {};
    vi.mocked(api.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () =>
            resolve({ data: { polished: "polished" } } as AxiosResponse);
        }),
    );

    polish();

    await waitFor(() =>
      expect(
        screen.queryByText("Could not polish your reply. Please try again."),
      ).not.toBeInTheDocument(),
    );

    answer();

    // The retry really succeeded, rather than the message having gone for some
    // other reason.
    await waitFor(() => expect(box()).toHaveValue("polished"));
  });
});
