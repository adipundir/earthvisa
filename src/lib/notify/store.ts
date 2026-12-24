import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import type { ApnsEnvironment, PushDevice } from "@/lib/notify/apns";

// Devices and the outbox sender's queries.
//
// Same rules as the filing store: every write is one conditional statement,
// and every applicant-data read is scoped by account_id taken from the outbox
// payload (which the writing slice took from the authenticated row). Operator
// notifications (enquiry.created / enquiry.message) are the exception: they
// go to Earth Visa's own inbox and name only a reference code.

export class NotifyStoreUnavailableError extends Error {}

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new NotifyStoreUnavailableError("Database is not configured");
  sqlClient ??= makeSql();
  return sqlClient;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

async function query<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await fn(db());
  } catch (err) {
    if (err instanceof NotifyStoreUnavailableError) throw err;
    throw new NotifyStoreUnavailableError(err instanceof Error ? err.message : "database query failed");
  }
}

// ── Devices ──────────────────────────────────────────────────────────────────

/** Registers (or moves, or refreshes) a device. A token held by another
 *  account moves to this one: the phone belongs to whoever signed in last. */
export async function registerDevice(
  accountId: string,
  device: PushDevice & { platform: "ios" },
): Promise<void> {
  await query(
    (sql) => sql`
      INSERT INTO devices (token, account_id, platform, environment, bundle_id)
      VALUES (${device.token}, ${accountId}::uuid, ${device.platform}, ${device.environment}, ${device.bundleId})
      ON CONFLICT (token) DO UPDATE SET
        account_id = EXCLUDED.account_id,
        platform = EXCLUDED.platform,
        environment = EXCLUDED.environment,
        bundle_id = EXCLUDED.bundle_id,
        last_seen_at = NOW()`,
  );
}

/** Deletes a device only if it belongs to the account. False = not yours or
 *  not there, which the route reports as 404 either way. */
export async function deleteDevice(accountId: string, token: string): Promise<boolean> {
  return query(async (sql) => {
    const rows = await sql`
      DELETE FROM devices WHERE token = ${token} AND account_id = ${accountId}::uuid RETURNING token`;
    return rows.length > 0;
  });
}

export async function devicesFor(accountId: string): Promise<PushDevice[]> {
  return query(async (sql) => {
    const rows = await sql`
      SELECT token, environment, bundle_id FROM devices WHERE account_id = ${accountId}::uuid`;
    return rows.map((r) => ({
      token: r.token as string,
      environment: r.environment as ApnsEnvironment,
      bundleId: r.bundle_id as string,
    }));
  });
}

/** APNs said this token is dead. Scoped by account too, so a token that
 *  moved to another account between send and answer is left alone. */
export async function forgetDevice(accountId: string, token: string): Promise<void> {
  await query((sql) => sql`DELETE FROM devices WHERE token = ${token} AND account_id = ${accountId}::uuid`);
}

// ── Outbox ───────────────────────────────────────────────────────────────────

export interface OutboxRow {
  id: number;
  topic: string;
  payload: Record<string, unknown>;
  applicationId: string | null;
  attempts: number;
}

/** How long a claimed row is invisible to other workers. Longer than one
 *  batch can take (every send has a 10 s timeout), so a row is never sent
 *  twice by overlapping workers; short enough that a crashed worker's rows
 *  come back quickly. */
const LOCK_SECONDS = 120;
/** After this many failed attempts a row is left for a human (last_error
 *  says why). Backoff doubles from one minute, so ten attempts span hours. */
export const MAX_OUTBOX_ATTEMPTS = 10;

/** Claims up to `limit` due rows of the given topics.
 *
 *  ONE statement: the inner SELECT takes row locks with SKIP LOCKED, so
 *  concurrent workers (cron and an after() kick) each get different rows, and
 *  the UPDATE sets locked_until so the claim outlives the statement. */
