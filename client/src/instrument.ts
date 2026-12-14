import * as Sentry from '@sentry/react'
import { reactRouterBrowserTracingIntegration } from '@sentry/react/react-router'
import { API_URL } from './lib/api.ts'

// Sentry's init for the SPA. It has to run before anything it wraps — fetch,
// history and the console among them — so it is a module of its own that the
// entry point imports ahead of everything else.
Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
  integrations: [
    // The subpath build reads react-router's hooks itself, so there is nothing
    // to hand it and nothing to keep in step as that library moves.
    reactRouterBrowserTracingIntegration(),
    Sentry.replayIntegration(),
  ],

  tracesSampleRate: import.meta.env.PROD ? 0.1 : 1,

  // A regex target is matched against the pathname only when the request is
  // same-origin, so a cross-origin API has to be listed by its own origin or
  // its requests carry no trace header at all.
  tracePropagationTargets: [/^\//, API_URL],

  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1,
})
