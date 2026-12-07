import { NextResponse } from "next/server";
import { EDGE_CLIENT_COUNTRY_HEADER, trustsEdgeHeaders } from "@/lib/edge";

// The edge overwrites this header with the caller's country. As with
// client-ip.ts, it is trusted only when edge.ts can tell the request came
// through the edge. An absent or malformed signal honestly returns null.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const h = req.headers;
  const cc = (
    trustsEdgeHeaders(h)
      ? h.get(EDGE_CLIENT_COUNTRY_HEADER)
      : process.env.NODE_ENV !== "production"
        ? h.get("x-country-code")
        : ""
  )?.trim().toUpperCase() ?? "";

  const country = /^[A-Z]{2}$/.test(cc) && cc !== "XX" ? cc : null;
  return NextResponse.json(
    { country },
    { headers: { "cache-control": "no-store" } },
  );
}