export async function claimOutbox(limit: number, topics: string[]): Promise<OutboxRow[]> {
  return query(async (sql) => {
    const rows = await sql`
      UPDATE outbox SET
        locked_until = NOW() + make_interval(secs => ${LOCK_SECONDS}::int),
        attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM outbox
        WHERE published_at IS NULL
          AND available_at <= NOW()
          AND (locked_until IS NULL OR locked_until < NOW())
          AND attempts < ${MAX_OUTBOX_ATTEMPTS}::int
          AND topic = ANY(${topics}::text[])
        ORDER BY available_at, id
        LIMIT ${limit}::int
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, topic, payload, application_id, attempts`;
    return rows.map((r) => ({
      id: Number(r.id),
      topic: r.topic,
      payload: r.payload ?? {},
      applicationId: r.application_id ?? null,
      attempts: Number(r.attempts),
    }));
  });
}

/** Done. `note` records anything skipped (no devices, push failed) without
 *  making the row retry. */
export async function markPublished(id: number, note: string | null): Promise<void> {
  await query(
    (sql) => sql`
      UPDATE outbox SET published_at = NOW(), locked_until = NULL, last_error = ${note}
      WHERE id = ${id} AND published_at IS NULL`,
  );
}

/** Failed; due again after an exponential backoff capped at six hours. */
export async function markFailed(id: number, error: string): Promise<void> {
  await query(
    (sql) => sql`
      UPDATE outbox SET
        locked_until = NULL,
        last_error = ${error.slice(0, 500)},
        available_at = NOW() + LEAST(INTERVAL '6 hours', INTERVAL '1 minute' * power(2, attempts - 1))
      WHERE id = ${id} AND published_at IS NULL`,
  );
}

// ── Context for rendering ────────────────────────────────────────────────────

export interface Recipient {
  /** Present only when verified: unverified addresses are never mailed. */
  email: string | null;
}

export interface ApplicationContext extends Recipient {
  id: string;
  referenceCode: string;
  state: string;
  destinationIso3: string;
  corridorName: string;
  /** 'visa' or 'mock_interview': the copy is worded by it. */
  productKind: "visa" | "mock_interview";
}

export async function applicationContext(
  accountId: string,
  applicationId: string,
): Promise<ApplicationContext | null> {
  return query(async (sql) => {
    const rows = await sql`
      SELECT a.id, a.reference_code, a.state, c.destination_iso3, c.display_name, c.product_kind,
             CASE WHEN acc.email_verified THEN acc.email END AS email
      FROM applications a
      JOIN corridors c ON c.id = a.corridor_id
      JOIN accounts acc ON acc.id = a.account_id
      WHERE a.id = ${applicationId}::uuid AND a.account_id = ${accountId}::uuid`;
    const r: Row | undefined = rows[0];
    return r
      ? {
          id: r.id,
          referenceCode: r.reference_code,
          state: r.state,
          destinationIso3: String(r.destination_iso3).trim(),
          corridorName: r.display_name,
          productKind: r.product_kind === "mock_interview" ? "mock_interview" : "visa",
          email: r.email ?? null,
        }
      : null;
  });
}

export interface EnquiryContext extends Recipient {
  id: string;
  referenceCode: string;
  kind: string;
}

/** `accountId` null = an operator notification; see the header. */
export async function enquiryContext(
  accountId: string | null,
  enquiryId: string,
): Promise<EnquiryContext | null> {
  return query(async (sql) => {
    const rows = await sql`
      SELECT e.id, e.reference_code, e.kind,
             CASE WHEN acc.email_verified THEN acc.email END AS email
      FROM enquiries e JOIN accounts acc ON acc.id = e.account_id
      WHERE e.id = ${enquiryId}::uuid
        AND (${accountId}::uuid IS NULL OR e.account_id = ${accountId}::uuid)`;
    const r: Row | undefined = rows[0];
    return r ? { id: r.id, referenceCode: r.reference_code, kind: r.kind, email: r.email ?? null } : null;
  });
}
