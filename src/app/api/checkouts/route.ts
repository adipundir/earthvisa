import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, ok } from "@/lib/filing/http";
import { withIdempotency } from "@/lib/filing/idempotency";
import { createCheckout, parseApplicationIds } from "@/lib/payments/checkouts";
import { paymentsUnavailable } from "@/lib/payments/http";

// Reads the bearer token; nothing here may ever be cached or prerendered.
export const dynamic = "force-dynamic";

// POST /api/checkouts { applicationIds: [uuid, ...] } -> 201 { checkout }
//
// One payment for 1..N travellers. Validates every application exactly as
// POST /validate does, prices them from the quote pinned on each application,
// opens a provider order and returns the pay link the app opens in a sheet.
// Total 0 comes back already `paid`. Honours `Idempotency-Key`, because a
// retried request after a timeout must not open a second order.
export async function POST(req: Request) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const body = await jsonObject(req);
    if (body instanceof NextResponse) return body;
    const applicationIds = parseApplicationIds(body);
    if (!applicationIds) {
      return fail(400, "bad_request", "applicationIds must list 1 to 9 different application ids.");
    }
    return await withIdempotency(req, account.id, "POST /api/checkouts", { applicationIds }, async () => {
      try {
        const result = await createCheckout(account.id, applicationIds, req.url);
        return ok(result.body, result.status);
      } catch (err) {
        // Inside the handler so a 503 releases the idempotency key and the
        // client's retry can run.
        return paymentsUnavailable(err);
      }
    });
  } catch (err) {
    return paymentsUnavailable(err);
  }
}
