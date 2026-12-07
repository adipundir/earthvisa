import { NextResponse } from "next/server";
import { authenticate, fail, notFound, ok, unavailable } from "@/lib/filing/http";
import { extensionFor, signDownload } from "@/lib/filing/storage";
import { getDocument } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

// GET /api/applications/[id]/documents/[docId]/url -> { url, expiresAt }
//
// A five-minute signed GET for one of the caller's documents: their own
// uploads, and the operator's outcome documents (this is how the app downloads
// the visa PDF). Only uploaded documents: a URL for bytes nobody has verified
// would hand out whatever happens to be at the key.
export async function GET(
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
    if (document.status !== "uploaded") {
      return fail(409, "not_uploaded", "This document has not finished uploading.");
    }

    const filename = document.filename ?? `${document.kind}.${extensionFor(document.contentType) ?? "bin"}`;
    const signed = await signDownload(
      { bucket: stored.bucket, key: stored.key },
      { filename, contentType: document.contentType, origin: new URL(req.url).origin },
    );
    return ok(signed);
  } catch (err) {
    return unavailable(err);
  }
}
