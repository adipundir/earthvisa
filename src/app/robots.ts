import type { MetadataRoute } from "next";

/** The one host whose pages may be indexed. */
const CANONICAL_HOST = "earthvisa.in";

export default function robots(): MetadataRoute.Robots {
  // Preview/branch deployments share this same route - without this check they'd
  // serve the identical "allow everything" robots.txt as production, risking
  // Google indexing throwaway preview URLs as duplicate content.
  //
  // Decided from the CANONICAL URL, not from a host's own environment
  // variable. This used to read VERCEL_ENV, which only Vercel ever sets, so
  // off Vercel the check read undefined and the site served "Disallow: /",
  // asking Google to drop every page it has. Organic search is how people find
  // this product, so that failure is close to switching the product off - and
  // it would have looked completely healthy.
  //
  // Deriving it from the canonical URL means a staging deployment excludes
  // itself simply by not claiming to be earthvisa.in, with nothing extra to
  // remember to set.
  const host = (() => {
    try {
      return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").hostname;
    } catch {
      return "";
    }
  })();

  if (host !== CANONICAL_HOST && host !== `www.${CANONICAL_HOST}`) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // The /api routes are data endpoints, not indexable pages. /ops is the
        // operator console and /pay the per-checkout payment page: both are
        // private, per-person surfaces with nothing for a search engine.
        disallow: ["/api/", "/ops", "/pay"],
      },
      {
        // Backlink and SEO-tool crawlers walk all ~40,000 URLs on a schedule
        // and send no visitors; every uncached page they pull is a container
        // render. Search engines and AI answer engines (Googlebot, Bingbot,
        // OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot,
        // Applebot) are how people find the site and stay under "*".
        userAgent: ["AhrefsBot", "SemrushBot", "MJ12bot", "DotBot", "BLEXBot", "DataForSeoBot", "Barkrowler", "Bytespider"],
        disallow: "/",
      },
    ],
    sitemap: "https://earthvisa.in/sitemap.xml",
    // No `host`: it is a Yandex-only directive. Google flags it as an unsupported
    // rule in Search Console's robots.txt report; the canonical tags already say
    // which host is preferred.
  };
}
