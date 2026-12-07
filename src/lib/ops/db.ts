import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";

// ─────────────────────────────────────────────────────────────────────────────
// The ops console's database handle.
//
// Same rules as src/lib/filing/store.ts (read its header): every state change
// is ONE conditional statement carrying the expected state, multi-table writes
// are data-modifying CTEs rather than BEGIN/COMMIT (makeSql checks out a
// connection per call, so a transaction issued through it guarantees nothing),
// and nothing reads then writes. What differs is authorization: customer
// queries are scoped by account_id; ops queries are scoped by an authenticated
// operator, and every read of applicant data appends to access_log BEFORE the
// data leaves this module.
// ─────────────────────────────────────────────────────────────────────────────

export class OpsUnavailableError extends Error {}

let sqlClient: Sql | null = null;

export function opsDb(): Sql {
  if (!isDatabaseConfigured()) throw new OpsUnavailableError("Database is not configured");
  if (!sqlClient) sqlClient = makeSql();
  return sqlClient;
}

/** Any database failure becomes OpsUnavailableError, which routes turn into a
 *  503. A raw pg error reaching a route would otherwise surface as a 500 with
 *  a stack trace, and the console cannot tell "try again" from "bug". */
export async function opsQuery<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await fn(opsDb());
  } catch (err) {
    if (err instanceof OpsUnavailableError) throw err;
    console.error("[ops] store call failed", err);
    throw new OpsUnavailableError(err instanceof Error ? err.message : "ops store call failed");
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
