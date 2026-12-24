import { apnsConfig, createApnsSender, type PushSender } from "@/lib/notify/apns";
import { countryName, renderApplicationTopic, renderEnquiryTopic, type Rendered } from "@/lib/notify/copy";
import {
  applicationContext,
  claimOutbox,
  devicesFor,
  enquiryContext,
  forgetDevice,
  markFailed,
  markPublished,
  type OutboxRow,
} from "@/lib/notify/store";
import { EmailUnavailableError, sendEmail, type EmailMessage } from "@/lib/email/send";

// The outbox sender (contract section 9).
//
// Rows are written by the slice that changed state, in the same statement as
// the change. This turns them into an email and a push for the applicant, or
// an email to OPS_NOTIFY_EMAIL, and marks them published.
//
// Delivery order is EMAIL THEN PUSH, and only an email failure retries the
// row. Email is the durable record; a retry after a sent push would push the
// same news twice. So a push failure is recorded in last_error and the row is
// still published, and a 410 from APNs deletes the device for good.
//
// Runs two ways: kickOutbox() from other slices via Next `after()` right
// after a write (fast path), and POST /api/cron/outbox on a schedule (the
// guarantee). Both may run at once; claims use SKIP LOCKED, so they never
// send the same row.

export const NOTIFY_TOPICS = [
  "application.ready",
  "application.paid",
  "application.transition",
  "application.action_required",
  "application.outcome_ready",
  "application.interview_scheduled",
  "enquiry.created",
  "enquiry.message",
  "enquiry.replied",
];

export interface OutboxTransports {
  sendEmail: (message: EmailMessage) => Promise<unknown>;
  /** null = APNs not configured: email only. */
  push: PushSender | null;
  /** OPS_NOTIFY_EMAIL; null = operator emails are skipped. */
  opsEmail: string | null;
}

let defaultPush: { sender: PushSender | null } | null = null;

function defaultTransports(): OutboxTransports {
  if (!defaultPush) {
    let sender: PushSender | null = null;
    try {
      const cfg = apnsConfig();
      sender = cfg ? createApnsSender(cfg) : null;
    } catch (err) {
      // Start-up validation refuses a broken config in production; this only
      // happens in development, where email-only is the right fallback.
      console.error("[outbox] APNs misconfigured, push disabled:", err instanceof Error ? err.message : err);
    }
    defaultPush = { sender };
  }
  return {
    sendEmail,
    push: defaultPush.sender,
    opsEmail: process.env.OPS_NOTIFY_EMAIL?.trim() || null,
  };
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

interface Plan {
  rendered: Rendered | null;
  accountId: string | null;
  /** Recipient address for applicant mail (verified only). */
  email: string | null;
  /** Why nothing was rendered, recorded on the published row. */
  skip?: string;
}

async function plan(row: OutboxRow): Promise<Plan> {
  const p = row.payload;
  const accountId = str(p.accountId);

  if (row.topic.startsWith("application.")) {
    const applicationId = str(p.applicationId) ?? row.applicationId;
    if (!accountId || !applicationId) return { rendered: null, accountId, email: null, skip: "payload lacks accountId/applicationId" };
    const app = await applicationContext(accountId, applicationId);
    if (!app) return { rendered: null, accountId, email: null, skip: "application or account gone" };
    const place = await countryName(app.destinationIso3);
    return { rendered: renderApplicationTopic(row.topic, p, app, place), accountId, email: app.email };
  }

  const enquiryId = str(p.enquiryId);
  if (!enquiryId) return { rendered: null, accountId, email: null, skip: "payload lacks enquiryId" };
  // Operator topics may lack accountId (they go to Earth Visa, not to a
  // person); the applicant topic must have it, so the lookup stays scoped.
  const scope = row.topic === "enquiry.replied" ? accountId : null;
  if (row.topic === "enquiry.replied" && !scope) return { rendered: null, accountId, email: null, skip: "payload lacks accountId" };
  const enquiry = await enquiryContext(scope, enquiryId);
  if (!enquiry) return { rendered: null, accountId, email: null, skip: "enquiry or account gone" };
  return { rendered: renderEnquiryTopic(row.topic, enquiry), accountId, email: enquiry.email };
}

/** Delivers one claimed row. Throws only for failures worth a retry. */
async function deliver(row: OutboxRow, t: OutboxTransports): Promise<string | null> {
  const { rendered, accountId, email, skip } = await plan(row);
  if (!rendered) return skip ?? "nothing to send for this topic";
  const notes: string[] = [];

  const mail = async (msg: EmailMessage) => {
    try {
      await t.sendEmail(msg);
    } catch (err) {
      // No transport configured is not worth retrying for ever; anything else
      // (provider down, rate limited) is.
      if (err instanceof EmailUnavailableError) notes.push("email not configured");
      else throw err;
    }
  };

  if (rendered.ops) {
    if (t.opsEmail) await mail({ to: t.opsEmail, ...rendered.ops });
    else notes.push("OPS_NOTIFY_EMAIL not set");
  }

  if (rendered.applicant && accountId) {
    if (email) await mail({ to: email, ...rendered.applicant.email });
    else notes.push("no verified email");

    if (t.push) {
      const devices = await devicesFor(accountId);
      for (const device of devices) {
        try {
          const outcome = await t.push.send(device, rendered.applicant.push);
          if (outcome.ok) continue;
          if (outcome.gone) await forgetDevice(accountId, device.token);
          notes.push(`push ${outcome.status} ${outcome.reason}`.trim());
        } catch (err) {
          notes.push(`push error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } else {
      notes.push("APNs not configured");
    }
  }
  return notes.length ? notes.join("; ").slice(0, 500) : null;
}

export interface OutboxRun {
  claimed: number;
  published: number;
  failed: number;
}

/** Claims and delivers one batch. Transports are injectable for tests. */
export async function processOutbox(
  opts: { limit?: number; transports?: Partial<OutboxTransports> } = {},
): Promise<OutboxRun> {
  const transports = { ...defaultTransports(), ...opts.transports };
  const rows = await claimOutbox(opts.limit ?? 25, NOTIFY_TOPICS);
  let published = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await markPublished(row.id, await deliver(row, transports));
      published++;
    } catch (err) {
      failed++;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[outbox] row ${row.id} (${row.topic}) failed:`, message);
      await markFailed(row.id, message).catch((e) => console.error("[outbox] markFailed:", e));
    }
  }
  return { claimed: rows.length, published, failed };
}

let running: Promise<void> | null = null;
let again = false;

/** Fire-and-forget delivery after a write, for `after(kickOutbox)`. Never
 *  throws. One run at a time per process; a kick during a run schedules one
 *  more pass instead of a second concurrent one. */
export function kickOutbox(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await processOutbox();
      } while (again);
    } catch (err) {
      console.error("[outbox] kick failed:", err instanceof Error ? err.message : err);
    } finally {
      running = null;
    }
  })();
  return running;
}
