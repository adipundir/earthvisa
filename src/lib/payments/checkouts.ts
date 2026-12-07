import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { validateApplication, type FieldError } from "@/lib/filing/validate";
import { configuredProvider, payBaseUrl, type PaymentsProvider } from "@/lib/payments/config";
import { afterPaymentChange } from "@/lib/payments/kick";
import {
  capturePayment,
  createOrder,
  fetchPayment,
  paymentSignature,
  verifyPaymentSignature,
  verifyWebhookSignature,
  type RazorpayPayment,
} from "@/lib/payments/razorpay";
import {
  type CheckoutRecord,
  checkoutContact,
  expireIfStale,
  getAccountCheckout,
  getCheckoutByOrderId,
  getCheckoutForTokenCheck,
  insertCheckout,
  markCheckoutFailed,
  markCheckoutPaid,
  payableCandidates,
  settleRefund,
  supersedeOpenCheckouts,
} from "@/lib/payments/store";

// The checkout flow (contract section 4), between the routes and the store.
//
// Trust model, because three different callers can move money state here:
//   - the app, with a session token: creates and reads ITS checkouts;
//   - the pay page, with a pay token: may report a failure and submit a
//     provider-signed success, nothing else;
//   - Razorpay, with a webhook signature.
// Nothing becomes `paid` on the word of the app or the page. Verify needs the
// provider's payment signature AND (for Razorpay) the provider's own record of
// the payment, fetched server-side; the webhook needs the webhook signature.

/** How long a pay link works. The checkout itself still accepts a payment the
 *  customer completed after this (see markCheckoutPaid). */
const PAY_WINDOW_MS = 30 * 60_000;
/** One checkout pays for one trip's travellers; more is a bug or abuse. */
const MAX_APPLICATIONS = 9;

