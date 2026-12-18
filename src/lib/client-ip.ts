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

/** The key per-IP rate limits count against.
 *
 *  IPv4 addresses are used as they are. IPv6 addresses are cut to their /64:
 *  a single host (any cheap VPS) is normally handed a whole /64, so keying on
 *  the full address gave one machine 2^64 separate budgets. An IPv4-mapped
 *  address (::ffff:a.b.c.d) is keyed as the IPv4 address it carries.
 *
 *  Only for rate limiting. Logs and audit rows keep the exact address. */
export function rateLimitKey(ip: string): string {
  const bare = ip.split("%")[0];
  if (isIP(bare) !== 6) return ip;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare);
  if (mapped) return mapped[1];

  let text = bare.toLowerCase();
  // An embedded IPv4 tail (e.g. 64:ff9b::1.2.3.4) is two hextets.
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const groups =
    tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  const prefix = groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16));
  return `${prefix.join(":")}::/64`;
}

/** clientIp(req), keyed for rate limiting (see rateLimitKey). */
export function clientRateLimitKey(req: Request): string {
  return rateLimitKey(clientIp(req));
}
