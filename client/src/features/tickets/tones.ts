import type { TicketStatus } from "../../../../core/schemas/tickets.ts";

/**
 * The four colours a ticket can carry. `new` and `processing` share `ai`
 * because both mean the worker holds the ticket and no person needs to act.
 */
export type Tone = "open" | "ai" | "resolved" | "closed";

export const statusTone: Record<TicketStatus, Tone> = {
  new: "ai",
  processing: "ai",
  open: "open",
  resolved: "resolved",
  closed: "closed",
};

// Full class names per tone, never built by concatenation, so Tailwind finds
// every one of them in the source.
export const tonePillClass: Record<Tone, string> = {
  open: "bg-tone-open/10 text-tone-open",
  ai: "bg-tone-ai/10 text-tone-ai",
  resolved: "bg-tone-resolved/10 text-tone-resolved",
  closed: "bg-tone-closed/10 text-tone-closed",
};

// The solid colour, for marks that carry no text: a row's edge, a tile's dot.
export const toneFillClass: Record<Tone, string> = {
  open: "bg-tone-open",
  ai: "bg-tone-ai",
  resolved: "bg-tone-resolved",
  closed: "bg-tone-closed",
};
