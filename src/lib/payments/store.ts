import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import { isUuid } from "@/lib/filing/store";

// ─────────────────────────────────────────────────────────────────────────────
// Payments store: checkouts, the per-application `payments` rows, refunds and
// the ledger. Schema: scripts/init-filing-db.mjs (payments, refunds, ledger)
// and scripts/init-payments-db.mjs (checkouts, checkout_items).
//
// Same rules as src/lib/filing/store.ts, for the same reasons (read its header):
//
//   - Every state change is ONE statement. Multi-table changes are
//     data-modifying CTEs, never BEGIN/COMMIT through makeSql (each call may
//     land on a different pooled connection, so a transaction issued that way
//     guarantees nothing). Every UPDATE carries the expected current state in
//     its WHERE, so a replay or a race moves nothing and reports zero rows.
//   - Applicant-facing queries are scoped by account_id. The exceptions are
//     the provider paths (webhook, verify), which are authorised by a provider
//     signature or a pay token instead of a session and address a checkout by
//     its id or provider order id; they derive the account FROM the checkout
//     and still require every application to belong to it.
//
// Payment-specific rules:
//
//   - Money is taken only on provider proof, so `paid` is idempotent and
//     reachable from every unpaid state (pending, failed, expired): Razorpay
//     lets a customer retry a failed order, and a payment completed after the
//     pay window closed still took their money. Webhook and verify race each
//     other on every payment; whichever lands second changes nothing.
//   - ONE LIVE PAYMENT PER APPLICATION is a unique index (filing). A new
//     checkout therefore first voids the live pending payment of any older,
//     unpaid checkout that shares an application (supersedeOpenCheckouts), in
//     its OWN statement: a CTE that voids one row and inserts its replacement
//     has no defined order between the two, and a non-deferrable unique index
//     is checked per row, so it could fail on a perfectly valid change.
//   - The ledger is written in zero-sum groups (entry_group), one group per
//     movement, with deterministic group ids derived from the row they
//     describe, so a replay can never write a second copy that still balances.
// ─────────────────────────────────────────────────────────────────────────────

export class PaymentsStoreUnavailableError extends Error {}

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new PaymentsStoreUnavailableError("Database is not configured");
  if (!sqlClient) sqlClient = makeSql();
  return sqlClient;
}

type Row = Record<string, unknown>;

async function query<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await fn(db());
  } catch (err) {
    if (err instanceof PaymentsStoreUnavailableError) throw err;
    if (isUniqueViolation(err)) throw err;
    throw new PaymentsStoreUnavailableError(err instanceof Error ? err.message : "database query failed");
  }
}

export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "23505";
}

const num = (v: unknown): number => Number(v ?? 0);
const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());

/** The applicant states a checkout may include. `ready` and beyond are
 *  already paid for (or past paying), so charging them again is the bug. */
const PAYABLE_STATES = ["draft", "collecting"];

// ── Shapes ───────────────────────────────────────────────────────────────────

export type CheckoutState = "pending" | "paid" | "failed" | "expired";
export type CheckoutProvider = "razorpay" | "test" | "none";

export interface CheckoutItemRecord {
  applicationId: string;
  referenceCode: string;
  travellerName: string | null;
  govtFeeMinor: number;
  serviceFeeMinor: number;
  /** 'visa' or 'mock_interview', from the corridor: the pay page words it. */
  productKind: "visa" | "mock_interview";
}

export interface CheckoutRecord {
  id: string;
  accountId: string;
  state: CheckoutState;
  amountMinor: number;
  currency: string;
  provider: CheckoutProvider;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  payTokenHash: string | null;
  failureReason: string | null;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  items: CheckoutItemRecord[];
}

