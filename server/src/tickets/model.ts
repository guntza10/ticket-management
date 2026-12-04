// The one model both AI features call, and the two settings that are facts
// about the provider rather than about a feature. A prompt, an output cap, an
// input cap and a reasoning effort all belong to the feature that chose them,
// and stay with it.

export const OPENAI_MODEL = "gpt-5-nano";

/**
 * One retry instead of the SDK's two. An account with no credits is refused
 * with 429 — the code that ordinarily means "too fast, try again" — so the
 * default spends two more attempts on a request that cannot succeed.
 */
export const MAX_RETRIES = 1;

/**
 * The four values the model accepts. The SDK types that field as a plain
 * `string` and keeps its own per-model list unexported, so the union is
 * hand-written.
 */
export type ReasoningEffort = "minimal" | "low" | "medium" | "high";
