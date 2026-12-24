import {
  getApplicationAsOperator,
  listApplicationsAsOperator,
  type ApplicationState,
  type DocumentRecord,
  type ProductKind,
} from "@/lib/filing/store";
import {
  checkUploadRequest,
  deleteObject,
  extensionFor,
  newObjectRef,
  signDownload,
  signUpload,
  verifyUploadedObject,
  type ObjectRef,
  type UploadRejection,
  type UploadTicket,
} from "@/lib/filing/storage";
import { afterPaymentChange } from "@/lib/payments/kick";
import { logAccess, type AccessMeta } from "./access";
import type { Operator } from "./auth";
import { isUuid, opsQuery, type Row } from "./db";

// ─────────────────────────────────────────────────────────────────────────────
// What an operator does to an application: read it (logged), move it through
// the states the contract allows an operator, and attach outcome documents.
//
// Reads go through the filing store's operator readers so the console and the
// app see the same shapes, with the access_log row written here first.
//
// Every transition is ONE statement: the conditional UPDATE (expected state in
// the WHERE), its status_events rows, the outbox rows the notifier consumes,
// and, for withdrawing a paid application nobody has filed yet, the pending
// refund. Either all of it happened or none of it did, and two operators
// clicking at once produce one transition and one 409.
// ─────────────────────────────────────────────────────────────────────────────

export type OperatorTarget =
  | "submitted"
  | "in_progress"
  | "blocked"
  | "approved"
  | "refused"
  | "outcome_unknown"
  | "withdrawn";

/** Contract section 7, as data. Target -> states it may be reached from. */
export const OPERATOR_TRANSITIONS: Record<OperatorTarget, ApplicationState[]> = {
  submitted: ["ready"],
  in_progress: ["submitted"],
  blocked: ["ready", "submitted", "in_progress"],
  approved: ["submitted", "in_progress"],
  refused: ["submitted", "in_progress"],
  outcome_unknown: ["submitted", "in_progress"],
  withdrawn: ["draft", "collecting", "ready", "submitted", "in_progress", "blocked"],
};

const DECISIONS: OperatorTarget[] = ["approved", "refused", "outcome_unknown"];

/** What the applicant reads on their timeline. Short, plain, no promises. */
const TRANSITION_SUMMARY: Record<OperatorTarget, string> = {
  submitted: "Filed with the government",
  in_progress: "The government is processing it",
  blocked: "Earth Visa needs something from you",
  approved: "Visa approved",
  refused: "Visa refused",
  outcome_unknown: "No decision received from the government",
  withdrawn: "Withdrawn by Earth Visa",
};

/** A mock interview is never filed and never decided by a government: it is
 *  scheduled (scheduleInterview), held, then marked done ('approved'). */
export const INTERVIEW_TRANSITIONS: Partial<Record<OperatorTarget, ApplicationState[]>> = {
  blocked: ["ready", "submitted"],
  approved: ["submitted"],
  withdrawn: ["draft", "collecting", "ready", "submitted", "blocked"],
};

const INTERVIEW_SUMMARY: Partial<Record<OperatorTarget, string>> = {
  blocked: "Earth Visa needs something from you",
  approved: "Mock interview done",
  withdrawn: "Cancelled by Earth Visa",
};

/** The states `to` may be reached from, for this product kind. */
export function allowedFrom(kind: ProductKind, to: OperatorTarget): ApplicationState[] {
  return kind === "mock_interview" ? (INTERVIEW_TRANSITIONS[to] ?? []) : OPERATOR_TRANSITIONS[to];
}

export const isOperatorTarget = (v: unknown): v is OperatorTarget =>
  typeof v === "string" && Object.hasOwn(OPERATOR_TRANSITIONS, v);

// ── Reading ──────────────────────────────────────────────────────────────────

/** The queue. `state` may be one state or a comma list (the console's tabs
 *  group several). `q` matches reference code, traveller name or email. */
