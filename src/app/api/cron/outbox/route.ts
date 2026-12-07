import { createHash, timingSafeEqual } from "node:crypto";
import { fail, json } from "@/lib/auth/http";
import { drainStorageDeletions } from "@/lib/auth/deletion";
import { runHousekeeping } from "@/lib/notify/housekeeping";
import { processOutbox } from "@/lib/notify/outbox";
import { processRefunds } from "@/lib/payments/refunds";

// POST /api/cron/outbox (Authorization: Bearer $CRON_SECRET)
//
// The scheduled guarantee behind every best-effort path. Each call, in order:
//   1. sends a batch of notification outbox rows,
//   2. retries due refunds (payments slice),
//   3. sweeps queued stored-file deletions,
//   4. deletes dead codes, sessions, old rate-limit rows and old published
//      outbox rows (the privacy page's retention promise).
// Each step is independent: one failing does not stop the others, and the
// response says which failed so the scheduler's log shows it.
//
// Call it on the canonical host (https://earthvisa.in), every minute or so.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Constant-time: both sides are hashed first so lengths match and the
 *  comparison leaks nothing about the secret, not even its length. */
function authorised(req: Request, secret: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(match[1].trim()), digest(secret));
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (err) {
    console.error(`[cron] ${name} failed:`, err instanceof Error ? err.message : err);
    return { error: err instanceof Error ? err.message.slice(0, 200) : "failed" };
  }
}

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return fail(503, "unavailable", "Scheduled jobs are not configured.");
  if (!authorised(req, secret)) return fail(401, "unauthenticated", "Wrong or missing cron secret.");

  const outbox = await step("outbox", () => processOutbox({ limit: 50 }));
  const refunds = await step("refunds", () => processRefunds({ limit: 20 }));
  const storage = await step("storage", () => drainStorageDeletions(50));
  const housekeeping = await step("housekeeping", runHousekeeping);
  return json({ outbox, refunds, storage, housekeeping });
}
