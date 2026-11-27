import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  createReplySchema,
  type CreateReplyInput,
} from "../../../../../core/schemas/replies.ts";
import { useCreateReply } from "../api/create-reply";

/**
 * The box an agent answers a ticket in.
 *
 * **The tickets feature's first form, and the app's first form that is not in a
 * dialog.** A dialog is what the users feature needs because creating an account
 * is several fields and a cancel; a reply is one field with no cancel, and it
 * belongs on the page beside the thread it adds to, because what somebody is
 * writing is a response to what is above it.
 *
 * **It is also the app's first `Textarea`** — the same
 * `Field` / `FieldLabel` / control / `FieldError` shape every other field here
 * uses, with the `id`/`htmlFor` pair written by hand because `Field` carries no
 * `useId` and that absence is shadcn's design rather than a gap.
 *
 * **No `maxLength` on the control, which is the one place this diverges from the
 * search input in `TicketsFilters`.** That one has it because a URL is written
 * before anything validates it, so capping only on the server would let the
 * client write a URL its own parse then refuses. Here `createReplySchema`
 * refuses the text through `zodResolver` with a sentence under the box, while
 * `maxLength` would silently truncate a paste with nothing on screen saying
 * why.
 *
 * **No `!isDirty` gate on the button either**, unlike `EditUserForm`. That one
 * has it because saving an unchanged row is a pointless write; here an empty
 * submit has something to say to the person, and the validation message is
 * better feedback than a button that does nothing when pressed.
 *
 * `ticketId` is the string the page read out of `useParams`, and it must be the
 * same value `ReplyThread` is given — see the note there for what breaks if the
 * two are spelled differently.
 */
export default function ReplyForm({ ticketId }: { ticketId: string }) {
  const { mutateAsync } = useCreateReply(ticketId);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateReplyInput>({
    // Mandatory per `client/CLAUDE.md`, and here it does a second job:
    // `reset()` with no argument restores this object, which is what clears the
    // box after a successful post.
    defaultValues: { body: "" },
    resolver: zodResolver(createReplySchema),
  });

  async function onSubmit(values: CreateReplyInput) {
    try {
      await mutateAsync(values);
      // After the await, so the box clears onto a thread that already holds the
      // new reply: `useCreateReply` returns its invalidation, so `mutateAsync`
      // settles only once the refetch has landed. Inside the `try`, so a
      // refused post leaves the text where the person can try again — which is
      // the thing they care about after a failure.
      reset();
    } catch {
      // **`setError("root")`, never a second dialog.** There is no field to
      // blame — the text was valid or zod would have caught it — and a modal
      // over a box somebody has to retype hides the thing they came to fix.
      // `ErrorDialog` is for failures with no control to sit under.
      //
      // **"save", not "send".** Nothing is sent to anybody until Phase 6 wires
      // a mail provider, and a message claiming a send is the same mistake a
      // `sentAt` column would have been.
      setError("root", {
        message: "Could not save your reply. Please try again.",
      });
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.body}>
          {/* A visible label, not `sr-only`: there is room here, unlike the
              three dropdowns in the toolbar on /tickets. A hardcoded id rather
              than `useId`, matching `CreateUserForm` — there is exactly one of
              these per page. */}
          <FieldLabel htmlFor="reply-body">Your reply</FieldLabel>
          <Textarea
            id="reply-body"
            rows={4}
            aria-invalid={!!errors.body}
            {...register("body")}
          />
          {/* No condition around it — `FieldError` renders nothing when handed
              nothing — and `errors={[…]}` rather than children, the one
              spelling used everywhere. */}
          <FieldError errors={[errors.body]} />
        </Field>

        {/* Form-level, so it sits outside every `Field`. */}
        <FieldError errors={[errors.root]} />

        {/* No `DialogFooter`: this form is not in one. The button keeps its
            place with `disabled` and a present-tense label, never swapped for a
            skeleton. "Post", not "Send" — see the failure message above; it
            becomes "Send reply" the day Phase 6 wires the provider. */}
        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Posting…" : "Post reply"}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
