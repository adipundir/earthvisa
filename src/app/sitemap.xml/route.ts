import { SITE_BASE, SITEMAP_IDS, sitemapEntries } from "@/lib/sitemap";

// The sitemap index. It keeps the URL Search Console and robots.txt already
// point at; each <lastmod> is the newest date inside that file, so a data
// change re-dates only the files whose pages changed.
export const dynamic = "force-static";

export function GET() {
  const files = SITEMAP_IDS.map((id) => {
    const newest = Math.max(...sitemapEntries(id).map((e) => new Date(e.lastModified ?? 0).getTime()));
    return `<sitemap><loc>${SITE_BASE}/sitemaps/sitemap/${id}.xml</loc><lastmod>${new Date(newest).toISOString()}</lastmod></sitemap>`;
  });
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.join("\n")}\n</sitemapindex>\n`,
    { headers: { "content-type": "application/xml" } },
  );
}
