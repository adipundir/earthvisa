import type { Metadata } from "next";
import BreadcrumbJsonLd from "@/components/BreadcrumbJsonLd";
import { Suspense } from "react";
import Link from "@/components/AppLink";
import { dataset } from "@/lib/dataset";
import CountryIndex from "@/components/CountryIndex";
import { buildRegions } from "@/lib/regions";
import { SEO_YEAR } from "@/lib/seo-year";

export const metadata: Metadata = {
  title: "Passport Index - Visa-Free Travel by Passport",
  description: "Browse every passport. See visa-free destinations, visa-on-arrival access, golden visas and citizenship-by-investment options for any nationality, from official sources.",
  alternates: { canonical: "https://earthvisa.in/passport" },
  openGraph: {
    title: "Passport Index - Visa-Free Travel by Passport | Earth Visa",
    description: "Browse every passport and see its visa-free destinations, visa on arrival access, golden visas and citizenship by investment - from official sources.",
    url: "https://earthvisa.in/passport",
  },
  twitter: {
    card: "summary_large_image",
    title: "Passport Index - Visa-Free Travel by Passport | Earth Visa",
    description: "Browse every passport and see its visa-free destinations, visa on arrival access, golden visas and citizenship by investment - from official sources.",
  },
};

// Outbound visa-free reach per passport - the "passport power" figure.
const visaFreeReach = new Map(
  Object.entries(dataset.passportAccess).map(([iso3, edges]) => [
    iso3,
    edges.filter((e) => e.level === "visa_free").length,
  ]),
);

export default function PassportIndex() {
  const regions = buildRegions((iso3) => {
    const n = visaFreeReach.get(iso3) ?? 0;
    return n ? `${n} visa-free` : undefined;
  });

  return (
    <main className="min-h-screen">
      <BreadcrumbJsonLd items={[{ name: "Earth Visa", path: "/" }, { name: "Passports", path: "/passport" }]} />
      <header className="bg-grid-paper border-b border-line-strong bg-paper-2/60">
        <div className="mx-auto w-full max-w-6xl px-5 pt-8 pb-10 sm:px-8">
          <nav aria-label="Breadcrumb" className="mono-chrome mb-4">
            <Link href="/" className="transition hover:text-ink">Earth Visa</Link>
            <span aria-hidden> / </span>
            Passports
          </nav>
          <h1 className="text-display text-ink">
            All {dataset.allCountries.length} Passports
            <span className="block text-2xl font-normal italic text-ink-soft sm:text-3xl">
              Visa-Free Countries &amp; Travel Power by Nationality
            </span>
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-soft">
            Choose a passport to see its visa-free destinations, visa-on-arrival access, freedom-of-movement
            rights, golden visas and citizenship-by-investment options.
          </p>
          <p className="mt-4 text-[15px] text-ink-mute">
            Looking for entry rules into a country?{" "}
            <Link
              href="/destination"
              className="font-display text-ink-soft underline decoration-line underline-offset-4 transition hover:text-ink hover:decoration-ink-soft"
            >
              Browse by Destination →
            </Link>
          </p>
        </div>
      </header>

      {/* CountryIndex owns the search + flat list; this heading gives the
          link wall a semantic outline (the page otherwise has no h2). */}
      <div className="mx-auto w-full max-w-6xl px-5 pt-10 -mb-6 sm:px-8">
        <h2 className="text-section text-ink">All Passports A - Z</h2>
        <p className="text-body mt-2 max-w-3xl text-ink-soft">
          Each passport links to its full visa-free country list, {SEO_YEAR} rank and per-destination visa guides.
        </p>
      </div>
      <Suspense fallback={null}>
        <CountryIndex regions={regions} kind="passport" />
      </Suspense>
    </main>
  );
}
