import { NextResponse } from "next/server";
import { authenticate, fail, notFound, unavailable } from "@/lib/filing/http";
import { deleteObject } from "@/lib/filing/storage";
import { clearStorageDeletion, deleteDocument } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

// DELETE /api/applications/[id]/documents/[docId] -> 204
//
// Applicant documents only, while the application is editable. The row delete
// queues the object in storage_deletions in the same statement; the inline
// delete below is the fast path, and the sweeper (POST /api/cron/outbox)
// covers it when storage is down.
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string; docId: string }> },
) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id, docId } = await ctx.params;

    const result = await deleteDocument(account.id, id, docId);
    if (!result.ok) {
      if (result.reason === "not_found") return notFound();
      return fail(409, "not_editable", "This document cannot be removed now.");
    }

    const ref = { bucket: result.bucket, key: result.key };
    try {
      await deleteObject(ref);
      await clearStorageDeletion(ref.bucket, ref.key);
    } catch {
      // Queued already; the sweeper retries. The applicant's delete succeeded.
    }
    return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch (err) {
    return unavailable(err);
  }
}
