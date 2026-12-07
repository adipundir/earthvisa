import { randomUUID } from "node:crypto";
import { Client } from "pg";

// Shared plumbing for the filing tests: a real Postgres (TEST_DATABASE_URL,
// migrated with scripts/migrate.mjs), real route handlers called with real
// Request objects, and the local storage driver.
//
// Importing this module configures the environment, so it must be imported
// before any module that reads it at load time (the storage driver's root).

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
export const SKIP_REASON = TEST_DATABASE_URL
  ? false
  : "TEST_DATABASE_URL is not set (point it at a migrated Postgres, e.g. postgres://postgres:postgres@localhost:55432/ev_filing)";

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.STORAGE_DRIVER = "local";
  process.env.STORAGE_LOCAL_SECRET = "filing-tests-local-storage-secret";
}

export const ORIGIN = "http://localhost:3101";

let client: Client | null = null;

/** A direct connection for fixtures and assertions the API does not expose. */
export async function db(): Promise<Client> {
  if (!client) {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
  }
  return client;
}

export async function closeDb(): Promise<void> {
  await client?.end();
  client = null;
}

/** A fresh account with a live session. */
export async function newAccount(): Promise<{ id: string; token: string }> {
  const { createSession } = await import("../../src/lib/auth/store");
  const c = await db();
  const { rows } = await c.query<{ id: string }>(
    "INSERT INTO accounts (email) VALUES ($1) RETURNING id",
    [`filing-test-${randomUUID()}@example.com`],
  );
  const id = rows[0].id;
  return { id, token: await createSession(id) };
}

export interface CorridorFixture {
  id: string;
  residenceIso3: string;
  destinationIso3: string;
  visaProductId: string;
  govtFeeMinor: number;
  serviceFeeMinor: number;
}

/** A corridor with the universal e-visa form published (unless `form: false`). */
export async function newCorridor(
  opts: { open?: boolean; form?: boolean; destinationIso3?: string; documents?: { kind: string; label: string; required: boolean; help: string | null }[] } = {},
): Promise<CorridorFixture> {
  const { buildEvisaForm } = await import("../../scripts/filing/evisa-form.mjs");
  const { BASE_DOCUMENTS } = await import("../../scripts/filing/derive-corridors.mjs");
  const c = await db();
  const destinationIso3 = opts.destinationIso3 ?? "VNM";
  const visaProductId = `test-${randomUUID()}`;
  const documents = opts.documents ?? BASE_DOCUMENTS;
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO corridors (residence_iso3, destination_iso3, visa_product_id, visa_type, display_name,
       channel, govt_fee_minor, service_fee_minor, currency, govt_fee_paid_by, processing_days_min,
       processing_days_max, processing_days_p50, max_stay_days, validity_days, entries, documents, is_open)
     VALUES ('IND', $1, $2, 'E-Visa', 'Test e-Visa, 90 days, single entry', 'e_visa', 233000, 99900, 'INR',
       'earthvisa', 3, 5, 4, 90, 90, 'single', $3::jsonb, $4) RETURNING id`,
    [destinationIso3, visaProductId, JSON.stringify(documents), opts.open ?? true],
  );
  const id = rows[0].id;
  if (opts.form !== false) {
    const { jsonSchema, uiSchema } = buildEvisaForm({
      destination_name: "Vietnam",
      display_name: "Test e-Visa",
      visa_product_id: visaProductId,
      max_stay_days: 90,
      documents,
    });
    await c.query(
      `INSERT INTO form_versions (corridor_id, version, status, json_schema, ui_schema, checksum, published_at)
       VALUES ($1, 1, 'published', $2::jsonb, $3::jsonb, $4, NOW())`,
      [id, JSON.stringify(jsonSchema), JSON.stringify(uiSchema), randomUUID()],
    );
  }
  return { id, residenceIso3: "IND", destinationIso3, visaProductId, govtFeeMinor: 233000, serviceFeeMinor: 99900 };
}

// `Promise<never>` so a handler typed for any params shape ({id}, {id, docId})
// is assignable; the params actually passed are whatever the test supplies.
type Handler = (req: Request, ctx: { params: Promise<never> }) => Promise<Response>;

/** Calls a route handler the way Next does: a real Request, params as a promise. */
export async function call(
  handler: Handler | ((req: Request) => Promise<Response>),
  opts: {
    method?: string;
    path?: string;
    token?: string;
    body?: unknown;
    rawBody?: BodyInit;
    params?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; headers: Headers; json: any; res: Response }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let body: BodyInit | undefined = opts.rawBody;
  if (opts.body !== undefined) {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(opts.body);
  }
  const req = new Request(`${ORIGIN}${opts.path ?? "/api/test"}`, { method: opts.method ?? "GET", headers, body });
  const res = await (handler as Handler)(req, { params: Promise.resolve(opts.params ?? {}) as Promise<never> });
  const text = res.status === 204 ? "" : await res.clone().text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, res };
}

/** Bytes whose magic number says `type`, padded to `size`. */
export function fileBytes(type: "image/png" | "image/jpeg" | "application/pdf", size: number): Uint8Array {
  const magic =
    type === "image/png"
      ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      : type === "image/jpeg"
        ? [0xff, 0xd8, 0xff, 0xe0]
        : [0x25, 0x50, 0x44, 0x46, 0x2d];
  const out = new Uint8Array(size);
  out.set(magic);
  return out;
}

/** A complete set of answers for the universal form, minus documents. */
export function completeAnswers() {
  return {
    travel: { arrival_date: "2027-03-01", departure_date: "2027-03-10", purpose: "tourism" },
    stay: { type: "hotel", name: "Hotel Saigon", address: "1 Le Loi Street", city: "Ho Chi Minh City" },
    applicant: {
      surname: "PUNDIR",
      given_names: "ADITYA",
      sex: "M",
      date_of_birth: "1995-04-02",
      place_of_birth: "DELHI",
      nationality_iso3: "IND",
      passport_number: "Z1234567",
      passport_issue_date: "2020-01-01",
      passport_expiry_date: "2030-01-01",
    },
    contact: { email: "a@example.com", phone_e164: "+919876543210" },
  };
}
