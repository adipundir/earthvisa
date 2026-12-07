import { appleTokenConfig } from "@/lib/auth/apple-tokens";

// Start-up validation for the account capabilities this slice adds. Same rule
// as gcp-config.ts: absent is off, present must be complete and valid, or the
// server refuses to start rather than fail on a real person's first sign-in.

type Environment = Record<string, string | undefined>;

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** App Review sign-in. Both or neither: one without the other is a typo that
 *  would leave the reviewer locked out with nothing in the logs. */
export function reviewLogin(env: Environment = process.env): { email: string; code: string } | null {
  const email = env.REVIEW_EMAIL?.trim().toLowerCase() ?? "";
  const code = env.REVIEW_CODE?.trim() ?? "";
  if (!email && !code) return null;
  if (!email || !code) throw new Error("REVIEW_EMAIL and REVIEW_CODE must be set together");
  if (!EMAIL_RE.test(email)) throw new Error("REVIEW_EMAIL must be an email address");
  if (!/^\d{6}$/.test(code)) throw new Error("REVIEW_CODE must be 6 digits");
  return { email, code };
}

export function authConfigErrors(env: Environment = process.env): string[] {
  const errors: string[] = [];
  for (const check of [reviewLogin, appleTokenConfig]) {
    try {
      check(env);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return errors;
}