function rowToCheckout(r: Row): CheckoutRecord {
  const items = (Array.isArray(r.items) ? r.items : []) as Row[];
  return {
    id: String(r.id),
    accountId: String(r.account_id),
    state: r.state as CheckoutState,
    amountMinor: num(r.amount_minor),
    currency: String(r.currency),
    provider: r.provider as CheckoutProvider,
    providerOrderId: (r.provider_order_id as string | null) ?? null,
    providerPaymentId: (r.provider_payment_id as string | null) ?? null,
    payTokenHash: (r.pay_token_hash as string | null) ?? null,
    failureReason: (r.failure_reason as string | null) ?? null,
    expiresAt: iso(r.expires_at)!,
    paidAt: iso(r.paid_at),
    createdAt: iso(r.created_at)!,
    items: items.map((i) => ({
      applicationId: String(i.application_id),
      referenceCode: String(i.reference_code),
      travellerName: (i.traveller_name as string | null) ?? null,
      govtFeeMinor: num(i.govt_fee_minor),
      serviceFeeMinor: num(i.service_fee_minor),
      productKind: i.product_kind === "mock_interview" ? "mock_interview" : "visa",
    })),
  };
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** A checkout and its items.
 *
 *  `accountId` scopes it for the app. Null only on the paths authorised some
 *  other way (a pay token, a provider signature), which is why this is not
 *  exported under a name that invites calling it with null from a route. */
async function selectCheckout(checkoutId: string, accountId: string | null): Promise<CheckoutRecord | null> {
  if (!isUuid(checkoutId) || (accountId !== null && !isUuid(accountId))) return null;
  const rows = await query(
    (sql) => sql`
      SELECT c.*,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
                   'application_id', ci.application_id,
                   'reference_code', a.reference_code,
                   'traveller_name', NULLIF(btrim(concat_ws(' ',
                       a.answers #>> '{applicant,given_names}',
                       a.answers #>> '{applicant,surname}')), ''),
                   'govt_fee_minor', ci.govt_fee_minor,
                   'service_fee_minor', ci.service_fee_minor,
                   'product_kind', cor.product_kind)
                 ORDER BY a.created_at, a.id)
          FROM checkout_items ci JOIN applications a ON a.id = ci.application_id
          JOIN corridors cor ON cor.id = a.corridor_id
          WHERE ci.checkout_id = c.id
        ), '[]'::jsonb) AS items
      FROM checkouts c
      WHERE c.id = ${checkoutId}::uuid
        AND (${accountId}::uuid IS NULL OR c.account_id = ${accountId}::uuid)`,
  );
  return rows.length ? rowToCheckout(rows[0]) : null;
}

export function getAccountCheckout(accountId: string, checkoutId: string): Promise<CheckoutRecord | null> {
  return selectCheckout(checkoutId, accountId);
}

/** For the pay page and verify: the caller holds a pay token, checked by the
 *  service against `payTokenHash` before anything is shown or changed. */
export function getCheckoutForTokenCheck(checkoutId: string): Promise<CheckoutRecord | null> {
  return selectCheckout(checkoutId, null);
}

/** For webhooks, authorised by the provider's signature. */
export async function getCheckoutByOrderId(orderId: string): Promise<CheckoutRecord | null> {
  const rows = await query(
    (sql) => sql`SELECT id FROM checkouts WHERE provider_order_id = ${orderId}`,
  );
  return rows.length ? selectCheckout(String(rows[0].id), null) : null;
}

/** Who to prefill Razorpay Checkout with: the account's email/phone, else the
 *  contact answers of the first traveller. `to_jsonb(acc)` so this reads the
 *  columns that exist rather than failing on one another slice adds later. */
export async function checkoutContact(checkoutId: string): Promise<{ email: string | null; phone: string | null }> {
  const rows = await query(
    (sql) => sql`
      SELECT
        COALESCE(to_jsonb(acc) ->> 'email', first_app.answers #>> '{contact,email}') AS email,
        COALESCE(to_jsonb(acc) ->> 'phone', first_app.answers #>> '{contact,phone_e164}') AS phone
      FROM checkouts c
      JOIN accounts acc ON acc.id = c.account_id
      LEFT JOIN LATERAL (
        SELECT a.answers FROM checkout_items ci JOIN applications a ON a.id = ci.application_id
        WHERE ci.checkout_id = c.id ORDER BY a.created_at, a.id LIMIT 1
      ) first_app ON TRUE
      WHERE c.id = ${checkoutId}::uuid`,
  );
  const r = rows[0] ?? {};
  return {
    email: typeof r.email === "string" && r.email ? r.email : null,
    phone: typeof r.phone === "string" && r.phone ? r.phone : null,
  };
}

export interface PayableCandidate {
  id: string;
  state: string;
  referenceCode: string;
  currency: string;
  govtFeeMinor: number;
  serviceFeeMinor: number;
  /** A captured (or authorized) payment already exists. */
  paid: boolean;
}

/** The caller's applications among `ids`, with what a checkout would charge.
 *
 *  The government fee is charged only when Earth Visa pays the government
 *  (`govt_fee_paid_by = 'earthvisa'`). When the applicant pays the portal
 *  themselves, charging it here as well would take it twice. */
export async function payableCandidates(accountId: string, ids: string[]): Promise<PayableCandidate[]> {
  const rows = await query(
    (sql) => sql`
      SELECT a.id, a.state, a.reference_code, a.quoted_currency AS currency,
             CASE WHEN c.govt_fee_paid_by = 'earthvisa' THEN a.quoted_govt_fee_minor ELSE 0 END
               AS govt_fee_minor,
             a.quoted_service_fee_minor AS service_fee_minor,
             EXISTS (SELECT 1 FROM payments p
                     WHERE p.application_id = a.id AND p.state IN ('authorized', 'captured')) AS paid
      FROM applications a JOIN corridors c ON c.id = a.corridor_id
      WHERE a.account_id = ${accountId}::uuid AND a.id = ANY(${ids}::uuid[])`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    state: String(r.state),
    referenceCode: String(r.reference_code),
    currency: String(r.currency),
    govtFeeMinor: num(r.govt_fee_minor),
    serviceFeeMinor: num(r.service_fee_minor),
    paid: r.paid === true,
  }));
}

