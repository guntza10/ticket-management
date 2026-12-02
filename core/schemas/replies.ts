import { z } from "zod";
import { hasNulByte } from "./no-nul-byte.ts";

// The longest reply this app will store.
//
// **The number is borrowed from `BODY_HTML_MAX_LENGTH` and the reason is not
// the same one.** That cap (64 KiB, `server/src/tickets/inbound-email.routes.ts`)
// exists for CPU: `sanitizeBodyHtml` parses and re-serialises on the request
// thread. Nothing parses a reply, so there is no cost to bound — this cap
// exists only to refuse a body nobody typed, and 64 KiB is what
// `express.json()`'s 100 KiB limit already allows for one text field with room
// for the envelope.
//
// **`Ticket.body` is uncapped and this is not, which is the asymmetry worth
// reading.** Capping the webhook's body would 400 a real customer email, and a
// mail provider retries a permanent 400 and then drops the mail — the reference
// project's 1000-character cap is named in that file as the mistake. Here the
// caller is a person at a form in our own app: the shared schema refuses the
// text before it leaves the browser, with a sentence under the box.
//
// **It is not the column's bound, and that direction is the safe one.** `text`
// has no length limit, so a value this refuses would have stored fine — a 400,
// never a 500. The rule "a schema bound that is not the column's bound is a 500
// waiting in the gap between them" is about the other direction, and
// `hasNulByte` below is this schema's half of it.
//
// **Exported since a draft on its way to a model is bounded by it too.** That
// reader is not storing anything, so it does not need this cap for the reason
// above — it needs it because polishing text longer than a reply may be is work
// whose result nobody could post. Same number, second reason, which is why this
// is one const and not two.
export const REPLY_BODY_MAX_LENGTH = 64 * 1024;

/**
 * One reply an agent is posting.
 *
 * Readers: `server/src/tickets/tickets.routes.ts` (the POST `safeParse`s
 * `req.body` with it) and
 * `client/src/features/tickets/components/ReplyForm.tsx` (hands it to
 * `zodResolver`). **Two real readers, one per side, which is this folder's own
 * test for belonging in it** — unlike `updateTicketSchema` and
 * `ticketIdParamSchema`, which stay beside their route because the client
 * validates nothing of its own there.
 *
 * **`senderType` and `authorId` are absent on purpose, and zod strips rather
 * than refuses them.** A body asking for `senderType: "customer"` or
 * `authorId: "<somebody else>"` gets a reply attributed to the caller — the
 * same decision `POST /api/users` makes about `role`. The handler hardcodes the
 * first and reads the second off `res.locals.session`, which
 * `server/CLAUDE.md`'s Authorization section requires.
 *
 * The messages are written for the person filling in the box, because
 * `ReplyForm` renders them. The server never shows them: a failed `safeParse`
 * there answers `{ error: "invalid_body" }`.
 */
export const createReplySchema = z.object({
  body: z
    .string()
    // `.trim()` first, so a box holding only spaces is empty rather than a
    // stored blank — and so trailing whitespace cannot push a legal reply over
    // the cap. The opposite of the webhook's `body`, which is deliberately
    // untrimmed because trimming would edit the customer's message; an agent's
    // own draft has no such claim on its whitespace.
    .trim()
    .min(1, "Write something before posting.")
    .max(REPLY_BODY_MAX_LENGTH, "That reply is too long.")
    // The one character Postgres `text` cannot store. See
    // `./no-nul-byte.ts` — a reply body is the third reader, and being the
    // third is what moved the check there.
    .refine((body) => !hasNulByte(body), {
      message: "That reply contains a character we cannot store.",
    }),
});

export type CreateReplyInput = z.infer<typeof createReplySchema>;
