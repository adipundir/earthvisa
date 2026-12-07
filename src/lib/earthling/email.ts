import { EmailUnavailableError, isEmailConfigured, sendEmail } from "@/lib/email/send";
import { escapeHtml } from "@/lib/email/template";

export type SendResult =
  | { ok: true; id: string }
  | { ok: false; error: string }
  | { ok: false; skipped: true };

export async function sendClaimVerificationEmail(opts: {
  to: string;
  username: string;
  reach: number;
  percentile: number;
  verifyUrl: string;
}): Promise<SendResult> {
  // No transport: skipped, not failed. The claim route treats that as "set
  // up without email" rather than an outage.
  if (!isEmailConfigured()) return { ok: false, skipped: true };

  const { to, username, reach, percentile, verifyUrl } = opts;
  const safeUsername = escapeHtml(username);
  const safeVerifyUrl = escapeHtml(verifyUrl);
  // v2 "Instrument" styling: sentence case (no uppercase-tracking chrome),
  // system sans (Archivo isn't email-safe), one red button, quiet meta.
  const html = `
<div style="margin:0 auto;max-width:520px;padding:36px 24px;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#0B0E14">
  <p style="margin:0;font-size:14px;font-weight:700;color:#0B0E14">Earth Visa</p>
  <h1 style="margin:20px 0 0;font-size:26px;line-height:1.25;letter-spacing:-0.02em;font-weight:800">You're @${safeUsername}, citizen of Earth</h1>
  <p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:#525E6E">
    Your reach is <strong style="color:#0B0E14">${reach} destinations</strong> without an embassy visit -
    more than ${percentile}% of the world's passports. One click makes it official:
  </p>
  <p style="margin:26px 0">
    <a href="${safeVerifyUrl}"
       style="display:inline-block;padding:13px 26px;background:#B23528;color:#ffffff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:600">
      Confirm @${username}
    </a>
  </p>
  <p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#525E6E">
    The link expires in 24 hours, after which the name frees up again.
    If you didn't claim this, ignore this email - nothing is published without confirmation.
  </p>
  <p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #E2E6EB;font-size:12.5px;color:#525E6E">
    Earth Visa · visa data from official sources only · <a href="https://earthvisa.in" style="color:#B23528;text-decoration:none">earthvisa.in</a>
  </p>
</div>`;

  try {
    const { id } = await sendEmail({
      to,
      subject: `Confirm @${username} · citizen of Earth with ${reach} destinations`,
      text:
        `Confirm @${username}, citizen of Earth with ${reach} destinations.\n\n` +
        `Open this link within 24 hours:\n${verifyUrl}\n\n` +
        "If you did not claim this, ignore this email.",
      html,
    });
    return { ok: true, id };
  } catch (err) {
    if (err instanceof EmailUnavailableError) return { ok: false, skipped: true };
    console.error(
      "[earthling] email send failed:",
      err instanceof Error ? `${err.name}: ${err.message.slice(0, 300)}` : err,
    );
    return { ok: false, error: "send_failed" };
  }
}
