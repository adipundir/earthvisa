// BreadcrumbList structured data mirroring a page's visible breadcrumb. Only
// use it where the page actually shows that trail: Google expects the markup to
// describe what is on the page.
export default function BreadcrumbJsonLd({ items }: { items: { name: string; path: string }[] }) {
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: `https://earthvisa.in${it.path === "/" ? "" : it.path}`,
    })),
  };
  return (
    <script
      type="application/ld+json"
      // `<` escaped so a name can never close the script element.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
