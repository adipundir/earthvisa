import Link from "@/components/AppLink";
import type { ApplicationState } from "@/lib/filing/store";
import type { AccessMeta } from "@/lib/ops/access";
import type { Operator } from "@/lib/ops/auth";
import { listForOps, queueCounts } from "@/lib/ops/applications";
import { listEnquiriesForOps } from "@/lib/ops/enquiries";
import { age, money, when } from "@/lib/ops/format";
import { QUEUE_TABS, type QueueTabId } from "@/lib/ops/queue";
import { pageAccessMeta, requireOperator } from "@/lib/ops/session";
import { btn, input, meta, one, OpsHeader, StateChip } from "./ui";

const th = "px-3 py-2 text-left text-[12px] font-semibold text-ink-2";
const td = "px-3 py-2 align-top";

export default async function OpsQueue({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const op = await requireOperator();
  const sp = await searchParams;
  const rawTab = one(sp.tab);
  const tabId: QueueTabId =
    rawTab === "enquiries" ? "enquiries" : QUEUE_TABS.find((t) => t.id === rawTab)?.id ?? "ready";
  const q = one(sp.q)?.trim().slice(0, 100) || undefined;
  const tab = QUEUE_TABS.find((t) => t.id === tabId);
  const counts = await queueCounts();
  const access = await pageAccessMeta(`console:${tabId}${q ? ` q=${q}` : ""}`);

  const tabs: { id: QueueTabId; label: string; count?: number }[] = [
    ...QUEUE_TABS.map((t) => ({
      id: t.id,
      label: t.label,
      count: t.id === "decided" ? undefined : t.states.reduce((n, s) => n + (counts[s] ?? 0), 0),
    })),
    { id: "enquiries", label: "Enquiries", count: counts.enquiries ?? 0 },
  ];

  return (
    <>
      <OpsHeader op={op} active="queue" />
      <main className="mx-auto max-w-[1400px] px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <nav className="flex flex-wrap gap-1" aria-label="Queue">
            {tabs.map((t) => (
              <Link
                key={t.id}
                href={`/ops?tab=${t.id}`}
                aria-current={t.id === tabId ? "page" : undefined}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold ${
                  t.id === tabId ? "bg-ink text-ground" : "text-ink-2 hover:bg-paper-2 hover:text-ink"
                }`}
              >
                {t.label}
                {t.count ? <span className="tabular-nums opacity-80">{t.count}</span> : null}
              </Link>
            ))}
          </nav>
          {tab && (
            <form className="ml-auto flex gap-2" role="search">
              <input type="hidden" name="tab" value={tabId} />
              <input className={`${input} w-64`} name="q" defaultValue={q} placeholder="Reference, name or email" aria-label="Search" />
              <button className={btn} type="submit">Search</button>
            </form>
          )}
        </div>
        {tab ? (
          <ApplicationsTable states={[...tab.states]} q={q} live={tab.id !== "decided"} op={op} access={access} />
        ) : (
          <EnquiriesTable op={op} access={access} />
        )}
      </main>
    </>
  );
}

async function ApplicationsTable({
  states,
  q,
  live,
  op,
  access,
}: {
  states: ApplicationState[];
  q?: string;
  live: boolean;
  op: Operator;
  access: AccessMeta;
}) {
  const apps = await listForOps(op, { states, q }, access);
  // Live work is first in, first out: the one waiting longest is on top.
  if (live) apps.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  if (!apps.length) return <p className={`${meta} py-10 text-center`}>Nothing here.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-hair bg-surface">
      <table className="w-full border-collapse text-[13px]">
        <thead className="border-b border-hair">
          <tr>
            <th className={th}>Reference</th>
            <th className={th}>Traveller</th>
            <th className={th}>Visa</th>
            <th className={th}>State</th>
            <th className={th}>Payment</th>
            <th className={th}>Entry</th>
            <th className={th}>Account</th>
            <th className={`${th} text-right`}>Waiting</th>
          </tr>
        </thead>
        <tbody>
          {apps.map((a) => (
            <tr key={a.id} className="border-b border-hair last:border-0 hover:bg-paper-2">
              <td className={td}>
                <Link href={`/ops/applications/${a.id}`} className="font-semibold text-accent underline-offset-2 hover:underline">
                  {a.referenceCode}
                </Link>
              </td>
              <td className={td}>{a.travellerName ?? <span className="text-ink-3">No name yet</span>}</td>
              <td className={td}>
                {a.productKind === "mock_interview" && (
                  <span className="mr-1.5 rounded bg-ink px-1.5 py-0.5 text-[11px] font-bold text-surface">Interview</span>
                )}
                {a.corridor.displayName}
              </td>
              <td className={td}><StateChip state={a.state} /></td>
              <td className={`${td} tabular-nums`}>
                {a.payment.state} <span className="text-ink-2">{money(a.payment.amountMinor, a.payment.currency)}</span>
              </td>
              <td className={`${td} tabular-nums`}>{a.intendedEntryAt ?? "-"}</td>
              <td className={`${td} text-ink-2`}>{a.accountEmail ?? "-"}</td>
              <td className={`${td} text-right tabular-nums`} title={when(a.updatedAt)}>{age(a.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function EnquiriesTable({
  op,
  access,
}: {
  op: Operator;
  access: AccessMeta;
}) {
  const list = await listEnquiriesForOps(op, ["new", "in_progress", "replied"], access);
  if (!list.length) return <p className={`${meta} py-10 text-center`}>No open enquiries.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-hair bg-surface">
      <table className="w-full border-collapse text-[13px]">
        <thead className="border-b border-hair">
          <tr>
            <th className={th}>Reference</th>
            <th className={th}>Kind</th>
            <th className={th}>State</th>
            <th className={th}>Last message</th>
            <th className={th}>Account</th>
            <th className={`${th} text-right`}>Waiting</th>
          </tr>
        </thead>
        <tbody>
          {list.map((e) => (
            <tr key={e.id} className="border-b border-hair last:border-0 hover:bg-paper-2">
              <td className={td}>
                <Link href={`/ops/enquiries/${e.id}`} className="font-semibold text-accent underline-offset-2 hover:underline">
                  {e.referenceCode}
                </Link>
              </td>
              <td className={td}>{e.kind.replace("_", " ")}</td>
              <td className={td}>{e.state.replace("_", " ")}</td>
              <td className={`${td} max-w-[520px] truncate text-ink-2`}>
                {e.lastMessage ? `${e.lastMessage.author}: ${e.lastMessage.body}` : "-"}
              </td>
              <td className={`${td} text-ink-2`}>{e.accountEmail ?? "-"}</td>
              <td className={`${td} text-right tabular-nums`} title={when(e.updatedAt)}>{age(e.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
