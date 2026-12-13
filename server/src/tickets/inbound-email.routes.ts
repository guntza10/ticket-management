import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import type { StorageEngine } from "multer";
import { z } from "zod";
import prisma from "../db.ts";
import { enqueueAutoResolveTicket } from "./auto-resolve-queue.ts";
import { enqueueClassifyTicket } from "./classify-queue.ts";
import { sanitizeBodyHtml } from "./sanitize-body-html.ts";
import { toInboundEmail } from "./sendgrid-inbound.ts";
import { requireWebhookSecret } from "../require-webhook-secret.ts";
import { hasNulByte } from "../../../core/schemas/no-nul-byte.ts";
import { WEBHOOK_ANSWER_FIELDS } from "./ticket-fields.ts";

// Mounted at /api/webhooks/inbound-email by index.ts, so the one path below is
// relative to that. Why a webhook's route lives in src/tickets/, and why the
// guard is on the router rather than the route: server/CLAUDE.md, Module layout.
const router = Router();

router.use(requireWebhookSecret);

// Not in core/. core/ holds what both workspaces must agree on, and the client
// never validates an inbound email — it does not send one. Only this route
// enforces this shape, so by that folder's own rule it does not belong there.
//
// `status`, `category` and `assignedToId` are absent on purpose, and the
// absence is what makes a body asking for them *stripped* rather than refused.
// `body` is deliberately not trimmed: that would edit the customer's message.
// `from` is lowercased because the duplicate guard compares senderEmail as
// bytes, so one person writing from two capitalisations would be two senders.
// RFC 5322 limits a header line to 998 characters, which is the one
// non-arbitrary ceiling available for the two fields that come off header
// lines. `body` is deliberately uncapped — see above — and that reasoning does
// not reach `subject`, which a ticket table will render.
const EMAIL_HEADER_MAX_LENGTH = 998;

/**
 * The longest HTML part this route will accept, and **it exists for CPU rather
 * than for storage.**
 *
 * `sanitizeBodyHtml` parses and re-serialises this string synchronously, on the
 * one thread the whole server shares, inside the request path — so the time it
 * takes is time every other caller waits. `body` next door is uncapped on
 * purpose (capping it would 400 a real support email) and that reasoning does
 * **not** carry here, because nothing parses `body`.
 *
 * **Measured 2026-11-21, and the shape of the cost is the point: it tracks
 * nesting depth, not length.**
 *
 *   | input                        | size      | sanitize() |
 *   | nested <div> x2000           |  9.8 KiB  |     96 ms  |
 *   | nested <div> x4000           | 19.5 KiB  | RangeError at 463 ms |
 *   | nested <div> x8000           | 39.1 KiB  | RangeError at 1841 ms |
 *   | 6000 flat <p> paragraphs     |  375 KiB  |     66 ms  |
 *
 * So this number is a **ceiling on the worst case, not a fix for it**: 64 KiB
 * of ordinary mail sanitises in a few milliseconds, while 64 KiB of pathology
 * costs a second or two and then throws `RangeError` out of parse5, which
 * Express answers as 500. A cap low enough to make the pathological case fast
 * (~8 KiB) would refuse ordinary HTML mail, and a cap generous enough for
 * ordinary mail cannot make it fast. Found by `security-reviewer`, which
 * measured the same shape through the route and recommended a length cap; the
 * measurement above is why the cap alone is not called a fix.
 *
 * **What would actually bound it**, in the order they are worth doing: the rate
 * limit the root CLAUDE.md's Known gaps already owes this route (it bounds
 * repetition, which is what turns one slow request into an outage), and moving
 * the sanitiser off the request path. A depth check before sanitising was
 * considered and refused — it means hand-writing a parser's worth of
 * `<`-counting over hostile input, which is new security-relevant code to get
 * wrong for a threat model that has no deployment in it.
 *
 * 64 KiB is far above any support email a person writes by hand. multer's
 * `fieldSize` below lets a field sixteen times this long through, so for HTML
 * this is the bound that bites.
 */
const BODY_HTML_MAX_LENGTH = 64 * 1024;

// The one character Postgres `text` cannot store, refused on every field here
// that reaches a column. Without it the value travels to the insert and the
// driver throws a `DriverAdapterError` — not a `PrismaClientKnownRequestError`,
// so nothing in this file catches it and the route answers 500 where it
// promises 400. `.trim()` does not remove it: U+0000 is not JS whitespace.
const NO_NUL_BYTE = { message: "Must not contain a NUL byte" } as const;

