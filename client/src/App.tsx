import { Routes, Route } from "react-router";
import { wrapReactRouterRouting } from "@sentry/react/react-router";
import LoginPage from "./pages/LoginPage.tsx";
import HomePage from "./pages/HomePage.tsx";
import TicketsPage from "./pages/TicketsPage.tsx";
import TicketDetailPage from "./pages/TicketDetailPage.tsx";
import UsersPage from "./pages/UsersPage.tsx";
import ProtectedRoute from "./components/ProtectedRoute.tsx";

// The route table is JSX, so the tracing integration cannot read it off a
// router object and this wrapper is what hands Sentry the matched path.
// Measured: without it a pageload arrived named "Pageload", a navigation never.
const SentryRoutes = wrapReactRouterRouting(Routes);

export default function App() {
  return (
    <SentryRoutes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <HomePage />
          </ProtectedRoute>
        }
      />
      {/* No `role` prop on either ticket route, unlike /users below: working
          tickets is what an agent is for, and an admin can do everything an
          agent can. Adding role="admin" here by copying the neighbour is the
          mistake this comment exists to stop — neither tsc nor oxlint can see
          it. */}
      <Route
        path="/tickets"
        element={
          <ProtectedRoute>
            <TicketsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tickets/:id"
        element={
          <ProtectedRoute>
            <TicketDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/users"
        element={
          <ProtectedRoute role="admin">
            <UsersPage />
          </ProtectedRoute>
        }
      />
    </SentryRoutes>
  );
}
