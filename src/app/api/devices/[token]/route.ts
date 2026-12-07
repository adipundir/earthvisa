import { fail, noContent, unauthenticated, unavailable } from "@/lib/auth/http";
import { AuthStoreUnavailableError, accountForToken, bearerToken } from "@/lib/auth/store";
import { NotifyStoreUnavailableError, deleteDevice } from "@/lib/notify/store";

// DELETE /api/devices/:token (token) -> 204, or 404 when this account has no
// such device. Scoped to the account: another account's device is "not found",
// never deleted.

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const session = bearerToken(req);
  if (!session) return unauthenticated();
  const { token } = await ctx.params;

  try {
    const account = await accountForToken(session);
    if (!account) return unauthenticated();
    const deleted = await deleteDevice(account.id, token.trim().toLowerCase());
    return deleted ? noContent() : fail(404, "not_found", "No such device.");
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError || err instanceof NotifyStoreUnavailableError) {
      return unavailable();
    }
    throw err;
  }
}
