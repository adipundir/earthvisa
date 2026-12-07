import { NextResponse } from "next/server";
import { AuthStoreUnavailableError, accountForToken, bearerToken, type Account } from "@/lib/auth/store";
import { FilingStoreUnavailableError } from "@/lib/filing/store";
import { StorageUnavailableError } from "@/lib/filing/storage";

// Response plumbing shared by the token routes under /api/applications.
//
// Every response here depends on the bearer token, so every one of them -
// including 401 and 404 - carries `Cache-Control: no-store`. An intermediary
// that cached one account's application, or even one account's 404, and served
// it to another is the worst bug this API can have, and "remember to add the
// header" is not a defence against it.

const NO_STORE = { "cache-control": "no-store" };

/** Forces no-store onto a response built elsewhere (the enquiry routes wrap
 *  their handlers in this, so no branch can forget the header). */
export function noStore<T extends Response>(res: T): T {
  res.headers.set("cache-control", "no-store");
  return res;
}

export function ok(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function fail(
  status: number,
  code: string,
  error: string,
  extras: Record<string, unknown> = {},
): NextResponse {
  return NextResponse.json({ error, code, ...extras }, { status, headers: NO_STORE });
}

export const notFound = () => fail(404, "not_found", "Not found.");

/** The signed-in account, or the response to send instead (401). */
export async function authenticate(req: Request): Promise<Account | NextResponse> {
  const token = bearerToken(req);
  if (!token) return fail(401, "unauthenticated", "Please sign in.");
  const account = await accountForToken(token);
  return account ?? fail(401, "unauthenticated", "Your session has ended. Please sign in again.");
}

/** Parses a JSON object body; anything else is a 400 response. An empty body
 *  counts as `{}` for endpoints whose fields are all optional. */
export async function jsonObject(
  req: Request,
  { allowEmpty = false } = {},
): Promise<Record<string, unknown> | NextResponse> {
  const text = await req.text();
  if (!text.trim() && allowEmpty) return {};
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "object" && body !== null && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  return fail(400, "bad_request", "The request body must be a JSON object.");
}

/** Maps the "try again later" failures to 503 and rethrows everything else.
 *  503 and not 401 for the store errors: the client must not throw away a good
 *  token because the database blinked. */
export function unavailable(err: unknown): NextResponse {
  if (err instanceof StorageUnavailableError) {
    return fail(503, "storage_unavailable", "Uploads are not available right now. Please try again shortly.");
  }
  if (err instanceof AuthStoreUnavailableError || err instanceof FilingStoreUnavailableError) {
    return fail(503, "unavailable", "Something went wrong on our side. Please try again shortly.");
  }
  throw err;
}

/** A short free-text field from a body: trimmed, length-capped, null if empty. */
export function optionalText(v: unknown, max: number): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}
