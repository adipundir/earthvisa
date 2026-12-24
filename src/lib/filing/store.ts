import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import { randomBytes } from "node:crypto";

// ─────────────────────────────────────────────────────────────────────────────
// Filing store - Postgres, via the shared wire-protocol client in lib/db.
//
// Backs the iOS app's application flow: start a draft, answer the form, attach
// documents, pay (the payments slice), hand it to an operator, track it. Schema
// is created by scripts/init-filing-db.mjs; read that file before changing
// anything here, because most of the rules this module relies on are enforced
// there and the comments explaining WHY live next to the constraints.
//
// Three facts from the schema shape every function below:
//
//   1. Filing is OPERATOR-FILED. `submitted` means a human filed it on the
//      government portal, and nothing an applicant does can cause that state.
//      Paying moves an application to `ready` - complete, waiting on an
//      operator. Getting this wrong would have the app announce a submission
//      that had not happened.
//   2. Forms are DATA. `form_version_id` is pinned at draft creation and the
//      row is immutable once published, so the questions cannot change under
//      someone half-way through.
//   3. MONEY IS ANOTHER SLICE'S. `quoted_govt_fee_minor` and
//      `quoted_service_fee_minor` are copied from the corridor at draft time so
//      the price cannot move mid-application. Payments, captures and the ledger
//      are written by src/lib/payments; this file only READS `payments` and
//      `refunds` (for the summary) and INSERTS one pending refund when a paid,
//      not yet filed application is withdrawn.
//
// THE CONCURRENCY RULE, which is the reason most of these queries look the way
// they do: every state transition is ONE conditional UPDATE whose WHERE clause
// carries both the ownership check and the expected current state. A zero-row
// result means the row is not yours, does not exist, or somebody else moved it
// first - and the caller must treat that as having LOST, not as a reason to
// read the row and try again. Where a function reads after a failed write, the
// read only NAMES the failure (404 vs 409); it never retries the write.
//
// The multi-table writes are single statements with data-modifying CTEs rather
// than transactions, and that is not a style preference. `makeSql()` runs each
// call through `Pool.query`, which checks out a connection per call, so BEGIN
// and COMMIT issued through it can land on different connections and guarantee
// nothing. A CTE statement runs in one implicit transaction on one connection,
// which is the only atomicity this interface can actually deliver.
//
// Authorization is `account_id` on every query an applicant can reach. The two
// `*AsOperator` reads are the only lookups without it; they are named so a
// reviewer sees them, and only the ops console (which authenticates operators
// and writes access_log) may call them.
// ─────────────────────────────────────────────────────────────────────────────

export class FilingStoreUnavailableError extends Error {}

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new FilingStoreUnavailableError("Database is not configured");
  if (!sqlClient) sqlClient = makeSql();
  return sqlClient;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

async function writeQuery<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await fn(db());
  } catch (err) {
    if (err instanceof FilingStoreUnavailableError) throw err;
    throw new FilingStoreUnavailableError(
      err instanceof Error ? err.message : "database write failed",
    );
  }
}

// ── Shapes ───────────────────────────────────────────────────────────────────

/** The ten states in the schema's CHECK constraint, in the order they occur. */
export type ApplicationState =
  | "draft"
  | "collecting"
  | "ready"
  | "submitted"
  | "in_progress"
  | "blocked"
  | "approved"
  | "refused"
  | "outcome_unknown"
  | "withdrawn";

/** The states in which the applicant may change answers and documents.
 *
 *  `blocked` is editable because that is the whole point of it: an operator
 *  asked for something, and the applicant fixes it before replying. `ready`
 *  and later are not: an operator is about to file or has filed, and an answer
 *  changing underneath them means the form prepared is not the form submitted.
 *
 *  A plain `string[]`, because it is passed as a bound parameter to
 *  `= ANY($n::text[])` and node-postgres needs a mutable array to encode. */
const EDITABLE_STATES: string[] = ["draft", "collecting", "blocked"];

/** The applicant may withdraw until an operator has filed. `ready` means paid
 *  and waiting; withdrawing then starts a full refund. */
const WITHDRAWABLE_STATES: string[] = ["draft", "collecting", "ready"];

export type UploadScanState = "pending" | "clean" | "infected" | "failed";

export type ProductKind = "visa" | "mock_interview";

export interface CorridorDocument {
  kind: string;
  label: string;
  required: boolean;
  help: string | null;
}

/** One corridor as the catalog shows it (contract section 2). Any field may be
 *  null where the data does not publish it; the app omits nulls. */
export interface Corridor {
  id: string;
  residenceIso3: string;
  destinationIso3: string;
  visaProductId: string;
  visaType: string;
  displayName: string;
  channel: "eta" | "e_visa" | "embassy" | "vfs" | "interview";
  /** What the corridor sells: a visa we file, or a mock interview. */
  productKind: ProductKind;
  govtFeePaidBy: "applicant" | "earthvisa";
  govtFeeMinor: number;
  serviceFeeMinor: number;
  currency: string;
  processingDaysMin: number | null;
  processingDaysMax: number | null;
  processingDaysP50: number | null;
  maxStayDays: number | null;
  validityDays: number | null;
  entries: "single" | "multiple" | null;
  /** Official refusal rate in basis points, where a government publishes one. */
  refusalRateBp: number | null;
  documents: CorridorDocument[];
}

export interface FormVersionRef {
  id: string;
  version: number;
  /** Over the two schemas, so the client can cache a form by identity and
   *  notice a truncated download instead of rendering half a form. */
  checksum: string;
  jsonSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
}

export type DocumentStatus = "awaiting_upload" | "uploaded" | "rejected";

export interface DocumentRecord {
  id: string;
  kind: string;
  requirementId: string | null;
  origin: "applicant" | "operator";
  filename: string | null;
  contentType: string;
  byteSize: number;
  status: DocumentStatus;
  scanState: UploadScanState;
  uploadedAt: string | null;
  createdAt: string;
}

export type PaymentState = "unpaid" | "pending" | "paid" | "refund_pending" | "refunded";

export interface PaymentSummary {
  state: PaymentState;
  amountMinor: number;
  /** Refunds queued or sent for this payment (pending + succeeded). A refusal
   *  refunds the service fee only, so this can be less than amountMinor while
   *  state stays `paid` / `refund_pending`; `refunded` means the whole amount. */
  refundAmountMinor: number;
  currency: string;
  paidAt: string | null;
  checkoutId: string | null;
}

export interface ActionRequired {
  message: string;
  requestedAt: string;
  documentKinds: string[];
}

