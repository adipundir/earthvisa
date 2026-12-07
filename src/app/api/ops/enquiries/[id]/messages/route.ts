import { accessMeta } from "@/lib/ops/access";
import { getEnquiryForOps, MAX_REPLY_CHARS, replyToEnquiry } from "@/lib/ops/enquiries";
import { kickOutboxAfterResponse, notFound, opsError, opsJson, readJsonBody, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// POST /api/ops/enquiries/:id/messages {body, close?} -> {enquiry}
// State becomes `replied`, or `closed` with close: true. An empty body is
// allowed only when closing.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withOperator(req, async (op) => {
    const { id } = await ctx.params;
    const body = await readJsonBody(req);
    if (!body) return opsError(400, "bad_request", "Send a JSON body.");
    const text = typeof body.body === "string" ? body.body.trim() : "";
    const close = body.close === true;
    if (!text && !close) return opsError(400, "message_required", "Write a reply first.");
    if (text.length > MAX_REPLY_CHARS) {
      return opsError(400, "message_too_long", `Keep the reply under ${MAX_REPLY_CHARS} characters.`);
    }
    if ((await replyToEnquiry(op, id, { body: text, close })) === "not_found") return notFound();
    kickOutboxAfterResponse();
    const enquiry = await getEnquiryForOps(op, id, accessMeta(req));
    return enquiry ? opsJson({ enquiry }) : notFound();
  });
}
