// Creates the account/auth schema. Idempotent: safe to re-run.
//
//   node scripts/init-auth-db.mjs
//
// Separate from the Earthling schema on purpose. Earthling is a public profile
// feature; this is authentication for the iOS app, and it will grow to carry
// applications and documents. Keeping the tables apart keeps a mistake in one
// from reaching the other.
import { connect } from "./lib/db.mjs";

// .env.local loading and the DATABASE_URL check live in the shared helper.
const [sql, close] = await connect();

await sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;

// phone and apple_sub are both nullable and both unique: an account may be
// created by either route, and later gain the other. A partial unique index
// rather than a plain UNIQUE, because Postgres treats every NULL as distinct
// and a plain constraint would permit unlimited NULL rows but is clearer stated
// explicitly.
await sql`
  CREATE TABLE IF NOT EXISTS accounts (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone        TEXT,
    apple_sub    TEXT,
    email        TEXT,
    display_name TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE UNIQUE INDEX IF NOT EXISTS accounts_phone_key ON accounts (phone) WHERE phone IS NOT NULL`;
await sql`CREATE UNIQUE INDEX IF NOT EXISTS accounts_apple_sub_key ON accounts (apple_sub) WHERE apple_sub IS NOT NULL`;

// Codes are stored hashed, so a database read cannot be replayed into someone's
// account. One live code per number: issuing replaces rather than adds, or every
// resend would widen the window of valid codes instead of refreshing it.
await sql`
  CREATE TABLE IF NOT EXISTS auth_codes (
    phone      TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts   INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

await sql`
  CREATE TABLE IF NOT EXISTS auth_code_requests (
    id         BIGSERIAL PRIMARY KEY,
    phone      TEXT NOT NULL,
    ip         TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS auth_code_requests_recent ON auth_code_requests (created_at DESC)`;

// Session tokens are stored hashed for the same reason as codes.
await sql`
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS auth_sessions_account ON auth_sessions (account_id)`;

// ── Email sign-in (app v1) ───────────────────────────────────────────────────

// email_verified separates an address someone PROVED they read (an email code,
// or Apple's own verified claim) from one that was merely typed into a form.
// Only verified addresses identify an account and only verified addresses are
// mailed, so a typo cannot sign someone into a stranger's account or send a
// stranger notifications. Existing rows default to false: none of them proved
// anything under this rule.
await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE`;

// Sign in with Apple refresh token, AES-256-GCM encrypted with
// APPLE_TOKEN_ENC_KEY. Held only so account deletion can revoke it at Apple
// (App Review expects that). Encrypted because, unlike a session token, it
// cannot be stored as a hash: it has to be sent back to Apple in the clear.
await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS apple_refresh_token_enc TEXT`;

// One account per verified address, case-insensitively. Partial on
// email_verified so the unverified addresses already on file (Apple sign-ins
// that shared a typed email) can never block creating this index.
await sql`
  CREATE UNIQUE INDEX IF NOT EXISTS accounts_verified_email_key
    ON accounts (lower(email)) WHERE email_verified`;

// Same rules as auth_codes: hashed, one live code per address (issuing
// replaces), attempts counted in the database so concurrent guesses all count.
await sql`
  CREATE TABLE IF NOT EXISTS auth_email_codes (
    email      TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts   INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

// Only ALLOWED requests are recorded. Counting refused ones too would let a
// stranger keep someone's address permanently over the limit, which turns a
// bombing guard into a way to lock a person out of signing in.
await sql`
  CREATE TABLE IF NOT EXISTS auth_email_code_requests (
    id         BIGSERIAL PRIMARY KEY,
    email      TEXT NOT NULL,
    ip         TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS auth_email_code_requests_recent ON auth_email_code_requests (created_at DESC)`;

// Every wrong email code, for the rolling caps in lib/auth/store.ts ("Wrong-
// code caps"): 24 hours per address, 1 hour per IP (/64 for IPv6). Issuing a
// new code never touches this table, which is the point: the per-code attempt
// counter resets on every new code, this does not. Rows older than 24 hours
// are deleted by housekeeping.
await sql`
  CREATE TABLE IF NOT EXISTS auth_email_failures (
    id         BIGSERIAL PRIMARY KEY,
    email      TEXT NOT NULL,
    ip         TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS auth_email_failures_email ON auth_email_failures (email, created_at DESC)`;
await sql`CREATE INDEX IF NOT EXISTS auth_email_failures_ip ON auth_email_failures (ip, created_at DESC)`;
await sql`CREATE INDEX IF NOT EXISTS auth_email_failures_recent ON auth_email_failures (created_at)`;

// ── Stored-file deletion queue ───────────────────────────────────────────────

// Objects in the bucket do not cascade with the rows that point at them. When
// a document row or a whole account goes, the object's (bucket, key) is
// queued here IN THE SAME STATEMENT as the row delete, then deleted
// best-effort inline and swept by POST /api/cron/outbox. No foreign key on
// purpose: the rows that referenced the object are already gone, and this
// row is the only thing left that knows the bytes exist.
//
// Lives in the auth script because it runs first, so filing and account
// deletion can both rely on it existing.
await sql`
  CREATE TABLE IF NOT EXISTS storage_deletions (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bucket       TEXT NOT NULL,
    object_key   TEXT NOT NULL,
    reason       TEXT NOT NULL DEFAULT 'unspecified',
    attempts     INT NOT NULL DEFAULT 0,
    last_error   TEXT,
    available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bucket, object_key)
  )`;
await sql`CREATE INDEX IF NOT EXISTS storage_deletions_due ON storage_deletions (available_at)`;

// Housekeeping. Expired rows are not sensitive, but auth_code_requests grows
// forever and is only ever read over the last hour.
const cleaned = await sql`DELETE FROM auth_codes WHERE expires_at < NOW() RETURNING phone`;
const cleanedReq = await sql`DELETE FROM auth_code_requests WHERE created_at < NOW() - INTERVAL '2 hours' RETURNING id`;
const cleanedSess = await sql`DELETE FROM auth_sessions WHERE expires_at < NOW() RETURNING token_hash`;
await sql`DELETE FROM auth_email_codes WHERE expires_at < NOW()`;
await sql`DELETE FROM auth_email_code_requests WHERE created_at < NOW() - INTERVAL '2 hours'`;
await sql`DELETE FROM auth_email_failures WHERE created_at < NOW() - INTERVAL '24 hours'`;

console.log("auth schema ready");
console.log(`  cleaned ${cleaned.length} expired codes, ${cleanedReq.length} old requests, ${cleanedSess.length} expired sessions`);
await close();
