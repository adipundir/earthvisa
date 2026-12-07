import { createOutcomeDocument, parseOutcomeUpload } from "@/lib/ops/applications";
import { notFound, opsError, opsJson, readJsonBody, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/applications/:id/outcome-documents
//   {kind: visa|refusal_letter|receipt|other, filename, contentType, byteSize}
//   -> 201 {document, upload}; then PUT the bytes and POST .../:docId/complete.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async () => {
    const { id } = await ctx.params;
    const body = await readJsonBody(req);
    if (!body) return opsError(400, "bad_request", "Send a JSON body.");
    const input = parseOutcomeUpload(body);
    if ("error" in input) {
      return opsError(input.code === "bad_request" ? 400 : 422, input.code, input.error, input.extra);
    }
    const result = await createOutcomeDocument(id, input, new URL(req.url).origin);
    if (!result.ok) {
      return result.reason === "not_found"
        ? notFound()
        : opsError(409, "not_editable", "Outcome documents can be added once the application is filed.");
    }
    return opsJson({ document: result.document, upload: result.upload }, 201);
  });
}
