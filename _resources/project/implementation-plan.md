# Implementation Plan (Our Version)

Checklist tasks **mirror the course exactly** (`_resources/prototype/implementation-plan.md`)
so the build videos line up. Anything **we** add is pulled out as a separate
`[ours]` note under each phase — never mixed into the course's task lines.

Legend: 🔴 must-have · 🟡 important · 🟢 later · `[~]` = partly done, with the
unfinished half named on the line itself

---

## Phase 1 — Project Setup 🔴

- [ ] Initialize monorepo structure (`/client`, `/server`)
- [ ] Set up Express server with TypeScript
- [ ] Set up React app with TypeScript
- [ ] Set up PostgreSQL database

> **[ours]** Also part of this phase (from our tech stack; the course adds these
> during the videos): **Prisma** + first migration · **Tailwind** · **React Router**
> · `.env` config + secrets (DB URL, Claude API key).

## Phase 2 — Authentication 🔴

- [ ] Create login page
- [ ] Implement login API endpoint
- [ ] Implement session-based authentication middleware
- [ ] Implement logout API endpoint
- [ ] Add route protection on the frontend (redirect to login if unauthenticated)

## Phase 3 — User Management 🔴

- [x] Create user management page (admin only) — list, create, edit and delete,
      all behind `ProtectedRoute role="admin"`
- [x] Implement create agent API endpoint — `POST /api/users`, admin-only, role forced
      to `agent` server-side
- [x] Implement list users API endpoint
- [x] Implement edit user API endpoint — `PATCH /api/users/:id`, admin-only, a
      blank password leaves the existing one alone
- [x] Implement delete user API endpoint — `DELETE /api/users/:id`, admin-only,
      **soft delete**; admins are undeletable, the deleted user is signed out and
      refused a new sign-in, and **any ticket they were holding goes back to the shared
      pool** (added 2026-11-29, from the reference project — the assignee list hides a
      deleted account, so a ticket still naming one read as assigned while nobody was
      on it)
- [x] Add role-based access control (admin vs agent) — `requireAdmin` (403);
      apply it to each new **admin-only** endpoint as it lands — narrowed 2026-11-08,
      because it read as an instruction to put `requireAdmin` on everything, and
      `/api/tickets` is work both roles do while the inbound webhook has no session
      at all

## Phase 4 — Ticket CRUD 🔴

- [x] Implement create ticket API endpoint — **it is the inbound-email webhook,
      `POST /api/webhooks/inbound-email`, not a `POST /api/tickets`.** The reference
      project has no such route and no manual create form; a ticket's only writer is
      the ingestion point. Guarded by a shared secret, not a session
- [x] Implement list tickets API endpoint — `GET /api/tickets`, newest first, **no query
      parameters at all**, guarded by `requireAuth` alone (both roles). Its own allow-list,
      narrower than the webhook's: no `body`, no `bodyHtml`
- [x] Add filtering (status, category) and sorting to the list endpoint — **sorting
      done** 2026-11-13: `?sortBy=` + `?sortOrder=` over five columns, validated against
      `TICKET_SORT_FIELDS` in `core/schemas/tickets.ts`, `400 invalid_query` outside it,
      `id desc` as a second key on every answer. **Filtering done** 2026-11-19:
      `?status=` + `?category=` over the same schema, plus **`?search=`** which the
      step did not ask for — a search over `subject`, `senderName` and `senderEmail`,
      case-insensitive, with LIKE wildcards escaped. All three AND together
