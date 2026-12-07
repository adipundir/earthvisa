import type { EnquiryState } from "@/lib/enquiries";
import { accessMeta } from "@/lib/ops/access";
import { ENQUIRY_STATES, listEnquiriesForOps } from "@/lib/ops/enquiries";
import { opsError, opsJson, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// GET /api/ops/enquiries?state=new,in_progress -> {enquiries}
// Default: the ones waiting on Earth Visa (new, in_progress).
export async function GET(req: Request) {
  return withOperator(req, async (op) => {
    const raw = new URL(req.url).searchParams.get("state")?.trim();
    const states = raw ? raw.split(",").map((s) => s.trim()) : ["new", "in_progress"];
    if (states.some((s) => !(ENQUIRY_STATES as string[]).includes(s))) {
      return opsError(400, "bad_request", "Unknown state.");
    }
    const enquiries = await listEnquiriesForOps(op, states as EnquiryState[], accessMeta(req));
    return opsJson({ enquiries });
  });
}
