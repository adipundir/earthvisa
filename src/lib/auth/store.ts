import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

// ─────────────────────────────────────────────────────────────────────────────
// Account store - Postgres, via the shared wire-protocol client in lib/db.
//
// Backs the iOS app's sign-in. Accounts exist ONLY to carry what a server has
// to hold: application progress across devices, documents, and applications
// filed on someone's behalf. Nothing about answering "do I need a visa"
// touches this file, and nothing here may ever become required to get an
// answer.
//
// Three identifiers, for different jobs:
//   apple_sub  - Apple's stable subject claim. Survives an email change and is
//                the join key for Sign in with Apple.
//   email      - when email_verified, the join key for email-code sign-in
//                (one account per verified address) and the only address
//                ever mailed. An unverified address is just a stored string.
//   phone      - E.164. Kept for the phone sign-in that still exists.
//
// Security contract:
//   - OTP codes are stored as a SHA-256 hash, never in plaintext, so a database
//     read cannot be replayed into someone's account.
//   - Phone codes are compared with timingSafeEqual; email codes in SQL (see
//     codeFailure for why that is equally safe).
//   - Attempts are counted server-side and the row is consumed on success, so a
//     code is strictly one-time even under concurrent verifies.
//   - Session tokens are stored hashed for the same reason as codes.
// Schema is created by scripts/init-auth-db.mjs.
// ─────────────────────────────────────────────────────────────────────────────

export class AuthStoreUnavailableError extends Error {}

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new AuthStoreUnavailableError("Database is not configured");
  if (!sqlClient) sqlClient = makeSql();
  return sqlClient;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

async function writeQuery<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await fn(db());
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) throw err;
    throw new AuthStoreUnavailableError(
      err instanceof Error ? err.message : "database write failed",
    );
  }
}

export interface Account {
  id: string;
  phone: string | null;
  email: string | null;
  /** True when the address was proved: an email code, or Apple's verified
   *  claim. Only verified addresses sign anyone in or receive mail. */
  emailVerified: boolean;
  displayName: string | null;
  createdAt: string;
}

