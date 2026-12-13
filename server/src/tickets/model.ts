import { openai, type OpenAIResponsesProviderOptions } from "@ai-sdk/openai";

// The one model every AI feature calls, and the half of a `generateText` call
// that is the same wherever it is made. A prompt, an output cap, an input cap
// and a reasoning-effort value stay with the feature that chose them.

const OPENAI_MODEL = "gpt-5.4-nano";

/**
 * One retry instead of the SDK's two. An account with no credits is refused
 * with 429 — the code that ordinarily means "too fast, try again" — so the
 * default spends two more attempts on a request that cannot succeed.
 */
const MAX_RETRIES = 1;

/**
 * A provider that never answers otherwise holds a call open with nothing to cut
 * it, and the retry doubles that wait.
 */
const TIMEOUT_MS = 60_000;

/**
 * The five values the model above accepts. The SDK types that field as a plain
 * `string` and keeps its own per-model list unexported, so the union is
 * hand-written — and it is per *model*, not per provider: the set here is the
 * one the error names when a value is refused.
 */
type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh";

// Reasoning tokens are billed as output, and every job that calls this is a
// reading of its input — a rewrite, a condensation, a label — rather than a
// conclusion drawn from it.
const REASONING_EFFORT: ReasoningEffort = "none";

/**
 * The options every call shares, to be spread in front of a feature's own.
 *
 * A function and not a const: `AbortSignal.timeout` starts counting when it is
 * created, so one shared signal would abort every call made after it.
 */
export function modelCallOptions() {
  return {
    model: openai(OPENAI_MODEL),
    maxRetries: MAX_RETRIES,
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    providerOptions: {
      openai: {
        reasoningEffort: REASONING_EFFORT,
      } satisfies OpenAIResponsesProviderOptions,
    },
  };
}
