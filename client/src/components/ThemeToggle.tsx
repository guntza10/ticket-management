import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { applyTheme, readTheme } from "@/lib/theme";
import { Button } from "@/components/ui/button";

/**
 * Light or dark, for this browser.
 *
 * **`useState` rather than anything shared**, by the ladder in this workspace's
 * CLAUDE.md: the theme itself lives on `<html>` and in storage, so this state is
 * only what *this button* draws. One reader, so there is nothing to lift.
 *
 * The icon shows the theme being offered rather than the one in force — the
 * label says which, since a sun alone could mean either.
 */
export default function ThemeToggle() {
  const [theme, setTheme] = useState(readTheme);
  const next = theme === "dark" ? "light" : "dark";

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Switch to ${next} theme`}
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}
