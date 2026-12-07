// ─────────────────────────────────────────────────────────────────────────────
// Ops console configuration.
//
// Two ways in, each optional:
//   OPS_EMAILS     comma list of operator addresses allowed to sign in to the
//                  web console with an emailed code.
//   OPS_API_TOKEN  bearer token for automation and UI tests, >= 32 chars.
//
// Neither set = the console is OFF: every /api/ops route answers 503 and the
// pages say so. Set but malformed = the server refuses to start (see
// src/instrumentation.ts), because a half-configured allowlist fails in the
// worst direction - an address typo silently locks the team out on launch day,
// and a short token is a guessable key to every passport in the system.
// ─────────────────────────────────────────────────────────────────────────────

type Environment = Record<string, string | undefined>;

const EMAIL_RE = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;
export const MIN_API_TOKEN_CHARS = 32;

/** Lowercased allowlist. Invalid entries are dropped here and reported by
 *  opsConfigErrors, which stops a production start before this matters. */
export function opsEmails(env: Environment = process.env): Set<string> {
  const out = new Set<string>();
  for (const raw of (env.OPS_EMAILS ?? "").split(",")) {
    const email = raw.trim().toLowerCase();
    if (EMAIL_RE.test(email)) out.add(email);
  }
  return out;
}

/** The automation token, or null when unset or too short to trust. */
export function opsApiToken(env: Environment = process.env): string | null {
  const token = env.OPS_API_TOKEN?.trim() ?? "";
  return token.length >= MIN_API_TOKEN_CHARS ? token : null;
}

export function isOpsConfigured(env: Environment = process.env): boolean {
  return opsEmails(env).size > 0 || opsApiToken(env) !== null;
}

export function opsConfigErrors(env: Environment = process.env): string[] {
  const errors: string[] = [];
  const emails = env.OPS_EMAILS?.trim();
  if (emails) {
    const bad = emails
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !EMAIL_RE.test(s.toLowerCase()));
    if (bad.length) errors.push(`OPS_EMAILS has ${bad.length} invalid address(es)`);
  }
  const token = env.OPS_API_TOKEN?.trim();
  if (token && token.length < MIN_API_TOKEN_CHARS) {
    errors.push(`OPS_API_TOKEN must be at least ${MIN_API_TOKEN_CHARS} characters`);
  }
  return errors;
}
