import { NextResponse, type NextRequest } from "next/server";
import { hasEdgeAuth } from "@/lib/edge";

const CANONICAL = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://earthvisa.in");

// Sends anything that is not on the canonical host back to it with a 308.
//
// With EDGE_SHARED_SECRET set, Cloud Run is publicly reachable on run.app so
// that the Cloudflare worker can call it. A request without the worker's secret
// came straight to run.app: a person who found that URL, or a crawler about to
// index a duplicate of the whole site from an uncached origin. Both belong on
// earthvisa.in, where the edge cache answers instead of a container.
//
// www.earthvisa.in reaches the app unchanged only behind the Google load
// balancer (the worker redirects it itself); it gets the same answer.
//
// On Vercel, the production build is also served on *.vercel.app. That copy is
// a full duplicate of the site, so production sends it to the apex too. Preview
// builds stay reachable on their own URLs (robots.ts already keeps them out of
// search, because previews don't carry the canonical NEXT_PUBLIC_SITE_URL).
export function proxy(req: NextRequest) {
  const secret = process.env.EDGE_SHARED_SECRET?.trim();
  const bypassedEdge = secret ? !hasEdgeAuth(req.headers, secret) : false;
  const host = req.headers.get("host") ?? "";
  const vercelDuplicate =
    process.env.VERCEL_ENV === "production" && host.endsWith(".vercel.app");
  if (bypassedEdge || vercelDuplicate || host === `www.${CANONICAL.host}`) {
    return NextResponse.redirect(
      new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`, CANONICAL.origin),
      308,
    );
  }
  return NextResponse.next();
}

export const config = {
  // /api/health stays answerable on run.app for uptime checks.
  matcher: ["/((?!api/health$).*)"],
};