export interface CheckoutJson {
  id: string;
  state: CheckoutRecord["state"];
  amountMinor: number;
  currency: string;
  items: { applicationId: string; travellerName: string | null; govtFeeMinor: number; serviceFeeMinor: number }[];
  payUrl: string | null;
  expiresAt: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** The pay token: an HMAC of the checkout id under the provider's secret, so
 *  it can be re-derived for `GET /api/checkouts/:id` without being stored.
 *  Only its hash is in the database, like session tokens, and the check is
 *  against that hash, so rotating the secret simply retires open pay links. */
function payToken(checkoutId: string, provider: PaymentsProvider): string {
  return createHmac("sha256", provider.keySecret).update(`earthvisa-pay-token:${checkoutId}`).digest("base64url");
}

function tokenMatches(record: CheckoutRecord, token: string): boolean {
  if (!record.payTokenHash || !token) return false;
  const a = Buffer.from(sha256Hex(token), "hex");
  const b = Buffer.from(record.payTokenHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function toJson(record: CheckoutRecord, requestUrl: string | null): CheckoutJson {
  let payUrl: string | null = null;
  if (requestUrl && record.state === "pending" && Date.parse(record.expiresAt) > Date.now()) {
    const provider = configuredProvider();
    if (provider && provider.kind === record.provider) {
      const token = payToken(record.id, provider);
      if (tokenMatches(record, token)) {
        payUrl = `${payBaseUrl(requestUrl)}/pay/${record.id}?t=${token}`;
      }
    }
  }
  return {
    id: record.id,
    state: record.state,
    amountMinor: record.amountMinor,
    currency: record.currency,
    items: record.items.map((i) => ({
      applicationId: i.applicationId,
      travellerName: i.travellerName,
      govtFeeMinor: i.govtFeeMinor,
      serviceFeeMinor: i.serviceFeeMinor,
    })),
    payUrl,
    expiresAt: record.expiresAt,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses `{applicationIds}`: 1..9 distinct UUIDs, lower-cased, sorted (so the
 *  idempotency hash does not depend on order). Null = malformed. */
export function parseApplicationIds(body: unknown): string[] | null {
  if (!body || typeof body !== "object" || !("applicationIds" in body)) return null;
  const raw = body.applicationIds;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_APPLICATIONS) return null;
  if (!raw.every((v): v is string => typeof v === "string" && UUID_RE.test(v))) return null;
  const ids = [...new Set(raw.map((v) => v.toLowerCase()))].sort();
  return ids.length === raw.length ? ids : null;
}

// ── App: create and read ─────────────────────────────────────────────────────

export async function createCheckout(
  accountId: string,
  applicationIds: string[],
  requestUrl: string,
): Promise<ApiResult> {
  const candidates = await payableCandidates(accountId, applicationIds);
  const found = new Set(candidates.map((c) => c.id));
  const missing = applicationIds.filter((id) => !found.has(id));
  if (missing.length) {
    // Not yours and not there look the same, deliberately.
    return { status: 404, body: { error: "Application not found.", code: "not_found", applicationIds: missing } };
  }

  const notPayable = candidates.filter((c) => c.paid || (c.state !== "draft" && c.state !== "collecting"));
  if (notPayable.length) {
    return {
      status: 409,
      body: {
        error: "Some of these applications are already paid or can no longer be paid for.",
        code: "not_payable",
        applicationIds: notPayable.map((c) => c.id),
      },
    };
  }

  const currencies = new Set(candidates.map((c) => c.currency));
  if (currencies.size !== 1) {
    return { status: 400, body: { error: "These applications cannot be paid together.", code: "bad_request" } };
  }
  const [currency] = currencies;

  // The same validation as POST /validate, so the app never sees "complete"
  // there and "incomplete" here.
  const incomplete: { applicationId: string; fields: FieldError[] }[] = [];
  for (const c of candidates) {
    const fields = await validateApplication(accountId, c.id);
    if (fields.length) incomplete.push({ applicationId: c.id, fields });
  }
  if (incomplete.length) {
    return {
      status: 422,
      body: { error: "Some details are missing.", code: "incomplete", applications: incomplete },
    };
  }

  const amountMinor = candidates.reduce((sum, c) => sum + c.govtFeeMinor + c.serviceFeeMinor, 0);
  const free = amountMinor === 0;
  const provider = free ? null : configuredProvider();
  if (!free && !provider) {
    return {
      status: 503,
      body: { error: "Payments are not available right now. Please try again later.", code: "payments_unavailable" },
    };
  }

  const id = randomUUID();
  let providerOrderId: string | null = null;
  if (provider?.kind === "razorpay") {
    const order = await createOrder(provider, {
      amountMinor,
      currency,
      receipt: id,
      notes: {
        checkoutId: id,
        references: candidates.map((c) => c.referenceCode).join(",").slice(0, 250),
      },
    });
    providerOrderId = order.id;
  } else if (provider?.kind === "test") {
    providerOrderId = `order_test_${randomBytes(9).toString("base64url")}`;
  }

  const items = candidates.map((c) => ({
    applicationId: c.id,
    govtFeeMinor: c.govtFeeMinor,
    serviceFeeMinor: c.serviceFeeMinor,
  }));
  let inserted = false;
  for (let attempt = 0; attempt < 3 && !inserted; attempt++) {
    // Separate statements on purpose: see "ONE LIVE PAYMENT" in store.ts.
    await supersedeOpenCheckouts(accountId, applicationIds, null);
    inserted = await insertCheckout({
      id,
      accountId,
      provider: provider?.kind ?? "none",
      providerOrderId,
      payTokenHash: provider ? sha256Hex(payToken(id, provider)) : null,
      amountMinor,
      currency,
      expiresAt: new Date(Date.now() + PAY_WINDOW_MS).toISOString(),
      items,
    });
  }
  if (!inserted) {
    // Something moved underneath (paid by a concurrent request, withdrawn).
    return {
      status: 409,
      body: {
        error: "Some of these applications can no longer be paid for.",
        code: "not_payable",
        applicationIds,
      },
    };
  }

  if (free) {
    // Nothing to collect: paid at once, through the same transition a real
    // payment takes, so the timeline, outbox and states are identical.
    await markCheckoutPaid(id, null);
    afterPaymentChange({ refunds: false });
  }

  const record = await getAccountCheckout(accountId, id);
  if (!record) throw new Error("checkout vanished after insert");
  return { status: 201, body: { checkout: toJson(record, requestUrl) } };
}

export async function readCheckout(
  accountId: string,
  checkoutId: string,
  requestUrl: string,
): Promise<CheckoutJson | null> {
  let record = await getAccountCheckout(accountId, checkoutId);
  if (!record) return null;
  if (record.state === "pending" && Date.parse(record.expiresAt) <= Date.now() && (await expireIfStale(record.id))) {
    record = (await getAccountCheckout(accountId, checkoutId)) ?? record;
  }
  return toJson(record, requestUrl);
}

// ── Pay page ─────────────────────────────────────────────────────────────────

export interface PayPageData {
  checkout: CheckoutRecord;
  provider: PaymentsProvider | null;
  contact: { email: string | null; phone: string | null };
  /** Test provider only: a pre-signed success the "Pay (test)" button posts. */
  testPayment: { orderId: string; paymentId: string; signature: string } | null;
}

/** Everything the pay page renders, or null when the token does not open this
 *  checkout (wrong, missing, or for another checkout: indistinguishable). */
export async function payPageData(checkoutId: string, token: string): Promise<PayPageData | null> {
  let checkout = await getCheckoutForTokenCheck(checkoutId);
  if (!checkout || !tokenMatches(checkout, token)) return null;
  if (checkout.state === "pending" && Date.parse(checkout.expiresAt) <= Date.now() && (await expireIfStale(checkout.id))) {
    checkout = (await getCheckoutForTokenCheck(checkoutId)) ?? checkout;
  }
  let provider = configuredProvider();
  if (provider && provider.kind !== checkout.provider) provider = null;
  let testPayment: PayPageData["testPayment"] = null;
  if (provider?.kind === "test" && checkout.providerOrderId) {
    const paymentId = `pay_test_${randomBytes(9).toString("base64url")}`;
    testPayment = {
      orderId: checkout.providerOrderId,
      paymentId,
      signature: paymentSignature(checkout.providerOrderId, paymentId, provider.keySecret),
    };
  }
  return { checkout, provider, contact: await checkoutContact(checkout.id), testPayment };
}

export interface VerifyInput {
  token: string;
  failed: boolean;
  reason: string | null;
  orderId: string;
  paymentId: string;
  signature: string;
}

/** POST /api/checkouts/:id/razorpay/verify, from the pay page. */
export async function verifyCheckoutPayment(checkoutId: string, input: VerifyInput): Promise<ApiResult> {
  const checkout = await getCheckoutForTokenCheck(checkoutId);
  if (!checkout || !tokenMatches(checkout, input.token)) {
    return { status: 404, body: { error: "Checkout not found.", code: "not_found" } };
  }

  if (input.failed) {
    // Harmless to accept from the token holder: `failed` is not terminal and
    // a later success still lands.
    await markCheckoutFailed(checkout.id, input.reason || "Payment did not go through");
    return { status: 200, body: { checkout: toJson((await getCheckoutForTokenCheck(checkoutId)) ?? checkout, null) } };
  }

  const provider = configuredProvider();
  if (!provider || provider.kind !== checkout.provider || !checkout.providerOrderId) {
    return { status: 503, body: { error: "Payments are not available right now.", code: "payments_unavailable" } };
  }
  if (input.orderId !== checkout.providerOrderId || !input.paymentId) {
    return { status: 400, body: { error: "This payment is not for this checkout.", code: "bad_request" } };
  }
  if (!verifyPaymentSignature(input.orderId, input.paymentId, input.signature, provider.keySecret)) {
    return { status: 400, body: { error: "The payment could not be verified.", code: "invalid_signature" } };
  }

  if (provider.kind === "razorpay") {
    // The signature proves Razorpay authorised THIS payment for THIS order. The
    // payment record says whether money was actually captured; with manual
    // capture configured on the account, capturing is our job.
    let payment: RazorpayPayment = await fetchPayment(provider, input.paymentId);
    if (payment.order_id !== checkout.providerOrderId || payment.amount !== checkout.amountMinor) {
      console.error(`[payments] verify: payment ${payment.id} does not match checkout ${checkout.id}`);
      return { status: 400, body: { error: "This payment is not for this checkout.", code: "bad_request" } };
    }
    if (payment.status === "authorized") {
      payment = await capturePayment(provider, payment.id, checkout.amountMinor, checkout.currency);
    }
    if (payment.status !== "captured") {
      if (payment.status === "failed") {
        await markCheckoutFailed(checkout.id, payment.error_description || "Payment did not go through");
      }
      return {
        status: 409,
        body: { error: "The payment has not completed.", code: "payment_not_captured", paymentStatus: payment.status },
      };
    }
  }

  const outcome = await markCheckoutPaid(checkout.id, input.paymentId);
  if (outcome.kind === "paid" || outcome.kind === "refunding") {
    afterPaymentChange({ refunds: outcome.kind === "refunding" });
  }
  const fresh = (await getCheckoutForTokenCheck(checkoutId)) ?? checkout;
  return { status: 200, body: { checkout: toJson(fresh, null) } };
}

// ── Razorpay webhook ─────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

function entity(body: Json, name: string): Json | null {
  const payload = body.payload;
  if (!payload || typeof payload !== "object" || !(name in payload)) return null;
  const wrapper = (payload as Json)[name];
  if (!wrapper || typeof wrapper !== "object" || !("entity" in wrapper)) return null;
  const value = wrapper.entity;
  return value && typeof value === "object" ? (value as Json) : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** POST /api/webhooks/razorpay. Every handled event is idempotent through the
 *  store's guarded transitions, so Razorpay's at-least-once, unordered
 *  delivery needs no event log. Unknown events and orders that are not ours
 *  are acknowledged (200) so Razorpay stops retrying them. */
export async function handleRazorpayWebhook(rawBody: string, signature: string): Promise<ApiResult> {
  const provider = configuredProvider();
  if (!provider) {
    return { status: 503, body: { error: "Payments are not configured.", code: "payments_unavailable" } };
  }
  if (!signature || !verifyWebhookSignature(rawBody, signature, provider.webhookSecret)) {
    return { status: 400, body: { error: "Invalid signature.", code: "invalid_signature" } };
  }

  let body: Json;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    body = parsed as Json;
  } catch {
    return { status: 400, body: { error: "Invalid JSON.", code: "bad_request" } };
  }
  const event = str(body.event);
  const payment = entity(body, "payment");
  const ack: ApiResult = { status: 200, body: { ok: true } };

  if (event === "refund.processed" || event === "refund.failed") {
    const refund = entity(body, "refund");
    const notes = refund?.notes && typeof refund.notes === "object" ? (refund.notes as Json) : {};
    await settleRefund(
      { refundId: str(notes.refundId), providerRef: str(refund?.id) },
      event === "refund.processed" ? "succeeded" : "failed",
    );
    return ack;
  }

  if (event !== "payment.captured" && event !== "order.paid" && event !== "payment.authorized" && event !== "payment.failed") {
    return ack;
  }
  const orderId = str(entity(body, "order")?.id) ?? str(payment?.order_id);
  const paymentId = str(payment?.id);
  if (!orderId) return ack;
  const checkout = await getCheckoutByOrderId(orderId);
  if (!checkout) return ack; // another integration's order

  if (event === "payment.failed") {
    await markCheckoutFailed(checkout.id, str(payment?.error_description) ?? "Payment did not go through");
    return ack;
  }
  if (!paymentId || payment?.amount !== checkout.amountMinor || payment?.currency !== checkout.currency) {
    console.error(`[payments] webhook ${event}: payment does not match checkout ${checkout.id}`);
    return ack;
  }

  if (event === "payment.authorized") {
    // Manual capture configured and the page never verified (closed mid-way):
    // capture here, or Razorpay refunds it automatically days later while the
    // application sits unpaid. Already captured is the common case.
    if (provider.kind !== "razorpay" || checkout.state === "paid") return ack;
    const fresh = await fetchPayment(provider, paymentId);
    const captured =
      fresh.status === "authorized"
        ? await capturePayment(provider, paymentId, checkout.amountMinor, checkout.currency)
        : fresh;
    if (captured.status !== "captured") return ack;
  }

  const outcome = await markCheckoutPaid(checkout.id, paymentId);
  if (outcome.kind === "paid" || outcome.kind === "refunding") {
    afterPaymentChange({ refunds: outcome.kind === "refunding" });
  }
  return ack;
}
