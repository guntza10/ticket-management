import type { ReactNode } from "react";
import { cn } from "cn";
import NavBar from "@/components/NavBar";

// `width` exists because the pages disagree: a list or a dashboard wants the
// whole screen, while one ticket is prose, and prose past ~80 characters a
// line stops being easy to read.
const WIDTH = {
  wide: "max-w-6xl",
  reading: "max-w-4xl",
} as const;

/** The frame every signed-in page sits in: the sidebar and a padded column. */
export default function AppShell({
  width = "wide",
  children,
}: {
  width?: keyof typeof WIDTH;
  children: ReactNode;
}) {
  return (
    <div className="bg-muted min-h-screen md:flex">
      <NavBar />
      <main className="min-w-0 flex-1">
        <div className={cn("mx-auto p-4 sm:p-6 lg:p-8", WIDTH[width])}>
          {children}
        </div>
      </main>
    </div>
  );
}
