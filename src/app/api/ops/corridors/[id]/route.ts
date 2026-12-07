import { parseCorridorPatch, patchCorridor } from "@/lib/ops/corridors";
import { notFound, opsError, opsJson, readJsonBody, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// PATCH /api/ops/corridors/:id
//   {isOpen?, closedReason?, govtFeeMinor?, serviceFeeMinor?, processingDaysP50?} -> {corridor}
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async () => {
    const { id } = await ctx.params;
    const body = await readJsonBody(req);
    if (!body) return opsError(400, "bad_request", "Send a JSON body.");
    const patch = parseCorridorPatch(body);
    if ("error" in patch) return opsError(400, "bad_request", patch.error);
    const corridor = await patchCorridor(id, patch);
    return corridor ? opsJson({ corridor }) : notFound();
  });
}
