import { accessMeta } from "@/lib/ops/access";
import { documentDownload } from "@/lib/ops/applications";
import { notFound, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// GET /api/ops/applications/:id/documents/:docId -> 302 to a signed GET.
//
// What the console's previews and "Open" links point at, instead of URLs
// signed when the page rendered: each actual view is one access_log
// 'download' row, and a tab left open for an hour still opens the file.
export async function GET(req: Request, ctx: { params: Promise<{ id: string; docId: string }> }) {
  return withOperator(req, async (op) => {
    const { id, docId } = await ctx.params;
    const signed = await documentDownload(op, id, docId, accessMeta(req), new URL(req.url).origin);
    if (!signed) return notFound();
    return new Response(null, {
      status: 302,
      headers: { location: signed.url, "cache-control": "no-store" },
    });
  });
}
