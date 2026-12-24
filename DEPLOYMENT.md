# Deploying to Railway

This repo deploys as **three Railway services in one project**: a Postgres
database, the Express API, and a Caddy container that serves the built SPA
*and* proxies `/api/*` to the API over Railway's private network.

```
browser ──https──▶ client (Caddy — the only public domain)
                      ├─ /health  → answered by Caddy itself
                      ├─ /api/*   → private network ──▶ server (Express) ──▶ Postgres
                      └─ /*       → dist/index.html, SPA fallback
```

**Only `client` gets a public domain.** That is the whole point of the Caddy
proxy: the SPA and the API answer on one origin, so the session cookie is
first-party. Two public domains would need `SameSite=None` cookies, which
Safari blocks by default and Firefox partitions — sign-in would work in Chrome
and silently fail elsewhere.

## Files in this repo that Railway reads

| File | Read by | What it does |
| --- | --- | --- |
| [`server/railway.json`](server/railway.json) | `server` service | Railpack build, `prisma generate`, `prisma migrate deploy` before each deploy, healthcheck on `/ready`, watch paths |
| [`client/railway.json`](client/railway.json) | `client` service | Points the build at `client/Dockerfile`, healthcheck on `/health`, watch paths |
| [`client/Dockerfile`](client/Dockerfile) | `client` build | Node builds the SPA, Caddy serves it |
| [`client/Caddyfile`](client/Caddyfile) | `client` runtime | Static files, SPA fallback, the `/api/*` proxy, the CSP header |
| [`.dockerignore`](.dockerignore) | `client` build | Keeps `node_modules` and every `.env` out of the build context |
| [`.node-version`](.node-version) + `engines.node` | both builds | Node 24, which the API needs — it runs TypeScript with no build step |

Neither `railway.json` sits at the repo root, so **each service has to be told
where its config file is** (step 2 and step 3 below).

## 1. Create the project and the database

```bash
# In the Railway dashboard: New Project → Deploy PostgreSQL
```

Nothing else to configure. The service's `DATABASE_URL` is referenced by the
API in step 2; `pg-boss` creates its own `pgboss` schema inside the same
database on first boot.

## 2. The `server` service

Add a service from this GitHub repo, then in **Settings**:

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `/` | The API imports `core/` by relative path and the workspaces lockfile is at the root. Setting `/server` breaks both. |
| Railway Config File | `server/railway.json` | Railway looks for `/railway.json` otherwise. |
| Public Networking | **none** | Leave the domain ungenerated. Only Caddy should reach it. |

Watch paths are in the config file, so there is no dashboard step for them: a
commit touching only `client/` does not rebuild the API, and the other way
round.

Then set these variables (Railway's `${{...}}` is a reference to another
service's variable — type it literally):

```bash
DATABASE_URL=${{Postgres.DATABASE_URL}}
NODE_ENV=production
PORT=3000
CLIENT_ORIGIN=https://${{client.RAILWAY_PUBLIC_DOMAIN}}
BETTER_AUTH_URL=https://${{client.RAILWAY_PUBLIC_DOMAIN}}
BETTER_AUTH_SECRET=<openssl rand -base64 32>
WEBHOOK_SECRET=<openssl rand -base64 32>
ADMIN_EMAIL=<your admin address>
ADMIN_PASSWORD=<a real password>
OPENAI_API_KEY=<sk-...>
SENDGRID_API_KEY=<SG....>
SENDGRID_FROM_EMAIL=<a verified Sender Identity>
SENTRY_DSN=<optional>
```

Four of those are load-bearing in ways the names do not show:

- **`PORT=3000` is set by hand on purpose.** Railway would assign one, and the
  Caddyfile has to name a port to proxy to. Change it here and change
  `BACKEND_HOST` on the client in step 3.
- **`CLIENT_ORIGIN` and `BETTER_AUTH_URL` are both the *client's* domain**, not
  the API's. The browser only ever talks to that origin; `CLIENT_ORIGIN` feeds
  CORS and Better Auth's CSRF check, and `BETTER_AUTH_URL` being `https://` is
  what makes Better Auth mark the session cookie `Secure`.
- **`BETTER_AUTH_SECRET` and `WEBHOOK_SECRET` stop the process from starting
  when absent.** That is deliberate: a deploy missing either looks healthy
  while signing cookies with a published default or refusing every delivery.
- **`NODE_ENV=production` turns Better Auth's rate limiter on** (100 requests /
  60s, stricter on sign-in). Nothing else in the app reads it except Sentry's
  sample rates.