const inboundEmailSchema = z.object({
  from: z.email("Invalid email address").toLowerCase(),
  fromName: z
    .string()
    .trim()
    .min(1, "Sender name is required")
    .max(EMAIL_HEADER_MAX_LENGTH, "Sender name is too long")
    .refine((value) => !hasNulByte(value), NO_NUL_BYTE),
  subject: z
    .string()
    .trim()
    .min(1, "Subject is required")
    .max(EMAIL_HEADER_MAX_LENGTH, "Subject is too long")
    .refine((value) => !hasNulByte(value), NO_NUL_BYTE),
  body: z
    .string()
    .min(1, "Body is required")
    .refine((value) => !hasNulByte(value), NO_NUL_BYTE),
  bodyHtml: z
    .string()
    .max(BODY_HTML_MAX_LENGTH, "HTML body is too long")
    .optional(),
});

// The statuses a follow-up may be appended to: every one that is not an ending.
// `resolved` and `closed` are deliberately out — see the duplicate guard below.
const THREADABLE_STATUSES = ["new", "processing", "open"] as const;

// What a mail client puts in front of a subject when a person replies or
// forwards. No /g flag, so .test() carries no lastIndex between calls.
const REPLY_PREFIX = /^(Re:\s*|Fwd:\s*)+/i;

function stripSubjectPrefixes(subject: string) {
  return subject.replace(REPLY_PREFIX, "").trim();
}

// The same pattern asks two different questions, and only this one is a rule:
// whether to look for a ticket to join at all. Widening REPLY_PREFIX to cover
// AW: / Antwort: / 回复: — a cosmetic change to the stripper — widens the
// duplicate guard with it, which is the one thing "the same subject twice
// without a reply prefix is two tickets" exists to stop.
function looksLikeReply(subject: string) {
  return REPLY_PREFIX.test(subject);
}

/**
 * Attachments are read to the end and dropped. No column, no disk and no bucket
 * holds one, so the only thing keeping the bytes could do is exhaust memory on
 * a delivery a sender chose the size of.
 */
const discardAttachments: StorageEngine = {
  _handleFile(_req, file, cb) {
    file.stream.on("end", () => cb(null, {}));
    file.stream.on("error", cb);
    file.stream.resume();
  },
  _removeFile(_req, _file, cb) {
    cb(null);
  },
};

/**
 * Multipart is the encoding a mail provider posts, and `express.json()`'s 100
 * KiB ceiling does not reach it — a different content type takes a different
 * parser, so every bound this request has is the one written here.
 *
 * `fieldSize` is multer's own default, spelled out so the number a long
 * plain-text mail is measured against is visible beside the others.
 */
const upload = multer({
  storage: discardAttachments,
  limits: {
    fields: 32,
    fieldSize: 1024 * 1024,
    files: 16,
    fileSize: 30 * 1024 * 1024,
    parts: 64,
  },
});

// Every error is the delivery's, so none goes on to the error handler's 500. A
// broken limit arrives as a `MulterError`, but a body cut short or sent without
// a boundary is a plain `Error`, so testing the class would let those through.
function parseMultipart(req: Request, res: Response, next: NextFunction) {
  upload.any()(req, res, (err: unknown) => {
    if (err) {
      res.status(400).json({ error: "invalid_body" });
      return;
    }

    next();
  });
}

