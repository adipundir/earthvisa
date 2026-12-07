import { after } from "next/server";
import { kickOutbox } from "@/lib/notify/outbox";
import { processRefunds } from "@/lib/payments/refunds";

/** After a payment lands, deliver its notifications now instead of at the next
 *  cron tick, and send any refund it queued.
 *
 *  Best effort by design: the outbox rows and refund rows are already
 *  committed, so a failure here only means the cron delivers them a little
 *  later. Outside a request (tests, scripts) `after` throws; the cron covers
 *  that case the same way. */
export function afterPaymentChange(opts: { refunds: boolean }): void {
  try {
    after(async () => {
      await kickOutbox();
      if (!opts.refunds) return;
      try {
        await processRefunds({ limit: 10 });
      } catch (err) {
        console.error("[payments] refund run failed", err instanceof Error ? err.message : err);
      }
    });
  } catch {
    // Not inside a request scope.
  }
}
