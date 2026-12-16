/**
 * How wide a page's content column is.
 *
 * Its own module because **`AppShell` and `NavBar` must agree on it**: the bar
 * is full-bleed and the content is centred, so the two read the same value or
 * the bar's contents sit off the edge of what is under them. `AppShell` imports
 * `NavBar`, so putting it in either file would make the pair circular.
 *
 * The two differ because the pages do: a list or a dashboard wants the screen,
 * while one ticket is prose, and prose past about 80 characters a line stops
 * being easy to read.
 */
export const PAGE_WIDTH = {
  wide: "max-w-6xl",
  reading: "max-w-4xl",
} as const;

export type PageWidth = keyof typeof PAGE_WIDTH;
