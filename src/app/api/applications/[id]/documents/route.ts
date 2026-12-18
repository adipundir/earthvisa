import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, notFound, ok, optionalText, unavailable } from "@/lib/filing/http";
import { checkUploadRequest, extensionFor, newObjectRef, signUpload } from "@/lib/filing/storage";
import { isUuid, recordDocument } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

/** Our own vocabulary, e.g. "passport_bio_page". Constrained in shape, not in
 *  value: the requirement list is per-corridor data. */
const KIND = /^[a-z][a-z0-9_]{2,63}$/;

/** A display name only (it becomes the download's filename): no path parts,
 *  no control characters, bounded. */
function cleanFilename(v: unknown): string | null {
  const raw = optionalText(v, 400);
  if (!raw) return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return clean || null;
}

// POST /api/applications/[id]/documents
//   { kind, requirementId?, contentType, byteSize, filename? }
//   -> 201 { document, upload: { url, method: "PUT", headers, expiresAt } }
//
// The phone PUTs the exact bytes with exactly those headers, then calls
// .../documents/:docId/complete. The bytes never touch this server.
//
// THE URL IS RETURNED ONLY IF THE GUARDED INSERT PRODUCED A ROW. Signing first
// is safe because a signature grants nothing until somebody is handed it, and
// it leaves no litter: inserting first would strand a row pointing at an
// object that can never exist whenever signing fails.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;
    // The id becomes part of the object key; a non-uuid is simply not ours.
    if (!isUuid(id)) return notFound();

    const body = await jsonObject(req);
    if (body instanceof NextResponse) return body;

    const kind = String(body.kind ?? "").trim().toLowerCase();
    if (!KIND.test(kind)) return fail(400, "bad_request", "What kind of document is this?");
    const contentType = String(body.contentType ?? "").trim().toLowerCase();
    const byteSize = Number(body.byteSize);
    if (!Number.isSafeInteger(byteSize) || byteSize <= 0) {
      return fail(400, "bad_request", "byteSize must be the file's size in bytes.");
    }

    // Cheap refusals before any database or storage work.
    const rejection = checkUploadRequest(contentType, byteSize);
    if (rejection) {
      const { code, message, ...extras } = rejection;
      return fail(422, code, message, extras);
    }

    const ref = newObjectRef(id, extensionFor(contentType)!);
    const upload = await signUpload(ref, { contentType, byteSize, origin: new URL(req.url).origin });

    const result = await recordDocument(account.id, id, {
      kind,
      requirementId: optionalText(body.requirementId, 128),
      filename: cleanFilename(body.filename),
      bucket: ref.bucket,
      key: ref.key,
      contentType,
      byteSize,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          return notFound();
        case "not_editable":
          return fail(409, "not_editable", "This application is with Earth Visa now and cannot be changed.");
        case "document_limit":
          return fail(422, "document_limit", "This application already has as many documents as it can hold. Remove one to add another.");
        case "storage_limit":
          return fail(422, "storage_limit", "Your account has reached its storage limit for documents. Remove some to add more.");
        case "upload_rate_limit":
          return fail(429, "rate_limited", "Too many uploads in a short time. Please try again later.", { retryAfter: 3600 });
      }
    }
    return ok({ document: result.document, upload }, 201);
  } catch (err) {
    return unavailable(err);
  }
}
