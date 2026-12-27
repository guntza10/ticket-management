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
| [`client/Dockerfile`](client/Dockerfile) | `client` build | Node builds the SPA, Caddy serves it |
| [`client/Caddyfile`](client/Caddyfile) | `client` runtime | Static files, SPA fallback, the `/api/*` proxy, the CSP header |
| [`.dockerignore`](.dockerignore) | `client` build | Keeps `node_modules` and every `.env` out of the build context |
| [`.node-version`](.node-version) + `engines.node` | both builds | Node 24, which the API needs — it runs TypeScript with no build step |

**Every other setting lives in the Railway dashboard, and the tables below are
its only record.** There is no `railway.json`: Railway deprecated Config as
Code, and a service that has never used it cannot opt in — the dashboard says
so on the setting itself, and the docs say *"New services cannot opt into
Config as Code."* The replacement is Infrastructure as Code
(`.railway/railway.ts`, applied by the Railway CLI), which this repo does not
use yet. So a value changed in the dashboard has to be changed here as well,
or this file stops describing the deployment.

**Create all three services before filling in any variable**, and name them
exactly `Postgres`, `server` and `client`. A `${{...}}` reference names another
service, and the server's `CLIENT_ORIGIN` reads the client's public domain.

## 1. Create the project and the database

In the dashboard choose **Empty project** — not the prompt box, which hands the
setup to Railway's agent — then **+ Add → Database → PostgreSQL**, named
`Postgres`.

Nothing else to configure. `pg-boss` creates its own `pgboss` schema inside the
same database on first boot.

## 2. The `server` service

**+ Add → GitHub Repo**, this repo, renamed `server`. In **Settings**:

| Section | Setting | Value |
| --- | --- | --- |
| Source | Root Directory | leave unset (`/`). The API imports `core/` by relative path and the workspaces lockfile is at the root; `/server` breaks both. |
| Networking | Public Networking | **none** — do not generate a domain. Only Caddy should reach it. |
| Build | Builder | Railpack |
| Build | Build Command | `npm run db:generate --workspace server` — `server/src/generated` is gitignored |
| Build | Watch Paths | `/server/**`, `/core/**`, `/package.json`, `/package-lock.json` |
| Deploy | Start Command | `npm run start --workspace server` |
| Deploy | Pre-deploy step | `npm run db:deploy --workspace server` — the migration, before the new process starts |
| Deploy | Healthcheck Path | `/ready` |

Leave **Serve as a Website** alone: the dashboard says it cannot be undone.

The variables come in step 4, once the client's domain exists.

## 3. The `client` service

**+ Add → GitHub Repo**, the same repo, renamed `client`. In **Settings**:

| Section | Setting | Value |
| --- | --- | --- |
| Source | Root Directory | leave unset (`/`). The Dockerfile copies `core/` and the root lockfile. |
| Networking | Public Networking | **Generate Domain** — this is the app's address |
| Build | Watch Paths | `/client/**`, `/core/**`, `/package.json`, `/package-lock.json`, `/.dockerignore` |
| Deploy | Healthcheck Path | `/health` |

No build or start command: the Dockerfile owns both. One variable can go in
now, because it names no other service:

```bash
RAILWAY_DOCKERFILE_PATH=/client/Dockerfile
```

Railway only looks for a file named `Dockerfile` in the root directory, and the
root has to stay `/`, so the path is given here instead.

## 4. Two deploys

**A generated domain does not exist until a deploy runs** — before that the
dashboard shows *"Public domain will be generated"*, and there is nothing for
`${{client.RAILWAY_PUBLIC_DOMAIN}}` to read. So:

1. **Deploy once with no variables beyond the one above.** Both app services
   fail, and that is the expected result: the client stops at the Dockerfile's
   `VITE_API_URL is not set`, the server has no database URL or secrets. What
   the deploy leaves behind is the client's real domain.
2. **Set the variables below on both services, then deploy again.**

`server`:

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
OPENAI_API_KEY=<optional>
SENDGRID_API_KEY=<optional>
SENDGRID_FROM_EMAIL=<optional, a verified Sender Identity>
SENTRY_DSN=<optional>
```

`client`:

```bash
VITE_API_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
BACKEND_HOST=${{server.RAILWAY_PRIVATE_DOMAIN}}:3000
VITE_SENTRY_DSN=<optional>
```

Load-bearing in ways the names do not show:

- **`PORT=3000` is set by hand on purpose.** Railway would assign one, and
  `BACKEND_HOST` has to name the port Caddy proxies to. Change one, change both.
- **`CLIENT_ORIGIN` and `BETTER_AUTH_URL` are both the *client's* domain**, not
  the API's. The browser only ever talks to that origin; `CLIENT_ORIGIN` feeds
  CORS and Better Auth's CSRF check, and `BETTER_AUTH_URL` being `https://` is
  what makes Better Auth mark the session cookie `Secure`.
