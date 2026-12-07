import { NextResponse } from "next/server";
import { handleRazorpayWebhook } from "@/lib/payments/checkouts";
import { paymentsUnavailable } from "@/lib/payments/http";

export const dynamic = "force-dynamic";

// POST /api/webhooks/razorpay
//
// Signed with X-Razorpay-Signature (HMAC-SHA256 of the RAW body under
// RAZORPAY_WEBHOOK_SECRET), so the body is read as text and only parsed after
// the signature holds. Handles payment.captured, order.paid,
// payment.authorized, payment.failed, refund.processed and refund.failed;
// everything else is acknowledged and ignored. A 5xx makes Razorpay retry,
// which is exactly what a database outage should cause.
export async function POST(req: Request) {
  try {
    const raw = await req.text();
    const result = await handleRazorpayWebhook(raw, req.headers.get("x-razorpay-signature")?.trim() ?? "");
    return NextResponse.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
  } catch (err) {
    return paymentsUnavailable(err);
  }
}
