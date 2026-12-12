import Link from "@/components/AppLink";
import { dataset } from "@/lib/dataset";
import { SEO_YEAR } from "@/lib/seo-year";
const TOTAL_PASSPORTS = dataset.allCountries.length;

// Cross-link mesh between the /programs/* guides and the rankings page.
// Exported so /programs (the index) renders the same registry - one list,
// no drift between the nav and the index page.
export const GUIDES = [
  {
    href: "/programs/citizenship-by-investment",
    title: "Citizenship by Investment",
    desc: "Every CBI program compared by minimum investment, processing time and passport power.",
  },
  {
    href: "/programs/golden-visa",
    title: "Golden Visa Countries",
    desc: "Residency by investment programs worldwide, grouped by region, with paths to citizenship.",
  },
  {
    href: "/programs/digital-nomad-visa",
    title: "Digital Nomad Visas",
    desc: "Remote-work residence routes tracked from official government publications.",
  },
  {
    href: "/programs/easiest-citizenship",
    title: "Easiest Citizenship",
    desc: "The fastest legal routes to a second passport, ranked from the data.",
  },
  {
    href: "/programs/work-visa",
    title: "Work Visa Countries",
    desc: "Countries with work permits and employment visas, from official immigration sources.",
  },
  {
    href: "/programs/student-visa",
    title: "Student Visa Countries",
    desc: "Study-abroad visa routes by country, from official immigration sources.",
  },
  {
    href: "/rankings",
    title: `Passport Rankings ${SEO_YEAR}`,
    desc: `All ${TOTAL_PASSPORTS} passports ranked by visa-free access, from official sources.`,
  },
];

export default function ProgramsNav({ current }: { current: string }) {
  const links = GUIDES.filter((g) => g.href !== current);
  return (
    <section className="mt-14">
      <h2 className="text-section text-ink">More Immigration Program Guides</h2>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {links.map((g) => (
          <Link
            key={g.href}
            href={g.href}
            className="card-doc group flex min-h-[44px] flex-col justify-center px-4 py-3.5"
          >
            <span className="font-display text-[15px] font-semibold text-ink transition group-hover:text-stamp">
              {g.title} →
            </span>
            <span className="mt-1 text-[13px] leading-relaxed text-ink-soft">{g.desc}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
