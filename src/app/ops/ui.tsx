import Link from "@/components/AppLink";
import type { ApplicationState } from "@/lib/filing/store";
import type { Operator } from "@/lib/ops/auth";
import { STATE_LABEL } from "@/lib/ops/queue";
import { signOutAction } from "./actions";

// Shared console chrome. Design system v2: Archivo, hairlines over boxes, 8px
// controls and 12px cards, brand red (accent) only on the one primary action.

export const btn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-hair-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50";
export const btnPrimary =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-semibold text-white hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50";
export const input =
  "h-8 rounded-lg border border-hair-strong bg-surface px-2.5 text-[13px] text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent";
export const textarea =
  "w-full rounded-lg border border-hair-strong bg-surface px-2.5 py-2 text-[13px] text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent";
export const label = "text-[12px] font-semibold text-ink-2";
export const meta = "text-[12px] text-ink-2";

export function OpsHeader({ op, active }: { op: Operator; active?: "queue" | "corridors" }) {
  const nav = (href: string, text: string, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`rounded-lg px-2.5 py-1 text-[13px] font-semibold ${on ? "bg-paper-2 text-ink" : "text-ink-2 hover:text-ink"}`}
    >
      {text}
    </Link>
  );
  return (
    <header className="sticky top-0 z-10 border-b border-hair bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-[1400px] items-center gap-3 px-4">
        <Link href="/ops" className="text-[15px] font-extrabold tracking-[-0.02em]">Earth Visa ops</Link>
        <nav className="flex items-center gap-1">
          {nav("/ops", "Queue", active === "queue")}
          {nav("/ops/corridors", "Corridors", active === "corridors")}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className={meta}>{op.email ?? "automation"}</span>
          <form action={signOutAction}>
            <button className={btn} type="submit">Sign out</button>
          </form>
        </div>
      </div>
    </header>
  );
}

const STATE_TONE: Partial<Record<ApplicationState, string>> = {
  ready: "bg-paper-3 text-ink",
  blocked: "bg-[var(--fill-req)] text-ink",
  approved: "bg-[var(--fill-verdict)] text-ink",
  refused: "bg-[var(--fill-req)] text-ink",
};

export function StateChip({ state }: { state: ApplicationState }) {
  return (
    <span
      className={`inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-bold uppercase tracking-[0.02em] ${STATE_TONE[state] ?? "bg-paper-2 text-ink-2"}`}
    >
      {STATE_LABEL[state] ?? state}
    </span>
  );
}

export function Flash({ error, done }: { error?: string; done?: string }) {
  if (!error && !done) return null;
  return (
    <p
      role={error ? "alert" : "status"}
      className={`mb-4 rounded-lg border px-3 py-2 text-[13px] ${error ? "border-[var(--change)] text-ink" : "border-hair bg-surface text-ink-2"}`}
    >
      {error ?? done}
    </p>
  );
}

export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
