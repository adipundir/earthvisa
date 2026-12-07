import { accessMeta } from "@/lib/ops/access";
import { OPS_COOKIE, opsCookieOptions, verifyOpsSignIn } from "@/lib/ops/auth";
import { isOpsConfigured } from "@/lib/ops/config";
import { isUnavailable, opsError, opsJson, readJsonBody, unavailable } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/auth/verify {email, code} -> sets the ev_ops cookie, {ok: true}
export async function POST(req: Request) {
  if (!isOpsConfigured()) return opsError(503, "unavailable", "The ops console is not configured.");
  const body = await readJsonBody(req);
  if (!body || typeof body.email !== "string" || typeof body.code !== "string") {
    return opsError(400, "bad_request", "Send the email and the 6 digit code.");
  }
  try {
    const { ip, userAgent } = accessMeta(req);
    const result = await verifyOpsSignIn(body.email, body.code, { ip, userAgent });
    if (!result.ok) {
      if (result.code === "code_incorrect") {
        return opsError(400, "code_incorrect", "That code is not right.", {
          attemptsRemaining: result.attemptsRemaining,
        });
      }
      if (result.code === "code_expired") {
        return opsError(400, "code_expired", "That code has expired. Ask for a new one.");
      }
      return opsError(400, "bad_request", "The code is 6 digits.");
    }
    const res = opsJson({ ok: true });
    res.cookies.set(OPS_COOKIE, result.token, opsCookieOptions());
    return res;
  } catch (err) {
    if (isUnavailable(err)) return unavailable(err);
    throw err;
  }
}
