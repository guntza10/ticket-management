import prisma from "../db.ts";
import { boss } from "../queue.ts";
import { sendEmail } from "../send-email.ts";

const QUEUE_NAME = "send-reply-email";

// Three attempts in all, the shape the other two queues record: pg-boss counts
// `retryLimit` as retries after the first, and `retryBackoff` with no
// `retryDelay` starts near a second and roughly doubles. `expireInSeconds` is
// what reclaims a job whose worker was killed holding it, and 180 is twelve
// times the send's own 15-second timeout in `send-email.ts`.
const QUEUE_OPTIONS = {
  retryLimit: 2,
  retryBackoff: true,
  expireInSeconds: 180,
} satisfies Parameters<typeof boss.createQueue>[1];

type ReplyEmailJob = { replyId: number };

// What a mail client puts in front of a subject when a person replies. The
// customer's own client then stacks another on its answer, which is what
// `stripSubjectPrefixes` in inbound-email.routes.ts takes back off.
const REPLY_PREFIX = "Re: ";

/**
 * Records that a reply has to reach the customer. One queue serves both
 * writers — an agent's reply and the auto-resolve worker's — because what
 * leaves is a reply either way, and the job says which one by id.
 */
export async function enqueueReplyEmail(replyId: number): Promise<void> {
  await boss.send(QUEUE_NAME, { replyId } satisfies ReplyEmailJob);
}

/**
 * Creates the queue and writes the options above onto it. Has to run before
 * anything sends a job, because `send` throws when the queue does not exist.
 */
export async function createReplyEmailQueue(): Promise<void> {
  // createQueue inserts `ON CONFLICT DO NOTHING`, so updateQueue beside it is
  // what keeps this file the source of truth after the first boot.
  await boss.createQueue(QUEUE_NAME, QUEUE_OPTIONS);
  await boss.updateQueue(QUEUE_NAME, QUEUE_OPTIONS);
}

/**
 * Mails one reply to the address the ticket came from.
 *
 * The job carries an id and not the message, which is the rule the other two
 * queues follow: an attempt minutes after the first reads the row as it stands
 * rather than a snapshot. A reply that is gone is nothing to do and returns;
 * anything else throws, which is the attempt pg-boss counts.
 */
async function runReplyEmailJob(replyId: number): Promise<void> {
  const reply = await prisma.reply.findUnique({
    where: { id: replyId },
    select: {
      body: true,
      senderType: true,
      ticket: { select: { subject: true, senderEmail: true } },
    },
  });

  if (!reply) {
    return;
  }

  // No caller enqueues a customer reply today — the webhook's threading branch
  // enqueues nothing — so this is here for the day that branch does, rather
  // than mailing somebody the message they just wrote.
  if (reply.senderType === "customer") {
    return;
  }

  await sendEmail({
    to: reply.ticket.senderEmail,
    subject: `${REPLY_PREFIX}${reply.ticket.subject}`,
    text: reply.body,
  });
}

/** Starts the worker that drains the reply-email queue. Call once at boot. */
export async function workReplyEmail(): Promise<void> {
  // Written for the default batchSize of 1: one rejection rejects this whole
  // `Promise.all`, and pg-boss then fails every job in the batch.
  await boss.work<ReplyEmailJob>(QUEUE_NAME, async (jobs) => {
    await Promise.all(
      jobs.map(async (job) => {
        const { replyId } = job.data;

        try {
          await runReplyEmailJob(replyId);
        } catch (err) {
          // pg-boss emits no event for a handler's rejection, so this line is
          // the only thing that puts the failure in front of anyone watching
          // output; the rethrow below is what counts the attempt.
          console.error("[reply-email] reply", replyId, err);
          throw err;
        }
      }),
    );
  });
}