export async function listForOps(
  op: Operator,
  filter: { states?: ApplicationState[]; q?: string },
  meta: AccessMeta,
) {
  const apps = await listApplicationsAsOperator({ states: filter.states, q: filter.q });
  await logAccess(
    op,
    apps.map((a) => ({ action: "list" as const, applicationId: a.id, subjectAccountId: a.accountId })),
    meta,
  );
  return apps;
}

/** One application, with the read logged first. With `signUrls`, every
 *  uploaded document also gets a short-lived signed GET, and each signature is
 *  logged as a download (handing out the URL is handing out the file). */
export async function getForOps(
  op: Operator,
  applicationId: string,
  meta: AccessMeta,
  opts: { signUrls?: boolean; origin?: string } = {},
) {
  if (!isUuid(applicationId)) return null;
  const app = await getApplicationAsOperator(applicationId);
  if (!app) return null;

  const all = [...app.documents, ...app.outcomeDocuments];
  const signed = opts.signUrls ? all.filter((d) => d.status === "uploaded") : [];
  await logAccess(
    op,
    [
      { action: "read", applicationId, subjectAccountId: app.accountId },
      ...signed.map((d) => ({
        action: "download" as const,
        applicationId,
        subjectAccountId: app.accountId,
        documentId: d.id,
      })),
    ],
    meta,
  );
  if (!opts.signUrls) return app;

  const refs = await documentRefs(applicationId);
  const urls = new Map<string, { url: string; expiresAt: string }>();
  await Promise.all(
    signed.map(async (d) => {
      const r = refs.get(d.id);
      if (r) urls.set(d.id, await signDownload(r.ref, { filename: r.filename, contentType: d.contentType, origin: opts.origin }));
    }),
  );
  const withUrl = <T extends { id: string }>(d: T) => ({
    ...d,
    url: urls.get(d.id)?.url ?? null,
    urlExpiresAt: urls.get(d.id)?.expiresAt ?? null,
  });
  return { ...app, documents: app.documents.map(withUrl), outcomeDocuments: app.outcomeDocuments.map(withUrl) };
}

async function documentRefs(applicationId: string) {
  const rows = await opsQuery((sql) => sql`
    SELECT id, s3_bucket, s3_key, filename FROM documents WHERE application_id = ${applicationId}::uuid`);
  return new Map(
    rows.map((r) => [r.id as string, { ref: { bucket: r.s3_bucket, key: r.s3_key } as ObjectRef, filename: r.filename as string | null }]),
  );
}

/** A signed GET for one uploaded document, logged as a download. Null when
 *  the document is not this application's or has no confirmed bytes. */
export async function documentDownload(
  op: Operator,
  applicationId: string,
  documentId: string,
  meta: AccessMeta,
  origin?: string,
): Promise<{ url: string; expiresAt: string } | null> {
  if (!isUuid(applicationId) || !isUuid(documentId)) return null;
  const [doc] = await opsQuery((sql) => sql`
    SELECT d.id, d.s3_bucket, d.s3_key, d.filename, d.content_type, a.account_id
    FROM documents d JOIN applications a ON a.id = d.application_id
    WHERE d.id = ${documentId}::uuid AND d.application_id = ${applicationId}::uuid
      AND d.status = 'uploaded'`);
  if (!doc) return null;
  await logAccess(
    op,
    [{ action: "download", applicationId, documentId, subjectAccountId: doc.account_id }],
    meta,
  );
  return signDownload(
    { bucket: doc.s3_bucket, key: doc.s3_key },
    { filename: doc.filename, contentType: doc.content_type, origin },
  );
}

/** Tab badges. Counts only, no applicant data, so nothing to log. */
export async function queueCounts(): Promise<Record<string, number>> {
  const rows = await opsQuery((sql) => sql`
    SELECT state, count(*)::int AS n FROM applications
    WHERE state IN ('ready', 'submitted', 'in_progress', 'blocked') GROUP BY state
    UNION ALL
    SELECT 'enquiries', count(*)::int FROM enquiries WHERE state IN ('new', 'in_progress')`);
  return Object.fromEntries(rows.map((r) => [r.state as string, r.n as number]));
}

// ── Transitions ──────────────────────────────────────────────────────────────

