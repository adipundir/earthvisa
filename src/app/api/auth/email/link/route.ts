import { clientRateLimitKey } from "@/lib/client-ip";
import { reviewLogin } from "@/lib/auth/config";
import {
  codeFailureResponse,
  fail,
  json,
  normaliseEmail,
  readObject,
  unauthenticated,
  unavailable,
} from "@/lib/auth/http";
import {
  AuthStoreUnavailableError,
  accountForToken,
  bearerToken,
  linkEmailToAccount,
} from "@/lib/auth/store";

// POST /api/auth/email/link {email, code} (token) -> {account}
//
// Puts a verified address on the signed-in account, typically one created by
// Sign in with Apple with a private relay address. The code comes from
// /api/auth/email/start like any other.

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const token = bearerToken(req);
  if (!token) return unauthenticated();
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");
  const email = normaliseEmail(body.email);
  if (!email) return fail(400, "invalid_email", "Enter a valid email address.");
  const code = typeof body.code === "string" ? body.code.trim().slice(0, 32) : "";

  try {
    const account = await accountForToken(token);
    if (!account) return unauthenticated();
    const result = await linkEmailToAccount(account.id, email, code, clientRateLimitKey(req), {
      review: reviewLogin()?.email === email,
    });
    if (result.ok) return json({ account: result.account });
    if (result.reason === "email_taken") {
      // 409, permanent: the only way forward is signing in as that account.
      return fail(
        409,
        "email_taken",
        "That email is already used by another Earth Visa account. Sign in with that email instead.",
      );
    }
    if (result.reason === "no_such_account") return unauthenticated();
    return codeFailureResponse(result);
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
