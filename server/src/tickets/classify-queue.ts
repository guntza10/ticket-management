import prisma from "../db.ts";
import { boss } from "../queue.ts";
import { classifyTicket } from "./classify-ticket.ts";

const QUEUE_NAME = "classify-ticket";

// Three attempts in all: pg-boss counts `retryLimit` as retries after the
// first, and `retryBackoff` with no `retryDelay` starts near a second and
// roughly doubles. `retryLimit` and the schema name repeat pg-boss's defaults.
const QUEUE_OPTIONS = {
  retryLimit: 2,
  retryBackoff: true,
  expireInSeconds: 180,
} satisfies Parameters<typeof boss.createQueue>[1];

type ClassifyJob = { ticketId: number };

/**
 * Records that a ticket needs classifying. Writing the row is all it does, so
 * it costs a round trip rather than the seconds the model takes.
 */
export async function enqueueClassifyTicket(ticketId: number): Promise<void> {
  await boss.send(QUEUE_NAME, { ticketId } satisfies ClassifyJob);
}

/**
 * Creates the queue and writes the options above onto it. Has to run before
 * anything sends a job, because `send` throws when the queue does not exist —
 * `work` does not need it, which is why this is not the worker's job.
 */
export async function createClassifyQueue(): Promise<void> {
  // createQueue inserts `ON CONFLICT DO NOTHING`, so on every boot after the
  // first it keeps whatever the row already holds and the options above become
  // dead config. updateQueue is what makes this file the source of truth.
  await boss.createQueue(QUEUE_NAME, QUEUE_OPTIONS);
  await boss.updateQueue(QUEUE_NAME, QUEUE_OPTIONS);
}

/**
 * Classifies one ticket and writes the answer. A ticket that is gone, or that
 * somebody classified by hand, is nothing to do and returns. Anything else is
 * left to throw, which is the attempt pg-boss counts.
 */
async function runClassifyJob(ticketId: number): Promise<void> {
  // The job carries an id and not the message, so every attempt reads the row
  // as it stands now.
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { subject: true, body: true, category: true },
  });

  if (!ticket || ticket.category !== null) {
    return;
  }

  const category = await classifyTicket({
    subject: ticket.subject,
    body: ticket.body,
  });

  // `category: null` in the WHERE keeps the answer of an agent who got there
  // while the model was running. `updateMany`, because finding no row to write
  // is an ordinary outcome here rather than a P2025.
  await prisma.ticket.updateMany({
    where: { id: ticketId, category: null },
    data: { category },
  });
}

/** Starts the worker that drains the classify queue. Call once at boot. */
export async function workClassifyTicket(): Promise<void> {
  // Written for the default batchSize of 1. Raising it needs a different shape:
  // one rejection rejects this whole `Promise.all`, and pg-boss then fails every
  // job in the batch, so one failure would re-run the ones that had succeeded.
  await boss.work<ClassifyJob>(QUEUE_NAME, async (jobs) => {
    await Promise.all(
      jobs.map(async (job) => {
        try {
          await runClassifyJob(job.data.ticketId);
        } catch (err) {
          // pg-boss stores this on the job row and emits no event for it, so
          // the rethrow is what counts the attempt and this line is the only
          // thing that puts the failure in front of anyone watching output.
          console.error("[classify] ticket", job.data.ticketId, err);
          throw err;
        }
      }),
    );
  });
}
