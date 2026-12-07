import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import { appleTokenConfig, decryptRefreshToken, revokeRefreshToken } from "@/lib/auth/apple-tokens";
import type { DeletedAccount } from "@/lib/auth/store";

// What happens after the account row is gone: things outside the database.
//
// Both are best effort by design. The deletion the person asked for has
// already happened in one statement (store.deleteAccount); nothing here may
// turn that into a failure they see. What could not be finished stays queued
// (storage_deletions) or is logged (Apple, whose own UI lets the person revoke
// by hand, per TN3194).

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new Error("Database is not configured");
  sqlClient ??= makeSql();
  return sqlClient;
}

interface ObjectRef {
  bucket: string;
  key: string;
}

/** The filing slice's storage driver, or null when it cannot load. Loaded on
 *  demand so a deployment without document storage (and without the GCS SDK
 *  configured) can still delete accounts: their rows simply stay queued. */
async function storageDeleter(): Promise<((ref: ObjectRef) => Promise<void>) | null> {
  try {
    const storage = await import("@/lib/filing/storage");
    return storage.deleteObject;
  } catch (err) {
    console.error("[deletion] storage module unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Deletes one queued object and, on success, its queue row. */
async function deleteQueued(del: (ref: ObjectRef) => Promise<void>, ref: ObjectRef): Promise<boolean> {
  try {
    await del(ref);
  } catch (err) {
    await db()`
      UPDATE storage_deletions
      SET attempts = attempts + 1,
          last_error = ${err instanceof Error ? err.message.slice(0, 500) : "delete failed"},
          available_at = NOW() + LEAST(INTERVAL '6 hours', INTERVAL '1 minute' * power(2, attempts))
      WHERE bucket = ${ref.bucket} AND object_key = ${ref.key}`;
    return false;
  }
  await db()`DELETE FROM storage_deletions WHERE bucket = ${ref.bucket} AND object_key = ${ref.key}`;
  return true;
}

/** Revokes the Apple authorization and deletes the account's stored objects.
 *  Never throws. */
export async function finishAccountDeletion(
  accountId: string,
  deleted: DeletedAccount,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (deleted.appleRefreshTokenEnc) {
    try {
      const cfg = appleTokenConfig();
      if (cfg) {
        const token = decryptRefreshToken(deleted.appleRefreshTokenEnc, accountId, cfg);
        await revokeRefreshToken(token, cfg, fetchImpl);
      }
    } catch (err) {
      console.error("[deletion] Apple token revoke failed:", err instanceof Error ? err.message : err);
    }
  }

  // Capped: a large account's remaining objects go to the cron sweep instead
  // of holding the request open.
  const refs = deleted.storageRefs.slice(0, 50);
  if (!refs.length) return;
  const del = await storageDeleter();
  if (!del) return;
  try {
    await Promise.all(refs.map((ref) => deleteQueued(del, ref)));
  } catch (err) {
    console.error("[deletion] storage cleanup failed:", err instanceof Error ? err.message : err);
  }
}

/** Sweeps due rows from storage_deletions. Rows are claimed by pushing their
 *  available_at forward in the same UPDATE that selects them with SKIP
 *  LOCKED, so two concurrent sweeps never work on the same object. */
export async function drainStorageDeletions(limit = 50): Promise<{ deleted: number; failed: number }> {
  if (!isDatabaseConfigured()) return { deleted: 0, failed: 0 };
  const claimed = (await db()`
    UPDATE storage_deletions SET available_at = NOW() + INTERVAL '5 minutes'
    WHERE id IN (
      SELECT id FROM storage_deletions
      WHERE available_at <= NOW()
      ORDER BY available_at
      LIMIT ${limit}::int
      FOR UPDATE SKIP LOCKED
    )
    RETURNING bucket, object_key`) as { bucket: string; object_key: string }[];
  if (!claimed.length) return { deleted: 0, failed: 0 };
  const del = await storageDeleter();
  if (!del) return { deleted: 0, failed: claimed.length };
  const results = await Promise.all(
    claimed.map((r) => deleteQueued(del, { bucket: r.bucket, key: r.object_key })),
  );
  const deleted = results.filter(Boolean).length;
  return { deleted, failed: results.length - deleted };
}
