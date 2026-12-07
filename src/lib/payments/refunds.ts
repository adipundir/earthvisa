import { configuredProvider } from "@/lib/payments/config";
import { RazorpayError, createRefund, fetchRefund, type RazorpayRefund } from "@/lib/payments/razorpay";
import { recordRefundSent, refundsToProcess, settleRefund } from "@/lib/payments/store";

// Sends pending refunds to the provider and reconciles the ones still pending
// there. Refund rows are written by whoever decides money goes back (withdraw
// before filing, a payment that arrived when it was no longer needed); this is
// the only code that moves it.
//
// Run by the cron/outbox worker (POST /api/cron/outbox) and right after a
// payment that queued a refund. Safe to run concurrently with itself: every
// provider call carries the refund row's id as `X-Refund-Idempotency`, so two
// workers sending the same row create ONE refund at Razorpay, and settling is
// a guarded single statement.

export interface RefundRun {
  attempted: number;
  succeeded: number;
  failed: number;
}

/** Never throws for a provider error on one refund: that refund is logged and
 *  retried on the next run (or marked failed when Razorpay refuses it outright),
 *  and the rest of the batch still goes. A database outage does throw, so the
 *  cron reports it instead of claiming an empty run. */
export async function processRefunds(opts: { limit?: number } = {}): Promise<RefundRun> {
  const run: RefundRun = { attempted: 0, succeeded: 0, failed: 0 };
  const provider = configuredProvider();
  if (!provider) return run;

  for (const work of await refundsToProcess(provider.kind, opts.limit ?? 20)) {
    run.attempted++;

    if (provider.kind === "test") {
      // Development provider: no money moved, so nothing to send.
      if (await settleRefund({ refundId: work.id, providerRef: `rfnd_test_${work.id}` }, "succeeded")) {
        run.succeeded++;
      }
      continue;
    }

    if (!work.providerPaymentId) {
      console.error(`[refunds] ${work.id}: payment has no provider payment id; cannot refund`);
      continue;
    }

    try {
      let refund: RazorpayRefund;
      if (work.providerRef) {
        refund = await fetchRefund(provider, work.providerRef);
      } else {
        refund = await createRefund(provider, {
          paymentId: work.providerPaymentId,
          amountMinor: work.amountMinor,
          idempotencyKey: work.id,
          notes: {
            refundId: work.id,
            applicationId: work.applicationId,
            reason: work.reason,
          },
        });
        await recordRefundSent(work.id, refund.id);
      }
      if (refund.status === "processed") {
        if (await settleRefund({ refundId: work.id, providerRef: refund.id }, "succeeded")) run.succeeded++;
      } else if (refund.status === "failed") {
        if (await settleRefund({ refundId: work.id, providerRef: refund.id }, "failed")) run.failed++;
      }
      // "pending": Razorpay is still working on it; refund.processed settles it.
    } catch (err) {
      // 400 is Razorpay refusing this refund for good (more than the payment,
      // a payment too old to refund): retrying every run would never succeed,
      // so it is recorded as failed for a person to handle. Anything else
      // (timeouts, 5xx, 409 "already in progress", 429) is retried next run.
      if (err instanceof RazorpayError && err.status === 400 && !work.providerRef) {
        console.error(`[refunds] ${work.id}: refused by Razorpay: ${err.message}`);
        if (await settleRefund({ refundId: work.id, providerRef: null }, "failed")) run.failed++;
      } else {
        console.error(`[refunds] ${work.id}: will retry: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return run;
}
