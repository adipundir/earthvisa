import Link from "@/components/AppLink";
import { notFound } from "next/navigation";
import { getEnquiryForOps } from "@/lib/ops/enquiries";
import { humanize, when } from "@/lib/ops/format";
import { pageAccessMeta, requireOperator } from "@/lib/ops/session";
import { replyAction } from "../../actions";
import { btn, btnPrimary, Flash, meta, one, OpsHeader, textarea } from "../../ui";

const AUTHOR: Record<string, string> = { applicant: "Applicant", operator: "Earth Visa", system: "System" };

function Pairs({ data }: { data: Record<string, unknown> }) {
  const entries = Object.entries(data ?? {});
  if (!entries.length) return <p className={meta}>-</p>;
  return (
    <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className={meta}>{humanize(k)}</dt>
          <dd className="min-w-0 break-words">{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function OpsEnquiry({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const op = await requireOperator();
  const { id } = await params;
  const sp = await searchParams;
  const enquiry = await getEnquiryForOps(op, id, await pageAccessMeta("console:enquiry"));
  if (!enquiry) notFound();
  const done = one(sp.done);
  const reply = replyAction.bind(null, enquiry.id);

  return (
    <>
      <OpsHeader op={op} active="queue" />
      <main className="mx-auto max-w-[1100px] px-4 py-4">
        <Link href="/ops?tab=enquiries" className={`${meta} hover:text-ink`}>Back to enquiries</Link>
        <div className="mt-2 mb-4 flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[24px] font-extrabold tracking-[-0.02em]">{enquiry.referenceCode}</h1>
          <span className="text-[13px] font-semibold">{humanize(enquiry.kind)}</span>
          <span className="inline-flex h-5 items-center rounded-md bg-paper-2 px-1.5 text-[11px] font-bold uppercase text-ink-2">
            {enquiry.state.replace("_", " ")}
          </span>
          <span className={meta}>{enquiry.accountEmail ?? "no email"}</span>
          {enquiry.applicationId && (
            <Link href={`/ops/applications/${enquiry.applicationId}`} className="text-[13px] text-accent underline underline-offset-2">
              Linked application
            </Link>
          )}
        </div>
        <Flash error={one(sp.error)} done={done === "closed" ? "Closed." : done === "replied" ? "Reply sent." : undefined} />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="flex min-w-0 flex-col gap-3">
            <ol className="flex flex-col gap-3">
              {(enquiry.messages ?? []).map((m) => (
                <li
                  key={m.id}
                  className={`rounded-xl border border-hair px-4 py-3 ${m.author === "operator" ? "ml-10 bg-paper-2" : m.author === "system" ? "border-dashed" : "mr-10 bg-surface"}`}
                >
                  <p className={`${meta} mb-1`}>{AUTHOR[m.author] ?? m.author} · {when(m.at)}</p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </li>
              ))}
            </ol>
            <form action={reply} className="flex flex-col gap-2 border-t border-hair pt-3">
              <label htmlFor="reply-body" className="text-[12px] font-semibold text-ink-2">Reply (the person reads this in the app)</label>
              <textarea id="reply-body" className={textarea} name="body" rows={5} maxLength={4000} autoFocus />
              <div className="flex gap-2">
                <button className={btnPrimary} type="submit" name="intent" value="reply">Send reply</button>
                <button className={btn} type="submit" name="intent" value="close">
                  Send and close
                </button>
              </div>
              <p className={meta}>Send and close with an empty reply just closes the thread.</p>
            </form>
          </section>
          <aside className="flex flex-col gap-4">
            <section className="rounded-xl border border-hair bg-surface px-4 py-3">
              <h2 className="mb-2 text-[12px] font-bold text-ink-2">About</h2>
              <Pairs data={enquiry.subject} />
            </section>
            <section className="rounded-xl border border-hair bg-surface px-4 py-3">
              <h2 className="mb-2 text-[12px] font-bold text-ink-2">Their answers</h2>
              <Pairs data={enquiry.answers ?? {}} />
            </section>
            <p className={meta}>Opened {when(enquiry.createdAt)}</p>
          </aside>
        </div>
      </main>
    </>
  );
}
