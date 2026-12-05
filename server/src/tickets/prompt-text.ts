import { randomUUID } from "node:crypto";

// Turning text that is about to reach a model into something that can be
// written into a prompt: the characters that render as nothing, a value that
// must stay on one line, a cut that splits no character, and a boundary.

/**
 * The text of `value` with the characters that render as nothing removed.
 *
 * `.trim()` removes neither U+0000 nor U+200B, because neither is JS
 * whitespace, so a field holding only those reads as text and is not. `\n\r\t`
 * stay: they are the writer's own paragraph breaks.
 */
export function visibleText(value: string) {
  return value.replace(/[[\p{Cc}\p{Cf}]--[\n\r\t]]/gv, "").trim();
}

// A value written into a line a prompt labels, so anything inside it that a
// reader could take for a line break opens a line nobody wrote. `\s` alone
// leaves the C1 controls through, U+0085 among them.
export function oneLine(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}]+/gu, " ").trim();
}

// A cut between the two halves of a surrogate pair leaves half a character, so
// the last code unit goes with it when it is a lone high surrogate.
export function clip(value: string, max: number) {
  // A caller computing `max` by subtraction can reach zero or below, and
  // `slice(0, -3)` cuts from the *end* — which would answer the last of a
  // value where nothing of it fits.
  if (max <= 0) {
    return "";
  }

  if (value.length <= max) {
    return value;
  }

  const cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);

  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * A line marking where untrusted content starts and ends. Random per request
 * rather than a fixed label, which is what makes the boundary unguessable from
 * inside the data: a label can be closed by a line that copies it.
 */
export function promptFence() {
  return `-----${randomUUID()}-----`;
}
