import type { Metadata } from "next";

// The ops console. Never indexed, never cached, never in a sitemap.
export const metadata: Metadata = {
  title: "Ops",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export const dynamic = "force-dynamic";

// The root layout wraps every page in the public site's banner, navbar and
// footer. The console is a tool, not a page of the site, so it draws its own
// full-viewport surface over them rather than restructuring the root layout.
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[1000] overflow-y-auto bg-ground font-body text-[14px] leading-[1.45] text-ink">
      {children}
    </div>
  );
}
