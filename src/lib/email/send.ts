import { getResendConfig } from "@/lib/gcp-config";
import { escapeHtml } from "@/lib/email/template";

// The one way server code sends email (contract section 9).
//
// Transport, first configured wins:
//   1. Resend (RESEND_API_KEY + EMAIL_FROM), plain REST.
//   2. Gmail API through the Workspace seat (GMAIL_* + EMAIL_FROM), the
//      existing sender in ./gmail.ts.
//   3. Neither: EmailUnavailableError, which routes turn into a 503 with a
//      specific code. Never a silent drop: a sign-in code that was "sent" to
//      nowhere is a person staring at an empty inbox.
//
// Configuration is validated at start-up by gcp-config (the "email"
// capability), so here a configured transport is assumed well-formed.

export class EmailUnavailableError extends Error {}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type Environment = Record<string, string | undefined>;

export function emailTransport(env: Environment = process.env): "resend" | "gmail" | null {
  if (env.RESEND_API_KEY?.trim()) return "resend";
  if (env.GMAIL_DELEGATED_USER?.trim() && env.GMAIL_SERVICE_ACCOUNT_EMAIL?.trim()) return "gmail";
  return null;
}

export function isEmailConfigured(env: Environment = process.env): boolean {
  return emailTransport(env) !== null;
}

const ADDRESS_RE = /^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/;

/** Sends one message and returns the provider's message id. Throws
 *  EmailUnavailableError when no transport is configured, and a plain Error
 *  when the provider refuses or cannot be reached. */
export async function sendEmail(message: EmailMessage): Promise<{ id: string }> {
  const to = message.to.trim().toLowerCase();
  if (!ADDRESS_RE.test(to)) throw new Error("recipient is not a valid email address");
  if (/[\r\n]/.test(message.subject)) throw new Error("subject contains a newline");

  switch (emailTransport()) {
    case "resend":
      return sendViaResend({ ...message, to });
    case "gmail": {
      // Imported on demand: gmail.ts is `server-only` and pulls in
      // google-auth-library, neither of which a Resend deployment needs.
      const { sendWorkspaceEmail } = await import("@/lib/email/gmail");
      const html =
        message.html ??
        `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6">${escapeHtml(message.text).replace(/\n/g, "<br>")}</div>`;
      return { id: await sendWorkspaceEmail({ to, subject: message.subject, text: message.text, html }) };
    }
    default:
      throw new EmailUnavailableError("No email transport is configured");
  }
}

async function sendViaResend(message: EmailMessage): Promise<{ id: string }> {
  const { apiKey, from } = getResendConfig();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // Resend's error body names the problem (unverified domain, bad key) and
    // never echoes the message, so it is safe and useful to log.
    const detail = await res.text().catch(() => "");
    throw new Error(`Resend send failed (${res.status}) ${detail.slice(0, 200)}`);
  }
  const body = (await res.json().catch(() => ({}))) as { id?: unknown };
  return { id: typeof body.id === "string" ? body.id : "" };
}
