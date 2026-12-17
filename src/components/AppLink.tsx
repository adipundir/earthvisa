import Link from "next/link";
import type { ComponentProps } from "react";

// next/link with corridor prefetch turned off.
//
// A passport hub or destination page lists up to 198 corridor links, and
// next/link prefetches every one that scrolls into view. Most corridors are
// rendered on first request (ISR, app/passport/[slug]/[dest]/page.tsx), so a
// prefetch is often a server render nobody asked for - one page view could
// fire a hundred.
// Clicking still navigates client-side; it just fetches on click. Search
// engines never prefetch, so this changes nothing they see. Every other link
// keeps Next's default.
const CORRIDOR = /^\/passport\/[^/?#]+\/[^/?#]+/;

export default function AppLink(props: ComponentProps<typeof Link>) {
  const href = typeof props.href === "string" ? props.href : (props.href.pathname ?? "");
  return <Link prefetch={CORRIDOR.test(href) ? false : undefined} {...props} />;
}
