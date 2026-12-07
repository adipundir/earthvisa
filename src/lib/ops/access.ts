import { clientIp } from "@/lib/client-ip";
import type { Operator } from "./auth";
import { opsQuery } from "./db";

// ─────────────────────────────────────────────────────────────────────────────
// access_log writer.
//
// "Who looked at this passport" is the question a DPDP inquiry asks, and it
// cannot be answered retrospectively. So the rule in this module's callers is
// LOG FIRST: the access_log insert happens, and must succeed, before applicant
// data is returned to a route or rendered by a page. A failed insert throws
// (OpsUnavailableError -> 503) and the read does not happen. Logging after the
// fact, best effort, would be missing exactly the entries that matter.
// ─────────────────────────────────────────────────────────────────────────────

export type AccessAction = "list" | "read" | "download";

export interface AccessEntry {
  action: AccessAction;
  applicationId?: string | null;
  subjectAccountId?: string | null;
  documentId?: string | null;
}

export interface AccessMeta {
  ip: string | null;
  userAgent: string | null;
  /** Free text, e.g. "enquiry:<id>" or the list filter. */
  reason?: string | null;
}

export function accessMeta(req: Request, reason?: string): AccessMeta {
  return {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
    reason: reason ?? null,
  };
}

/** One INSERT for any number of rows: a queue page listing fifty travellers
 *  writes fifty rows, one per person whose name was shown, in one round trip. */
export async function logAccess(op: Operator, entries: AccessEntry[], meta: AccessMeta): Promise<void> {
  if (!entries.length) return;
  const rows = entries.map((e) => ({
    action: e.action,
    application_id: e.applicationId ?? null,
    subject_account_id: e.subjectAccountId ?? null,
    document_id: e.documentId ?? null,
  }));
  await opsQuery((sql) => sql`
    INSERT INTO access_log
      (operator_id, subject_account_id, application_id, document_id, action, reason, ip, user_agent)
    SELECT ${op.id}::uuid, x.subject_account_id, x.application_id, x.document_id, x.action,
           ${meta.reason?.slice(0, 300) ?? null}, ${meta.ip}, ${meta.userAgent}
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS x(action text, application_id uuid, subject_account_id uuid, document_id uuid)`);
}
