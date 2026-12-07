import type { NextResponse } from "next/server";
import { fail, unavailable } from "@/lib/filing/http";
import { RazorpayError } from "@/lib/payments/razorpay";
import { PaymentsStoreUnavailableError } from "@/lib/payments/store";

/** The filing routes' 503 mapping plus the two payment-specific failures: our
 *  database, and Razorpay itself being unreachable or refusing a call. Both
 *  are "try again", never a reason for the client to drop its token. */
export function paymentsUnavailable(err: unknown): NextResponse {
  if (err instanceof RazorpayError) {
    console.error(`[payments] Razorpay ${err.status} ${err.code ?? ""}: ${err.message}`);
    return fail(503, "payments_unavailable", "Payments are not available right now. Please try again shortly.");
  }
  if (err instanceof PaymentsStoreUnavailableError) {
    return fail(503, "unavailable", "Something went wrong on our side. Please try again shortly.");
  }
  return unavailable(err);
}
