import { signUpload } from "@/lib/filing/storage";
import { pendingOutcomeDocument } from "@/lib/ops/applications";
import { notFound, opsError, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// PUT /api/ops/applications/:id/outcome-documents/:docId/content  (raw bytes)
//
// The console's upload path. The app PUTs straight to the signed URL; a
// browser cannot do that against the GCS bucket without a CORS policy on the
// bucket holding every passport scan, so the console sends the file here and
// the server forwards it to the same signed URL. Visa PDFs are small, and this
// is the only place in the system where bytes pass through the app server.
// The caller then POSTs .../complete exactly like the API flow.
export async function PUT(req: Request, ctx: { params: Promise<{ id: string; docId: string }> }) {
  return withOperator(req, async () => {
    const { id, docId } = await ctx.params;
    const pending = await pendingOutcomeDocument(id, docId);
    if (!pending) return notFound();
    const { document, ref } = pending;

    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.byteLength !== document.byteSize) {
      return opsError(422, "upload_mismatch", "The file size does not match what was declared.");
    }
    const ticket = await signUpload(ref, {
      contentType: document.contentType,
      byteSize: document.byteSize,
      origin: new URL(req.url).origin,
    });
    const put = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body: bytes });
    if (!put.ok) {
      console.error(`[ops] outcome upload forward failed: ${put.status}`);
      return opsError(503, "storage_unavailable", "Document storage did not accept the file. Try again.");
    }
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  });
}
