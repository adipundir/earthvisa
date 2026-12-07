import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, notFound, ok, optionalText, unavailable } from "@/lib/filing/http";
import { withdrawApplication } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

// POST /api/applications/[id]/withdraw { reason? } -> { application }
//
// Allowed in draft, collecting and ready. From ready (paid, not yet filed) a
// full refund is started in the same statement. After an operator has filed,
// withdrawing is an operator action: the government already has it.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;

    const body = await jsonObject(req, { allowEmpty: true });
    if (body instanceof NextResponse) return body;

    const result = await withdrawApplication(account.id, id, optionalText(body.reason, 500));
    if (result.ok) return ok({ application: result.application });
    if (result.reason === "not_found") return notFound();
    return fail(
      409,
      "not_withdrawable",
      "This application has already been filed or closed. Contact support if you need to stop it.",
    );
  } catch (err) {
    return unavailable(err);
  }
}
