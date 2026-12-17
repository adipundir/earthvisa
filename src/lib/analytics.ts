// Custom product events.
//
// Every event goes to two places:
//
//   - Umami (self-hosted at stats.earthvisa.in, loaded in the root layout).
//     Umami keeps a property bag per event, so `props` arrive intact and can be
//     broken down per event in the dashboard. This is the funnel of record.
//   - Microsoft Clarity, when NEXT_PUBLIC_CLARITY_ID is set. Clarity has no
//     per-event property bag: an event is a name, and dimensions are separate
//     "tags". So each property is set as a tag keyed `<event>_<property>`
//     immediately before the event is fired. Tags attach to the SESSION, not to
//     the individual event - the last write is what the session carries.
//
// Never put personal data in props: no emails, names, phone numbers, passport
// numbers, tokens or free text the visitor typed. ISO country codes, counts and
// fixed labels only. The before-send hook in the root layout strips the worst
// of it anyway, but it is a backstop, not a licence.
//
// Plain click tracking does not need this module: a link or button carrying
// `data-umami-event="name"` (plus `data-umami-event-<prop>="value"`) is picked
// up by the Umami tracker itself, which works from server components too.

export type Props = Record<string, string | number | boolean | null | undefined>;

type Clarity = (...args: unknown[]) => void;
type Umami = { track: (event: string, data?: Record<string, string | number | boolean>) => unknown };

function clarity(): Clarity | null {
  if (typeof window === "undefined") return null;
  const c = (window as unknown as { clarity?: Clarity }).clarity;
  return typeof c === "function" ? c : null;
}

function umami(): Umami | null {
  if (typeof window === "undefined") return null;
  const u = (window as unknown as { umami?: Umami }).umami;
  return u && typeof u.track === "function" ? u : null;
}

/** Props without null/undefined values, or undefined when nothing is left. */
function clean(props?: Props): Record<string, string | number | boolean> | undefined {
  if (!props) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

export function track(event: string, props?: Props): void {
  // Either script may be absent (not configured, blocked, not loaded yet).
  // Analytics must never be the reason an interaction throws.
  const data = clean(props);

  try {
    umami()?.track(event, data);
  } catch {
    /* analytics is never worth breaking a page over */
  }

  const c = clarity();
  if (!c) return;
  try {
    if (data) {
      for (const [key, value] of Object.entries(data)) c("set", `${event}_${key}`, String(value));
    }
    c("event", event);
  } catch {
    /* analytics is never worth breaking a page over */
  }
}

/**
 * Data attributes that make an element send `event` when clicked, through the
 * delegated listener in lib/analytics-inline.ts. Usable from server components:
 *
 *   <a href={url} {...evAttrs("apply_click", { dest: "THA" })}>Apply</a>
 *
 * Prefer this to `data-umami-event` on links: Umami hijacks same-tab link
 * clicks (preventDefault, then a hard navigation), which breaks next/link.
 */
export function evAttrs(event: string, props?: Props): Record<string, string> {
  const attrs: Record<string, string> = { "data-ev": event };
  for (const [key, value] of Object.entries(clean(props) ?? {})) attrs[`data-ev-${key}`] = String(value);
  return attrs;
}