`OPENAI_API_KEY`, `SENDGRID_API_KEY` and `SENTRY_DSN` are the three that may be
absent. The server starts without them; what breaks is one button (visibly) and
two background workers that log and retry.

## 3. The `client` service

Add a second service from the same repo, then in **Settings**:

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `/` | The Dockerfile copies `core/` and the root lockfile. |
| Railway Config File | `client/railway.json` | Sets `dockerfilePath`. |
| Public Networking | **Generate Domain** | This is the app's address. |

Generate the domain **before the first build** — the next variable reads it.

```bash
VITE_API_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
BACKEND_HOST=${{server.RAILWAY_PRIVATE_DOMAIN}}:3000
VITE_SENTRY_DSN=<optional>
```

- **`VITE_API_URL` is this service's own domain**, because the API answers on
  the same origin through the proxy. Vite compiles it into the bundle at build
  time, which is why `client/Dockerfile` declares it as an `ARG`. If the
  variable does not reach the build, the build stops with
  `VITE_API_URL is not set` rather than shipping a bundle that calls
  `localhost:3000`.
- **`BACKEND_HOST` overrides the Caddyfile's default** of
  `server.railway.internal:3000`. If the API service is named `server` and
  `PORT` is 3000, the default is already right and the variable is optional —
  set it anyway, so renaming the service cannot silently break the proxy.

## 4. First deploy

Deploy `server` first. Its pre-deploy step runs `prisma migrate deploy`, so the
tables exist before anything serves. Then deploy `client`.

**Seed the first admin once, by hand** — nothing in the deploy does it, because
a seed in a pre-deploy step would revive an account somebody deliberately
deleted:

```bash
railway link                       # pick the project and environment
railway ssh                        # pick the `server` service
npm run db:seed --workspace server
```

The seed reads `ADMIN_EMAIL` / `ADMIN_PASSWORD`, and `AGENT_EMAIL` /
`AGENT_PASSWORD` if both are set. Public sign-up is off, so this is the only
way an account comes into being besides an admin creating one in the app.

## 5. Verify

```bash
# Caddy is up and serving its own health route
curl -i https://<your-domain>/health       # 200 OK

# The proxy reaches the API: a 401 is the API answering, a 404 would be
# index.html coming back instead, which means the /api/* handler never matched
curl -i https://<your-domain>/api/tickets  # 401 {"error":"unauthenticated"}
```

**`/ready` is not reachable from the internet, on purpose.** Caddy proxies
`/api/*` and answers `/health` itself, so every other path falls through to the
SPA — `curl https://<your-domain>/ready` returns `index.html`, not JSON. The
route exists for Railway's own healthcheck, which reaches the API service
directly. To see it by hand:

```bash
railway ssh                        # pick the `server` service
curl -i localhost:3000/ready       # {"status":"ready"}
```

Then sign in in a browser and check the two things this topology exists for:
the session cookie is set on **your** domain (not a second one), and a reload
on `/tickets/1` serves the app rather than a 404 — that is the Caddyfile's
`try_files`.

## What production does differently from dev

| | Dev | Production |
| --- | --- | --- |
| Origins | SPA on 5173, API on 3000 — genuinely cross-origin | one origin; CORS never fires a preflight |
| Session cookie | first-party on `localhost`, not `Secure` | first-party, `Secure`, `SameSite=Lax` |
| Rate limiting | off | Better Auth's limiter on, `/api/auth/*` only |
| Sentry sampling | 100% | 10% of traces and profiles |
| Migrations | `prisma migrate dev`, interactive | `prisma migrate deploy`, in the pre-deploy step |
| Prisma client | `npm run db:generate` by hand | the build command, because `server/src/generated` is gitignored |

## Deliberately not wired up

These are decisions, not gaps in the setup. Each one is a thing to go and do
when it starts mattering.

- **SendGrid Inbound Parse cannot reach the webhook.** The guard requires an
  `x-webhook-secret` header and Inbound Parse cannot send a custom header at
  all. Until one of SendGrid's own security policies is adopted (ECDSA
  signature verification, or OAuth with a bearer token), tickets arrive only
  from a `curl` that knows `WEBHOOK_SECRET`.
