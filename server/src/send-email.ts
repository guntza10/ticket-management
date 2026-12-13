/**
 * Sending one email, and nothing about what it says.
 *
 * At `src/` root rather than in `src/tickets/` because it reads no table and
 * knows no resource: a caller hands it an address and two strings. The first
 * thing outside tickets that has to mail somebody can import it where it is.
 */

import sgClient from "@sendgrid/client";
import sgMail from "@sendgrid/mail";

// Absent is allowed, the same decision OPENAI_API_KEY records: a missing one
// breaks a background job that logs and retries, not every request the server
// answers. The provider refuses the call and the queue records why.
const apiKey = process.env.SENDGRID_API_KEY ?? "";

/**
 * The address every message is sent from, which SendGrid refuses unless it is
 * a Sender Identity verified on the account.
 */
const fromEmail = process.env.SENDGRID_FROM_EMAIL ?? "";

// The E2E run points this at a port with nothing on it, so a test can never
// mail a real person — the shape OPENAI_BASE_URL already uses. Unset in dev
// and production, where the library's own default applies.
const baseUrl = process.env.SENDGRID_BASE_URL;

/**
 * A bound on one call, because the library sets none: its `defaultRequest`
 * carries no `timeout` (measured), so a half-open connection would hold the
 * job until pg-boss expired it. Generous for an API that answers in under a
 * second.
 */
const TIMEOUT_MS = 15_000;

const FROM_NAME = "Ticket Management Support";

// **`setApiKey` must come first, and that is not a style choice.** It calls
// `setDefaultRequest('baseUrl', …)` itself, so it overwrites the line below —
// measured both orders: key first keeps 127.0.0.1:9, key last restores
// api.sendgrid.com and the E2E run would mail real people. `setTimeout` does
// not reset it, so it is free to sit last.
sgClient.setApiKey(apiKey);

if (baseUrl) {
  sgClient.setDefaultRequest("baseUrl", baseUrl);
}

sgMail.setClient(sgClient);
sgMail.setTimeout(TIMEOUT_MS);

type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
};

/**
 * Hands one message to SendGrid. Throws on anything that is not an accepted
 * send — a refused key, an unverified `from`, a provider that is down — so a
 * caller cannot mistake "nothing happened" for "delivered".
 *
 * **Accepted is not delivered.** It resolves when SendGrid takes the message,
 * which is before any recipient server has seen it; a block at that server is
 * recorded only in SendGrid's own activity feed. See the root CLAUDE.md's
 * Known gaps for what that leaves this app unable to say.
 */
export async function sendEmail({
  to,
  subject,
  text,
}: OutgoingEmail): Promise<void> {
  await sgMail.send({
    to,
    from: { email: fromEmail, name: FROM_NAME },
    subject,
    text,
  });
}
