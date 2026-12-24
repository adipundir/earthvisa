// Seeds the online-visa corridor catalog for one residence (IND at launch) and
// publishes the universal e-visa form on each. Idempotent: safe to re-run.
//
//   node scripts/seed-corridors.mjs --dry-run          # no database: derive and print
//   node scripts/seed-corridors.mjs --dry-run --json   # the derived rows as JSON
//   node scripts/seed-corridors.mjs                    # write
//   node scripts/seed-corridors.mjs --reprice          # also re-price OPEN corridors
//   node scripts/seed-corridors.mjs --sync-open        # apply the config's open/closed to existing rows
//
// Derivation (what comes from where) is in scripts/filing/derive-corridors.mjs;
// business choices (which corridors open, Earth Visa's fee per channel) are in
// scripts/filing/launch-corridors.json; the form is scripts/filing/evisa-form.mjs.
//
// Requires scripts/init-filing-db.mjs to have run; this script creates no
// tables (a CREATE here could win the race against the real schema).
//
// MONEY AND OPENNESS ARE NOT MOVED BY A RE-RUN. A new corridor gets its price
// and open state from the derivation. An existing OPEN corridor keeps its price
// unless --reprice is passed, and an existing corridor keeps its open state
// unless --sync-open is passed: a seed script that re-prices live corridors or
// re-opens one an operator closed is a seed script that moves money by being
// run twice. Closed corridors are always re-priced, since nobody can buy them.
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { deriveCorridors } from "./filing/derive-corridors.mjs";
import { buildEvisaForm } from "./filing/evisa-form.mjs";
import { visaSpec } from "../src/lib/filing/visa-specs.mjs";

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const JSON_OUT = args.has("--json");
const REPRICE = args.has("--reprice");
const SYNC_OPEN = args.has("--sync-open");

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const config = readJson("./filing/launch-corridors.json");
const { corridors, skipped } = deriveCorridors({
  dataset: readJson("../src/data/dataset.json"),
  fees: readJson("../src/data/visa-fees.json"),
  fx: readJson("../src/data/fx-rates.json"),
  config,
  vfsFor: (dest) => {
    const url = new URL(`../data/vfs/${config.residence.toLowerCase()}-${dest.toLowerCase()}.json`, import.meta.url);
    return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : null;
  },
});

const rupees = (minor) => `Rs ${(minor / 100).toLocaleString("en-IN")}`;

function printSummary() {
  const rows = corridors.map((c) => ({
    status: c.is_open ? "OPEN" : "closed",
    corridor: `${c.residence_iso3}>${c.destination_iso3}`,
    product: c.visa_product_id,
    govt: c.source.govtFee.unknown ? "-" : rupees(c.govt_fee_minor),
    service: rupees(c.service_fee_minor),
    total: c.source.govtFee.unknown ? "-" : rupees(c.govt_fee_minor + c.service_fee_minor),
    days: c.processing_days_p50 ?? "-",
    docs: c.documents.length,
    reason: c.closed_reason ?? "",
  }));
  const cols = Object.keys(rows[0] ?? {});
  const width = Object.fromEntries(cols.map((k) => [k, Math.max(k.length, ...rows.map((r) => String(r[k]).length))]));
  const line = (r) => cols.map((k) => String(r[k]).padEnd(k === "reason" ? 0 : width[k])).join("  ");
  console.log(line(Object.fromEntries(cols.map((k) => [k, k]))));
  for (const r of rows) console.log(line(r).slice(0, 220));
  const open = corridors.filter((c) => c.is_open).length;
  console.log(`\n${corridors.length} corridors derived for residence ${config.residence}: ${open} open, ${corridors.length - open} closed`);
  if (skipped.length) {
    console.log(`${skipped.length} destinations skipped: ${skipped.map((s) => `${s.dest} (${s.reason})`).join(", ")}`);
  }
}

if (DRY_RUN) {
  // No process.exit here: it can cut off a large JSON write to a pipe.
  if (JSON_OUT) process.stdout.write(JSON.stringify({ corridors, skipped }, null, 2));
  else {
    printSummary();
    console.log("dry run: nothing written");
  }
} else {
  await seed();
}

