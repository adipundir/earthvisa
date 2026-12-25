import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { SKIP_REASON, TEST_DATABASE_URL, closeDb, completeAnswers, db } from "./helpers/filing";
import { toInrMinor } from "../scripts/filing/derive-corridors.mjs";
import { buildEvisaForm } from "../scripts/filing/evisa-form.mjs";
import { DOCUMENTS, VISA_SPECS, visaSpec } from "../src/lib/filing/visa-specs.mjs";
import { validateAnswers } from "../src/lib/filing/validate";

interface Derived {
  destination_iso3: string;
  visa_product_id: string;
  is_open: boolean;
  closed_reason: string | null;
  govt_fee_minor: number;
  service_fee_minor: number;
  channel: string;
  destination_name: string;
  display_name: string;
  max_stay_days: number | null;
  documents: { kind: string; label: string; required: boolean; help: string | null }[];
  source: { govtFee: { unknown?: boolean } };
}

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync("node", ["scripts/seed-corridors.mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });

const dryRun = (): Derived[] => JSON.parse(run(["--dry-run", "--json"])).corridors;

/** Answers the destination's own questions with a valid value per widget. */
function fillExtras(uiSchema: { steps: { blocks: unknown[] }[] }, base: Record<string, any>) {
  const out = structuredClone(base);
  for (const step of uiSchema.steps) {
    for (const block of step.blocks as { kind: string; fields?: any[] }[]) {
      for (const f of block.fields ?? []) {
        const [section, key] = f.path.split(".");
        if (section === "documents" || out[section]?.[key] !== undefined) continue;
        if (f.optional || f.visibleWhen) continue;
        out[section] ??= {};
        out[section][key] = f.widget === "choice" ? f.options[0].value : f.widget === "integer" ? 500 : "Sample";
      }
    }
  }
  return out;
}

test("toInrMinor converts through USD and rounds UP to Rs 10", () => {
  const rates = { USD: 1, INR: 93.155299, AED: 3.6725 };
  assert.equal(toInrMinor(25, "USD", rates), 233000); // 2328.88 -> 2330
  assert.equal(toInrMinor(2700, "INR", rates), 270000); // exact stays exact
  assert.equal(toInrMinor(2701, "INR", rates), 271000);
  assert.equal(toInrMinor(0, "USD", rates), 0);
  assert.equal(toInrMinor(10, "XYZ", rates), null);
  assert.equal(toInrMinor(null, "USD", rates), null);
});

test("dry run: at least 10 open IND corridors with real government fees", () => {
  const corridors = dryRun();
  const open = corridors.filter((c) => c.is_open);
  const priced = open.filter((c) => c.govt_fee_minor > 0);
  assert.ok(priced.length >= 10, `only ${priced.length} open corridors with a non-zero government fee`);
  for (const c of open) {
    assert.equal(c.closed_reason, null);
    assert.ok(c.service_fee_minor > 0, `${c.visa_product_id} has no service fee`);
    assert.equal(c.service_fee_minor, c.channel === "eta" ? 49900 : 99900);
    assert.ok(!c.source.govtFee.unknown);
    assert.equal(c.govt_fee_minor % 1000, 0, "rounded to whole Rs 10");
    // Every product asks for the passport page (it is what the app scans);
    // the rest is what the destination's portal asks, never a guess.
    const kinds = c.documents.map((d) => d.kind);
    assert.ok(c.documents.some((d) => d.kind === "passport_bio_page" && d.required), c.visa_product_id);
    if (VISA_SPECS[c.destination_iso3 as keyof typeof VISA_SPECS]) {
      for (const k of kinds) assert.ok(k in DOCUMENTS, `${c.visa_product_id}: unknown document ${k}`);
    }
    assert.doesNotMatch(c.display_name, /[\u2013\u2014]/, "no en or em dashes in copy");
  }
  // Product ids are the natural key: a duplicate would make two rows fight.
  const ids = corridors.map((c) => `${c.destination_iso3}/${c.visa_product_id}`);
  assert.equal(new Set(ids).size, ids.length);
  // A destination offers its other published visas too (a longer stay, more
  // entries, business), each its own product; the plain one stays put.
  const vnm = open.filter((c) => c.destination_iso3 === "VNM").map((c) => c.visa_product_id).sort();
  assert.deepEqual(vnm, ["vnm-evisa-90d-multiple", "vnm-evisa-90d-single"]);
  const mdg = open.filter((c) => c.destination_iso3 === "MDG");
  assert.deepEqual(mdg.map((c) => c.max_stay_days ?? 0).sort((a, b) => a - b), [15, 30, 60]);
  assert.equal(new Set(mdg.map((c) => c.display_name.split(",")[0])).size, 1, "one visa, three lengths");
  // A portal add-on (Georgia's identity check) is charged on every product there.
  const geo = open.filter((c) => c.destination_iso3 === "GEO");
  assert.ok(geo.every((c) => (c.source.govtFee as { addons?: unknown[] }).addons?.length), "GEO add-on on every product");
  // Unknown fee never opens, and never shows as a price.
  for (const c of corridors.filter((x) => x.source.govtFee.unknown)) assert.equal(c.is_open, false);
});

test("the universal form validates a complete traveller and names what is missing", () => {
  for (const c of dryRun().filter((x) => x.is_open)) {
    const spec = visaSpec(c.destination_iso3, c.visa_product_id);
    const { jsonSchema, uiSchema } = buildEvisaForm(c, { spec });
    const form = { jsonSchema: jsonSchema as Record<string, unknown> };
    const docs = Object.fromEntries(
      c.documents.filter((d) => d.required).map((d) => [d.kind, { document_id: crypto.randomUUID() }]),
    );
    const purpose = ((jsonSchema.properties as any).travel.properties.purpose.enum as string[])[0];
    const answers = fillExtras(uiSchema, { ...completeAnswers(), travel: { ...completeAnswers().travel, purpose } });
    assert.deepEqual(validateAnswers(form, { ...answers, documents: docs }), [], c.visa_product_id);
    const missing = validateAnswers(form, { ...answers, documents: {} }).map((e) => e.path);
    assert.deepEqual(
      missing.sort(),
      c.documents.filter((d) => d.required).map((d) => `/documents/${d.kind}`).sort(),
    );

    assert.equal(uiSchema.version, 2);
    assert.equal(uiSchema.steps[0].scope, "trip");
    // Every UI path exists in the schema, so the renderer never draws a field
    // the validator does not know.
    for (const step of uiSchema.steps) {
      for (const block of step.blocks) {
        if (block.kind !== "fields") continue;
        for (const f of ("fields" in block ? block.fields : []) as { path: string }[]) {
          const [section, key] = f.path.split(".");
          const props = (jsonSchema.properties as Record<string, { properties: Record<string, unknown> }>)[section];
          assert.ok(props?.properties[key], `${f.path} missing from schema`);
        }
      }
    }
  }
  const bad = validateAnswers(
    { jsonSchema: buildEvisaForm(dryRun()[0]).jsonSchema as Record<string, unknown> },
    { ...completeAnswers(), applicant: { ...completeAnswers().applicant, sex: "Male" } },
  );
  assert.ok(bad.some((e) => e.path === "/applicant/sex" && e.rule === "enum"));

  // Messages reach people verbatim: never Ajv's schema-author wording.
  const worded = validateAnswers(
    { jsonSchema: buildEvisaForm(dryRun()[0]).jsonSchema as Record<string, unknown> },
    {
      ...completeAnswers(),
      applicant: { ...completeAnswers().applicant, surname: "SHARMA (TEST)", passport_number: "z12" },
    },
  );
  const surname = worded.find((e) => e.path === "/applicant/surname");
  const passport = worded.find((e) => e.path === "/applicant/passport_number");
  assert.equal(surname?.message, "Type it as printed in your passport, without brackets.");
  assert.equal(passport?.message, "Capital letters and digits, 6 to 12, as printed.");
  for (const e of [...bad, ...worded]) assert.doesNotMatch(e.message, /must|pattern|NOT/, e.message);
});

describe("seeding a database", { skip: SKIP_REASON }, () => {
  after(closeDb);

  test("writes, publishes, lists, and does not re-price an open corridor on re-run", async () => {
    run([], { DATABASE_URL: TEST_DATABASE_URL });
    const c = await db();
    const { rows } = await c.query(
      `SELECT c.visa_product_id, c.govt_fee_minor FROM corridors c
       WHERE c.residence_iso3 = 'IND' AND c.is_open AND c.visa_product_id NOT LIKE 'test-%'
         AND EXISTS (SELECT 1 FROM form_versions f WHERE f.corridor_id = c.id AND f.status = 'published')`,
    );
    assert.ok(rows.filter((r) => Number(r.govt_fee_minor) > 0).length >= 10);

    const target = rows[0].visa_product_id;
    await c.query("UPDATE corridors SET govt_fee_minor = 123400 WHERE visa_product_id = $1", [target]);
    const second = run([], { DATABASE_URL: TEST_DATABASE_URL });
    assert.match(second, /0 form versions published/);
    const kept = await c.query("SELECT govt_fee_minor FROM corridors WHERE visa_product_id = $1", [target]);
    assert.equal(Number(kept.rows[0].govt_fee_minor), 123400);
    run(["--reprice"], { DATABASE_URL: TEST_DATABASE_URL });
    const repriced = await c.query("SELECT govt_fee_minor FROM corridors WHERE visa_product_id = $1", [target]);
    assert.notEqual(Number(repriced.rows[0].govt_fee_minor), 123400);
  });
});

test("the purpose of the trip follows the visa: tourist purposes on a tourist visa, business on a business one", () => {
  const open = dryRun().filter((x) => x.is_open);
  const purposes = (c: (typeof open)[number], opts?: { hasBusinessVisa?: boolean }) => {
    const { jsonSchema, uiSchema } = buildEvisaForm(c, opts);
    const field = uiSchema.steps.flatMap((s: any) => s.blocks).flatMap((b: any) => b.fields ?? []).find((f: any) => f.path === "travel.purpose");
    return { enum: (jsonSchema.properties as any).travel.properties.purpose.enum as string[], field };
  };
  const tourist = open.find((c) => c.visa_product_id === "tza-evoa-90d-single")!;
  const business = open.find((c) => c.visa_product_id === "tza-biz-evisa-90d-single")!;
  assert.deepEqual(purposes(tourist).enum, ["tourism", "visiting_family_or_friends"]);
  assert.deepEqual(purposes(business).enum, ["business_meetings", "conference"]);
  assert.deepEqual(purposes(business).field.options.map((o: any) => o.value), purposes(business).enum);
  assert.equal(purposes(tourist).field.help, undefined);
  assert.match(purposes(tourist, { hasBusinessVisa: true }).field.help, /business visa/);
  assert.equal(purposes(business, { hasBusinessVisa: true }).field.help, undefined);
});
