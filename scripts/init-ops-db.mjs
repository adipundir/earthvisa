// Creates the ops console schema: who the operators are, how they sign in.
// Idempotent: safe to re-run.
//
//   node scripts/init-ops-db.mjs
//
// The ops console reads every application, passport scan and enquiry in the
// system, which makes it the most privileged surface Earth Visa has. Two rules
// follow, and they shape this file:
//
//   1. Every operator is a NAMED row. A shared admin token would make every
//      access_log row say "admin", and a log that cannot name a person is not
//      evidence of anything. Even the automation token (OPS_API_TOKEN) gets its
//      own row, so its reads are told apart from a human's.
//   2. Operators are NOT accounts. An accounts row is a customer: it can be
//      deleted on request (App Store 5.1.1(v)), it can sign in to the app, and
//      its deletion cascades through applications. None of that may happen to
//      the identity an audit trail points at. status_events.actor_id and
//      access_log.operator_id are bare uuids with no foreign key, so they can
//      point here without coupling the two tables.
//
// Depends on nothing but pgcrypto: the console's reads go to the filing and
// enquiry tables, but nothing here references them, so the order in migrate.mjs
// is a convention rather than a requirement.
import { connect } from "./lib/db.mjs";

const [sql, close] = await connect();

await sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;

// kind 'person' rows are keyed by email; there is at most one 'api' row, the
// identity OPS_API_TOKEN acts as. Emails are stored lowercased so the allowlist
// comparison and this unique index agree on what "the same person" means.
//
// Removing someone from OPS_EMAILS does not delete their row: their past
// actions must still resolve to a name. It only stops new sign-ins and, because
// every session check re-reads the allowlist, kills their live sessions too.
await sql`
  CREATE TABLE IF NOT EXISTS operators (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind         TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'api')),
    email        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ,
    CHECK ((kind = 'person') = (email IS NOT NULL)),
    CHECK (email IS NULL OR email = lower(email))
  )`;
await sql`CREATE UNIQUE INDEX IF NOT EXISTS operators_email ON operators (email) WHERE email IS NOT NULL`;
await sql`CREATE UNIQUE INDEX IF NOT EXISTS operators_one_api ON operators (kind) WHERE kind = 'api'`;

// One live sign-in code per email, hashed, consumed on success. Same reasoning
// as the customer auth_codes table: a database read must not be replayable into
// a session, and issuing a new code replaces the old one rather than widening
// the window of valid codes.
await sql`
  CREATE TABLE IF NOT EXISTS ops_codes (
    email      TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts   INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

// Send throttle. Only allowlisted addresses ever reach this table, so it caps
// how much mail one operator's address can be made to receive, not who can
// probe the allowlist (start answers ok for everyone, whatever happens).
await sql`
  CREATE TABLE IF NOT EXISTS ops_code_requests (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS ops_code_requests_recent ON ops_code_requests (email, created_at)`;

// Console sessions: 12 hours, hashed token, cookie `ev_ops`. Short on purpose:
// a laptop left open in a co-working space should not still be holding the
// passport vault the next morning. CASCADE from operators only matters if a row
// is ever removed by hand; the normal revocation path is the allowlist.
await sql`
  CREATE TABLE IF NOT EXISTS ops_sessions (
    token_hash  TEXT PRIMARY KEY,
    operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    ip          TEXT,
    user_agent  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS ops_sessions_operator ON ops_sessions (operator_id)`;

// Housekeeping: none of these rows is the record of anything once expired.
const codes = await sql`DELETE FROM ops_codes WHERE expires_at < NOW() RETURNING email`;
const reqs = await sql`DELETE FROM ops_code_requests WHERE created_at < NOW() - INTERVAL '2 hours' RETURNING id`;
const sessions = await sql`DELETE FROM ops_sessions WHERE expires_at < NOW() RETURNING token_hash`;
const [{ n }] = await sql`SELECT count(*)::int AS n FROM operators`;

console.log("ops schema ready");
console.log(`  ${n} operators; cleaned ${codes.length} codes, ${reqs.length} code requests, ${sessions.length} sessions`);
await close();
