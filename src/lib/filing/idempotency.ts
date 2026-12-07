import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { isDatabaseConfigured, makeSql, type Sql } from "@/lib/db";
import { FilingStoreUnavailableError, isUuid } from "@/lib/filing/store";

// `Idempotency-Key` for the POSTs that create things (contract section 0).
//
// The client is a phone on a mobile network: a request that times out has very
// often already succeeded, and without this the retry creates a second
// application (or a second checkout). Same key + same account + same endpoint
// within 24 h returns the first response.
//
// Claiming the key is ONE statement: insert, or take over a row whose 24 h has
// expired. Whoever gets a row back owns the key and runs the handler; everyone
// else reads what the owner stored. A key replayed with a DIFFERENT body is a
// bug or an attack, not a retry, and is refused instead of served the first
// call's answer.
//
// Only definitive answers are stored (2xx and 4xx). A 5xx releases the key, so
// the retry the client is told to make can actually run.

let sqlClient: Sql | null = null;
function db(): Sql {
  if (!isDatabaseConfigured()) throw new FilingStoreUnavailableError("Database is not configured");
  return (sqlClient ??= makeSql());
}

/** Runs `handler` at most once per (account, endpoint, Idempotency-Key). No
 *  header = no idempotency, the handler simply runs. */
export async function withIdempotency(
  req: Request,
  accountId: string,
  endpoint: string,
  body: unknown,
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key) return handler();
  const noStore = { "cache-control": "no-store" };
  if (!isUuid(key)) {
    return NextResponse.json(
      { error: "Idempotency-Key must be a UUID.", code: "bad_request" },
      { status: 400, headers: noStore },
    );
  }
  const hash = createHash("sha256").update(JSON.stringify(body ?? null)).digest();

  let claimed: boolean;
  try {
    const rows = await db()`
      INSERT INTO idempotency_keys (account_id, endpoint, key, request_hash)
      VALUES (${accountId}::uuid, ${endpoint}, ${key}, ${hash})
      ON CONFLICT (account_id, endpoint, key) DO UPDATE
        SET request_hash = EXCLUDED.request_hash, state = 'in_flight',
            response_status = NULL, response_body = NULL, completed_at = NULL,
            created_at = NOW(), expires_at = NOW() + INTERVAL '24 hours'
        WHERE idempotency_keys.expires_at < NOW()
      RETURNING key`;
    claimed = rows.length > 0;
  } catch (err) {
    throw new FilingStoreUnavailableError(err instanceof Error ? err.message : "idempotency failed");
  }

  if (!claimed) {
    const rows = await db()`
      SELECT request_hash, state, response_status, response_body FROM idempotency_keys
      WHERE account_id = ${accountId}::uuid AND endpoint = ${endpoint} AND key = ${key}`;
    const prior = rows[0];
    if (!prior || prior.state !== "done") {
      // In flight (or released a moment ago): the first request is still
      // running. Retry advice, not a second execution.
      return NextResponse.json(
        { error: "That request is still being processed. Please try again shortly.", code: "unavailable" },
        { status: 503, headers: { ...noStore, "retry-after": "2" } },
      );
    }
    if (!hash.equals(prior.request_hash as Buffer)) {
      return NextResponse.json(
        { error: "This Idempotency-Key was already used for a different request.", code: "bad_request" },
        { status: 400, headers: noStore },
      );
    }
    return NextResponse.json(prior.response_body, {
      status: Number(prior.response_status),
      headers: noStore,
    });
  }

  const release = () =>
    db()`DELETE FROM idempotency_keys
         WHERE account_id = ${accountId}::uuid AND endpoint = ${endpoint} AND key = ${key}
           AND state = 'in_flight'`.catch(() => []);

  let response: NextResponse;
  try {
    response = await handler();
  } catch (err) {
    await release();
    throw err;
  }
  if (response.status >= 500) {
    await release();
    return response;
  }
  const stored = await response.clone().json().catch(() => null);
  await db()`
    UPDATE idempotency_keys
    SET state = 'done', response_status = ${response.status},
        response_body = ${JSON.stringify(stored)}::jsonb, completed_at = NOW()
    WHERE account_id = ${accountId}::uuid AND endpoint = ${endpoint} AND key = ${key}`.catch(release);
  return response;
}
