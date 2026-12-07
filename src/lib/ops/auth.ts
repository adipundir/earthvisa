import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { sendEmail } from "@/lib/email/send";
import { opsApiToken, opsEmails } from "./config";
import { opsQuery, type Row } from "./db";

// ─────────────────────────────────────────────────────────────────────────────
// Operator sign-in.
//
// Email code, restricted to OPS_EMAILS, into a 12 hour session held in the
// `ev_ops` cookie; or `Authorization: Bearer $OPS_API_TOKEN` for automation.
// Schema in scripts/init-ops-db.mjs.
//
// The allowlist is re-read on EVERY session check, not only at sign-in. That is
// the revocation path: removing an address from OPS_EMAILS and redeploying ends
// that person's live sessions at once, with no session table to remember to
// clean.
// ─────────────────────────────────────────────────────────────────────────────

export const OPS_COOKIE = "ev_ops";
export const OPS_SESSION_SECONDS = 12 * 60 * 60;
const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;

export interface Operator {
  id: string;
  kind: "person" | "api";
  /** null for the automation identity. */
  email: string | null;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
}

/** Bound to the email so a hash lifted from one row cannot verify another. */
const codeHash = (email: string, code: string) => sha256(`ops:${email}:${code}`);

const rowToOperator = (r: Row): Operator => ({ id: r.id, kind: r.kind, email: r.email ?? null });

export const normalizeEmail = (v: unknown): string =>
  typeof v === "string" ? v.trim().toLowerCase() : "";

type Sender = (msg: { to: string; subject: string; text: string }) => Promise<unknown>;

/** Issues a code if, and only if, the address is on the allowlist.
 *
 *  The caller ALWAYS answers `{ok: true}`, whatever this returns: a different
 *  answer for allowlisted addresses would turn the sign-in form into an oracle
 *  for who works here. The return value exists for tests and logs only. */
export async function startOpsSignIn(
  rawEmail: string,
  send: Sender = sendEmail,
): Promise<"sent" | "not_allowed" | "throttled" | "send_failed"> {
  const email = normalizeEmail(rawEmail);
  if (!opsEmails().has(email)) return "not_allowed";

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  // Throttle check, request record and code replacement in one statement, so
  // two quick clicks cannot both slip under the limit.
  const issued = await opsQuery(async (sql) => {
    const rows = await sql`
      WITH recent AS (
        SELECT count(*)::int AS n FROM ops_code_requests
        WHERE email = ${email} AND created_at > NOW() - INTERVAL '1 hour'
      ),
      req AS (
        INSERT INTO ops_code_requests (email)
        SELECT ${email} FROM recent WHERE n < ${MAX_SENDS_PER_HOUR}
        RETURNING id
      )
      INSERT INTO ops_codes (email, code_hash, expires_at, attempts)
      SELECT ${email}, ${codeHash(email, code)},
             NOW() + make_interval(mins => ${CODE_TTL_MINUTES}), 0
      FROM req
      ON CONFLICT (email) DO UPDATE
        SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
            attempts = 0, created_at = NOW()
      RETURNING email`;
    return rows.length > 0;
  });
  if (!issued) return "throttled";

  if (process.env.NODE_ENV !== "production") {
    console.info(`[ops] sign-in code for ${email}: ${code}`);
  }
  try {
    await send({
      to: email,
      subject: `Your Earth Visa ops code: ${code}`,
      text: `Your Earth Visa ops console code is ${code}. It works for ${CODE_TTL_MINUTES} minutes.\n\nIf you did not ask for it, ignore this email.`,
    });
    return "sent";
  } catch (err) {
    console.error("[ops] could not send sign-in code", err instanceof Error ? err.message : err);
    return "send_failed";
  }
}

export type VerifyResult =
  | { ok: true; token: string; operator: Operator }
  | { ok: false; code: "code_incorrect"; attemptsRemaining: number }
  | { ok: false; code: "code_expired" | "bad_request" };

/** Checks a code and, on success, opens a session.
 *
 *  Two statements, both conditional. The first spends an attempt and reads the
 *  hash; the second consumes the code AND creates the operator and session in
 *  one CTE, keyed on the hash it just compared - so of two concurrent correct
 *  verifies exactly one gets a session, and a code is strictly one-time.
 *
 *  An address off the allowlist answers exactly like an allowlisted address
 *  that never asked for a code (`code_expired`): no oracle here either. */