export interface TransitionInput {
  to: OperatorTarget;
  note?: string | null;
  governmentReference?: string | null;
  message?: string | null;
  documentKinds?: string[];
}

export type TransitionResult =
  | { ok: true; fromState: ApplicationState }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid_transition"; state: ApplicationState };

/** Parses the API body. Returns the input or a 400 message. */
export function parseTransition(body: Record<string, unknown>): TransitionInput | { error: string; code: string } {
  if (!isOperatorTarget(body.to)) {
    return { error: "Pick a state to move to.", code: "bad_request" };
  }
  const text = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
  const message = text(body.message, 2000);
  if (body.to === "blocked" && !message) {
    return { error: "Write what the applicant needs to do.", code: "message_required" };
  }
  const kinds = Array.isArray(body.documentKinds) ? body.documentKinds : [];
  if (kinds.length > 12 || kinds.some((k) => typeof k !== "string" || !/^[a-z0-9_]{1,64}$/.test(k))) {
    return { error: "documentKinds must be short snake_case kinds.", code: "bad_request" };
  }
  return {
    to: body.to,
    note: text(body.note, 2000),
    governmentReference: text(body.governmentReference, 200),
    message,
    documentKinds: [...new Set(kinds as string[])],
  };
}

export async function transitionApplication(
  op: Operator,
  applicationId: string,
  input: TransitionInput,
): Promise<TransitionResult> {
  if (!isUuid(applicationId)) return { ok: false, reason: "not_found" };
  const to = input.to;
  if (to === "blocked" && !input.message) throw new Error("blocked needs a message");
  const kind = await productKindOf(applicationId);
  if (!kind) return { ok: false, reason: "not_found" };
  const from = allowedFrom(kind, to);
  const summary = kind === "mock_interview" ? (INTERVIEW_SUMMARY[to] ?? TRANSITION_SUMMARY[to]) : TRANSITION_SUMMARY[to];
  const detail: Record<string, unknown> = {};
  if (input.note) detail.note = input.note;
  if (input.governmentReference) detail.governmentReference = input.governmentReference;
  const contact = to === "blocked" ? { message: input.message, documentKinds: input.documentKinds ?? [] } : null;
  const isDecision = DECISIONS.includes(to);

  const rows = await opsQuery((sql) => sql`
    WITH prev AS (
      -- Locks the row and reads its CURRENT state, so from_state below is the
      -- state actually left, not a snapshot another operator already changed.
      SELECT id, state FROM applications
      WHERE id = ${applicationId}::uuid AND state = ANY(${from}::text[])
      FOR UPDATE
    ),
    moved AS (
      UPDATE applications a
      SET state = ${to}::text,
          submitted_at = CASE WHEN ${to}::text = 'submitted' THEN NOW() ELSE a.submitted_at END,
          decided_at = CASE WHEN ${isDecision}::boolean THEN NOW() ELSE a.decided_at END,
          government_reference = COALESCE(${input.governmentReference ?? null}::text, a.government_reference),
          updated_at = NOW()
      FROM prev p
      WHERE a.id = p.id AND a.state = p.state
      RETURNING a.id, p.state AS from_state, a.account_id, a.reference_code, a.corridor_id
    ),
    ev AS (
      INSERT INTO status_events
        (application_id, kind, from_state, to_state, actor_type, actor_id, summary, detail)
      SELECT id, 'transition', from_state, ${to}::text, 'operator', ${op.id}::uuid,
             ${summary}, ${JSON.stringify(detail)}::jsonb
      FROM moved
      RETURNING id
    ),
    -- The applicant-facing request. The filing store reads actionRequired from
    -- the latest operator 'contact' event while the state is blocked.
    asked AS (
      INSERT INTO status_events
        (application_id, kind, actor_type, actor_id, summary, detail)
      SELECT id, 'contact', 'operator', ${op.id}::uuid,
             'Earth Visa asked for more information', ${JSON.stringify(contact)}::jsonb
      FROM moved WHERE ${contact !== null}::boolean
      RETURNING id
    ),
    -- Paid and not yet filed: the whole amount goes back, as a pending refund
    -- the payments worker carries out. After filing the government fee is
    -- spent, so later withdrawals are settled by hand, not by this statement.
    refund AS (
      INSERT INTO refunds (payment_id, amount_minor, currency, reason, state, initiated_by)
      SELECT pay.id, pay.govt_fee_minor + pay.service_fee_minor, pay.currency,
             'withdrawn_before_filing', 'pending', ${op.id}::uuid
      FROM moved m
      JOIN payments pay ON pay.application_id = m.id AND pay.state = 'captured'
      WHERE ${to}::text = 'withdrawn' AND m.from_state = 'ready'
        AND pay.govt_fee_minor + pay.service_fee_minor > 0
        AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.payment_id = pay.id)
      RETURNING id
    ),
    -- Refused after filing: the Earth Visa fee goes back in full, as a pending
    -- refund the payments worker carries out. The government fee is not
    -- refunded; the government keeps it. Once per payment: a second 'refusal'
    -- refund is never queued, and a free service (fee 0) has nothing to return.
    -- Partial (service fee only), so the payment stays 'captured'; it becomes
    -- 'refunded' only when refunds cover the whole amount.
    refusal_refund AS (
      INSERT INTO refunds (payment_id, amount_minor, currency, reason, state, initiated_by)
      SELECT pay.id, pay.service_fee_minor, pay.currency,
             'refusal', 'pending', ${op.id}::uuid
      FROM moved m
      JOIN payments pay ON pay.application_id = m.id AND pay.state = 'captured'
      JOIN corridors c ON c.id = m.corridor_id AND c.product_kind = 'visa'
      WHERE ${to}::text = 'refused'
        AND pay.service_fee_minor > 0
        AND NOT EXISTS (SELECT 1 FROM refunds r
                        WHERE r.payment_id = pay.id AND r.reason = 'refusal')
      RETURNING id, amount_minor
    ),
    out_transition AS (
      INSERT INTO outbox (topic, payload, application_id, dedupe_key)
      SELECT 'application.transition',
             jsonb_build_object(
               'accountId', m.account_id, 'applicationId', m.id,
               'referenceCode', m.reference_code, 'from', m.from_state,
               'to', ${to}::text, 'actor', 'operator', 'destinationIso3', c.destination_iso3,
               'corridorName', c.display_name,
               'serviceFeeRefundMinor', (SELECT sum(amount_minor) FROM refusal_refund)),
             m.id, 'application.transition:' || e.id
      FROM moved m CROSS JOIN ev e JOIN corridors c ON c.id = m.corridor_id
    ),
    out_action AS (
      INSERT INTO outbox (topic, payload, application_id, dedupe_key)
      SELECT 'application.action_required',
             jsonb_build_object(
               'accountId', m.account_id, 'applicationId', m.id,
               'referenceCode', m.reference_code, 'destinationIso3', c.destination_iso3,
               'corridorName', c.display_name,
               'message', ${input.message ?? null}::text,
               'documentKinds', ${JSON.stringify(contact?.documentKinds ?? [])}::jsonb),
             m.id, 'application.action_required:' || a.id
      FROM moved m CROSS JOIN asked a JOIN corridors c ON c.id = m.corridor_id
    )
    SELECT m.from_state, EXISTS (SELECT 1 FROM refusal_refund) AS refund_queued FROM moved m`);

  if (rows.length) {
    // Send the refund now instead of at the next cron tick (best effort).
    if (rows[0].refund_queued) afterPaymentChange({ refunds: true });
    return { ok: true, fromState: rows[0].from_state };
  }
  const [current] = await opsQuery((sql) => sql`
    SELECT state FROM applications WHERE id = ${applicationId}::uuid`);
  return current
    ? { ok: false, reason: "invalid_transition", state: current.state }
    : { ok: false, reason: "not_found" };
}

