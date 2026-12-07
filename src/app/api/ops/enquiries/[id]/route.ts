import { accessMeta } from "@/lib/ops/access";
import { getEnquiryForOps } from "@/lib/ops/enquiries";
import { notFound, opsJson, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// GET /api/ops/enquiries/:id -> {enquiry} with the whole thread.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async (op) => {
    const { id } = await ctx.params;
    const enquiry = await getEnquiryForOps(op, id, accessMeta(req));
    return enquiry ? opsJson({ enquiry }) : notFound();
  });
}
