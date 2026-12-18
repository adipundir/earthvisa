import { clientRateLimitKey } from "@/lib/client-ip";
import { reviewLogin } from "@/lib/auth/config";
import { codeFailureResponse, fail, json, normaliseEmail, readObject, unavailable } from "@/lib/auth/http";
import { AuthStoreUnavailableError, createSession, verifyEmailCode } from "@/lib/auth/store";

// POST /api/auth/email/verify {email, code} -> {token, account}
//
// Verifying is signing up: the first verified code for an address creates its
// account, every later one signs into it.

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");
  const email = normaliseEmail(body.email);
  if (!email) return fail(400, "invalid_email", "Enter a valid email address.");
  const code = typeof body.code === "string" ? body.code.trim().slice(0, 32) : "";

  try {
    // The App Review account is shared by every reviewer, so its code is not
    // used up by the first sign-in, and it has a lower wrong-code cap (see
    // verifyEmailCode).
    const result = await verifyEmailCode(email, code, clientRateLimitKey(req), {
      review: reviewLogin()?.email === email,
    });
    if (!result.ok) return codeFailureResponse(result);
    const token = await createSession(result.account.id);
    return json({ token, account: result.account });
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
