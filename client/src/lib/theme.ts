export type Theme = "light" | "dark";

/** Where the choice is kept. The inline script in `index.html` reads this key too. */
export const THEME_STORAGE_KEY = "theme";

/**
 * Which theme is on screen right now.
 *
 * **It reads the class, not storage**, and that is what keeps one decision in
 * one place: the inline script in `index.html` already weighed a stored choice
 * against the system preference before React mounted, and reading storage here
 * would be a second copy of that rule — one that answers differently for a
 * visitor who has never chosen.
 */
export function readTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** Put a theme on screen and remember it for the next visit. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  localStorage.setItem(THEME_STORAGE_KEY, theme);
}
