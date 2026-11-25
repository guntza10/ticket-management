import { useId } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
} from "../../../../../core/schemas/tickets.ts";
import type { TicketDetail } from "../api/get-ticket";
import { useUpdateTicket } from "../api/update-ticket";
import { categoryLabel, statusLabel } from "../labels";

/**
 * The value of the category dropdown's "nobody has classified this" option.
 *
 * Radix refuses `value=""` on a `SelectItem`, so the one state that is a real
 * value of the column — `null` — needs a word of its own in the markup. It
 * never reaches the server: `TicketFieldSelect` looks the chosen value up in
 * the member array and anything that is not a member becomes `null`.
 *
 * Spelled with underscores for the same reason `ANY` in `TicketsFilters.tsx`
 * and `UNASSIGNED` in `AssigneeSelect.tsx` are: "not a member of the enum" is
 * the whole mechanism, so the sentinel has to be something the enum cannot
 * contain. No `TicketCategory` is spelled this way and none could be — they are
 * Postgres enum members mirrored in `core/`.
 */
const UNCLASSIFIED = "__unclassified__";

/**
 * Where this ticket stands, as a dropdown that writes.
 *
 * **Any status may follow any other** — the server enforces no transition rule,
 * so a ticket closed by mistake can be reopened. Every member is offered
 * including the one already chosen, which Radix treats as a no-op rather than a
 * write: `useControllableState` fires `onChange` only when the next value
 * differs from the current one, and this Select is controlled.
 */
export function StatusSelect({
  ticket,
}: {
  ticket: Pick<TicketDetail, "id" | "status">;
}) {
  const { mutate, isPending, isError } = useUpdateTicket(ticket.id);

  return (
    <TicketFieldSelect
      label="Status"
      value={ticket.status}
      options={TICKET_STATUSES}
      labels={statusLabel}
      // No `none` prop, so every option this renders is a real member and the
      // callback is handed one — there is no unreachable branch to guard.
      onValueChange={(status) => mutate({ status })}
      disabled={isPending}
      errorMessage={isError ? "Could not change the status." : null}
    />
  );
}

/**
 * What kind of question this ticket is, as a dropdown that writes.
 *
 * **It offers "Unclassified", which the status dropdown has no equivalent of**,
 * because `category` is the nullable column: every ticket arrives as `null` —
 * the webhook writes no category and the classifier is Phase 5 — so that is the
 * state a mis-classification has to be able to go back to, not merely the
 * initial one.
 *
 * Note what the ticket *list*'s filter deliberately does not offer: an
 * `Unclassified` option, on the grounds that it would have been the only value
 * matching anything. This control is the other side of that — it is what will
 * make the filter's three real options match rows at all.
 */
export function CategorySelect({
  ticket,
}: {
  ticket: Pick<TicketDetail, "id" | "category">;
}) {
  const { mutate, isPending, isError } = useUpdateTicket(ticket.id);

  return (
    <TicketFieldSelect
      label="Category"
      value={ticket.category}
      options={TICKET_CATEGORIES}
      labels={categoryLabel}
      // The option and what choosing it writes, together in one prop. `null` is
      // a value here, not a missing field: it clears the column.
      none={{
        label: "Unclassified",
        onSelect: () => mutate({ category: null }),
      }}
      onValueChange={(category) => mutate({ category })}
      disabled={isPending}
      errorMessage={isError ? "Could not change the category." : null}
    />
  );
}

