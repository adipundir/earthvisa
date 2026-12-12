import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
  experimental: {
    // Corridors outside the prerendered set render on first request. By
    // default Next also writes each one to .next/server on disk, and on Cloud
    // Run that "disk" is RAM: a crawler walking 36,000 on-demand corridors
    // grows the container until it is killed, and the restart throws the
    // cache away anyway. Off, they live only in the bounded in-memory LRU
    // (cacheMaxMemorySize, 50 MB) and the CDN in front holds the long-term
    // copy. Prerendered pages are still read from the image as before.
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
      {
        // Corridor pages render per request (see the comment on `dynamic` in
        // app/passport/[slug]/[dest]/page.tsx) and are cached here, at Vercel's
        // CDN, instead of in the metered ISR store. Vercel-CDN-Cache-Control is
        // read only by Vercel's edge and is not rewritten by Next, which forces
        // "private, no-store" on Cache-Control for dynamic pages - browsers and
        // other CDNs keep that. A new deployment purges the CDN, so data fixes
        // still go live on deploy. Elsewhere (next start, Cloud Run) the header
        // is inert.
        source: "/passport/:slug/:dest",
        headers: [
          { key: "Vercel-CDN-Cache-Control", value: "max-age=86400, stale-while-revalidate=604800" },
        ],
      },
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
