import { apnsConfig } from "@/lib/notify/apns";

// Start-up validation for notifications and the cron endpoint. Absent is off
// (no push, no operator email, cron answers 503); present must be valid.

type Environment = Record<string, string | undefined>;

export function notifyConfigErrors(env: Environment = process.env): string[] {
  const errors: string[] = [];
  try {
    apnsConfig(env);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  const ops = env.OPS_NOTIFY_EMAIL?.trim();
  if (ops && !/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(ops)) {
    errors.push("OPS_NOTIFY_EMAIL must be one email address");
  }
  const cron = env.CRON_SECRET?.trim();
  if (cron && cron.length < 32) errors.push("CRON_SECRET must be at least 32 characters");
  return errors;
}
