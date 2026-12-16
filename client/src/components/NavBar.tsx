import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import { Headset, LogOut, Ticket, Users } from "lucide-react";
import type { NavLinkRenderProps } from "react-router";
import { cn } from "cn";
import { signOut, useSession } from "@/lib/auth-client";
import ErrorDialog from "@/components/ErrorDialog";
import { Button } from "@/components/ui/button";

// Every nav link styles itself the same way, so the callback is written once.
//
// `cn` rather than a ternary returning two whole strings: with it, the classes
// every state shares are written once and the reader can see at a glance which
// part changes. The earlier form repeated `text-sm` in both branches, so adding
// one shared utility meant editing two places and forgetting one was silent.
// cn is also clsx + tailwind-merge, so the day a branch needs to override a
// shared utility the later value wins as written, instead of the winner being
// decided by the order the classes happen to sit in the stylesheet.
const navLinkClass = ({ isActive }: NavLinkRenderProps) =>
  cn(
    "flex items-center gap-2 rounded-md px-3 py-2 text-sm [&>svg]:size-4",
    isActive
      ? "bg-secondary font-medium text-secondary-foreground"
      : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );

// Rendered only inside a protected route, so a session is guaranteed here.
export default function NavBar() {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function handleLogout() {
    // better-auth's client never throws — every call answers { data, error } —
    // so awaiting it without reading `error` discards the only report of a
    // failure. That matters here more than most places: a sign-out the server
    // refused leaves the session cookie alive, and navigating to /login anyway
    // would bounce straight back to "/" (LoginPage redirects a signed-in
    // visitor), reading as the app ignoring the click.
    const { error } = await signOut();

    if (error) {
      // `||`, not `??`: `message` is `string | undefined`, so an empty string is
      // inside the type — and `??` would let it through, leaving the dialog shut
      // (it opens on a non-empty message) while the early return still skips the
      // navigation. That is the silent no-op this whole branch exists to remove.
      setSignOutError(
        error.message || "Could not sign you out. Please try again.",
      );
      return;
    }

    navigate("/login");
  }

  return (
    // A top bar on a phone, a column down the left from `md` up: the list
    // pages are wide tables, and a sidebar gives them the full width back.
    <header className="bg-sidebar text-sidebar-foreground border-b md:sticky md:top-0 md:flex md:h-screen md:w-56 md:shrink-0 md:flex-col md:border-r md:border-b-0">
      <nav className="flex items-center justify-between gap-4 p-3 md:flex-1 md:flex-col md:items-stretch md:justify-start md:p-4">
        {/* The app name doubles as the way home — the only route every
            signed-in user can reach, so it needs no role check. */}
        <Link
          to="/"
          className="flex items-center gap-2 font-semibold hover:opacity-80 md:mb-6 md:px-1"
        >
          <span className="bg-primary text-primary-foreground grid size-7 place-items-center rounded-md">
            <Headset className="size-4" />
          </span>
          {/* sr-only on a phone rather than removed, so the link keeps its
              name when only the mark shows. */}
          <span className="max-sm:sr-only">Ticket Management</span>
        </Link>
        <div className="flex items-center gap-1 md:flex-col md:items-stretch">
          {/* Ungated, and note where it sits: *outside* the admin check
              below. Every signed-in role works tickets, so there is nothing to
              hide — dropping this inside that conditional is the mistake to
              avoid, and no type or lint rule would catch it. */}
          <NavLink to="/tickets" className={navLinkClass}>
            <Ticket />
            Tickets
          </NavLink>
          {/* Admin-only link. Hiding it is UX, not security — the route it
              points to also guards on role, and the server must too. */}
          {session?.user.role === "admin" && (
            <NavLink to="/users" className={navLinkClass}>
              <Users />
              Users
            </NavLink>
          )}
        </div>
        <div className="flex items-center gap-3 md:mt-auto md:flex-col md:items-stretch md:border-t md:pt-4">
          <span className="text-muted-foreground hidden truncate text-sm sm:inline md:px-1">
            {session?.user.name}
          </span>
          <Button variant="outline" size="sm" onClick={handleLogout}>
            <LogOut />
            <span className="max-sm:sr-only">Log out</span>
          </Button>
        </div>
      </nav>

      <ErrorDialog
        title="Sign out failed"
        message={signOutError}
        onClose={() => setSignOutError(null)}
      />
    </header>
  );
}
