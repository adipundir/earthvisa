import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { makeSql, type Sql } from "../src/lib/db";
import { createSession } from "../src/lib/auth/store";
import { POST as createCheckoutRoute } from "../src/app/api/checkouts/route";
import { GET as getCheckoutRoute } from "../src/app/api/checkouts/[id]/route";
import { POST as verifyRoute } from "../src/app/api/checkouts/[id]/razorpay/verify/route";
import { POST as webhookRoute } from "../src/app/api/webhooks/razorpay/route";
import { GET as payPageRoute } from "../src/app/pay/[id]/route";
import { paymentSignature } from "../src/lib/payments/razorpay";
import { processRefunds } from "../src/lib/payments/refunds";

// Checkouts, payment verification, webhooks and refunds against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ev_payments \
//     node --import tsx --test tests/payments-checkout.test.ts
//
// Routes are called with real Request objects. The development provider
// (PAYMENTS_PROVIDER=test) drives the pay page; Razorpay paths run against the
// real client code with `fetch` replaced by a fake Razorpay API.

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : "TEST_DATABASE_URL is not set (needs a migrated Postgres)";
if (DB) process.env.DATABASE_URL = DB;

const env = process.env as Record<string, string | undefined>;
const realFetch = globalThis.fetch;
const WEBHOOK_SECRET = "whsec_test_0123456789";
const KEY_SECRET = "key_secret_0123456789";

function useTestProvider() {
  delete env.RAZORPAY_KEY_ID;
  delete env.RAZORPAY_KEY_SECRET;
  delete env.RAZORPAY_WEBHOOK_SECRET;
  env.PAYMENTS_PROVIDER = "test";
}

function useRazorpay() {
  delete env.PAYMENTS_PROVIDER;
  env.RAZORPAY_KEY_ID = "rzp_test_abcdef123456";
  env.RAZORPAY_KEY_SECRET = KEY_SECRET;
  env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
}

function noProvider() {
  delete env.PAYMENTS_PROVIDER;
  delete env.RAZORPAY_KEY_ID;
  delete env.RAZORPAY_KEY_SECRET;
  delete env.RAZORPAY_WEBHOOK_SECRET;
}

let sql: Sql;

// ── Fixtures ─────────────────────────────────────────────────────────────────

const FORM = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["applicant"],
  properties: {
    applicant: {
      type: "object",
      required: ["surname", "given_names"],
      properties: {
        surname: { type: "string", minLength: 1 },
        given_names: { type: "string", minLength: 1 },
      },
    },
  },
};

interface Corridor {
  id: string;
  formId: string;
}

async function corridor(govt: number, service: number): Promise<Corridor> {
  const [c] = await sql`
    INSERT INTO corridors (residence_iso3, destination_iso3, visa_product_id, visa_type, display_name,
                           channel, govt_fee_minor, service_fee_minor, currency, govt_fee_paid_by, is_open)
    VALUES ('IND', 'VNM', ${`test-${randomUUID()}`}, 'e-Visa', 'Vietnam e-Visa', 'e_visa',
            ${govt}, ${service}, 'INR', 'earthvisa', TRUE)
    RETURNING id`;
  const [f] = await sql`
    INSERT INTO form_versions (corridor_id, version, status, json_schema, ui_schema, checksum, published_at)
    VALUES (${c.id}::uuid, 1, 'published', ${JSON.stringify(FORM)}::jsonb, '{"version":2,"steps":[]}'::jsonb,
            ${randomUUID()}, NOW())
    RETURNING id`;
  return { id: String(c.id), formId: String(f.id) };
}

async function account(): Promise<{ id: string; token: string }> {
  const [a] = await sql`
    INSERT INTO accounts (email) VALUES (${`pay-${randomUUID().slice(0, 8)}@example.com`}) RETURNING id`;
  return { id: String(a.id), token: await createSession(String(a.id)) };
}

