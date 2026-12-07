// Builds a realistic trip through the REAL HTTP API of a running server: sign
// in, create N travellers in one group, answer the published form, upload
// every required document, pay with the test provider, and (with an ops token)
// move it through the operator states. For UI work, UI tests, screenshots and
// the App Review demo account.
//
//   node scripts/dev/demo-trip.mjs --base http://localhost:3210 --dest VNM \
//     --travellers 2 --state approved [--visa-product vnm-evisa-90d-single] \
//     [--email review@earthvisa.test --code 246810] [--ops-token $OPS_API_TOKEN] \
//     [--json] [--allow-remote]
//
// --state: draft | ready | submitted | in_progress | blocked | approved | refused
//   draft        answers + documents, validated, no checkout
//   ready        + checkout paid through the test provider
//   submitted    + operator filed it
//   in_progress  + government has it
//   blocked      ready -> blocked, operator asks for a bank statement
//   approved     submitted -> in_progress -> approved + a SAMPLE visa PDF
//   refused      submitted -> in_progress -> refused
//
// Defaults: --email/--code from REVIEW_EMAIL/REVIEW_CODE, --ops-token from
// OPS_API_TOKEN. The server must run PAYMENTS_PROVIDER=test for anything past
// draft, unless the trip costs nothing: a total-0 checkout comes back already
// paid (payUrl null) and the pay step is skipped.
//
// --allow-remote. Refuses any host but localhost without it: this script
// creates applications and moves them through operator states, which is not
// something to do to a real server by accident. With it, the script still
// refuses any state past draft on a corridor whose price is not 0, so it can
// never charge (or try to fake a charge against) a real payment provider.
// The App Review account in production is built like this:
//   1. in /ops, set the HKG corridor's service fee to 0 (its government fee is 0),
//   2. node scripts/dev/demo-trip.mjs --base https://earthvisa.in --allow-remote \
//        --dest HKG --travellers 1 --state approved --ops-token <ops token>,
//   3. in /ops, restore the HKG service fee straight away.
// NEVER point it at production with a paid corridor, and never leave the fee at 0.
//
// Nothing here talks to the database. Every step is an API call, so a demo
// trip is also an end-to-end check of the flow the app uses.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";

// ── Arguments ────────────────────────────────────────────────────────────────

const STATES = ["draft", "ready", "submitted", "in_progress", "blocked", "approved", "refused"];