async function productKindOf(applicationId: string): Promise<ProductKind | null> {
  const [r] = await opsQuery((sql) => sql`
    SELECT c.product_kind FROM applications a JOIN corridors c ON c.id = a.corridor_id
    WHERE a.id = ${applicationId}::uuid`);
  if (!r) return null;
  return r.product_kind === "mock_interview" ? "mock_interview" : "visa";
}

// ── Mock interviews ──────────────────────────────────────────────────────────

export type ScheduleResult =
  | { ok: true; fromState: ApplicationState }
  | { ok: false; reason: "not_found" | "not_interview" }
  | { ok: false; reason: "invalid_transition"; state: ApplicationState };

/** Confirms (or moves) a mock interview: sets the time and the Google Meet
 *  link, moves ready -> submitted, and queues the email with the link. From
 *  submitted it reschedules in place. Input comes from parseSchedule. */
export async function scheduleInterview(
  op: Operator,
  applicationId: string,
  input: { at: Date; tz: string; url: string },
): Promise<ScheduleResult> {
  if (!isUuid(applicationId)) return { ok: false, reason: "not_found" };
  const kind = await productKindOf(applicationId);
  if (!kind) return { ok: false, reason: "not_found" };
  if (kind !== "mock_interview") return { ok: false, reason: "not_interview" };
  const at = input.at.toISOString();

  const rows = await opsQuery((sql) => sql`
    WITH prev AS (
      SELECT id, state FROM applications
      WHERE id = ${applicationId}::uuid AND state IN ('ready', 'submitted')
      FOR UPDATE
    ),
    moved AS (
      UPDATE applications a
      SET state = 'submitted',
          submitted_at = COALESCE(a.submitted_at, NOW()),
          appearance_at = ${at}::timestamptz,
          appearance_tz = ${input.tz},
          meeting_url = ${input.url},
          updated_at = NOW()
      FROM prev p
      WHERE a.id = p.id AND a.state = p.state
      RETURNING a.id, p.state AS from_state, a.account_id, a.reference_code, a.corridor_id
    ),
    ev AS (
      INSERT INTO status_events
        (application_id, kind, from_state, to_state, actor_type, actor_id, summary, detail)
      SELECT id,
             CASE WHEN from_state = 'ready' THEN 'transition' ELSE 'note' END,
             CASE WHEN from_state = 'ready' THEN from_state END,
             CASE WHEN from_state = 'ready' THEN 'submitted' END,
             'operator', ${op.id}::uuid,
             CASE WHEN from_state = 'ready' THEN 'Mock interview scheduled' ELSE 'Mock interview moved' END,
             jsonb_build_object('appearanceAt', ${at}::text, 'appearanceTz', ${input.tz}::text,
                                'meetingUrl', ${input.url}::text)
      FROM moved
      RETURNING id
    ),
    out_scheduled AS (
      INSERT INTO outbox (topic, payload, application_id, dedupe_key)
      SELECT 'application.interview_scheduled',
             jsonb_build_object(
               'accountId', m.account_id, 'applicationId', m.id,
               'referenceCode', m.reference_code, 'destinationIso3', c.destination_iso3,
               'corridorName', c.display_name,
               'appearanceAt', ${at}::text, 'appearanceTz', ${input.tz}::text,
               'meetingUrl', ${input.url}::text),
             m.id, 'application.interview_scheduled:' || e.id
      FROM moved m CROSS JOIN ev e JOIN corridors c ON c.id = m.corridor_id
    )
    SELECT from_state FROM moved`);

  if (rows.length) return { ok: true, fromState: rows[0].from_state };
  const [current] = await opsQuery((sql) => sql`
    SELECT state FROM applications WHERE id = ${applicationId}::uuid`);
  return current
    ? { ok: false, reason: "invalid_transition", state: current.state }
    : { ok: false, reason: "not_found" };
}

