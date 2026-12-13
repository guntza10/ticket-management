import prisma from "../db.ts";
import { WORKER_TICKET_STATUSES } from "../../../core/schemas/tickets.ts";
import { boss } from "../queue.ts";
import { enqueueReplyEmail } from "./reply-email-queue.ts";
import { autoResolveTicket } from "./auto-resolve-ticket.ts";

const QUEUE_NAME = "auto-resolve-ticket";

// Three attempts in all: pg-boss counts `retryLimit` as retries after the
// first, and `retryBackoff` with no `retryDelay` starts near a second and
// roughly doubles. `expireInSeconds` is three times the model call's own
// timeout, and it is the only thing that recovers a job whose worker was
// killed while holding it.
const QUEUE_OPTIONS = {
  retryLimit: 2,
  retryBackoff: true,
  expireInSeconds: 180,
} satisfies Parameters<typeof boss.createQueue>[1];

type AutoResolveJob = { ticketId: number };

/**
 * Records that a ticket is waiting on an answer. Writing the row is all it
 * does, so it costs a round trip rather than the seconds the model takes.
 */
export async function enqueueAutoResolveTicket(
  ticketId: number,
): Promise<void> {
  await boss.send(QUEUE_NAME, { ticketId } satisfies AutoResolveJob);
}

/**
 * Creates the queue and writes the options above onto it. Has to run before
 * anything sends a job, because `send` throws when the queue does not exist —
 * `work` does not need it, which is why this is not the worker's job.
 */
export async function createAutoResolveQueue(): Promise<void> {
  // createQueue inserts `ON CONFLICT DO NOTHING`, so updateQueue is what makes
  // this file the source of truth rather than whatever the first boot wrote.
  await boss.createQueue(QUEUE_NAME, QUEUE_OPTIONS);
  await boss.updateQueue(QUEUE_NAME, QUEUE_OPTIONS);
}

/**
 * Answers one ticket from the knowledge base, or hands it to a person.
 *
 * Four statements in order: read the row, claim it, pay for the call, write the
 * outcome.
 */
async function runAutoResolveJob(ticketId: number): Promise<void> {
  // The job carries an id and not the message, so every attempt reads the row
  // as it stands rather than a snapshot taken before a retry.
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { subject: true, body: true, senderName: true },
  });

  if (!ticket) {
    return;
  }

  // **The claim is the guard, and its count is why.** The `WHERE` refuses a
  // ticket somebody has already answered, and reading the count is what keeps a
  // *paid* call from being made about one — the only part of this job that
  // cannot be undone afterwards. `updateMany` rather than `update`, because
  // finding no row here is an ordinary outcome and not a `P2025`.
  const claimed = await prisma.ticket.updateMany({
    where: { id: ticketId, status: { in: [...WORKER_TICKET_STATUSES] } },
    data: { status: "processing" },
  });

  if (claimed.count === 0) {
    return;
  }

  // The three columns the prompt reads, named at the call site: widening the
  // `select` above then cannot widen what is sent to a third party.
  const answer = await autoResolveTicket({
    subject: ticket.subject,
    body: ticket.body,
    senderName: ticket.senderName,
  });

  if (!answer.resolved) {
    // The escalation path: no reply, and the ticket joins the queue a person
    // works. `status: "processing"` is "only if this is still our job".
    await prisma.ticket.updateMany({
      where: { id: ticketId, status: "processing" },
      data: { status: "open" },
    });
    return;
  }

  // **Interactive rather than the array form, because the reply is conditional
  // on the status write.** The array form cannot branch, so a ticket an agent
  // resolved during the call would have its status write refused by that
  // `WHERE` and the reply posted anyway.
  const replyId = await prisma.$transaction(async (tx) => {
    const { count } = await tx.ticket.updateMany({
      where: { id: ticketId, status: "processing" },
      data: { status: "resolved" },
    });

    if (count === 0) {
      console.warn(
        "[auto-resolve] ticket",
        ticketId,
        "changed hands; reply dropped",
      );
      return null;
    }

    // `senderType: "system"` and no author: nobody wrote this.
    const reply = await tx.reply.create({
      data: { body: answer.reply, senderType: "system", ticketId },
      select: { id: true },
    });

    return reply.id;
  });

  if (replyId === null) {
    return;
  }

  // After the transaction, never inside it: a job written in there is visible
  // to the worker the moment pg-boss's own connection commits, so a rollback
  // here would leave a mail going out about a reply no thread holds.
  //
  // **Caught rather than thrown, and the retry is the reason.** A rethrow
  // would mark this job `failed` for a ticket that was read, paid for,
  // answered and resolved — and `failed` is what tells a run that never
  // decided from one that did. The attempt it buys cannot send the mail
  // either: the claim above matches `new` or `processing`, and the status is
  // `resolved` by now, so attempt two returns before reaching this line.
  try {
    await enqueueReplyEmail(replyId);
  } catch (err) {
    console.error("[auto-resolve] enqueue email failed for reply", replyId, err);
  }
}

/** Starts the worker that drains the auto-resolve queue. Call once at boot. */
export async function workAutoResolveTicket(): Promise<void> {
  // Written for the default batchSize of 1: one rejection rejects this whole
  // `Promise.all`, and pg-boss then fails every job in the batch.
  await boss.work<AutoResolveJob>(QUEUE_NAME, async (jobs) => {
    await Promise.all(
      jobs.map(async (job) => {
        const { ticketId } = job.data;

        try {
          await runAutoResolveJob(ticketId);
        } catch (err) {
          // pg-boss emits no event for a handler's rejection, so this line is
          // the only thing that puts the failure in front of anyone watching
          // output; the rethrow below is what counts the attempt.
          console.error("[auto-resolve] ticket", ticketId, err);

          // `retryCount` is 0 on the first attempt and rises per claim, so this
          // is the last one. Without the stamp, a ticket whose answer can never
          // be generated stays in a status the list hides.
          if (job.retryCount >= QUEUE_OPTIONS.retryLimit) {
            await prisma.ticket.updateMany({
              where: {
                id: ticketId,
                status: { in: [...WORKER_TICKET_STATUSES] },
              },
              data: { status: "open" },
            });
          }

          throw err;
        }
      }),
    );
  });
}
