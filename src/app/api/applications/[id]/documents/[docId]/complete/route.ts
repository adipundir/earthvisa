import { NextResponse } from "next/server";
import { authenticate, fail, notFound, ok, unavailable } from "@/lib/filing/http";
import { deleteObject, verifyUploadedObject } from "@/lib/filing/storage";
import {
  clearStorageDeletion,
  getDocument,
  markDocumentRejected,
  markDocumentUploaded,
} from "@/lib/filing/store";

export const dynamic = "force-dynamic";

const EDITABLE = new Set(["draft", "collecting", "blocked"]);
const NOT_EDITABLE = "This application is with Earth Visa now and cannot be changed.";

// POST /api/applications/[id]/documents/[docId]/complete -> { document }
//
// The applicant's "the PUT finished". Until this runs, the row is a promise
// that bytes may exist; this is where the server looks. The object must exist
// (upload_missing otherwise), be exactly the declared size, and its first bytes
// must be the declared type (upload_mismatch otherwise: the row is marked
// rejected and the object deleted, and the app uploads again).
//
// Repeating complete on an uploaded document returns it unchanged, so a retry
// after a dropped response is harmless.
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; docId: string }> },
) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id, docId } = await ctx.params;

    const stored = await getDocument(account.id, id, docId);
    if (!stored) return notFound();
    const { document } = stored;
    if (document.status === "uploaded") return ok({ document });
    if (document.origin !== "applicant") return fail(409, "not_editable", NOT_EDITABLE);
    if (document.status === "rejected") {
      return fail(422, "upload_mismatch", "That file did not match. Please upload it again.");
    }
    if (!EDITABLE.has(stored.applicationState)) return fail(409, "not_editable", NOT_EDITABLE);

    const ref = { bucket: stored.bucket, key: stored.key };
    const verdict = await verifyUploadedObject(ref, {
      contentType: document.contentType,
      byteSize: document.byteSize,
    });
    if (verdict === "missing") {
      return fail(422, "upload_missing", "The upload has not arrived yet. Please try uploading again.");
    }
    if (verdict === "mismatch") {
      await markDocumentRejected(account.id, id, docId, "size or type did not match");
      try {
        await deleteObject(ref);
        await clearStorageDeletion(ref.bucket, ref.key);
      } catch {
        // Queued by markDocumentRejected; the sweeper retries.
      }
      return fail(422, "upload_mismatch", "That file did not match what was described. Please upload it again.");
    }

    const result = await markDocumentUploaded(account.id, id, docId);
    if (result.ok) return ok({ document: result.document });
    if (result.reason === "not_found") return notFound();
    // Lost a race: a concurrent complete won (return its result), or the
    // application stopped being editable in between.
    const again = await getDocument(account.id, id, docId);
    if (again?.document.status === "uploaded") return ok({ document: again.document });
    return fail(409, "not_editable", NOT_EDITABLE);
  } catch (err) {
    return unavailable(err);
  }
}
