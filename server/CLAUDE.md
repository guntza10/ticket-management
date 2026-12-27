# Server (Express API)

Express 5 + TypeScript API on Node 24. Shared, monorepo-level rules live in
[`../CLAUDE.md`](../CLAUDE.md).

## Stack

- **Express 5** + **TypeScript**, run by **Node 24 natively** (type stripping — no build)
- **Prisma 7** + `@prisma/adapter-pg` → **PostgreSQL**
- **better-auth** (email/password, DB-backed sessions)

## Commands

- `npm run dev:server` — `node --watch` → http://localhost:3000
- `npm run typecheck:server` — `tsc --noEmit`
- `npm run db:generate | db:migrate | db:studio | db:seed --workspace server`
- `npm run db:reseed:tickets --workspace server` — sample tickets for the **dev** DB
  only. `reseed`, not `seed`: unlike `prisma/seed.ts` it **deletes every ticket** first,
  so re-running gives the same six rows instead of a growing pile.
- `npm run db:reseed:tickets:paged --workspace server` — the same thing with
  `TICKET_SEED_COUNT=100`, which is what makes `/tickets` have a second page to click
  through. Six rows do not fill one page, so the plain command above leaves the
  pagination footer with nothing to show. Any other count still goes through the
  variable by hand (`TICKET_SEED_COUNT=40 npm run db:reseed:tickets …`); the script
  exists because that variable is set nowhere in the repo and was therefore
  impossible to find without reading `prisma/seed-tickets.ts`.
- `npm run db:seed:conversations --workspace server` — two dev tickets to look at by
  hand: one carrying a twenty-turn thread, one carrying none. **It appends**, unlike
  `db:reseed:tickets`: the only rows it removes are the two it writes, matched by their
  subjects, so re-running gives the same two instead of a growing pile. Dev only — it
  refuses any database named `*_test`.
- Test-DB variants: `start:test`, `db:migrate:test`, `db:seed:test`, `db:truncate:test`,
  `db:reset:test`

## Runtime & TypeScript

- Node 24 runs `.ts` directly — **do not add `tsx` or a build step.** Dev uses `node --watch`.
- `tsconfig.json` is type-check-only (Node ignores it at runtime); `erasableSyntaxOnly`
  is on → **no enums / parameter-properties / decorators** in server code.
- **Clean TypeScript is enforced:** `strict` + `noUncheckedIndexedAccess` (tsconfig), and
  oxlint runs `correctness`/`suspicious`/`perf` as errors plus `typescript/no-explicit-any`.
  A repo `PostToolUse` hook (`.claude/hooks/ts-check.sh`) lint/typechecks every `.ts` edit.
  Run `npm run lint --workspace server` alongside `typecheck`.

## Auth (better-auth)

- Config in `src/auth.ts`; handler mounted at `/api/auth/*` in `src/index.ts`
  **before `express.json()`** (it reads the raw body — JSON parsing above it hangs calls).
- **CORS** (`cors` middleware: origin `http://localhost:5173`, `credentials: true`) **and**
  **`trustedOrigins`** are both required for the cross-origin SPA — CORS is the browser
  gate, `trustedOrigins` is better-auth's CSRF gate. They are separate.
