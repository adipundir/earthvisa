// Creates the checkout schema that sits on top of filing's money tables.
// Idempotent: safe to re-run.
//
//   node scripts/init-payments-db.mjs
//
// Depends on init-filing-db.mjs: `payments`, `refunds` and `ledger_entries`
// already exist there and keep their meaning. This script adds only what a
// checkout needs and filing does not model:
//
//   - `checkouts`: one provider order covering 1..N applications. The app pays
//     ONCE for a whole family, but filing's `payments` is one row per
//     application (the double-charge guard is per application), so something
//     has to hold the single order those rows belong to.
//   - `checkout_items`: which applications, at which price. The price is copied
//     at checkout time, so a corridor repriced while the pay sheet is open
//     cannot change what this order charges.
//   - `payments.checkout_id`: the join from a per-application payment back to
//     the order, which the app's payment summary needs (`payment.checkoutId`).
//
// Kept separate from the filing script for the same reason filing is separate
// from auth: a mistake while editing one schema should not reach the other.
import { connect } from "./lib/db.mjs";

const [sql, close] = await connect();

const [{ has_payments: hasPayments }] = await sql`
  SELECT to_regclass('public.payments') IS NOT NULL AS has_payments`;
if (!hasPayments) {
  console.error("payments table missing: run scripts/init-filing-db.mjs first");
  await close();
  process.exit(1);
}

// One row per provider order.
//
// state is a small CHECK for the same reason applications.state is: a list
// that may grow is cheaper to edit as a constraint than as an enum.
//   pending  - order exists, nobody has paid it yet
//   paid     - money was taken. Set ONLY on proof from the provider (a verified
//              signature plus the provider's own payment status, or a signed
//              webhook), never on the client's say-so.
//   failed   - the last attempt failed. NOT terminal: Razorpay lets the same
//              order be retried, and a later success must still land.
//   expired  - superseded by a newer checkout, or older than its pay window.
//              Also not terminal, for the same reason: a payment the customer
//              completed late still took their money.
//
// provider 'none' is the total-0 checkout: nothing to collect, so there is no
// order, and the CHECK stops anything with a price from claiming it.
//
// pay_token_hash: the pay page is opened from the app without the session
// token (a WKWebView must not carry it), so the URL carries a separate signed
// capability. Only its hash is stored, like session tokens.
//
// provider_payment_id is the one successful payment on the order. Refunds are
// made against it, and Razorpay allows a single captured payment per order, so
// one column is the honest shape.
await sql`
  CREATE TABLE IF NOT EXISTS checkouts (
    id                  UUID PRIMARY KEY,
    account_id          UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    state               TEXT NOT NULL DEFAULT 'pending'
                          CHECK (state IN ('pending', 'paid', 'failed', 'expired')),
    amount_minor        BIGINT NOT NULL CHECK (amount_minor >= 0),
    currency            CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    provider            TEXT NOT NULL CHECK (provider IN ('razorpay', 'test', 'none')),
    provider_order_id   TEXT UNIQUE,
    provider_payment_id TEXT,
    pay_token_hash      TEXT,
    failure_reason      TEXT,
    expires_at          TIMESTAMPTZ NOT NULL,
    paid_at             TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (state <> 'paid' OR paid_at IS NOT NULL),
    CHECK (provider <> 'none' OR amount_minor = 0),
    CHECK (provider = 'none' OR provider_order_id IS NOT NULL)
  )`;
// "My checkouts" is only ever read through an id the account already holds,
// but account deletion and support both walk by account.
await sql`
  CREATE INDEX IF NOT EXISTS checkouts_by_account
    ON checkouts (account_id, created_at DESC)`;

// Fees are copied, not referenced. They are what THIS order charges, and both
// the corridor price and the application's quote may move after it is created.
await sql`
  CREATE TABLE IF NOT EXISTS checkout_items (
    checkout_id       UUID NOT NULL REFERENCES checkouts(id) ON DELETE CASCADE,
    application_id    UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    govt_fee_minor    BIGINT NOT NULL CHECK (govt_fee_minor >= 0),
    service_fee_minor BIGINT NOT NULL CHECK (service_fee_minor >= 0),
    PRIMARY KEY (checkout_id, application_id)
  )`;
// Superseding: "every open checkout that contains this application".
await sql`
  CREATE INDEX IF NOT EXISTS checkout_items_application
    ON checkout_items (application_id)`;

// SET NULL, not CASCADE: payments already cascade from applications, which is
// the deletion path that matters; a checkout row disappearing on its own must
// not take a captured payment record with it.
await sql`
  ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS checkout_id UUID REFERENCES checkouts(id) ON DELETE SET NULL`;
await sql`
  CREATE INDEX IF NOT EXISTS payments_checkout
    ON payments (checkout_id) WHERE checkout_id IS NOT NULL`;
// The refund worker's queue: refunds not yet sent, or sent and not yet settled.
await sql`
  CREATE INDEX IF NOT EXISTS refunds_pending
    ON refunds (created_at) WHERE state = 'pending'`;

const [counts] = await sql`
  SELECT (SELECT count(*) FROM checkouts)::int AS checkouts,
         (SELECT count(*) FROM checkouts WHERE state = 'paid')::int AS paid`;
console.log("payments schema ready");
console.log(`  ${counts.checkouts} checkouts (${counts.paid} paid)`);
await close();