- **`BETTER_AUTH_SECRET` and `WEBHOOK_SECRET` stop the process from starting
  when absent.** A deploy missing either would otherwise look healthy while
  signing cookies with a published default or refusing every delivery.
- **`NODE_ENV=production` turns Better Auth's rate limiter on** (100 requests /
  60s, stricter on sign-in).
- **`VITE_API_URL` is the client's own domain**, because the API answers on the
  same origin through the proxy. Vite compiles it into the bundle, which is why
  the Dockerfile declares it as an `ARG` — Railway passes a service variable to
  a Dockerfile build only when an `ARG` of the same name asks for it.
- **`BACKEND_HOST` overrides the Caddyfile's default** of
  `server.railway.internal:3000`. With the service named `server` the default is
  already right; set it anyway, so renaming the service cannot silently break
  the proxy.

`OPENAI_API_KEY`, `SENDGRID_API_KEY` and `SENTRY_DSN` may be absent. The server
starts without them; what breaks is one button (visibly) and background workers
that log and retry.

**Seed the first admin once, by hand** — nothing in the deploy does it, because
a seed in a pre-deploy step would revive an account somebody deliberately
deleted:

Open the `server` service's **Console** tab, which is a shell inside the
running container, and run:

```bash
export PATH=/app/node_modules/.bin:/mise/installs/node/24/bin:/mise/shims:$PATH
npm run db:seed --workspace server   # prints "Seeded user: <email> (role=admin)"
```

The `export` is needed because that shell starts with a bare
`/usr/local/sbin:…:/bin` and answers `npm: command not found`, while the
server's own process (PID 1) carries Railpack's Node on its `PATH` — read off
`/proc/1/environ` in the same shell. The service variables are present there
already. `railway ssh -- <command>` reaches the same container from a
terminal, but first wants an SSH key registered with the Railway account.

**Do not seed with `railway run` from your own machine.** It runs the command
locally with the service's variables injected, so `DATABASE_URL` is the
private-network address, which Railway documents as being for connections
from inside Railway; and `db:seed`'s `--env-file-if-exists=.env` would then
fill in anything the deployment does not set — `AGENT_EMAIL` and
`AGENT_PASSWORD` from a dev `.env` among them.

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
- **Outbound mail will not reach Gmail, and lands in Junk elsewhere.** Mail is
  sent from a verified single address, so the `From:` domain cannot align with
  SPF or DKIM. Gmail refuses it outright; a reply posted on the deployment on
  2026-12-27 reached a Hotmail inbox's Junk folder, which fits Hotmail's
  published `_dmarc` record of `p=none`. This needs a domain of your own and
  SendGrid Domain Authentication — DNS work, no code.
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

The first deploy ran on 2026-12-27, and the two deploys above are what it did:
all three services came up, and against the client's public domain `/health`
answered `200` with the CSP header, `/api/tickets` answered the API's `401`
through Caddy (`via: 1.1 Caddy`, `x-powered-by: Express`) with
`access-control-allow-origin` set to that domain, `/tickets/1` served
`index.html`, and `/ready` served `index.html` too. That settles the
`${{...}}` references, `RAILWAY_PRIVATE_DOMAIN`, `RAILWAY_DOCKERFILE_PATH` and a
service variable reaching the Dockerfile's `ARG`. What is still open:

- **The session cookie's `Secure` flag and its domain** have not been looked
  at. The seed ran and an admin signed in through the browser; the cookie
  itself was not inspected.
- **Better Auth's rate limiter cannot resolve a client IP, and that is now
  measured rather than predicted.** The first deploy's server log carries
  *"Rate limiting could not determine a client IP and is falling back to a
  single shared per-path bucket"*. The Known-gaps row in `CLAUDE.md` carries the
  mechanism and the fix, which needs a real `x-forwarded-for` read first.
- **Whether Railpack prunes dev dependencies**, which is the whole reason
  `prisma` is a production dependency here. The pre-deploy migration ran, which
  is consistent with either answer.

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
