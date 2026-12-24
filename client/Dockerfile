# Two stages: Node builds the SPA, Caddy serves it and proxies the API.
#
# The build context is the repo root, not client/, because the client imports
# core/ by relative path and the npm workspaces lockfile lives up there.

FROM node:24-slim AS build

WORKDIR /app

# Only the package.json files first, so the install layer is reused until a
# dependency actually changes. Measured: `--workspace client` leaves out pg-boss
# and the Sentry profiler's native binary, which this build has no use for.
COPY package.json package-lock.json ./
COPY client/package.json client/package.json
RUN npm ci --workspace client

COPY core core
COPY client client

# Vite writes these into the bundle at build time, so they have to arrive as
# build arguments.
ARG VITE_API_URL
ARG VITE_SENTRY_DSN

RUN test -n "$VITE_API_URL" || (echo "VITE_API_URL is not set" && exit 1)
RUN npm run build --workspace client


FROM caddy:2-alpine

WORKDIR /srv

COPY client/Caddyfile Caddyfile
COPY --from=build /app/client/dist dist

CMD ["caddy", "run", "--config", "Caddyfile", "--adapter", "caddyfile"]
