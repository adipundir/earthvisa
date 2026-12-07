import { isIP } from "node:net";
import { EDGE_CLIENT_IP_HEADER, trustsEdgeHeaders } from "@/lib/edge";

export function clientIp(req: Request): string {
  if (trustsEdgeHeaders(req.headers)) {
    const observed = req.headers.get(EDGE_CLIENT_IP_HEADER)?.trim() ?? "";
    if (isIP(observed)) return observed;
    console.error(`[client-ip] missing or invalid ${EDGE_CLIENT_IP_HEADER}`);
    return "unknown";
  }

  if (process.env.NODE_ENV === "production") {
    console.error(
      "[client-ip] edge header trust is off (no EDGE_SHARED_SECRET or " +
        "GCP_TRUST_LOAD_BALANCER_HEADERS); rate limiting is degraded to one shared bucket",
    );
    return "unknown";
  }

  // Development only. Production never trusts conventional forwarding
  // headers because an incoming value can be supplied by the caller.
  const real = req.headers.get("x-real-ip")?.trim() ?? "";
  if (isIP(real)) return real;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    const candidate = parts[0] ?? "";
    if (isIP(candidate)) return candidate;
  }
  return "unknown";
}
