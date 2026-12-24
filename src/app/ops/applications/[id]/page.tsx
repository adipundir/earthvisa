import Link from "@/components/AppLink";
import { notFound } from "next/navigation";
import type { Application, DocumentRecord, OperatorView, StatusEventRecord } from "@/lib/filing/store";
import { allowedFrom, getForOps, type OperatorTarget } from "@/lib/ops/applications";
import { bytes, humanize, money, when } from "@/lib/ops/format";
import { pageAccessMeta, requireOperator } from "@/lib/ops/session";
import { scheduleAction, transitionAction } from "../../actions";
import { formatIst } from "@/lib/filing/mock-interview.mjs";
import { btn, btnPrimary, Flash, input, label, meta, one, OpsHeader, StateChip, textarea } from "../../ui";
import OutcomeUpload from "./OutcomeUpload";
import { portalResearch } from "@/data/visa-portals";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const DONE: Record<string, string> = {
  submitted: "Marked as filed.",
  in_progress: "Marked as with the government.",
  blocked: "Request sent to the applicant.",
  approved: "Approved.",
  refused: "Refusal recorded.",
  outcome_unknown: "Marked as outcome unknown.",
  withdrawn: "Withdrawn.",
  approve: "Approved and visa uploaded.",
  refuse: "Refusal recorded.",
  document: "Document uploaded.",
  scheduled: "Interview scheduled. The applicant gets the Meet link by email.",
};

const COMMON_KINDS = ["passport_bio_page", "photograph", "bank_statement", "flight_booking", "hotel_booking", "other"];

