import { NextResponse } from "next/server";
import { trustsGcpLoadBalancer } from "@/lib/gcp-config";

// The GCP load balancer overwrites this header from its client-region variable.
// As with client-ip.ts, it is trusted only after direct Cloud Run ingress is
// disabled. An absent or malformed edge signal honestly returns null.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const h = req.headers;
  const cc = (
    trustsGcpLoadBalancer()
      ? h.get("x-earthvisa-client-country")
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
