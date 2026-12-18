import { json, unauthenticated, unavailable } from "@/lib/auth/http";
import {
  AuthStoreUnavailableError,
  accountForToken,
  bearerToken,
  revokeAllSessions,
} from "@/lib/auth/store";

// DELETE /api/auth/sessions (token) -> {ok: true, revoked: n}
//
// "Sign out everywhere": revokes every session of the signed-in account,
// including the one making the request, and forgets every push device. The
// app treats it like sign-out and clears its own token afterwards.

export const dynamic = "force-dynamic";

export async function DELETE(req: Request) {
  const token = bearerToken(req);
  if (!token) return unauthenticated();
  try {
    const account = await accountForToken(token);
    if (!account) return unauthenticated();
    const revoked = await revokeAllSessions(account.id);
    return json({ ok: true, revoked });
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
