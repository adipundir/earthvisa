import { isIP } from "node:net";
import { trustsGcpLoadBalancer } from "@/lib/gcp-config";

// The external Application Load Balancer must overwrite this header with its
// {client_ip_address} variable. It is trusted only when Cloud Run ingress is
// restricted to "internal-and-cloud-load-balancing"; otherwise callers could
// reach the run.app origin and forge it.
export const GCP_CLIENT_IP_HEADER = "x-earthvisa-client-ip";

export function clientIp(req: Request): string {
  if (trustsGcpLoadBalancer()) {
    const observed = req.headers.get(GCP_CLIENT_IP_HEADER)?.trim() ?? "";
    if (isIP(observed)) return observed;
    console.error(`[client-ip] missing or invalid ${GCP_CLIENT_IP_HEADER}`);
    return "unknown";
  }

  if (process.env.NODE_ENV === "production") {
    console.error(
      "[client-ip] GCP load-balancer header trust is disabled; rate limiting " +
        "is degraded to one shared bucket",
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
