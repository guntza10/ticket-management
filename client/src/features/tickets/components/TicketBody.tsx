import DOMPurify from "dompurify";
import { FORBIDDEN_BODY_HTML_TAGS } from "../../../../../core/sanitize-html.ts";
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
 * **Same options as the server, and since 2026-11-22 that is a shared list
 * rather than a shared absence.** Both passes forbid `FORBIDDEN_BODY_HTML_TAGS`
 * from `core/sanitize-html.ts` and add nothing else. The two must match, and
 * not symmetrically: a render pass *stricter* than the write pass shows less
 * than the column holds with nothing saying which pass dropped what, while a
 * render pass *looser* than it is the only thing in front of a row that reached
 * the database some other way. Passing `USE_PROFILES: { html: true }` here is
 * the first mistake; dropping the `FORBID_TAGS` line is the second.
 *
 * Note what the defaults already dropped upstream: `<style>` blocks and
 * `<head>` do not survive them, so a mail's own stylesheet is long gone and
 * this renders with the page's typography. That is a styling decision left
 * open, not a sanitiser setting to loosen.
 *
 * **The wrapper's `contain` is the other half of the same finding**, and it is
 * CSS rather than sanitising because the thing it stops is legitimate in an
 * email. `style="position:fixed;inset:0;z-index:99999"` survives both passes —
 * it runs no code — and without containment it lifts a stranger's markup out of
 * this card and paints it over the whole window, taking the NavBar and the
 * "From" line with it, so nothing on screen says the words came from an email.
 * Paint containment makes this element the containing block for fixed and
 * absolutely positioned descendants, so the worst a body can now do is fill its
 * own card. `overflow-hidden` comes with it because containment clips rather
 * than scrolls. **Verified in a real browser, not in jsdom** — jsdom does no
 * layout, so no test in this file can see it.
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
      className="overflow-hidden [contain:layout_paint]"
      dangerouslySetInnerHTML={{
        __html: DOMPurify.sanitize(ticket.bodyHtmlSanitized, {
          FORBID_TAGS: [...FORBIDDEN_BODY_HTML_TAGS],
        }),
      }}
    />
  );
}
