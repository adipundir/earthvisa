import { NextResponse } from "next/server";
import { FilingStoreUnavailableError, openCorridors } from "@/lib/filing/store";
import { journeyFor } from "@/lib/filing/visa-specs.mjs";
import { catalogFor } from "@/lib/filing/catalog";

// GET /api/corridors?residence=IND -> { corridors: [...] }
//
// Where Earth Visa can actually file, with the price per traveller and the
// usual decision time. Deliberately PUBLIC: someone deciding whether to sign up
// is entitled to see whether we can help before creating an account.
//
// Only open corridors with a published form. Every one needs a form and an
// operator who has filed that route, against thousands of combinations the app
// can merely describe; this endpoint is what stops the app from papering over
// that gap.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("residence")?.trim().toUpperCase() || null;
  if (raw !== null && !/^[A-Z]{3}$/.test(raw)) {
    return NextResponse.json(
      { error: "residence must be a three-letter country code.", code: "invalid_residence" },
      { status: 400 },
    );
  }

  try {
    // `journey`: the steps this visa really takes, as the destination's portal
    // runs it (src/lib/filing/visa-specs.mjs). Older apps ignore the key.
    //
    // `kinds=all` also returns products that are not visas (the US mock
    // interview). Builds that predate them do not send it, so they never show
    // an interview as a visa.
    const corridors = catalogFor(await openCorridors(raw), {
      allKinds: new URL(req.url).searchParams.get("kinds") === "all",
      journeyFor,
    });
    return NextResponse.json(
      { corridors },
      {
        // Five minutes. Opening a corridor or changing a price is a deliberate,
        // infrequent act, and the draft endpoint re-checks openness anyway.
        headers: { "cache-control": "public, max-age=300, stale-while-revalidate=3600" },
      },
    );
  } catch (err) {
    if (err instanceof FilingStoreUnavailableError) {
      // An empty list, not a 503: the app degrades to the information product
      // it already is. no-store, because this answer is a symptom of the
      // database being unreachable and must not be cached as "we file nowhere".
      return NextResponse.json({ corridors: [] }, { status: 200, headers: { "cache-control": "no-store" } });
    }
    throw err;
  }
}
