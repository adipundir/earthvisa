import type { ApplicationState } from "@/lib/filing/store";
import { accessMeta } from "@/lib/ops/access";
import { listForOps } from "@/lib/ops/applications";
import { opsError, opsJson, withOperator } from "@/lib/ops/http";
import { APPLICATION_STATES } from "@/lib/ops/queue";

export const dynamic = "force-dynamic";

// GET /api/ops/applications?state=ready,submitted&q= -> {applications}
// Each listed application writes one access_log row ('list').
export async function GET(req: Request) {
  return withOperator(req, async (op) => {
    const url = new URL(req.url);
    const raw = url.searchParams.get("state")?.trim();
    const states = raw ? raw.split(",").map((s) => s.trim()) : undefined;
    if (states?.some((s) => !(APPLICATION_STATES as string[]).includes(s))) {
      return opsError(400, "bad_request", "Unknown state.");
    }
    const q = url.searchParams.get("q")?.trim().slice(0, 100) || undefined;
    const applications = await listForOps(
      op,
      { states: states as ApplicationState[] | undefined, q },
      accessMeta(req, `list:${raw ?? "all"}${q ? ` q=${q}` : ""}`),
    );
    return opsJson({ applications });
  });
}
