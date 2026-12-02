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
import { usePolishReply } from "../api/polish-reply";

/**
 * The box an agent answers a ticket in.
 */
export default function ReplyForm({ ticketId }: { ticketId: string }) {
  const { mutateAsync } = useCreateReply(ticketId);
  const { mutateAsync: polish, isPending: isPolishing } =
    usePolishReply(ticketId);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    setValue,
    trigger,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<CreateReplyInput>({
    // Mandatory per `client/CLAUDE.md`, and here it does a second job:
    // `reset()` with no argument restores this object, which is what clears the
    // box after a successful post.
    defaultValues: { body: "" },
    resolver: zodResolver(createReplySchema),
  });

  // Subscribed rather than read on click, because both buttons' `disabled`
  // depends on it: `getValues` does not re-render, so they would stay dead
  // until something else redrew the form.
  const draft = watch("body");
  const hasDraft = draft.trim().length > 0;

  // Each request disables the other's button: polishing mid-post would write
  // over a box that is about to clear, and posting mid-polish would send the
  // words the rewrite is about to replace.
  const isBusy = isSubmitting || isPolishing;

  async function onSubmit(values: CreateReplyInput) {
    try {
      await mutateAsync(values);
      // After the await, so the box clears onto a thread that already holds the
      // new reply. Inside the `try`, so a refused post leaves the text where
      // the person can try again.
      reset();
    } catch {
      // `setError("root")`, never a second dialog: there is no field to blame,
      // and a modal over a box somebody has to retype hides the thing they came
      // to fix. "save", not "send" — nothing is sent until a provider is wired.
      setError("root", {
        message: "Could not save your reply. Please try again.",
      });
    }
  }

  async function onPolish() {
    // The schema runs before the request rather than after the refusal. Without
    // it a draft over the cap answers 400 and reports "try again", where the
    // sentence that says what to do already exists in `createReplySchema`.
    if (!(await trigger("body"))) return;

    // The previous failure goes before the new attempt. Leaving it on screen
    // under a button that is now working reads as the retry having failed too.
    clearErrors("root");

    try {
      const polished = await polish(draft);
      // `shouldDirty` because the text is no longer what the person typed, and
      // `shouldValidate` because the model is what wrote it — the one value in
      // this form that arrived unvalidated.
      setValue("body", polished, { shouldDirty: true, shouldValidate: true });
    } catch {
      // A separate sentence from the post's, because the two failures leave the
      // person in different places: a refused post still has their words, a
      // refused polish never had them.
      setError("root", {
        message: "Could not polish your reply. Please try again.",
      });
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.body}>
          {/* A visible label, not `sr-only`: there is room here, unlike the
              toolbar on /tickets. A hardcoded id rather than `useId`, matching
              `CreateUserForm` — there is one of these per page. */}
          <FieldLabel htmlFor="reply-body">Your reply</FieldLabel>
          <Textarea
            id="reply-body"
            rows={4}
            aria-invalid={!!errors.body}
            {...register("body")}
          />
          {/* No condition around it — `FieldError` renders nothing when handed
              nothing — and `errors={[…]}` rather than children. */}
          <FieldError errors={[errors.body]} />
        </Field>

        {/* Form-level, so it sits outside every `Field`. */}
        <FieldError errors={[errors.root]} />

        {/* No `DialogFooter`: this form is not in one. Each button keeps its
            place with `disabled` and a present-tense label, never swapped for a
            skeleton. */}
        <div className="flex justify-end gap-2">
          {/* `type="button"` is load-bearing: a button inside a form submits it
              by default, so without this, Polish would post the draft it was
              asked to rewrite. */}
          <Button
            type="button"
            variant="outline"
            onClick={onPolish}
            disabled={!hasDraft || isBusy}
          >
            {isPolishing ? "Polishing…" : "Polish"}
          </Button>
          <Button type="submit" disabled={!hasDraft || isBusy}>
            {isSubmitting ? "Posting…" : "Post reply"}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