- `disableSignUp: true` — internal portal, no public registration.
- **`role`** is a Prisma enum (`agent`/`admin`) exposed via `additionalFields` with
  `input: false` (clients can't set their own role; seeding/admin assigns it).
- Seed an admin with `npm run db:seed --workspace server` (reads `ADMIN_EMAIL` /
  `ADMIN_PASSWORD` from `.env`).

## Module layout

- **`src/instrument.ts` is the one file here that may import nothing of the app's, and
  it is not wiring.** It holds `Sentry.init`, and it is loaded by a flag on the node
  command (`--import`) rather than by any file importing it — because the SDK
  instruments a library by wrapping it, and ESM evaluates every import of a file before
  that file's first statement, so a top-level import inside the entry point would still
  run after express and Prisma had loaded. Anything it imported would be loaded ahead of
  the wrapping too, which is why it reads `process.env` directly instead of `config.ts`.
  Adding a flag to `dev` means adding it to `start` and `start:test` as well, or the
  E2E run and a plain start load an uninstrumented process.

- **An API resource is a folder, not a layer.** Everything about `/api/users` — its
  router and the logic behind it — lives in `src/users/`. The alternative (a `routes/`
  folder beside a `services/` folder) scatters one feature across several directories,
  which is felt the moment a change touches more than the route. `src/tickets/` follows
  the same shape.
  - **The folder follows the resource; the URL follows the caller.** The inbound-email
    webhook is mounted at `/api/webhooks/inbound-email` but lives in
    `src/tickets/inbound-email.routes.ts`, because a ticket is what it writes. A
    `src/webhooks/` folder would have had to import `src/tickets/` on its first day,
    which the import rule below forbids outright — so the mismatch between folder and
    URL is the rule working, not a slip. The reference project puts it in
    `src/routes/webhooks.ts`, which it can because it has no such rule.
  - **The webhook's guard is on the router** (`router.use(requireWebhookSecret)`), the same
  shape `users.routes.ts` uses, and for a sharper reason: if a second route under this
  mount were added without the guard there is no session layer behind it to catch the
  omission, which `/api/users` always has.
- **`src/users/` holds two routers as well, since 2026-11-24, and the split is the
    same one.** `agents.routes.ts` answers `GET /api/agents` — the id-and-name list the
    assignee dropdown is built from — and it reads the `user` table, so the folder is
    this one. But it is behind **`requireAuth` alone**, because assigning a ticket is an
    agent's job, while every route in `users.routes.ts` is admin-only. A route added to
    that file without thinking would inherit `requireAdmin` and leave the dropdown empty
    for exactly the people the feature is for. Its URL sits beside `/api/tickets`
    rather than under `/api/users`, which is the folder-versus-URL rule above read from
    the other end: the folder follows the table, the URL follows the caller.
- **`src/tickets/` holds two routers, and the split follows the door, not the file
    size.** `inbound-email.routes.ts` and `tickets.routes.ts` describe the same resource
    but sit behind different URLs and answer different questions at the door —
    "do you know the shared secret?" against "is there a session?". One
    `router.use` cannot ask both, so a single file would have to repeat a guard per
    route, and a route added later would inherit whichever one happened to be nearest.
    That is the trigger for a second file here: **two guards, not two hundred lines.**
    (This bullet read "`src/tickets/` is one file on purpose" until `GET /api/tickets`
    arrived on 2026-11-11.)
    Still no `create-ticket.ts`: `create-user.ts` earned its own file because
    `prisma/seed.ts` is a second caller, and nothing is a second caller here. Split the
    pure helpers (`stripSubjectPrefixes`, the duplicate-guard decision) out the day
    `server/` gets a test runner, because that is the day a test could aim at them
    without HTTP.
- **`index.ts` holds wiring, not routes:** middleware order, mounts, the error handler,
  `listen`. **Two handlers are left in it.** `/health` is **liveness** — it answers from
  the process alone, which is what `playwright.config.ts` polls before a run. `/ready` is
  **readiness** — it asks Postgres one question, so a process whose database has gone
  away stops claiming it can serve, and it is the healthcheck path the `server` service is given in the Railway
  dashboard (see `DEPLOYMENT.md`). It arrived with the deployment work on 2026-12-20, which this line said
  it belonged with; the E2E run is untouched because nothing polls it.
  `GET /` was removed on 2026-11-09: it answered a fixed string and nothing, in the app
  or in the suite, ever called it. **`GET /api/me` was removed on 2026-11-19** for a
  sharper version of the same reason: it was not unused, it was used *only by the specs*,
  so eight tests were proving a session guard on a route that existed for their benefit.
  They now ask `GET /api/tickets` — the first route an agent reaches behind `requireAuth`
  alone, which is what had to exist before this could go. The two specs that wanted the
  *identity* rather than the guard moved to Better Auth's own `GET /api/auth/get-session`
  instead: measured 2026-11-19, that route answers **200 with `null`** when there is no
  session, so it can say who you are but can never stand in for a refusal.
- **Imports only ever point downward, and right now nothing but this bullet says so.**
  `index.ts` may import a module; a module (`users/`) may import the shared files at
  `src/` root (`db.ts`, `auth.ts`, `require-*.ts`) and `core/`; those shared files may
  import neither a module nor `index.ts`, and **one module may not import another** —
  anything two modules need moves down to `src/` root or `core/`. Every import in
  `src/` already obeys all three; the point of writing it down is the day `tickets/`
  arrives and reaching into `users/create-user.ts` looks like the shortest path.
  The client enforces the same three with oxlint (**Where a new file goes** in
  [`../client/CLAUDE.md`](../client/CLAUDE.md)); this side cannot yet, because oxlint
  has no `import/no-restricted-paths` and the server's imports are all relative, so a
  glob cannot tell a sideways `../tickets/create-ticket.ts` from a legitimate
  `../generated/prisma/client.ts` — and with one module there is no second name to
  forbid. **Decided 2026-11-08, when `tickets/` arrived: the two expressible zones are
  spelled as `no-restricted-imports` overrides in `.oxlintrc.json`,** and the third stays
  prose. A Node `imports` alias was rejected — its targets must resolve *inside* the
  package and `core/` is deliberately a sibling outside `server/`, so the three-`../`
  import most likely to be mis-spelled could not be aliased at all: a repo-wide rewrite
  that leaves the riskiest spelling untouched.
  - Zone 1 names the module folders rather than globbing `./*/**`, because `db.ts`
    legitimately imports `./generated/prisma/client.ts`. It carries
    `excludeFiles: ["src/index.ts"]`, since `index.ts` importing a router *is* the
    wiring. Adding a module means adding its name here — the one maintenance cost.
  - Zone 2 stops a module importing `index.ts`.
  - **Zone 3 — one module may not import another — is still only this paragraph.** The
    glob that catches `../users/create-user.ts` from `src/tickets/` is `../*/**`, and
    `*` matches `..`, so it also catches the legitimate `../../../core/schemas/users.ts`
    (the client proved exactly this). The concrete temptation to resist is `tickets/`
    reaching for `users/create-user.ts`; the answer is to move what it needs down to
    `src/` root. Checked by hand with `grep -rn "\.\./users/" server/src/tickets/`.
- **The path prefix lives at the mount**, so `app.use("/api/users", usersRouter)` pairs
  with `router.get("/")`. A rename then touches one line instead of every route.
- **Guards go on the router when the whole resource shares them.** `users.routes.ts`
  calls `router.use(requireAuth, requireAdmin)` once rather than repeating the pair on
  each route: every route under `/api/users` is admin-only, and the mistake that ships
  is a new route added without the guards, not one that needed to opt out. Put them on
  the individual route only when they genuinely differ between routes.

## Authorization

### Two kinds of caller, two kinds of authentication

`requireAuth` asks **"is there a session?"** — a question a mail provider can never
answer, because it holds no cookie and never will. So `/api/webhooks/inbound-email` is
guarded by **`require-webhook-secret.ts`** instead, which asks the only question that
applies to a machine: *do you know the secret we share with it?* Same resource, different
question, different middleware — the same split as `requireAuth` versus `requireAdmin`.
Nobody should "fix" that route by adding `requireAuth`; it would refuse every delivery.

- **The secret is read at module load with a throw**, like `BETTER_AUTH_SECRET` in
  `auth.ts` and `DATABASE_URL` in `db.ts`. The reference project warns and keeps going,
  then answers 500 to every delivery — a deploy that forgot the variable looks healthy
  while silently dropping mail.
- **Header only (`x-webhook-secret`), never a query parameter.** The reference project
  also reads `?secret=`, which puts a credential into access logs, proxy logs and error
  reports. Nothing outside this repo calls the route yet, so header-only costs nothing —
  and it will not have to be undone: SendGrid's Inbound Parse cannot send a custom header
  at all, and the answer there is one of its security policies (ECDSA signature
  verification, or OAuth with an `Authorization: Bearer` token), not a query string.
- **Compared with `crypto.timingSafeEqual`**, after a length check because it throws on a
  length mismatch. Be honest about its worth against *timing*: **no test can tell it from
  `!==`**, and over a network jitter swamps the difference. It is four lines and the right
  habit there.
  Its *correctness*, though, is now guarded, and it was not until 2026-11-10. Every wrong
  secret any spec sent was a different length, so the length comparison short-circuited
  and the byte comparison never ran once in the whole suite — measured: replacing it with
  `timingSafeEqual(providedSecret, providedSecret)`, which accepts any secret of the right
  length, left 21 of 22 specs green. *"is 401 for a wrong secret of exactly the same
  length"* is
  the one that fails, and it is the only reason that hole is closed.
- **A duplicated header is not an array.** Node joins repeated values with `", "` (only
  `set-cookie` is ever an array), so `typeof header !== "string"` catches the header
  being **absent**, and a doubled header is refused on length. The comment here claimed
  the opposite until 2026-11-10; both paths now have a spec.
- **A refusal is logged, the value sent is not.** Without any log, a caller can guess at
  this secret indefinitely and nothing on our side would show it had happened — there is
  no rate limit in front of it either.

- Two separate guards, mounted in that order: `requireAuth` (is there a session? no → **401**)
  then `requireAdmin` (is the role `admin`? no → **403**). Authentication and authorization
  are different questions, so they get different middleware and different status codes —
  401 tells a client to sign in, which would never fix an agent hitting an admin route.
- `requireAdmin` reads `res.locals.session` and therefore **only works mounted after
  `requireAuth`**. `require-auth.ts` augments `Express.Locals` so that session is typed
  (without it every `res.locals.session` is `any`).
  - **A route handler reads `res.locals.session` since 2026-11-27, and the trigger that
    predicted it named the right thing.** This bullet said `requireAdmin` was its only
    reader in the whole server, and that the first endpoint needing to know *who* is
    calling — "a ticket assigned to *me*, **a reply attributed to its author**" — would
    read it from there and must never take the caller's identity from a request body or
    a query parameter. `POST /api/tickets/:id/replies` is that endpoint, and it is the
    second half of the prediction that arrived. Worth recording because this file keeps
    several pre-registered triggers that named the *wrong* rule; this one did not.
    The prohibition is unchanged and is now pinned rather than merely stated:
    `tickets-api-replies.spec.ts`'s *"ignores an authorId and a senderType sent in the
    body"* posts the admin's real id as an agent and asserts the reply still belongs to
    the caller.
- **Endpoints returning user data always `select` an allow-list of fields.** A bare
  `findMany()` ships every column the table happens to have, including whatever the next
  migration adds. That list is **one constant per *answer shape*** — not one per resource. For `/api/users`
  that is a single exported constant, `PUBLIC_USER_FIELDS` in `users/create-user.ts`,
  which all four verbs import, so a column added to it reaches every answer at once:
  GET, POST, PATCH and DELETE all answer one user in the same shape, and two hand-kept
  copies of that list would drift. **The `user` table has a second shape since
  2026-11-24** — `ASSIGNABLE_AGENT_FIELDS` in `users/agents.routes.ts`, two columns,
  because that answer is the only user data the app shows a caller who is not an admin.
  Tickets have **four** (this line said "two" until `GET /api/tickets/:id` arrived on
  2026-11-22, and "three" until the thread arrived on 2026-11-27): the list, the
  webhook's answer, the detail — which `PATCH` shares rather than adding one of its own
  — and `REPLY_FIELDS`, which **both** reply routes share the same way. That fourth is
  the shape `ticket-fields.ts` warns about twice, because it inherits none of the three
  key-set specs; what stands in front of it is `ALLOWED_REPLY_FIELDS` in
  `e2e/support/tickets.ts` and `tickets-api-replies.spec.ts`. It is also the first here
  that is not a ticket, so there was no existing array it could be held to.
  See **Tickets (the list)**, **Tickets (the detail)** and **Tickets (replies)**. `deletedAt` is in the list because the
  roster deliberately returns deleted rows, so the client can tell which ones they are.
  Nobody writes a `select` of their own; the two that existed were hand-kept
  copies until 2026-10-22, with a comment claiming they were shared. A plain object is
  enough, no `as const` or `satisfies`: Prisma still narrows the result type from it,
  so reading a field that was not selected is a type error.
  The `e2e/users-api*.spec.ts` files assert the exact key set on every row of every
  answer, which is the check that survives someone reintroducing a second copy.

## Creating accounts

- **`src/users/create-user.ts` owns the rows, and `prisma/seed.ts` calls it too.**
  An account is a `user` row *plus* a credential `account` row, and the two have to
  agree on
  `providerId: "credential"`, on `accountId` being the user's own id, and on the hasher.
  **That provider id is an exported const, `CREDENTIAL_PROVIDER_ID`**, since
  2026-10-23: it was a literal while this file was its only writer, but `update-user.ts`
  now *reads* account rows by it, and a reader and a writer disagreeing on that string
  does not throw — the filter matches nothing, `updateMany` answers `count: 0`, and a
  perfectly healthy row answers 500.
  Get any of those wrong and the account is created successfully and can simply never
  sign in — a failure with no error attached. One function means the seed and the
  endpoint cannot drift into that quietly.
- **Hash through `await auth.$context` → `ctx.password.hash`**, not the exported
  `hashPassword` from `better-auth/crypto`. They are the same function today, but
  sign-in verifies with whatever `emailAndPassword.password.hash` resolves to, so the
  config-aware one is the only one that stays correct if that is ever customised.
- **The email is lowercased by the schema, and that is correctness.** `/sign-in/email`
  looks a user up by `email.toLowerCase()`, and `@@unique([email])` compares bytes — so
  an address stored with a capital belongs to an account nobody can sign in to, sitting
  beside the lowercase one instead of being rejected as a duplicate.
- **Both rows go in one `$transaction`.** A user row whose account row never landed
  occupies the address, cannot sign in, and cannot be created again, because the retry
  answers 409 forever.
- **`role` is never read from the request body.** It is a literal in the handler. zod
  strips keys it doesn't know, so a body asking for `role: "admin"` is ignored rather
  than refused — `e2e/users-api.spec.ts` pins that the answer comes back as `agent`.
- **Duplicate address: catch Prisma `P2002`, don't pre-check.** A `findUnique` first is
  not race-proof, so it buys a round-trip and no correctness — and it makes the catch
  look unreachable, which is how the catch ends up untested and then wrong.
- **The validation schema lives in `core/schemas/users.ts`, shared with the client.**
  `users.routes.ts` and `prisma/seed.ts` both import it, and so does
  `client/src/features/users/components/CreateUserForm.tsx` — one definition,
  three readers.
  It was duplicated until 2026-10-22 on the belief that sharing was impossible here.
  That was half right: Node refuses to strip types **under `node_modules`**, which is
  exactly where npm symlinks a *workspace package* — but `core/` is a plain folder
  imported by relative path, so the restriction never applies. See the root
  `CLAUDE.md` → **Shared code (`core/`)** for the wiring that keeps it honest.

## Editing accounts

- **`PATCH /api/users/:id` takes the whole editable profile.** `name` and `email` are
  required, `password` is the only optional field. That is what the form sends, because
  the form is prefilled with the row and therefore always has both. The verb is still
  `PATCH` rather than `PUT` because the body never describes the whole resource: `role`
  and `id` are not editable here and no body can set them.
- **A blank password means "leave it alone", and that has to travel as an absent
  field.** `updateUserSchema` turns `""` into `undefined`, which `JSON.stringify` then
  drops, so the body carries no `password` key at all. The reason is hashing: the server
  hashes whatever it is given and a second hash of the same string is a different hash,
  so "no change" cannot be expressed as "the same value sent again". A body carrying
  `password: ""` would be a request to change the password *to* the empty string.
  - The order inside that schema is load-bearing: `.transform()` first, then `.refine()`
    for the 8-character rule. A `.min(8)` written in front of the transform sees the raw
    `""` and rejects the blank field — the exact opposite of the intent.
    `users-api-edit.spec.ts` pins both halves: a blank body succeeds and leaves the old
    password working, a 7-character one is a 400.
- **`src/users/update-user.ts` owns the write**, and it is not a mirror of
  `create-user.ts`: the two rows are not written together, because the profile always
  changes and the password usually does not. The hash is computed **outside** the
  transaction — Argon2 is deliberately slow and nothing in the transaction depends on
  it, so hashing inside would hold a connection and the row's lock open for no reason.
- **The credential row is updated with `updateMany`, and the count is checked.**
  `account` has no unique index on `(userId, providerId)`, so `update` cannot find the
  row by that pair. `updateMany` then answers `0` instead of throwing when nothing
  matched — so without the `count === 0` throw, a user with no credential account would
  get a `200` saying the password was changed when nothing was written. Throwing rolls
  the profile update back too, which is right: the caller asked for one change.
- **Missing row: catch Prisma `P2025`, don't pre-check** — same reasoning as `P2002` for
  a duplicate address. `user.update` is the only call in that transaction that can
  raise `P2025` — the account write beside it is an `updateMany`, which answers
  `count: 0` instead of throwing. Since 2026-10-25 its `where` also carries
  `deletedAt: null`, so `P2025` means "no such row **or** it is deleted"; both answer
  404, because a deleted user is not editable either.
- **Changing a password does not end that user's sessions.** Better Auth's sessions are
  rows keyed by token, not by the password hash, so someone already signed in stays
  signed in. Deliberate for now — see the Known gaps table in the root `CLAUDE.md`.

## Deleting accounts

- **It is a soft delete.** `DELETE /api/users/:id` stamps `User.deletedAt` and leaves
  the row. The roster goes on listing it — muted and badged on the client — because
  that is what later explains why its address still answers 409 to a create.
  `@@unique([email])` is deliberately left whole rather than made partial.
- **The rules live in the `WHERE`, not in a read before it.**
  `where: { id, role: { not: "admin" }, deletedAt: null }` — Prisma allows extra
  non-unique filters beside a unique one, so the database enforces "never an admin"
  and "don't re-stamp an existing timestamp" in one statement. `P2025` then triggers a
  single *diagnostic* read that only chooses between 404, `admin_not_deletable` and
  already-deleted. Same reasoning as `P2002` for a duplicate address: a check before
  the write cannot close the gap between itself and the write.
- **Deleting is idempotent and keeps the first timestamp.** A second DELETE answers 200
  with the row unchanged; the deletion that happened is the one recorded.
- **Wiping the user's sessions is part of the contract, not a side effect.** It is in
  the same transaction as the flag, because a user marked deleted whose sessions
  survived is the exact state the feature exists to prevent. A second sweep runs after
  the commit to narrow the race below. Raw `session.deleteMany` rather than Better
  Auth's `internalAdapter.deleteUserSessions`, so it can share the transaction — only
  safe because `cookieCache` is off.
  - No test can tell those two wipes apart; removing either alone leaves the suite
    green, and only removing both turns it red. That is written in the file so neither
    reads as dead code.
- **Their tickets are handed back to the shared pool, in the same transaction**
  (2026-11-29) — `ticket.updateMany({ where: { assignedToId: id }, data: { assignedToId: null } })`.
  This is the one place the course's reference project is ahead of this repo and the
  argument it wins on is the product's, not the schema's: `GET /api/agents` hides a
  deleted account, so a ticket left pointing at one still reads *assigned* on screen
  while the person is gone — and a ticket that looks handled is a ticket nobody picks
  up. Losing "who used to hold it" is the cheaper half of that trade, and nothing
  recorded it anyway.
  - **It sits after the `user.update`, not beside it**, because that write is the guard:
    an admin, a missing row and an already-deleted row all raise `P2025` there, and none
    of them may clear a column. The reference project runs it outside any transaction,
    which it can because that route has none.
  - **It closed half of a recorded leak rather than only adding behaviour.**
    `TICKET_DETAIL_FIELDS` selects `assignedTo` with no `deletedAt` filter, so a
    soft-deleted agent's name used to reach any agent through a ticket. No ticket can
    point at one now, so that half is gone — and the Known-gaps remedy that said *not*
    to filter the relation lost the reason it gave, which was that the dropdown needed
    the name. The reply thread's author is the half that remains, and it cannot be fixed
    this way: a reply has to survive its author leaving.
  - **What it made unreachable on the client:** the assignee dropdown used to add a
    missing person back so the trigger would not sit blank, and nothing can produce that
    state now — the write refuses a deleted assignee and this clears the column. That
    function and its test are gone.
- **Signing back in is refused separately, in `auth.ts`.** A soft delete leaves the
  `user` row and its credential `account` row untouched, so the password still verifies
  — without this, deleting someone only logs them out until they type it again. This is
  the layer the course's reference project omits, which leaves its deleted users able
  to sign in and then 401 on everything.
  - `hooks.before` on `/sign-in/email` throws the *same* error a wrong password throws
    (`APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD)`), so
    nobody can learn from outside whether an address belongs to a deleted account or to
    none at all. `users-api-delete.spec.ts` asserts the two bodies are *equal*.
  - `databaseHooks.session.create.before` returning `false` is the backstop, since
    `hooks.before` is shaped around one route's body. On its own it answers 401
    `FAILED_TO_CREATE_SESSION` — a message `LoginPage` prints verbatim — which is why
    it is second and not first.
- **`requireAuth` also 401s a session whose user is deleted**, for the race where a
  sign-in lands between the hook's read and the delete's commit. It does **not** cover
  `/api/auth/*`, which `index.ts` mounts above it — see the Known gaps table in the
  root `CLAUDE.md`.
- **`deletedAt` must be declared in `user.additionalFields`** or it never reaches
  `session.user`: Better Auth builds that object from the fields it knows about.
  Removing the declaration is a `tsc` error in `require-auth.ts`, which is the proof.
- **`PATCH` refuses a deleted user with 404**, via `deletedAt: null` in its own `where`.
  Deliberate even though the roster still shows the row: visible is not editable.
- **The seed revives a soft-deleted row** rather than skipping it. Its "already exists"
  check is by address, so skipping would report that about an account nobody can sign
  in to — and with no restore in the product, re-seeding would be the only way out and
  it would not work. A restore living in a script an admin runs is a different thing
  from a button.

## Tickets (inbound email)

- **A ticket is only ever created by `POST /api/webhooks/inbound-email`.** There is no
  `POST /api/tickets`, and that is the reference project's design rather than something
  missing: a ticket *is* an email, so the ingestion point is the only writer. The
  planning docs promised a manual create form as a stand-in; the reference code never
  built one, and `_resources/project/implementation-plan.md` now says so.
- **The request body is `multipart/form-data` with SendGrid's own field names**
  (2026-12-13) — `from` carries the display name and the address together, and the two
  bodies arrive as `text` and `html`. It was plain JSON (`from`, `fromName`, `subject`,
  `body`, `bodyHtml?`) until then, and this bullet said a real provider would mean
  *"adding a parser in front of this schema — not changing it"*. That is exactly what
  happened: `src/tickets/sendgrid-inbound.ts` normalises one delivery into the shape
  `inboundEmailSchema` validates, and the schema is untouched. It refuses nothing —
  every field comes out a string, so the schema stays the one place that answers `400`.
  `express.json()` leaves multipart unread for this router's parser, so the mount still
  has no ordering constraint of the Better Auth handler's kind. A JSON body carrying the
  same field names still makes a ticket, since nothing refuses the content type.
  - **`multer` parses it, and every bound this request has is written at that call.**
    `express.json()`'s 100 KiB ceiling does not reach a different content type, and
    multer's own defaults are `Infinity` for `fileSize`, `files` and `parts` — which is
    a thirty-megabyte delivery held in memory on the one thread the server has.
    **Every** error from it is answered as `invalid_body`, not only a `MulterError`: a
    body cut short or sent with no boundary arrives as a plain `Error`, and testing the
    class let both through to the error handler's `500`. Measured through the route:
    those two, a 1.1 MB field and a 31 MB attachment each answer `400`.
  - **Attachments are read to the end and dropped**, by a storage engine that resumes
    the stream and keeps nothing. No column, no disk and no bucket holds one, so
    buffering them could only exhaust memory. A delivery carrying attachments is still a
    ticket; what it loses is the files.
  - **An HTML-only delivery is still a ticket**, and that is what `htmlToText` in
    `sanitize-body-html.ts` exists for. A mail written in a formatting client carries no
    `text` part, while `inboundEmailSchema` requires a non-empty `body` — so the words
    are read out of the **sanitised** HTML, with a newline after each block element, or
    `<p>a</p><p>b</p>` comes back as `ab`. Without it such a delivery is a `400`, which a
    provider retries and then drops. Measured against a probe server: parsing a body full
    of remote `src`/`href`/`poster` makes **zero** outbound requests, the same property
    `sanitizeBodyHtml` was measured for.
    **HTML over `BODY_HTML_MAX_LENGTH` is never parsed for it**, and that check has to be
    in `toInboundEmail` because the fallback runs *before* the schema's `.max()`. Without
    it, 98 KiB of nested `<div>`s with no `text` part held the server for 12.9 seconds and
    then answered `500`; with it, `400` in 2ms.
  - **A `text` part holding only whitespace is still the message.** The HTML fallback
    runs only when it produces text of its own, so one space stays one space — the rule
    this route already follows by neither trimming nor capping `body`, and what three
    summary specs go red for when it is broken.
  - **An `html` field sent empty is the same delivery as one carrying no `html` field**,
    because multipart cannot tell the two apart. Both leave `bodyHtml` and
    `bodyHtmlSanitized` null, which is the invariant a consumer's
    `if (bodyHtmlSanitized === null)` branch assumes. The spec that used to assert `""`
    in both columns asserts that pairing now.
- **Three fields are absent from the schema on purpose, and zod strips rather than
  refuses them.** A body asking for `status: "closed"`, a `category` or an
  `assignedToId` gets a **new**, uncategorised, unassigned ticket instead of a 400 — the
  same decision `POST /api/users` makes about `role`, and
  `webhook-inbound-email.spec.ts` pins it. **That word was "open" until 2026-12-08**,
  when the column default became `new`: a delivery owes two model calls before anybody
  sees it. `status` comes from the column default;
  assignment is its own endpoint; and **`category` is filled by the classifier this
  route now starts after it has answered** — see **Tickets (classifying)**, which is
  why a body asking for one is still stripped rather than honoured.
- **`body` is neither trimmed nor capped.** Trimming would edit the customer's message.
  The reference project caps it at 1000 characters later in its build, which turns any
  real support email into a flat 400 — and once a provider is posting, a 400 means
  retried and then dropped. A spec sends 5000 characters to hold that open.
- **`from` is lowercased, which the reference project does not do.** The duplicate guard
  below compares `senderEmail` as bytes — only the subject comparison is
  case-insensitive — so the same person writing from two capitalisations would otherwise
  be two senders and the guard would miss. Same reasoning as `createUserSchema`, one
  notch weaker because nothing here signs in.
- **The duplicate guard is threading since 2026-11-27.** When it matches it answers
  `200` with the ticket that already exists *and* appends the follow-up to that ticket's
  thread as a `customer` reply, with no author — a customer never signs in, so there is
  no `user` row to point at. **It was a guard rather than threading until then**: a match
  answered 200 and wrote nothing at all, because there was no `Reply` model, so the
  follow-up's body was lost. That was a recorded gap rather than intended behaviour, and
  closing it is why this unit's `Reply` model is two-sided.
  - **The 200-and-same-ticket answer did not change**, which is deliberate: a provider is
    told the delivery landed and which ticket it joined, and the reply's own id has no
    caller. Keeping the shape also means no fifth answer shape, so the webhook's existing
    key-set spec still guards this branch — and `webhook-inbound-email-threading.spec.ts`
    now asserts that key set on the **200** path too, which nothing did before.
  - **Only the plain-text part is stored; `bodyHtml` is dropped on the floor here.**
    `Reply` carries no HTML columns, so a follow-up loses its formatting — a Known-gaps
    row in the root `CLAUDE.md`, with the honest cost named there: the *same sender's*
    first message renders as HTML and their second as plain text in one conversation.
    Storing the raw part in a column nothing may render would be worse, because an unread
    raw column is how "only the derived one may be read" gets forgotten.
  - **`ticketId` goes in as a scalar rather than through `connect`**, unlike the
    agent-side POST in `tickets.routes.ts`: the ticket was read a line earlier, there is
    no rule to put in a `WHERE`, and `connect` would introduce a `P2025` this handler has
    no try/catch for — which the "no try/catch in the handler" note below depends on
    staying true.
  - **It fires only when the subject claims to be a reply** (`Re:` / `Fwd:`, stacked or
    lower-cased). The reference project matches *any* subject, so two unrelated emails a
    customer happens to title "Help" collapse into one ticket and the second body
    vanishes. Creating one ticket too many is a mistake somebody can see and fix;
    swallowing a customer's message is not. The spec that holds this is
    *"the same subject twice without a reply prefix is two tickets"* — widen the
    condition and it is the only one that fails.
  - **The subject is stored stripped**, so a reply's `Re: ` never becomes part of the
    ticket's name — and stored a second time, lower-cased, as `subjectNormalized`.
  - **The match is plain equality against `subjectNormalized`, and that is a security
    boundary.** It used to compare `subject` with Prisma's `mode: "insensitive"`, which
    compiles to SQL `ILIKE` on Postgres and leaves `%` and `_` as live wildcards: a
    caller holding the secret could send `Re: %` and get back any open ticket of any
    address, body included. Confirmed against a running server on 2026-11-09, fixed on
    2026-11-10. Prisma parameterises the value, so this was never SQL injection — it was
    **pattern** injection, which parameterising does not touch.
    - **This bullet read "Never reach for `mode: "insensitive"` on caller input again"
      until 2026-11-19, and `?search=` broke it deliberately.** Saying so here rather
      than quietly narrowing it, because a rule that gets re-worded the first time it is
      inconvenient is worth less than one that records what changed its mind.
      What was actually wrong with the old wording is that it named the *tool* when the
      fault was in two other things. `Re: %` was a **read primitive across a trust
      boundary**: the caller held only a shared secret, the comparison was an identity
      check that had to be exact, and an unescaped `%` turned it into "show me any open
      ticket". **The rule that survives all of that** is the one `?search=` obeys:
      never put caller input where a SQL pattern is expected **without escaping the
      LIKE wildcards**, and never use a pattern match at all where the question is
      "is this the same row?". A search box is the opposite case: the question is
      genuinely "does this contain that".
      - The first version of this rewrite added *"and the caller is a signed-in agent
        who may already read every row the filter could reveal"*. That clause is a
        **trust claim, not a rule**, and it is one `searchFilter` edit away from being
        false — search a column `TICKET_LIST_FIELDS` refuses to return and the filter
        becomes a read primitive over a value the caller cannot otherwise see. Flagged
        by the Standards reviewer on 2026-11-19. What the caller may already read is
        context for *how bad* a slip would be, never permission to skip the escaping,
        so the rule above does not lean on it. The row in the root `CLAUDE.md`'s Known
        gaps — the one about three lists that must stay subsets of each other — is
        where that risk is tracked. See **Tickets (filtering)** for
      `escapeLike`, which is the half that makes it safe, and note that normalising on
      write is still the better answer wherever it is available: it is why
      `subjectNormalized` exists and that column is untouched by this.
  - The guard also requires a **non-terminal** status, so a reply to a resolved or
    closed ticket creates a new one. **It read `status: "open"` until 2026-12-08**, when
    `new` and `processing` arrived in front of `open`: left alone, a follow-up landing in
    the two-to-six seconds the auto-resolve worker takes would have become a *second
    ticket* about the same conversation, which is the thing `subjectNormalized` exists to
    prevent, arriving through a race rather than through a subject. It is
    `THREADABLE_STATUSES` in the route now. The wrinkle that buys: a follow-up joining a
    ticket mid-decision is not in the prompt the worker already sent, so the answer can
    resolve a thread whose last message it never read — visible on the thread and
    reopenable from the Status dropdown, which is the cheaper half of the trade. **That branch has a test since 2026-11-27**, in
    `webhook-inbound-email-threading.spec.ts`: it resolves the ticket over
    `PATCH /api/tickets/:id`, posts the `Re:` follow-up, and asserts a *second* ticket id
    **and** that the first ticket's thread is still empty. Both halves are needed — a
    guard that matched anyway and wrote a reply to the resolved ticket would pass the
    first assertion alone.
    It had no test for two years' worth of reasons recorded here and then one real one:
    nothing could resolve a ticket, because no `PATCH` took a status and these specs
    reach the database only over HTTP. The status half of that route landed 2026-11-26,
    and this unit changed the branch itself, so leaving it unasserted stopped being
    affordable. It was one of the three the root `CLAUDE.md` tracked as *"specs this unit
    made possible and did not write"*.
- **`bodyHtml` is sanitised on write, into a second column** (2026-11-21), and the two
  columns are the decision rather than the library. `bodyHtml` keeps exactly what
  arrived; `bodyHtmlSanitized` is what `src/tickets/sanitize-body-html.ts` derives from
  it with DOMPurify, and **it is the only one any later consumer may read** — the detail
  page, a digest, an AI prompt. The raw column may be rendered nowhere; the webhook's
  own answer echoes it back to the caller that just sent it, which adds no reach and is
  what lets a spec prove it was not sanitised in place.
  - **The reference project does the opposite half**: `DOMPurify.sanitize()` inside the
    component's `dangerouslySetInnerHTML` (`ed22c0f`), client-side only. That works and
    is one line, but it makes safety a thing every future consumer has to remember.
    Writing a derived column makes "forgot to sanitise" unavailable instead. The render
    half is still worth having on top and lands with the detail page — this is defence
    in depth, not a replacement.
  - **DOMPurify needs a DOM on the server, so `jsdom` is now in the server's runtime
    path** rather than only in the client's test tooling. **Keep jsdom current and do not
    swap it for `happy-dom`** — the reasons are DOMPurify's own and are quoted in
    `sanitize-body-html.ts` beside the import they constrain, rather than copied here.
    The high `undici` advisories underneath jsdom are not reachable: measured against a
    probe server on 2026-11-21, sanitising payloads full of remote `src`/`href`/`@import`
    produced zero outbound requests.
  - **The defaults are used as they come**, no hand-written `ALLOWED_TAGS`. The library's
    allow-list has been attacked for a decade; a narrower list invented here would be one
    this project has no evidence for and would have to maintain.
    **One `FORBID_TAGS` list sits on top of them since 2026-11-22, and it is not about
    running code.** `<form>` and `<input>` execute nothing, so the defaults keep them —
    correctly, by their own lights — and the detail page then renders a stranger's email
    as a working credential prompt inside the authenticated portal, on the app's own URL.
    Measured through both passes: the payload came out byte-identical. The list is
    `FORBIDDEN_BODY_HTML_TAGS` in `core/sanitize-html.ts` rather than here, because the
    render pass in `client/.../TicketBody.tsx` must forbid exactly the same tags; that
    file carries the measurement, why the list is wider than the five tags that can
    collect a value, and what it deliberately does not cover (remote subresources, hidden
    text, and prose — a CSP is the complete answer and has nowhere to live yet).
    **Specs hold both directions in both passes.** Four in
    `webhook-inbound-email.spec.ts`: a `<script>`, an `onerror` and a `javascript:` URL
    are gone from the derived column while the raw one keeps them, and ordinary markup
    (`<b>`, a real `href`) survives — that last one is what fails if somebody "hardens"
    it into stripping everything. `tickets-api-detail.spec.ts` adds the form case on the
    write side and `TicketBody.test.tsx` the same case on the render side; those two are
    deliberately not one test, because a row stored before the list existed reaches the
    component having never met the write pass.
    **The two directions overlap rather than partitioning the specs, and this line said
    otherwise until it was re-measured:** skipping the sanitiser turns exactly the three
    dangerous specs red, while `ALLOWED_TAGS: []` turns **four** red — the ordinary-markup
    one, both of the first two, and the plain `<p>hello</p>` assertion in the describe
    above. The `javascript:` one stays green under it.
    **What the defaults drop that a reader will not expect:** `<style>` blocks and
    `<head>`. Tables, lists, links, images and inline `style` attributes survive, so a
    mail's own stylesheet is gone by the time the detail page reads this column — that is
    typography for the page to solve, not a sanitiser setting to loosen into
    `ADD_TAGS: ["style"]`.
  - **It is the slow part of the request, and the cap on `bodyHtml` is why.**
    `sanitizeBodyHtml` parses and re-serialises synchronously on the one thread the server
    has, so its cost is time every other caller waits. Found by `security-reviewer` on
    2026-11-21 as a DoS this work introduced: before it, the handler did a bounded insert.
    **The cost tracks nesting depth, not length** — measured, 6000 flat `<p>` paragraphs
    (375 KiB) sanitise in 66ms while 2000 nested `<div>`s (9.8 KiB) take 96ms and 4000
    throw `RangeError` out of parse5 after 463ms. So `BODY_HTML_MAX_LENGTH` (64 KiB) is a
    **ceiling on the worst case, not a fix for it**: no length that allows ordinary mail
    can make the pathological shape fast. What bounds it properly is the rate limit the
    root `CLAUDE.md` already owes this route, and the measurements plus the rejected
    alternative (a hand-written depth check) are in the constant's own comment.
  - **The allow-list constant is `WEBHOOK_ANSWER_FIELDS`**, renamed from
    `PUBLIC_TICKET_FIELDS` on 2026-11-21: it selects the raw `bodyHtml`, which may be
    rendered nowhere, and "public" reads as an invitation to reuse it for an answer it was
    not written for.
  - **The rule that only the derived column may be read is a convention, not an
    enforcement**, and the module's comment claimed otherwise until it was measured. What
    refuses a slip is one key-set spec per answer shape, and the detail route got its own
    on 2026-11-22 (`tickets-api-detail.spec.ts`, which asserts the sorted key set *and*
    has a test named for the column). The convention is still the only thing covering a
    shape nobody has written a spec for.
  - **Rows written before this hold `null`** in the derived column and no backfill was
    written: the dev database is disposable (`db:reseed:tickets`) and the test database
    truncates per run. A real deployment needs one.
  - **What it does not address: prompt injection.** `<div style="display:none">ignore
    previous instructions…</div>` is valid, inert markup that survives any HTML
    sanitiser and a human reader, and Phase 5 feeds this text to a model. Tracked in the
    root `CLAUDE.md`'s Known gaps, not solved here.
- **No `messageId` column.** It would make a retried delivery idempotent and would be
  the basis for real RFC 5322 threading, but nothing sends a message id to this endpoint
  today, so it would be a column nothing fills. It lands with the mail provider, which
  is when `Message-ID` / `In-Reply-To` / `References` start arriving.
- **No try/catch in the handler.** `ticket` carries no unique constraint and the body
  carries no foreign key, so there is no Prisma error worth a different status code, and
  Express 5 forwards a rejection on its own.
- **`WEBHOOK_ANSWER_FIELDS` is the allow-list the *webhook's* answers select** — it was
  "every answer" until `GET /api/tickets` arrived with its own, narrower one. `updatedAt`
  and `subjectNormalized` are left out of it deliberately: keeping a real column outside
  the list is what gives the specs' sorted-key-set assertion teeth. Drop the `select` and
  that assertion goes red.

## Tickets (the list)

- **`GET /api/tickets` is guarded by `requireAuth` alone** — the first route in the app
  with no second guard behind it. `/api/users` is admin-only because managing accounts
  is an admin's job; working tickets is what an agent is *for*
  (`_resources/project/mvp.md`), and an admin can do everything an agent can. The guard
  is on the router, the shape `users.routes.ts` uses, and `requireAdmin` is deliberately
  not imported in that file so nobody adds it by accepting an autocomplete suggestion.
  `tickets-api.spec.ts` pins it: an agent session gets the list.
- **An absent `?status=` is not "no filter" — it is the three statuses a person works
  with** (2026-12-08). The `where` reads `status: status ?? { in: [...HUMAN_TICKET_STATUSES] }`,
  so `new` and `processing` never appear on this list, and the schema refuses them as a
  value, which is what makes the hiding complete rather than a default somebody can
  override. The reasoning is the product's: a ticket the auto-resolve worker is still
  deciding about has no category yet, no answer yet, and may be resolved without a person
  seeing it, so it is on nobody's queue. **The cost is named on `Ticket.status` in
  `schema.prisma`** — a worker that never finishes leaves a row this list cannot show,
  and what answers that is the worker stamping `open` on its last attempt, not a filter
  here. Note the asymmetry it creates with `count()`: both read the same named `where`,
  so the footer and the rows still describe one set.
- **It has its own allow-list, `TICKET_LIST_FIELDS`, and the narrowing is the point.**
  Seven fields; `body`, `bodyHtml` and `assignedToId` are out. Two rules decide it:
  a field earns its place by having a **reader**, not by having a column (`id` is drawn
  nowhere and stays, because the row's React key reads it); and the costs of guessing
  wrong are not symmetric — too narrow fails `tsc` on the client immediately, too wide
  ships a column to every browser with nothing ever complaining. `bodyHtml` is stored
  unsanitised (Known gaps, root `CLAUDE.md`), so one fewer consumer is strictly better.
- **All three ticket allow-lists live in `src/tickets/ticket-fields.ts`** since
  2026-11-22, when `GET /api/tickets/:id` arrived — and **the trigger this bullet
  registered in advance turned out to name the wrong rule.** It said to move them on
  "a genuine second reader across files", and that has still not happened:
  `TICKET_LIST_FIELDS` and `TICKET_DETAIL_FIELDS` are imported only by
  `tickets.routes.ts`, `WEBHOOK_ANSWER_FIELDS` only by `inbound-email.routes.ts`, so
  every constant has exactly one importer and by that rule each one belongs in the
  file that reads it. Recorded rather than quietly reworded, because a pre-registered
  trigger that names the wrong rule is worth more as evidence than as a tidy line.
  **What actually earns the file is weaker, and is the real reason:** the three are
  *compared*. They differ by exactly the column that may not travel (`bodyHtml`), which
  is legible only side by side, and one file answers "which columns may leave this
  server" without reading three routers. That is legibility, not enforcement — a wrong
  field here passes `tsc`, oxlint and Prisma alike.
  **No spec imports any of them**, which is unchanged and is the half that can refuse a
  mistake: `e2e/support/tickets.ts` hand-writes the field array its specs assert, so
  reading the wrong constant goes red — a spec importing the value under test could not
  notice the server reading the wrong one. **All three shapes now have one**:
  `tickets-api.spec.ts` for the list, `webhook-inbound-email.spec.ts` for the webhook,
  and `tickets-api-detail.spec.ts` for the detail since 2026-11-22. A *fourth* shape
  added here inherits none of that — it has nothing in front of it until somebody writes
  its own array.
- **`?sortBy=` and `?sortOrder=` are the app's first query parameters** (2026-11-13),
  joined by `?search=`, `?status=` and `?category=` on 2026-11-19 — see
  **Tickets (filtering)** below — and by `?page=` on 2026-11-21, see
  **Pagination (both lists)**. The order is still the server's: the client names a column
  and a direction, never an arrangement of rows. Two places deciding one order is how
  they come to disagree, and **since the list is paginated the argument is no longer
  hypothetical**: a client sorting what it was sent would be sorting ten rows out of
  forty and calling the result sorted.
  - **The allow-list lives in `core/schemas/tickets.ts`, and what both workspaces share
    is the schema, not the array.** `ticketListQuerySchema` is exported and has a reader
    on each side — the server `safeParse`s `req.query` with it, the client parses the
    URL's search params with it before building a request — which is what earns the file
    its place in `core/`, unlike `TicketStatus` / `TicketCategory` with one reader per
    side. `TICKET_SORT_FIELDS` itself is **not** exported: its only reader is the
    `z.enum` beside it, and `TicketSortField` is the half that travels (to `ORDER_BY`
    here). Export the array the day something outside that file needs the list as a
    value — a filter dropdown built from it is the likely one.
  - **A value outside the allow-list is `400 invalid_query`, not a silent default.**
    Same shape a body gets: zod refuses a value outside an enum and the route answers a
    code. Defaulting quietly would let a client ship `?sortBy=createdat` and read a list
    that looks right for months.
  - **`ORDER_BY` is a `Record<TicketSortField, …>` of one small function per column**,
    not `{ [sortBy]: sortOrder }`. A computed key type-checks against anything, so a
    field added to the schema and forgotten here would reach Prisma as a key the model
    does not have. Measured 2026-11-13: adding a sixth member gives
    `TS2741: Property 'senderEmail' is missing`, which names the member. Removing
    `as const` from the array does **not** fail at `z.enum` (zod's parameter is
    `const T extends readonly string[]`, which `string[]` satisfies) nor at the `Record`
    declaration — it fails at `ORDER_BY[sortBy](…)` with
    `TS2722: Cannot invoke an object which is possibly 'undefined'`, and only because
    `noUncheckedIndexedAccess` is on.
  - **`id` descending is a second sort key on every answer.** `status` and `category`
    hold three values each, so sorting by them leaves large groups whose internal order
    Postgres never promises — the same request can answer the same rows in a different
    order twice. That was a deliberate change to this endpoint's contract; the comment in
    `e2e/tickets-api.spec.ts` that warned against making it was updated in the same commit.
  - **`category` sorts `nulls: "last"` both ways.** Postgres puts nulls last on ASC and
    first on DESC, so the default would open a descending category sort with every
    ticket nobody has classified — which reads as a fault, not a sort.
  - **A native Postgres enum sorts in the order its members are declared**, not
    alphabetically, so `status asc` reads `open → resolved → closed`. That happens to be
    the workflow order; it is not something the route arranges.
  - **`status` and `category` sort order became provable on 2026-11-26 and is still not
    proven.** The two specs for those columns assert only that the column is *accepted*,
    because the webhook was the only way to create a ticket and it always writes `open`
    with no category — so the test database held no `resolved` ticket and no categorised
    one. The status *and* category halves of `PATCH /api/tickets/:id` landed that day, so
    a spec can now make three tickets in three states, narrow to them with
    `?search=<token>` and read the order back. It was left out to keep that unit to what
    was asked for.
  - **The trigger that said this is worth keeping, because it named the wrong endpoint
    twice.** It first read "it becomes assertable with `PATCH /api/tickets/:id`"; that
    route arrived on 2026-11-24 writing one field and refusing to touch a status, so the
    line was re-pointed at "the status half of that endpoint, which is the next unit".
    That one was right. A trigger is worth more as a record of what was predicted than as
    a tidy line, which is why both wrong aims are still here.
- **Nothing indexes any sortable column**, by the same rule as the other Ticket columns —
  the trigger is a measured slow query or pagination, not the first `ORDER BY`. There are
  five of them now rather than one, which does not change the rule but is worth knowing
  before reading the note on the model.
- **The status and category values are hand-written once, in `core/schemas/tickets.ts`.**
  They sat in `client/src/features/tickets/api/get-tickets.ts` until 2026-11-19 on the
  reasoning that `core/` holds only what both sides must agree on and the server reads
  Prisma's generated enums instead. `?status=`/`?category=` made that false: both sides
  now validate against the same `ticketListQuerySchema`, so each enum has a real reader
  per side. `TICKET_STATUSES` and `TICKET_CATEGORIES` are exported as arrays, because the
  client's two filter dropdowns need the list as a **value**.
  **Nothing still enforces that they match `schema.prisma`** — one TypeScript copy
  instead of two is all that changed, and a type-level assertion that did enforce it was
  written and removed the same day for costing more to read than it saved. See the Known
  gaps table in the root `CLAUDE.md`.
- **`prisma/seed-tickets.ts` (`db:reseed:tickets`) is dev-only and separate from `prisma/seed.ts` on
  purpose.** `seed.ts` is what `db:seed:test` runs and `e2e/global-setup.ts` runs it
  before every Playwright run, so a ticket seeded there would become a row every ticket
  spec sees but did not create. Its guard is `truncate.ts`'s turned around: it refuses
  any database whose name ends in `_test`. It writes `status` and `category` directly,
  which no endpoint can yet, and sets `createdAt` explicitly so newest-first is visible
  without sleeping between inserts.

## Tickets (filtering)

`?search=`, `?status=` and `?category=` on `GET /api/tickets` (2026-11-19). They are
validated by the same `ticketListQuerySchema` the sort uses, answer the same
`400 invalid_query` outside their enums, and combine with **AND** — each narrows a
different question, so OR-ing them would widen rather than narrow.

- **`undefined` is how Prisma spells "no filter"**, so the `where` is written as plain
  properties (`status, category`) rather than conditional spreads or `if`s. An absent
  query parameter already *is* `undefined` after the parse, so nothing has to translate
  between "not asked for" and "no condition". `OR` is the one exception: an empty array
  matches nothing instead of everything, so the search has to be `undefined` when there
  is no term.
- **`?search=` matches three columns** — `subject`, `senderName`, `senderEmail` — all
  with `contains` + `mode: "insensitive"`. The list renders the address under the name,
  so somebody reading it will type either.
- **`escapeLike` is the reason `mode: "insensitive"` is allowed here at all**, and the
  rule it answers to is in **Tickets (inbound email)** above, which this work rewrote
  rather than tiptoed around. Postgres reads `%` and `_` as wildcards and **Prisma does
  not escape the value** — its own ORM 7→8 migration docs say "you write the `%`
  wildcards yourself". Unescaped, a search for `50%` also returns "5000 units", and
  `%` alone returns the whole table.
  - It escapes the **backslash too**, and that one is not decoration: `\` is LIKE's own
    escape character, so leaving it live lets `\b` mean a literal `b` and disarms the
    other two. `/[%_]/g` is the plausible wrong version.
  - `e2e/tickets-api-filter.spec.ts` has one test per character, each pairing a ticket
    that contains it literally with a control the unescaped pattern would also match.
    Measured 2026-11-19: removing `escapeLike` turns exactly those three red.
- **An empty `?search=` is not a bad value, it is the absence of one.** The schema
  `.trim()`s and turns `""` into `undefined`, the same shape an untouched password field
  takes in `core/schemas/users.ts`. Refusing it would 400 the moment somebody clears the
  search box, and the trim is what stops a box holding only spaces from matching every
  row with a space in it.
- **The searched columns have to stay a subset of `TICKET_LIST_FIELDS`**, for the same
  reason the sortable ones do: filtering on a column the answer refuses to return leaks
  it, because which rows come back tells the caller what the hidden value holds. All
  three are in the list today and nothing enforces it — the note is on the constant, and
  the row in the root `CLAUDE.md`'s Known gaps now covers both lists.
- **Only the negative direction is provable at the API layer**, and the specs say so
  rather than faking it. The webhook writes `status: open` with no category and nothing
  can change either, so there is no `resolved` ticket and no categorised ticket in the
  test database: `?status=resolved` is proven by the created ticket being **absent**, and
  the category filter the same way. Verified positively by hand against the dev database,
  which `prisma/seed-tickets.ts` fills with all three statuses and all three categories.
  **`PATCH /api/tickets/:id` grew both halves on 2026-11-26, so this is now fixable and
  not fixed** — see the matching note under **Tickets (the list)**. A spec can resolve a
  ticket it created and then prove `?status=resolved` *finds* it, instead of only proving
  that `?status=resolved` does not find an open one. The negative assertions stay correct
  either way; what they cannot catch is a filter that matches nothing at all.
  (This line read "unchanged by `PATCH /api/tickets/:id` (2026-11-24), which this line
  used to name as what would fix it" — that route wrote an assignee and nothing else.)
- **No index on anything filtered**, unchanged by this and for a sharper reason than
  before: `ILIKE '%term%'` cannot use a btree index at all, so the `createdAt` index that
  lands with pagination would do nothing for the search. Trigram (`pg_trgm`) is the
  answer the day the search is measurably slow, and the trigger is still a measurement.

## Pagination (both lists)

`?page=` on `GET /api/tickets` and `GET /api/users` (2026-11-21), ten rows a page,
answering `{ rows…, total }`. Both parse it through `pageQuerySchema` in
`core/schemas/pagination.ts`, so a bad page is `400 invalid_query` on either list rather
than a silent page 1.

- **`PAGE_SIZE` is a shared const, not `?pageSize=`.** Four readers — both routes slice
  with it, the client's footer turns a page number into a row range, and the hooks build
  TanStack's `pageSize` from it. A caller cannot ask for 50 rows, which is deliberate:
  an endpoint that answers 100 rows to anyone asking is most of what pagination was added
  to stop, and no control offers a choice. **Trigger for making it a parameter: a
  page-size control in a toolbar**, which is the first thing that would read it.
- **`?page=` is uncapped at the top and that is not an oversight.** zod 4's `.int()` is a
  *safe*-integer check, so `1e308` and `Infinity` are already refused — which is what
  stops `skip` from ever being `NaN`. And a cap would buy no plan: measured 2026-11-21,
  `OFFSET 0` and `OFFSET 2000000000` produce the same `Seq Scan` + `Sort` at the same
  cost, because Postgres cannot skip rows it has not produced. What scales is the sort
  bound, so **deep paging is the cost and an index is its answer** — the trigger for that
  lives on the Ticket model in `schema.prisma`. The reasoning is written out in
  `core/schemas/pagination.ts`.
- **The count is taken over the same `where` as the rows**, and on the ticket list that
  is enforced by construction: one named `where` object, read twice, with a comment
  saying what two copies would have produced — "Showing 1–10 of 42" above three rows.
  `Promise.all` rather than a transaction: a ticket arriving between the two queries can
  leave the count one ahead of the page, which at worst draws a page number nobody can
  reach until the next refetch, and a transaction would hold a connection across two
  round trips on every page load.
- **The roster is the half with no `where` at all**, and the asymmetry is worth knowing
  before somebody adds one. `findMany` and `count()` both read every row, soft-deleted
  accounts included, because the roster shows deleted rows muted rather than hiding them
  — so the pages and the count describe the same set. Add `deletedAt: null` to the
  `findMany` later and forgetting the `count` is **silent**: the footer promises pages
  that hold no rows, and the last page becomes unreachable by clicking Next. Raised by
  `security-reviewer` on 2026-11-21 as the one place the two routes are not equally
  guarded against the same mistake. `users-api-pagination.spec.ts` has the spec that
  notices it, and it had to page **without consulting `total`** to be able to see the
  fault at all.
- **A second sort key is not optional on a paginated list.** Paging promises that row 11
  is the row after row 10, which only holds over a total order: the ticket list already
  carried `id desc` on every answer, and `GET /api/users` gained `id asc` beside
  `createdAt asc` here, because `prisma/seed.ts` writes two accounts in one millisecond
  and two rows sharing a timestamp have no order Postgres promises — one would appear on
  two pages and the other on none.
- **A page past the end answers `[]` with the real total**, not a 404 and not a clamp to
  the last page. It is reachable by hand and by deleting the only row on the last page, and
  an honest empty answer is what lets the footer say so while still offering Previous.
- **Neither `page` nor `pageSize` is echoed back.** The caller sent the first and the
  second is a constant both sides import, so repeating them would be two more fields that
  could disagree with the request.

## Tickets (the detail)

`GET /api/tickets/:id` (2026-11-22) — **the app's first route with a path parameter**,
and the first reader anywhere of `bodyHtmlSanitized`. Behind the same
`router.use(requireAuth)` as the list and for the same reason: working tickets is what
an agent is for.

- **No per-row authorization, and that is a decision rather than an omission.** Every
  signed-in agent may read every ticket by id, because a complex ticket goes into a
  shared pool any agent can pick up (`_resources/project/requirements.md` §2) — there is
  no "whose ticket is this?" to ask yet. The root `CLAUDE.md` names this route as where
  IDOR would land, and `tickets-api-detail.spec.ts` pins the current answer with a test
  called *"lets an agent read a ticket that is not theirs"*, so the day a ticket belongs
  to one agent that test is what has to change rather than something that quietly goes
  on passing for a new reason.
- **`TICKET_DETAIL_FIELDS` is the third answer shape**, wider than the list by `body`,
  `bodyHtmlSanitized` and `assignedTo` — a page has room for the customer's message and
  a table does not. `assignedTo` is a relation hop (`{ id, name }`), the first nested
  `select` in this server, because the page prints a name. **`bodyHtml` is absent and
  that is the point of the whole feature**; the key-set spec is what enforces it.
- **The param schema is `z.coerce.number().int().min(1).max(POSTGRES_INT4_MAX)`**, and
  the `.max()` is the part that is not obvious. `Ticket.id` is a Prisma `Int` → Postgres
  `int4`, so the column's real ceiling is 2147483647, while zod's `.int()` is a
  *safe*-integer check that runs to 9007199254740991. Everything in that gap parsed,
  reached `findUnique` and threw: measured 2026-11-22, `GET /api/tickets/2147483648`
  answered **`500 internal_error`** where this route promises 400 or 404, and logged a
  Prisma error per request. Found by `security-reviewer`; the spec had been using
  `99999999999999999999`, which the safe-integer check catches, so the hole sat exactly
  between the two bounds any test named. **The lesson outlives this route: a schema
  bound that is not the column's bound is a 500 waiting in the gap between them.**
- **The schema is not in `core/`**, unlike `ticketListQuerySchema` beside it: the client
  sends the URL segment exactly as it was spelled and validates nothing, so there is a
  reader on one side only — which is that folder's own test for belonging in it.
- **A `null` check rather than `catch (P2025)`, which looks like it breaks the house
  rule and does not.** That rule is about *writes*: `update` and `delete` throw when
  their `where` matches nothing, so a read before them cannot close the gap between the
  read and the write. `findUnique` has no such gap — it answers `null` and throws
  nothing, so there is no error to catch.
- **The guard runs before the parse**, because it is on the router: a signed-out caller
  sending a nonsense id gets `401`, not `400`, and so learns nothing about which ids are
  well-formed. Its own spec says so.

## Tickets (assignment)

`PATCH /api/tickets/:id` (2026-11-24) — **the app's first write to a ticket from a
person.** Every ticket before it was created by the webhook and then never changed, which
is why this is also the first route anywhere in the app that a plain agent can use to
*change* something.

**It took one field until 2026-11-26** and takes three now — `assignedToId`, `status`,
`category`. The section is kept under this heading rather than split, because the route,
the guard, the `WHERE` and the two error codes below are all unchanged by that; what
changed is the schema and the `data` object.

- **Three optional fields, and at least one must be present.** `updateTicketSchema`
  (`assignTicketSchema` until 2026-11-26) carries the `.refine` that counts the keys, so
  `{}` is still `400 invalid_body` — an empty body is an instruction with no content, and
  without that rule it would be a 200 that changed no column and still moved `updatedAt`.
  The count is taken of the **parsed** body rather than of `req.body`, because zod strips
  what it does not know: ask the raw body and `{ "foo": 1 }` passes for content.
  - That counting is sound because of zod's **absent-key gate** — an absent `.optional()`
    key is dropped from the output rather than set to `undefined`. It is a documented
    rule rather than an obvious one, which is why the schema's comment names it.
- **Absent means "leave it alone"; `null` is a value.** Two of the three accept `null` and
  each means something: `assignedToId: null` is the shared pool, `category: null` is "not
  classified", which is what every ticket arrives as and therefore the state a
  mis-classification has to go back to. `status` has no `null` because the column is
  `@default(open)` and not nullable.
  - **That is the exact opposite of `updateUserSchema`'s password**, where "leave it
    alone" has to travel as an *absent* field because the server hashes whatever it is
    sent and a second hash of the same string is a different hash. Worth reading both
    before copying either; the difference is that "nobody" and "unclassified" are states
    the columns hold, and "the same password" is not a thing a hash can express.
- **`undefined` is how Prisma spells "do not touch this column"** — it drops an
  `undefined` value out of the query it builds — so the three fields are written as plain
  properties of one `data` object and nothing translates between "not mentioned" and "no
  change". Same fact the list's `where` leans on for "no filter". `assignedTo` needs
  `assigneeWrite()` beside them only because its two real values are relation *objects*,
  so its absent case cannot be the value itself.
  - One `update`, not one per field: three columns in one statement is one round trip,
    one `updatedAt` bump and one atomic change.
  - **Do not turn on `strictUndefinedChecks`** without revisiting this handler: that
    preview feature makes an explicit `undefined` throw instead of being dropped, which
    is the whole mechanism here.
- **No transition rule on `status`.** Any of the three may follow any other, so a ticket
  closed by mistake can be reopened. A state machine would need an `invalid_transition`
  code and a read of the current status before the write — the check-then-act shape the
  `WHERE` below exists to avoid. `tickets-api-status-category.spec.ts` pins it with a test
  called *"reopens a closed ticket"*, so the day somebody builds one, that test is what
  has to change rather than one that quietly goes on passing for a new reason.
- **The schema is not in `core/`**, like `ticketIdParamSchema` and unlike
  `ticketListQuerySchema`: the client sends what its dropdowns offer and validates nothing
  of its own, so there is a reader on one side only. The two **enums** it checks against
  *are* shared — `TICKET_STATUSES` and `TICKET_CATEGORIES` are the same arrays the
  dropdowns are built from — which is what stops the client offering a value this route
  would refuse.
- **zod still strips the rest, so `subject` is ignored rather than refused** — the same
  decision `POST /api/users` makes about `role`. **That list read "`status` and `subject`"
  until 2026-11-26**, and `tickets-api-assign.spec.ts` pinned a body asking for
  `status: "closed"` leaving the ticket `open`. That spec now asserts the opposite, which
  is the one visible cost of widening this route rather than adding a second one beside
  it. `subject` is what is left: a ticket's text comes from an email and nothing in the
  product edits it.
- **One statement, and the rules live in the `WHERE`** — the shape `delete-user.ts` uses.
  `connect: { id: assignedToId, deletedAt: null }` puts a non-unique filter beside the
  unique one, so *Postgres* refuses a soft-deleted account; `disconnect: true` is the
  other direction, written through the relation rather than as `assignedToId: null` so
  both read as the same kind of change. A `findUnique` first cannot close the gap between
  itself and the write, and it would make the `catch` look unreachable.
- **`P2025` means two different things here, and one diagnostic read tells them apart.**
  That statement needs two rows — the ticket and the person — and Prisma reports both
  absences with the same code, so the `catch` does a single `findUnique` for the ticket:
  no ticket is `404 ticket_not_found`, a ticket that exists is **`400 invalid_assignee`**.
  Same pattern as `softDeleteUser`, and for the same reason it is a read *after* the
  failed write rather than before it. Anything else is rethrown — a bug must not ship as
  a 400 about an assignee.
  - **`Prisma` is imported as a value here**, not `import type`, because `instanceof`
    needs the real namespace. `users.routes.ts` already does it this way.
- **It answers `TICKET_DETAIL_FIELDS`, which is the decision that keeps the spec count
  honest.** A fourth answer shape would inherit none of the key-set specs — `ticket-fields.ts`
  warns about exactly that — so this verb is held to the same array as
  `GET /api/tickets/:id`, and the client can drop the answer into the cache entry it came
  from. `updatedAt` joined that list with this change: `@updatedAt` moves it, and until
  something could change a ticket it equalled `createdAt` on every row and said nothing.
- **Assignment is not ownership, and the gap is deliberate.** Nothing reads `assignedToId`
  to decide who may *read* a ticket: `GET /api/tickets/:id` still answers any signed-in
  agent, and `tickets-api-detail.spec.ts` pins that with a test named for it. The day a
  ticket belongs to the person holding it, that test is what has to change — tracked in
  the root `CLAUDE.md`'s Known gaps.
- **The schema refuses a NUL byte, and that bound is the column's rather than the id's
  format.** U+0000 is a legal JSON string and was a legal `z.string()`; Postgres `text`
  cannot store it, so the value reached `connect` and the driver threw a
  **`DriverAdapterError`** — which is *not* a `PrismaClientKnownRequestError`, so the
  catch below did not match, the rethrow ran, and the route answered `500` where it
  promises 400 or 404. Found by `security-reviewer` on 2026-11-24, measured through the
  route, and it is the same shape as `.max(POSTGRES_INT4_MAX)` on the id: **a schema
  bound that is not the column's bound is a 500 waiting in the gap between them.**
  - **`z.uuid()` was the obvious narrower fix and measuring it is what refused it.**
    `users/create-user.ts` is the only writer of a `user` row and it uses
    `crypto.randomUUID()` — but the dev database holds an account whose id is a
    32-character nanoid from before `disableSignUp`, so that person would have become
    permanently unassignable. An id's *format* belongs to whoever wrote the row; the NUL
    byte belongs to the column.
  - **`?search=` had the same hole and was deliberately left for later; it is fixed
    now.** This bullet read "deliberately not fixed here" until 2026-11-26, when a reply
    body became the third string field reaching Postgres from a request and the predicate
    moved to `core/schemas/no-nul-byte.ts` for all three to read. Worth recording as a
    trigger that was written down and then actually fired, which this file keeps several
    counter-examples of: the Known-gaps row said *"a third instance, which is the point at
    which one guard beats three"*, and that is exactly what happened rather than something
    else arriving first.
- **`GET /api/agents` is the list this endpoint's input comes from, and the two agree by
  construction.** Both carry `deletedAt: null`, so the dropdown offers exactly what the
  `PATCH` accepts. That agreement is not enforced by a type — it is two `WHERE` clauses
  that happen to match — so there is a spec on each side of it: *"leaves out an account
  that has been deleted"* in `agents-api.spec.ts` and *"is 400 for an assignee whose
  account has been deleted"* in `tickets-api-assign.spec.ts`. Delete the filter from the
  `connect` and only the second goes red, which is the point of having both.
- **The race that reaches `invalid_assignee` from the UI** is somebody being deleted
  between the list arriving in the browser and the choice being made. The client cannot
  normally produce that code, which is why the message under the dropdown is generic
  rather than naming the person.

## Tickets (replies)

`GET` and `POST /api/tickets/:id/replies` (2026-11-27) — a ticket's thread, and **the
app's first endpoint that needs to know who is calling.**

- **Two routes in `tickets.routes.ts` rather than a `replies.routes.ts`**, by the trigger
  this file states: **two guards, not two hundred lines.** Both ask the same question at
  the door as the three routes above — `requireAuth` alone, because
  `_resources/project/requirements.md` §1 lists replying to customers for both roles.
  Three costs a second file would have paid, all concrete: `ticketIdParamSchema` and
  `POSTGRES_INT4_MAX` are module consts there, so a second reader of them would by this
  repo's own rule earn *them* a third file; the `/api/tickets` mount lives in `index.ts`,
  so a separate router would either duplicate that prefix or be imported by this one; and
  splitting on volume would make "not two hundred lines" false for the next reader.
  Measured rather than assumed: `max-lines` is a **warning** at 300 with `skipComments`,
  and the file **is over it since the summary route landed** — 314 lines, while the
  split trigger below has not fired. Stated rather than argued away: the root
  `CLAUDE.md` retired `max-lines-per-function` and **kept this rule**, so the warning
  stands as a warning in every `oxlint` run on this workspace, and the thing it costs is
  that somebody learns to skim lint output. The day a route here needs its own guard,
  the split answers both at once.
  **The trigger that would split them later:** a reply route needing a guard the three
  ticket routes do not. Per-row ownership is the likely one — "may this agent reply to
  *this* ticket?" is a different question from "is there a session?" — and it is tracked
  in the root `CLAUDE.md`'s Known gaps.
- **The thread is its own endpoint rather than a field on `GET /api/tickets/:id`.** That
  costs a second round trip and the fourth answer shape, and buys three things: the thread
  gets its own loading and error state in the browser, the detail answer's key-set spec
  stays about one ticket, and `?page=` has somewhere to live when a thread needs one.
  `tickets-api-replies.spec.ts`'s *"does not put the thread on GET /api/tickets/:id"* is
  what refuses the tempting merge — **not alone, which this sentence claimed until
  2026-11-28**: adding `replies` to `TICKET_DETAIL_FIELDS` also turns the three key-set
  assertions in `tickets-api-detail.spec.ts`, `tickets-api-assign.spec.ts` and
  `tickets-api-status-category.spec.ts` red, because all three compare the exact sorted
  key set. What this spec adds is a *name* for the decision, so a reader meets it as a
  rule rather than as three failures about a field count.
- **No `?page=` on the thread, deliberately** — no control offers a page of a
  conversation, the same reason `?pageSize=` was left off both lists. It answers whole;
  `readAllReplies` in `e2e/support/tickets.ts` therefore does **not** page, unlike
  `readAllTickets`, and that is the helper that has to learn about it if this changes.
- **One statement on the read, and `null` is the 404.** `findUnique` on the ticket with a
  nested `replies` select is what distinguishes "no such ticket" (404) from "a ticket
  nobody has answered" (`{ replies: [] }`) — a bare `reply.findMany({ where: { ticketId } })`
  answers `[]` to both. And it is a *read*, so this is a `null` check rather than
  `catch (P2025)`, for the reason `GET /api/tickets/:id` already records.
- **`id asc` is a second sort key beside `createdAt asc`**, not a tiebreaker added where
  one looked necessary: two replies can share a millisecond and Postgres promises nothing
  inside an equal key, so one thread could come back in two different orders. The same
  rule the list and both paginated endpoints follow.
- **`senderType` is a literal and the author comes off the session.** zod strips both keys
  — `createReplySchema` does not declare them — so a body asking to post as the customer,
  or as somebody else, is **ignored rather than refused**, the same decision
  `POST /api/users` makes about `role`. One spec posts the admin's real id and asserts the
  reply still belongs to the caller, so it cannot pass merely because the value was
  invalid.
- **Both relations go through `connect`, and that is Prisma's choice rather than this
  route's.** Writing `authorId` as a scalar beside `ticket: { connect }` is a `tsc` error:
  `ReplyCreateInput` and `ReplyUncheckedCreateInput` are a union, so one object picks
  either relation objects or scalar foreign keys for *all* of them, never a mix (measured
  2026-11-27). The plan for this unit had the author as a scalar precisely to give `P2025`
  one meaning, and that was not available.
  - **So `P2025` is ambiguous here, and the diagnostic read answers only half of it.** It
    reads the ticket: absent is `404 ticket_not_found`, present means the *author* was
    missing — which is **rethrown rather than reported**, because a session `requireAuth`
    validated a moment ago pointing at no `user` row is a bug, and answering "ticket not
    found" to a bug hides it behind a sentence about the ticket. Unreachable today: this
    app only soft-deletes a user, and a soft-deleted one is already 401ed. The day
    something hard-deletes one, this is the branch that starts firing, and a 500 with a
    log line is the right way to find that out.
  - That is the one place this route differs from the assignment `PATCH`, where **both**
    outcomes are legitimate client errors and so both get an answer.
- **It does not touch the ticket, and that has a visible consequence.** No status change,
  no auto-resolve, no transaction — `requirements.md` §2's "a reply sent → Resolved" is
  part of the five-state lifecycle deferred as a whole. So `Ticket.updatedAt` does not move
  when a reply is posted: measured 2026-11-27 through the route, where a `PATCH` moves it
  and a reply does not, and pinned by *"leaves the ticket's status and updatedAt alone"*.
  The card on `/tickets/:id` therefore says "Last updated" about the last status, category
  or assignee change while a newer reply sits below it — a Known-gaps row, because moving
  it means writing a second row and that is the transaction this route deliberately lacks.
- **A `closed` ticket is not refused either**, though §2 calls that state terminal. Half
  the rule is already honoured on the other side — the webhook's guard requires
  `status: "open"`, so a customer's follow-up to a closed ticket makes a new ticket — and
  refusing an agent here would make `closed` the one special case in a state graph where
  every transition is otherwise free, two days after `PATCH /api/tickets/:id` deliberately
  shipped without a transition rule. Known gaps carries it with the remedy and the UI half
  it would need.
- **No new error codes**, which is the first endpoint in four to manage that:
  `invalid_params`, `invalid_body` and `ticket_not_found` all existed.
- **The body schema is in `core/`**, unlike `ticketIdParamSchema` and
  `updateTicketSchema` beside it, because it has a real reader on each side: the route
  `safeParse`s `req.body` with it and `ReplyForm` hands it to `zodResolver`. That is the
  cleanest instance of this folder's own test since `createUserSchema`.
- **`Reply` is two-sided and plain text.** `senderType` (`agent` | `customer`) with a
  nullable author is what lets one table hold both the agent's outbound reply and the
  customer's follow-up; the reasoning for having no HTML columns, no `updatedAt` and no
  index is on the model in `schema.prisma`, where somebody adding one will be reading.
  `onDelete: Cascade` on the ticket relation **is** written out there, unlike
  `Ticket.assignedTo`, because that foreign key is required and Prisma's default is
  `Restrict` — which would have broken `db:reseed:tickets` the first time a dev reply
  existed.

## Tickets (polishing a reply)

`POST /api/tickets/:id/polish-reply` (2026-12-02) — **the app's first route that spends
money**, and the only one whose cost is not CPU. It takes `{ draft }`, answers
`{ polished }`, and behind the same `requireAuth` as the rest of the resource: working
tickets is what an agent is for.

- **`src/tickets/polish-reply.ts` holds the model call, in `src/tickets/` and not an
  `src/ai/`.** It was written in `src/ai/` first and moved, because the greeting needs
  `ticket.senderName`: a folder split by *implementation technique* rather than by the
  table it reads is a layer, which **Folder structure** in the root `CLAUDE.md` refuses.
  The thing that decides where a file goes is the resource, and this one is a ticket's.
- **It writes nothing**, which makes it the one POST under this mount that is not a
  write. The verb is still right: each call costs money and answers something different,
  which is what a GET promises it does not. `tickets-api-polish-reply.spec.ts` asserts
  the absence — no reply joins the thread and the ticket's `updatedAt` does not move.
- **Both names come from rows, never from the body.** `senderName` off the ticket,
  `agentName` off `res.locals.session` — the rule `POST .../replies` already follows for
  `authorId`. The schema has neither key, so zod strips a caller who sends one.
- **The ticket is read before the model is called, so a bad id costs nothing**, and the
  two parses run before that. The order is a contract on a paid route and is asserted:
  a bad body on a missing ticket answers `invalid_body`, not `ticket_not_found`.
- **The draft's cap is `REPLY_BODY_MAX_LENGTH`, imported from `core/`** rather than
  restated — a draft is a reply that has not been posted, so polishing text nobody could
  submit is work with no destination. It sits on the **raw** value, which is the one the
  bill is proportional to.
- **Invisible characters are stripped before the non-empty check, and that order is the
  whole point.** `.trim()` removes neither U+0000 nor U+200B, because neither is JS
  whitespace, so a draft holding only those used to reach the model and cost a request
  (measured: `502`, three cases, before the fix). `\n\r\t` are kept — they are the
  draft's own paragraph breaks.
- **`maxOutputTokens` is set and a `finishReason` of `length` is a failure, not a
  result.** A truncated rewrite written into the box would destroy the draft somebody
  typed, which is worse than the button not working. The cap is deliberately generous:
  a rewrite runs about as long as its input and the input is already bounded, so
  reaching it means the run went wrong.
- **`polishReply` throws rather than answering `null`.** Every path that leaves no
  usable rewrite throws, so a caller cannot write `?? ""` into a textarea — the same
  "make the mistake unspellable" move as `TicketDetail` not carrying `bodyHtml`.
- **`reasoningEffort` is typed by a hand-written union**, because the SDK types that
  field as a plain `string` and keeps its own per-model list unexported. A typo in the
  value and a typo in the key are both `tsc` errors — verified in both directions, and
  each message names the correct spelling.
- **Nothing in the module is injectable, and no test mocks the model.** The SDK ships
  `MockLanguageModelV4` for exactly this shape, but using it needs a test running inside
  this process and nothing in `server/` does yet — the runner candidate in the root
  `CLAUDE.md`'s **top-heavy** row. So the happy path has no automated coverage at any
  layer; the E2E run proves the opposite, that it cannot reach OpenAI at all.
- **`OPENAI_API_KEY` deliberately does not stop the server starting**, unlike
  `BETTER_AUTH_SECRET` and `WEBHOOK_SECRET`. Those two are read at module load and a
  missing one breaks every request; a missing key here breaks one button, visibly, the
  first time somebody clicks it. `server/.env.test` sets a fake key **and**
  `OPENAI_BASE_URL` to a dead port, because `--env-file` will not overwrite an exported
  value — the dead URL is the half that holds when a shell already has a real key.

## Tickets (summarizing)

`POST /api/tickets/:id/summary` (2026-12-04) — the second route that spends money, and
the first that sends a **customer's** words to a third party. It takes
`{ target: "message" | "conversation" }`, answers
`{ summary, messageTruncated, omittedReplies }`, and writes nothing.

- **The text comes off the rows; the body carries only which part is wanted.** Taking
  the text from the caller would make this a paid endpoint for summarizing anything at
  all, and both parts are already stored. The consequence is that this route has no
  equivalent of polish's draft cap — see the budget below.
- **It reverses a bound the polish unit set deliberately.** That one's Status entry lists
  "the ticket's body in the prompt" as absent *"to bound prompt injection"*. This feature
  cannot exist without it, so the bound is gone and what replaces it is weaker: a random
  per-request fence, `oneLine` over every name, and a system prompt that says the fenced
  span is data. **None of that closes label injection inside a body** — a reply body
  carrying `\n\nAgent (Someone):\n…` forges a turn without escaping the fence and
  without being an instruction. Known gaps carries it with the class named.
- **Two budgets, not one cap, and the second is the whole lesson.** `INPUT_MAX_LENGTH`
  (32 KiB) bounds one call; `MESSAGE_BUDGET` (8 KiB) is the opening message's share of
  it. The first version sliced the assembled prompt and kept the **head**, so a ticket
  whose body passed ~31 KiB produced a "conversation summary" built from **zero** replies
  while still answering `truncated: true` — measured by reproducing the assembly: body
  30,000 → 20 of 20 turns reach the model, body 32,741 → 0 of 20. Both reviewers found
  it. The conversation now fills the rest of the budget with the **newest** turns, because
  a thread is summarized *because* it is long and the end is the half that says what is
  still open.
- **The answer says which half was dropped**, not merely that something was: a cut
  message and a dropped reply leave the reader in different places, so there are two
  fields rather than a boolean.
- **A `400 nothing_to_summarize` before any paid call.** An empty thread refuses, and so
  does text that renders as nothing — `visibleText` strips `\p{Cc}`/`\p{Cf}` except
  `\n\r\t` and trims, which is the lesson polish already recorded, applied to a value
  that comes off a row instead of a body. Reachable: the webhook's `body` is `.min(1)`
  with no `.trim()`, so one space is a legal message.
- **`oneLine` collapses more than `\s`.** JS `\s` leaves the C1 controls through, U+0085
  among them, so the first version's comment promised a protection it did not have
  (measured: `\s` collapses LF, CR, TAB, VT, FF, NBSP, U+2028, U+2029, BOM and U+3000,
  and leaves U+0085, U+0086, U+200B, U+200D and U+202E). It is a character-class union
  now, and the comment matches what runs.
- **`src/tickets/model.ts` holds what every call to a model shares**, and since
  2026-12-05 that is a function rather than three consts: `modelCallOptions(effort)`
  returns the `model`, `maxRetries`, `abortSignal` and `providerOptions` of a
  `generateText` call, and each feature spreads it in front of its own `system`,
  `prompt` and `maxOutputTokens`. The prompt, the output cap and the input caps stay
  with the feature, because those genuinely differ — the output caps are 32,000 / 8,000
  / 2,000, each argued from what its own answer costs.
  - **The reasoning-effort *value* lives here too, and that corrects what this bullet
    said on the day it was written.** It read that the effort value "stays with the
    feature, because those differ and are differently justified" — the user checked and
    all three were `"minimal"`, under three wordings of one reason: reasoning tokens are
    billed as output and none of these jobs reasons. So `modelCallOptions()` took a
    parameter with one possible value in the whole app, which is the **Speculative
    Generality** smell the review baseline names, and the fix is the same one the
    `ReasoningEffort` union already had — the value is the provider's, not a feature's.
    **Trigger for making it a parameter again: a feature that wants a different value**,
    with Phase 5's suggested reply the likeliest, since drafting a reply is the first job
    here that is not a reading of its input. Neither reviewer caught this; the user
    did.
    - **The value is `"none"` since 2026-12-13, and the model is what changed it.**
      OpenAI deprecated `gpt-5-nano`, and its successor refuses `"minimal"` outright —
      `unsupported_value` on `reasoning.effort`, naming the five it does take
      (`none`, `low`, `medium`, `high`, `xhigh`). So the union is per **model**, not per
      provider, and the comment on it says so. The reason for the value is unchanged —
      none of these jobs reasons — and `"none"` is what carries it now.
    - **A worker's model failure is legible on the job row, not in the log.** Both
      failures above left the ticket correct (`open`, no category, no reply) and the
      process said nothing useful; `pgboss.job.output` held the provider's whole error,
      including the sentence naming the supported values. That is the first place to
      look when a queue is failing and nothing on screen says why.
  - **The trigger written here fired exactly as predicted.** This bullet read *"**No
    generate-and-refuse wrapper**: two callers is a guessed API, and Phase 5's remaining
    AI features are the trigger"* — auto-classify is one, so there were three callers of
    a byte-identical block. Worth recording because this file keeps several
    counter-examples where a pre-registered trigger named the wrong rule.
  - **It is still not a generate-and-refuse wrapper, and that half of the refusal
    stands.** What a feature does with the *answer* is not shared: a call made with
    `output:` reads a getter that throws, and one made without reads plain text, so the
    two cannot refuse a bad answer the same way — see **Tickets (classifying)** for the
    branch that mistake produced. So the options are shared and the refusal is not.
  - **A function and not a const object, which is correctness rather than taste.**
    `AbortSignal.timeout` starts counting when it is created, so one shared signal would
    abort every call made after the process had been up for `TIMEOUT_MS`. Verified by
    reading two calls' signals: different objects, neither aborted at creation.
  - **It closed the timeout asymmetry this section used to record.** The bullet said
    `abortSignal` was set on the summary route *"and not on the polish route"*, with the
    asymmetry *"recorded rather than fixed by sweep"*. All three calls go through one
    function now, so polish gained the timeout as a consequence of sharing rather than
    of a sweep — the Known-gaps row in the root `CLAUDE.md` is half closed and says so.
- **One `try`/`catch` in the handler, like every other route in the file.** A helper
  taking `res` was written first and removed in review: the branching produces the
  summary and the handler answers, so `res.json` is where a reader greps for it. The
  `reply.findMany` sits *outside* that `try`, so a database failure stays a 500 rather
  than being reported as the model's fault.

## Tickets (classifying)

The inbound-email webhook asks a model which category a new ticket belongs to
(2026-12-05) — **the app's first call to a model that is not behind an endpoint of its
own**, and the first that no caller is waiting for. `src/tickets/classify-ticket.ts`
answers a `TicketCategory` and `inbound-email.routes.ts` writes it.

- **The model call is off the request path, and since 2026-12-07 a job queue is what
  keeps it there** — see **Job queue (pg-boss)** below. A model call in front of the
  answer makes a mail provider wait seconds for a delivery that has already succeeded,
  and a provider that times out **redelivers the same email**, which nothing here
  recognises (there is no `messageId`, its own recorded gap). Measured through the route:
  the webhook answers in 3–17ms while the model takes 2.1–6.1 seconds, so moving the gap
  off the request path is two orders of magnitude and not a tidy-up.
  - **It read "runs after `res.status(201).json(…)`, with no `await`" until the queue
    arrived**, and the order is now the other way round: `enqueueClassifyTicket` runs
    **before** the answer, because what it does is write a row rather than call a model.
    Measured after the change: `201` in 10–86ms with `category` still `null` in the
    answer.
  - **The enqueue is wrapped in a `try`/`catch` that only logs**, which is the one place
    this file's "no try/catch in the handler" rule is broken on purpose. The ticket row is
    already committed by then, so answering `500` would make a provider redeliver an email
    the server has stored — and the duplicate guard only fires on a `Re:`/`Fwd:` subject,
    so a first delivery would come back as a second ticket. A lost classification is a
    state the product already draws; a duplicate ticket is one nothing can clean up.
- **Only a newly created ticket is classified.** The duplicate guard's branch — a
  follow-up appended to an existing thread — deliberately does not call it: that ticket
  was classified when it arrived, and a customer's *"any update on this?"* is the worst
  text in the thread to judge the category by. Verified by counting the log lines across
  both branches.
- **The write is an `updateMany` whose `where` carries `category: null`.** The rules live
  in the `WHERE`, the shape `delete-user.ts` uses, and here it means an agent who
  classified the ticket by hand during those seconds keeps their answer. `updateMany`
  rather than `update` because finding no row to write is an **ordinary** outcome on this
  path — a deleted ticket, or a human who got there first — and `update` would make each
  one a `P2025` to catch.
- **A failure is retried, recorded and logged, and all three arrived with the queue.**
  It read *"there is no retry, no queue and no column recording that the attempt
  happened"* until 2026-12-07. Now the job row holds the state and the attempt count,
  pg-boss gives three attempts with a growing delay, and the handler logs before it
  rethrows — the rethrow is what counts the attempt, the log is the only thing that puts
  the failure in front of anyone watching the process, because **pg-boss emits no event
  for a handler's rejection** (its two events are `error` and `warning`, and `error` is
  its own faults). After the last attempt `category` stays `null` — the state every
  ticket arrives in, which the list draws as an em dash.
  - **That log line is not decoration, measured the day it was added**: the first
    classification to fail after it existed failed because the `OPENAI_API_KEY` had been
    invalidated, and the line is what said so. The job row's `output` carries the same
    error, which is where to look when nobody was watching.
- **`Output.choice` makes the enum the type, so the answer needs no narrowing.** The SDK
  constrains the model to a member of `TICKET_CATEGORIES` and **throws on anything
  else** (verified in the installed source: `!choiceOptions.includes(…)` →
  `NoObjectGeneratedError`), and because that array is `as const` the inferred union is
  `TicketCategory` rather than `string` — so what comes back is writable to the column
  with no cast and no runtime check of ours. `[...TICKET_CATEGORIES]` because the SDK
  asks for a mutable array.
- **A `finishReason === "length"` check is wrong on an `output:` call, and this unit
  shipped one before review caught it.** The sibling features read `{ text,
  finishReason }` and their identical check genuinely fires. This one reads `output`,
  which is a **getter that throws** `NoOutputGeneratedError` when the budget went on
  reasoning and no text came back — and a truncated answer that *does* carry text fails
  the JSON parse inside `generateText` first, as `NoObjectGeneratedError`. Both land
  before any line in the module could read `finishReason`, so the branch could not run
  while two comments credited it as the guard. Read off the installed `ai@7.0.185`:
  `dist/index.js:2378-2387` resolves the output only when
  `finishReason === "stop" || (finishReason !== "tool-calls" && text.length > 0)`, and
  `dist/default-stop-condition-2oQvBMQu.js:2671-2673` is the throwing getter. **The
  general lesson: a pattern copied between two SDK calls is only as safe as the shape
  they return.**
- **The model must pick one of the three real categories; there is no "unclear".**
  `general_question` is the documented fallback, stated in the system prompt for a
  message that fits neither of the others and for one too short or vague to tell.
  Measured with gibberish (`qwrtn zxcvb plkm`): `general_question`. The cost is that
  junk mail and a genuine general question become indistinguishable, and `null` cannot
  stand in for "unsure" because it already means "not classified". Adding a fourth
  member is a **product** decision about `requirements.md`'s three categories, not
  something a classifier may take — Known gaps carries it.
- **The input keeps the head, which is the opposite of a conversation summary.**
  `INPUT_MAX_LENGTH` is 8 KiB over subject + body, and the clip keeps the *first* 8 KiB
  because a category is decided by what the customer is asking for, which a support
  email states in its opening paragraph. `summarizeConversation` keeps the newest turns
  for the mirror-image reason, and the two comments point at each other.
- **A ticket whose text renders as nothing is refused before the provider is dialled**,
  the lesson `nothing_to_summarize` already recorded, applied here to a row rather than
  a body. Reachable: the webhook's `body` is `.min(1)` with no `.trim()`, so one space
  is a legal message, and a subject of only `Re:` normalises to `""`.
- **No automated coverage at any layer, which is this repo's standing position rather
  than this unit's.** No test may reach OpenAI, and since 2026-12-05 no tests are
  written here at all — see **Practice mode** in the root `CLAUDE.md`. What the existing
  suite does prove is the failure path, free: the E2E run points `OPENAI_BASE_URL` at a
  dead port, so every webhook spec that creates a ticket also exercises this code and
  asserts that the answer, the row and the thread are all unaffected by the classifier
  failing. 39 webhook specs pass with `[classify]` errors in the log.

## Tickets (auto-resolving)

The inbound-email webhook also asks a model whether `server/knowledge-base.md` answers
the customer, and posts the answer itself (2026-12-08). **The second model call behind no
endpoint of its own, and the first anywhere in this app whose output reaches a customer
with no person in the loop** — polish lands in an agent's box above a Post button, a
summary is read by an agent, the classifier answers an enum member. This one writes prose
onto the thread and resolves the ticket.

`src/tickets/auto-resolve-ticket.ts` holds the call, `auto-resolve-queue.ts` the queue and
the worker — the same split as `classify-ticket.ts` / `classify-queue.ts`, and for the
same reason given under **Job queue (pg-boss)**.

- **The status machine is the feature's shape**: a delivery lands in `new`, the worker
  writes `processing`, and the answer decides between `resolved` (with the reply) and
  `open` (with none). `new` and `processing` are in `TICKET_STATUSES` and **not** in
  `HUMAN_TICKET_STATUSES`, which is what makes them unaskable — `?status=processing` is
  `400 invalid_query`, `PATCH { status: "new" }` is `400 invalid_body`, and
  `GET /api/tickets` hides both unless asked, which it cannot be. See
  **Tickets (the list)** for the default `where` that does the hiding.
- **No endpoint and no new error code.** Nothing calls this from outside; the only new
  surface is two queue names. That is why this section names no route.
- **The knowledge base is read once, at module load, and a missing file stops the
  server** — `readFileSync` throws on its own. Deliberately unlike `OPENAI_API_KEY`,
  which is allowed to be absent (see **Tickets (polishing a reply)**): the key is an
  environment secret a deployment can get wrong, while this file is part of the checkout,
  so its absence means the build is broken rather than one feature being off. Re-reading
  per job would be a disk hit per ticket and still could not pick up an edit, since the
  module stays loaded.
- **It is the one prompt input that is trusted, so it is the one that is not fenced.**
  4 KiB of our own prose goes in the `system` message; everything the customer wrote goes
  between two copies of a per-request `promptFence()`, with `oneLine` over the name and
  `visibleText` over the body — the same discipline `classifyTicket` and
  `summarizeTicket` follow.
- **The escalation rules live in the data, not in the prompt.** §10 of the knowledge base
  is an internal-policy section listing when a human must take over — a refund outside 30
  days, a chargeback, a legal threat, an account-security concern — and the system prompt
  only says *"any escalation rule in the knowledge base's own internal policy section
  applies"*. So the product rule is editable by whoever edits the Markdown, which is the
  point. **Measured end to end on 2026-12-08 with four real tickets**: a password
  question answered from §1; a refund *inside* the window answered from §4 with its three
  steps and its 5–10 business days; the same topic *outside* the window escalated; and a
  question the base says nothing about (team seats, THB bank transfer, a Thai tax invoice)
  escalated without inventing a policy. The last two left `status: open` with zero
  replies and the job `completed`.
- **The answer is a structured object, not a sentinel string, and that is a deliberate
  divergence from the reference project.** That one asks for the literal word `ESCALATE`
  and compares the whole answer to it, so a reply that merely opens with that word
  resolves the ticket and `ESCALATE.` fails to. `Output.object({ schema })` over
  `{ resolved: boolean, reply: string | null }` cannot be spelled wrong.
- **`reply` is `.nullable()` and not `.optional()`, and the provider is what taught us
  that.** OpenAI's structured outputs are strict: every key in `properties` must appear in
  `required`, so an optional key is refused before the model is reached —
  `400 invalid_json_schema`, *"Missing 'reply'"*, measured 2026-12-08, three times, which
  is the queue's whole retry budget spent on a request that could never succeed. The
  SDK's own troubleshooting page says to change `.optional()` and `.nullish()` to
  `.nullable()`. **It is also the one defect a stub provider could not have found**: the
  feature was verified first against a local stand-in for `/v1/responses`, which answered
  the shape the SDK wanted and never validated the schema it was sent, so the happy path
  looked proven while it was broken. The lesson generalises past this feature — a stub
  reaches the wiring and cannot reach the provider's contract.
- **`autoResolveTicket` throws on every dead end**, including `resolved: true` with an
  empty `reply`, which the schema cannot refuse because an empty string is a string. The
  caller therefore cannot post an empty reply or resolve a ticket nobody answered — the
  same "make the mistake unspellable" move `polishReply` makes. No
  `finishReason === "length"` branch, for the reason **Tickets (classifying)** records:
  on an `output:` call that branch is unreachable.
- **The worker is four ordered steps around one model call, and the order is the
  correctness.** Read the row; refuse it if the status is not one of the two the worker
  owns; write `processing` with that same set in the `WHERE` **and read the count**; only
  then pay for the call. The pre-check is a cheap read that the house rule would normally
  refuse — the guard is the `WHERE` — and it is there to avoid *paying* for a ticket
  somebody already answered, which is the one thing no `WHERE` can undo afterwards. The
  count closes the window between the two: measured while reproducing the race by hand,
  without it the call still went out and its answer was then dropped.
- **The resolve write is an interactive `$transaction`, not the array form**, because the
  reply is conditional on the status write. The array form cannot branch, so a ticket an
  agent resolved during the call would have the status write refused by its own `WHERE`
  and the reply posted anyway — a reply nobody asked for, under an answer somebody had
  already written. Verified by hand: an agent closing a ticket mid-call keeps `closed`,
  the reply is dropped, and the worker logs *"changed hands; reply dropped"*.
- **`job.retryCount >= retryLimit` is what stops a ticket sitting in `processing`
  forever.** On the last attempt the worker stamps `open` — guarded by the same two
  statuses — and then rethrows anyway, so the provider's error is still recorded on the
  job row. Without it a ticket whose answer can never be generated would be invisible,
  because `processing` is a status the list hides. Verified on 2026-12-08 against a key
  that had expired: three attempts, then `open`.
- **The reply is a `system` reply with no author**, which is why `SenderType` grew a third
  member rather than this being written as `agent` with a null author — the reasoning is
  on the enum in `schema.prisma`, where somebody adding a member will be reading.
- **The sign-off is a module const and not a person's name.** `polishReply` signs in the
  agent's name because an agent pressed the button; nothing presses this one, so putting
  a colleague's name on text they never saw was refused.
- **Only a newly created ticket is answered.** The duplicate guard's branch — a follow-up
  appended to an existing thread — deliberately enqueues neither job, the same decision
  the classifier records: a customer's *"any update on this?"* is the worst text in the
  thread to answer from.
- **No automated coverage at any layer**, which is this repo's standing position rather
  than this unit's: no test may reach OpenAI, and since 2026-12-05 no tests are written
  here at all. What the existing suite does prove for free is the failure path — the E2E
  run points `OPENAI_BASE_URL` at a dead port, so every webhook spec that creates a
  ticket exercises this worker failing, and `e2e/support/tickets.ts`'s `openTicket`
  exists because of it.

## Tickets (dashboard stats)

`GET /api/tickets/stats` (2026-12-10) — the five numbers and the thirty-day series the
home page draws, in one answer. Behind the same `router.use(requireAuth)` as the rest of
the resource: the numbers describe the queue, which is what every signed-in role works.
`src/tickets/ticket-stats.ts` holds the queries, the route is three lines, and **no new
error code** — it takes no input, so there is nothing to refuse.

- **It is registered above `GET /:id`, and that is the one thing a reader must not
  "tidy".** Express matches in declaration order, so `/stats` written below the detail
  route is read as an id and answers `400 invalid_params`. The alternative — a third
  router under a `/api/tickets/stats` mount — was declined by this file's own split
  trigger: **two guards, not two hundred lines**, and this one asks the same question at
  the door.
- **One endpoint for the tiles and the chart**, unlike the thread, which is its own
  endpoint beside the detail. Both halves are drawn together on one page and neither is
  useful alone, so a second route would buy two loading states for one screen. Trigger
  for splitting: a date-range control over the chart, which would give the series a key
  of its own.
- **No parameters at all** — not `?days=`, for the reason `?pageSize=` does not exist:
  no control offers a choice, so it would be a parameter nobody can reach.
- **Every count and the series read one `where`**, `VISIBLE_TO_PEOPLE`, so the tiles and
  the bars describe one population: `HUMAN_TICKET_STATUSES`. A dashboard counting `new`
  and `processing` would disagree with the list it links to, which hides them.
- **"Resolved by AI" is derived, not recorded.** Nothing stamps who resolved a ticket, so
  the count is `status: "resolved"` plus `replies: { some: { senderType: "system" } }` —
  the worker writes the status and that reply in one transaction, so the reply is the only
  trace it leaves. The cost is in Known gaps: a ticket the worker answered, a person
  reopened and a person then resolved counts here too.
- **The average is the one raw query in `src/`, and `::double precision` is load-bearing.**
  No Prisma aggregate can average a difference between two columns, and `EXTRACT` answers
  `numeric`, which Prisma decodes as a **Decimal object** — so without the cast the field
  is not the `number` its type claims, and it reaches the browser as a JSON string.
  Measured both ways against the dev database (2026-12-10): with the cast
  `typeof` is `"number"` and the value is `849884.0731785714`, without it `typeof` is
  `"object"` and `JSON.stringify` gives `"849884.073178571429"`. Same lesson as
  `POSTGRES_INT4_MAX` on the detail route, one layer down: **a raw query's TypeScript type
  is a claim nothing checks.** `updatedAt` stands in for a resolution time the row
  does not record; Known gaps carries what that costs and what a `resolvedAt` column would
  buy.
- **The series is bucketed in TypeScript, off the server's own calendar.** Thirty days of
  `createdAt` come back from one `findMany` and are counted into a `Map`, then the array is
  built from the **window** rather than from the rows, so a quiet day is a zero bar instead
  of a gap the chart closes up.
  That bucketing and the rate's rounding are **two pure functions beside the one that
  issues the queries** (`clean-code-reviewer`, 2026-12-10), so `getTicketStats` is six
  queries and an assembly. They are where a mistake in this module would be silent — an
  off-by-one in the window shifts every bar by a day, and `* 1000 / 10` is the only thing
  making "one decimal" true — and neither can be reached without a database today, which
  is the runner candidate the root `CLAUDE.md`'s **top-heavy** row already tracks. Proven
  behaviour-preserving by diffing the endpoint's whole answer before and after: identical. UTC was the obvious alternative and is wrong for a reader:
  a ticket that arrived at 06:00 in Bangkok would be filed under the previous day. Trigger
  for moving it into SQL (`date_trunc` + `generate_series`): a measured slow page, which is
  also when the `createdAt` index on the model stops being deferred.

## Tickets (mailing a reply)

Every reply this app writes is mailed to the address the ticket came from
(2026-12-13), through a third queue — `send-reply-email`. **No endpoint was
added and no error code**: the two existing writers enqueue, and
`src/send-email.ts` makes the call.

- **`src/send-email.ts` is at `src/` root, not in `src/tickets/`.** It reads no
  table and names no resource — a caller hands it an address and two strings —
  so by the folder rule it belongs to neither module, and the first thing
  outside tickets that has to mail somebody imports it where it is. The queue
  half *is* in `src/tickets/`, because its job reads a reply and its ticket.
- **One queue serves both writers.** An agent's reply and the auto-resolve
  worker's `system` reply are both replies, so the job is `{ replyId }` and the
  worker decides what to do with it — the rule **Tickets (classifying)**
  records, applied again: an attempt minutes later reads the row as it stands
  rather than a snapshot. A `customer` reply returns early; nothing enqueues one
  today, and the guard is there for the day the webhook's threading branch does.
- **`setApiKey` resets `baseUrl`, so the statement order in `send-email.ts` is
  load-bearing.** `Client.setApiKey` calls `setDefaultRequest('baseUrl', …)`
  itself — measured both ways: key first keeps the dead port, key last restores
  `api.sendgrid.com`. The file says so beside the two lines, because nothing
  else can: no type, no lint rule and no test notices the swap, and what it
  would cost is the E2E run mailing a real person every reply a spec posts.
  **`setTimeout` does not reset it**, so it is free to sit last.
- **`SENDGRID_BASE_URL` is the whole of the test guard**, the shape
  `OPENAI_BASE_URL` already uses: `.env.test` points it at a port with nothing
  on it, and no branch in the server decides anything. Measured on the E2E run —
  16 send attempts, 16 `ECONNREFUSED 127.0.0.1:9`, none to `api.sendgrid.com`.
- **The send has its own 15-second timeout**, set with `sgMail.setTimeout`,
  because the library sets none: its `defaultRequest` carries no `timeout`
  (measured), so a half-open connection would hold the job until pg-boss
  expired it at 180s.
- **A missing `SENDGRID_API_KEY` does not stop the server**, the decision
  `OPENAI_API_KEY` records: what breaks is a background job that logs and
  retries, and the provider's error lands on the job row.
- **Both enqueues are caught and logged, never rethrown**, and for two different
  reasons. In `POST /:id/replies` the catch *swallows* rather than changing the
  answer — the only catch in that file that does — because the reply is
  committed and refusing would have an agent post it twice. In the auto-resolve
  worker a rethrow would mark `failed` a job that was read, paid for, answered
  and resolved, which is the one signal telling a run that never decided from
  one that did; and the attempt it buys cannot send the mail anyway, since the
  claim matches `new`/`processing` and the status is `resolved` by then.
- **Accepted is not delivered, and this app cannot tell the difference.**
  `sgMail.send` resolves when SendGrid takes the message; a recipient server
  that refuses it afterwards is recorded only in SendGrid's activity feed.
  Measured 2026-12-13 against a real Gmail address: one reply `Delivered` (into
  Spam), the next `Blocked` by `gmail-smtp-in.l.google.com` with
  `550 5.7.40 … the From: header … isn't aligned with either the authenticated
  SPF or DKIM organizational domain` — while both job rows read `completed`.
  Known gaps carries what that costs and what would close it.

## Job queue (pg-boss)

`pg-boss` 12 since 2026-12-07, holding its own tables in a **`pgboss` schema** of the
same database. **Three queues since 2026-12-13** — `classify-ticket` and `auto-resolve-ticket`, both
enqueued by the same delivery and neither waiting on the other, plus
`send-reply-email`, which is the first one a *person* starts (see **Tickets (mailing a
reply)**). One file each beside the other in `src/tickets/`. The whole of why either exists is
that a dangling promise dies with the process: the webhook used to answer `201` and then
call the model with nothing recording that the work was owed, so a restart lost it
silently and `category: null` could not be told apart from "the attempt failed".

- **`src/queue.ts` is the shared layer, `src/tickets/classify-queue.ts` is the module's
  half**, and the split follows the import rule in **Module layout**: shared code at
  `src/` root may not import a module, so `queue.ts` knows nothing about classifying —
  it owns the `PgBoss` instance and its `error` listener and nothing else.
- **`createClassifyQueue()` and `workClassifyTicket()` are two exports, not one.**
  `send` throws `PGBOSS_QUEUE_NOT_FOUND` when the queue does not exist while `work` does
  not need it at all (read off the installed `manager.js`), so the lines the *webhook*
  depends on may not live inside the function the *worker* needs — put them together and
  moving the worker to its own process silently stops the queue being created.
- **`createQueue` inserts `ON CONFLICT DO NOTHING`** (read off `pg_proc`), so it keeps
  whatever an existing row holds and the options in the file become dead config from the
  second boot onward. `updateQueue` runs straight after it, which is what makes that file
  the source of truth — verified by watching `retry_limit` go 3 → 2 in `pgboss.queue`
  across a restart.
- **The options are `satisfies Parameters<typeof boss.createQueue>[1]`, and the type is
  load-bearing.** Every property of that type is optional, so a bare `const` lets a
  misspelled key compile and the policy silently falls back to pg-boss's default. Proven
  both ways: `retryBackof` is `TS2561` naming the right spelling with `satisfies`, and
  clean without it. Same lesson as `satisfies OpenAIResponsesProviderOptions` in
  `model.ts`.
  - **The two keys that gap can reach are `retryBackoff` and `expireInSeconds`**, whose
    defaults are `false` and 900. `retryLimit: 2` and the `pgboss` schema name **are**
    the defaults (`QUEUE_DEFAULTS` and `DEFAULT_SCHEMA` in the installed `plans.js`), so
    they are written out for legibility rather than effect — and because `updateQueue`
    writes them to the row, a future change to either default cannot move this queue's
    spend without somebody editing this file. The bullet above named `retryLimit` as the
    example until that was measured, which made it the one key the example could not
    cover.
- **`retryLimit` counts retries *after* the first attempt**, so `retryLimit: 2` is three
  attempts in all — read off `types.d.ts` and the `WHEN retry_count < retry_limit` branch
  in `plans.js`, after a comment here claimed `retryLimit: 3` was three. It matters
  because every attempt is a **paid** model call on the one route whose spend nothing
  bounds.
- **`expireInSeconds` is the only thing that recovers a job whose worker was killed
  while holding it.** pg-boss defaults it to 900; this queue sets 180, three times the
  model call's own 60-second timeout.
- **The job carries `{ ticketId }` and never the message**, so every attempt reads the
  row as it stands rather than a snapshot taken before a retry that may be minutes old.
  It is also what keeps the write idempotent beside `category: null` in the `WHERE`.
- **`prisma/truncate.ts` empties the queue through `boss.deleteAllJobs()`**, not by
  truncating the schema: two of the tables pg-boss owns are `version` and `queue`, and
  emptying those leaves it believing it was never installed. It runs **before** the
  `TRUNCATE`, because `RESTART IDENTITY` resets the ticket sequence and a stale job
  carrying id 3 would come due against a different row 3. `deleteAllJobs()` with no queue
  name truncates the base job table and answers `null`, so there is no count to report.
- **It opens its own `pg` pool beside Prisma's** (pg-boss default max 10), so the
  server's connection count to one database roughly doubles. Nothing has needed tuning;
  the number to look at first is Postgres's `max_connections`.
- **The connection string has one owner.** `db.ts` reads `DATABASE_URL`, throws when it
  is absent, refuses a non-`*_test` database under `NODE_ENV=test`, and *then* exports
  the value; `queue.ts` imports it. The first version re-read `process.env` with `db.ts`'s
  error sentence and without its test guard, which left a second connection past the
  second of the three guards the root `CLAUDE.md` describes and made "`db.ts` is evaluated
  first" an invariant nothing stated.

## Error handling

- **Every error answers `{ error: "<snake_case_code>" }`.** In use: `unauthenticated`
  (401), `invalid_webhook_secret` (401), `forbidden` (403), `admin_not_deletable` (403),
  `invalid_body` (400), `invalid_query` (400), `invalid_params` (400),
  `invalid_assignee` (400), `nothing_to_summarize` (400), `user_not_found` (404),
  `ticket_not_found` (404), `email_taken` (409), `internal_error` (500),
  `polish_failed` (502), `summary_failed` (502).
  **`nothing_to_summarize` and `summary_failed` arrived 2026-12-04** with
  `POST /api/tickets/:id/summary`. The first is the third 400 that is not a failed
  `safeParse` — the body parsed and named a part of the ticket that holds nothing a
  model could read, which is a refusal taken *before* a paid call rather than a
  complaint about the request. The second is a 502 for the same reason `polish_failed`
  is one, and they are separate codes because a client can say which editor is
  unavailable.
  **`polish_failed` arrived 2026-12-02 with `POST /api/tickets/:id/polish-reply` and is
  the app's only 5xx that is not `internal_error`.** It is a 502 because the thing that
  failed is upstream of us — the route's own work succeeded and a model did not answer —
  so the client can say the editor is unavailable rather than that the app is broken.
  It is answered for two different causes on purpose: a provider that threw, and a
  provider that answered nothing usable. From the person at the box those are one
  outcome, because there is no rewrite either way.
  **`invalid_assignee` arrived 2026-11-24 with `PATCH /api/tickets/:id` and is the first
  400 that is not a failed `safeParse`.** The body parsed perfectly; what it named does
  not exist. It is a 400 rather than a 404 because the missing thing was in the *body* —
  a 404 on a `PATCH` says the resource being patched is gone, and that one has its own
  answer on the same route. See **Tickets (assignment)**.
  `invalid_body`, `invalid_query` and `invalid_params` are all 400 and all come from a
  failed `safeParse`; they differ in *where* the caller has to look — a JSON body, the
  query string, or the path itself. `invalid_params` arrived 2026-11-22 with
  `GET /api/tickets/:id`, the app's first route with a path parameter, and is the third
  place that list has had to name.
  `invalid_query` has two routes answering it: `GET /api/tickets` was alone until
  2026-11-21, when `GET /api/users` joined it with `?page=`, the first query parameter
  the roster has ever taken. Both parse through the same `pageQuerySchema`, which is why
  one shape of mistake has one shape of answer across both lists.
  Two codes share 401 as well: `unauthenticated` means no session was presented,
  `invalid_webhook_secret` means no session was *looked for* — a client should be able to
  tell which door turned it away.
  Two codes share 403 on purpose: `forbidden` means the *caller* may not be here,
  `admin_not_deletable` means the caller is entitled and the *target* is protected. A client reads the code; the prose for
  a person is the client's job.
- **One error-handling middleware, last in `index.ts`** — four parameters
  (`err, req, res, next`); three and Express silently treats it as ordinary
  middleware that never runs.
- **Routes don't `try/catch` just to produce a 500.** Express 5 forwards a rejected
  promise from an `async` handler to that middleware on its own. Catch only when the
  error should *change the response* (Prisma `P2002` → 409) — and `throw err` for
  anything unrecognised, or you swallow errors you never meant to handle.
- **Why bother, when Express already has a default handler:** the default is safe
  (it hides the stack once `NODE_ENV=production`) but replies in **HTML**. Ours keeps
  every error in the API one shape — JSON `{ error: "…" }`, same as 401/403 — and
  doesn't depend on an env var being set right. It's also where error→status mapping
  will live as the API grows.

## Database

- PostgreSQL on **localhost:5433**, DB `ticket_management`; `DATABASE_URL` in `.env`.
- Start your local Postgres before running the server or any `db:*` script.
- **Test DB:** `ticket_management_test` on the same server, configured by `.env.test`
  (gitignored; `.env.test.example` is committed). Only the Playwright run touches it.
  - `start:test` / `db:seed:test` use `node --env-file=.env.test`.
  - `db:truncate:test` empties every table **and the job queue** (the Playwright
    `globalSetup` calls it before each run). It **refuses any database not named `*_test`** — the only thing separating
    it from the dev data is which env file loaded, so the guard is not optional.
    `db:reset:test` is the heavier hammer: it drops and re-applies migrations, for when
    the schema itself is wrong.
  - The `prisma` CLI can't take `--env-file`, so the `db:*:test` scripts set
    `DOTENV_CONFIG_PATH=.env.test` — `prisma.config.ts` does `import "dotenv/config"`,
    which reads that variable to pick the file.

## Environment-driven config

`src/config.ts` holds the three values that differ between the dev run and the E2E run —
`PORT`, `CLIENT_ORIGIN` (used by **both** CORS and `trustedOrigins`, so they can't
drift), and `RATE_LIMIT_ENABLED`. Don't hardcode ports or origins in `index.ts`/`auth.ts`.

**Rate limiting:** Better Auth's built-in limiter is enabled only when
`NODE_ENV=production` (default: 100 requests / 60s, stricter on sign-in). Keep it on in
production; `.env.test` sets `NODE_ENV=test` so E2E runs don't hit 429s.

**`OPENAI_API_KEY` and `OPENAI_BASE_URL` are read by the provider, not by
`config.ts`.** `@ai-sdk/openai` reads both from `process.env` itself, which is why
neither appears in that file and why the base URL is the whole of the E2E run's
guarantee that no test reaches OpenAI — **for both paid routes now**, since the
summary route dials the same provider. See **Tickets (polishing a reply)** and
**Tickets (summarizing)**.

## Gotchas

- **oxlint's `no-async-endpoint-handlers` is off** (`.oxlintrc.json`). It was written for
  Express 4, which dropped a rejected promise on the floor; Express 5 forwards it to the
  error handler, which is what this codebase relies on. It was never protecting anything
  here either — it skips a handler whose request parameter is named `_req`, which is the
  only reason the pre-existing async `GET /api/users` passed it.
- **Don't re-run `better-auth generate`** — it rewrites the `role` field back to String.
- After a schema change, if the client errors "Unknown argument X", run
  `npm run db:generate --workspace server` (migrate doesn't always regenerate the client).

## Structure

- `src/index.ts` — Express app wiring: middleware, mounts, error handler, `listen`
- `src/users/` — the module for everything that reads or writes the `user` table:
  `users.routes.ts` (the admin-only `/api/users` router),
  `agents.routes.ts` (the `/api/agents` router — behind `requireAuth` alone, which is
  why it is a second file; see **Module layout**), `create-user.ts` (the field
  allow-list + the row-writing function shared with `prisma/seed.ts`),
  `update-user.ts` (the profile/password write behind `PATCH`) and `delete-user.ts`
  (the soft delete behind `DELETE`)
- `src/tickets/` — the tickets module: `inbound-email.routes.ts` (the webhook's router,
  its multipart parser and limits, its request schema and the duplicate guard),
  `sendgrid-inbound.ts` (one Inbound Parse delivery turned into the shape that schema
  validates — the address and display name split apart, the two bodies chosen between;
  it is the only file here that knows a provider's field names), `tickets.routes.ts`
  (`GET /api/tickets`, `GET /api/tickets/stats`, `GET /api/tickets/:id`,
  `PATCH /api/tickets/:id`, both reply
  routes — `GET` and `POST /api/tickets/:id/replies` — and
  `POST /api/tickets/:id/polish-reply`, with the sort map, the search
  filter, the three request schemas it defines (the path param, the PATCH body and the
  polish body; the list's query schema and the reply body's are `core/`'s) and
  `assigneeWrite`),
  `ticket-fields.ts` (all four answer-shape
  allow-lists, together so the one column that may not travel is legible beside
  the answers that leave it out), `sanitize-body-html.ts` (what derives
  `bodyHtmlSanitized`; it never reads the raw column — `WEBHOOK_ANSWER_FIELDS` is
  that column's only reader — and since 2026-12-13 also `htmlToText`, which reuses the
  one jsdom window this module opens rather than booting a second), `ticket-stats.ts` (the dashboard's counts, the one raw
  query in `src/` and the daily series — see **Tickets (dashboard stats)**),
  `polish-reply.ts`, `summarize-ticket.ts`,
  `classify-ticket.ts` and `auto-resolve-ticket.ts` (the **four** calls to a model
  anywhere in the app — here rather than in an `src/ai/` because the resource decides the
  folder; the last one also reads `server/knowledge-base.md`, which is committed and sits
  at the workspace root rather than under `src/`), `model.ts` (what every
  one of those four shares, as a function; see **Tickets (summarizing)**) and
  `prompt-text.ts` (making a value safe to write into a prompt — the invisible
  characters, a value that must stay on one line, a cut that does not split a character,
  and the random fence; read by `classify-ticket.ts`, `summarize-ticket.ts` and
  `polishReplySchema` in `tickets.routes.ts` — **not** by `polish-reply.ts`, which takes
  only the call options, so "all three AI modules" is the wrong way to describe it) — see **Module layout** for why
  the routers are separate files
- `src/send-email.ts` — one call to SendGrid and nothing about what it says; at root
  because it reads no table (see **Tickets (mailing a reply)**)
- `src/queue.ts` — the `PgBoss` instance and its `error` listener, nothing else (see
  **Job queue (pg-boss)**); `src/tickets/classify-queue.ts`,
  `src/tickets/auto-resolve-queue.ts` and `src/tickets/reply-email-queue.ts` are the
  module halves — each holding one queue's
  name and options, its `enqueue*`, its `create*Queue` and its worker. Two files rather
  than one, because the two queues share nothing but the shape: different options would
  be a silent policy change if they sat in one object, and a worker moved to its own
  process takes its file with it
- `src/auth.ts` — better-auth config · `src/require-auth.ts` — session guard
  · `src/require-admin.ts` — role guard · `src/require-webhook-secret.ts` — shared-secret
  guard for the one caller that is not a person
- `src/db.ts` — Prisma client · `prisma/` — schema, migrations, `seed.ts`,
  `seed-tickets.ts` and `seed-conversations.ts` (both dev-only; the second appends)
  · **nothing under `prisma/` is type-checked** — `tsconfig.json`'s `include` is
  `["src", "../core"]`, so the hook and `npm run typecheck` both pass on these files
  without reading them. A Known-gaps row carries it; until then a change here wants
  `npx tsc` pointed at the file by hand.
