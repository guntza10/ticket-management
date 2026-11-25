import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { TicketDetail } from "../api/get-ticket";
import { CategorySelect, StatusSelect } from "./StatusAndCategorySelects";

// Faked whole, like `AssigneeSelect.test.tsx`: nothing here branches on a
// status code, so there is no logic in that module this file needs. `patch` is
// the only member either control touches — neither reads anything from the
// server, which is the difference from the assignee dropdown beside them.
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), patch: vi.fn() },
}));

/**
 * What the two controls read between them, which is all their prop types ask
 * for.
 */
type EditableTicket = Pick<TicketDetail, "id" | "status" | "category">;

const TICKET: EditableTicket = {
  id: 7,
  status: "open",
  category: "refund_request",
};

function renderControls(ticket: EditableTicket = TICKET) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      {/* Both at once, in a real `<dl>`, because each renders its own
          `<dt>`/`<dd>` pair and the thing worth proving is that the two are
          told apart by name. Rendered separately they would each be "the"
          combobox and a label mixed up between them would pass. */}
      <dl>
        <StatusSelect ticket={ticket} />
        <CategorySelect ticket={ticket} />
      </dl>
    </QueryClientProvider>,
  );
}

/**
 * What one dropdown is showing, read from its trigger.
 *
 * **Every assertion here goes through the trigger, and that is a property of
 * Radix rather than a preference** — the same one `AssigneeSelect.test.tsx`
 * records. While a Select is closed its items live in a detached node, so
 * `screen.getByText("Open")` finds nothing; only the item whose `value` matches
 * portals its text into the trigger. So reading the trigger is both the only
 * way to see the current value *and* a real assertion that the value is
 * selected rather than merely offered.
 */
function trigger(name: "Status" | "Category") {
  return screen.getByRole("combobox", { name });
}

// **Opening a dropdown and clicking an option is deliberately not here**, the
// rule the root CLAUDE.md states for `TicketsFilters` and `AssigneeSelect`:
// Radix's Select needs pointer-capture APIs jsdom does not implement, so such a
// test spends most of its lines proving its own polyfills work.
// `e2e/ticket-status-category.spec.ts` is where a real click lives.
//
// **So three things have no coverage at this layer, and the honest place to say
// so is here:** which body a chosen option sends (the browser spec and
// `tickets-api-status-category.spec.ts` own that between them), the two
// "Could not change the …" messages, and the controls being disabled while a
// write is in flight — all three need a click, and asking for a refused `PATCH`
// needs one twice over. The same gap `AssigneeSelect` records for its own
// failure message, now three times rather than once.
describe("StatusSelect and CategorySelect", () => {
  beforeEach(() => {
    vi.mocked(api.patch).mockReset();
  });

  it("shows the ticket's status as a word, not as its enum spelling", () => {
    renderControls();

    // `statusLabel`, not `ticket.status` — a trigger reading `open` would mean
    // the label map had been skipped, which is exactly what building the
    // options with `.map()` off the array instead of keying a record would do.
    expect(trigger("Status")).toHaveTextContent("Open");
  });

  it("shows the ticket's category as a word", () => {
    renderControls();

    expect(trigger("Category")).toHaveTextContent("Refund Request");
  });

  it("names a ticket nobody has classified, rather than sitting blank", () => {
    // The state **every** ticket is in today: the webhook writes no category
    // and the classifier is Phase 5. `null` has to select the sentinel item, or
    // Radix draws an empty trigger — which reads as "still loading" beside two
    // controls that are not.
    renderControls({ ...TICKET, category: null });

    expect(trigger("Category")).toHaveTextContent("Unclassified");
  });

  it("writes nothing just by being rendered", () => {
    renderControls();

    // Both controls are shown the ticket's current value, so a write here
    // would be the page telling the server what it had just been told. It is
    // what an implementation built on an effect would do, and the only reason
    // nothing does is that the write lives in `onValueChange`.
    expect(vi.mocked(api.patch)).not.toHaveBeenCalled();
  });
});
