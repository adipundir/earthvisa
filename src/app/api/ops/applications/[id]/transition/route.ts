import { accessMeta } from "@/lib/ops/access";
import { getForOps, parseTransition, transitionApplication } from "@/lib/ops/applications";
import { kickOutboxAfterResponse, notFound, opsError, opsJson, readJsonBody, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/applications/:id/transition
//   {to, note?, governmentReference?, message?, documentKinds?} -> {application}
// 409 invalid_transition {state} when the application is not in a state the
// target may be reached from (including: another operator moved it first).
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async (op) => {
    const { id } = await ctx.params;
    const body = await readJsonBody(req);
    if (!body) return opsError(400, "bad_request", "Send a JSON body.");
    const input = parseTransition(body);
    if ("error" in input) return opsError(400, input.code, input.error);

    const result = await transitionApplication(op, id, input);
    if (!result.ok) {
      if (result.reason === "not_found") return notFound();
      return opsError(409, "invalid_transition", `Cannot move from ${result.state} to ${input.to}.`, {
        state: result.state,
      });
    }
    kickOutboxAfterResponse();
    const application = await getForOps(op, id, accessMeta(req));
    return application ? opsJson({ application }) : notFound();
  });
}