/**
 * One dropdown over one of the ticket's own enum columns, as a row of the
 * detail page's `<dl>`.
 *
 * **Local to this file on purpose, and the precedent is `FilterSelect` in
 * `TicketsFilters.tsx`** (2026-11-19). The two uses above are the same twenty
 * lines of markup and they genuinely must change together — a width, a way of
 * showing that a write is in flight, the wording of a failure — because they
 * sit one under the other in the same panel. That is the repo's own test for
 * when repetition is worth removing. Keeping it in this file rather than in
 * `TicketFieldSelect.tsx` is the cheap half: there is no second file to open,
 * and nothing outside these two can grow a dependency on an API that was
 * guessed for two callers. The day a third control wants it, it moves out with
 * three callers' worth of evidence about its shape.
 *
 * **`AssigneeSelect` is deliberately not one of those callers**, which is the
 * same refusal recorded there about sharing `FilterSelect`: it takes a list
 * from the server with a loading state and an error state of its own, against a
 * fixed array and a label record here. Two callers that disagree about where
 * the options come from is exactly the guessed API.
 *
 * It renders its own `<dt>`/`<dd>` pair, like `AssigneeSelect`, so the visible
 * word is a real `<label htmlFor>` pointing at the trigger rather than an
 * `aria-label` — which would outrank the trigger's content in the
 * accessible-name computation, and that content is `SelectValue`, the words
 * saying what is chosen right now.
 *
 * Generic over the member type so `onValueChange` hands back a real
 * `TicketStatus` or `TicketCategory` rather than a string each caller has to
 * cast.
 */
function TicketFieldSelect<T extends string>({
  label,
  value,
  options,
  labels,
  none,
  onValueChange,
  disabled,
  errorMessage,
}: {
  /** The visible label, which is also the dropdown's accessible name. */
  label: string;
  value: T | null;
  options: readonly T[];
  labels: Record<T, string>;
  /**
   * The extra option for a column that is nullable — what it is called, **and
   * what choosing it does**, in one prop.
   *
   * **The two travel together on purpose** (`clean-code-reviewer`, 2026-11-26).
   * This was a `noneLabel?: string` beside an `onValueChange` typed
   * `(value: T | null)`, two props that had to be passed as a pair with nothing
   * in the types saying so. The visible cost was an `if (value !== null)` guard
   * in `StatusSelect` for a branch it could not reach; the real cost was the
   * other direction — hand `noneLabel` to a control whose column is *not*
   * nullable and the option appears in the menu and **does nothing when
   * clicked**, swallowed by that guard, with no test anywhere able to go red
   * (jsdom cannot open a Radix Select, and the browser spec clicks only real
   * members). Now the option cannot exist without somebody writing what it
   * writes.
   *
   * Omitted, every option is a real member and `onValueChange` is handed one.
   */
  none?: { label: string; onSelect: () => void };
  onValueChange: (value: T) => void;
  disabled: boolean;
  /** The sentence to show under the dropdown, or `null` for nothing. Inline
   *  rather than `ErrorDialog`, which is for failures with no control to sit
   *  under: a modal over this one would hide the thing somebody would try
   *  again. */
  errorMessage: string | null;
}) {
  // One id per rendered dropdown, so two of these on a page can never point
  // their labels at the same control.
  const triggerId = useId();

  return (
    <div>
      <dt className="text-muted-foreground">
        <label htmlFor={triggerId}>{label}</label>
      </dt>
      <dd>
        <Select
          // Controlled by the server's answer, never by local state — the same
          // decision `AssigneeSelect` makes. There is no optimistic update: the
          // trigger goes on reading the old word until the refetch lands, which
          // is a moment of staleness rather than a moment of fiction, and
          // `disabled` is what says work is happening.
          value={value ?? UNCLASSIFIED}
          // Looked up in `options` rather than cast. Radix types its callback as
          // `string`, and `.find` answers either a real member or `undefined` —
          // so the sentinel, and anything else that is not a member, is handed
          // to `none` instead of travelling to the server as a value it would
          // refuse with `400 invalid_body`. With no `none` there is no such
          // option to click, so the `else` is unreachable by construction
          // rather than by a guard somebody has to remember.
          onValueChange={(next) => {
            const member = options.find((option) => option === next);
            if (member === undefined) none?.onSelect();
            else onValueChange(member);
          }}
          disabled={disabled}
        >
          {/* `w-full`, not a fixed width: the page gives the controls a column
              of their own and all three should reach its edge, so the three
              triggers line up whatever words are in them. */}
          <SelectTrigger id={triggerId} className="w-full">
            {/* No `placeholder`: `value` above is never empty — it falls back to
                the sentinel, whose item carries `none.label`. */}
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {none && (
              <SelectItem value={UNCLASSIFIED}>{none.label}</SelectItem>
            )}
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {labels[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errorMessage && (
          <p className="text-destructive mt-1 text-xs">{errorMessage}</p>
        )}
      </dd>
    </div>
  );
}
