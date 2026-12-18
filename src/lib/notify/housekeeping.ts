import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";

// Deletes what the privacy page promises to delete: "Verification codes are
// deleted within minutes. Rate-limiting records are deleted within hours."
// Run by POST /api/cron/outbox on every call, so the promise holds between
// deploys rather than only when a migration script happens to run.
//
// One DELETE per table, each bounded by an index on its time column, so a
// run with nothing to do costs a handful of index probes. Each is idempotent.
// A table that does not exist (a capability whose schema was never created)
// is skipped, not an error: housekeeping must never be the reason the outbox
// stops draining.

let sqlClient: Sql | null = null;
function db(): Sql {
  sqlClient ??= makeSql();
  return sqlClient;
}

const UNDEFINED_TABLE = "42P01";

/** Table name -> statement. Codes and sessions go as soon as they are dead;
 *  rate-limit rows after 24 hours (every limiter reads at most the last
 *  hour); published outbox rows after 30 days (kept that long only to answer
 *  "was this person told?"). */
const STATEMENTS: [string, (sql: Sql) => Promise<unknown[]>][] = [
  ["auth_codes", (sql) => sql`DELETE FROM auth_codes WHERE expires_at < NOW() RETURNING 1`],
  [
    "auth_email_codes",
    // Expired only, not "burned by five wrong guesses": a burned row must
    // outlive its 10 minutes, or deleting it would hand the fixed App Review
    // code five fresh guesses before it expires (see startEmailCode).
    (sql) => sql`DELETE FROM auth_email_codes WHERE expires_at < NOW() RETURNING 1`,
  ],
  ["auth_sessions", (sql) => sql`DELETE FROM auth_sessions WHERE expires_at < NOW() RETURNING 1`],
  [
    "auth_code_requests",
    (sql) => sql`DELETE FROM auth_code_requests WHERE created_at < NOW() - INTERVAL '24 hours' RETURNING 1`,
  ],
  [
    "auth_email_failures",
    (sql) => sql`DELETE FROM auth_email_failures WHERE created_at < NOW() - INTERVAL '24 hours' RETURNING 1`,
  ],
  [
    "auth_email_code_requests",
    (sql) => sql`DELETE FROM auth_email_code_requests WHERE created_at < NOW() - INTERVAL '24 hours' RETURNING 1`,
  ],
  ["ops_codes", (sql) => sql`DELETE FROM ops_codes WHERE expires_at < NOW() RETURNING 1`],
  [
    "ops_code_requests",
    (sql) => sql`DELETE FROM ops_code_requests WHERE created_at < NOW() - INTERVAL '24 hours' RETURNING 1`,
  ],
  ["ops_sessions", (sql) => sql`DELETE FROM ops_sessions WHERE expires_at < NOW() RETURNING 1`],
  ["enquiry_attempts", (sql) => sql`DELETE FROM enquiry_attempts WHERE at < NOW() - INTERVAL '24 hours' RETURNING 1`],
  ["report_attempts", (sql) => sql`DELETE FROM report_attempts WHERE at < NOW() - INTERVAL '24 hours' RETURNING 1`],
  ["subscribe_attempts", (sql) => sql`DELETE FROM subscribe_attempts WHERE at < NOW() - INTERVAL '24 hours' RETURNING 1`],
  ["claim_attempts", (sql) => sql`DELETE FROM claim_attempts WHERE at < NOW() - INTERVAL '24 hours' RETURNING 1`],
  [
    "outbox",
    (sql) => sql`
      DELETE FROM outbox
      WHERE published_at IS NOT NULL AND published_at < NOW() - INTERVAL '30 days'
      RETURNING 1`,
  ],
];

/** Runs every statement; returns rows deleted per table. Never throws for a
 *  missing table; other errors are logged and the remaining tables still run. */
export async function runHousekeeping(): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {};
  if (!isDatabaseConfigured()) return deleted;
  for (const [table, run] of STATEMENTS) {
    try {
      deleted[table] = (await run(db())).length;
    } catch (err) {
      const code = typeof err === "object" && err !== null && "code" in err ? err.code : null;
      if (code !== UNDEFINED_TABLE) {
        console.error(`[housekeeping] ${table}:`, err instanceof Error ? err.message : err);
      }
    }
  }
  return deleted;
}
