import { NextResponse } from "next/server";
import { authenticate, notFound, ok } from "@/lib/filing/http";
import { readCheckout } from "@/lib/payments/checkouts";
import { paymentsUnavailable } from "@/lib/payments/http";

export const dynamic = "force-dynamic";

// GET /api/checkouts/[id] -> { checkout }
//
// The truth after the pay sheet closes: the app ignores what the sheet's
// `earthvisa://checkout/...?status=` said and asks here. `payUrl` is present
// while the checkout can still be paid, so the app can reopen the sheet.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;
    const checkout = await readCheckout(account.id, id, req.url);
    // Same answer for "no such checkout" and "not yours".
    return checkout ? ok({ checkout }) : notFound();
  } catch (err) {
    return paymentsUnavailable(err);
  }
}
