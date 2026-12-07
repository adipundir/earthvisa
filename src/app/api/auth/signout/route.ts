import { json } from "@/lib/auth/http";
import { AuthStoreUnavailableError, bearerToken, revokeSession } from "@/lib/auth/store";

// POST /api/auth/signout (token optional; X-Device-Token optional) -> {ok: true}
//
// Always reports success. The client clears its token regardless, and a
// failure here would only leave someone stuck on a screen they asked to leave.
// X-Device-Token names this phone's push token, so a signed-out phone stops
// receiving notifications for the account it just left.

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const token = bearerToken(req);
  if (token) {
    const device = req.headers.get("x-device-token")?.trim().toLowerCase() || null;
    try {
      await revokeSession(token, device);
    } catch (err) {
      if (!(err instanceof AuthStoreUnavailableError)) throw err;
      console.error("[auth] sign-out could not revoke the session", err.message);
    }
  }
  return json({ ok: true });
}
