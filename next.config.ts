import type { NextConfig } from "next";

// Security headers for every response. Deliberately not a script CSP: Umami,
// Clarity and Next's own inline scripts would all need allow-listing (or
// nonces, which turn every page dynamic). HSTS is left to Cloudflare, which
// terminates TLS.
//
// Permissions-Policy turns off powerful features no page uses. `payment` and
// clipboard are left alone: /pay hosts Razorpay's checkout, and the explorer
// copies share links.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), " +
      "bluetooth=(), midi=(), display-capture=(), browsing-topics=()",
  },
];

const nextConfig: NextConfig = {
  // No `x-powered-by: Next.js`.
  poweredByHeader: false,
  // Production images are built for linux/amd64 under emulation on an ARM Mac,
  // where prerendering ~2,000 pages and OG images in parallel can push single
  // pages past Next's default 60s. Allow more time rather than fail the build.
  staticPageGenerationTimeout: 600,
  // Emits .next/standalone: a self-contained server.js plus only the
  // node_modules actually traced as reachable. That is what the container
  // image runs, and it is the difference between a ~200MB image and shipping
  // the entire dependency tree. Harmless elsewhere - `next dev` ignores it.
  output: "standalone",
  // The corridor pages and /api/vfs read data/vfs/*.json with readFileSync at
  // request time (ISR fills non-prewarmed corridors on demand). Pin the files
  // into the server bundle explicitly - they otherwise ride along only via the
  // tracer's wildcard analysis of join(process.cwd(), "data", ...), which any
  // refactor of that path expression could silently break.
  outputFileTracingIncludes: {
    "/passport/[slug]/[dest]": ["./data/vfs/**"],
    "/api/vfs": ["./data/vfs/**"],
  },
  // ISR cache. Prerendered pages are read from the image as always. Pages
  // rendered on demand (most corridors) live in an in-memory LRU only, not on
  // disk, and Cloudflare holds the long-term copy (next.config headers below,
  // mapped by deploy/baremetal/edge).
  //
  // Disk flushing stays off on the home server on purpose, even though its
  // disk is a real SSD. Two measurements on a production build (Dec 2026):
  //   - a corridor is ~0.5 MB on disk (HTML, RSC payload and prefetch
  //     segments), so a crawl of all ~39,000 between two deploys is ~20 GB;
  //   - a 404 is cached too (~120 KB for /passport/<junk>/<junk>), so random
  //     URLs grow the cache without limit.
  // That disk is shared with Postgres and the document store, and a full disk
  // takes them down with it. The memory cache is bounded instead, and sized
  // well above Next's 50 MB default: ~500 hot corridors in 256 MB on a box
  // with 4+ GB that idles at ~350 MB. An evicted corridor re-renders in
  // 15-300 ms. Revisit (isrFlushToDisk: true) only with a size cap on .next,
  // e.g. a separate volume.
  cacheMaxMemorySize: 256 * 1024 * 1024,
  experimental: {
    isrFlushToDisk: false,
  },
  async rewrites() {
    return [
      // Vanity Earthling profiles: earthvisa.in/@aditya -> /earthling/aditya
      { source: "/@:username", destination: "/earthling/:username" },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        // The pay page (a route handler the app opens top-level in a
        // WKWebView) sets these itself and is stricter: the URL carries a pay
        // token, so no Referer at all, and it is never framed. Repeated here
        // because a later entry overrides an earlier one for the same key, so
        // whichever of config and handler wins, the answer is the same.
        source: "/pay/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      // Edge TTL for public HTML. On the home server the nginx edge
      // (deploy/baremetal/edge) copies Vercel-CDN-Cache-Control into
      // Cloudflare-CDN-Cache-Control, which Cloudflare obeys ahead of
      // Cache-Control and does not pass on to browsers. (The header name is a
      // leftover from Vercel, kept so the edge mapping keeps working.)
      //
      // Without it Cloudflare follows Next's own Cache-Control, which for a
      // static page is s-maxage=31536000: a year at the edge, so a data fix
      // would not reach visitors until someone purged the zone by hand. A day
      // plus a week of stale-while-revalidate keeps nearly every hit at the
      // edge and lets a deploy's data reach the edge within a day.
      //
      // Only public, identical-for-everyone pages are listed. Never add /api,
      // /ops, /pay or /earthling: this header overrides Next's
      // "private, no-store", so anything matched here is shared at the edge.
      ...[
        "/",
        "/passport",
        "/passport/:slug",
        "/passport/:slug/:dest",
        "/destination",
        "/destination/:path+",
        "/guide",
        "/guide/:path+",
        "/programs",
        "/programs/:path+",
        "/rankings",
        "/rankings/:path+",
        "/list/:slug",
        "/visit",
        "/compare",
        "/privacy",
        "/terms",
        "/refunds",
        "/support",
      ].map((source) => ({
        source,
        headers: [{ key: "Vercel-CDN-Cache-Control", value: "max-age=86400, stale-while-revalidate=604800" }],
      })),
      {
        // The manifest is the ONLY mutable URL in the mobile data channel, so it
        // is the only one that must not be cached hard. Five minutes keeps a
        // data correction propagating quickly without making every app launch
        // an origin hit.
        source: "/mobile/manifest.json",
        headers: [
          { key: "cache-control", value: "public, max-age=300, must-revalidate" },
          { key: "content-type", value: "application/json; charset=utf-8" },
        ],
      },
      {
        // Every bundle filename contains a hash of its own content, so a given
        // URL can never change meaning and can be cached forever.
        //
        // The version segment is constrained to v<digits> and the filename uses
        // `+` (one or more) rather than `*` (zero or more). Both matter: with
        // `:version/:file*` this pattern also matched /mobile/manifest.json,
        // binding :version to "manifest.json" and :file to nothing, and the
        // manifest was then served immutable for a year. The manifest is the
        // ONLY mutable URL in the scheme, so that silently disabled over-the-air
        // data updates for every installed app while looking perfectly healthy.
        source: "/mobile/:version(v\\d+)/:file+",
        headers: [
          { key: "cache-control", value: "public, max-age=31536000, immutable" },
          // These files ARE brotli, they are not brotli-encoded JSON. Serving
          // them as octet-stream stops a CDN or proxy inferring
          // "Content-Encoding: br" from the extension, which would make
          // URLSession transparently inflate them. The app hashes the bytes it
          // downloads against the manifest, so a transparently decompressed
          // response would fail integrity and reject every valid update.
          { key: "content-type", value: "application/octet-stream" },
        ],
      },
    ];
  },
};

export default nextConfig;
