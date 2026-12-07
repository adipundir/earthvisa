import { NextResponse } from "next/server";
import { authenticate, fail, jsonObject, notFound, ok, unavailable } from "@/lib/filing/http";
import { getApplication, saveAnswers } from "@/lib/filing/store";

export const dynamic = "force-dynamic";

/** A ceiling on one PATCH. The largest form's answers are a few kilobytes;
 *  `answers` is a JSONB column the client writes directly, and an unbounded one
 *  is free storage for anyone with an account. */
const MAX_PATCH_BYTES = 256 * 1024;

// GET /api/applications/[id] -> { application }
//
// The full record including the pinned form version's JSON Schema and UI
// schema, which one generic renderer on iOS draws.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;
    const application = await getApplication(account.id, id);
    // Same answer for "no such application" and "not yours".
    return application ? ok({ application }) : notFound();
  } catch (err) {
    return unavailable(err);
  }
}

// PATCH /api/applications/[id] { answers: { section: {...}, ... } } -> { application }
//
// Each top-level section REPLACES that section (merged by Postgres, top level
// only), so a section is always sent complete. Answers are NOT validated here:
// a partial save is incomplete by definition. POST .../validate and the
// checkout validate the whole thing.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const account = await authenticate(req);
    if (account instanceof NextResponse) return account;
    const { id } = await ctx.params;

    const body = await jsonObject(req);
    if (body instanceof NextResponse) return body;
    const answers = body.answers;
    if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
      return fail(400, "invalid_answers", "answers must be a JSON object.");
    }
    if (Buffer.byteLength(JSON.stringify(answers), "utf8") > MAX_PATCH_BYTES) {
      return fail(413, "answers_too_large", "That is too much data for one save.");
    }

    const result = await saveAnswers(account.id, id, answers as Record<string, unknown>);
    if (result.ok) return ok({ application: result.application });
    if (result.reason === "not_found") return notFound();
    return fail(409, "not_editable", "This application is with Earth Visa now and cannot be changed.");
  } catch (err) {
    return unavailable(err);
  }
}