function rowToAccount(r: Row): Account {
  return {
    id: r.id,
    phone: r.phone ?? null,
    email: r.email ?? null,
    emailVerified: r.email_verified === true,
    displayName: r.display_name ?? null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Constant-time compare of two hex digests of equal length. */
function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

// ── One-time codes ───────────────────────────────────────────────────────────

/** How long a code stays valid. Long enough for a slow SMS, short enough that a
 *  shoulder-surfed code is not useful later. */
const CODE_TTL_MINUTES = 10;
/** Wrong guesses allowed before the code is burned. A 6-digit code has a
 *  1-in-1,000,000 space, so 5 tries is not a meaningful brute-force window
 *  while still forgiving a genuine mistype. */
const MAX_ATTEMPTS = 5;

export interface CodeIssued {
  code: string;
  expiresAt: Date;
}

/** Issues a code for a phone number, replacing any outstanding one.
 *
 *  Replacing rather than adding matters: without it, requesting a second code
 *  would leave the first still valid, and every resend would widen the window
 *  of live codes rather than refresh it. */
export async function issuePhoneCode(phone: string): Promise<CodeIssued> {
  // randomInt over a string would bias; six digits from rejection-free modulo
  // of 4 bytes is fine here because the space (10^6) divides evenly enough that
  // the bias is far below anything exploitable, and the code is rate-limited,
  // single-use and short-lived regardless.
  const code = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
  const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60_000);
  await writeQuery(async (sql) => {
    await sql`DELETE FROM auth_codes WHERE phone = ${phone}`;
    await sql`
      INSERT INTO auth_codes (phone, code_hash, expires_at, attempts)
      VALUES (${phone}, ${sha256(code)}, ${expiresAt.toISOString()}, 0)`;
  });
  return { code, expiresAt };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "expired" }
  | { ok: false; reason: "incorrect"; attemptsRemaining: number }
  | { ok: false; reason: "too_many" };

/** Verifies and CONSUMES a code. */
export async function verifyPhoneCode(phone: string, code: string): Promise<VerifyResult> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      SELECT code_hash, expires_at, attempts FROM auth_codes WHERE phone = ${phone} LIMIT 1`) as Row[];
    if (!rows.length) return { ok: false, reason: "expired" } as VerifyResult;

    const row = rows[0];
    if (new Date(row.expires_at).getTime() < Date.now()) {
      await sql`DELETE FROM auth_codes WHERE phone = ${phone}`;
      return { ok: false, reason: "expired" } as VerifyResult;
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      await sql`DELETE FROM auth_codes WHERE phone = ${phone}`;
      return { ok: false, reason: "too_many" } as VerifyResult;
    }

    if (!safeEqualHex(row.code_hash, sha256(code))) {
      // Increment in the database rather than in memory: two concurrent wrong
      // guesses must both count.
      const updated = (await sql`
        UPDATE auth_codes SET attempts = attempts + 1
        WHERE phone = ${phone} RETURNING attempts`) as Row[];
      const attempts = updated.length ? updated[0].attempts : MAX_ATTEMPTS;
      return {
        ok: false,
        reason: "incorrect",
        attemptsRemaining: Math.max(0, MAX_ATTEMPTS - attempts),
      } as VerifyResult;
    }

    // Consume on success, so the same code cannot be redeemed twice.
    await sql`DELETE FROM auth_codes WHERE phone = ${phone}`;
    return { ok: true } as VerifyResult;
  });
}

// ── Rate limiting ────────────────────────────────────────────────────────────

/** Counts code requests in the last hour for a phone or an IP.
 *
 *  Both are limited. Per-phone stops someone being SMS-bombed by a stranger
 *  typing their number; per-IP stops one actor burning the SMS budget across
 *  many numbers, which is a direct financial attack rather than merely abuse. */
export async function recordCodeRequest(phone: string, ip: string): Promise<{
  phoneCount: number;
  ipCount: number;
}> {
  return writeQuery(async (sql) => {
    await sql`INSERT INTO auth_code_requests (phone, ip) VALUES (${phone}, ${ip})`;
    const rows = (await sql`
      SELECT
        COUNT(*) FILTER (WHERE phone = ${phone}) AS phone_count,
        COUNT(*) FILTER (WHERE ip = ${ip})       AS ip_count
      FROM auth_code_requests
      WHERE created_at > NOW() - INTERVAL '1 hour'`) as Row[];
    return {
      phoneCount: Number(rows[0]?.phone_count ?? 0),
      ipCount: Number(rows[0]?.ip_count ?? 0),
    };
  });
}

export const MAX_CODES_PER_PHONE_PER_HOUR = 5;
export const MAX_CODES_PER_IP_PER_HOUR = 20;

// ── Email codes ──────────────────────────────────────────────────────────────
//
// Same security contract as phone codes (hashed, 10 minutes, 5 attempts,
// one live code per address), but every step is ONE statement, so concurrent
// requests cannot interleave between a read and a write.

export const MAX_EMAIL_CODES_PER_EMAIL_PER_HOUR = 5;
export const MAX_EMAIL_CODES_PER_IP_PER_HOUR = 20;

// ── Wrong-code caps ──────────────────────────────────────────────────────────
//
// The per-code limit (5 guesses) resets whenever a new code is issued, so on
// its own it caps guessing at 25 an hour per address for ever. Every wrong
// guess is therefore also written to auth_email_failures, which issuing a code
// never touches, and two rolling limits read it:
//
//   - per address, 24 hours: at the cap the address is locked. start refuses
//     to issue a code and verify/link refuse every code, right or wrong, until
//     the oldest counted failure is 24 hours old. Refusing a correct code too
//     is the point: otherwise guessing would simply continue past the cap.
//   - per IP (/64 for IPv6), 1 hour: stops one network guessing across many
//     addresses. It never locks a person out, only that network.
//
// A stranger can lock an address out for a day by spending 30 wrong guesses
// on it. That is the accepted price of a ceiling: without one a 6-digit code
// falls to patience. Sign in with Apple is unaffected.
//
// The App Review address has its own, lower cap, because its code never
// changes and its address may be public. An operator lifts a lock with
//   DELETE FROM auth_email_failures WHERE email = '<address>';
// (and, for the review address, DELETE FROM auth_email_codes WHERE email = ...
// to clear a code burned by five wrong guesses).

export const MAX_EMAIL_FAILURES_PER_EMAIL_PER_DAY = 30;
export const MAX_REVIEW_FAILURES_PER_DAY = 10;
export const MAX_EMAIL_FAILURES_PER_IP_PER_HOUR = 30;

const failureCap = (review: boolean) =>
  review ? MAX_REVIEW_FAILURES_PER_DAY : MAX_EMAIL_FAILURES_PER_EMAIL_PER_DAY;

/** A uniformly random 6-digit code. */
export function newEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export type StartEmailCodeResult =
  | { ok: true }
  | { ok: false; reason: "rate_limited" | "locked"; retryAfter: number };

/** Rate-limits, records the request and stores the code, atomically.
 *
 *  The limit check, the request row and the code row are one statement so two
 *  concurrent starts cannot both slip under the limit by reading the same
 *  count. A refused request writes nothing (see init-auth-db.mjs for why).
 *
 *  `review` is for the App Review address only. Its code is the fixed
 *  REVIEW_CODE, so:
 *    - the per-address request cap is skipped (a stranger spamming the address
 *      must not lock the reviewer out by asking for codes); the per-IP cap and
 *      the failure lock still apply;
 *    - a live code is left exactly as it is, attempts included. Re-requesting
 *      used to reset the attempt counter, which gave an attacker 5 fresh
 *      guesses at the same, never-changing code on every request. Now a code's
 *      5 guesses last its whole 10 minutes, and only an expired code (or a
 *      changed REVIEW_CODE) is replaced. */
export async function startEmailCode(
  email: string,
  ip: string,
  code: string,
  { review = false }: { review?: boolean } = {},
): Promise<StartEmailCodeResult> {
  const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString();
  const emailLimit = review ? 2_147_483_647 : MAX_EMAIL_CODES_PER_EMAIL_PER_HOUR;
  const cap = failureCap(review);
  return writeQuery(async (sql) => {
    const rows = (await sql`
      WITH counts AS (
        SELECT
          COUNT(*) FILTER (WHERE email = ${email}) AS e_count,
          COUNT(*) FILTER (WHERE ip = ${ip})       AS i_count,
          MIN(created_at) FILTER (WHERE email = ${email}) AS e_oldest,
          MIN(created_at) FILTER (WHERE ip = ${ip})       AS i_oldest
        FROM auth_email_code_requests
        WHERE created_at > NOW() - INTERVAL '1 hour'
      ), lock AS (
        -- Lifts when the cap-th newest failure is 24 hours old.
        SELECT
          (SELECT COUNT(*) FROM auth_email_failures
            WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours') AS f_count,
          (SELECT created_at FROM auth_email_failures
            WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC OFFSET ${cap - 1}::int LIMIT 1) AS f_edge
      ), allowed AS (
        SELECT 1 FROM counts, lock
        WHERE e_count < ${emailLimit}::int AND i_count < ${MAX_EMAIL_CODES_PER_IP_PER_HOUR}::int
          AND f_count < ${cap}::int
      ), req AS (
        INSERT INTO auth_email_code_requests (email, ip)
        SELECT ${email}, ${ip} FROM allowed
        RETURNING id
      ), code AS (
        INSERT INTO auth_email_codes (email, code_hash, expires_at, attempts)
        SELECT ${email}, ${sha256(code)}, ${expiresAt}::timestamptz, 0 FROM allowed
        ON CONFLICT (email) DO UPDATE SET
          code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
          attempts = 0, created_at = NOW()
        WHERE NOT ${review}::boolean
          OR auth_email_codes.expires_at <= NOW()
          OR auth_email_codes.code_hash <> EXCLUDED.code_hash
        RETURNING email
      )
      SELECT
        EXISTS (SELECT 1 FROM req) AS allowed,
        lock.f_count >= ${cap}::int AS locked,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
          CASE
            WHEN lock.f_count >= ${cap}::int THEN lock.f_edge + INTERVAL '24 hours'
            WHEN e_count >= ${emailLimit}::int THEN e_oldest + INTERVAL '1 hour'
            ELSE i_oldest + INTERVAL '1 hour'
          END - NOW()))))::int AS retry_after
      FROM counts, lock`) as Row[];
    const r = rows[0];
    if (r?.allowed) return { ok: true };
    return {
      ok: false,
      reason: r?.locked ? "locked" : "rate_limited",
      retryAfter: Number(r?.retry_after ?? 3600),
    };
  });
}

export type CodeFailure =
  | { ok: false; reason: "expired" }
  | { ok: false; reason: "incorrect"; attemptsRemaining: number }
  | { ok: false; reason: "locked" | "rate_limited"; retryAfter: number };

export type EmailVerifyResult = { ok: true; account: Account } | CodeFailure;

/** Reads the code half of an email verification statement. Both statements
 *  below share it: `hit` consumes the code when it matches; `miss` counts a
 *  wrong guess. They are mutually exclusive by `code_hash`, and both re-check
 *  `attempts < 5` under the row lock, so concurrent guesses can never exceed
 *  five in total and a code is redeemed at most once.
 *
 *  Both statements also share the `guard` CTE (see "Wrong-code caps"): when
 *  the address is locked or the IP is over its failure limit, neither `hit`
 *  nor `miss` runs, so nothing is checked, counted or consumed.
 *
 *  The hash comparison happens in SQL rather than with timingSafeEqual. The
 *  value compared is SHA-256 of a guess, which an attacker cannot steer
 *  towards a chosen prefix of the stored hash, and guesses are capped at five,
 *  so there is no timing signal worth having.
 *
 *  Returns null on a hit, so the caller decides what success means. */
function codeFailure(r: Row | undefined): CodeFailure | null {
  if (r?.locked) {
    return { ok: false, reason: "locked", retryAfter: Math.max(1, Number(r.retry_after ?? 86_400)) };
  }
  if (r?.ip_limited) {
    return { ok: false, reason: "rate_limited", retryAfter: Math.max(1, Number(r.retry_after ?? 3600)) };
  }
  if (r?.hit) return null;
  if (r?.miss_attempts != null) {
    if (r.locks_now) {
      console.warn(`[auth] email sign-in locked for 24h after repeated wrong codes (${r.locks_now})`);
    }
    return {
      ok: false,
      reason: "incorrect",
      attemptsRemaining: Math.max(0, MAX_ATTEMPTS - Number(r.miss_attempts)),
    };
  }
  // No live code: never issued, already used, expired, or burned by five wrong
  // guesses. All of them mean the same thing to the person: ask for a new one.
  return { ok: false, reason: "expired" };
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "23505";
}

/** Verifies and consumes a code, then finds or creates the account for that
 *  verified address: all in one statement, so a consumed code always yields
 *  an account. Creating on first verify is the whole sign-up.
 *
 *  `review` marks the App Review address. Its correct code is kept instead of
 *  consumed: several reviewers (or test runners) sign into that one account at
 *  once, and consuming the shared code made every sign-in after the first fail
 *  until someone asked for a code again. Wrong codes still count attempts and
 *  still burn it, and it has the lower failure cap. The row lock in `matched`
 *  keeps the normal path single-use: a concurrent verify waits, then finds the
 *  row gone. */
export async function verifyEmailCode(
  email: string,
  code: string,
  ip: string,
  { review = false }: { review?: boolean } = {},
): Promise<EmailVerifyResult> {
  const cap = failureCap(review);
  return writeQuery(async (sql) => {
    const rows = (await sql`
      WITH guard AS (
        SELECT
          (SELECT COUNT(*) FROM auth_email_failures
            WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours') AS f_count,
          (SELECT created_at FROM auth_email_failures
            WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC OFFSET ${cap - 1}::int LIMIT 1) AS f_edge,
          (SELECT COUNT(*) FROM auth_email_failures
            WHERE ip = ${ip} AND created_at > NOW() - INTERVAL '1 hour') AS i_count,
          (SELECT created_at FROM auth_email_failures
            WHERE ip = ${ip} AND created_at > NOW() - INTERVAL '1 hour'
            ORDER BY created_at DESC OFFSET ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR - 1}::int LIMIT 1) AS i_edge
      ), open AS (
        SELECT 1 FROM guard
        WHERE f_count < ${cap}::int AND i_count < ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR}::int
      ), matched AS (
        SELECT email FROM auth_email_codes
        WHERE email = ${email} AND code_hash = ${sha256(code)}
          AND expires_at > NOW() AND attempts < ${MAX_ATTEMPTS}::int
          AND EXISTS (SELECT 1 FROM open)
        FOR UPDATE
      ), consumed AS (
        DELETE FROM auth_email_codes
        WHERE NOT ${review}::boolean AND email IN (SELECT email FROM matched)
        RETURNING email
      ), miss AS (
        UPDATE auth_email_codes SET attempts = attempts + 1
        WHERE email = ${email} AND code_hash <> ${sha256(code)}
          AND expires_at > NOW() AND attempts < ${MAX_ATTEMPTS}::int
          AND EXISTS (SELECT 1 FROM open)
        RETURNING attempts
      ), failed AS (
        INSERT INTO auth_email_failures (email, ip)
        SELECT ${email}, ${ip} FROM miss
        RETURNING 1
      ), acct AS (
        INSERT INTO accounts (email, email_verified)
        SELECT email, TRUE FROM matched
        ON CONFLICT ((lower(email))) WHERE email_verified
        DO UPDATE SET email_verified = TRUE
        RETURNING *
      )
      SELECT
        EXISTS (SELECT 1 FROM matched) AS hit,
        (SELECT attempts FROM miss) AS miss_attempts,
        (SELECT row_to_json(acct) FROM acct) AS account,
        guard.f_count >= ${cap}::int AS locked,
        guard.i_count >= ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR}::int AS ip_limited,
        CASE WHEN guard.f_count + 1 = ${cap}::int AND EXISTS (SELECT 1 FROM miss)
          THEN ${review ? "review address" : "an address"}::text END AS locks_now,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
          CASE WHEN guard.f_count >= ${cap}::int THEN guard.f_edge + INTERVAL '24 hours'
               ELSE guard.i_edge + INTERVAL '1 hour' END - NOW()))))::int AS retry_after
      FROM guard`) as Row[];
    const r = rows[0];
    return codeFailure(r) ?? { ok: true, account: rowToAccount(r.account) };
  });
}

export type LinkEmailResult =
  | EmailVerifyResult
  | { ok: false; reason: "email_taken" }
  | { ok: false; reason: "no_such_account" };

/** Verifies a code and sets that address, verified, on an existing account.
 *
 *  The code is checked BEFORE whether the address is taken is revealed, so
 *  this cannot be used to probe which addresses have accounts without reading
 *  their mail. A correct code for a taken address is still consumed: the
 *  conflict is permanent, so there is nothing a retry could achieve.
 *
 *  Wrong guesses here count against the same failure caps as verify: a hit
 *  answers "email_taken" rather than "incorrect", so this route is a code
 *  oracle too and must not be a way around the lock. */
export async function linkEmailToAccount(
  accountId: string,
  email: string,
  code: string,
  ip: string,
  { review = false }: { review?: boolean } = {},
): Promise<LinkEmailResult> {
  const cap = failureCap(review);
  return writeQuery(async (sql) => {
    let rows: Row[];
    try {
      rows = (await sql`
        WITH guard AS (
          SELECT
            (SELECT COUNT(*) FROM auth_email_failures
              WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours') AS f_count,
            (SELECT created_at FROM auth_email_failures
              WHERE email = ${email} AND created_at > NOW() - INTERVAL '24 hours'
              ORDER BY created_at DESC OFFSET ${cap - 1}::int LIMIT 1) AS f_edge,
            (SELECT COUNT(*) FROM auth_email_failures
              WHERE ip = ${ip} AND created_at > NOW() - INTERVAL '1 hour') AS i_count,
            (SELECT created_at FROM auth_email_failures
              WHERE ip = ${ip} AND created_at > NOW() - INTERVAL '1 hour'
              ORDER BY created_at DESC OFFSET ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR - 1}::int LIMIT 1) AS i_edge
        ), open AS (
          SELECT 1 FROM guard
          WHERE f_count < ${cap}::int AND i_count < ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR}::int
        ), hit AS (
          DELETE FROM auth_email_codes
          WHERE email = ${email} AND code_hash = ${sha256(code)}
            AND expires_at > NOW() AND attempts < ${MAX_ATTEMPTS}::int
            AND EXISTS (SELECT 1 FROM open)
          RETURNING email
        ), miss AS (
          UPDATE auth_email_codes SET attempts = attempts + 1
          WHERE email = ${email} AND code_hash <> ${sha256(code)}
            AND expires_at > NOW() AND attempts < ${MAX_ATTEMPTS}::int
            AND EXISTS (SELECT 1 FROM open)
          RETURNING attempts
        ), failed AS (
          INSERT INTO auth_email_failures (email, ip)
          SELECT ${email}, ${ip} FROM miss
          RETURNING 1
        ), taken AS (
          SELECT 1 FROM accounts
          WHERE email_verified AND lower(email) = ${email} AND id <> ${accountId}::uuid
        ), upd AS (
          UPDATE accounts SET email = hit.email, email_verified = TRUE
          FROM hit
          WHERE accounts.id = ${accountId}::uuid AND NOT EXISTS (SELECT 1 FROM taken)
          RETURNING accounts.*
        )
        SELECT
          EXISTS (SELECT 1 FROM hit) AS hit,
          (SELECT attempts FROM miss) AS miss_attempts,
          EXISTS (SELECT 1 FROM taken) AS taken,
          (SELECT row_to_json(upd) FROM upd) AS account,
          guard.f_count >= ${cap}::int AS locked,
          guard.i_count >= ${MAX_EMAIL_FAILURES_PER_IP_PER_HOUR}::int AS ip_limited,
          CASE WHEN guard.f_count + 1 = ${cap}::int AND EXISTS (SELECT 1 FROM miss)
            THEN ${review ? "review address" : "an address"}::text END AS locks_now,
          GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
            CASE WHEN guard.f_count >= ${cap}::int THEN guard.f_edge + INTERVAL '24 hours'
                 ELSE guard.i_edge + INTERVAL '1 hour' END - NOW()))))::int AS retry_after
        FROM guard`) as Row[];
    } catch (err) {
      // Two accounts linking the same address at the same instant both pass
      // `taken`; the unique index refuses the second. Same answer as above.
      if (isUniqueViolation(err)) return { ok: false, reason: "email_taken" };
      throw err;
    }
    const r = rows[0];
    const failure = codeFailure(r);
    if (failure) return failure;
    if (r.taken) return { ok: false, reason: "email_taken" };
    if (!r.account) return { ok: false, reason: "no_such_account" };
    return { ok: true, account: rowToAccount(r.account) };
  });
}

// ── Accounts ─────────────────────────────────────────────────────────────────

export async function upsertAccountByPhone(phone: string): Promise<Account> {
  return writeQuery(async (sql) => {
    // The `WHERE phone IS NOT NULL` is NOT decoration: it is what makes this
    // statement legal.
    //
    // `accounts_phone_key` is a PARTIAL unique index, and Postgres will not use
    // a partial index as an ON CONFLICT arbiter unless the conflict target
    // repeats the index predicate exactly. Without it every insert here raised
    // 42P10, "no unique or exclusion constraint matching the ON CONFLICT
    // specification", which `writeQuery` wrapped into AuthStoreUnavailableError
    // and the route reported as "Sign-in is briefly unavailable".
    //
    // So the code was verified, the account was never created, and the failure
    // named the wrong cause. No account could be made by phone on any
    // environment.
    const rows = (await sql`
      INSERT INTO accounts (phone) VALUES (${phone})
      ON CONFLICT (phone) WHERE phone IS NOT NULL
      DO UPDATE SET phone = EXCLUDED.phone
      RETURNING *`) as Row[];
    return rowToAccount(rows[0]);
  });
}

/** Finds or creates the account for an Apple subject.
 *
 *  `email` and `displayName` are COALESCEd rather than assigned, because Apple
 *  returns them only on the very first authorization for an Apple ID and sends
 *  null every time after. Assigning would wipe the name on second sign-in.
 *
 *  `verifiedEmail` (lowercase) is set only when the address came from Apple's
 *  signed token with email_verified. Then, and only then:
 *    - a first Apple sign-in whose address already holds a verified email-code
 *      account LINKS to that account instead of creating a second one. Both
 *      sides proved ownership of the same mailbox, so they are one person, and
 *      two accounts would split their applications across sign-in methods;
 *    - a new account is marked email_verified, unless another account already
 *      holds that verified address (the unique index would refuse it).
 *  An address the client typed is stored but never verified.
 *
 *  One statement: the link UPDATE and the upsert never touch the same row (the
 *  link requires that no row has this apple_sub yet; the upsert's conflict
 *  target is exactly that row). */
export async function upsertAccountByApple(
  appleSub: string,
  email: string | null,
  displayName: string | null,
  verifiedEmail: string | null = null,
): Promise<Account> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      WITH linked AS (
        UPDATE accounts
        SET apple_sub = ${appleSub}, display_name = COALESCE(display_name, ${displayName})
        WHERE ${verifiedEmail}::text IS NOT NULL
          AND apple_sub IS NULL AND email_verified AND lower(email) = ${verifiedEmail}
          AND NOT EXISTS (SELECT 1 FROM accounts WHERE apple_sub = ${appleSub})
        RETURNING *
      ), upserted AS (
        INSERT INTO accounts (apple_sub, email, email_verified, display_name)
        SELECT ${appleSub}, ${email},
               ${verifiedEmail}::text IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM accounts
                 WHERE email_verified AND lower(email) = ${verifiedEmail}
                   AND apple_sub IS DISTINCT FROM ${appleSub}),
               ${displayName}
        WHERE NOT EXISTS (SELECT 1 FROM linked)
        ON CONFLICT (apple_sub) WHERE apple_sub IS NOT NULL
        DO UPDATE SET
          email_verified = CASE
            WHEN accounts.email IS NULL THEN EXCLUDED.email_verified
            WHEN lower(accounts.email) = lower(EXCLUDED.email)
              THEN accounts.email_verified OR EXCLUDED.email_verified
            ELSE accounts.email_verified END,
          email = COALESCE(accounts.email, EXCLUDED.email),
          display_name = COALESCE(accounts.display_name, EXCLUDED.display_name)
        RETURNING *
      )
      SELECT * FROM linked UNION ALL SELECT * FROM upserted`) as Row[];
    return rowToAccount(rows[0]);
  });
}

