import { timingSafeEqual } from "node:crypto";

// The edge (Cloudflare worker, or a Google external Application Load Balancer)
// overwrites these on every request with the caller's real address and country.
export const EDGE_CLIENT_IP_HEADER = "x-earthvisa-client-ip";
export const EDGE_CLIENT_COUNTRY_HEADER = "x-earthvisa-client-country";
// Set by the Cloudflare worker to the value of EDGE_SHARED_SECRET. It proves a
// request came through the edge, because run.app itself is publicly reachable.
export const EDGE_AUTH_HEADER = "x-earthvisa-edge-auth";

const MIN_SECRET_LENGTH = 32;

type Environment = Record<string, string | undefined>;

export function hasEdgeAuth(headers: Headers, secret: string): boolean {
  const presented = Buffer.from(headers.get(EDGE_AUTH_HEADER) ?? "");
  const expected = Buffer.from(secret);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/**
 * Whether the x-earthvisa-client-* headers on this request were written by our
 * edge rather than by whoever sent it.
 *
 * - EDGE_SHARED_SECRET set (Cloudflare in front of a public run.app origin):
 *   only requests that carry the matching x-earthvisa-edge-auth header.
 * - GCP_TRUST_LOAD_BALANCER_HEADERS=1 (Cloud Run ingress restricted to
 *   internal-and-cloud-load-balancing): every request, since nothing but the
 *   load balancer can reach the service.
 * - Neither: no request. Rate limits fall back to one shared bucket and the
 *   country guess to "unknown".
 */
export function trustsEdgeHeaders(headers: Headers, env: Environment = process.env): boolean {
  const secret = env.EDGE_SHARED_SECRET?.trim();
  if (secret) return hasEdgeAuth(headers, secret);
  return env.GCP_TRUST_LOAD_BALANCER_HEADERS === "1";
}

export function edgeConfigErrors(env: Environment = process.env): string[] {
  const secret = env.EDGE_SHARED_SECRET?.trim();
  if (secret && secret.length < MIN_SECRET_LENGTH) {
    return [`EDGE_SHARED_SECRET must be at least ${MIN_SECRET_LENGTH} characters`];
  }
  return [];
}

export function edgeTrustMode(env: Environment = process.env): "shared-secret" | "load-balancer" | "none" {
  if (env.EDGE_SHARED_SECRET?.trim()) return "shared-secret";
  return env.GCP_TRUST_LOAD_BALANCER_HEADERS === "1" ? "load-balancer" : "none";
}
