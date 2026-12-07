// Creates the notification schema: push devices. Idempotent: safe to re-run.
//
//   node scripts/init-notify-db.mjs
//
// The outbox itself belongs to the filing schema (a state change and its
// announcement are written in one statement there); this script holds only
// what the sender needs on top of it. Runs after enquiries in migrate.mjs.
import { connect } from "./lib/db.mjs";

const [sql, close] = await connect();

const [{ has_accounts: hasAccounts, has_outbox: hasOutbox }] = await sql`
  SELECT to_regclass('public.accounts') IS NOT NULL AS has_accounts,
         to_regclass('public.outbox')   IS NOT NULL AS has_outbox`;
if (!hasAccounts || !hasOutbox) {
  console.error("accounts or outbox is missing. Run init-auth-db.mjs and init-filing-db.mjs first.");
  await close();
  process.exit(1);
}

// One row per APNs device token. The token is the primary key, not
// (account, token): a phone belongs to whoever signed in on it LAST, so
// registering a token that another account holds moves it, and the previous
// account stops receiving pushes on a phone it no longer uses.
//
// environment decides the APNs host (sandbox for development builds and
// TestFlight-from-Xcode, production for App Store and TestFlight). Sending a
// token to the wrong host answers BadDeviceToken and the row is deleted, so it
// must be stored per device, not guessed from the server's own environment.
//
// ON DELETE CASCADE from accounts: deleting an account must stop its pushes.
// Rows are also deleted when APNs answers 410 Unregistered or BadDeviceToken,
// and on sign-out when the app names its token.
await sql`
  CREATE TABLE IF NOT EXISTS devices (
    token        TEXT PRIMARY KEY CHECK (token ~ '^[0-9a-f]{64,200}$'),
    account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    platform     TEXT NOT NULL CHECK (platform IN ('ios')),
    environment  TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
    bundle_id    TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
await sql`CREATE INDEX IF NOT EXISTS devices_by_account ON devices (account_id)`;

// Account deletion drops an account's pending notification rows by
// payload->>'accountId'. Partial on pending, which is the only set it scans.
await sql`
  CREATE INDEX IF NOT EXISTS outbox_pending_by_account
    ON outbox ((payload->>'accountId')) WHERE published_at IS NULL`;

const [{ count }] = await sql`SELECT count(*)::int AS count FROM devices`;
console.log(`notify schema ready. devices table has ${count} row(s).`);
await close();
