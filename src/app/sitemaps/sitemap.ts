import type { MetadataRoute } from "next";
import { SITEMAP_IDS, sitemapEntries } from "@/lib/sitemap";

// Served at /sitemaps/sitemap/<id>.xml and listed by the index at /sitemap.xml,
// which is why this file is not app/sitemap.ts: Next maps that to /sitemap.xml
// and refuses a second route there.
export function generateSitemaps() {
  return SITEMAP_IDS.map((id) => ({ id }));
}

export default async function sitemap(props: { id: Promise<string> }): Promise<MetadataRoute.Sitemap> {
  return sitemapEntries(await props.id);
}