router.post("/", parseMultipart, async (req, res) => {
  const parsed = inboundEmailSchema.safeParse(
    toInboundEmail(req.body, BODY_HTML_MAX_LENGTH),
  );
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const email = parsed.data;
  const strippedSubject = stripSubjectPrefixes(email.subject);
  // Lower-cased once, stored, and matched on. See schema.prisma for why the
  // comparison may not go through `mode: "insensitive"`.
  const subjectNormalized = strippedSubject.toLowerCase();

  // Threading, since 2026-11-27. A match appends the follow-up to the ticket it
  // answers as a `customer` reply and answers 200 with that ticket.
  //
  // **This was a guard rather than threading until then**, and the difference is
  // the whole of a recorded gap: a match answered 200 and wrote nothing at all,
  // because there was no `Reply` model, so the customer's second message was
  // stored nowhere.
  //
  // It still only runs when the subject *claims* to be a reply.
  // The course matches any subject, so two unrelated emails a customer happens
  // to title "Help" collapse into one ticket and the second one's body is
  // written nowhere. Creating one ticket too many is a mistake somebody can
  // see and fix; swallowing a customer's message is not.
  //
  if (looksLikeReply(email.subject)) {
    const existingTicket = await prisma.ticket.findFirst({
      where: {
        senderEmail: email.from,
        // Only a ticket nobody has finished with is joined. A reply to one
        // already resolved or closed starts a new ticket instead of reopening
        // it, because reopening is a product decision nobody has made yet — it
        // is deferred in _resources/project/requirements.md.
        //
        // **Not just `open`**: a follow-up landing in the seconds the
        // auto-resolve worker takes would otherwise be a *second ticket* about
        // the same conversation, which is the thing `subjectNormalized` exists
        // to prevent, arriving through a race rather than through a subject.
        // The wrinkle that buys is in **Tickets (inbound email)**.
        status: { in: [...THREADABLE_STATUSES] },
        // Plain equality against the normalised column. Never `subject` with
        // `mode: "insensitive"` — that compiles to ILIKE and hands the caller a
        // wildcard. See schema.prisma.
        subjectNormalized,
      },
      select: WEBHOOK_ANSWER_FIELDS,
    });

    if (existingTicket) {
      // **Only the plain-text part, and `email.bodyHtml` is dropped here.**
      // `Reply` carries no HTML columns — the reasoning is on the model — so a
      // follow-up loses its formatting, which is a Known-gaps row. Storing the
      // raw part in a column nothing may render would be worse than dropping
      // it: schema.prisma says the raw column may be read nowhere, and an
      // unread raw column is how that rule gets forgotten.
      //
      // `senderType: "customer"` and no author: a customer never signs in, so
      // there is no `user` row to point at. That field is what tells a reader
      // the null author is the shape rather than a missing join.
      //
      // **`ticketId` as a scalar rather than `connect`**, unlike the agent-side
      // POST in tickets.routes.ts: the ticket was read a line ago, there is no
      // rule to put in a WHERE, and `connect` would introduce a `P2025` this
      // handler has no try/catch for — which the file's own "no try/catch"
      // note depends on staying true. The remaining race, the ticket being
      // deleted between the read and the write, ends as `P2003` → 500, and
      // nothing in the app deletes a ticket.
      //
      // **No `select` on the create**, which looks like it breaks the
      // allow-list rule and does not: that rule is about what leaves the
      // server, and nothing reads this row's result.
      await prisma.reply.create({
        data: {
          body: email.body,
          senderType: "customer",
          ticketId: existingTicket.id,
        },
      });

      // **The answer is unchanged — still 200 with WEBHOOK_ANSWER_FIELDS.** A
      // provider is told the delivery landed and which ticket it joined; the
      // reply's own id has no caller. Keeping the shape also means no fifth
      // answer shape, so the webhook's existing key-set spec still guards this
      // branch — and 200 rather than 201 because the *ticket* was not created.
      res.status(200).json({ ticket: existingTicket });
      return;
    }
  }

  // The subject is stored stripped, so a reply's "Re: " never becomes part of
  // the ticket's name.
  const bodyHtml = email.bodyHtml ?? null;
  const ticket = await prisma.ticket.create({
    data: {
      subject: strippedSubject,
      subjectNormalized,
      body: email.body,
      // Both columns, from one value rather than from `email.bodyHtml` twice:
      // the raw HTML as evidence and the sanitised copy as the only one
      // anything else may read. Written this way so **the derived column is
      // null exactly when the raw one is** — the first version tested
      // `email.bodyHtml ?? null` for one and truthiness for the other, which
      // disagreed on `""` (a legal input, since the field is only
      // `.optional()`) and stored `""` beside `null`. Any consumer's
      // `if (bodyHtmlSanitized === null)` branch assumes they agree.
      // See sanitize-body-html.ts for why this runs here rather than at render.
      bodyHtml,
      bodyHtmlSanitized: bodyHtml === null ? null : sanitizeBodyHtml(bodyHtml),
      senderName: email.fromName,
      senderEmail: email.from,
    },
    select: WEBHOOK_ANSWER_FIELDS,
  });

  // Both before the answer, because writing a job row costs a round trip
  // rather than the seconds a model takes. Logged rather than answered: the
  // ticket above is committed, and a 500 over a stored ticket is a delivery a
  // provider sends again.
  //
  // **Two queues and therefore two `try`s, not one.** They answer different
  // questions about the same ticket and neither needs the other's result, so a
  // queue write that fails must not take the other job with it — one `try`
  // around both `await`s would mean a failed classify enqueue leaves the ticket
  // with nothing to answer it either. Each log prefix matches its own worker's.
  //
  // **Only a newly created ticket gets either job**, which is why both calls
  // are down here rather than beside the threading branch above: that ticket
  // was classified and answered when it arrived, and a customer's "any update
  // on this?" is the worst text in the thread to judge a category by or to
  // answer from the knowledge base.
  try {
    await enqueueClassifyTicket(ticket.id);
  } catch (err) {
    console.error("[classify] enqueue", ticket.id, err);
  }

  try {
    await enqueueAutoResolveTicket(ticket.id);
  } catch (err) {
    console.error("[auto-resolve] enqueue", ticket.id, err);
  }

  res.status(201).json({ ticket });
});

export default router;
