import { isOpsConfigured } from "@/lib/ops/config";
import { startOpsSignIn } from "@/lib/ops/auth";
import { isUnavailable, opsError, opsJson, readJsonBody, unavailable } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/auth/start {email} -> {ok: true}
//
// Always ok, for every address: a different answer for allowlisted ones would
// make this form an oracle for who works at Earth Visa. Only OPS_EMAILS
// addresses get a code.
export async function POST(req: Request) {
  if (!isOpsConfigured()) return opsError(503, "unavailable", "The ops console is not configured.");
  const body = await readJsonBody(req);
  if (!body || typeof body.email !== "string") return opsError(400, "bad_request", "Send an email address.");
  try {
    await startOpsSignIn(body.email);
  } catch (err) {
    if (isUnavailable(err)) return unavailable(err);
    throw err;
  }
  return opsJson({ ok: true });
}
