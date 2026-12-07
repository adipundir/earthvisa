import { completeOutcomeDocument } from "@/lib/ops/applications";
import { kickOutboxAfterResponse, notFound, opsError, opsJson, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/applications/:id/outcome-documents/:docId/complete -> {document}
// Checks size and magic bytes, then queues application.outcome_ready.
export async function POST(req: Request, ctx: { params: Promise<{ id: string; docId: string }> }) {
  return withOperator(req, async (op) => {
    const { id, docId } = await ctx.params;
    const result = await completeOutcomeDocument(op, id, docId);
    if (result.ok) {
      kickOutboxAfterResponse();
      return opsJson({ document: result.document });
    }
    if (result.reason === "not_found") return notFound();
    if (result.reason === "upload_missing") {
      return opsError(422, "upload_missing", "The file has not arrived yet.");
    }
    return opsError(422, "upload_mismatch", "The file does not match its declared size or type.");
  });
}
