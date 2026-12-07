import { NextResponse } from "next/server";
import { authenticate, fail, notFound, ok, unavailable } from "@/lib/filing/http";
import { validateApplication } from "@/lib/filing/validate";

export const dynamic = "force-dynamic";

// POST /api/applications/[id]/validate -> { ok: true } | 422 incomplete { fields }
//
// The same check the checkout runs before it will charge, so "ready to pay" in
// the app and "accepted by the checkout" can never disagree. Read-only.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;

    const fields = await validateApplication(account.id, id);
    if (fields.length === 1 && fields[0].rule === "not_found") return notFound();
    if (fields.length) return fail(422, "incomplete", "Some answers still need attention.", { fields });
    return ok({ ok: true });
  } catch (err) {
    return unavailable(err);
  }
}