/** Stores (replaces) the encrypted Apple refresh token. Replacing is right:
 *  Apple issues a new one per authorization and the newest is the one that
 *  is certainly still valid when the account is deleted. */
export async function setAppleRefreshToken(accountId: string, encrypted: string): Promise<void> {
  await writeQuery(
    (sql) => sql`
      UPDATE accounts SET apple_refresh_token_enc = ${encrypted} WHERE id = ${accountId}::uuid`,
  );
}

/** Sets or clears the display name. Returns null when the account is gone. */
export async function updateDisplayName(
  accountId: string,
  displayName: string | null,
): Promise<Account | null> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      UPDATE accounts SET display_name = ${displayName}
      WHERE id = ${accountId}::uuid RETURNING *`) as Row[];
    return rows.length ? rowToAccount(rows[0]) : null;
  });
}

export type LinkPhoneResult =
  | { ok: true; account: Account }
  | { ok: false; reason: "no_such_account" }
  /** The number already belongs to a DIFFERENT account. */
  | { ok: false; reason: "phone_taken" }
  /** Already linked to THIS account - re-running the same link is not an error. */
  | { ok: false; reason: "already_linked" };

/** Attaches a verified phone to an existing account.
 *
 *  `accounts_phone_key` is a partial unique index (init-auth-db.mjs), so a
 *  number that already belongs to another account raises 23505. That must not
 *  reach writeQuery: it would be flattened into AuthStoreUnavailableError and
 *  reported as a 503 "temporarily unavailable" - for a condition that is
 *  PERMANENT. The user retries for ever, and because verifyPhoneCode consumes
 *  the code before this runs, every retry burns a fresh OTP and an SMS. They
 *  end up with two accounts, their filing data split across both.
 *
 *  So the conflict is a first-class result, not an exception. */
export async function linkPhoneToAccount(
  accountId: string,
  phone: string,
): Promise<LinkPhoneResult> {
  return writeQuery(async (sql) => {
    const owner = (await sql`
      SELECT id FROM accounts WHERE phone = ${phone}`) as Row[];
    if (owner.length && String(owner[0].id) !== accountId) {
      return { ok: false, reason: "phone_taken" } as const;
    }
    if (owner.length) return { ok: false, reason: "already_linked" } as const;

    try {
      const rows = (await sql`
        UPDATE accounts SET phone = ${phone} WHERE id = ${accountId}::uuid RETURNING *`) as Row[];
      if (!rows.length) return { ok: false, reason: "no_such_account" } as const;
      return { ok: true, account: rowToAccount(rows[0]) } as const;
    } catch (err) {
      // The SELECT above is not a lock, so two concurrent links of the same
      // number can both pass it. Postgres still refuses the second one; treat
      // that identically rather than as an outage.
      if (isUniqueViolation(err)) {
        return { ok: false, reason: "phone_taken" } as const;
      }
      throw err;
    }
  });
}

// ── Sessions ─────────────────────────────────────────────────────────────────

/** Session lifetime. Long, because being signed out mid-application is a real
 *  cost and there is nothing here worth a short window: no payment
 *  authorisation and no destructive action is reachable with a token alone. */
const SESSION_DAYS = 180;

export async function createSession(accountId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await writeQuery(
    (sql) => sql`
      INSERT INTO auth_sessions (token_hash, account_id, expires_at)
      VALUES (${sha256(token)}, ${accountId}::uuid, ${expiresAt.toISOString()})`,
  );
  return token;
}

export async function accountForToken(token: string): Promise<Account | null> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      SELECT a.* FROM auth_sessions s
      JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = ${sha256(token)} AND s.expires_at > NOW()
      LIMIT 1`) as Row[];
    return rows.length ? rowToAccount(rows[0]) : null;
  });
}

