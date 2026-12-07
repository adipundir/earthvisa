import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, notFound, ok, optionalText, unavailable } from "@/lib/filing/http";
import { respondToBlock } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

// POST /api/applications/[id]/respond { message? } -> { application }
//
// The applicant's "done, over to you" after an operator asked for something.
// Moves blocked back to the state it was blocked from and tells the operator.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;

    const body = await jsonObject(req, { allowEmpty: true });
    if (body instanceof NextResponse) return body;

    const result = await respondToBlock(account.id, id, optionalText(body.message, 2000));
    if (result.ok) return ok({ application: result.application });
    if (result.reason === "not_found") return notFound();
    return fail(409, "not_blocked", "Earth Visa is not waiting on anything from you for this application.");
  } catch (err) {
    return unavailable(err);
  }
}
