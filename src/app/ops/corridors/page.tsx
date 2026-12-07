import { listCorridorsForOps } from "@/lib/ops/corridors";
import { money } from "@/lib/ops/format";
import { requireOperator } from "@/lib/ops/session";
import { corridorAction } from "../actions";
import { btn, Flash, input, meta, one, OpsHeader } from "../ui";

const th = "px-2 py-2 text-left text-[12px] font-semibold text-ink-2 whitespace-nowrap";
const td = "px-2 py-1.5 align-middle";
const major = (minor: unknown) => (typeof minor === "number" ? String(minor / 100) : "");

export default async function OpsCorridors({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const op = await requireOperator();
  const sp = await searchParams;
  const q = one(sp.q)?.trim().slice(0, 100) ?? "";
  const corridors = await listCorridorsForOps({ q });
  const saved = one(sp.done);

  return (
    <>
      <OpsHeader op={op} active="corridors" />
      <main className="mx-auto max-w-[1400px] px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h1 className="text-[18px] font-extrabold tracking-[-0.02em]">Corridors</h1>
          <span className={meta}>{corridors.filter((c) => c.isOpen).length} open of {corridors.length}</span>
          <form className="ml-auto flex gap-2" role="search">
            <input className={`${input} w-64`} name="q" defaultValue={q} placeholder="Country code or name" aria-label="Search corridors" />
            <button className={btn} type="submit">Search</button>
          </form>
        </div>
        <Flash error={one(sp.error)} done={saved ? "Saved. New drafts use the new values; existing applications keep their quote." : undefined} />
        <div className="overflow-x-auto rounded-xl border border-hair bg-surface">
          <table className="w-full border-collapse text-[13px]">
            <thead className="border-b border-hair">
              <tr>
                <th className={th}>Route</th>
                <th className={th}>Visa</th>
                <th className={th}>Form</th>
                <th className={th}>Open</th>
                <th className={th}>Closed because</th>
                <th className={th}>Govt fee</th>
                <th className={th}>Service fee</th>
                <th className={th}>Usual days</th>
                <th className={th}>Live</th>
                <th className={th}><span className="sr-only">Save</span></th>
              </tr>
            </thead>
            <tbody>
              {corridors.map((c) => {
                const id = String(c.id);
                const form = `corridor-${id}`;
                const cur = String(c.currency ?? "INR");
                return (
                  <tr key={id} className={`border-b border-hair last:border-0 ${saved === id ? "bg-paper-2" : ""}`}>
                    <td className={`${td} whitespace-nowrap font-semibold tabular-nums`}>
                      {String(c.residenceIso3)} to {String(c.destinationIso3)}
                    </td>
                    <td className={td}>
                      {String(c.displayName)}
                      <span className={`${meta} block`}>{String(c.channel).replace("_", " ")} · {String(c.visaProductId)}</span>
                    </td>
                    <td className={`${td} ${c.hasPublishedForm ? "" : "text-ink-3"}`}>{c.hasPublishedForm ? "Published" : "None"}</td>
                    <td className={td}>
                      <select form={form} name="isOpen" defaultValue={c.isOpen ? "true" : "false"} className={`${input} w-20`} aria-label="Open">
                        <option value="true">Open</option>
                        <option value="false">Closed</option>
                      </select>
                    </td>
                    <td className={td}>
                      <input form={form} name="closedReason" defaultValue={String(c.closedReason ?? "")} className={`${input} w-48`} aria-label="Closed because" />
                    </td>
                    <td className={td}>
                      <input form={form} name="govtFee" inputMode="decimal" defaultValue={major(c.govtFeeMinor)} className={`${input} w-24 tabular-nums`} aria-label={`Government fee, ${cur}`} title={money(c.govtFeeMinor as number, cur)} />
                    </td>
                    <td className={td}>
                      <input form={form} name="serviceFee" inputMode="decimal" defaultValue={major(c.serviceFeeMinor)} className={`${input} w-24 tabular-nums`} aria-label={`Service fee, ${cur}`} title={money(c.serviceFeeMinor as number, cur)} />
                    </td>
                    <td className={td}>
                      <input form={form} name="processingDaysP50" inputMode="numeric" defaultValue={c.processingDaysP50 == null ? "" : String(c.processingDaysP50)} placeholder="-" className={`${input} w-16 tabular-nums`} aria-label="Usual processing days" />
                    </td>
                    <td className={`${td} tabular-nums`}>{String(c.liveApplications ?? 0)}</td>
                    <td className={td}>
                      <form id={form} action={corridorAction.bind(null, id)}>
                        <input type="hidden" name="q" value={q} />
                        <button className={btn} type="submit">Save</button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={`${meta} mt-2`}>Fees in {corridors[0]?.currency ? String(corridors[0].currency) : "INR"} (rupees, not paise). A corridor shows in the app only when it is open and has a published form.</p>
      </main>
    </>
  );
}
