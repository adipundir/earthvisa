import { accessMeta } from "@/lib/ops/access";
import { getForOps } from "@/lib/ops/applications";
import { notFound, opsJson, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// GET /api/ops/applications/:id -> {application}, every uploaded document
// (applicant and outcome) carrying a 5 minute signed `url`. The read and each
// signed URL are written to access_log first.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async (op) => {
    const { id } = await ctx.params;
    const application = await getForOps(op, id, accessMeta(req), {
      signUrls: true,
      origin: new URL(req.url).origin,
    });
    return application ? opsJson({ application }) : notFound();
  });
}
