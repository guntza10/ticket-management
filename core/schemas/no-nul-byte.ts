// The one character Postgres `text` cannot store, named once so the three
// schemas that must refuse it cannot disagree about how.
//
// U+0000 is a legal JSON string and a legal `z.string()`, and `.trim()` does
// not remove it — it is not JS whitespace. So without a guard it travels all
// the way to the query, and the driver throws
// `invalid byte sequence for encoding "UTF8": 0x00` as a **DriverAdapterError**,
// which is *not* a `PrismaClientKnownRequestError`. No route's catch matches
// that shape, so the rethrow runs and the route answers `500 internal_error`
// where it promised a 400 — logging a driver error per request, with no rate
// limit in front of it.
//
// **It is a predicate rather than a zod refinement, and the messages stay with
// the callers.** The three readers below differ in who sees the failure: the
// reply form renders its sentence under the textarea, while the other two
// answer `invalid_body` / `invalid_query` and show nobody anything. Sharing the
// prose would share something only one caller renders — the opposite of
// `PASSWORD_MIN_LENGTH` / `PASSWORD_TOO_SHORT` in `./users.ts`, where both
// readers print the same words and so share them.
//
// Readers, and the count is why this file exists: `search` in `./tickets.ts`,
// `assignedToId` in `server/src/tickets/tickets.routes.ts`, and `body` in
// `./replies.ts`. The Known-gaps row that predicted this file named its trigger
// as "a third instance, which is the point at which one guard beats three", and
// the reply body is that third. Until it was written `?search=` had answered
// 500 since filtering landed on 2026-11-19 while `assignedToId` had carried a
// hand-written copy of this check since 2026-11-24 — which is exactly the shape
// the row was warning about.
//
// Imports nothing, like `../sanitize-html.ts`: a plain function, so neither
// workspace has to resolve a library to read it.
//
// **This is the column's own bound, not a tighter guess**, which is the rule it
// is here to serve: a schema bound that is not the column's bound is a 500
// waiting in the gap between them. `text` holds any valid UTF-8 except this
// byte. The matching mistake is recorded next to `updateTicketSchema`, where
// `z.uuid()` was measured and refused for being a claim about an id's *format*
// rather than about the column.
export function hasNulByte(value: string) {
  return value.includes("\u0000");
}
