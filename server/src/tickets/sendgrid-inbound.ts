import { htmlToText } from "./sanitize-body-html.ts";

/**
 * One delivery from SendGrid's Inbound Parse, turned into the shape
 * `inboundEmailSchema` validates.
 *
 * Nothing here refuses anything: every field comes out a string and the schema
 * is what judges it, so a missing part reads as `""` rather than as a reason to
 * throw before the one place that answers `400`.
 */

// RFC 5322 puts an optional display name in front of the address, and Inbound
// Parse hands that whole header over as one field: `Jomphop S <j@example.com>`.
const ADDRESS_WITH_NAME = /^\s*(.*?)\s*<([^>]*)>\s*$/;

// A display name holding a comma or a quote arrives quoted, with backslash
// escapes inside it.
const QUOTED_NAME = /^"(.*)"$/s;

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function unquoteName(name: string) {
  const quoted = QUOTED_NAME.exec(name);
  return quoted ? quoted[1]!.replace(/\\(.)/g, "$1") : name;
}

function parseAddress(from: string) {
  const match = ADDRESS_WITH_NAME.exec(from);

  // A client may send the bare address with no display name, and the schema
  // requires a name. The address stands in for it rather than the delivery
  // being refused over a part the sender never had to write.
  if (!match) {
    const address = from.trim();
    return { email: address, name: address };
  }

  const email = match[2]!.trim();
  return { email, name: unquoteName(match[1]!) || email };
}

export function toInboundEmail(fields: unknown, maxHtmlLength: number) {
  const parse = (fields ?? {}) as Record<string, unknown>;
  const { email, name } = parseAddress(asString(parse.from));
  const text = asString(parse.text);
  const html = asString(parse.html);

  // An HTML-only mail has no `text` part, which is ordinary for anything a
  // person wrote in a formatting client. Reading the words out of the HTML
  // keeps that delivery a ticket instead of a `400` the provider drops.
  //
  // Not past `maxHtmlLength`, though: the schema refuses that HTML after this
  // returns, and parsing it first would spend the CPU the cap exists to save.
  const needsHtmlText = !text.trim() && html.length <= maxHtmlLength;
  const fromHtml = needsHtmlText ? htmlToText(html) : "";

  return {
    from: email,
    fromName: name,
    subject: asString(parse.subject),
    // `|| text` and not `fromHtml` alone: a text part holding one space is a
    // message this route accepts whole rather than edits, and falling through
    // to an empty HTML part would turn it into a refusal.
    body: fromHtml || text,
    bodyHtml: html || undefined,
  };
}
