import { clientRateLimitKey } from "@/lib/client-ip";
import { reviewLogin } from "@/lib/auth/config";
import { fail, json, normaliseEmail, readObject, unavailable } from "@/lib/auth/http";
import { AuthStoreUnavailableError, newEmailCode, startEmailCode } from "@/lib/auth/store";
import { EmailUnavailableError, isEmailConfigured, sendEmail } from "@/lib/email/send";
import { renderEmail } from "@/lib/email/template";

// POST /api/auth/email/start {email} -> {ok: true}
//
// Sends a 6-digit sign-in code. The same answer comes back whether or not the
// address has an account, so this cannot be used to learn who has signed up.
//
// App Review: for exactly REVIEW_EMAIL nothing is sent; the stored code is
// REVIEW_CODE, and verify then works as for anyone else (5 attempts, 10
// minutes). Arming the code here, rather than accepting REVIEW_CODE at verify
// unconditionally, keeps the attempt limit in force for that address. It skips
// the per-address request limit (a stranger spamming the review address must
// not lock the reviewer out by asking for codes) but keeps the per-IP one.
// Asking again while a review code is live does NOT reset its 5 attempts, and
// wrong guesses count towards a 24-hour lock (see "Wrong-code caps" in
// lib/auth/store.ts), because the review code itself never changes.

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");
  const email = normaliseEmail(body.email);
  if (!email) return fail(400, "invalid_email", "Enter a valid email address.");

  const review = reviewLogin();
  const isReview = review?.email === email;
  const dev = process.env.NODE_ENV !== "production";

  // Checked before any state is written, so an unsendable request neither
  // spends the person's hourly quota nor leaves a live code nobody received.
  if (!isReview && !dev && !isEmailConfigured()) {
    return fail(503, "email_unavailable", "Email sign-in is unavailable right now. Please use Sign in with Apple.");
  }

  const code = isReview && review ? review.code : newEmailCode();
  try {
    const started = await startEmailCode(email, clientRateLimitKey(req), code, { review: isReview });
    if (!started.ok) {
      // Same status and code for both, so the app needs no change; only the
      // wording differs.
      const message =
        started.reason === "locked"
          ? "Too many wrong codes were entered for this email. Please try again later."
          : "Too many codes requested. Please try again later.";
      return fail(429, "rate_limited", message, { retryAfter: started.retryAfter });
    }
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }

  if (isReview) return json({ ok: true });
  if (dev) console.info(`[auth] dev email code for ${email}: ${code}`);

  const { html, text } = renderEmail({
    heading: "Your sign-in code",
    code,
    paragraphs: [
      "Enter this code in the Earth Visa app. It works for 10 minutes.",
      "If you did not ask for it, you can ignore this email.",
    ],
  });
  try {
    await sendEmail({ to: email, subject: `Your Earth Visa code: ${code}`, text, html });
  } catch (err) {
    // Without a transport in development the console line above IS delivery.
    if (err instanceof EmailUnavailableError && dev) return json({ ok: true });
    console.error("[auth] sign-in code email failed:", err instanceof Error ? err.message : err);
    return fail(503, "email_unavailable", "Could not send the code right now. Please try again shortly.");
  }
  return json({ ok: true });
}
