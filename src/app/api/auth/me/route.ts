import { fail, json, readObject, unauthenticated, unavailable } from "@/lib/auth/http";
import {
  AuthStoreUnavailableError,
  accountForToken,
  bearerToken,
  updateDisplayName,
} from "@/lib/auth/store";

// GET /api/auth/me -> {account}, or 401.
// The app calls this at launch to restore a session. A 401 means the token is
// dead and the client clears it; a 503 must NOT be a 401, or a database blink
// would sign everyone out.
//
// PATCH /api/auth/me {displayName?} -> {account}
// An empty or whitespace-only name clears it.

export const dynamic = "force-dynamic";

const MAX_DISPLAY_NAME = 120;

export async function GET(req: Request) {
  const token = bearerToken(req);
  if (!token) return unauthenticated();
  try {
    const account = await accountForToken(token);
    return account ? json({ account }) : unauthenticated();
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}

export async function PATCH(req: Request) {
  const token = bearerToken(req);
  if (!token) return unauthenticated();
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");

  let displayName: string | null | undefined;
  if ("displayName" in body && body.displayName !== null) {
    const raw = body.displayName;
    // Control characters would render as garbage in emails and the ops
    // console, and a name has no use for them.
    if (typeof raw !== "string" || raw.length > 1000 || /[\u0000-\u001f\u007f]/.test(raw)) {
      return fail(400, "invalid_display_name", "That name cannot be used.");
    }
    const trimmed = raw.trim().replace(/\s+/g, " ");
    if (trimmed.length > MAX_DISPLAY_NAME) {
      return fail(400, "invalid_display_name", `Use ${MAX_DISPLAY_NAME} characters or fewer.`);
    }
    displayName = trimmed || null;
  } else if ("displayName" in body) {
    displayName = null;
  }

  try {
    const account = await accountForToken(token);
    if (!account) return unauthenticated();
    if (displayName === undefined) return json({ account });
    const updated = await updateDisplayName(account.id, displayName);
    return updated ? json({ account: updated }) : unauthenticated();
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
