import * as Sentry from "@sentry/node";
import { nodeProfilingIntegration } from "@sentry/profiling-node";

// Sentry's init for the API. It imports nothing of the app's on purpose:
// anything it pulled in would load before the SDK had wrapped it.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV ?? "development",
  integrations: [nodeProfilingIntegration()],

  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1,
  profileSessionSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1,

  // "trace" rather than "manual": nothing here would own a start/stop pair.
  profileLifecycle: "trace",
});