// ── Checkout lifecycle ───────────────────────────────────────────────────────

/** Expires every unpaid checkout of this account that contains one of these
 *  applications (except `keepId`) and voids its pending payments, so a new
 *  checkout (or a late payment on `keepId`) can hold the one live payment.
 *
 *  A complete change on its own: the older order may still be paid later, and
 *  that path (markCheckoutPaid) revives it rather than losing the money. */
export async function supersedeOpenCheckouts(
  accountId: string,
  applicationIds: string[],
  keepId: string | null,
): Promise<number> {
  const rows = await query(
    (sql) => sql`
      WITH co AS (
        UPDATE checkouts c SET state = 'expired', updated_at = NOW()
        WHERE c.account_id = ${accountId}::uuid
          AND c.state IN ('pending', 'failed')
          AND c.id IS DISTINCT FROM ${keepId}::uuid
          AND EXISTS (SELECT 1 FROM checkout_items ci
                      WHERE ci.checkout_id = c.id AND ci.application_id = ANY(${applicationIds}::uuid[]))
        RETURNING c.id
      ),
      voided AS (
        UPDATE payments p SET state = 'voided', updated_at = NOW()
        FROM co WHERE p.checkout_id = co.id AND p.state = 'pending'
        RETURNING p.id
      )
      SELECT (SELECT count(*) FROM co)::int AS n, (SELECT count(*) FROM voided)::int AS v`,
  );
  return num(rows[0]?.n);
}

export interface NewCheckout {
  id: string;
  accountId: string;
  provider: CheckoutProvider;
  providerOrderId: string | null;
  payTokenHash: string | null;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  items: { applicationId: string; govtFeeMinor: number; serviceFeeMinor: number }[];
}

/** Creates the checkout, its items and one pending payment per application, in
 *  one statement. Returns false (nothing written) when any application stopped
 *  being payable since it was checked, or already holds a live payment: the
 *  statement re-checks rather than trusting the earlier read. A concurrent
 *  checkout that wins the race surfaces as the unique-index violation, which
 *  is reported the same way. */