export interface ApplicationSummary {
  id: string;
  /** The code a person reads out to support. NOT a capability: every query in
   *  this file is scoped by account_id, so knowing a code grants nothing. */
  referenceCode: string;
  /** Travellers on one trip share it. */
  groupId: string;
  state: ApplicationState;
  attemptNo: number;
  corridor: Corridor;
  /** `applicant.given_names` + `applicant.surname` from the answers. */
  travellerName: string | null;
  /** Minor units, quoted at draft time and never recomputed: a total that
   *  moves between the screen that quoted it and the screen that charges it is
   *  the complaint, not the product. */
  quotedGovtFeeMinor: number;
  quotedServiceFeeMinor: number;
  quotedCurrency: string;
  payment: PaymentSummary;
  /** What an operator asked for, while the application is blocked. */
  actionRequired: ActionRequired | null;
  intendedEntryAt: string | null;
  /** Applicant documents that are not rejected. */
  documentCount: number;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The corridor's product kind, repeated here so the app can pick its screen. */
  productKind: ProductKind;
  /** Mock interview: the confirmed session time, once ops has scheduled it. */
  appearanceAt: string | null;
  appearanceTz: string | null;
  /** Mock interview: the Google Meet link, once ops has scheduled it. */
  meetingUrl: string | null;
}

/** One row of the timeline, as the app draws it.
 *
 *  `status_events` is the truth and `applications.state` is a cache of the fold
 *  over it (see the schema), so this is the ONLY honest account of what happened
 *  to an application and when. `actorType` is how the screen tells "Earth Visa
 *  filed this" from "you replied" - claims of very different weight. */
export interface StatusEventRecord {
  /** BIGINT identity, as a string: an identifier, not a quantity. */
  id: string;
  kind: "transition" | "note" | "document" | "payment" | "contact" | "system";
  fromState: ApplicationState | null;
  toState: ApplicationState | null;
  actorType: "applicant" | "operator" | "system";
  summary: string;
  detail: Record<string, unknown>;
  at: string;
}

export interface Application extends ApplicationSummary {
  answers: Record<string, unknown>;
  form: FormVersionRef;
  /** Origin applicant, oldest first. */
  documents: DocumentRecord[];
  /** Origin operator: the visa, a refusal letter, a receipt. */
  outcomeDocuments: DocumentRecord[];
  /** Oldest first, in insertion order (by id, not timestamp: several rows can
   *  share one NOW()). */
  events: StatusEventRecord[];
}

export interface OperatorView {
  accountId: string;
  accountEmail: string | null;
  governmentReference: string | null;
}

const operatorView = (r: Row): OperatorView => ({
  accountId: r.account_id,
  accountEmail: r.account_email ?? null,
  governmentReference: r.government_reference ?? null,
});

// ── Row mapping ──────────────────────────────────────────────────────────────

/** BIGINT arrives from node-postgres as a STRING. Money in minor units fits a
 *  JS number (paise up to 2^53), so it is converted here, once, rather than
 *  leaking a string that silently concatenates when two are added. */
const int = (v: unknown): number => Number(v ?? 0);
const intOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());

/** DATE columns must NOT go through `toISOString()`: node-postgres gives a Date
 *  at LOCAL midnight, which in UTC can be the previous day. */
