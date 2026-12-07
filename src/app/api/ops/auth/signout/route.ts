import { cookieValue, endOpsSession, OPS_COOKIE, opsCookieOptions } from "@/lib/ops/auth";
import { isUnavailable, opsJson, unavailable } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/auth/signout -> clears the cookie and deletes the session row.
// Works without a session: signing out twice is not an error.
export async function POST(req: Request) {
  try {
    await endOpsSession(cookieValue(req, OPS_COOKIE));
  } catch (err) {
    if (isUnavailable(err)) return unavailable(err);
    throw err;
  }
  const res = opsJson({ ok: true });
  res.cookies.set(OPS_COOKIE, "", opsCookieOptions(0));
  return res;
}