export async function insertCheckout(input: NewCheckout): Promise<boolean> {
  const items = JSON.stringify(
    input.items.map((i) => ({
      application_id: i.applicationId,
      govt_fee_minor: i.govtFeeMinor,
      service_fee_minor: i.serviceFeeMinor,
    })),
  );
  try {
    const rows = await query(
      (sql) => sql`
        WITH input AS (
          SELECT * FROM jsonb_to_recordset(${items}::jsonb)
            AS x(application_id uuid, govt_fee_minor bigint, service_fee_minor bigint)
        ),
        eligible AS (
          SELECT a.id FROM applications a JOIN input i ON i.application_id = a.id
          WHERE a.account_id = ${input.accountId}::uuid
            AND a.state = ANY(${PAYABLE_STATES}::text[])
            AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.application_id = a.id
                              AND p.state IN ('pending', 'authorized', 'captured'))
        ),
        co AS (
          INSERT INTO checkouts (id, account_id, amount_minor, currency, provider,
                                 provider_order_id, pay_token_hash, expires_at)
          SELECT ${input.id}::uuid, ${input.accountId}::uuid, ${input.amountMinor}::bigint,
                 ${input.currency}::text, ${input.provider}::text, ${input.providerOrderId}::text,
                 ${input.payTokenHash}::text, ${input.expiresAt}::timestamptz
          WHERE (SELECT count(*) FROM eligible) = ${input.items.length}::int
          RETURNING id
        ),
        items AS (
          INSERT INTO checkout_items (checkout_id, application_id, govt_fee_minor, service_fee_minor)
          SELECT co.id, i.application_id, i.govt_fee_minor, i.service_fee_minor
          FROM co CROSS JOIN input i
        ),
        pays AS (
          INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor,
                                service_fee_minor, currency, provider, provider_ref, checkout_id)
          SELECT i.application_id, 'pending', 'earthvisa_collects', i.govt_fee_minor,
                 i.service_fee_minor, ${input.currency}::text, ${input.provider}::text,
                 CASE WHEN ${input.providerOrderId}::text IS NULL THEN NULL
                      ELSE ${input.providerOrderId}::text || ':' || i.application_id::text END,
                 co.id
          FROM co CROSS JOIN input i
        )
        SELECT id FROM co`,
    );
    return rows.length > 0;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

/** A pending checkout past its pay window becomes `expired` and its payments
 *  are voided, so the applications read as unpaid again. Lazy (run when the
 *  checkout is read) because nothing else needs it sooner, and a late payment
 *  is still accepted afterwards. */
export async function expireIfStale(checkoutId: string): Promise<boolean> {
  if (!isUuid(checkoutId)) return false;
  const rows = await query(
    (sql) => sql`
      WITH co AS (
        UPDATE checkouts SET state = 'expired', updated_at = NOW()
        WHERE id = ${checkoutId}::uuid AND state = 'pending' AND expires_at < NOW()
        RETURNING id
      ),
      voided AS (
        UPDATE payments p SET state = 'voided', updated_at = NOW()
        FROM co WHERE p.checkout_id = co.id AND p.state = 'pending'
        RETURNING p.id
      )
      SELECT (SELECT count(*) FROM co)::int AS n, (SELECT count(*) FROM voided)::int AS v`,
  );
  return num(rows[0]?.n) > 0;
}

/** The last attempt failed. Only from `pending`: a failure report that arrives
 *  after the order was paid (webhooks are not ordered) must change nothing. */
export async function markCheckoutFailed(checkoutId: string, reason: string): Promise<boolean> {
  if (!isUuid(checkoutId)) return false;
  const why = reason.slice(0, 500);
  const rows = await query(
    (sql) => sql`
      WITH co AS (
        UPDATE checkouts SET state = 'failed', failure_reason = ${why}, updated_at = NOW()
        WHERE id = ${checkoutId}::uuid AND state = 'pending'
        RETURNING id
      ),
      failed AS (
        UPDATE payments p SET state = 'failed', failed_at = NOW(), failure_reason = ${why},
                              updated_at = NOW()
        FROM co WHERE p.checkout_id = co.id AND p.state = 'pending'
        RETURNING p.id
      )
      SELECT (SELECT count(*) FROM co)::int AS n, (SELECT count(*) FROM failed)::int AS f`,
  );
  return num(rows[0]?.n) > 0;
}

export type PaidOutcome =
  | { kind: "paid"; accountId: string }
  | { kind: "already_paid" }
  | { kind: "refunding"; accountId: string }
  | { kind: "not_found" };

/** The money arrived: checkout paid, payments captured, applications ready,
 *  timeline, ledger and outbox, in one statement.
 *
 *  Guarded so it applies only when EVERY application in the checkout can still
 *  take this payment: still the account's, still draft/collecting, and holding
 *  no live payment from another checkout. Returns the account id, or null when
 *  the guard (or the expected state) did not hold; the caller decides why. */
async function applyPayment(checkoutId: string, providerPaymentId: string | null): Promise<string | null> {
  const rows = await query(
    (sql) => sql`
      WITH co AS (
        UPDATE checkouts c
        SET state = 'paid', paid_at = NOW(), provider_payment_id = ${providerPaymentId}::text,
            failure_reason = NULL, updated_at = NOW()
        WHERE c.id = ${checkoutId}::uuid
          AND c.state IN ('pending', 'failed', 'expired')
          AND NOT EXISTS (
            SELECT 1 FROM checkout_items ci JOIN applications a ON a.id = ci.application_id
            WHERE ci.checkout_id = c.id
              AND (a.account_id <> c.account_id
                   OR a.state <> ALL(${PAYABLE_STATES}::text[])
                   OR EXISTS (SELECT 1 FROM payments p
                              WHERE p.application_id = a.id
                                AND p.state IN ('pending', 'authorized', 'captured')
                                AND p.checkout_id IS DISTINCT FROM c.id)))
        RETURNING c.id, c.account_id
      ),
      before AS (
        SELECT a.id, a.state FROM checkout_items ci JOIN applications a ON a.id = ci.application_id
        WHERE ci.checkout_id = ${checkoutId}::uuid
      ),
      pay AS (
        UPDATE payments p
        SET state = 'captured', captured_at = NOW(), updated_at = NOW()
        FROM co WHERE p.checkout_id = co.id AND p.state IN ('pending', 'failed', 'voided')
        RETURNING p.id, p.application_id, p.govt_fee_minor, p.service_fee_minor,
                  p.govt_fee_minor + p.service_fee_minor AS total, p.currency
      ),
      moved AS (
        UPDATE applications a SET state = 'ready', updated_at = NOW()
        FROM co, checkout_items ci
        WHERE ci.checkout_id = co.id AND a.id = ci.application_id
          AND a.account_id = co.account_id AND a.state = ANY(${PAYABLE_STATES}::text[])
        RETURNING a.id, a.reference_code, a.corridor_id
      ),
      ev AS (
        INSERT INTO status_events (application_id, kind, from_state, to_state, actor_type, summary, detail)
        SELECT m.id, k.kind,
               CASE WHEN k.kind = 'transition' THEN b.state END,
               CASE WHEN k.kind = 'transition' THEN 'ready' END,
               'system',
               CASE WHEN k.ord = 2 AND cor.product_kind = 'mock_interview'
                    THEN 'Paid. An expert will confirm your time'
                    ELSE k.summary END,
               jsonb_build_object('checkoutId', co.id, 'amountMinor', p.total, 'currency', p.currency)
        FROM moved m
        JOIN before b ON b.id = m.id
        JOIN pay p ON p.application_id = m.id
        JOIN corridors cor ON cor.id = m.corridor_id
        CROSS JOIN co
        CROSS JOIN (VALUES (1, 'payment', 'Payment received'),
                           (2, 'transition', 'Ready for an Earth Visa operator to file')) k(ord, kind, summary)
        ORDER BY m.id, k.ord
      ),
      led AS (
        INSERT INTO ledger_entries (entry_group, account_code, entry_type, amount_minor, currency,
                                    application_id, payment_id, memo)
        SELECT md5(v.grp || ':' || p.id::text)::uuid, v.code, v.grp, v.amt, p.currency,
               p.application_id, p.id, 'checkout ' || co.id::text
        FROM pay p CROSS JOIN co
        CROSS JOIN LATERAL (VALUES
          -- The customer owes the fees: one receivable, split into what is
          -- passed to the government and what is ours.
          ('charge',  'customer_receivable', p.total),
          ('charge',  'govt_fee_payable',    -p.govt_fee_minor),
          ('charge',  'service_fee_revenue', -p.service_fee_minor),
          -- The money arrived and settles that receivable.
          ('capture', 'cash',                p.total),
          ('capture', 'customer_receivable', -p.total)
        ) v(grp, code, amt)
        WHERE v.amt <> 0
      ),
      note AS (
        INSERT INTO outbox (topic, payload, application_id, dedupe_key)
        SELECT t.topic,
               jsonb_build_object('accountId', co.account_id, 'applicationId', m.id,
                                  'referenceCode', m.reference_code, 'checkoutId', co.id),
               m.id,
               t.topic || ':' || m.id::text || ':' || co.id::text
        FROM moved m CROSS JOIN co
        CROSS JOIN (VALUES ('application.paid'), ('application.ready')) t(topic)
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
      )
      SELECT co.account_id FROM co`,
  );
  return rows.length ? String(rows[0].account_id) : null;
}

/** The money arrived but cannot be applied: an application in this checkout
 *  was meanwhile paid by another checkout, withdrawn, or otherwise moved on.
 *  The customer paid, so the checkout IS paid (it would be a lie to show it
 *  pending), and the whole payment is queued for a full refund as a
 *  duplicate charge. Its payment rows go straight to `refunded` (a dead state)
 *  so they cannot collide with the live payment the application already has;
 *  the refunds rows carry whether the money has actually gone back. */
async function applyUnneededPayment(checkoutId: string, providerPaymentId: string | null): Promise<string | null> {
  const rows = await query(
    (sql) => sql`
      WITH co AS (
        UPDATE checkouts
        SET state = 'paid', paid_at = NOW(), provider_payment_id = ${providerPaymentId}::text,
            failure_reason = 'Paid after these applications no longer needed it; refunded in full',
            updated_at = NOW()
        WHERE id = ${checkoutId}::uuid AND state IN ('pending', 'failed', 'expired')
        RETURNING id, account_id
      ),
      pay AS (
        UPDATE payments p
        SET state = 'refunded', captured_at = NOW(), updated_at = NOW(),
            failure_reason = 'Not needed when it arrived; refunded in full'
        FROM co WHERE p.checkout_id = co.id AND p.state IN ('pending', 'failed', 'voided')
        RETURNING p.id, p.application_id, p.govt_fee_minor + p.service_fee_minor AS total, p.currency
      ),
      ref AS (
        INSERT INTO refunds (payment_id, amount_minor, currency, reason, state)
        SELECT id, total, currency, 'duplicate_charge', 'pending' FROM pay WHERE total > 0
        RETURNING id
      ),
      led AS (
        INSERT INTO ledger_entries (entry_group, account_code, entry_type, amount_minor, currency,
                                    application_id, payment_id, memo)
        SELECT md5('capture:' || p.id::text)::uuid, v.code, 'capture', v.amt, p.currency,
               p.application_id, p.id, 'unneeded payment on checkout ' || co.id::text
        FROM pay p CROSS JOIN co
        CROSS JOIN LATERAL (VALUES ('cash', p.total), ('refund_payable', -p.total)) v(code, amt)
        WHERE p.total > 0
      ),
      ev AS (
        INSERT INTO status_events (application_id, kind, actor_type, summary, detail)
        SELECT p.application_id, 'payment', 'system',
               'A payment arrived that was not needed. It will be refunded in full.',
               jsonb_build_object('checkoutId', co.id, 'amountMinor', p.total, 'currency', p.currency)
        FROM pay p CROSS JOIN co
      )
      SELECT co.account_id, (SELECT count(*) FROM ref)::int AS refunds FROM co`,
  );
  return rows.length ? String(rows[0].account_id) : null;
}

/** Records a payment the provider has proven. Idempotent: webhook and verify
 *  both call this for every payment, in either order, possibly at once.
 *
 *  Each step is one guarded statement. When the plain apply does not hold, the
 *  checkout is classified: if the only obstacle is a newer UNPAID checkout
 *  holding the live payment (the customer paid an older order late), that
 *  newer one is superseded, because money paid beats an intent to pay, and the
 *  apply is retried. If an application can no longer take the money at all,
 *  the payment is recorded and refunded. Bounded, because each loop means a
 *  concurrent change won a race and the next pass sees its result. */
export async function markCheckoutPaid(checkoutId: string, providerPaymentId: string | null): Promise<PaidOutcome> {
  if (!isUuid(checkoutId)) return { kind: "not_found" };
  for (let attempt = 0; attempt < 3; attempt++) {
    let applied: string | null;
    try {
      applied = await applyPayment(checkoutId, providerPaymentId);
    } catch (err) {
      // Lost a race for the one live payment of an application. Re-classify.
      if (!isUniqueViolation(err)) throw err;
      continue;
    }
    if (applied) return { kind: "paid", accountId: applied };

    const rows = await query(
      (sql) => sql`
        SELECT c.state, c.account_id,
          COALESCE(array_agg(ci.application_id) FILTER (WHERE ci.application_id IS NOT NULL), '{}') AS application_ids,
          COALESCE(bool_or(
            a.account_id <> c.account_id
            OR a.state <> ALL(${PAYABLE_STATES}::text[])
            OR EXISTS (SELECT 1 FROM payments p
                       WHERE p.application_id = a.id AND p.state IN ('authorized', 'captured')
                         AND p.checkout_id IS DISTINCT FROM c.id)), TRUE) AS blocked
        FROM checkouts c
        LEFT JOIN checkout_items ci ON ci.checkout_id = c.id
        LEFT JOIN applications a ON a.id = ci.application_id
        WHERE c.id = ${checkoutId}::uuid
        GROUP BY c.id`,
    );
    if (!rows.length) return { kind: "not_found" };
    const r = rows[0];
    if (r.state === "paid") return { kind: "already_paid" };
    if (r.blocked === true) {
      const accountId = await applyUnneededPayment(checkoutId, providerPaymentId);
      if (accountId) return { kind: "refunding", accountId };
      continue;
    }
    await supersedeOpenCheckouts(String(r.account_id), (r.application_ids as string[]) ?? [], checkoutId);
  }
  throw new PaymentsStoreUnavailableError("could not record the payment after three attempts");
}

// ── Refunds ──────────────────────────────────────────────────────────────────

export interface RefundWork {
  id: string;
  amountMinor: number;
  currency: string;
  reason: string;
  providerRef: string | null;
  paymentId: string;
  applicationId: string;
  provider: string | null;
  providerPaymentId: string | null;
  checkoutId: string | null;
}

/** Refunds to send (no provider reference yet), and sent ones still pending
 *  after half an hour, to reconcile in case their webhook never arrived.
 *  Only those the given provider took the money for: a refund goes back the
 *  way it came. Unsent first, so a backlog of slow reconciles cannot starve a
 *  new refund. */
export async function refundsToProcess(provider: string, limit: number): Promise<RefundWork[]> {
  const rows = await query(
    (sql) => sql`
      SELECT r.id, r.amount_minor, r.currency, r.reason, r.provider_ref,
             p.id AS payment_id, p.application_id, p.provider,
             c.provider_payment_id, c.id AS checkout_id
      FROM refunds r
      JOIN payments p ON p.id = r.payment_id
      LEFT JOIN checkouts c ON c.id = p.checkout_id
      WHERE r.state = 'pending' AND p.provider = ${provider}
        AND (r.provider_ref IS NULL OR r.created_at < NOW() - INTERVAL '30 minutes')
      ORDER BY r.provider_ref IS NOT NULL, r.created_at
      LIMIT ${limit}::int`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    amountMinor: num(r.amount_minor),
    currency: String(r.currency),
    reason: String(r.reason),
    providerRef: (r.provider_ref as string | null) ?? null,
    paymentId: String(r.payment_id),
    applicationId: String(r.application_id),
    provider: (r.provider as string | null) ?? null,
    providerPaymentId: (r.provider_payment_id as string | null) ?? null,
    checkoutId: (r.checkout_id as string | null) ?? null,
  }));
}

