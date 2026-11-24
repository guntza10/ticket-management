import { Router } from "express";
import prisma from "../db.ts";
import { requireAuth } from "../require-auth.ts";

// Mounted at /api/agents by index.ts. Everyone who can be given a ticket, as a
// name and an id — the list behind the assignee dropdown on /tickets/:id and
// nothing else.
//
// **A second router in src/users/, and the split follows the door rather than
// the file size** — the same reason src/tickets/ holds two. The resource is the
// `user` table, so the folder is this one; but every route in
// users.routes.ts is admin-only and this one may not be, because assigning a
// ticket is an agent's job. One `router.use` cannot ask both questions, and a
// file holding two guards is a file where the next route inherits the wrong one.
//
// **The URL is /api/agents and it answers admins too, which is not a slip.**
// "Agent" here means "somebody who works tickets", and
// `_resources/project/requirements.md` §1 gives an admin everything an agent
// has plus account management. A list that left admins out would refuse to hand
// a ticket to a person who is allowed to work it.
const router = Router();

// requireAuth alone, and the absence of requireAdmin is the whole decision: an
// admin-only assignee list would make the dropdown empty for exactly the people
// the feature is for.
//
// **What keeps it that way is a test, not the fact that requireAdmin is
// unimported** — agents-api.spec.ts's "answers an agent session", whose own
// comment says so. This comment claimed the import's absence was the guard
// ("so nobody can add it by accepting an autocomplete suggestion", a sentence
// inherited from tickets.routes.ts); an editor offers that auto-import on
// demand, so it guarded nothing. Corrected 2026-11-24, in both files.
router.use(requireAuth);

// The second answer shape built from the `user` table, beside
// PUBLIC_USER_FIELDS in ./create-user.ts — one constant per answer shape, not
// per resource. It is **much** narrower than that one on purpose: this is the
// only user data the app shows to a caller who is not an admin, so an address,
// a role and a `deletedAt` would all be new reach for no reader. A dropdown
// draws a name and submits an id.
//
// It stays in this file rather than moving beside PUBLIC_USER_FIELDS because it
// has one reader, which is the rule that keeps a constant where it is read.
const ASSIGNABLE_AGENT_FIELDS = {
  id: true,
  name: true,
};

// **No query parameters and no pagination, deliberately** — unlike the two list
// endpoints beside it. A picker needs the whole set: ten rows a page would mean
// a dropdown that silently cannot offer the eleventh person. What makes that
// affordable is the ceiling — this list is as long as the number of staff
// accounts, not the number of tickets — and the two columns above. Recorded in
// the root CLAUDE.md's Known gaps with the trigger that ends it: more people
// than a dropdown can hold, which wants a searchable combobox rather than a
// `?page=`.
//
// Soft-deleted accounts are out. That is the one place this list disagrees with
// the roster, which shows them muted and badged so an admin can see why an
// address is still taken — here they would be people you could still hand work
// to. `deletedAt: null` in the WHERE is also what the assign endpoint checks
// against, so the dropdown offers exactly what PATCH /api/tickets/:id accepts.
//
// `id` is a second sort key because two people can share a name, and a name is
// all this answer carries to tell them apart — without it their order is
// whatever Postgres felt like, which a reader would see as the list reshuffling
// itself between loads.
router.get("/", async (_req, res) => {
  const agents = await prisma.user.findMany({
    where: { deletedAt: null },
    select: ASSIGNABLE_AGENT_FIELDS,
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });

  res.json({ agents });
});

export default router;