export default async function OpsApplication({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const op = await requireOperator();
  const { id } = await params;
  const sp = await searchParams;
  const app = await getForOps(op, id, await pageAccessMeta("console:application"));
  if (!app) notFound();

  const interview = app.productKind === "mock_interview";
  const can = (to: OperatorTarget) => allowedFrom(app.productKind, to).includes(app.state);
  const schedule = scheduleAction.bind(null, app.id);
  const act = transitionAction.bind(null, app.id);
  const docUrl = (d: DocumentRecord) => `/api/ops/applications/${app.id}/documents/${d.id}`;
  const done = one(sp.done);
  const kinds = [...new Set([...app.corridor.documents.map((d) => d.kind), ...COMMON_KINDS])];
  const decided = ["approved", "refused", "outcome_unknown"].includes(app.state);

  return (
    <>
      <OpsHeader op={op} active="queue" />
      <main className="mx-auto max-w-[1400px] px-4 py-4">
        <Link href="/ops" className={`${meta} hover:text-ink`}>Back to queue</Link>
        <div className="mt-2 mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[24px] font-extrabold tracking-[-0.02em]">{app.travellerName ?? "No name yet"}</h1>
          <span className="text-[15px] font-semibold tabular-nums">{app.referenceCode}</span>
          <StateChip state={app.state} />
          <span className={meta}>{app.corridor.displayName}</span>
        </div>
        <Flash error={one(sp.error)} done={done ? DONE[done] ?? "Done." : undefined} />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-6">
            <Facts app={app} />
            {!interview && <Playbook iso3={app.corridor.destinationIso3} productId={app.corridor.visaProductId} />}
            {app.actionRequired && app.state === "blocked" && (
              <section className="rounded-xl border border-hair bg-surface p-4">
                <h2 className="mb-1 text-[13px] font-bold">Waiting on the applicant since {when(app.actionRequired.requestedAt)}</h2>
                <p className="whitespace-pre-wrap">{app.actionRequired.message}</p>
                {app.actionRequired.documentKinds.length > 0 && (
                  <p className={`${meta} mt-1`}>Documents: {app.actionRequired.documentKinds.map(humanize).join(", ")}</p>
                )}
              </section>
            )}
            <Documents title="Documents" docs={app.documents} url={docUrl} />
            {app.outcomeDocuments.length > 0 && <Documents title="Outcome documents" docs={app.outcomeDocuments} url={docUrl} />}
            <Answers answers={app.answers} uiSchema={app.form.uiSchema} docs={app.documents} url={docUrl} />
            <Timeline events={app.events} />
          </div>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-16 lg:self-start" aria-label="Actions">
            {interview && (app.state === "ready" || app.state === "submitted") && (
              <Action title={app.state === "ready" ? "Schedule interview" : "Move the interview"} open={app.state === "ready"}>
                <form action={schedule} className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1">
                    <span className={label}>Date and time (India time)</span>
                    <input className={input} type="datetime-local" name="when" required />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={label}>Google Meet link</span>
                    <input className={input} type="url" name="meetingUrl" required maxLength={200}
                      placeholder="https://meet.google.com/abc-defg-hij" pattern="https://meet\.google\.com/.+" />
                  </label>
                  <p className={meta}>The applicant gets the time and link by email and in the app.</p>
                  <div><button className={btnPrimary} type="submit">{app.state === "ready" ? "Confirm and send" : "Move and send"}</button></div>
                </form>
              </Action>
            )}
            {interview && can("approved") && (
              <Action title="Mark completed">
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="approved" />
                  <Field name="note" text="Feedback (the applicant can see this)" />
                  <div><button className={btn} type="submit">Interview done</button></div>
                </form>
              </Action>
            )}
            {can("submitted") && (
              <Action title="File with the government" open>
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="submitted" />
                  <Field name="governmentReference" text="Government reference" required />
                  <Field name="note" text="Note (the applicant can see this)" />
                  <div><button className={btnPrimary} type="submit">Mark as filed</button></div>
                </form>
              </Action>
            )}
            {can("in_progress") && (
              <Action title="Mark in progress" open>
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="in_progress" />
                  <Field name="note" text="Note (the applicant can see this)" />
                  <div><button className={btnPrimary} type="submit">Government has it</button></div>
                </form>
              </Action>
            )}
            {!interview && can("approved") && (
              <Action title="Approve and upload the visa" open={app.state === "in_progress"}>
                <OutcomeUpload applicationId={app.id} mode="approve" primary={app.state === "in_progress"} />
              </Action>
            )}
            {can("refused") && (
              <Action title="Refuse">
                <OutcomeUpload applicationId={app.id} mode="refuse" />
              </Action>
            )}
            {can("outcome_unknown") && (
              <Action title="Outcome unknown">
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="outcome_unknown" />
                  <Field name="note" text="Note (the applicant can see this)" />
                  <div><button className={btn} type="submit">Mark outcome unknown</button></div>
                </form>
              </Action>
            )}
            {can("blocked") && (
              <Action title="Ask the applicant">
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="blocked" />
                  <label className="flex flex-col gap-1">
                    <span className={label}>Message (sent to the applicant)</span>
                    <textarea className={textarea} name="message" rows={4} required maxLength={2000} />
                  </label>
                  <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
                    <legend className={`${label} mb-1`}>Documents to upload</legend>
                    {kinds.map((k) => (
                      <label key={k} className="flex items-center gap-1.5 text-[13px]">
                        <input type="checkbox" name="documentKinds" value={k} /> {humanize(k)}
                      </label>
                    ))}
                  </fieldset>
                  <Field name="otherKinds" text="Other kinds, comma separated" />
                  <div><button className={btn} type="submit">Send request</button></div>
                </form>
              </Action>
            )}
            {decided && (
              <Action title="Add a document">
                <OutcomeUpload applicationId={app.id} mode="add" />
              </Action>
            )}
            {can("withdrawn") && (
              <Action title="Withdraw">
                <form action={act} className="flex flex-col gap-2">
                  <input type="hidden" name="to" value="withdrawn" />
                  <Field name="note" text="Reason (the applicant can see this)" />
                  {app.state === "ready" && app.payment.state === "paid" && (
                    <p className={meta}>{interview ? "Paid and not scheduled" : "Paid and not filed"}: a full refund is started.</p>
                  )}
                  <div><button className={btn} type="submit">Withdraw application</button></div>
                </form>
              </Action>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}

function Field({ name, text, required }: { name: string; text: string; required?: boolean }) {
  return (
    <label className="flex flex-col gap-1">
      <span className={label}>{text}</span>
      <input className={input} name={name} required={required} maxLength={name === "governmentReference" ? 200 : 2000} />
    </label>
  );
}

function Action({ title, open, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group rounded-xl border border-hair bg-surface">
      <summary className="cursor-pointer list-none px-4 py-2.5 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-accent">
        {title}
      </summary>
      <div className="border-t border-hair px-4 py-3">{children}</div>
    </details>
  );
}

/** How this destination's official portal is filed, from the research in
 *  src/data/visa-portals/<ISO3>.json. Collapsed: it is a checklist to open
 *  while filing, not something to read on every visit. */
function Playbook({ iso3, productId }: { iso3: string; productId: string }) {
  const r = portalResearch(iso3);
  if (!r) return null;
  const product = r.products.find((p) => p.visa_product_id === productId);
  return (
    <details className="rounded-xl border border-hair bg-surface p-4">
      <summary className="cursor-pointer text-[13px] font-bold">
        How to file: {r.portal.name}{" "}
        <a className="font-normal underline" href={r.portal.url} target="_blank" rel="noreferrer">{r.portal.url}</a>
      </summary>
      <div className="mt-3 flex flex-col gap-3 text-[13px]">
        {product && (
          <p>
            <b>{product.official_name}</b>. Fee {product.fee}. {product.processing}
            {product.matches_our_product === false && <span className="text-red-700"> Does not match what we sell: {product.notes}</span>}
          </p>
        )}
        <ol className="list-decimal pl-5 flex flex-col gap-1">
          {r.filing_playbook.map((s, i) => <li key={i}>{s}</li>)}
        </ol>
        <p><b>Payment:</b> {r.payment.methods.join(", ")}. Indian cards: {r.payment.indian_cards_work}. {r.payment.surcharge}</p>
        <p><b>Filing for someone else:</b> {r.third_party_filing.allowed}. {r.third_party_filing.evidence}</p>
        <p><b>Result:</b> {r.after_approval.result_document}, by {r.after_approval.delivered_by}. {r.after_approval.on_arrival}</p>
        {r.unverified.length > 0 && (
          <div>
            <b>Not yet confirmed, record it on the first filing:</b>
            <ul className="list-disc pl-5">{r.unverified.map((u, i) => <li key={i}>{u}</li>)}</ul>
          </div>
        )}
        <p className={meta}>Researched {r.researched_on}. Sources: {r.sources.slice(0, 4).join(" · ")}</p>
      </div>
    </details>
  );
}

function Facts({ app }: { app: Application & OperatorView }) {
  const rows: [string, React.ReactNode][] = [
    ["Account", app.accountEmail ?? "-"],
    ["Visa", `${app.corridor.displayName} (${app.corridor.channel.replace("_", " ")})`],
    ...(app.productKind === "mock_interview"
      ? ([
          ["Interview", app.appearanceAt ? formatIst(app.appearanceAt) : "Not scheduled"],
          ["Meet link", app.meetingUrl ? <a className="underline" href={app.meetingUrl} target="_blank" rel="noreferrer">{app.meetingUrl}</a> : "-"],
        ] as [string, React.ReactNode][])
      : []),
    ["Route", `${app.corridor.residenceIso3} resident to ${app.corridor.destinationIso3}`],
    ["Entry", app.intendedEntryAt ?? "-"],
    ["Government ref", app.governmentReference ?? "-"],
    ["Payment", `${app.payment.state}, ${money(app.payment.amountMinor, app.payment.currency)}${app.payment.paidAt ? `, ${when(app.payment.paidAt)}` : ""}${app.payment.refundAmountMinor > 0 ? `, refund ${money(app.payment.refundAmountMinor, app.payment.currency)}` : ""}`],
    ["Quoted", `${money(app.quotedGovtFeeMinor, app.quotedCurrency)} govt + ${money(app.quotedServiceFeeMinor, app.quotedCurrency)} service`],
    ["Created", when(app.createdAt)],
    ["Filed", when(app.submittedAt)],
    ["Decided", when(app.decidedAt)],
    ["Attempt", String(app.attemptNo)],
  ];
  return (
    <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-y border-hair py-3 sm:grid-cols-[140px_minmax(0,1fr)_140px_minmax(0,1fr)]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className={meta}>{k}</dt>
          <dd className="min-w-0 break-words tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Documents({ title, docs, url }: { title: string; docs: DocumentRecord[]; url: (d: DocumentRecord) => string }) {
  return (
    <section>
      <h2 className="mb-2 text-[13px] font-bold">{title} <span className="font-normal text-ink-2">{docs.length}</span></h2>
      {docs.length === 0 ? (
        <p className={meta}>None yet.</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
          {docs.map((d) => (
            <li key={d.id} className="overflow-hidden rounded-xl border border-hair bg-surface">
              {d.status === "uploaded" && d.contentType.startsWith("image/") ? (
                <a href={url(d)} target="_blank" rel="noreferrer" className="block bg-paper-2">
                  {/* Signed, short-lived storage URLs behind an auth redirect: not for the image optimizer. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url(d)} alt={humanize(d.kind)} loading="lazy" className="h-40 w-full object-contain" />
                </a>
              ) : (
                <div className="flex h-40 items-center justify-center bg-paper-2 text-[13px] font-semibold text-ink-2">
                  {d.status === "uploaded" ? (
                    <a href={url(d)} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">Open PDF</a>
                  ) : d.status === "rejected" ? "Rejected upload" : "Not uploaded yet"}
                </div>
              )}
              <div className="px-3 py-2">
                <p className="truncate font-semibold">{humanize(d.kind)}</p>
                <p className={`${meta} truncate`}>
                  {d.filename ?? d.contentType} · {bytes(d.byteSize)} · scan {d.scanState}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function valueAt(obj: Json, path: string): Json {
  return path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj);
}

function show(v: Json): string {
  if (v === undefined || v === null || v === "") return "-";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Every leaf path in the answers, so nothing the applicant wrote is hidden
 *  just because the UI schema does not name it. */
function leaves(obj: Json, prefix = ""): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return prefix ? [prefix] : [];
  if (prefix.startsWith("documents.") && "document_id" in obj) return [prefix];
  return Object.keys(obj).flatMap((k) => leaves(obj[k], prefix ? `${prefix}.${k}` : k));
}

function Answers({
  answers,
  uiSchema,
  docs,
  url,
}: {
  answers: Record<string, unknown>;
  uiSchema: Json;
  docs: DocumentRecord[];
  url: (d: DocumentRecord) => string;
}) {
  const groups: { title: string; fields: { path: string; label: string; options?: { value: string; label: string }[] }[] }[] = [];
  for (const step of Array.isArray(uiSchema?.steps) ? uiSchema.steps : []) {
    const fields = (Array.isArray(step.blocks) ? step.blocks : [])
      .filter((b: Json) => b?.kind === "fields" && Array.isArray(b.fields))
      .flatMap((b: Json) => b.fields)
      .filter((f: Json) => typeof f?.path === "string");
    if (fields.length) groups.push({ title: String(step.title ?? step.id ?? "Answers"), fields });
  }
  const named = new Set(groups.flatMap((g) => g.fields.map((f) => f.path)));
  const rest = leaves(answers).filter((p) => !named.has(p));
  if (rest.length) groups.push({ title: "Other answers", fields: rest.map((p) => ({ path: p, label: humanize(p.split(".").pop()!) })) });
  const byId = new Map(docs.map((d) => [d.id, d]));

  const render = (path: string, options?: { value: string; label: string }[]) => {
    const v = valueAt(answers, path);
    if (v && typeof v === "object" && typeof v.document_id === "string") {
      const d = byId.get(v.document_id);
      return d ? <a href={url(d)} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">{d.filename ?? humanize(d.kind)}</a> : "Missing document";
    }
    const opt = options?.find((o) => o.value === v);
    return opt ? opt.label : show(v);
  };

  return (
    <section>
      <h2 className="mb-2 text-[13px] font-bold">Answers</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title} className="rounded-xl border border-hair bg-surface px-4 py-3">
            <h3 className="mb-2 text-[12px] font-bold text-ink-2">{g.title}</h3>
            <dl className="grid grid-cols-[minmax(120px,40%)_minmax(0,1fr)] gap-x-3 gap-y-1">
              {g.fields.map((f) => (
                <div key={f.path} className="contents">
                  <dt className={meta}>{f.label}</dt>
                  <dd className="min-w-0 break-words select-all">{render(f.path, f.options)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}

const ACTOR: Record<string, string> = { applicant: "Applicant", operator: "Earth Visa", system: "System" };

function Timeline({ events }: { events: StatusEventRecord[] }) {
  return (
    <section>
      <h2 className="mb-2 text-[13px] font-bold">Timeline</h2>
      <ol className="border-l border-hair pl-4">
        {[...events].reverse().map((e) => (
          <li key={e.id} className="relative pb-3">
            <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-hair-strong" aria-hidden />
            <p>
              <span className="font-semibold">{e.summary}</span>{" "}
              <span className={meta}>{ACTOR[e.actorType] ?? e.actorType} · {when(e.at)}{e.toState ? ` · ${e.fromState ?? "-"} to ${e.toState}` : ""}</span>
            </p>
            {Object.keys(e.detail ?? {}).length > 0 && (
              <p className={`${meta} whitespace-pre-wrap break-words`}>
                {Object.entries(e.detail).map(([k, v]) => `${humanize(k)}: ${show(v)}`).join("\n")}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