// ── Outcome documents ────────────────────────────────────────────────────────

export const OUTCOME_KINDS = ["visa", "refusal_letter", "receipt", "other"] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

/** States in which a government document can exist. Before filing there is
 *  nothing the government could have issued; after withdrawal nobody is
 *  waiting for it. */
const OUTCOME_STATES: ApplicationState[] = ["submitted", "in_progress", "approved", "refused", "outcome_unknown"];

const OUTCOME_SUMMARY: Record<OutcomeKind, string> = {
  visa: "Your visa is ready to download",
  refusal_letter: "The decision letter is ready to download",
  receipt: "A receipt was added",
  other: "A document was added",
};

/** Same shape the app reads (contract section 3 DocumentRecord). */
export type OutcomeDocument = DocumentRecord;

const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());

function rowToDocument(r: Row): OutcomeDocument {
  return {
    id: r.id,
    kind: r.kind,
    requirementId: r.requirement_id ?? null,
    origin: "operator",
    filename: r.filename ?? null,
    contentType: r.content_type,
    byteSize: Number(r.byte_size),
    status: r.status,
    scanState: r.scan_state,
    uploadedAt: iso(r.uploaded_at),
    createdAt: iso(r.created_at)!,
  };
}

export interface OutcomeUploadInput {
  kind: OutcomeKind;
  filename: string;
  contentType: string;
  byteSize: number;
}