async function application(
  accountId: string,
  c: Corridor,
  opts: { complete?: boolean; govt?: number; service?: number } = {},
): Promise<string> {
  const answers = opts.complete === false
    ? { applicant: { given_names: "Asha" } }
    : { applicant: { given_names: "Asha", surname: "Rao" }, contact: { phone_e164: "+919800000000" } };
  const [r] = await sql`
    INSERT INTO applications (account_id, corridor_id, form_version_id, reference_code, group_id, state,
                              answers, quoted_govt_fee_minor, quoted_service_fee_minor, quoted_currency)
    VALUES (${accountId}::uuid, ${c.id}::uuid, ${c.formId}::uuid,
            ${`EV-T${randomUUID().slice(0, 8).toUpperCase()}`}, ${randomUUID()}::uuid, 'collecting',
            ${JSON.stringify(answers)}::jsonb, ${opts.govt ?? 260000}, ${opts.service ?? 99900}, 'INR')
    RETURNING id`;
  return String(r.id);
}

// ── Requests ─────────────────────────────────────────────────────────────────

const BASE = "http://localhost:3104";
type Json = Record<string, unknown>;
type CheckoutJson = {
  id: string;
  state: string;
  amountMinor: number;
  currency: string;
  items: { applicationId: string; travellerName: string | null; govtFeeMinor: number; serviceFeeMinor: number }[];
  payUrl: string | null;
  expiresAt: string;
};

async function checkout(token: string, applicationIds: string[], headers: Record<string, string> = {}) {
  const res = await createCheckoutRoute(
    new Request(`${BASE}/api/checkouts`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ applicationIds }),
    }),
  );
  return { status: res.status, body: (await res.json()) as Json & { checkout: CheckoutJson } };
}

