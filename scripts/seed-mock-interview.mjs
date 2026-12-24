// Seeds the US visa mock interview product (src/lib/filing/mock-interview.mjs):
// one corridor, IND -> USA, product_kind 'mock_interview', and its published
// booking form. Idempotent and safe to re-run; deploy runs it after
// seed-corridors.mjs.
//
//   node scripts/seed-mock-interview.mjs --dry-run   # no database, prints the form
//   node scripts/seed-mock-interview.mjs
//
// Opened on first insert. A re-run never re-opens it (closing it from ops
// sticks) and never re-prices it while open, the same rule as the other seeds.
// Only apps that ask for ?kinds=all see it in GET /api/corridors, so builds
// that predate mock interviews never show it as a visa.

import { createHash } from "node:crypto";
import { MOCK_INTERVIEW as P, MOCK_INTERVIEW_JOURNEY, buildMockInterviewForm } from "../src/lib/filing/mock-interview.mjs";

const DRY_RUN = process.argv.includes("--dry-run");

const { jsonSchema, uiSchema } = buildMockInterviewForm();
const checksum = createHash("sha256").update(JSON.stringify(jsonSchema) + JSON.stringify(uiSchema)).digest("hex");
const source = { product: "mock_interview", minutes: P.minutes, journey: MOCK_INTERVIEW_JOURNEY.map((s) => s.title) };

if (DRY_RUN) {
  console.log(JSON.stringify({ corridor: P, checksum, uiSchema }, null, 2));
  process.exit(0);
}

const { connect } = await import("./lib/db.mjs");
const [sql, close] = await connect();

const [corridor] = await sql`
  INSERT INTO corridors
    (residence_iso3, destination_iso3, visa_product_id, visa_type, display_name,
     channel, product_kind, govt_fee_minor, service_fee_minor, currency, govt_fee_paid_by,
     processing_days_min, processing_days_max, processing_days_p50, documents, source,
     is_open, closed_reason)
  VALUES
    (${P.residence_iso3}, ${P.destination_iso3}, ${P.visa_product_id}, ${P.visa_type},
     ${P.display_name}, ${P.channel}, ${P.product_kind}, ${P.govt_fee_minor},
     ${P.service_fee_minor}, ${P.currency}, ${P.govt_fee_paid_by},
     1, 3, 2, '[]'::jsonb, ${JSON.stringify(source)}::jsonb, TRUE, NULL)
  ON CONFLICT (residence_iso3, destination_iso3, visa_product_id) DO UPDATE SET
    visa_type    = EXCLUDED.visa_type,
    display_name = EXCLUDED.display_name,
    channel      = EXCLUDED.channel,
    product_kind = EXCLUDED.product_kind,
    documents    = EXCLUDED.documents,
    source       = EXCLUDED.source,
    processing_days_min = EXCLUDED.processing_days_min,
    processing_days_max = EXCLUDED.processing_days_max,
    processing_days_p50 = EXCLUDED.processing_days_p50,
    govt_fee_paid_by = EXCLUDED.govt_fee_paid_by,
    govt_fee_minor = CASE WHEN corridors.is_open THEN corridors.govt_fee_minor
                          ELSE EXCLUDED.govt_fee_minor END,
    service_fee_minor = CASE WHEN corridors.is_open THEN corridors.service_fee_minor
                             ELSE EXCLUDED.service_fee_minor END,
    updated_at   = NOW()
  RETURNING id, is_open, service_fee_minor`;

// Published forms are immutable: a change is a new version and the old one is
// retired, so a booking keeps the questions it started with.
const [same] = await sql`
  SELECT version FROM form_versions
  WHERE corridor_id = ${corridor.id} AND checksum = ${checksum} AND status = 'published'`;
if (same) {
  console.log(`mock interview form v${same.version} already current`);
} else {
  const [{ next }] = await sql`
    SELECT COALESCE(MAX(version), 0) + 1 AS next FROM form_versions WHERE corridor_id = ${corridor.id}`;
  await sql`BEGIN`;
  try {
    await sql`
      UPDATE form_versions SET status = 'retired', retired_at = NOW()
      WHERE corridor_id = ${corridor.id} AND status = 'published'`;
    await sql`
      INSERT INTO form_versions
        (corridor_id, version, status, json_schema, ui_schema, checksum, notes, published_at)
      VALUES (${corridor.id}, ${next}, 'published', ${JSON.stringify(jsonSchema)}::jsonb,
              ${JSON.stringify(uiSchema)}::jsonb, ${checksum},
              'US visa mock interview booking form (src/lib/filing/mock-interview.mjs)', NOW())`;
    await sql`COMMIT`;
  } catch (err) {
    await sql`ROLLBACK`;
    await close();
    throw err;
  }
  console.log(`mock interview form v${next} published`);
}

console.log(`mock interview corridor ${corridor.id} ${corridor.is_open ? "OPEN" : "closed"}, Rs ${Number(corridor.service_fee_minor) / 100}`);
await close();