function dateOnly(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, "0");
    const d = String(v.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

function rowToCorridor(r: Row): Corridor {
  const docs = Array.isArray(r.corridor_documents) ? (r.corridor_documents as Row[]) : [];
  return {
    id: r.corridor_id,
    residenceIso3: r.residence_iso3,
    destinationIso3: r.destination_iso3,
    visaProductId: r.visa_product_id,
    visaType: r.visa_type,
    displayName: r.display_name,
    channel: r.channel,
    productKind: r.product_kind === "mock_interview" ? "mock_interview" : "visa",
    govtFeePaidBy: r.govt_fee_paid_by,
    govtFeeMinor: int(r.govt_fee_minor),
    serviceFeeMinor: int(r.service_fee_minor),
    currency: r.currency,
    processingDaysMin: intOrNull(r.processing_days_min),
    processingDaysMax: intOrNull(r.processing_days_max),
    processingDaysP50: intOrNull(r.processing_days_p50),
    maxStayDays: intOrNull(r.max_stay_days),
    validityDays: intOrNull(r.validity_days),
    entries: r.entries ?? null,
    refusalRateBp: intOrNull(r.refusal_rate_bp),
    documents: docs.map((d) => ({
      kind: String(d.kind),
      label: String(d.label ?? d.kind),
      required: d.required !== false,
      help: d.help == null ? null : String(d.help),
    })),
  };
}

function rowToDocument(d: Row): DocumentRecord {
  return {
    id: d.id,
    kind: d.kind,
    requirementId: d.requirement_id ?? null,
    origin: d.origin,
    filename: d.filename ?? null,
    contentType: d.content_type,
    byteSize: int(d.byte_size),
    status: d.status,
    scanState: d.scan_state,
    uploadedAt: iso(d.uploaded_at),
    createdAt: iso(d.created_at)!,
  };
}

function travellerName(applicant: unknown): string | null {
  if (typeof applicant !== "object" || applicant === null) return null;
  const a = applicant as Record<string, unknown>;
  const parts = [a.given_names, a.surname]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** The payment card. `pay` is the latest payment row (live states preferred)
 *  as JSONB, so a column the payments slice adds (checkout_id) is read without
 *  this query having to name it. */
function paymentSummary(r: Row): PaymentSummary {
  const quoted = int(r.quoted_govt_fee_minor) + int(r.quoted_service_fee_minor);
  const p = r.pay as Row | null;
  if (!p || p.state === "failed" || p.state === "voided") {
    return { state: "unpaid", amountMinor: quoted, refundAmountMinor: 0, currency: r.quoted_currency, paidAt: null, checkoutId: null };
  }
  const state: PaymentState =
    p.state === "refunded"
      ? "refunded"
      : p.state === "captured"
        ? r.refund_pending
          ? "refund_pending"
          : "paid"
        : "pending";
  return {
    state,
    amountMinor: int(p.govt_fee_minor) + int(p.service_fee_minor),
    refundAmountMinor: int(r.refund_amount_minor),
    currency: p.currency,
    paidAt: iso(p.captured_at),
    checkoutId: p.checkout_id ?? null,
  };
}

function rowToSummary(r: Row): ApplicationSummary {
  const ask = r.action_detail as Row | null;
  return {
    id: r.id,
    referenceCode: r.reference_code,
    groupId: r.group_id ?? r.id,
    state: r.state,
    attemptNo: Number(r.attempt_no),
    corridor: rowToCorridor(r),
    travellerName: travellerName(r.applicant_answers),
    quotedGovtFeeMinor: int(r.quoted_govt_fee_minor),
    quotedServiceFeeMinor: int(r.quoted_service_fee_minor),
    quotedCurrency: r.quoted_currency,
    payment: paymentSummary(r),
    actionRequired: ask
      ? {
          message: String(ask.message ?? ""),
          requestedAt: iso(r.action_at)!,
          documentKinds: Array.isArray(ask.documentKinds) ? ask.documentKinds.map(String) : [],
        }
      : null,
    intendedEntryAt: dateOnly(r.intended_entry_at),
    documentCount: int(r.document_count),
    submittedAt: iso(r.submitted_at),
    decidedAt: iso(r.decided_at),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    productKind: r.product_kind === "mock_interview" ? "mock_interview" : "visa",
    appearanceAt: iso(r.appearance_at),
    appearanceTz: r.appearance_tz ?? null,
    meetingUrl: r.meeting_url ?? null,
  };
}

function rowToApplication(r: Row): Application {
  const docs = ((r.documents ?? []) as Row[]).map(rowToDocument);
  return {
    ...rowToSummary(r),
    answers: (r.answers ?? {}) as Record<string, unknown>,
    form: {
      id: r.form_version_id,
      version: Number(r.form_version),
      checksum: r.form_checksum,
      jsonSchema: r.json_schema as Record<string, unknown>,
      uiSchema: r.ui_schema as Record<string, unknown>,
    },
    documents: docs.filter((d) => d.origin === "applicant"),
    outcomeDocuments: docs.filter((d) => d.origin === "operator"),
    events: ((r.events ?? []) as Row[]).map((e) => ({
      id: String(e.id),
      kind: e.kind,
      fromState: e.from_state ?? null,
      toState: e.to_state ?? null,
      actorType: e.actor_type,
      summary: e.summary,
      detail: (e.detail ?? {}) as Record<string, unknown>,
      at: iso(e.at)!,
    })),
  };
}

// ── Identifiers ──────────────────────────────────────────────────────────────

/** Guards every id that reaches a `::uuid` cast. Postgres raises 22P02 on a
 *  malformed uuid, which `writeQuery` would turn into a 503 - telling the caller
 *  our database is down because they typed a bad id. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID_RE.test(v);

/** Crockford-ish alphabet: no 0/O, no 1/I/L, no U. This code gets read down a
 *  phone line to support, and every excluded character is one that gets read
 *  back wrong. Not a secret; the unique index catches the rare collision. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

function referenceCode(): string {
  const n = CODE_ALPHABET.length;
  // Rejection sampling: 256 is not a multiple of 30, so plain modulo would make
  // the first sixteen letters slightly likelier.
  const limit = 256 - (256 % n);
  const out: string[] = [];
  while (out.length < 8) {
    for (const b of randomBytes(16)) {
      if (b >= limit) continue;
      out.push(CODE_ALPHABET[b % n]);
      if (out.length === 8) break;
    }
  }
  return `EV-${out.slice(0, 4).join("")}-${out.slice(4).join("")}`;
}

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";

// ── Reading ──────────────────────────────────────────────────────────────────

interface ReadScope {
  /** The owning account. Null ONLY for the operator reads. */
  accountId: string | null;
  applicationId: string | null;
  /** Include answers, form schemas, documents and events. */
  detail: boolean;
  states?: string[] | null;
  q?: string | null;
  limit?: number;
}

/** The one query that assembles applications, for all four readers.
 *
 *  One statement rather than four near-copies, because the derived fields
 *  (payment, actionRequired, travellerName, documentCount) must mean the same
 *  thing on the list, the detail screen and the ops console; four copies would
 *  drift and the app would show "paid" on one screen and "unpaid" on another.
 *
 *  The heavy parts (form schemas, events, document lists) are behind `detail`:
 *  a JSON Schema plus UI schema is tens of kilobytes and identical for every
 *  application on a corridor, and shipping N copies to draw a list is how a
 *  list screen becomes the slowest thing in the app.
 *
 *  The account predicate is `a.account_id = $acct OR $operator`. Callers that
 *  are not operator reads always pass a validated uuid and operator = false,
 *  so the OR can never widen an applicant's read. */
async function readApplications(scope: ReadScope): Promise<Row[]> {
  const operator = scope.accountId === null;
  return writeQuery((sql) => sql`
    SELECT
      a.id, a.reference_code, a.group_id, a.state, a.attempt_no,
      a.quoted_govt_fee_minor, a.quoted_service_fee_minor, a.quoted_currency,
      a.intended_entry_at, a.submitted_at, a.decided_at, a.created_at, a.updated_at,
      a.account_id, a.government_reference, a.answers -> 'applicant' AS applicant_answers,
      a.appearance_at, a.appearance_tz, a.meeting_url, c.product_kind,
      CASE WHEN ${scope.detail}::boolean THEN a.answers END AS answers,
      CASE WHEN ${operator}::boolean THEN to_jsonb(acc) ->> 'email' END AS account_email,
      c.id AS corridor_id, c.residence_iso3, c.destination_iso3, c.visa_product_id,
      c.visa_type, c.display_name, c.channel, c.govt_fee_paid_by, c.govt_fee_minor,
      c.service_fee_minor, c.currency, c.processing_days_min, c.processing_days_max,
      c.processing_days_p50, c.max_stay_days, c.validity_days, c.entries,
      c.refusal_rate_bp, c.documents AS corridor_documents,
      fv.id AS form_version_id, fv.version AS form_version, fv.checksum AS form_checksum,
      CASE WHEN ${scope.detail}::boolean THEN fv.json_schema END AS json_schema,
      CASE WHEN ${scope.detail}::boolean THEN fv.ui_schema END AS ui_schema,
      d.docs AS documents, COALESCE(d.n, 0) AS document_count,
      ev.events, pay.p AS pay, COALESCE(pay.refund_pending, FALSE) AS refund_pending,
      COALESCE(pay.refund_amount_minor, 0) AS refund_amount_minor,
      ar.detail AS action_detail, ar.at AS action_at
    FROM applications a
    JOIN corridors c ON c.id = a.corridor_id
    JOIN form_versions fv ON fv.id = a.form_version_id
    LEFT JOIN accounts acc ON ${operator}::boolean AND acc.id = a.account_id
    LEFT JOIN LATERAL (
      SELECT
        CASE WHEN ${scope.detail}::boolean THEN json_agg(x ORDER BY x.created_at, x.id) END AS docs,
        count(*) FILTER (WHERE x.origin = 'applicant' AND x.status <> 'rejected') AS n
      FROM (
        SELECT id, kind, requirement_id, origin, filename, content_type, byte_size,
               status, scan_state, uploaded_at, created_at
        FROM documents WHERE application_id = a.id
      ) x
    ) d ON TRUE
    LEFT JOIN LATERAL (
      -- ORDER BY id, not at: several rows can share one NOW(). actor_id is not
      -- selected: it is an operator's id and the applicant has no use for it.
      SELECT json_agg(y ORDER BY y.id) AS events
      FROM (
        SELECT id, kind, from_state, to_state, actor_type, summary, detail, at
        FROM status_events WHERE application_id = a.id AND ${scope.detail}::boolean
      ) y
    ) ev ON TRUE
    LEFT JOIN LATERAL (
      -- The latest payment, live states first: a failed attempt followed by a
      -- successful one must read as paid, and a fresh pending checkout after a
      -- failure must read as pending.
      SELECT to_jsonb(p) AS p,
             EXISTS (SELECT 1 FROM refunds r
                     WHERE r.payment_id = p.id AND r.state = 'pending') AS refund_pending,
             (SELECT COALESCE(sum(r.amount_minor), 0) FROM refunds r
              WHERE r.payment_id = p.id AND r.state IN ('pending', 'succeeded')) AS refund_amount_minor
      FROM payments p
      WHERE p.application_id = a.id
      ORDER BY (p.state IN ('pending', 'authorized', 'captured', 'refunded')) DESC,
               p.created_at DESC
      LIMIT 1
    ) pay ON TRUE
    LEFT JOIN LATERAL (
      -- What the operator asked for. Only while blocked: once the applicant
      -- responds the state moves on and the request is answered, without a
      -- second table to keep in step.
      SELECT e.detail, e.at
      FROM status_events e
      WHERE e.application_id = a.id AND e.kind = 'contact' AND e.actor_type = 'operator'
      ORDER BY e.id DESC
      LIMIT 1
    ) ar ON a.state = 'blocked'
    WHERE (a.account_id = ${scope.accountId}::uuid OR ${operator}::boolean)
      AND (${scope.applicationId}::uuid IS NULL OR a.id = ${scope.applicationId}::uuid)
      AND (${scope.states ?? null}::text[] IS NULL OR a.state = ANY(${scope.states ?? null}::text[]))
      AND (${scope.q ?? null}::text IS NULL
           OR a.reference_code ILIKE '%' || ${scope.q ?? null}::text || '%'
           OR to_jsonb(acc) ->> 'email' ILIKE '%' || ${scope.q ?? null}::text || '%'
           OR concat_ws(' ', a.answers #>> '{applicant,given_names}',
                        a.answers #>> '{applicant,surname}')
              ILIKE '%' || ${scope.q ?? null}::text || '%')
    ORDER BY a.created_at DESC, a.id
    LIMIT ${scope.limit ?? 1000}`);
}

/** One application, with the form schemas, documents and timeline.
 *
 *  Null identically for "does not exist" and "is not yours": telling them apart
 *  would make the endpoint an oracle for which ids are real. */
export async function getApplication(
  accountId: string,
  applicationId: string,
): Promise<Application | null> {
  if (!isUuid(accountId) || !isUuid(applicationId)) return null;
  const rows = await readApplications({ accountId, applicationId, detail: true });
  return rows.length ? rowToApplication(rows[0]) : null;
}

/** Everything this account has, newest first, WITHOUT the form schemas. */
export async function listApplications(accountId: string): Promise<ApplicationSummary[]> {
  if (!isUuid(accountId)) return [];
  const rows = await readApplications({ accountId, applicationId: null, detail: false });
  return rows.map(rowToSummary);
}

/** OPS CONSOLE ONLY: one application by id, any account. The caller must have
 *  authenticated an operator and must write access_log for this read. */
export async function getApplicationAsOperator(
  applicationId: string,
): Promise<(Application & OperatorView) | null> {
  if (!isUuid(applicationId)) return null;
  const rows = await readApplications({ accountId: null, applicationId, detail: true });
  if (!rows.length) return null;
  return { ...rowToApplication(rows[0]), ...operatorView(rows[0]) };
}

/** OPS CONSOLE ONLY: the queue, optionally by states and a search over the
 *  reference code, the account email and the traveller name. Newest first. */
export async function listApplicationsAsOperator(filter: {
  states?: ApplicationState[];
  q?: string;
  limit?: number;
}): Promise<(ApplicationSummary & OperatorView)[]> {
  const rows = await readApplications({
    accountId: null,
    applicationId: null,
    detail: false,
    states: filter.states?.length ? [...filter.states] : null,
    q: filter.q?.trim() || null,
    limit: Math.min(Math.max(1, filter.limit ?? 500), 1000),
  });
  return rows.map((r) => ({ ...rowToSummary(r), ...operatorView(r) }));
}

/** Names a failed conditional write: 404 when the application is not the
 *  caller's, otherwise the caller's conflict code. Never retries the write. */
async function ownsApplication(accountId: string, applicationId: string): Promise<boolean> {
  const rows = await writeQuery((sql) => sql`
    SELECT 1 FROM applications
    WHERE id = ${applicationId}::uuid AND account_id = ${accountId}::uuid`);
  return rows.length > 0;
}

// ── Creating a draft ─────────────────────────────────────────────────────────

export interface CreateDraftInput {
  residenceIso3: string;
  destinationIso3: string;
  visaProductId: string;
  /** YYYY-MM-DD, or null. Document constraints are evaluated against this. */
  intendedEntryAt?: string | null;
  /** Join an existing trip. Omitted = a new trip (a fresh group id). */
  groupId?: string | null;
}

export type CreateDraftResult =
  | { ok: true; application: Application }
  | { ok: false; reason: "corridor_unavailable" | "group_not_found" | "group_mismatch" | "application_limit" };

// ── Per-account quotas ───────────────────────────────────────────────────────
//
// Accounts are free to make with any mailbox, and every upload ticket lets the
// phone PUT up to 15 MB straight into the document store, which shares one
// disk with Postgres and the other sites on the box. Without a ceiling one
// script could fill it. The limits are sized far above any real trip (a
// family of nine with a dozen documents each fits comfortably) and only stop
// automation.
//
// Counts are read in the same statement as the insert. Under READ COMMITTED
// two concurrent requests can each see the count one under the limit, so a
// burst can overshoot by about the number of requests in flight (the pool is
// 10 connections): a bounded overshoot, which is all a disk guard needs.

/** Applications not yet in a terminal state. */
export const MAX_OPEN_APPLICATIONS_PER_ACCOUNT = 50;
/** Applications started in any rolling 24 hours, whatever happened to them. */
export const MAX_APPLICATIONS_PER_ACCOUNT_PER_DAY = 50;
/** Applicant documents on one application, not counting rejected uploads. */
export const MAX_DOCUMENTS_PER_APPLICATION = 40;
/** Declared bytes of all of an account's applicant documents, across every
 *  application, pending tickets included (a ticket is a promise of bytes). */
export const MAX_DOCUMENT_BYTES_PER_ACCOUNT = 1024 * 1024 * 1024;
/** Upload tickets issued per rolling hour, rejected ones included. */
export const MAX_UPLOAD_TICKETS_PER_ACCOUNT_PER_HOUR = 120;

const TERMINAL_STATES: string[] = ["approved", "refused", "outcome_unknown", "withdrawn"];

/** Starts an application (one traveller), pinning both the price and the form.
 *
 *  One statement. The corridor lookup, the published-form lookup, the group
 *  check, the insert and the opening timeline event either all happen or none
 *  do; a draft with no `status_events` row would be an application with no
 *  beginning.
 *
 *  `is_open` is part of the corridor lookup rather than a check afterwards: a
 *  corridor exists in the dataset long before it is cleared to sell, and the
 *  regulated destinations must be unreachable by construction.
 *
 *  A supplied group must already contain one of THIS account's applications on
 *  THIS corridor. Another account's group id finds nothing (group_not_found,
 *  the same answer as a made-up id), and a group for a different trip is a
 *  mismatch: one trip is one destination and one visa, and a group spanning two
 *  would make "pay for everyone" charge for things nobody asked to bundle. */
export async function createDraft(
  accountId: string,
  input: CreateDraftInput,
): Promise<CreateDraftResult> {
  if (!isUuid(accountId)) return { ok: false, reason: "corridor_unavailable" };
  const groupId = input.groupId ?? null;
  if (groupId !== null && !isUuid(groupId)) return { ok: false, reason: "group_not_found" };

  const outcome = await writeQuery(async (sql) => {
    // Retried only for a reference-code collision (a chance event at ~30^8).
    for (let attempt = 0; ; attempt++) {
      try {
        const rows = (await sql`
          WITH corridor AS (
            SELECT c.id, c.govt_fee_minor, c.service_fee_minor, c.currency
            FROM corridors c
            WHERE c.residence_iso3 = ${input.residenceIso3}
              AND c.destination_iso3 = ${input.destinationIso3}
              AND c.visa_product_id = ${input.visaProductId}
              AND c.is_open
          ),
          form AS (
            SELECT f.id, f.corridor_id
            FROM form_versions f
            JOIN corridor c ON c.id = f.corridor_id
            WHERE f.status = 'published'
          ),
          grp AS (
            SELECT count(*) AS n,
                   COALESCE(bool_and(g.corridor_id = (SELECT id FROM corridor)), FALSE) AS same
            FROM applications g
            WHERE g.account_id = ${accountId}::uuid AND g.group_id = ${groupId}::uuid
          ),
          quota AS (
            SELECT
              count(*) FILTER (WHERE NOT (q.state = ANY(${TERMINAL_STATES}::text[])))
                < ${MAX_OPEN_APPLICATIONS_PER_ACCOUNT}::int
              AND count(*) FILTER (WHERE q.created_at > NOW() - INTERVAL '24 hours')
                < ${MAX_APPLICATIONS_PER_ACCOUNT_PER_DAY}::int AS ok
            FROM applications q
            WHERE q.account_id = ${accountId}::uuid
          ),
          created AS (
            INSERT INTO applications (
              account_id, corridor_id, form_version_id, reference_code, group_id,
              quoted_govt_fee_minor, quoted_service_fee_minor, quoted_currency,
              intended_entry_at
            )
            SELECT ${accountId}::uuid, c.id, f.id, ${referenceCode()},
                   COALESCE(${groupId}::uuid, gen_random_uuid()),
                   c.govt_fee_minor, c.service_fee_minor, c.currency,
                   ${input.intendedEntryAt ?? null}::date
            FROM corridor c JOIN form f ON f.corridor_id = c.id
            WHERE (${groupId}::uuid IS NULL OR (SELECT n > 0 AND same FROM grp))
              AND (SELECT ok FROM quota)
            RETURNING id
          ),
          ev AS (
            INSERT INTO status_events (
              application_id, kind, to_state, actor_type, actor_id, summary
            )
            SELECT id, 'transition', 'draft', 'applicant', ${accountId}::uuid,
                   'Application started'
            FROM created
          )
          SELECT (SELECT id FROM created) AS id,
                 (SELECT n FROM grp) AS group_size,
                 EXISTS (SELECT 1 FROM form) AS corridor_ok,
                 (SELECT ok FROM quota) AS quota_ok`) as Row[];
        return rows[0];
      } catch (err) {
        if (attempt < 2 && isUniqueViolation(err)) continue;
        throw err;
      }
    }
  });

  if (!outcome.id) {
    if (!outcome.quota_ok) return { ok: false, reason: "application_limit" };
    if (groupId !== null && int(outcome.group_size) === 0) return { ok: false, reason: "group_not_found" };
    if (!outcome.corridor_ok) return { ok: false, reason: "corridor_unavailable" };
    return { ok: false, reason: "group_mismatch" };
  }

  const application = await getApplication(accountId, outcome.id);
  return application ? { ok: true, application } : { ok: false, reason: "corridor_unavailable" };
}

// ── Answering the form ───────────────────────────────────────────────────────

export type SaveAnswersResult =
  | { ok: true; application: Application }
  | { ok: false; reason: "not_found" | "not_editable" };

/** Merges a patch into the answers and, on the first save, moves the
 *  application from `draft` to `collecting`.
 *
 *  The merge is `answers || patch`, done BY POSTGRES, at the TOP LEVEL ONLY.
 *  Server-side so two devices saving different sections both land; top level
 *  only so a section is always sent complete and a cleared field can be
 *  expressed (a deep merge cannot tell an absent key from a cleared one). */
export async function saveAnswers(
  accountId: string,
  applicationId: string,
  patch: Record<string, unknown>,
): Promise<SaveAnswersResult> {
  if (!isUuid(accountId) || !isUuid(applicationId)) {
    return { ok: false, reason: "not_found" };
  }

  const updated = await writeQuery(async (sql) => {
    const rows = (await sql`
      WITH before AS (
        SELECT id, state FROM applications
        WHERE id = ${applicationId}::uuid AND account_id = ${accountId}::uuid
      ),
      saved AS (
        UPDATE applications a
        SET answers = a.answers || ${JSON.stringify(patch)}::jsonb,
            state = CASE WHEN a.state = 'draft' THEN 'collecting' ELSE a.state END,
            updated_at = NOW()
        WHERE a.id = ${applicationId}::uuid
          AND a.account_id = ${accountId}::uuid
          AND a.state = ANY(${EDITABLE_STATES}::text[])
        RETURNING a.id
      ),
      ev AS (
        INSERT INTO status_events (
          application_id, kind, from_state, to_state, actor_type, actor_id, summary
        )
        SELECT s.id, 'transition', 'draft', 'collecting', 'applicant', ${accountId}::uuid,
               'Started filling the form'
        FROM saved s JOIN before b ON b.id = s.id
        WHERE b.state = 'draft'
      )
      SELECT id FROM saved`) as Row[];
    return rows.length > 0;
  });

  if (!updated) {
    return {
      ok: false,
      reason: (await ownsApplication(accountId, applicationId)) ? "not_editable" : "not_found",
    };
  }
  const application = await getApplication(accountId, applicationId);
  return application ? { ok: true, application } : { ok: false, reason: "not_found" };
}

// ── Documents ────────────────────────────────────────────────────────────────

export interface RecordDocumentInput {
  /** Our vocabulary: "passport_bio_page", "photograph", ... Free text in the
   *  schema because the requirement list is per-corridor data. */
  kind: string;
  requirementId?: string | null;
  filename?: string | null;
  bucket: string;
  key: string;
  contentType: string;
  byteSize: number;
}

export type DocumentLimit = "document_limit" | "storage_limit" | "upload_rate_limit";

export type RecordDocumentResult =
  | { ok: true; document: DocumentRecord }
  | { ok: false; reason: "not_found" | "not_editable" | DocumentLimit };

/** Records the pending (awaiting_upload) row for an applicant upload.
 *
 *  THE BYTES NEVER COME HERE. The insert is guarded by a SELECT over
 *  `applications` carrying the ownership and state check, so a caller who does
 *  not own the application inserts nothing, and the route returns the signed
 *  URL only when this produced a row. */
export async function recordDocument(
  accountId: string,
  applicationId: string,
  input: RecordDocumentInput,
): Promise<RecordDocumentResult> {
  if (!isUuid(accountId) || !isUuid(applicationId)) {
    return { ok: false, reason: "not_found" };
  }

  const inserted = await writeQuery(async (sql) => {
    const rows = (await sql`
      WITH target AS (
        SELECT id FROM applications
        WHERE id = ${applicationId}::uuid
          AND account_id = ${accountId}::uuid
          AND state = ANY(${EDITABLE_STATES}::text[])
      ),
      -- Per-account quotas (see "Per-account quotas" above). Applicant
      -- documents only: what an operator attaches is not the applicant's quota.
      usage AS (
        SELECT
          count(*) FILTER (WHERE d.application_id = ${applicationId}::uuid AND d.status <> 'rejected') AS on_app,
          COALESCE(sum(d.byte_size) FILTER (WHERE d.status <> 'rejected'), 0) AS bytes,
          count(*) FILTER (WHERE d.created_at > NOW() - INTERVAL '1 hour') AS last_hour
        FROM documents d
        JOIN applications a ON a.id = d.application_id
        WHERE a.account_id = ${accountId}::uuid AND d.origin = 'applicant'
      ),
      verdict AS (
        SELECT CASE
          WHEN last_hour >= ${MAX_UPLOAD_TICKETS_PER_ACCOUNT_PER_HOUR}::int THEN 'upload_rate_limit'
          WHEN on_app >= ${MAX_DOCUMENTS_PER_APPLICATION}::int THEN 'document_limit'
          WHEN bytes + ${input.byteSize}::bigint > ${MAX_DOCUMENT_BYTES_PER_ACCOUNT}::bigint THEN 'storage_limit'
        END AS refused
        FROM usage
      ),
      created AS (
        INSERT INTO documents (
          application_id, kind, requirement_id, origin, filename, s3_bucket, s3_key,
          content_type, byte_size
        )
        SELECT t.id, ${input.kind}, ${input.requirementId ?? null}, 'applicant',
               ${input.filename ?? null}, ${input.bucket}, ${input.key},
               ${input.contentType}, ${input.byteSize}
        FROM target t
        WHERE (SELECT refused FROM verdict) IS NULL
        RETURNING *
      )
      SELECT c.id, c.kind, c.requirement_id, c.origin, c.filename, c.content_type, c.byte_size,
             c.status, c.scan_state, c.uploaded_at, c.created_at,
             EXISTS (SELECT 1 FROM target) AS editable,
             (SELECT refused FROM verdict) AS refused
      FROM (SELECT 1) one LEFT JOIN created c ON TRUE`) as Row[];
    return rows[0];
  });

  if (inserted && !inserted.id && inserted.editable && inserted.refused) {
    return { ok: false, reason: inserted.refused as DocumentLimit };
  }
  if (!inserted?.id) {
    return {
      ok: false,
      reason: (await ownsApplication(accountId, applicationId)) ? "not_editable" : "not_found",
    };
  }
  return { ok: true, document: rowToDocument(inserted) };
}

export interface StoredDocument {
  document: DocumentRecord;
  bucket: string;
  key: string;
  applicationState: ApplicationState;
}

/** One document of one of the caller's applications, with where its bytes are.
 *  Both origins: the applicant downloads the operator's visa PDF through this. */
export async function getDocument(
  accountId: string,
  applicationId: string,
  documentId: string,
): Promise<StoredDocument | null> {
  if (!isUuid(accountId) || !isUuid(applicationId) || !isUuid(documentId)) return null;
  const rows = await writeQuery((sql) => sql`
    SELECT d.id, d.kind, d.requirement_id, d.origin, d.filename, d.content_type,
           d.byte_size, d.status, d.scan_state, d.uploaded_at, d.created_at,
           d.s3_bucket, d.s3_key, a.state AS application_state
    FROM documents d
    JOIN applications a ON a.id = d.application_id
    WHERE d.id = ${documentId}::uuid
      AND d.application_id = ${applicationId}::uuid
      AND a.account_id = ${accountId}::uuid`);
  if (!rows.length) return null;
  const r = rows[0];
  return { document: rowToDocument(r), bucket: r.s3_bucket, key: r.s3_key, applicationState: r.application_state };
}

export type MarkDocumentResult =
  | { ok: true; document: DocumentRecord }
  | { ok: false; reason: "not_found" | "not_editable" };

/** awaiting_upload -> uploaded, after the route has verified the object.
 *
 *  Conditional on the state it was verified in (awaiting_upload) and on the
 *  application still being editable, so a document cannot be "completed" into
 *  an application that has since been paid and handed to an operator. A
 *  second complete of an already-uploaded document is answered by the route
 *  from the row and never reaches here. */
export async function markDocumentUploaded(
  accountId: string,
  applicationId: string,
  documentId: string,
): Promise<MarkDocumentResult> {
  const rows = await writeQuery((sql) => sql`
    WITH done AS (
      UPDATE documents d
      SET status = 'uploaded', uploaded_at = NOW()
      FROM applications a
      WHERE d.id = ${documentId}::uuid
        AND d.application_id = ${applicationId}::uuid
        AND d.origin = 'applicant'
        AND d.status = 'awaiting_upload'
        AND a.id = d.application_id
        AND a.account_id = ${accountId}::uuid
        AND a.state = ANY(${EDITABLE_STATES}::text[])
      RETURNING d.*
    ),
    ev AS (
      INSERT INTO status_events (application_id, kind, actor_type, actor_id, summary, detail)
      SELECT application_id, 'document', 'applicant', ${accountId}::uuid, 'Document uploaded',
             jsonb_build_object('documentId', id, 'kind', kind)
      FROM done
    )
    SELECT id, kind, requirement_id, origin, filename, content_type, byte_size,
           status, scan_state, uploaded_at, created_at
    FROM done`);
  if (rows.length) return { ok: true, document: rowToDocument(rows[0]) };
  return { ok: false, reason: (await ownsApplication(accountId, applicationId)) ? "not_editable" : "not_found" };
}

/** awaiting_upload -> rejected, when the bytes are not what was declared. The
 *  object is queued for deletion in the same statement: a file that failed its
 *  check must not outlive the row that described it. */
export async function markDocumentRejected(
  accountId: string,
  applicationId: string,
  documentId: string,
  why: string,
): Promise<boolean> {
  const rows = await writeQuery((sql) => sql`
    WITH bad AS (
      UPDATE documents d
      SET status = 'rejected'
      FROM applications a
      WHERE d.id = ${documentId}::uuid
        AND d.application_id = ${applicationId}::uuid
        AND d.origin = 'applicant'
        AND d.status = 'awaiting_upload'
        AND a.id = d.application_id
        AND a.account_id = ${accountId}::uuid
      RETURNING d.id, d.kind, d.application_id, d.s3_bucket, d.s3_key
    ),
    q AS (
      INSERT INTO storage_deletions (bucket, object_key, reason)
      SELECT s3_bucket, s3_key, 'document_rejected' FROM bad
      ON CONFLICT (bucket, object_key) DO NOTHING
    ),
    ev AS (
      INSERT INTO status_events (application_id, kind, actor_type, actor_id, summary, detail)
      SELECT application_id, 'document', 'system', NULL, 'Upload did not match the file described',
             jsonb_build_object('documentId', id, 'kind', kind, 'reason', ${why}::text)
      FROM bad
    )
    SELECT id FROM bad`);
  return rows.length > 0;
}

export type DeleteDocumentResult =
  | { ok: true; bucket: string; key: string }
  | { ok: false; reason: "not_found" | "not_editable" };

/** Removes an applicant document while the application is editable.
 *
 *  The row delete and the storage_deletions entry are ONE statement. Deleting a
 *  row does not delete the object, and a path that removed the row without
 *  queuing the bytes would leave a passport scan in the bucket with nothing
 *  left pointing at it. */
export async function deleteDocument(
  accountId: string,
  applicationId: string,
  documentId: string,
): Promise<DeleteDocumentResult> {
  if (!isUuid(accountId) || !isUuid(applicationId) || !isUuid(documentId)) {
    return { ok: false, reason: "not_found" };
  }
  const rows = await writeQuery((sql) => sql`
    WITH gone AS (
      DELETE FROM documents d
      USING applications a
      WHERE d.id = ${documentId}::uuid
        AND d.application_id = ${applicationId}::uuid
        AND d.origin = 'applicant'
        AND a.id = d.application_id
        AND a.account_id = ${accountId}::uuid
        AND a.state = ANY(${EDITABLE_STATES}::text[])
      RETURNING d.id, d.kind, d.application_id, d.s3_bucket, d.s3_key
    ),
    q AS (
      INSERT INTO storage_deletions (bucket, object_key, reason)
      SELECT s3_bucket, s3_key, 'document_deleted' FROM gone
      ON CONFLICT (bucket, object_key) DO NOTHING
    ),
    ev AS (
      INSERT INTO status_events (application_id, kind, actor_type, actor_id, summary, detail)
      SELECT application_id, 'document', 'applicant', ${accountId}::uuid, 'Document removed',
             jsonb_build_object('documentId', id, 'kind', kind)
      FROM gone
    )
    SELECT s3_bucket, s3_key FROM gone`);
  if (rows.length) return { ok: true, bucket: rows[0].s3_bucket, key: rows[0].s3_key };

  // Not deleted: name why. A document that exists but is the operator's, or
  // sits in a non-editable application, is a conflict; anything else is a miss.
  const doc = await getDocument(accountId, applicationId, documentId);
  return { ok: false, reason: doc ? "not_editable" : "not_found" };
}

/** Clears a storage_deletions entry after the inline delete succeeded. Leaving
 *  it would only cost the sweeper one idempotent delete, so failure is ignored. */
export async function clearStorageDeletion(bucket: string, key: string): Promise<void> {
  await writeQuery((sql) => sql`
    DELETE FROM storage_deletions WHERE bucket = ${bucket} AND object_key = ${key}`).catch(() => {});
}

// ── Applicant transitions ────────────────────────────────────────────────────

export type TransitionResult =
  | { ok: true; application: Application }
  | { ok: false; reason: "not_found" | "conflict" };

/** draft | collecting | ready -> withdrawn, by the applicant.
 *
 *  From `ready` the application has been paid and not yet filed, so the
 *  promise is a full refund. The pending refunds row (government fee plus
 *  service fee of the captured payment; nothing has been paid out to a
 *  government yet) is inserted in the SAME statement as the transition, so a
 *  withdrawn-and-paid application without a refund cannot exist. The payments
 *  slice picks pending refunds up and settles them with the provider.
 *
 *  The refund is skipped when one already exists (pending or succeeded) for the
 *  payment, and for a zero total, which has nothing to give back. */
export async function withdrawApplication(
  accountId: string,
  applicationId: string,
  reason: string | null,
): Promise<TransitionResult> {
  if (!isUuid(accountId) || !isUuid(applicationId)) return { ok: false, reason: "not_found" };

  const moved = await writeQuery(async (sql) => {
    const rows = (await sql`
      WITH before AS (
        -- FOR UPDATE so from_state is the state actually left, not a snapshot
        -- a concurrent operator move has already made stale.
        SELECT id, state FROM applications
        WHERE id = ${applicationId}::uuid AND account_id = ${accountId}::uuid
        FOR UPDATE
      ),
      moved AS (
        UPDATE applications a
        SET state = 'withdrawn', updated_at = NOW()
        FROM before b
        WHERE a.id = b.id
          AND a.account_id = ${accountId}::uuid
          AND b.state = ANY(${WITHDRAWABLE_STATES}::text[])
        RETURNING a.id, a.reference_code, b.state AS from_state
      ),
      refund AS (
        INSERT INTO refunds (payment_id, amount_minor, currency, reason, state, initiated_by)
        SELECT p.id, p.govt_fee_minor + p.service_fee_minor, p.currency,
               'withdrawn_before_filing', 'pending', ${accountId}::uuid
        FROM payments p JOIN moved m ON m.id = p.application_id
        WHERE m.from_state = 'ready'
          AND p.state = 'captured'
          AND p.govt_fee_minor + p.service_fee_minor > 0
          AND NOT EXISTS (SELECT 1 FROM refunds r
                          WHERE r.payment_id = p.id AND r.state IN ('pending', 'succeeded'))
        RETURNING id, amount_minor, currency
      ),
      ev AS (
        INSERT INTO status_events (
          application_id, kind, from_state, to_state, actor_type, actor_id, summary, detail
        )
        SELECT m.id, 'transition', m.from_state, 'withdrawn', 'applicant', ${accountId}::uuid,
               CASE WHEN EXISTS (SELECT 1 FROM refund) THEN 'You withdrew this application. Refund started'
                    ELSE 'You withdrew this application' END,
               jsonb_strip_nulls(jsonb_build_object(
                 'reason', ${reason}::text,
                 'refundId', (SELECT id FROM refund),
                 'refundAmountMinor', (SELECT amount_minor FROM refund)))
        FROM moved m
        RETURNING id, application_id
      ),
      note AS (
        INSERT INTO outbox (topic, payload, application_id, dedupe_key)
        SELECT 'application.transition',
               jsonb_strip_nulls(jsonb_build_object(
                 'accountId', ${accountId}::uuid, 'applicationId', m.id,
                 'referenceCode', m.reference_code, 'from', m.from_state, 'to', 'withdrawn',
                 'actor', 'applicant', 'refundId', (SELECT id FROM refund))),
               m.id,
               'application.transition:' || m.id::text || ':' || e.id::text
        FROM moved m JOIN ev e ON e.application_id = m.id
      )
      SELECT id FROM moved`) as Row[];
    return rows.length > 0;
  });

  if (!moved) {
    return { ok: false, reason: (await ownsApplication(accountId, applicationId)) ? "conflict" : "not_found" };
  }
  const application = await getApplication(accountId, applicationId);
  return application ? { ok: true, application } : { ok: false, reason: "not_found" };
}

/** blocked -> the state it was blocked from, by the applicant.
 *
 *  The previous state comes from the latest transition INTO blocked, not from a
 *  column: status_events is the truth, and an operator may block from ready,
 *  submitted or in_progress. Returning to the wrong one would either re-queue
 *  an already filed application or skip filing altogether. */
export async function respondToBlock(
  accountId: string,
  applicationId: string,
  message: string | null,
): Promise<TransitionResult> {
  if (!isUuid(accountId) || !isUuid(applicationId)) return { ok: false, reason: "not_found" };

  const moved = await writeQuery(async (sql) => {
    const rows = (await sql`
      WITH blk AS (
        SELECT e.from_state
        FROM status_events e
        JOIN applications a ON a.id = e.application_id
        WHERE e.application_id = ${applicationId}::uuid
          AND a.account_id = ${accountId}::uuid
          AND e.kind = 'transition' AND e.to_state = 'blocked'
        ORDER BY e.id DESC
        LIMIT 1
      ),
      moved AS (
        UPDATE applications a
        SET state = blk.from_state, updated_at = NOW()
        FROM blk
        WHERE a.id = ${applicationId}::uuid
          AND a.account_id = ${accountId}::uuid
          AND a.state = 'blocked'
          AND blk.from_state IS NOT NULL
        RETURNING a.id, a.reference_code, a.state
      ),
      ev AS (
        INSERT INTO status_events (
          application_id, kind, from_state, to_state, actor_type, actor_id, summary, detail
        )
        SELECT m.id, 'transition', 'blocked', m.state, 'applicant', ${accountId}::uuid,
               'You replied to Earth Visa',
               jsonb_strip_nulls(jsonb_build_object('message', ${message}::text))
        FROM moved m
        RETURNING id, application_id
      ),
      note AS (
        INSERT INTO outbox (topic, payload, application_id, dedupe_key)
        SELECT 'application.transition',
               jsonb_strip_nulls(jsonb_build_object(
                 'accountId', ${accountId}::uuid, 'applicationId', m.id,
                 'referenceCode', m.reference_code, 'from', 'blocked', 'to', m.state,
                 'actor', 'applicant', 'message', ${message}::text)),
               m.id,
               'application.transition:' || m.id::text || ':' || e.id::text
        FROM moved m JOIN ev e ON e.application_id = m.id
      )
      SELECT id FROM moved`) as Row[];
    return rows.length > 0;
  });

  if (!moved) {
    return { ok: false, reason: (await ownsApplication(accountId, applicationId)) ? "conflict" : "not_found" };
  }
  const application = await getApplication(accountId, applicationId);
  return application ? { ok: true, application } : { ok: false, reason: "not_found" };
}

// ── Timeline ─────────────────────────────────────────────────────────────────

export interface StatusEventInput {
  kind: "transition" | "note" | "document" | "payment" | "contact" | "system";
  fromState?: ApplicationState | null;
  toState?: ApplicationState | null;
  actorType: "applicant" | "operator" | "system";
  actorId?: string | null;
  summary: string;
  detail?: Record<string, unknown>;
}

/** Appends a non-transition event (a note, a contact attempt, a scanner result).
 *
 *  `status_events` is append-only (a trigger refuses UPDATE). Every transition
 *  in this file writes its own event inside the same statement as the state
 *  change; this export deliberately does not touch `state`, because a function
 *  that could write an event and a state separately is the seam through which
 *  the two drift apart. */
export async function appendStatusEvent(
  applicationId: string,
  event: StatusEventInput,
): Promise<boolean> {
  if (!isUuid(applicationId)) return false;
  if (event.kind === "transition" && !event.toState) {
    throw new FilingStoreUnavailableError("a transition event needs a to_state");
  }

  return writeQuery(async (sql) => {
    const rows = (await sql`
      INSERT INTO status_events (
        application_id, kind, from_state, to_state, actor_type, actor_id,
        summary, detail
      )
      SELECT ${applicationId}::uuid, ${event.kind}, ${event.fromState ?? null},
             ${event.toState ?? null}, ${event.actorType},
             ${event.actorId ?? null}::uuid, ${event.summary},
             ${JSON.stringify(event.detail ?? {})}::jsonb
      WHERE EXISTS (SELECT 1 FROM applications WHERE id = ${applicationId}::uuid)
      RETURNING id`) as Row[];
    return rows.length > 0;
  });
}

// ── Catalog ──────────────────────────────────────────────────────────────────

/** Every corridor Earth Visa can actually file, optionally out of one residence.
 *
 *  Open AND with a published form. `is_open` defaults to false so importing a
 *  corridor never puts it on sale, and an open corridor with no published form
 *  would take a draft and then have no questions to ask. */
export async function openCorridors(residenceIso3: string | null = null): Promise<Corridor[]> {
  const rows = await writeQuery((sql) => sql`
    SELECT id AS corridor_id, residence_iso3, destination_iso3, visa_product_id,
           visa_type, display_name, channel, govt_fee_paid_by, govt_fee_minor,
           service_fee_minor, currency, processing_days_min, processing_days_max,
           processing_days_p50, max_stay_days, validity_days, entries, refusal_rate_bp,
           documents AS corridor_documents, product_kind
    FROM corridors
    WHERE is_open
      AND (${residenceIso3}::text IS NULL OR residence_iso3 = ${residenceIso3}::text)
      AND EXISTS (SELECT 1 FROM form_versions f
                  WHERE f.corridor_id = corridors.id AND f.status = 'published')
    ORDER BY residence_iso3, display_name`);
  return rows.map(rowToCorridor);
}
