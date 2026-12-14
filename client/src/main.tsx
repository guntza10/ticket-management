import './instrument.ts'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as Sentry from '@sentry/react'
import './index.css'
import App from './App.tsx'
import { shouldRetryRequest } from './lib/api.ts'

// One client for the whole app, holding the cache every useQuery reads from.
// Created at module scope on purpose: this is a browser-only SPA, so there is
// no server render that could leak one user's cached data into another's page.
//
// The one default it overrides is `retry`, and `shouldRetryRequest` carries the
// whole reason: React Query's default retries a refusal the server will repeat,
// which costs ~7 seconds of loading state on any 4xx. Set here rather than per
// query, because the rule is about what a status code means and not about any
// one endpoint.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetryRequest } },
})

// React 19's error hooks, which hand Sentry the component stack as well as
// the error. Measured: an uncaught render error reaches Sentry without these.
// onCaughtError fires only from an error boundary, and there is none yet.
const root = createRoot(document.getElementById('root')!, {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
})

root.render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
