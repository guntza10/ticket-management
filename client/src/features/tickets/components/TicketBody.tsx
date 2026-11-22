import DOMPurify from "dompurify";
import type { TicketDetail } from "../api/get-ticket";

/**
 * The customer's message.
 *
 * Its own component because it holds the one rule this feature cannot get
 * wrong, and a test aims straight at the three ways it can be reached.
 *
 * **It renders `bodyHtmlSanitized` and never `bodyHtml`** — the server derived
 * the first from the second with DOMPurify on write, and the raw column may be
 * rendered nowhere. The natural-looking `bodyHtmlSanitized ?? ticket.bodyHtml`
 * would render raw, unsanitised HTML for every row written before 2026-11-21
 * (they hold `null` in the derived column and no backfill was written), which
 * is why `TicketDetail` does not carry the raw field at all: the mistake is
 * unspellable here rather than merely documented.
 *
 * **And it sanitises again, in the browser, on top of a column the server
 * already sanitised.** That is defence in depth rather than belt-and-braces
 * theatre: it is the half the reference project does (`ed22c0f`), and it is
 * what stands between this `dangerouslySetInnerHTML` and a row that reached the
 * database by some path this pass cannot see — a backfill, a future importer, a
 * migration run by hand.
 *
 * **Same options as the server, which means none.** Passing
 * `USE_PROFILES: { html: true }` here would make this pass stricter than the
 * one that wrote the column, so the page would silently show less than the
 * column holds and nobody would know which pass dropped what.
 *
 * Note what the defaults already dropped upstream: `<style>` blocks and
 * `<head>` do not survive them, so a mail's own stylesheet is long gone and
 * this renders with the page's typography. That is a styling decision left
 * open, not a sanitiser setting to loosen.
 *
 */
export default function TicketBody({
  ticket,
}: {
  ticket: Pick<TicketDetail, "body" | "bodyHtmlSanitized">;
}) {
  // Truthy rather than `!== null`, and the empty string is a real case: the
  // webhook accepts `bodyHtml: ""` (it is only `.optional()`), which sanitises
  // to `""` and would render an empty document. An empty HTML part means the
  // plain-text part is the message.
  if (!ticket.bodyHtmlSanitized) {
    // `whitespace-pre-wrap` because `body` is plain text: its newlines are the
    // sender's paragraphs and HTML would otherwise collapse them.
    return <p className="whitespace-pre-wrap">{ticket.body}</p>;
  }

  return (
    <div
      dangerouslySetInnerHTML={{
        __html: DOMPurify.sanitize(ticket.bodyHtmlSanitized),
      }}
    />
  );
}
