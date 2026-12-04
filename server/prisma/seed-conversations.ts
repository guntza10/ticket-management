import type {
  TicketCategory,
  TicketStatus,
} from "../src/generated/prisma/client.ts";
import prisma from "../src/db.ts";

// Two tickets worth looking at by hand: one carrying a long back-and-forth
// thread, one carrying none. Nothing in the product can write a thread that
// shape — an agent's reply needs somebody sitting at the form — so a script is
// the only way to have twenty turns on screen.
//
// **It appends. The only rows it removes are the two it writes**, matched by
// the subjects below, which is what makes re-running it give the same two
// tickets instead of a growing pile.
//
// Dev database only, and the guard protects the *test* one by name: an ambient
// DATABASE_URL pointing somewhere else would be written to. Acceptable for a
// script a developer runs by hand, and the reason it is wired into nothing.

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set — refusing to seed conversations.");
}

const database = new URL(url).pathname.slice(1);
if (database.endsWith("_test") || process.env.NODE_ENV === "test") {
  throw new Error(
    `Refusing to seed conversations into "${database}" — this script is for the dev database only.`,
  );
}

// An agent reply needs a row in `user` to point at, and a nulled author on an
// agent reply is a state the thread cannot render. Ordered by name so
// re-running attributes the thread to the same person every time.
const author =
  (await prisma.user.findFirst({
    where: { role: "agent", deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  })) ??
  (await prisma.user.findFirst({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  }));

if (!author) {
  throw new Error(
    "No live user to attribute the agent replies to — seed an account first.",
  );
}

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

// Eleven minutes a turn, so twenty of them land inside the four hours since
// the ticket arrived and the thread reads as one busy morning.
const MINUTES_PER_TURN = 11;

type SeedTicket = {
  subject: string;
  body: string;
  status: TicketStatus;
  category: TicketCategory | null;
  senderName: string;
  senderEmail: string;
  /** Hours before now, so both rows land near the top of a newest-first list. */
  hoursAgo: number;
};

const WITH_THREAD: SeedTicket = {
  subject: "Team invites expire before anyone can accept them",
  senderName: "Hannah Boyd",
  senderEmail: "hannah.boyd@example.com",
  status: "open",
  category: "technical_question",
  hoursAgo: 4,
  body: `We moved our whole support team onto the paid plan last Thursday and have been trying to invite eleven people since then. Every invitation email arrives within a minute, but when anyone clicks the link they get "This invitation is no longer valid". I have tried from Chrome, Safari and a private window, and two colleagues on different networks saw the same page.

The only invite that worked was the one I sent to my own second address about thirty seconds after creating it, which makes me think the links are expiring almost immediately rather than after the seven days your documentation mentions. We have twelve seats paid for and only three people in the workspace, so this is blocking the rollout we had planned for Monday.

Is there a setting on our side that controls the expiry window?`,
};

const WITHOUT_THREAD: SeedTicket = {
  subject: "Monthly usage report counts archived projects",
  senderName: "Oliver Grant",
  senderEmail: "oliver.grant@example.com",
  status: "open",
  category: "general_question",
  hoursAgo: 2,
  body: `The usage report we download on the first of each month seems to include projects we archived months ago. For October it lists 41 projects, but our workspace only shows 28 active ones, and the 13 extra names are all things we archived in the spring.

The totals at the bottom look like they are built from that same list, so the storage figure on our invoice may be too high as well. Our finance team has already pasted the October export into their own sheet, but I still have the original CSV if it would help to compare.

Two questions, really: does archiving a project stop a project counting towards usage, and if it does, is the report wrong or is the invoice wrong?`,
};

// The turns, in order. The ticket's own body is the customer's first message,
// so the thread opens with the agent answering it and every even index is the
// agent's.
const TURNS = [
  "Thanks for the detail, and sorry about this. Can you tell me the workspace name, and whether the invitations went out from the Members page or from the bulk CSV importer? Roughly what time did you send the batch?",
  'Workspace is "boyd-support". I used the bulk CSV importer for ten of them and the Members page for the eleventh. The batch went out around 09:15 our time, which is UTC+10.',
  "That helps. I can see eleven invitations created at 23:15 UTC and all eleven are already marked expired. The one that worked for your second address came from the Members page, which is a different code path from the importer.",
  "So the importer is the problem? I can resend everything from the Members page one at a time if that unblocks us today.",
  "It looks that way. Before you spend an hour on that, let me confirm with the engineer on call — resending by hand will work, but I would rather you did not do it twice.",
  "Understood, we will wait. For planning: if this is a bug on your side, is there any chance of a fix before Monday?",
  "I cannot promise a date yet, but I have raised it as a blocker and attached the rollout you described. I will come back to you today either way.",
  'Thank you. One more detail that might matter: the CSV had a column called "expires_in_days" and we left it empty for every row, because your template says it is optional.',
  'That is very likely the cause. An empty value in that column is being read as zero rather than as "use the default", so every invitation in the batch expired the moment it was created.',
  "That matches exactly what we are seeing. Shall I re-upload the same file with 7 in that column?",
  "Yes please — set it to 7 for every row and re-upload. The expired invitations will not get in the way; they are ignored once a newer one exists for the same address.",
  "Re-uploaded at 11:40. Two colleagues have accepted already, so that is the workaround confirmed.",
  "Good. I have asked the team to treat the empty column as a bug rather than leaving it to the template wording, and I will keep this ticket open until that part is done.",
  "Appreciated. Do we need to do anything about the nine invitations that expired, or will they disappear on their own?",
  "They drop off the Members page automatically after thirty days. Nothing to clean up, and they never counted against your twelve seats.",
  "Good. The rollout is unblocked, so the urgency is gone from our side.",
  "Thanks for saying so. The fix for the empty column is scheduled for next week's release, and the template will be corrected to say the column is required for imports.",
  "That is sensible. Will the corrected template be sent to us, or do we download it again from the importer page?",
  "You download it again from the importer page — same link, new file. I will reply here once the release is out, so you know the old file is safe to throw away.",
  "Perfect, we will wait for that. Nothing else needed from us for now.",
];

function ticketRow(input: SeedTicket) {
  const { hoursAgo, ...rest } = input;

  return {
    ...rest,
    // subject and subjectNormalized have to agree, or the webhook's duplicate
    // guard compares against a value nothing wrote. Derived here rather than
    // restated per row.
    subjectNormalized: input.subject.toLowerCase(),
    createdAt: new Date(Date.now() - hoursAgo * HOUR),
  };
}

const withThread = ticketRow(WITH_THREAD);
const withoutThread = ticketRow(WITHOUT_THREAD);

const replies = TURNS.map((body, index) => {
  const isAgent = index % 2 === 0;

  return {
    body,
    senderType: isAgent ? ("agent" as const) : ("customer" as const),
    // Explicit timestamps rather than sleeping between inserts, so the order
    // the thread reads back in is stable.
    createdAt: new Date(
      withThread.createdAt.getTime() + (index + 1) * MINUTES_PER_TURN * MINUTE,
    ),
    author: isAgent ? { connect: { id: author.id } } : undefined,
  };
});

const removed = await prisma.$transaction(async (tx) => {
  const { count } = await tx.ticket.deleteMany({
    where: {
      subjectNormalized: {
        in: [withThread.subjectNormalized, withoutThread.subjectNormalized],
      },
    },
  });

  await tx.ticket.create({
    data: { ...withThread, replies: { create: replies } },
  });
  await tx.ticket.create({ data: withoutThread });

  return count;
});

console.log(
  `Seeded 2 tickets into ${database} — "${withThread.subject}" with ${replies.length} replies (agent side attributed to ${author.name}), and "${withoutThread.subject}" with none. Replaced ${removed} ticket(s) of its own from a previous run; every other row was left alone.`,
);
process.exit(0);
