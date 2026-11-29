import { useId } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUpdateTicket } from "../api/update-ticket";
import { useAgents } from "../api/get-agents";
import type { TicketDetail } from "../api/get-ticket";

/**
 * The value of the "nobody" option.
 *
 * Radix refuses `value=""` on a `SelectItem` — the empty string is reserved for
 * clearing the whole select — so unassigning needs a word of its own. It never
 * reaches the server: `handleChange` below turns anything that is not a real
 * user id into `null`, which is what the column holds for a ticket in the
 * shared pool.
 *
 * Spelled so it cannot collide with a `User.id`, which is a `crypto.randomUUID`
 * and therefore has no underscores at all. Same reasoning as `ANY` in
 * `TicketsFilters.tsx`: "not a member of the set" is the whole mechanism, so the
 * sentinel has to be something the set cannot contain.
 */
const UNASSIGNED = "__unassigned__";

/**
 * Who is working this ticket, as a dropdown that writes.
 *
 * It renders its own `<dt>`/`<dd>` pair rather than taking a slot in the page's
 * `<dl>`, so that **the visible words are a real `<label htmlFor>`** pointing at
 * the trigger. Radix's own Select docs give exactly that shape
 * (`<Label htmlFor="country">` beside `<Select.Trigger id="country">`), and its
 * Label docs say the native element applies the correct labelling to a custom
 * control built on a `button` — which the trigger is. The alternative, an
 * `sr-only` label beside a visible `<dt>` saying the same thing, is what
 * `TicketsFilters` has to do because its toolbar has no room for visible
 * labels; here there is room, and one copy of the words beats two.
 *
 * **`aria-label` would be wrong, not merely redundant.** It outranks the
 * trigger's content in the accessible-name computation, and that content is
 * `SelectValue` — the name of the person currently holding the ticket.
 *
 * It owns the agent list, the write and the failure message. The page passes
 * only the ticket, which keeps `TicketDetailPage` a page: it reads one query and
 * arranges what came back.
 */
export default function AssigneeSelect({
  ticket,
}: {
  ticket: Pick<TicketDetail, "id" | "assignedTo">;
}) {
  const triggerId = useId();
  // **Every flag is renamed for its subject, not its kind** (2026-11-24, raised
  // by `clean-code-reviewer`). This is the first component in the app holding
  // *two* hooks, and the library's own names stop being readable the moment
  // there are two of them: a bare `error` and a bare `isError` five lines
  // apart would mean two different requests — one reading the list of people,
  // one writing a choice. They are also the only thing keeping the two
  // messages below wired to the right failure, and the assign message is
  // covered by no test at any layer, so the name is the whole guard.
  const {
    data: agents,
    isPending: isLoadingAgents,
    error: agentsError,
  } = useAgents();
  const {
    mutate,
    isPending: isAssigning,
    isError: hasAssignFailed,
  } = useUpdateTicket(ticket.id);

  // The endpoint's list is the whole list. It hides soft-deleted accounts, and
  // nothing can leave a ticket pointing at one: the write refuses a deleted
  // assignee, and deleting a user hands their tickets back to the pool. So a
  // `value` with no matching item — which Radix draws as an empty trigger — is
  // unreachable, and this used to add the missing person back to prevent it.
  const options = agents ?? [];

  function handleChange(next: string) {
    // Looked up in the real list rather than cast, the way `FilterSelect` does
    // it: Radix types the callback as `string`, and anything that is not a
    // member — the sentinel above included — becomes "nobody" instead of
    // travelling to the server as an id it would refuse.
    const chosen = options.find((agent) => agent.id === next);
    // One named field rather than the bare id this used to send:
    // `useUpdateTicket` writes whichever of three columns it is given, so the
    // body has to say which one this is.
    mutate({ assignedToId: chosen?.id ?? null });
  }

  return (
    <div>
      <dt className="text-muted-foreground">
        <label htmlFor={triggerId}>Assigned to</label>
      </dt>
      <dd>
        <Select
          // Controlled by the server's answer, never by local state. There is
          // no optimistic update: the trigger goes on showing the old name
          // until the refetch lands, which is a moment of staleness rather than
          // a moment of fiction — and `disabled` below is what says work is
          // happening.
          value={ticket.assignedTo?.id ?? UNASSIGNED}
          onValueChange={handleChange}
          // Three reasons to refuse a click, and they are three different
          // states: the list has not arrived, the list never will, and a write
          // is in flight. Allowing one during a write would queue a second
          // PATCH against a value the first has not finished changing.
          disabled={isLoadingAgents || isAssigning || agentsError !== null}
        >
          {/* `w-full` since 2026-11-26, matching the two controls above it:
              the page now gives all three a column of their own, and a
              fixed `w-56` left this one short of the other two. */}
          <SelectTrigger id={triggerId} className="w-full">
            {/* No `placeholder`: `value` is never empty — an unassigned ticket
                selects the sentinel, whose item reads "Unassigned". */}
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
            {options.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Inline rather than `ErrorDialog`, which is for failures with no
            control to sit under — a rejected sign-in, a refused sign-out. This
            one has the dropdown right there, and a modal over it would hide the
            thing the person would try again. */}
        {agentsError && (
          <p className="text-destructive mt-1 text-xs">
            Could not load the list of agents.
          </p>
        )}
        {hasAssignFailed && (
          <p className="text-destructive mt-1 text-xs">
            Could not change who this ticket is assigned to.
          </p>
        )}
      </dd>
    </div>
  );
}
