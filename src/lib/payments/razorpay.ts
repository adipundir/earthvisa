import { createHmac, timingSafeEqual } from "node:crypto";

// Razorpay over plain fetch, no SDK: four endpoints and two HMACs do not earn a
// dependency, and the SDK's retry and error shapes would be one more thing to
// learn when a payment is stuck.
//
// References (Razorpay docs):
//   Orders        POST /v1/orders {amount (paise), currency, receipt <= 40 chars, notes <= 15 keys}
//   Payment       GET  /v1/payments/:id, POST /v1/payments/:id/capture {amount, currency}
//   Refund        POST /v1/payments/:id/refund {amount, speed, receipt, notes}
//                 with `X-Refund-Idempotency: <key>` (>= 10 chars) so a retry
//                 after a timeout can never refund twice.
//                 GET  /v1/refunds/:id to reconcile one that is still pending.
//   Checkout      signature = hex HMAC_SHA256(order_id + "|" + payment_id, key_secret)
//   Webhooks      X-Razorpay-Signature = hex HMAC_SHA256(raw body, webhook_secret)

const API = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 15_000;

export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "RazorpayError";
  }
}

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
}

function errorField(json: unknown, field: "description" | "code"): string | null {
  if (!json || typeof json !== "object" || !("error" in json)) return null;
  const error = json.error;
  if (!error || typeof error !== "object" || !(field in error)) return null;
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
}

/** Response bodies are typed by the endpoint that returns them. Callers check
 *  the fields they act on (ids, amounts, status) before trusting them. */
async function call<T>(
  creds: RazorpayCredentials,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64")}`,
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON from the gateway is an outage page; the status says enough.
  }
  if (!res.ok) {
    throw new RazorpayError(
      errorField(json, "description") ?? `Razorpay ${method} ${path} failed with ${res.status}`,
      res.status,
      errorField(json, "code"),
    );
  }
  if (!json || typeof json !== "object" || typeof (json as { id?: unknown }).id !== "string") {
    throw new RazorpayError(`Razorpay ${method} ${path} returned no entity`, 502, null);
  }
  return json as T;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export async function createOrder(
  creds: RazorpayCredentials,
  input: { amountMinor: number; currency: string; receipt: string; notes: Record<string, string> },
): Promise<RazorpayOrder> {
  const order = await call<RazorpayOrder>(creds, "POST", "/orders", {
    amount: input.amountMinor,
    currency: input.currency,
    receipt: input.receipt.slice(0, 40),
    notes: input.notes,
  });
  if (order.amount !== input.amountMinor) {
    throw new RazorpayError("Razorpay returned an order that does not match the request", 502, null);
  }
  return order;
}

export interface RazorpayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  error_description?: string | null;
}

export async function fetchPayment(creds: RazorpayCredentials, paymentId: string): Promise<RazorpayPayment> {
  return call<RazorpayPayment>(creds, "GET", `/payments/${encodeURIComponent(paymentId)}`);
}

/** Captures an authorized payment. Needed only when the account's capture
 *  setting is manual; with auto-capture the payment is already `captured`. */
export async function capturePayment(
  creds: RazorpayCredentials,
  paymentId: string,
  amountMinor: number,
  currency: string,
): Promise<RazorpayPayment> {
  return call<RazorpayPayment>(creds, "POST", `/payments/${encodeURIComponent(paymentId)}/capture`, {
    amount: amountMinor,
    currency,
  });
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: "pending" | "processed" | "failed";
}

export async function createRefund(
  creds: RazorpayCredentials,
  input: { paymentId: string; amountMinor: number; idempotencyKey: string; notes: Record<string, string> },
): Promise<RazorpayRefund> {
  return call<RazorpayRefund>(
    creds,
    "POST",
    `/payments/${encodeURIComponent(input.paymentId)}/refund`,
    { amount: input.amountMinor, speed: "normal", receipt: input.idempotencyKey.slice(0, 40), notes: input.notes },
    { "x-refund-idempotency": input.idempotencyKey },
  );
}

export async function fetchRefund(creds: RazorpayCredentials, refundId: string): Promise<RazorpayRefund> {
  return call<RazorpayRefund>(creds, "GET", `/refunds/${encodeURIComponent(refundId)}`);
}

// ── Signatures ───────────────────────────────────────────────────────────────

/** Constant-time comparison of a hex signature we computed with one we were
 *  handed. A plain `===` leaks how many leading characters matched. */
function sameHex(expected: string, given: string): boolean {
  if (!/^[0-9a-f]+$/i.test(given) || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(given.toLowerCase(), "hex"));
}

export function paymentSignature(orderId: string, paymentId: string, keySecret: string): string {
  return createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
}

export function verifyPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  return sameHex(paymentSignature(orderId, paymentId, keySecret), signature);
}

/** Over the RAW body. Re-serialising parsed JSON changes whitespace and key
 *  order and every signature stops matching. */
export function verifyWebhookSignature(rawBody: string, signature: string, webhookSecret: string): boolean {
  return sameHex(createHmac("sha256", webhookSecret).update(rawBody).digest("hex"), signature);
}
