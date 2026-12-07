import type { EnquiryState } from "@/lib/enquiries";
import { logAccess, type AccessMeta } from "./access";
import type { Operator } from "./auth";
import { isUuid, opsQuery, type Row } from "./db";

// ─────────────────────────────────────────────────────────────────────────────
// Enquiries, operator side: the queue, the thread, the reply.
//
// The customer-side store (src/lib/enquiries.ts) is scoped by account_id on
// every query. These are not, because an operator reads everyone's; what stands
// in for that scope is the authenticated operator and the access_log row
// written before the thread is returned. Schema: scripts/init-enquiries-db.mjs.
// ─────────────────────────────────────────────────────────────────────────────

export const ENQUIRY_STATES: EnquiryState[] = ["new", "in_progress", "replied", "closed"];

export interface OpsEnquiryMessage {
  id: string;
  author: "applicant" | "operator" | "system";
  body: string;
  at: string;
}

export interface OpsEnquiry {
  id: string;
  referenceCode: string;
  kind: string;
  state: EnquiryState;
  subject: Record<string, unknown>;
  answers?: Record<string, unknown>;
  applicationId: string | null;
  accountId: string;
  accountEmail: string | null;
  messageCount: number;
  lastMessage: OpsEnquiryMessage | null;
  messages?: OpsEnquiryMessage[];
  createdAt: string;
  updatedAt: string;
}

const iso = (v: unknown) => new Date(v as string).toISOString();
const rowToMessage = (m: Row): OpsEnquiryMessage => ({ id: String(m.id), author: m.author, body: m.body, at: iso(m.at) });

function rowToEnquiry(r: Row): OpsEnquiry {
  return {
    id: r.id,
    referenceCode: r.reference_code,
    kind: r.kind,
    state: r.state,
    subject: r.subject ?? {},
    ...(r.answers !== undefined ? { answers: r.answers ?? {} } : {}),
    applicationId: r.application_id ?? null,
    accountId: r.account_id,
    accountEmail: r.account_email ?? null,
    messageCount: Number(r.message_count ?? 0),
    lastMessage: r.last_message ? rowToMessage(r.last_message) : null,
    ...(r.messages !== undefined ? { messages: (r.messages as Row[]).map(rowToMessage) } : {}),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

/** Oldest waiting first for the open states (whose turn it is longest), newest
 *  first otherwise. */
export async function listEnquiriesForOps(op: Operator, states: EnquiryState[], meta: AccessMeta) {
  const rows = await opsQuery((sql) => sql`
    SELECT e.id, e.reference_code, e.kind, e.state, e.subject, e.application_id,
           e.account_id, acc.email AS account_email, e.created_at, e.updated_at,
           (SELECT count(*) FROM enquiry_messages m WHERE m.enquiry_id = e.id) AS message_count,
           (SELECT row_to_json(y) FROM (
              SELECT id, author, body, at FROM enquiry_messages
              WHERE enquiry_id = e.id ORDER BY id DESC LIMIT 1) y) AS last_message
    FROM enquiries e JOIN accounts acc ON acc.id = e.account_id
    WHERE e.state = ANY(${states}::text[])
    ORDER BY CASE WHEN e.state IN ('new', 'in_progress') THEN e.updated_at END ASC NULLS LAST,
             e.updated_at DESC
    LIMIT 200`);
  const list = rows.map(rowToEnquiry);
  await logAccess(
    op,
    list.map((e) => ({ action: "list" as const, subjectAccountId: e.accountId, applicationId: e.applicationId })),
    { ...meta, reason: meta.reason ?? "enquiries" },
  );
  return list;
}

export async function getEnquiryForOps(op: Operator, enquiryId: string, meta: AccessMeta) {
  if (!isUuid(enquiryId)) return null;
  const [row] = await opsQuery((sql) => sql`
    SELECT e.id, e.reference_code, e.kind, e.state, e.subject, e.answers, e.application_id,
           e.account_id, acc.email AS account_email, e.created_at, e.updated_at,
           COALESCE((SELECT json_agg(x ORDER BY x.id) FROM (
              SELECT id, author, body, at FROM enquiry_messages WHERE enquiry_id = e.id) x),
             '[]'::json) AS messages,
           (SELECT count(*) FROM enquiry_messages m WHERE m.enquiry_id = e.id) AS message_count,
           (SELECT row_to_json(y) FROM (
              SELECT id, author, body, at FROM enquiry_messages
              WHERE enquiry_id = e.id ORDER BY id DESC LIMIT 1) y) AS last_message
    FROM enquiries e JOIN accounts acc ON acc.id = e.account_id
    WHERE e.id = ${enquiryId}::uuid`);
  if (!row) return null;
  await logAccess(
    op,
    [{ action: "read", subjectAccountId: row.account_id, applicationId: row.application_id ?? null }],
    { ...meta, reason: `enquiry:${enquiryId}` },
  );
  return rowToEnquiry(row);
}

export const MAX_REPLY_CHARS = 4000;

/** Appends the operator's reply and hands the turn to the person (`replied`),
 *  or settles the thread (`closed`). One statement: message, state and the
 *  `enquiry.replied` outbox row all land or none do.
 *
 *  Closing without a message is allowed and announces nothing: there is no
 *  reply to tell anyone about. */
export async function replyToEnquiry(
  op: Operator,
  enquiryId: string,
  input: { body: string; close: boolean },
): Promise<"ok" | "not_found"> {
  if (!isUuid(enquiryId)) return "not_found";
  const body = input.body.trim();
  const next: EnquiryState = input.close ? "closed" : "replied";
  const rows = await opsQuery((sql) => sql`
    WITH target AS (
      SELECT id, account_id, reference_code FROM enquiries WHERE id = ${enquiryId}::uuid
    ),
    msg AS (
      INSERT INTO enquiry_messages (enquiry_id, author, body)
      SELECT id, 'operator', ${body}::text FROM target WHERE ${body}::text <> ''
      RETURNING id, enquiry_id
    ),
    moved AS (
      UPDATE enquiries e SET state = ${next}, updated_at = NOW()
      FROM target t WHERE e.id = t.id
      RETURNING e.id
    ),
    note AS (
      INSERT INTO outbox (topic, payload, dedupe_key)
      SELECT 'enquiry.replied',
             jsonb_build_object('accountId', t.account_id, 'enquiryId', t.id,
                                'referenceCode', t.reference_code, 'messageId', m.id::text,
                                'state', ${next}::text, 'operatorId', ${op.id}::text),
             'enquiry.replied:' || m.id::text
      FROM target t JOIN msg m ON m.enquiry_id = t.id
    )
    SELECT id FROM moved`);
  return rows.length ? "ok" : "not_found";
}