/** Revokes a session and, when the client names it, the push device it signed
 *  out on.
 *
 *  One statement, and the device delete is scoped to the account the session
 *  belonged to: a device token from the header alone is not proof of
 *  ownership, so without a live session no device is touched. */
export async function revokeSession(token: string, deviceToken: string | null = null): Promise<void> {
  await writeQuery(
    (sql) => sql`
      WITH s AS (
        DELETE FROM auth_sessions WHERE token_hash = ${sha256(token)} RETURNING account_id
      )
      DELETE FROM devices
      WHERE token = ${deviceToken} AND account_id IN (SELECT account_id FROM s)`,
  );
}

/** Signs an account out everywhere: every session, and every push device, so
 *  no phone keeps receiving its notifications. For a token the person thinks
 *  has leaked (a shared or lost phone); sessions otherwise last 180 days.
 *  Returns how many sessions were revoked. */
export async function revokeAllSessions(accountId: string): Promise<number> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      WITH s AS (
        DELETE FROM auth_sessions WHERE account_id = ${accountId}::uuid RETURNING 1
      ), d AS (
        DELETE FROM devices WHERE account_id = ${accountId}::uuid
      )
      SELECT count(*)::int AS n FROM s`) as Row[];
    return Number(rows[0]?.n ?? 0);
  });
}

/** Reads a bearer token from a request, or null. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

// ── Account deletion ─────────────────────────────────────────────────────────

/** Notification topics whose pending outbox rows die with the account. Listed
 *  rather than "every row with this accountId" because the outbox may also
 *  carry work that must OUTLIVE the account (purging stored bytes), and
 *  deleting that would leave the very files the person asked us to erase. */
const NOTIFICATION_TOPICS: string[] = [
  "application.ready",
  "application.paid",
  "application.transition",
  "application.action_required",
  "application.outcome_ready",
  "enquiry.created",
  "enquiry.message",
  "enquiry.replied",
];

export interface DeletedAccount {
  /** Encrypted Apple refresh token, to revoke at Apple after the row is gone. */
  appleRefreshTokenEnc: string | null;
  /** Stored objects queued in storage_deletions by the same statement. */
  storageRefs: { bucket: string; key: string }[];
}

/** Permanently deletes an account and everything belonging to it.
 *
 *  App Store Guideline 5.1.1(v) requires that an app supporting account
 *  creation also offers account DELETION from inside the app, not via a support
 *  email or a web form. This is the endpoint behind that.
 *
 *  A real delete, not a soft one, and ONE statement so it cannot half-happen:
 *    - every stored document's object is queued in storage_deletions (the
 *      rows that point at the bytes are about to cascade away, and after that
 *      nothing would know the bytes exist);
 *    - pending notification rows for the account are dropped, so nobody is
 *      emailed about an application that no longer exists;
 *    - devices go explicitly (they also cascade; explicit so the intent is
 *      visible here, where the guarantee is made);
 *    - the account row goes, and sessions, codes, applications and enquiries
 *      cascade from it. Anything added later that references an account MUST
 *      declare ON DELETE CASCADE, or this silently stops being a full deletion.
 *  Every CTE sees the same snapshot, so the document SELECT reads the rows
 *  before the account delete cascades them away.
 *
 *  Returns null when the account no longer exists, which the route treats as
 *  success: the caller asked for it to be gone and it is gone. */
export async function deleteAccount(accountId: string): Promise<DeletedAccount | null> {
  return writeQuery(async (sql) => {
    const rows = (await sql`
      WITH files AS (
        INSERT INTO storage_deletions (bucket, object_key, reason)
        SELECT d.s3_bucket, d.s3_key, 'account_deleted'
        FROM documents d JOIN applications a ON a.id = d.application_id
        WHERE a.account_id = ${accountId}::uuid
        ON CONFLICT (bucket, object_key) DO NOTHING
        RETURNING bucket, object_key
      ), pending AS (
        DELETE FROM outbox
        WHERE published_at IS NULL
          AND topic = ANY(${NOTIFICATION_TOPICS}::text[])
          AND payload->>'accountId' = ${accountId}
        RETURNING id
      ), devs AS (
        DELETE FROM devices WHERE account_id = ${accountId}::uuid RETURNING token
      ), acct AS (
        DELETE FROM accounts WHERE id = ${accountId}::uuid RETURNING apple_refresh_token_enc
      )
      SELECT
        (SELECT apple_refresh_token_enc FROM acct) AS apple_refresh_token_enc,
        EXISTS (SELECT 1 FROM acct) AS deleted,
        (SELECT COALESCE(json_agg(json_build_object('bucket', bucket, 'key', object_key)), '[]'::json)
           FROM files) AS files`) as Row[];
    const r = rows[0];
    if (!r?.deleted) return null;
    return {
      appleRefreshTokenEnc: r.apple_refresh_token_enc ?? null,
      storageRefs: (r.files ?? []) as { bucket: string; key: string }[],
    };
  });
}
