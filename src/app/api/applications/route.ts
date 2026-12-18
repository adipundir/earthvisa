import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, ok, unavailable } from "@/lib/filing/http";
import { withIdempotency } from "@/lib/filing/idempotency";
import { createDraft, listApplications } from "@/lib/filing/store";

// Every handler reads the Authorization header, so nothing here is static.
// Declared rather than inferred: an application list served from a cache to
// the wrong account is the worst possible bug.
export const dynamic = "force-dynamic";

const ISO3 = /^[A-Z]{3}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar date that exists. `new Date("2026-02-31")` rolls over to March
 *  instead of throwing, so the round-trip is what actually validates it. */
function isRealDate(value: string): boolean {
  if (!YMD.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// GET /api/applications -> { applications: ApplicationSummary[] } newest first
export async function GET(req: Request) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    return ok({ applications: await listApplications(account.id) });
  } catch (err) {
    return unavailable(err);
  }
}

// POST /api/applications
//   { residenceIso3, destinationIso3, visaProductId, intendedEntryAt?, groupId? }
//   -> 201 { application }
//
// One application = one traveller. Omit groupId to start a new trip; pass the
// groupId of an existing application to add a traveller to that trip.
//
// RESIDENCE, not nationality: residence decides which mission has
// jurisdiction and which document list applies.
export async function POST(req: Request) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;

    const body = await jsonObject(req);
    if (body instanceof NextResponse) return body;

    return await withIdempotency(req, account.id, "POST /api/applications", body, async () => {
      const residenceIso3 = String(body.residenceIso3 ?? "").trim().toUpperCase();
      const destinationIso3 = String(body.destinationIso3 ?? "").trim().toUpperCase();
      const visaProductId = String(body.visaProductId ?? "").trim();

      if (!ISO3.test(residenceIso3)) {
        return fail(400, "invalid_residence", "Where do you live? A three-letter country code is required.");
      }
      if (!ISO3.test(destinationIso3)) {
        return fail(400, "invalid_destination", "Where are you going? A three-letter country code is required.");
      }
      if (!visaProductId || visaProductId.length > 128) {
        return fail(400, "invalid_visa_product", "Which visa is this for?");
      }

      let intendedEntryAt: string | null = null;
      if (body.intendedEntryAt != null && body.intendedEntryAt !== "") {
        const raw = String(body.intendedEntryAt).trim();
        if (!isRealDate(raw)) return fail(400, "invalid_entry_date", "That travel date is not a real date.");
        // Document constraints are evaluated against this date; one already in
        // the past would quietly make every "valid on the day you travel" pass.
        if (raw < new Date().toISOString().slice(0, 10)) {
          return fail(400, "invalid_entry_date", "That travel date has already passed.");
        }
        intendedEntryAt = raw;
      }

      const groupId =
        body.groupId == null || body.groupId === "" ? null : String(body.groupId).trim();

      const result = await createDraft(account.id, {
        residenceIso3,
        destinationIso3,
        visaProductId,
        intendedEntryAt,
        groupId,
      });
      if (result.ok) return ok({ application: result.application }, 201);

      switch (result.reason) {
        case "group_not_found":
          return fail(404, "group_not_found", "That trip was not found.");
        case "group_mismatch":
          return fail(409, "group_mismatch", "Everyone on one trip must apply for the same visa.");
        case "application_limit":
          return fail(429, "application_limit", "You have started too many applications. Finish or withdraw some first, or try again tomorrow.");
        default:
          // Closed, or no published form. Both mean "we cannot file this for
          // you yet", which is not the request's fault.
          return fail(422, "corridor_unavailable", "Earth Visa cannot file this application yet.");
      }
    });
  } catch (err) {
    return unavailable(err);
  }
}
