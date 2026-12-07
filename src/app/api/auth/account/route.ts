import { json, unauthenticated, unavailable } from "@/lib/auth/http";
import { finishAccountDeletion } from "@/lib/auth/deletion";
import {
  AuthStoreUnavailableError,
  accountForToken,
  bearerToken,
  deleteAccount,
} from "@/lib/auth/store";

// DELETE /api/auth/account (token) -> {ok: true}
//
// Permanently deletes the signed-in account. Required by App Store Guideline
// 5.1.1(v): an app that supports account creation must offer account deletion
// from within the app itself, not through a support email or a web form.
//
// Not a soft delete and not a "request" a human processes later. The database
// part is one statement (store.deleteAccount). Then, best effort: the Sign in
// with Apple authorization is revoked at Apple and the stored files are
// deleted; files that cannot be deleted now stay queued for the cron sweep.

export const dynamic = "force-dynamic";

export async function DELETE(req: Request) {
  const token = bearerToken(req);
  if (!token) return unauthenticated();

  try {
    const account = await accountForToken(token);
    if (!account) return unauthenticated();
    const deleted = await deleteAccount(account.id);
    if (deleted) await finishAccountDeletion(account.id, deleted);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return unavailable();
    throw err;
  }
}