export async function verifyOpsSignIn(
  rawEmail: string,
  rawCode: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<VerifyResult> {
  const email = normalizeEmail(rawEmail);
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!/^\d{6}$/.test(code)) return { ok: false, code: "bad_request" };
  if (!opsEmails().has(email)) return { ok: false, code: "code_expired" };

  const [spent] = await opsQuery((sql) => sql`
    UPDATE ops_codes SET attempts = attempts + 1
    WHERE email = ${email}
    RETURNING code_hash, attempts, (expires_at > NOW()) AS live`);
  if (!spent || !spent.live || spent.attempts > MAX_ATTEMPTS) return { ok: false, code: "code_expired" };

  const hash = codeHash(email, code);
  if (!safeEqual(spent.code_hash, hash)) {
    return { ok: false, code: "code_incorrect", attemptsRemaining: MAX_ATTEMPTS - spent.attempts };
  }

  const token = randomBytes(32).toString("base64url");
  const [op] = await opsQuery((sql) => sql`
    WITH consumed AS (
      DELETE FROM ops_codes
      WHERE email = ${email} AND code_hash = ${hash} AND expires_at > NOW()
      RETURNING email
    ),
    op AS (
      INSERT INTO operators (kind, email, last_seen_at)
      SELECT 'person', email, NOW() FROM consumed
      ON CONFLICT (email) WHERE email IS NOT NULL DO UPDATE SET last_seen_at = NOW()
      RETURNING id, kind, email
    ),
    session AS (
      INSERT INTO ops_sessions (token_hash, operator_id, expires_at, ip, user_agent)
      SELECT ${sha256(token)}, id, NOW() + make_interval(secs => ${OPS_SESSION_SECONDS}),
             ${meta.ip ?? null}, ${meta.userAgent?.slice(0, 300) ?? null}
      FROM op
    )
    SELECT id, kind, email FROM op`);
  if (!op) return { ok: false, code: "code_expired" };
  return { ok: true, token, operator: rowToOperator(op) };
}

/** The operator behind a console session, or null. Null also when the address
 *  has since left OPS_EMAILS (see the header). */
export async function operatorForSession(token: string | undefined | null): Promise<Operator | null> {
  if (!token || token.length > 200) return null;
  const [row] = await opsQuery((sql) => sql`
    SELECT o.id, o.kind, o.email
    FROM ops_sessions s JOIN operators o ON o.id = s.operator_id
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > NOW()`);
  if (!row || row.kind !== "person" || !opsEmails().has(row.email)) return null;
  return rowToOperator(row);
}

let apiOperatorId: string | null = null;

/** The automation identity, if the bearer matches OPS_API_TOKEN. Its row is
 *  created on first use and its id cached for the life of the process; it
 *  never changes once created (operators_one_api). */
export async function operatorForBearer(token: string): Promise<Operator | null> {
  const expected = opsApiToken();
  if (!expected || !safeEqual(sha256(token), sha256(expected))) return null;
  if (!apiOperatorId) {
    const [row] = await opsQuery((sql) => sql`
      INSERT INTO operators (kind, last_seen_at) VALUES ('api', NOW())
      ON CONFLICT (kind) WHERE kind = 'api' DO UPDATE SET last_seen_at = NOW()
      RETURNING id`);
    apiOperatorId = row.id as string;
  }
  return { id: apiOperatorId, kind: "api", email: null };
}

export function cookieValue(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** API auth: a bearer header is decisive when present (automation never relies
 *  on a cookie it did not ask for); otherwise the console cookie. */
export async function authenticateOps(req: Request): Promise<Operator | null> {
  const auth = req.headers.get("authorization");
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    return m ? operatorForBearer(m[1].trim()) : null;
  }
  return operatorForSession(cookieValue(req, OPS_COOKIE));
}

export async function endOpsSession(token: string | null | undefined): Promise<void> {
  if (!token || token.length > 200) return;
  await opsQuery((sql) => sql`DELETE FROM ops_sessions WHERE token_hash = ${sha256(token)}`);
}

export function opsCookieOptions(maxAge = OPS_SESSION_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}
