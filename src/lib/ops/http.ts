import { after, NextResponse } from "next/server";
import { FilingStoreUnavailableError } from "@/lib/filing/store";
import { StorageUnavailableError } from "@/lib/filing/storage";
import { kickOutbox } from "@/lib/notify/outbox";
import { authenticateOps, type Operator } from "./auth";
import { isOpsConfigured } from "./config";
import { OpsUnavailableError } from "./db";

// Shared plumbing for /api/ops/*: configuration gate, operator auth, the
// error envelope from contract section 0, and `no-store` on everything (every
// ops response depends on who is asking, including the 401s).

const NO_STORE = { "cache-control": "no-store" };

export function opsJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function opsError(
  status: number,
  code: string,
  error: string,
  extra: Record<string, unknown> = {},
): NextResponse {
  return opsJson({ error, code, ...extra }, status);
}

export const notFound = () => opsError(404, "not_found", "Not found.");

export async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/** True for the failures that are ours, not the caller's: answer 503. */
export function isUnavailable(err: unknown): boolean {
  return (
    err instanceof OpsUnavailableError ||
    err instanceof StorageUnavailableError ||
    err instanceof FilingStoreUnavailableError
  );
}

export function unavailable(err: unknown): NextResponse {
  if (err instanceof StorageUnavailableError) {
    return opsError(503, "storage_unavailable", "Document storage is not available right now.");
  }
  return opsError(503, "unavailable", "Not available right now. Try again shortly.");
}

/** Gate, authenticate, run. Config off -> 503 (nothing to sign in to);
 *  no or bad credentials -> 401; store down -> 503. */
export async function withOperator(
  req: Request,
  handler: (op: Operator) => Promise<Response>,
): Promise<Response> {
  if (!isOpsConfigured()) {
    return opsError(503, "unavailable", "The ops console is not configured.");
  }
  try {
    const op = await authenticateOps(req);
    if (!op) return opsError(401, "unauthenticated", "Sign in to the ops console.");
    return await handler(op);
  } catch (err) {
    if (isUnavailable(err)) return unavailable(err);
    throw err;
  }
}

/** Runs the outbox processor after the response, so the applicant hears
 *  about a transition in seconds rather than at the next cron tick. Best
 *  effort: the rows are already committed and the cron sends them anyway.
 *  Outside a Next request scope (tests, scripts) `after` throws; skipping is
 *  correct there for the same reason. */
export function kickOutboxAfterResponse(): void {
  try {
    after(async () => {
      try {
        await kickOutbox();
      } catch (err) {
        console.error("[ops] outbox kick failed", err instanceof Error ? err.message : err);
      }
    });
  } catch {
    // no request scope
  }
}
