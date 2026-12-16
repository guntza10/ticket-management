import type { ReactNode } from "react";
import { cn } from "cn";
import NavBar from "@/components/NavBar";
import { PAGE_WIDTH, type PageWidth } from "@/components/page-width";

/** The frame every signed-in page sits in: the nav bar and a padded column. */
export default function AppShell({
  width = "wide",
  children,
}: {
  width?: PageWidth;
  children: ReactNode;
}) {
  return (
    <div className="bg-muted min-h-screen">
      {/* The same width as the column below, so the bar's contents line up
          with the page's rather than running past its edges. */}
      <NavBar width={width} />
      <main className={cn("mx-auto p-4 sm:p-6 lg:p-8", PAGE_WIDTH[width])}>
        {children}
      </main>
    </div>
  );
}