async function seed() {
  // Imported here so a dry run needs neither pg nor a DATABASE_URL.
  const { connect } = await import("./lib/db.mjs");
  const [sql, close] = await connect();

  const [present] = await sql`
    SELECT to_regclass('public.corridors') IS NOT NULL AS corridors,
           to_regclass('public.form_versions') IS NOT NULL AS form_versions`;
  if (!present.corridors || !present.form_versions) {
    console.error("corridors / form_versions do not exist. Run: node scripts/init-filing-db.mjs");
    await close();
    process.exit(1);
  }

  // A product that does not exist on the portal is closed, and a corrected
  // product's government fee is rewritten, on every run: neither may wait for
  // --sync-open / --reprice, which would touch every other corridor too.
  const forcedClosed = (c) => Boolean(config.closedProducts?.[c.visa_product_id]);
  const forcedPrice = (c) => Boolean(config.productFixes?.[c.visa_product_id]?.fee);

  let published = 0;
  for (const c of corridors) {
    const hasBusinessVisa = corridors.some(
      (o) => o.destination_iso3 === c.destination_iso3 && o.is_open && /-biz-/.test(o.visa_product_id));
    const spec = visaSpec(c.destination_iso3, c.visa_product_id);
    const { jsonSchema, uiSchema } = buildEvisaForm(c, { hasBusinessVisa, spec });
    const checksum = createHash("sha256").update(JSON.stringify(jsonSchema) + JSON.stringify(uiSchema)).digest("hex");

    // One Client, one connection (scripts/lib/db.mjs), so BEGIN/COMMIT here are
    // real: the corridor and its published form land together or not at all.
    await sql`BEGIN`;
    try {
      const [row] = await sql`
        INSERT INTO corridors (
          residence_iso3, destination_iso3, visa_product_id, visa_type, display_name, channel,
          govt_fee_minor, service_fee_minor, currency, govt_fee_paid_by,
          processing_days_min, processing_days_max, processing_days_p50,
          max_stay_days, validity_days, entries, documents, source, is_open, closed_reason
        ) VALUES (
          ${c.residence_iso3}, ${c.destination_iso3}, ${c.visa_product_id}, ${c.visa_type},
          ${c.display_name}, ${c.channel}, ${c.govt_fee_minor}, ${c.service_fee_minor},
          ${c.currency}, ${c.govt_fee_paid_by}, ${c.processing_days_min}, ${c.processing_days_max},
          ${c.processing_days_p50}, ${c.max_stay_days}, ${c.validity_days}, ${c.entries},
          ${JSON.stringify(c.documents)}::jsonb, ${JSON.stringify(c.source)}::jsonb,
          ${c.is_open}, ${c.closed_reason}
        )
        ON CONFLICT (residence_iso3, destination_iso3, visa_product_id) DO UPDATE SET
          visa_type = EXCLUDED.visa_type,
          display_name = EXCLUDED.display_name,
          channel = EXCLUDED.channel,
          processing_days_min = EXCLUDED.processing_days_min,
          processing_days_max = EXCLUDED.processing_days_max,
          processing_days_p50 = EXCLUDED.processing_days_p50,
          max_stay_days = EXCLUDED.max_stay_days,
          validity_days = EXCLUDED.validity_days,
          entries = EXCLUDED.entries,
          documents = EXCLUDED.documents,
          source = EXCLUDED.source,
          govt_fee_paid_by = EXCLUDED.govt_fee_paid_by,
          govt_fee_minor = CASE WHEN corridors.is_open AND NOT ${REPRICE || forcedPrice(c)}::boolean
                                THEN corridors.govt_fee_minor ELSE EXCLUDED.govt_fee_minor END,
          service_fee_minor = CASE WHEN corridors.is_open AND NOT ${REPRICE}::boolean
                                   THEN corridors.service_fee_minor ELSE EXCLUDED.service_fee_minor END,
          is_open = CASE WHEN ${SYNC_OPEN || forcedClosed(c)}::boolean THEN EXCLUDED.is_open ELSE corridors.is_open END,
          closed_reason = CASE WHEN ${SYNC_OPEN || forcedClosed(c)}::boolean THEN EXCLUDED.closed_reason
                               ELSE corridors.closed_reason END,
          updated_at = NOW()
        RETURNING id, is_open`;

      // Published forms are immutable: a change is a new version and the old
      // one is retired, so an application keeps the questions it started with.
      const [current] = await sql`
        SELECT version FROM form_versions
        WHERE corridor_id = ${row.id} AND status = 'published' AND checksum = ${checksum}`;
      if (!current) {
        const [{ next }] = await sql`
          SELECT COALESCE(MAX(version), 0) + 1 AS next FROM form_versions WHERE corridor_id = ${row.id}`;
        await sql`
          UPDATE form_versions SET status = 'retired', retired_at = NOW()
          WHERE corridor_id = ${row.id} AND status = 'published'`;
        await sql`
          INSERT INTO form_versions (corridor_id, version, status, json_schema, ui_schema, checksum, notes, published_at)
          VALUES (${row.id}, ${next}, 'published', ${JSON.stringify(jsonSchema)}::jsonb,
                  ${JSON.stringify(uiSchema)}::jsonb, ${checksum},
                  ${spec ? "E-visa form with the portal's own questions (src/lib/filing/visa-specs.mjs)" : "Universal e-visa form (scripts/filing/evisa-form.mjs)"}, NOW())`;
        published++;
      }
      await sql`COMMIT`;
    } catch (err) {
      await sql`ROLLBACK`;
      await close();
      throw err;
    }
  }

  printSummary();
  console.log(`${published} form versions published`);
  await close();
}