export function parseOutcomeUpload(
  body: Record<string, unknown>,
): OutcomeUploadInput | { error: string; code: string; extra?: Record<string, unknown> } {
  const kind = body.kind;
  if (typeof kind !== "string" || !(OUTCOME_KINDS as readonly string[]).includes(kind)) {
    return { error: "kind must be visa, refusal_letter, receipt or other.", code: "bad_request" };
  }
  const contentType = typeof body.contentType === "string" ? body.contentType.trim().toLowerCase() : "";
  const byteSize = body.byteSize;
  if (typeof byteSize !== "number" || !Number.isSafeInteger(byteSize)) {
    return { error: "byteSize must be an integer.", code: "bad_request" };
  }
  const rejection: UploadRejection | null = checkUploadRequest(contentType, byteSize);
  if (rejection) {
    const { code, message, ...extra } = rejection;
    return { error: message, code, extra };
  }
  // Control characters and path separators out; the name only ever becomes a
  // Content-Disposition, but it is shown to the applicant too.
  const raw = typeof body.filename === "string" ? body.filename : "";
  const filename = raw.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 160) || `${kind}.${extensionFor(contentType)}`;
  return { kind: kind as OutcomeKind, filename, contentType, byteSize };
}

export type CreateOutcomeResult =
  | { ok: true; document: OutcomeDocument; upload: UploadTicket }
  | { ok: false; reason: "not_found" | "not_editable" };

/** Records the pending row, then signs the PUT. The row is inserted only if
 *  the application is in a state that can have a government document, in the
 *  same statement as that check. */
export async function createOutcomeDocument(
  applicationId: string,
  input: OutcomeUploadInput,
  origin?: string,
): Promise<CreateOutcomeResult> {
  if (!isUuid(applicationId)) return { ok: false, reason: "not_found" };
  const ref = newObjectRef(applicationId, extensionFor(input.contentType)!);
  const rows = await opsQuery((sql) => sql`
    INSERT INTO documents
      (application_id, kind, s3_bucket, s3_key, content_type, byte_size, origin, filename, status)
    SELECT id, ${input.kind}, ${ref.bucket}, ${ref.key}, ${input.contentType}, ${input.byteSize},
           'operator', ${input.filename}, 'awaiting_upload'
    FROM applications
    WHERE id = ${applicationId}::uuid AND state = ANY(${OUTCOME_STATES}::text[])
    RETURNING *`);
  if (!rows.length) {
    const [exists] = await opsQuery((sql) => sql`SELECT 1 FROM applications WHERE id = ${applicationId}::uuid`);
    return { ok: false, reason: exists ? "not_editable" : "not_found" };
  }
  const upload = await signUpload(ref, { contentType: input.contentType, byteSize: input.byteSize, origin });
  return { ok: true, document: rowToDocument(rows[0]), upload };
}

/** The pending operator document and where its bytes go, for the console's
 *  server-side upload. Null unless it is awaiting upload. */
export async function pendingOutcomeDocument(applicationId: string, documentId: string) {
  if (!isUuid(applicationId) || !isUuid(documentId)) return null;
  const [r] = await opsQuery((sql) => sql`
    SELECT * FROM documents
    WHERE id = ${documentId}::uuid AND application_id = ${applicationId}::uuid
      AND origin = 'operator' AND status = 'awaiting_upload'`);
  return r ? { document: rowToDocument(r), ref: { bucket: r.s3_bucket, key: r.s3_key } as ObjectRef } : null;
}

