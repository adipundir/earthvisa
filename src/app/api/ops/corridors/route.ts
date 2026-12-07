import { listCorridorsForOps } from "@/lib/ops/corridors";
import { opsJson, withOperator } from "@/lib/ops/http";

export const dynamic = "force-dynamic";

// GET /api/ops/corridors?q= -> {corridors}, open and closed.
export async function GET(req: Request) {
  return withOperator(req, async () => {
    const q = new URL(req.url).searchParams.get("q")?.slice(0, 100) ?? undefined;
    return opsJson({ corridors: await listCorridorsForOps({ q }) });
  });
}
