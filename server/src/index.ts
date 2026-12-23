import express from "express";
import * as Sentry from "@sentry/node";
import type { Request, Response, NextFunction } from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.ts";
import prisma from "./db.ts";
import usersRouter from "./users/users.routes.ts";
import agentsRouter from "./users/agents.routes.ts";
import ticketsRouter from "./tickets/tickets.routes.ts";
import inboundEmailRouter from "./tickets/inbound-email.routes.ts";
import { CLIENT_ORIGIN, PORT } from "./config.ts";
import { boss } from "./queue.ts";
import {
  createClassifyQueue,
  workClassifyTicket,
} from "./tickets/classify-queue.ts";
import {
  createAutoResolveQueue,
  workAutoResolveTicket,
} from "./tickets/auto-resolve-queue.ts";
import {
  createReplyEmailQueue,
  workReplyEmail,
} from "./tickets/reply-email-queue.ts";

const app = express();

// Allow the Vite SPA (different origin) to call this API and send its session
// cookie. credentials:true is required for cookie-based auth across origins.
// Must run before the route handlers so preflight requests are answered.
app.use(
  cors({
    origin: CLIENT_ORIGIN,
    credentials: true,
  }),
);

// Better Auth handler (sign-up / sign-in / get-session, etc.).
// Must be mounted BEFORE express.json(): it reads the raw request body itself,
// and global JSON parsing above it would make client calls hang.
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());

// Each resource lives in its own module, guards included. This file keeps the
// app's wiring — middleware order, mounts, the error handler — so a route's
// details never compete with it for attention.
app.use("/api/users", usersRouter);

// Both roles work tickets, so this one is behind requireAuth alone — the only
// mount here without an admin check or a shared secret. The guard lives on the
// router, not on this line.
app.use("/api/tickets", ticketsRouter);

// The assignee list behind the dropdown on /tickets/:id. Folder in src/users/
// because the `user` table is what it reads, URL beside /api/tickets because
// working tickets is who calls it — the same folder-versus-URL split the
// webhook mount below spells out. Why it is a second router rather than a route
// in usersRouter is argued in the module itself, and once is enough: the first
// version of this comment made that case a third time, after the route file and
// server/CLAUDE.md (trimmed 2026-11-24, clean-code-reviewer).
app.use("/api/agents", agentsRouter);

// The one route that is not called by a person. It is guarded by a shared
// secret rather than a session (see require-webhook-secret.ts), and its module
// lives in src/tickets/ because a ticket is what it writes — the URL says who
// calls it, the folder says what it touches.
//
// Order does not matter here the way it does for the Better Auth handler
// above: a delivery is multipart/form-data, which express.json() leaves unread
// for the parser on this router.
app.use("/api/webhooks/inbound-email", inboundEmailRouter);

// Liveness, not readiness: it answers from the process alone and deliberately
// does not touch Postgres. That is exactly what playwright.config.ts wants from
// it — a cheap "is the API listening yet" before a run starts — and a readiness
// check that queried the database would make a test run fail for a reason the
// test is not about. Readiness is the route below.
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Readiness: it asks Postgres one question, so a process whose database has
// gone away stops claiming it can serve. The catch is here because it changes
// the answer to 503 rather than only producing a 500.
app.get("/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ready" });
  } catch (err) {
    console.error("[GET /ready]", err);
    res.status(503).json({ status: "unavailable" });
  }
});

// Reports an error and passes it on, so what a caller receives is still the
// JSON the handler below answers with. Measured: a route that throws still
// answers {"error":"internal_error"} with this in front of it.
Sentry.setupExpressErrorHandler(app);

// Last in the chain on purpose: Express only reaches an error handler after
// every route above has passed on the error, and it recognises one by its
// arity — exactly four parameters. Write three and it is silently treated as
// ordinary middleware that never runs.
//
// Express's own handler is already safe — it hides the stack once NODE_ENV is
// production — but it answers in HTML. This exists so a 500 looks like every
// other error the API returns instead of making clients parse two shapes, and
// so that behaviour doesn't depend on an env var being set correctly. It is
// also the one place that will map known errors to real status codes as the
// API grows, e.g. a Prisma P2002 to 409.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error(`[${req.method} ${req.originalUrl}]`, err);
  res.status(500).json({ error: "internal_error" });
});

// All of them before listen, so the first request cannot reach a route that
// sends a job to a queue that does not exist yet. Top-level await: ESM here,
// and a failure here should stop the process rather than leave it serving.
//
// Create-then-work per queue rather than all the creates and then all the
// works: the pair belongs to one queue, and the ordering that matters is
// `boss.start()` before any of them.
await boss.start();
await createClassifyQueue();
await workClassifyTicket();
await createAutoResolveQueue();
await workAutoResolveTicket();
await createReplyEmailQueue();
await workReplyEmail();

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