/** Remembers the provider's refund id. Never overwrites a different one: two
 *  provider refunds for one row would mean the idempotency key failed, and
 *  that must stay visible rather than be papered over. */
export async function recordRefundSent(refundId: string, providerRef: string): Promise<boolean> {
  const rows = await query(
    (sql) => sql`
      UPDATE refunds SET provider_ref = ${providerRef}
      WHERE id = ${refundId}::uuid AND state = 'pending'
        AND (provider_ref IS NULL OR provider_ref = ${providerRef})
      RETURNING id`,
  );
  return rows.length > 0;
}

/** A refund reached its final state at the provider.
 *
 *  On success: the refund is settled, the ledger records the money leaving
 *  (reversing the duplicate-charge liability, or the fees it covered: the
 *  service fee first, any remainder from the government fee we had not yet
 *  passed on), the payment becomes `refunded` once refunds cover it in full,
 *  and the timeline says so. Only from `pending`, so a redelivered webhook or
 *  a reconcile racing the webhook settles it once. Addressed by our id or by
 *  the provider's refund id, whichever the caller has. */
export async function settleRefund(
  key: { refundId: string | null; providerRef: string | null },
  outcome: "succeeded" | "failed",
): Promise<boolean> {
  const refundId = key.refundId && isUuid(key.refundId) ? key.refundId : null;
  if (!refundId && !key.providerRef) return false;
  const rows = await query(
    (sql) => sql`
      WITH r AS (
        UPDATE refunds
        SET state = ${outcome}::text,
            settled_at = CASE WHEN ${outcome}::text = 'succeeded' THEN NOW() ELSE settled_at END,
            provider_ref = COALESCE(provider_ref, ${key.providerRef}::text)
        WHERE state = 'pending'
          AND (id = ${refundId}::uuid OR provider_ref = ${key.providerRef}::text)
        RETURNING id, payment_id, amount_minor, currency, reason, state
      ),
      p AS (
        SELECT p.id, p.application_id, p.service_fee_minor, p.govt_fee_minor
        FROM payments p JOIN r ON r.payment_id = p.id
      ),
      led AS (
        INSERT INTO ledger_entries (entry_group, account_code, entry_type, amount_minor, currency,
                                    application_id, payment_id, refund_id, memo)
        SELECT md5('refund:' || r.id::text)::uuid, v.code, 'refund', v.amt, r.currency,
               p.application_id, p.id, r.id, 'refund ' || r.reason
        FROM r JOIN p ON p.id = r.payment_id
        CROSS JOIN LATERAL (VALUES
          ('cash', -r.amount_minor),
          ('refund_payable',
             CASE WHEN r.reason = 'duplicate_charge' THEN r.amount_minor ELSE 0 END),
          ('service_fee_revenue',
             CASE WHEN r.reason = 'duplicate_charge' THEN 0
                  ELSE LEAST(r.amount_minor, p.service_fee_minor) END),
          ('govt_fee_payable',
             CASE WHEN r.reason = 'duplicate_charge' THEN 0
                  ELSE r.amount_minor - LEAST(r.amount_minor, p.service_fee_minor) END)
        ) v(code, amt)
        WHERE r.state = 'succeeded' AND v.amt <> 0
      ),
      paid_back AS (
        UPDATE payments pp SET state = 'refunded', updated_at = NOW()
        FROM r
        WHERE pp.id = r.payment_id AND r.state = 'succeeded' AND pp.state = 'captured'
          AND r.amount_minor + (SELECT COALESCE(sum(x.amount_minor), 0) FROM refunds x
                                WHERE x.payment_id = pp.id AND x.state = 'succeeded' AND x.id <> r.id)
              >= pp.govt_fee_minor + pp.service_fee_minor
        RETURNING pp.id
      ),
      ev AS (
        INSERT INTO status_events (application_id, kind, actor_type, summary, detail)
        SELECT p.application_id, 'payment', 'system',
               CASE WHEN r.state = 'succeeded'
                    THEN 'Refund sent to your original payment method'
                    ELSE 'The refund did not go through yet. Earth Visa is looking into it.' END,
               jsonb_build_object('refundId', r.id, 'amountMinor', r.amount_minor, 'currency', r.currency)
        FROM r JOIN p ON p.id = r.payment_id
      )
      SELECT r.id, (SELECT count(*) FROM paid_back)::int AS refunded FROM r`,
  );
  return rows.length > 0;
}
