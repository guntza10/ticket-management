import { z } from "zod";

// Only reader is the `z.enum` below; `SummaryTarget` is the half that travels.
const SUMMARY_TARGETS = ["message", "conversation"] as const;

/** Which part of a ticket a summary is asked for, and the whole of the body. */
export const summarizeTicketSchema = z.object({
  target: z.enum(SUMMARY_TARGETS),
});

export type SummaryTarget = z.infer<typeof summarizeTicketSchema>["target"];
