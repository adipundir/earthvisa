import { AppleKeysUnavailableError, verifyAppleIdentityToken } from "@/lib/auth/apple";
import {
  appleTokenConfig,
  encryptRefreshToken,
  exchangeAuthorizationCode,
} from "@/lib/auth/apple-tokens";
import { fail, json, readObject, unavailable } from "@/lib/auth/http";
import {
  AuthStoreUnavailableError,
  createSession,
  setAppleRefreshToken,
  upsertAccountByApple,
} from "@/lib/auth/store";

// POST /api/auth/apple {identityToken, rawNonce?, authorizationCode?, fullName?, email?}
//   -> {token, account}
//
// `rawNonce`: the value whose SHA-256 (hex) the app put in the Apple request's
// nonce. Required when the token carries a nonce; see verifyAppleIdentityToken.
//
// The identity token is verified against Apple's published keys before anything
// is trusted; see src/lib/auth/apple.ts. `fullName` and `email` in the body are
// NOT trusted as identity - Apple only returns them to the client on the very
// first authorization for an Apple ID, so they are accepted purely as a
// convenience for populating a new account, and the verified `sub` from the
// token is what identifies the person. Only an address inside the verified
// token, with Apple's email_verified, counts as a verified email.
//
// `authorizationCode`, when Apple token exchange is configured, is swapped for
// a refresh token that account deletion later revokes. Best effort: an Apple
// hiccup during the exchange must not stop someone signing in, and the worst
// case is a deletion that cannot revoke (the person can revoke in Settings).

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await readObject(req);
  if (!body) return fail(400, "bad_request", "The request was not valid JSON.");

  const identityToken = typeof body.identityToken === "string" ? body.identityToken : "";
  if (!identityToken) return fail(400, "bad_request", "Missing identityToken.");

  let identity;
  try {
    const rawNonce = typeof body.rawNonce === "string" && body.rawNonce ? body.rawNonce.slice(0, 256) : null;
    identity = await verifyAppleIdentityToken(identityToken, rawNonce);
  } catch (err) {
    // 503, not 401, when the failure is OURS. A 401 tells the app the Apple
    // credential was refused and is the signal to discard the token, so
    // answering 401 during an Apple or network outage would sign every user
    // out and tell them their Apple ID was rejected.
    if (err instanceof AppleKeysUnavailableError) {
      console.error("[auth] Apple key set unavailable:", err.message);
      return fail(503, "unavailable", "Could not reach Apple to verify that sign-in. Please try again.");
    }
    // Never echo the reason: the difference between "wrong audience" and "bad
    // signature" is useful to someone probing the endpoint and to nobody else.
    console.warn("[auth] Apple identity token rejected:", err instanceof Error ? err.message : err);
    return fail(401, "apple_invalid", "Sign in with Apple could not be verified.");
  }

  // Prefer the address inside the verified token over anything the client sent.
  const bodyEmail = typeof body.email === "string" ? body.email.trim().slice(0, 254) : "";
  const email = identity.email ?? (bodyEmail || null);
  const verifiedEmail = identity.email && identity.emailVerified ? identity.email.toLowerCase() : null;
  const displayName =
    typeof body.fullName === "string" && body.fullName.trim() ? body.fullName.trim().slice(0, 120) : null;

  try {
    const account = await upsertAccountByApple(identity.sub, email, displayName, verifiedEmail);
    const token = await createSession(account.id);

    const code = typeof body.authorizationCode === "string" ? body.authorizationCode : "";
    if (code) {
      try {
        const cfg = appleTokenConfig();
        const refresh = cfg ? await exchangeAuthorizationCode(code, identity.sub, cfg) : null;
        if (cfg && refresh) {
          await setAppleRefreshToken(account.id, encryptRefreshToken(refresh, account.id, cfg));
        }
      } catch (err) {
        console.error("[auth] Apple code exchange failed:", err instanceof Error ? err.message : err);
      }
    }
    return json({ token, account });
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