export type CompleteOutcomeResult =
  | { ok: true; document: OutcomeDocument }
  | { ok: false; reason: "not_found" | "upload_missing" | "upload_mismatch" };

/** Confirms the bytes (size + magic bytes) and, on success, marks the row
 *  uploaded, appends the timeline row and queues `application.outcome_ready`
 *  in one statement. Idempotent: completing twice returns the document and
 *  queues nothing new. A mismatch rejects the row and deletes the object. */
export async function completeOutcomeDocument(
  op: Operator,
  applicationId: string,
  documentId: string,
): Promise<CompleteOutcomeResult> {
  if (!isUuid(applicationId) || !isUuid(documentId)) return { ok: false, reason: "not_found" };
  const [doc] = await opsQuery((sql) => sql`
    SELECT * FROM documents
    WHERE id = ${documentId}::uuid AND application_id = ${applicationId}::uuid AND origin = 'operator'`);
  if (!doc) return { ok: false, reason: "not_found" };
  if (doc.status === "uploaded") return { ok: true, document: rowToDocument(doc) };
  if (doc.status === "rejected") return { ok: false, reason: "upload_mismatch" };

  const ref: ObjectRef = { bucket: doc.s3_bucket, key: doc.s3_key };
  const verdict = await verifyUploadedObject(ref, { contentType: doc.content_type, byteSize: Number(doc.byte_size) });
  if (verdict === "missing") return { ok: false, reason: "upload_missing" };
  if (verdict === "mismatch") {
    await opsQuery((sql) => sql`
      UPDATE documents SET status = 'rejected'
      WHERE id = ${documentId}::uuid AND status = 'awaiting_upload'`);
    await deleteObject(ref);
    return { ok: false, reason: "upload_mismatch" };
  }

  const kind = (OUTCOME_KINDS as readonly string[]).includes(doc.kind) ? (doc.kind as OutcomeKind) : "other";
  const rows = await opsQuery((sql) => sql`
    WITH done AS (
      UPDATE documents SET status = 'uploaded', uploaded_at = NOW()
      WHERE id = ${documentId}::uuid AND application_id = ${applicationId}::uuid
        AND origin = 'operator' AND status = 'awaiting_upload'
      RETURNING *
    ),
    app AS (
      SELECT a.id, a.account_id, a.reference_code, c.destination_iso3, c.display_name
      FROM applications a JOIN corridors c ON c.id = a.corridor_id
      WHERE a.id IN (SELECT application_id FROM done)
    ),
    ev AS (
      INSERT INTO status_events (application_id, kind, actor_type, actor_id, summary, detail)
      SELECT app.id, 'document', 'operator', ${op.id}::uuid, ${OUTCOME_SUMMARY[kind]},
             jsonb_build_object('documentId', ${documentId}::text, 'kind', ${doc.kind}::text)
      FROM app
    ),
    note AS (
      INSERT INTO outbox (topic, payload, application_id, dedupe_key)
      SELECT 'application.outcome_ready',
             jsonb_build_object(
               'accountId', app.account_id, 'applicationId', app.id,
               'referenceCode', app.reference_code, 'documentId', ${documentId}::text,
               'kind', ${doc.kind}::text, 'destinationIso3', app.destination_iso3,
               'corridorName', app.display_name),
             app.id, 'application.outcome_ready:' || ${documentId}::text
      FROM app
    )
    SELECT * FROM done`);
  if (rows.length) return { ok: true, document: rowToDocument(rows[0]) };
  // Lost a race with another complete of the same document: whatever it
  // decided is the answer.
  const [now] = await opsQuery((sql) => sql`SELECT * FROM documents WHERE id = ${documentId}::uuid`);
  return now?.status === "uploaded"
    ? { ok: true, document: rowToDocument(now) }
    : { ok: false, reason: "upload_mismatch" };
}