async function readCheckout(token: string, id: string) {
  const res = await getCheckoutRoute(
    new Request(`${BASE}/api/checkouts/${id}`, { headers: { authorization: `Bearer ${token}` } }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, body: (await res.json()) as Json & { checkout: CheckoutJson } };
}

async function payPage(id: string, token: string) {
  const res = await payPageRoute(new Request(`${BASE}/pay/${id}?t=${encodeURIComponent(token)}`), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, html: await res.text(), headers: res.headers };
}

const payToken = (payUrl: string) => new URL(payUrl).searchParams.get("t") ?? "";

/** The pre-signed test payment the "Pay (test)" button would post. */
function testPaymentFrom(html: string): { orderId: string; paymentId: string; signature: string } {
  const m = /var C = (\{[\s\S]*?\});\n/.exec(html);
  assert.ok(m, "pay page has no config");
  const config = JSON.parse(m[1]) as { test: { orderId: string; paymentId: string; signature: string } | null };
  assert.ok(config.test, "pay page is not in test mode");
  return config.test;
}

async function verify(id: string, body: Json) {
  const res = await verifyRoute(
    new Request(`${BASE}/api/checkouts/${id}/razorpay/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, body: (await res.json()) as Json & { checkout: CheckoutJson } };
}

async function payWithTestProvider(c: CheckoutJson) {
  assert.ok(c.payUrl);
  const t = payToken(c.payUrl);
  const page = await payPage(c.id, t);
  const p = testPaymentFrom(page.html);
  return verify(c.id, {
    t,
    razorpay_order_id: p.orderId,
    razorpay_payment_id: p.paymentId,
    razorpay_signature: p.signature,
  });
}

async function webhook(payload: Json, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(payload);
  const signature = createHmac("sha256", secret).update(raw).digest("hex");
  const res = await webhookRoute(
    new Request(`${BASE}/api/webhooks/razorpay`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-razorpay-signature": signature },
      body: raw,
    }),
  );
  return { status: res.status, body: (await res.json()) as Json };
}

const capturedEvent = (orderId: string, paymentId: string, amount: number) => ({
  entity: "event",
  event: "payment.captured",
  contains: ["payment"],
  payload: {
    payment: {
      entity: { id: paymentId, entity: "payment", order_id: orderId, amount, currency: "INR", status: "captured" },
    },
  },
});

async function orderIdOf(checkoutId: string): Promise<string> {
  const [r] = await sql`SELECT provider_order_id FROM checkouts WHERE id = ${checkoutId}::uuid`;
  return String(r.provider_order_id);
}

async function states(ids: string[]): Promise<string[]> {
  const rows = await sql`SELECT state FROM applications WHERE id = ANY(${ids}::uuid[]) ORDER BY id`;
  return rows.map((r) => String(r.state));
}

async function ledgerFor(checkoutId: string) {
  const groups = await sql`
    SELECT entry_group, sum(amount_minor)::bigint AS total FROM ledger_entries
    WHERE payment_id IN (SELECT id FROM payments WHERE checkout_id = ${checkoutId}::uuid)
    GROUP BY entry_group`;
  const [cash] = await sql`
    SELECT COALESCE(sum(amount_minor), 0)::bigint AS cash, count(*)::int AS rows FROM ledger_entries
    WHERE entry_type = 'capture' AND account_code = 'cash'
      AND payment_id IN (SELECT id FROM payments WHERE checkout_id = ${checkoutId}::uuid)`;
  const [all] = await sql`
    SELECT count(*)::int AS n FROM ledger_entries
    WHERE payment_id IN (SELECT id FROM payments WHERE checkout_id = ${checkoutId}::uuid)`;
  return {
    unbalanced: groups.filter((g) => Number(g.total) !== 0).length,
    cash: Number(cash.cash),
    rows: Number(all.n),
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("checkouts", { skip }, () => {
  let paid: Corridor;
  let free: Corridor;

  before(async () => {
    sql = makeSql();
    paid = await corridor(260000, 99900);
    free = await corridor(0, 0);
  });
  after(() => {
    globalThis.fetch = realFetch;
    noProvider();
  });

  test("rejects malformed bodies, foreign applications and incomplete ones", async () => {
    useTestProvider();
    const me = await account();
    const other = await account();
    const mine = await application(me.id, paid);
    const theirs = await application(other.id, paid);
    const incomplete = await application(me.id, paid, { complete: false });

    assert.equal((await checkout(me.token, [])).status, 400);
    assert.equal((await checkout(me.token, ["not-a-uuid"])).status, 400);
    assert.equal((await checkout(me.token, [mine, mine])).status, 400);
    assert.equal((await checkout("nope", [mine])).status, 401);

    const foreign = await checkout(me.token, [mine, theirs]);
    assert.equal(foreign.status, 404);
    assert.equal(foreign.body.code, "not_found");
    assert.deepEqual(foreign.body.applicationIds, [theirs]);

    const missing = await checkout(me.token, [mine, incomplete]);
    assert.equal(missing.status, 422);
    assert.equal(missing.body.code, "incomplete");
    const apps = missing.body.applications as { applicationId: string; fields: { path: string }[] }[];
    assert.equal(apps.length, 1);
    assert.equal(apps[0].applicationId, incomplete);
    assert.ok(apps[0].fields.some((f) => f.path.startsWith("/applicant")), JSON.stringify(apps[0].fields));

    // Nothing was written for any of the refused requests.
    const [n] = await sql`SELECT count(*)::int AS n FROM payments WHERE application_id = ANY(${[mine, incomplete]}::uuid[])`;
    assert.equal(n.n, 0);
  });

  test("answers 503 payments_unavailable when no provider is configured", async () => {
    noProvider();
    const me = await account();
    const app = await application(me.id, paid);
    const res = await checkout(me.token, [app]);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, "payments_unavailable");
  });

  test("a total of 0 is paid at once and moves the applications to ready", async () => {
    noProvider(); // no provider needed when there is nothing to collect
    const me = await account();
    const app = await application(me.id, free, { govt: 0, service: 0 });
    const res = await checkout(me.token, [app]);
    assert.equal(res.status, 201);
    assert.equal(res.body.checkout.state, "paid");
    assert.equal(res.body.checkout.amountMinor, 0);
    assert.equal(res.body.checkout.payUrl, null);
    assert.deepEqual(await states([app]), ["ready"]);
    const [p] = await sql`SELECT state FROM payments WHERE application_id = ${app}::uuid`;
    assert.equal(p.state, "captured");
    assert.equal((await ledgerFor(res.body.checkout.id)).rows, 0);
  });

  test("test provider: pay page, verify, ready, ledger balanced, replays change nothing", async () => {
    useTestProvider();
    const me = await account();
    const other = await account();
    const a1 = await application(me.id, paid);
    const a2 = await application(me.id, paid);

    const key = randomUUID();
    const created = await checkout(me.token, [a1, a2], { "idempotency-key": key });
    assert.equal(created.status, 201);
    const c = created.body.checkout;
    assert.equal(c.state, "pending");
    assert.equal(c.amountMinor, 2 * (260000 + 99900));
    assert.equal(c.currency, "INR");
    assert.equal(c.items.length, 2);
    assert.equal(c.items[0].travellerName, "Asha Rao");
    assert.ok(c.payUrl?.startsWith(`${BASE}/pay/${c.id}?t=`));

    // Same key, same body: the first response, not a second order.
    const replay = await checkout(me.token, [a2, a1], { "idempotency-key": key });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.checkout.id, c.id);

    assert.equal((await readCheckout(other.token, c.id)).status, 404);
    const read = await readCheckout(me.token, c.id);
    assert.equal(read.status, 200);
    assert.equal(read.body.checkout.payUrl, c.payUrl);

    const page = await payPage(c.id, payToken(c.payUrl!));
    assert.equal(page.status, 200);
    assert.match(page.headers.get("x-robots-tag") ?? "", /noindex/);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.match(page.html, /Pay \(test\)/);
    assert.match(page.html, /Asha Rao/);
    assert.doesNotMatch(page.html, /[\u2013\u2014]/, "no en or em dashes in copy");
    assert.equal((await payPage(c.id, "wrong")).status, 404);

    const p = testPaymentFrom(page.html);
    const forged = await verify(c.id, {
      t: payToken(c.payUrl!),
      razorpay_order_id: p.orderId,
      razorpay_payment_id: p.paymentId,
      razorpay_signature: "0".repeat(64),
    });
    assert.equal(forged.status, 400);
    assert.equal(forged.body.code, "invalid_signature");
    assert.equal((await verify(c.id, { t: "wrong", razorpay_order_id: p.orderId })).status, 404);

    const body = {
      t: payToken(c.payUrl!),
      razorpay_order_id: p.orderId,
      razorpay_payment_id: p.paymentId,
      razorpay_signature: p.signature,
    };
    const ok = await verify(c.id, body);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.checkout.state, "paid");
    assert.deepEqual(await states([a1, a2]), ["ready", "ready"]);

    const pays = await sql`SELECT state, captured_at, collection_mode, provider_ref FROM payments WHERE checkout_id = ${c.id}::uuid`;
    assert.equal(pays.length, 2);
    for (const row of pays) {
      assert.equal(row.state, "captured");
      assert.ok(row.captured_at);
      assert.equal(row.collection_mode, "earthvisa_collects");
      assert.match(String(row.provider_ref), new RegExp(`^${p.orderId}:`));
    }

    const ledger = await ledgerFor(c.id);
    assert.equal(ledger.unbalanced, 0);
    assert.equal(ledger.cash, c.amountMinor);

    const events = await sql`
      SELECT kind, from_state, to_state, actor_type FROM status_events
      WHERE application_id = ${a1}::uuid ORDER BY id`;
    assert.deepEqual(
      events.map((e) => [e.kind, e.from_state, e.to_state, e.actor_type]),
      [["payment", null, null, "system"], ["transition", "collecting", "ready", "system"]],
    );
    const outbox = await sql`
      SELECT topic, payload FROM outbox WHERE application_id = ANY(${[a1, a2]}::uuid[]) ORDER BY topic`;
    assert.equal(outbox.length, 4);
    for (const row of outbox) {
      assert.equal((row.payload as Json).accountId, me.id);
      assert.equal((row.payload as Json).checkoutId, c.id);
    }

    // Verify again, and the webhook for the same payment: nothing moves twice.
    assert.equal((await verify(c.id, body)).status, 200);
    useRazorpay();
    assert.equal((await webhook(capturedEvent(p.orderId, p.paymentId, c.amountMinor))).status, 200);
    useTestProvider();
    assert.equal((await ledgerFor(c.id)).rows, ledger.rows);
    const [ob] = await sql`SELECT count(*)::int AS n FROM outbox WHERE application_id = ANY(${[a1, a2]}::uuid[])`;
    assert.equal(ob.n, 4);
    const [ev] = await sql`SELECT count(*)::int AS n FROM status_events WHERE application_id = ${a1}::uuid`;
    assert.equal(ev.n, 2);

    // Already paid: a new checkout for it is refused.
    const again = await checkout(me.token, [a1]);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "not_payable");
    assert.deepEqual(again.body.applicationIds, [a1]);

    // The pay link now shows the paid state instead of a pay button.
    const after = await payPage(c.id, payToken(c.payUrl!));
    assert.match(after.html, /Payment received/);
    assert.doesNotMatch(after.html, /Pay \(test\)/);
  });

  test("a failed attempt is retryable on the same checkout", async () => {
    useTestProvider();
    const me = await account();
    const app = await application(me.id, paid);
    const c = (await checkout(me.token, [app])).body.checkout;
    const failed = await verify(c.id, { t: payToken(c.payUrl!), failed: true, reason: "Card declined" });
    assert.equal(failed.status, 200);
    assert.equal(failed.body.checkout.state, "failed");
    assert.deepEqual(await states([app]), ["collecting"]);

    const ok = await payWithTestProvider({ ...c, payUrl: c.payUrl });
    assert.equal(ok.body.checkout.state, "paid");
    assert.deepEqual(await states([app]), ["ready"]);
  });

  test("an expired checkout reads as expired, voids its payment, and still accepts a late payment", async () => {
    useTestProvider();
    const me = await account();
    const app = await application(me.id, paid);
    const c = (await checkout(me.token, [app])).body.checkout;
    const t = payToken(c.payUrl!);
    const pay = testPaymentFrom((await payPage(c.id, t)).html);

    await sql`UPDATE checkouts SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = ${c.id}::uuid`;
    const read = await readCheckout(me.token, c.id);
    assert.equal(read.body.checkout.state, "expired");
    assert.equal(read.body.checkout.payUrl, null);
    const [p] = await sql`SELECT state FROM payments WHERE checkout_id = ${c.id}::uuid`;
    assert.equal(p.state, "voided");
    assert.match((await payPage(c.id, t)).html, /This link has expired/);

    // The customer finished paying in the sheet after the window closed.
    const late = await verify(c.id, {
      t,
      razorpay_order_id: pay.orderId,
      razorpay_payment_id: pay.paymentId,
      razorpay_signature: pay.signature,
    });
    assert.equal(late.body.checkout.state, "paid");
    assert.deepEqual(await states([app]), ["ready"]);
  });

  test("a new checkout voids the older pending one; paying the old one late still lands", async () => {
    useTestProvider();
    const me = await account();
    const app = await application(me.id, paid);
    const first = (await checkout(me.token, [app])).body.checkout;
    const firstPay = testPaymentFrom((await payPage(first.id, payToken(first.payUrl!))).html);

    const second = (await checkout(me.token, [app])).body.checkout;
    assert.notEqual(second.id, first.id);
    const rows = await sql`
      SELECT c.id, c.state AS checkout_state, p.state AS payment_state
      FROM checkouts c JOIN payments p ON p.checkout_id = c.id
      WHERE c.id = ANY(${[first.id, second.id]}::uuid[])`;
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    assert.equal(byId.get(first.id)?.checkout_state, "expired");
    assert.equal(byId.get(first.id)?.payment_state, "voided");
    assert.equal(byId.get(second.id)?.checkout_state, "pending");
    assert.equal(byId.get(second.id)?.payment_state, "pending");

    // Money paid beats an intent to pay: the old order is revived, the new one
    // is superseded, and exactly one payment is live.
    const late = await verify(first.id, {
      t: payToken(first.payUrl!),
      razorpay_order_id: firstPay.orderId,
      razorpay_payment_id: firstPay.paymentId,
      razorpay_signature: firstPay.signature,
    });
    assert.equal(late.body.checkout.state, "paid");
    assert.deepEqual(await states([app]), ["ready"]);
    const live = await sql`
      SELECT checkout_id FROM payments WHERE application_id = ${app}::uuid
        AND state IN ('pending', 'authorized', 'captured')`;
    assert.deepEqual(live.map((r) => String(r.checkout_id)), [first.id]);
    const [s] = await sql`SELECT state FROM checkouts WHERE id = ${second.id}::uuid`;
    assert.equal(s.state, "expired");
  });

  test("a payment that arrives after the application was paid elsewhere is refunded", async () => {
    useTestProvider();
    const me = await account();
    const app = await application(me.id, paid);
    const first = (await checkout(me.token, [app])).body.checkout;
    const firstPay = testPaymentFrom((await payPage(first.id, payToken(first.payUrl!))).html);
    const second = (await checkout(me.token, [app])).body.checkout;
    assert.equal((await payWithTestProvider(second)).body.checkout.state, "paid");

    const dup = await verify(first.id, {
      t: payToken(first.payUrl!),
      razorpay_order_id: firstPay.orderId,
      razorpay_payment_id: firstPay.paymentId,
      razorpay_signature: firstPay.signature,
    });
    assert.equal(dup.body.checkout.state, "paid");
    const [r] = await sql`
      SELECT r.reason, r.state, r.amount_minor FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.checkout_id = ${first.id}::uuid`;
    assert.equal(r.reason, "duplicate_charge");
    assert.equal(r.state, "pending");
    assert.equal(Number(r.amount_minor), first.amountMinor);
    assert.equal((await ledgerFor(first.id)).unbalanced, 0);

    // The development provider settles refunds without a network call.
    const run = await processRefunds();
    assert.ok(run.succeeded >= 1);
    const [settled] = await sql`
      SELECT r.state FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE p.checkout_id = ${first.id}::uuid`;
    assert.equal(settled.state, "succeeded");
    assert.equal((await ledgerFor(first.id)).unbalanced, 0);
  });
});

describe("razorpay", { skip }, () => {
  let paid: Corridor;
  const calls: { method: string; url: string; headers: Headers; body: Json | null }[] = [];
  let paymentStatus: "authorized" | "captured" = "captured";
  let refundStatus: "processed" | "pending" = "processed";
  const orders = new Map<string, number>();

  before(async () => {
    sql = makeSql();
    paid = await corridor(260000, 99900);
    useRazorpay();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://api.razorpay.com/")) return realFetch(input, init);
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Json) : null;
      calls.push({ method, url, headers: new Headers(init?.headers), body });
      const path = new URL(url).pathname;
      if (path === "/v1/orders") {
        const id = `order_${randomUUID().slice(0, 12)}`;
        orders.set(id, Number(body?.amount));
        return Response.json({ id, entity: "order", amount: body?.amount, currency: body?.currency, status: "created" });
      }
      let m = /^\/v1\/payments\/(pay_\w+)\/capture$/.exec(path);
      if (m) return Response.json({ id: m[1], order_id: lastOrder, amount: body?.amount, currency: "INR", status: "captured" });
      m = /^\/v1\/payments\/(pay_\w+)\/refund$/.exec(path);
      if (m) {
        return Response.json({ id: `rfnd_${randomUUID().slice(0, 10)}`, entity: "refund", payment_id: m[1], amount: body?.amount, status: refundStatus });
      }
      m = /^\/v1\/payments\/(pay_\w+)$/.exec(path);
      if (m) return Response.json({ id: m[1], order_id: lastOrder, amount: orders.get(lastOrder), currency: "INR", status: paymentStatus });
      return Response.json({ error: { code: "BAD_REQUEST_ERROR", description: "unknown" } }, { status: 400 });
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
    noProvider();
  });

  let lastOrder = "";

  async function openCheckout(me: { id: string; token: string }) {
    const app = await application(me.id, paid);
    const res = await checkout(me.token, [app]);
    assert.equal(res.status, 201);
    lastOrder = await orderIdOf(res.body.checkout.id);
    return { app, c: res.body.checkout, orderId: lastOrder };
  }

  test("creates a Razorpay order in paise with the checkout id as receipt; the page loads Razorpay Checkout", async () => {
    const me = await account();
    const { c, orderId } = await openCheckout(me);
    const call = calls.find((x) => x.url.endsWith("/v1/orders") && orders.has(orderId) && x.body?.receipt === c.id);
    assert.ok(call);
    assert.equal(call.body?.amount, 359900);
    assert.equal(call.body?.currency, "INR");
    assert.match(call.headers.get("authorization") ?? "", /^Basic /);

    const page = await payPage(c.id, payToken(c.payUrl!));
    assert.match(page.html, /checkout\.razorpay\.com\/v1\/checkout\.js/);
    assert.match(page.html, /"order_id":"order_/);
    assert.match(page.html, /"block\.upi"/);
    assert.match(page.html, /"color":"#B23528"/);
    assert.doesNotMatch(page.html, new RegExp(KEY_SECRET), "the key secret never reaches the page");
  });

  test("verify checks the signature, captures an authorized payment, and marks paid", async () => {
    const me = await account();
    const { app, c, orderId } = await openCheckout(me);
    paymentStatus = "authorized";
    const paymentId = "pay_verify123";
    const res = await verify(c.id, {
      t: payToken(c.payUrl!),
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: paymentSignature(orderId, paymentId, KEY_SECRET),
    });
    paymentStatus = "captured";
    assert.equal(res.status, 200);
    assert.equal(res.body.checkout.state, "paid");
    assert.ok(calls.some((x) => x.url.endsWith(`/payments/${paymentId}/capture`) && x.body?.amount === c.amountMinor));
    assert.deepEqual(await states([app]), ["ready"]);
  });

  test("webhook: bad signature rejected, payment.captured marks paid once", async () => {
    const me = await account();
    const { app, c, orderId } = await openCheckout(me);
    const event = capturedEvent(orderId, "pay_webhook123", c.amountMinor);

    const forged = await webhook(event, "not-the-secret");
    assert.equal(forged.status, 400);
    assert.deepEqual(await states([app]), ["collecting"]);

    assert.equal((await webhook(event)).status, 200);
    assert.equal((await webhook(event)).status, 200);
    assert.deepEqual(await states([app]), ["ready"]);
    const ledger = await ledgerFor(c.id);
    assert.equal(ledger.unbalanced, 0);
    assert.equal(ledger.cash, c.amountMinor);
    const [co] = await sql`SELECT state, provider_payment_id FROM checkouts WHERE id = ${c.id}::uuid`;
    assert.equal(co.state, "paid");
    assert.equal(co.provider_payment_id, "pay_webhook123");

    // An event for an order that is not ours is acknowledged and ignored.
    assert.equal((await webhook(capturedEvent("order_unknown", "pay_x", 100))).status, 200);
  });

  test("webhook: payment.failed fails a pending checkout but never a paid one", async () => {
    const me = await account();
    const { c, orderId } = await openCheckout(me);
    const failed = {
      event: "payment.failed",
      payload: { payment: { entity: { id: "pay_f1", order_id: orderId, amount: c.amountMinor, currency: "INR", status: "failed", error_description: "Bank declined" } } },
    };
    await webhook(failed);
    assert.equal((await readCheckout(me.token, c.id)).body.checkout.state, "failed");
    await webhook(capturedEvent(orderId, "pay_f2", c.amountMinor));
    await webhook(failed); // a late failure for the earlier attempt
    assert.equal((await readCheckout(me.token, c.id)).body.checkout.state, "paid");
  });

  test("processRefunds sends a withdrawal refund once, idempotently, and settles it", async () => {
    const me = await account();
    const { c, orderId } = await openCheckout(me);
    await webhook(capturedEvent(orderId, "pay_refund1", c.amountMinor));
    // What withdraw writes for a paid application (filing slice).
    const [refund] = await sql`
      INSERT INTO refunds (payment_id, amount_minor, currency, reason, state)
      SELECT id, govt_fee_minor + service_fee_minor, currency, 'withdrawn_before_filing', 'pending'
      FROM payments WHERE checkout_id = ${c.id}::uuid
      RETURNING id`;

    refundStatus = "processed";
    const run = await processRefunds();
    assert.ok(run.succeeded >= 1);
    const sent = calls.filter((x) => x.url.endsWith("/payments/pay_refund1/refund"));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].headers.get("x-refund-idempotency"), refund.id);
    assert.equal(sent[0].body?.amount, c.amountMinor);
    assert.equal(sent[0].body?.speed, "normal");

    const [r] = await sql`SELECT state, provider_ref, settled_at FROM refunds WHERE id = ${refund.id}::uuid`;
    assert.equal(r.state, "succeeded");
    assert.match(String(r.provider_ref), /^rfnd_/);
    assert.ok(r.settled_at);
    const [p] = await sql`SELECT state FROM payments WHERE checkout_id = ${c.id}::uuid`;
    assert.equal(p.state, "refunded");
    const ledger = await ledgerFor(c.id);
    assert.equal(ledger.unbalanced, 0);
    const [net] = await sql`
      SELECT sum(amount_minor)::bigint AS cash FROM ledger_entries
      WHERE account_code = 'cash' AND payment_id IN (SELECT id FROM payments WHERE checkout_id = ${c.id}::uuid)`;
    assert.equal(Number(net.cash), 0, "money in, money out");

    // A second run has nothing to send.
    await processRefunds();
    assert.equal(calls.filter((x) => x.url.endsWith("/payments/pay_refund1/refund")).length, 1);
  });

  test("a refund still pending at Razorpay is settled by refund.processed", async () => {
    const me = await account();
    const { c, orderId } = await openCheckout(me);
    await webhook(capturedEvent(orderId, "pay_refund2", c.amountMinor));
    const [refund] = await sql`
      INSERT INTO refunds (payment_id, amount_minor, currency, reason, state)
      SELECT id, service_fee_minor, currency, 'refusal', 'pending'
      FROM payments WHERE checkout_id = ${c.id}::uuid
      RETURNING id`;
    refundStatus = "pending";
    await processRefunds();
    refundStatus = "processed";
    const [sent] = await sql`SELECT state, provider_ref FROM refunds WHERE id = ${refund.id}::uuid`;
    assert.equal(sent.state, "pending");
    assert.ok(sent.provider_ref);

    const event = {
      event: "refund.processed",
      payload: { refund: { entity: { id: sent.provider_ref, payment_id: "pay_refund2", amount: 99900, status: "processed", notes: { refundId: refund.id } } } },
    };
    assert.equal((await webhook(event)).status, 200);
    assert.equal((await webhook(event)).status, 200);
    const [done] = await sql`SELECT state FROM refunds WHERE id = ${refund.id}::uuid`;
    assert.equal(done.state, "succeeded");
    // A partial (service fee only) refund leaves the payment captured.
    const [p] = await sql`SELECT state FROM payments WHERE checkout_id = ${c.id}::uuid`;
    assert.equal(p.state, "captured");
    const [rows] = await sql`SELECT count(*)::int AS n FROM ledger_entries WHERE refund_id = ${refund.id}::uuid`;
    assert.equal(rows.n, 2);
    assert.equal((await ledgerFor(c.id)).unbalanced, 0);
  });
});
