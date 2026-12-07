import { NextResponse } from "next/server";
import { jsonObject, ok, optionalText } from "@/lib/filing/http";
import { verifyCheckoutPayment } from "@/lib/payments/checkouts";
import { paymentsUnavailable } from "@/lib/payments/http";

export const dynamic = "force-dynamic";

// POST /api/checkouts/[id]/razorpay/verify
//   { t, razorpay_order_id, razorpay_payment_id, razorpay_signature } -> { checkout }
//   { t, failed: true, reason? }                                       -> { checkout }
//
// Called by the pay page, which holds the pay token `t` and never the session
// token. A success is accepted only with Razorpay's payment signature and the
// payment's own record at Razorpay; `failed` only ever moves a pending
// checkout to the retryable `failed` state.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const body = await jsonObject(req);
    if (body instanceof NextResponse) return body;
    const { id } = await ctx.params;
    const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
    const result = await verifyCheckoutPayment(id, {
      token: text(body.t),
      failed: body.failed === true,
      reason: optionalText(body.reason, 300),
      orderId: text(body.razorpay_order_id),
      paymentId: text(body.razorpay_payment_id),
      signature: text(body.razorpay_signature),
    });
    return ok(result.body, result.status);
  } catch (err) {
    return paymentsUnavailable(err);
  }
}