function parseArgs(argv) {
  const out = { flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument ${a}`);
    const [k, inline] = a.slice(2).split("=", 2);
    if (["json", "allow-remote"].includes(k)) out.flags.add(k);
    else out[k] = inline ?? argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const BASE = (args.base ?? "http://localhost:3210").replace(/\/$/, "");
const DEST = String(args.dest ?? "VNM").toUpperCase();
const TRAVELLERS = Number(args.travellers ?? 1);
const STATE = args.state ?? "draft";
const EMAIL = args.email ?? process.env.REVIEW_EMAIL;
const CODE = args.code ?? process.env.REVIEW_CODE;
const OPS_TOKEN = args["ops-token"] ?? process.env.OPS_API_TOKEN;
const JSON_OUT = args.flags.has("json");

function die(message) {
  console.error(`demo-trip: ${message}`);
  process.exit(1);
}

if (!STATES.includes(STATE)) die(`--state must be one of ${STATES.join(", ")}`);
if (!Number.isInteger(TRAVELLERS) || TRAVELLERS < 1 || TRAVELLERS > 6) die("--travellers must be 1 to 6");
if (!EMAIL || !CODE) die("need --email and --code (or REVIEW_EMAIL and REVIEW_CODE)");
const host = new URL(BASE).hostname;
const REMOTE = !["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
if (REMOTE && !args.flags.has("allow-remote")) {
  die(`refusing to run against ${host}; pass --allow-remote if you really mean it`);
}
const NEEDS_OPS = ["submitted", "in_progress", "blocked", "approved", "refused"].includes(STATE);
if (NEEDS_OPS && !OPS_TOKEN) die(`--state ${STATE} needs --ops-token (or OPS_API_TOKEN)`);

const log = (...m) => {
  if (!JSON_OUT) console.log(...m);
};

// ── HTTP ─────────────────────────────────────────────────────────────────────

/** JSON API call. Throws with the server's code and body on any non-2xx. */
async function api(method, path, { token, body, headers = {}, expect = [200, 201, 204] } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON; reported below if the status is unexpected
  }
  if (!expect.includes(res.status)) {
    throw new Error(`${method} ${path} -> ${res.status} ${json?.code ?? ""} ${text.slice(0, 600)}`);
  }
  return json;
}

const ops = (method, path, body) => api(method, path, { token: OPS_TOKEN, body });

/** PUT exact bytes with exactly the ticket's headers (GCS or the local driver). */
async function putTicket(upload, bytes) {
  const res = await fetch(upload.url, { method: upload.method ?? "PUT", headers: upload.headers, body: bytes });
  if (!res.ok) throw new Error(`upload PUT -> ${res.status} ${(await res.text()).slice(0, 300)}`);
}

// ── Generated files ──────────────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A real RGB PNG drawn by `paint(x, y) -> [r, g, b]`. A little seeded noise
 *  keeps it photo-like (and well over the 1 KB floor) after compression. */
function png(width, height, paint) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const n = (seed % 7) - 3;
      const [r, g, b] = paint(x, y);
      const o = row + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, r + n));
      raw[o + 1] = Math.max(0, Math.min(255, g + n));
      raw[o + 2] = Math.max(0, Math.min(255, b + n));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

/** Passport-photo-ish: white background, a face, hair, shoulders. */
function portraitPng(shade) {
  const skin = [[224, 172, 140], [198, 146, 110], [176, 124, 92]][shade % 3];
  return png(300, 385, (x, y) => {
    if (inEllipse(x, y, 150, 118, 62, 70) && y < 120) return [40, 30, 28]; // hair
    if (inEllipse(x, y, 150, 150, 55, 72)) {
      if (inEllipse(x, y, 128, 140, 7, 5) || inEllipse(x, y, 172, 140, 7, 5)) return [35, 30, 30]; // eyes
      if (inEllipse(x, y, 150, 192, 18, 5)) return [160, 80, 80]; // mouth
      return skin;
    }
    if (y > 225 && inEllipse(x, y, 150, 385, 140, 150)) return [40, 60, 110]; // shoulders
    return [250, 250, 250];
  });
}

/** Bio-page-ish: pale green security tint, a photo box, text bars, an MRZ band. */
function bioPagePng(shade) {
  const skin = [[224, 172, 140], [198, 146, 110], [176, 124, 92]][shade % 3];
  return png(640, 450, (x, y) => {
    if (x >= 30 && x < 200 && y >= 70 && y < 290) {
      return inEllipse(x, y, 115, 170, 50, 65) ? skin : [235, 235, 235];
    }
    if (x >= 230 && x < 600 && ((y >= 80 && y < 92) || (y >= 120 && y < 132) || (y >= 160 && y < 172) || (y >= 200 && y < 212) || (y >= 240 && y < 252))) {
      return x < 230 + ((y * 7) % 300) + 60 ? [60, 60, 70] : [226, 236, 222];
    }
    if (y >= 350 && y < 420 && x >= 30 && x < 610) return (x + y) % 9 < 5 ? [30, 30, 30] : [240, 240, 236];
    if (y < 50) return [24, 52, 104];
    return [226, 236, 222];
  });
}

/** A one-page PDF with real text and a correct xref table. */
function pdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const text = lines
    .map((l, i) => `BT /F1 ${l.size ?? 14} Tf 60 ${740 - i * 34} Td (${esc(l.text)}) Tj ET`)
    .join("\n");
  const stream = `${text}\n0.85 0 0 RG 6 w 40 40 532 712 re S\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let body = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Keep clear of the 1 KB floor with a trailing comment (ignored by readers).
  if (Buffer.byteLength(body, "latin1") < 1200) body += `%${"-".repeat(1200)}\n`;
  return Buffer.from(body, "latin1");
}

// ── Travellers ───────────────────────────────────────────────────────────────

const PEOPLE = [
  { given: "AARAV", sex: "M", dob: "1990-05-14", pob: "NEW DELHI", passport: "Z1234567" },
  { given: "ANANYA", sex: "F", dob: "1992-09-03", pob: "JAIPUR", passport: "Z7654321" },
  { given: "VIHAAN", sex: "M", dob: "2015-02-21", pob: "NEW DELHI", passport: "Z2468013" },
  { given: "ISHA", sex: "F", dob: "2018-11-30", pob: "GURUGRAM", passport: "Z1357924" },
  { given: "KAVYA", sex: "F", dob: "1964-07-08", pob: "LUCKNOW", passport: "Z9081726" },
  { given: "ROHAN", sex: "M", dob: "1961-01-17", pob: "LUCKNOW", passport: "Z5544332" },
];

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Answers for the well-known paths (contract section 8). Trip-scoped values
 *  are identical for everyone in the group, exactly as the app copies them. */
function wellKnown(person, i, corridor) {
  const stay = Math.min(corridor.maxStayDays ?? 14, 10);
  const arrival = day(21);
  return {
    "travel.arrival_date": arrival,
    "travel.departure_date": day(21 + stay - 1),
    "travel.purpose": "tourism",
    "stay.type": "hotel",
    "stay.name": "Riverside Grand Hotel",
    "stay.address": "12 Harbour Road, District 1",
    "stay.city": "City centre",
    "applicant.surname": "SHARMA",
    "applicant.given_names": person.given,
    "applicant.sex": person.sex,
    "applicant.date_of_birth": person.dob,
    "applicant.place_of_birth": person.pob,
    "applicant.nationality_iso3": "IND",
    "applicant.country_of_residence_iso3": "IND",
    "applicant.passport_number": person.passport,
    // Issued 3 years ago, expires in 7: well past arrival + 6 months.
    "applicant.passport_issue_date": day(-3 * 365 - i),
    "applicant.passport_expiry_date": day(7 * 365 - i),
    "applicant.passport_place_of_issue": "NEW DELHI",
    "contact.email": EMAIL,
    "contact.phone_e164": `+9198765432${String(10 + i).padStart(2, "0")}`,
  };
}

/** Fills a section from its JSON Schema: well-known paths first, then a
 *  plausible value by type for anything else the form requires. Fails loudly
 *  on a required field it cannot make up, rather than guessing. */
function fillSection(name, schema, known) {
  const out = {};
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  for (const [key, prop] of Object.entries(props)) {
    const path = `${name}.${key}`;
    if (path in known) {
      out[key] = known[path];
      continue;
    }
    if (!required.has(key)) continue;
    if (prop.enum) out[key] = prop.enum[0];
    else if (prop.type === "boolean") out[key] = true;
    else if (prop.type === "integer" || prop.type === "number") out[key] = prop.minimum ?? 1;
    else if (prop.format === "date") out[key] = day(21);
    else if (prop.format === "email") out[key] = EMAIL;
    else if (prop.type === "object") out[key] = fillSection(path, prop, known);
    else if (prop.type === "string" && !prop.pattern) out[key] = "Demo answer";
    else throw new Error(`cannot invent a value for required ${path}; add it to wellKnown()`);
  }
  return out;
}

// ── The trip ─────────────────────────────────────────────────────────────────

async function signIn() {
  await api("POST", "/api/auth/email/start", { body: { email: EMAIL } });
  const r = await api("POST", "/api/auth/email/verify", { body: { email: EMAIL, code: String(CODE) } });
  return r.token;
}

async function uploadDocument(token, appId, kind, i) {
  const file =
    kind === "photograph"
      ? { bytes: portraitPng(i), type: "image/png", name: "photo.png" }
      : kind === "passport_bio_page"
        ? { bytes: bioPagePng(i), type: "image/png", name: "passport-bio-page.png" }
        : {
            bytes: pdf([
              { text: `DEMO ${kind.replace(/_/g, " ").toUpperCase()}`, size: 20 },
              { text: "Generated by scripts/dev/demo-trip.mjs for testing." },
            ]),
            type: "application/pdf",
            name: `${kind}.pdf`,
          };
  const t = await api("POST", `/api/applications/${appId}/documents`, {
    token,
    body: { kind, contentType: file.type, byteSize: file.bytes.length, filename: file.name },
  });
  await putTicket(t.upload, file.bytes);
  const done = await api("POST", `/api/applications/${appId}/documents/${t.document.id}/complete`, { token });
  return { document_id: done.document.id, filename: file.name, content_type: file.type };
}

async function payCheckout(token, applicationIds) {
  const { checkout } = await api("POST", "/api/checkouts", {
    token,
    body: { applicationIds },
    headers: { "idempotency-key": randomUUID() },
  });
  // Total 0: the server marks it paid on creation and there is no pay page.
  if (checkout.state === "paid") return checkout;
  if (!checkout.payUrl) throw new Error(`checkout ${checkout.id} has no payUrl (state ${checkout.state})`);
  // The pay page's own config carries the order id; we sign the success the
  // way the test provider does (HMAC-SHA256 over "order|payment").
  const pay = new URL(checkout.payUrl);
  const t = pay.searchParams.get("t");
  const html = await (await fetch(`${BASE}${pay.pathname}${pay.search}`)).text();
  const m = /var C = (\{.*?\});\n/s.exec(html);
  const config = m ? JSON.parse(m[1]) : null;
  if (!config?.test?.orderId) {
    throw new Error("the pay page has no test payment: run the server with PAYMENTS_PROVIDER=test");
  }
  const orderId = config.test.orderId;
  const paymentId = `pay_demo_${randomBytes(9).toString("base64url")}`;
  const signature = createHmac("sha256", "earthvisa-payments-test-provider")
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  await api("POST", `/api/checkouts/${checkout.id}/razorpay/verify`, {
    body: { t, razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature },
  });
  const after = (await api("GET", `/api/checkouts/${checkout.id}`, { token })).checkout;
  if (after.state !== "paid") throw new Error(`checkout ${checkout.id} is ${after.state} after verify`);
  return after;
}

async function attachSampleVisa(appId, person, ref) {
  const bytes = pdf([
    { text: "SAMPLE - NOT A REAL VISA", size: 26 },
    { text: "This document was generated for testing the Earth Visa app." },
    { text: "It is not a travel document and grants no permission to enter." },
    { text: `Holder: ${person.given} SHARMA   Passport: ${person.passport}` },
    { text: `Destination: ${DEST}   Earth Visa reference: ${ref}` },
    { text: `Valid from ${day(21)}   (sample data)` },
    { text: "SAMPLE   SAMPLE   SAMPLE   SAMPLE   SAMPLE", size: 22 },
  ]);
  const { document, upload } = await ops("POST", `/api/ops/applications/${appId}/outcome-documents`, {
    kind: "visa",
    filename: `SAMPLE-visa-${ref}.pdf`,
    contentType: "application/pdf",
    byteSize: bytes.length,
  });
  await putTicket(upload, bytes);
  await ops("POST", `/api/ops/applications/${appId}/outcome-documents/${document.id}/complete`);
}

async function main() {
  const token = await signIn();
  log(`signed in as ${EMAIL}\nsession token: ${token}`);

  const { corridors } = await api("GET", "/api/corridors?residence=IND");
  const corridor = corridors.find(
    (c) => c.destinationIso3 === DEST && (!args["visa-product"] || c.visaProductId === args["visa-product"]),
  );
  if (!corridor) {
    die(`no open IND corridor for ${DEST}${args["visa-product"] ? ` / ${args["visa-product"]}` : ""}; open ones: ${corridors.map((c) => c.destinationIso3).join(" ")}`);
  }
  const perTraveller = corridor.govtFeeMinor + corridor.serviceFeeMinor;
  log(`corridor: ${corridor.displayName} (${corridor.visaProductId}), Rs ${perTraveller / 100} per traveller`);
  if (REMOTE && STATE !== "draft" && perTraveller !== 0) {
    die(`refusing to pay on remote ${host}: ${corridor.visaProductId} costs Rs ${perTraveller / 100}; only a total-0 corridor may be used remotely`);
  }

  const apps = [];
  let groupId = null;
  for (let i = 0; i < TRAVELLERS; i++) {
    const person = PEOPLE[i];
    const { application } = await api("POST", "/api/applications", {
      token,
      headers: { "idempotency-key": randomUUID() },
      body: {
        residenceIso3: "IND",
        destinationIso3: DEST,
        visaProductId: corridor.visaProductId,
        intendedEntryAt: day(21),
        ...(groupId ? { groupId } : {}),
      },
    });
    groupId ??= application.groupId;

    // Every section of the pinned form, built from the form itself.
    const schema = application.form.jsonSchema;
    const known = wellKnown(person, i, corridor);
    const answers = {};
    for (const [section, sub] of Object.entries(schema.properties ?? {})) {
      if (section === "documents") continue;
      answers[section] = fillSection(section, sub, known);
    }
    await api("PATCH", `/api/applications/${application.id}`, { token, body: { answers } });

    const docSchema = schema.properties?.documents ?? { required: [] };
    const documents = {};
    for (const kind of docSchema.required ?? []) documents[kind] = await uploadDocument(token, application.id, kind, i);
    await api("PATCH", `/api/applications/${application.id}`, { token, body: { answers: { documents } } });

    const v = await api("POST", `/api/applications/${application.id}/validate`, { token, expect: [200, 422] });
    if (!v?.ok) throw new Error(`validate failed for ${person.given}: ${JSON.stringify(v?.fields)}`);
    apps.push({ id: application.id, ref: application.referenceCode, person });
    log(`  ${application.referenceCode}  ${person.given} SHARMA  answers + ${Object.keys(documents).length} documents, valid`);
  }

  if (STATE !== "draft") {
    const checkout = await payCheckout(token, apps.map((a) => a.id));
    log(`checkout ${checkout.id} paid: Rs ${checkout.amountMinor / 100}`);
  }

  const path = {
    ready: [],
    submitted: ["submitted"],
    in_progress: ["submitted", "in_progress"],
    blocked: ["blocked"],
    approved: ["submitted", "in_progress", "approved"],
    refused: ["submitted", "in_progress", "refused"],
    draft: [],
  }[STATE];
  for (const a of apps) {
    for (const to of path) {
      const body =
        to === "submitted"
          ? { to, governmentReference: `${DEST}-DEMO-${a.ref.slice(3)}`, note: "Filed on the government portal (demo)." }
          : to === "blocked"
            ? {
                to,
                message: "Please upload a bank statement for the last 3 months showing your name.",
                documentKinds: ["bank_statement"],
              }
            : { to };
      await ops("POST", `/api/ops/applications/${a.id}/transition`, body);
    }
    if (STATE === "approved") await attachSampleVisa(a.id, a.person, a.ref);
  }

  const final = [];
  for (const a of apps) final.push((await api("GET", `/api/applications/${a.id}`, { token })).application);

  const summary = {
    token,
    groupId,
    applicationIds: apps.map((a) => a.id),
    referenceCodes: apps.map((a) => a.ref),
    state: STATE,
  };
  if (JSON_OUT) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  log(`\ngroup ${groupId}`);
  for (const app of final) {
    const extra = [
      `payment ${app.payment.state}`,
      app.actionRequired ? `action: "${app.actionRequired.message}" [${app.actionRequired.documentKinds.join(", ")}]` : null,
      app.outcomeDocuments.length ? `outcome: ${app.outcomeDocuments.map((d) => `${d.kind} ${d.filename} (${d.status})`).join(", ")}` : null,
    ].filter(Boolean);
    log(`  ${app.referenceCode}  ${app.travellerName}  ${app.state}  ${extra.join("  ")}`);
  }
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
