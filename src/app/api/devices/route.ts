import { fail, noContent, readObject, unauthenticated, unavailable } from "@/lib/auth/http";
import { AuthStoreUnavailableError, accountForToken, bearerToken } from "@/lib/auth/store";
import { NotifyStoreUnavailableError, registerDevice } from "@/lib/notify/store";

// POST /api/devices (token) {token, platform: "ios", environment, bundleId} -> 204
//
// Registers this phone's APNs token for the signed-in account. Called on every
// launch with push permission: re-registering refreshes last_seen_at, and a
// token that moved from another account follows the person now signed in.

export const dynamic = "force-dynamic";

const BUNDLE_RE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){1,10}$/;

export async function POST(req: Request) {
  const session = bearerToken(req);
  if (!session) return unauthenticated();
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");

  const token = typeof body.token === "string" ? body.token.trim().toLowerCase() : "";
  const environment = body.environment;
  const bundleId = typeof body.bundleId === "string" ? body.bundleId.trim() : "";
  if (
    !/^[0-9a-f]{64,200}$/.test(token) ||
    body.platform !== "ios" ||
    (environment !== "sandbox" && environment !== "production") ||
    !BUNDLE_RE.test(bundleId)
  ) {
    return fail(400, "bad_request", "That device registration is not valid.");
  }

  try {
    const account = await accountForToken(session);
    if (!account) return unauthenticated();
    await registerDevice(account.id, { token, platform: "ios", environment, bundleId });
    return noContent();
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError || err instanceof NotifyStoreUnavailableError) {
      return unavailable();
    }
    throw err;
  }
}