- [x] Implement get ticket API endpoint
- [x] Implement update ticket API endpoint (change status, assign agent) — **assigning
      done** 2026-11-24: `PATCH /api/tickets/:id` taking one field, `assignedToId`, with
      `null` meaning the shared pool, behind `requireAuth` alone so an agent can pick up
      their own work. It answers `TICKET_DETAIL_FIELDS` rather than a fourth shape, and
      `400 invalid_assignee` for a user who does not exist or has been deleted — the
      `connect` carries `deletedAt: null`, so Postgres refuses them. It came with
      **`GET /api/agents`** (not in the course's list), the id-and-name list the dropdown
      is built from, because `GET /api/users` is admin-only and paginated.
      **The other half landed 2026-11-26**: the same route now takes `status` and
      `category` too, every key optional with at least one required, so `{}` is still a
      400. Any status may follow any other — no transition rule, deliberately — and
      `category: null` clears the column. The course's own version of this step
      (`db29af6`) makes every key optional and accepts an empty body; ours refuses one
- [x] Add the status and category controls to the ticket detail page — **[ours]**, the
      same kind of extra as the assignee line below: 2026-11-26, `StatusSelect` and
      `CategorySelect` in one file with a shared non-exported `TicketFieldSelect`, in a
      column of their own beside the assignee. The two read-only badges stay above them
- [x] Add the assignee control to the ticket detail page — **[ours]**, not a course line:
      the step above is an endpoint, and the dropdown that calls it landed with it on
      2026-11-24. `AssigneeSelect` in `features/tickets/components/`, a Radix Select
      named by a real `<label htmlFor>`, which also makes `/tickets/:id` the first page
      in the app that writes
- [x] Create ticket list page — a table at `/tickets`, newest first, no controls
- [x] Add the filtering and sorting UI — **sorting done**: every column header on
      `/tickets` sorts, built on TanStack Table v9 with `manualSorting`, and the sort
      lives in the URL (`?sortBy=&sortOrder=`) rather than in component state, so a
      refresh keeps it and the back button undoes it. **Filtering UI done** 2026-11-19:
      `TicketsFilters` above the table — a 300ms-debounced search box and one dropdown
      per enum — in the same URL, so every filter is shareable, refresh-proof and
      undoable with the back button
- [x] Create ticket detail page
      - **Grew a Conversation card on 2026-11-27** over two new endpoints,
        `GET` and `POST /api/tickets/:id/replies`. That is Phase 6 work pulled forward
        rather than a Phase 4 item — see this file's Phase 6 note. The page was also split
        into the four things it draws in the same unit.

> **[ours]** This note used to say the create-ticket step would use a manual form as a
> stand-in for email until Phase 6. **That was our guess and it was wrong** — corrected
> 2026-11-08 after reading the reference project's own commit for this step
> (`f76a78d Add the ability to receive tickets`). It builds the webhook here, in Phase 4,
> with a plain-JSON body and no mail provider: the endpoint waits for a provider rather
> than a form waiting for the endpoint. Phase 6 is then only the provider, the outbound
> half and real threading.
>
> **[ours]** Pagination is not in this phase's list at all, and that is deliberate: it
> is tracked in the root `CLAUDE.md`'s Known gaps beside the unpaginated `GET /api/users`,
> so the two lists get paginated together. The trigger named there is connecting a real
> mail provider, not the list feeling long.
>
> **[ours]** The note above at *"apply `requireAdmin` to each new admin-only endpoint"*
> was written in anticipation that `/api/tickets` is work both roles do. It landed exactly
> that way on 2026-11-11 — the first endpoint in the app behind `requireAuth` alone.

> **Consulting the reference project is a call *he* makes, not a planning step**
> (set 2026-11-10). The default is to design from this repo's own code and docs — an
> answer sheet turns designing into copying, and building the design judgment is the
> point of the exercise. He says when a step should follow the video, the way he did for
> the inbound-email webhook above.
>
> **When he does ask: read it by commit, not by its working tree.** Its history is one
> commit per video, so `git show <commit>` is what a step contains; the files on disk are
> the finished app, roughly fifteen videos further on.

## Phase 5 — AI Features 🟡

- [ ] Set up Claude API integration
- [x] Implement auto-classification endpoint (categorize incoming tickets) — **done
      2026-12-05, and not as an endpoint**: the inbound-email webhook starts the model
      call itself after answering `201`, because an endpoint would need a caller and the
      only caller would be that webhook. What an endpoint would still have bought is a
      way to ask again after a failure, which nothing provides — a Known-gaps row in the
      root `CLAUDE.md` carries it
- [ ] Implement AI summary endpoint (generate ticket summary)
- [ ] Implement AI suggested reply endpoint
- [~] Build knowledge base structure and seed with initial content — **half done
      2026-12-08, and the half that landed is the content**: `server/knowledge-base.md`
      is committed and the auto-resolve worker reads it at module load. There is no
      *structure* in the sense this line meant — no table, no rows, nothing searchable,
      and no way to edit it but a commit. Phase 7's "Knowledge base management UI" is
      still the whole of what is owed, and it needs the table this line asks for first
- [ ] Integrate AI features into ticket detail page UI

> **[ours]** Add a human gate: the agent reviews/edits the AI draft and approves
> before sending. Model picks — MVP uses `claude-opus-4-8` for all jobs; later
> optimize classify/summarize → `claude-haiku-4-5`, keep reply drafting on
> Sonnet/Opus.
>
> **The human gate has one exception since 2026-12-08, and it was not a drift —
> auto-resolve is the feature that sends with nobody reading first.** The gate still
> holds for every *draft*: the Polish button rewrites what an agent typed and leaves it
> in the box above a Post button, which is this note working as written. Auto-resolve is
> a different shape — it answers a brand-new ticket from `server/knowledge-base.md` and
> posts the answer as a `system` reply, so there is no draft and no approval. What stands
> in for the person is §10 of that file, the escalation rules: anything it names (a
> refund outside 30 days, a chargeback, a legal threat, account security) makes the model
> answer nothing and leave the ticket `open` for a human, as does a question the file
> does not cover. **That is a weaker gate than a person and worth naming as such**: a
> model deciding it may answer is not a person deciding it. Recorded here rather than
> quietly deleted, because the note was a real decision and this is a real exception to
> it. The model picks never happened either — every call in the repo goes through one
> const in `server/src/tickets/model.ts`, which the course chose. It was `gpt-5-nano`
> until 2026-12-13, when OpenAI deprecated it and all four features began failing every
> attempt; it is `gpt-5.4-nano` now. Naming the model in prose is how that line came to
> be wrong, so this one points at the const instead.

## Phase 6 — Email Integration 🟢

- [ ] Set up email provider (SendGrid/Mailgun)
- [x] Implement inbound email webhook to create tickets — **done in Phase 4**, where the
      reference project builds it. What is left here is the provider in front of it: a
      `multipart/form-data` parser, and a security policy instead of our shared header
      secret (Inbound Parse cannot send custom headers)
- [ ] Implement outbound email sending when an agent replies
- [~] Handle email threading (replies linked to existing tickets) — **partly done
      2026-11-27**: a customer's follow-up is now linked to its ticket and stored on its
      thread, by the subject heuristic. What is left is real header-based threading

> **[ours]** The webhook itself already exists (Phase 4). This phase is the provider, the
> outbound half, and replacing the subject-based duplicate guard with real `Message-ID` /
> `In-Reply-To` / `References` threading.
> - **The `Reply` model was pulled out of this phase on 2026-11-27**, because the gap it
>   was needed for — a matched follow-up being discarded — had been live since the webhook
>   shipped. So the model and both reply endpoints exist; `messageId` does not, for the
>   reason it never did: nothing sends a message id to this endpoint yet.
> - **There is now a reply to send and a button whose word changes.** `ReplyForm` says
>   "Post reply" and reports "Could not **save** your reply", deliberately, because
>   nothing is sent to anybody until this phase wires a provider. Both become "send" then.

## Phase 7 — Dashboard 🟢

- [x] Create dashboard page with ticket overview stats (open, resolved, closed counts) —
      **done 2026-12-10, with different metrics than this line names**
- [ ] Add tickets by category breakdown
- [ ] Add recent tickets list
- [ ] Add quick filters to navigate to filtered ticket list

> **[ours]** The first line landed out of order, after Phase 5's auto-resolve, because the
> course's "Building a Dashboard" video is what it follows. **The five metrics are the
> video's, not this line's three:** total tickets, open tickets, resolved by AI, AI
> resolution rate and average resolution time — so a *closed* count is not on screen at
> all, and two of the five are about the auto-resolve worker, which did not exist when
> this phase was written. Under them is a thirty-day bar chart of tickets per day, which
> this list does not mention either. One endpoint behind all of it,
> `GET /api/tickets/stats`.
>
> Two of those metrics measure something the schema does not record — there is no
> `resolvedAt` and nothing stamps who resolved a ticket — so both are derived, and both
> have a row in the root `CLAUDE.md`'s Known gaps with what a column would buy.

## Phase 8 — Polish & Deployment 🟢

- [ ] Add input validation and error handling across all endpoints
- [ ] Add loading states and error states on the frontend
- [ ] Write Dockerfile for server and client
- [ ] Set up Docker Compose for local development
- [ ] Write deployment configuration

---

## [ours] Beyond v1 — Deferred roadmap
*Not part of the course's v1. Pulled from `requirements.md` so we don't forget.*

- [ ] Confidence-based auto-send (skip review when AI is confident)
- [ ] SLA / stale-ticket handling (age indicator + sort, notify, escalate)
- [ ] Edge cases: spam filtering, duplicate detection, reopen, auto-close
- [ ] Knowledge base management UI
- [ ] Metrics beyond the basic dashboard
- [ ] Learn from agent replies → new KB entries

---

## [ours] How to think about the order

```
Setup → Auth → User Mgmt → Ticket CRUD → AI → Email → Dashboard → Polish
```

- Foundations first (1–3): nothing works without the skeleton + login.
- Ticket CRUD (4) before AI (5): AI needs tickets to act on; the manual form lets
  us test AI without email.
- Email (6) after the core: it's the hardest integration and isn't needed to
  prove the flow works.
- Dashboard (7) later: stats need real tickets/statuses/categories first.

> **First milestone (thinnest working slice):** Phase 1 + 2 + a minimal slice of
> Phase 4 (create + view one ticket). Get *that* running end-to-end before going wide.