- **Outbound mail will not reach Gmail.** Mail is sent from a verified single
  address, so the `From:` domain cannot align with SPF or DKIM. This needs a
  domain of your own and SendGrid Domain Authentication — DNS work, no code.
- **Nothing rate-limits the app's own routes**, including the two that spend
  money per call. Set a monthly budget cap on the OpenAI key; it is the only
  ceiling there is today.
- **Browser stack traces will be minified.** No source maps are uploaded;
  `@sentry/vite-plugin` plus a `SENTRY_AUTH_TOKEN` is what would fix it.
- **The CSP sets four directives, not a whole policy.** `script-src` and
  `style-src` are deliberately absent: the app has an inline theme script and
  component libraries that write inline `style` attributes, so tightening those
  two needs its own pass with the page in front of you.
- **No index on anything the lists order, filter or page by.** Fine at a
  hundred rows; `EXPLAIN (ANALYZE)` on a real row count is the trigger.
- **Ticket rows written before HTML sanitising existed hold `null` in the
  derived column.** A fresh production database has none, so no backfill
  shipped. One is owed the day this database is restored from an old dev dump.

## What has not been verified

Nothing in this repo has been deployed to Railway yet, so the list below is what rests on
documentation rather than on something that was run. Each is a place to look first when
the first deploy misbehaves.

- **Every `${{...}}` reference variable, the Railway Config File path setting, and
  `RAILWAY_PRIVATE_DOMAIN`** come from Railway's docs and have not been exercised.
- **Whether Railpack prunes dev dependencies**, which is the whole reason `prisma` is a
  production dependency here.
- **Which client IP Better Auth's rate limiter actually resolves**, which decides whether
  it counts real callers or puts everyone in one bucket. Its own warning in the log is the
  first thing to read on the first deploy; the Known-gaps row in `CLAUDE.md` carries the
  mechanism and the fix.

What *was* run, on the machine that wrote this: `npm ci --workspace client` and
`npm run build --workspace client` from an empty tree, with `VITE_API_URL` confirmed
present in `dist/assets/*.js`; and `/health`, `/ready` and `/api/tickets` against a real
local server.

The client image was then built and run locally, standing in for Railway's private
network with the dev API on the host:

```bash
docker build --build-arg VITE_API_URL=http://localhost:5173 -f client/Dockerfile -t ticket-client .
docker run -d --name ticket-client -p 5173:3000 -e BACKEND_HOST=host.docker.internal:3000 ticket-client
```

Port 5173 is chosen so the page's origin equals the API's default `CLIENT_ORIGIN`. Against
that container: `caddy validate` reports the Caddyfile valid, `/health` answers 200,
`/api/tickets` answers the API's own 401 through the proxy, `/tickets/1` serves
`index.html`, the CSP header is sent, and a sign-in through the proxy sets a session cookie
that the next `/api/*` call is accepted with. A build with no `--build-arg` stops at the
Dockerfile's `test -n` step with `VITE_API_URL is not set` and produces no image.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Build fails in `npm ci --workspace client` | `package-lock.json` and the `package.json` files disagree. Run `npm install --package-lock-only` and commit the result. |
| Build fails with `VITE_API_URL is not set` | The variable is not set on the **client** service, so it never reached the Docker build as a build argument. |
| The deployed app's `/api/*` calls go to the wrong address | `VITE_API_URL` reached the build but holds the wrong value. The likeliest cause is a domain generated *after* the build; whether Railway then expands `${{RAILWAY_PUBLIC_DOMAIN}}` to an empty string, leaving `https://`, is not verified. Redeploy the client once the domain exists. |
| `/api/*` answers 502 | Caddy cannot reach the API. Check `BACKEND_HOST` matches the API's private domain *and* its `PORT`. |
| Deploy stalls on the healthcheck | `/ready` is answering 503 — the API is up and Postgres is not. Check `DATABASE_URL`. |
| Every signed-in page 401s | `CLIENT_ORIGIN` or `BETTER_AUTH_URL` names the wrong domain, so the cookie is set for an origin the browser never visits. |
| `prisma: not found` in the pre-deploy step | `prisma` sits in the server's **dependencies** rather than `devDependencies` on purpose. Railpack's docs document `RAILPACK_PRUNE_DEPS` and `RAILPACK_NODE_PRUNE_CMD` but never say a prune step runs by default, so whether a dev dependency survives into the deployed image is unknown — this is the side of that unknown which cannot fail. It costs about 200 MB in the server image. |
