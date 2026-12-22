import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";

import * as authStart from "../src/app/api/ops/auth/start/route";
import * as authVerify from "../src/app/api/ops/auth/verify/route";
import * as authSignout from "../src/app/api/ops/auth/signout/route";
import * as appsList from "../src/app/api/ops/applications/route";
import * as appDetail from "../src/app/api/ops/applications/[id]/route";
import * as appTransition from "../src/app/api/ops/applications/[id]/transition/route";
import * as outcomeCreate from "../src/app/api/ops/applications/[id]/outcome-documents/route";
import * as outcomeComplete from "../src/app/api/ops/applications/[id]/outcome-documents/[docId]/complete/route";
import * as outcomeContent from "../src/app/api/ops/applications/[id]/outcome-documents/[docId]/content/route";
import * as docOpen from "../src/app/api/ops/applications/[id]/documents/[docId]/route";
import * as enqList from "../src/app/api/ops/enquiries/route";
import * as enqDetail from "../src/app/api/ops/enquiries/[id]/route";
import * as enqMessages from "../src/app/api/ops/enquiries/[id]/messages/route";
import * as corrList from "../src/app/api/ops/corridors/route";
import * as corrPatch from "../src/app/api/ops/corridors/[id]/route";
import * as devStorage from "../src/app/api/dev/storage/[token]/route";
import { startOpsSignIn } from "../src/lib/ops/auth";
import { OPERATOR_TRANSITIONS, type OperatorTarget } from "../src/lib/ops/applications";
import { APPLICATION_STATES } from "../src/lib/ops/queue";
import { warmOpsPool } from "./ops-helpers";

// Real route handlers, real Requests, a real Postgres (ev_ops). Skipped
// without TEST_DATABASE_URL so `npm test` stays green without Docker:
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ev_ops \
//     node --import tsx --test tests/ops-api.test.ts

const DB_URL = process.env.TEST_DATABASE_URL;
const skip = DB_URL ? false : "TEST_DATABASE_URL not set; ops API tests need a migrated Postgres";

// Unique per run: the send throttle (5 codes per address per hour) is real
// state in the database, and a fixed address would trip it on the next run.
const RUN = randomUUID().slice(0, 8);
const OPS_EMAIL = `ops-one-${RUN}@earthvisa.test`;
const OPS_TWO = `ops-two-${RUN}@earthvisa.test`;
const TOKEN = "ops-test-token-0123456789abcdefghijklmnop";
const ORIGIN = "http://ops.test";

let pg: Client;

before(async () => {
  if (!DB_URL) return;
  Object.assign(process.env, {
    DATABASE_URL: DB_URL,
    OPS_EMAILS: `${OPS_EMAIL}, ${OPS_TWO.toUpperCase()}`,
    OPS_API_TOKEN: TOKEN,
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_SECRET: "ops-test-local-secret",
  });
  pg = new Client({ connectionString: DB_URL });
  await pg.connect();
  await warmOpsPool();
});

after(async () => {
  await pg?.end();
});

// ── Fixtures ─────────────────────────────────────────────────────────────────

const q = async (text: string, values: unknown[] = []) => (await pg.query(text, values)).rows;

async function account(email = `${randomUUID()}@customer.test`) {
  const [r] = await q(`INSERT INTO accounts (email) VALUES ($1) RETURNING id`, [email]);
  return r.id as string;
}

async function corridor(open = true) {
  const product = `test-${randomUUID()}`;
  const [c] = await q(
    `INSERT INTO corridors (residence_iso3, destination_iso3, visa_product_id, visa_type, display_name,
       channel, govt_fee_minor, service_fee_minor, currency, is_open)
     VALUES ('IND', 'VNM', $1, 'e-Visa', 'Vietnam e-Visa', 'e_visa', 260000, 99900, 'INR', $2) RETURNING id`,
    [product, open],
  );
  const [f] = await q(
    `INSERT INTO form_versions (corridor_id, version, status, json_schema, ui_schema, checksum, published_at)
     VALUES ($1, 1, 'published', '{}', '{"version": 2, "steps": []}', 'x', NOW()) RETURNING id`,
    [c.id],
  );
  return { corridorId: c.id as string, formId: f.id as string };
}

let shared: { corridorId: string; formId: string } | null = null;

async function application(state: string, accountId?: string) {
  shared ??= await corridor();
  const owner = accountId ?? (await account());
  const filed = ["submitted", "in_progress", "approved", "refused", "outcome_unknown"].includes(state);
  const decided = ["approved", "refused", "outcome_unknown"].includes(state);
  const [a] = await q(
    `INSERT INTO applications (account_id, corridor_id, form_version_id, reference_code, state, answers,
       quoted_govt_fee_minor, quoted_service_fee_minor, quoted_currency, group_id, submitted_at, decided_at)
     VALUES ($1, $2, $3, $4, $5, $6, 260000, 99900, 'INR', gen_random_uuid(),
       CASE WHEN $7 THEN NOW() END, CASE WHEN $8 THEN NOW() END)
     RETURNING id`,
    [owner, shared.corridorId, shared.formId, `EV-T${randomUUID().slice(0, 8).toUpperCase()}`, state,
     JSON.stringify({ applicant: { given_names: "Asha", surname: "Rao" } }), filed, decided],
  );
  return { id: a.id as string, accountId: owner };
}

// ── Requests ─────────────────────────────────────────────────────────────────

const bearer = { authorization: `Bearer ${TOKEN}` };

function req(path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const body = init.body === undefined ? undefined : typeof init.body === "string" || init.body instanceof Uint8Array ? init.body : JSON.stringify(init.body);
  return new Request(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", "user-agent": "ops-test", ...init.headers },
    body: body as BodyInit | undefined,
  });
}

const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

async function transition(id: string, body: Record<string, unknown>, headers = bearer) {
  return appTransition.POST(req(`/api/ops/applications/${id}/transition`, { method: "POST", headers, body }), ctx({ id }));
}

async function operatorIdFor(email: string | null) {
  const [r] = email
    ? await q(`SELECT id FROM operators WHERE email = $1`, [email])
    : await q(`SELECT id FROM operators WHERE kind = 'api'`);
  return r?.id as string | undefined;
}

// ── Auth ─────────────────────────────────────────────────────────────────────

describe("ops auth", { skip }, () => {
  test("only allowlisted addresses get a code, and the route answers ok for everyone", async () => {
    const sent: { to: string; subject: string }[] = [];
    const fake = async (m: { to: string; subject: string }) => { sent.push(m); };
    assert.equal(await startOpsSignIn("stranger@example.com", fake), "not_allowed");
    assert.equal(sent.length, 0);
    assert.equal((await q(`SELECT 1 FROM ops_codes WHERE email = 'stranger@example.com'`)).length, 0);

    const res = await authStart.POST(req("/api/ops/auth/start", { method: "POST", body: { email: "stranger@example.com" } }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(res.headers.get("cache-control"), "no-store");

    // Case and whitespace in the allowlist and the input do not matter.
    assert.equal(await startOpsSignIn(`  ${OPS_TWO.toUpperCase()} `, fake), "sent");
    assert.equal(sent[0].to, OPS_TWO);
    assert.match(sent[0].subject, /\d{6}$/);
  });

  test("wrong code counts down, right code sets an HttpOnly cookie that works once", async () => {
    let code = "";
    assert.equal(await startOpsSignIn(OPS_EMAIL, async (m) => { code = /(\d{6})$/.exec(m.subject)![1]; }), "sent");
    const wrong = code === "000000" ? "111111" : "000000";

    const bad = await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: OPS_EMAIL, code: wrong } }));
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: "That code is not right.", code: "code_incorrect", attemptsRemaining: 4 });

    const ok = await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: OPS_EMAIL, code } }));
    assert.equal(ok.status, 200);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /^ev_ops=[A-Za-z0-9_-]{43};/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=lax/i);
    assert.match(setCookie, /Max-Age=43200/);
    const cookie = setCookie.split(";")[0];

    const list = await appsList.GET(req("/api/ops/applications?state=ready", { headers: { cookie } }));
    assert.equal(list.status, 200);

    // The code was consumed.
    const again = await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: OPS_EMAIL, code } }));
    assert.equal((await again.json()).code, "code_expired");

    // Removing the address from the allowlist ends the live session.
    const saved = process.env.OPS_EMAILS;
    process.env.OPS_EMAILS = OPS_TWO;
    try {
      const revoked = await appsList.GET(req("/api/ops/applications", { headers: { cookie } }));
      assert.equal(revoked.status, 401);
    } finally {
      process.env.OPS_EMAILS = saved;
    }

    // Sign out deletes the session row.
    const out = await authSignout.POST(req("/api/ops/auth/signout", { method: "POST", headers: { cookie } }));
    assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
    const after = await appsList.GET(req("/api/ops/applications", { headers: { cookie } }));
    assert.equal(after.status, 401);
  });

  test("five wrong codes burn the code", async () => {
    let code = "";
    assert.equal(await startOpsSignIn(OPS_EMAIL, async (m) => { code = /(\d{6})$/.exec(m.subject)![1]; }), "sent");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: OPS_EMAIL, code: wrong } }));
    }
    const res = await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: OPS_EMAIL, code } }));
    assert.equal((await res.json()).code, "code_expired");
  });

  test("sends are throttled per address", async () => {
    const email = OPS_TWO;
    const results: string[] = [];
    for (let i = 0; i < 6; i++) results.push(await startOpsSignIn(email, async () => {}));
    // One was already sent by the allowlist test above.
    assert.deepEqual(results, ["sent", "sent", "sent", "sent", "throttled", "throttled"]);
  });

  test("an address off the allowlist reads like one that never asked", async () => {
    const res = await authVerify.POST(req("/api/ops/auth/verify", { method: "POST", body: { email: "stranger@example.com", code: "123456" } }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, "code_expired");
  });

  test("bearer token: exact match only, and a bad bearer is not rescued by a cookie", async () => {
    assert.equal((await appsList.GET(req("/api/ops/applications", { headers: bearer }))).status, 200);
    assert.equal((await appsList.GET(req("/api/ops/applications", { headers: { authorization: `Bearer ${TOKEN}x` } }))).status, 401);
    assert.equal((await appsList.GET(req("/api/ops/applications", { headers: { authorization: TOKEN } }))).status, 401);
  });

  test("console off when neither OPS_EMAILS nor OPS_API_TOKEN is set", async () => {
    const saved = { e: process.env.OPS_EMAILS, t: process.env.OPS_API_TOKEN };
    delete process.env.OPS_EMAILS;
    delete process.env.OPS_API_TOKEN;
    try {
      const res = await appsList.GET(req("/api/ops/applications", { headers: bearer }));
      assert.equal(res.status, 503);
      assert.equal((await res.json()).code, "unavailable");
    } finally {
      process.env.OPS_EMAILS = saved.e;
      process.env.OPS_API_TOKEN = saved.t;
    }
  });

  test("every /api/ops route answers 401 without credentials", async () => {
    const id = randomUUID();
    const docId = randomUUID();
    const p = ctx({ id, docId, token: "x" });
    const calls: [string, () => Promise<Response>][] = [
      ["GET applications", () => appsList.GET(req("/api/ops/applications"))],
      ["GET application", () => appDetail.GET(req(`/api/ops/applications/${id}`), p)],
      ["POST transition", () => appTransition.POST(req(`/x`, { method: "POST", body: { to: "submitted" } }), p)],
      ["POST outcome-documents", () => outcomeCreate.POST(req(`/x`, { method: "POST", body: {} }), p)],
      ["POST complete", () => outcomeComplete.POST(req(`/x`, { method: "POST" }), p)],
      ["PUT content", () => outcomeContent.PUT(req(`/x`, { method: "PUT", body: "abc" }), p)],
      ["GET document", () => docOpen.GET(req(`/x`), p)],
      ["GET enquiries", () => enqList.GET(req("/api/ops/enquiries"))],
      ["GET enquiry", () => enqDetail.GET(req(`/x`), p)],
      ["POST enquiry message", () => enqMessages.POST(req(`/x`, { method: "POST", body: { body: "hi" } }), p)],
      ["GET corridors", () => corrList.GET(req("/api/ops/corridors"))],
      ["PATCH corridor", () => corrPatch.PATCH(req(`/x`, { method: "PATCH", body: { isOpen: true } }), p)],
    ];
    for (const [name, call] of calls) {
      const res = await call();
      assert.equal(res.status, 401, name);
      assert.equal(res.headers.get("cache-control"), "no-store", name);
      assert.equal((await res.json()).code, "unauthenticated", name);
    }
    // A forged cookie is no better than none.
    const forged = await appsList.GET(req("/api/ops/applications", { headers: { cookie: "ev_ops=forged" } }));
    assert.equal(forged.status, 401);
  });
});

// ── Transitions ──────────────────────────────────────────────────────────────

describe("operator transitions", { skip }, () => {
  test("the full matrix: allowed moves land with event + outbox, the rest are 409", async () => {
    const targets = Object.keys(OPERATOR_TRANSITIONS) as OperatorTarget[];
    for (const from of APPLICATION_STATES) {
      for (const to of targets) {
        const app = await application(from);
        const res = await transition(app.id, { to, message: "Please upload a bank statement.", governmentReference: "GOV-1" });
        const allowed = OPERATOR_TRANSITIONS[to].includes(from);
        const [row] = await q(`SELECT state, submitted_at, decided_at, government_reference FROM applications WHERE id = $1`, [app.id]);
        if (!allowed) {
          assert.equal(res.status, 409, `${from} -> ${to}`);
          const body = await res.json();
          assert.equal(body.code, "invalid_transition");
          assert.equal(body.state, from);
          assert.equal(row.state, from, `${from} -> ${to} must not move`);
          continue;
        }
        assert.equal(res.status, 200, `${from} -> ${to}`);
        assert.equal((await res.json()).application.state, to);
        assert.equal(row.state, to);
        if (to === "submitted") {
          assert.ok(row.submitted_at);
          assert.equal(row.government_reference, "GOV-1");
        }
        if (["approved", "refused", "outcome_unknown"].includes(to)) assert.ok(row.decided_at);

        const opId = await operatorIdFor(null);
        const events = await q(
          `SELECT kind, from_state, to_state, actor_type, actor_id FROM status_events WHERE application_id = $1 ORDER BY id`,
          [app.id],
        );
        assert.deepEqual(
          events.find((e) => e.kind === "transition"),
          { kind: "transition", from_state: from, to_state: to, actor_type: "operator", actor_id: opId },
        );
        const out = await q(`SELECT topic, payload FROM outbox WHERE application_id = $1 ORDER BY id`, [app.id]);
        const t = out.find((o) => o.topic === "application.transition");
        assert.ok(t, `${from} -> ${to} outbox`);
        assert.equal(t.payload.accountId, app.accountId);
        assert.equal(t.payload.from, from);
        assert.equal(t.payload.to, to);
        assert.equal(t.payload.actor, "operator");
        assert.equal(out.some((o) => o.topic === "application.action_required"), to === "blocked");
      }
    }
  });

  test("blocked needs a message, and then becomes the applicant's actionRequired", async () => {
    const app = await application("submitted");
    const missing = await transition(app.id, { to: "blocked", documentKinds: ["bank_statement"] });
    assert.equal(missing.status, 400);
    assert.equal((await missing.json()).code, "message_required");
    const blank = await transition(app.id, { to: "blocked", message: "   " });
    assert.equal(blank.status, 400);

    const res = await transition(app.id, { to: "blocked", message: "Upload 3 months of bank statements.", documentKinds: ["bank_statement", "bank_statement"] });
    assert.equal(res.status, 200);
    const { application: view } = await res.json();
    assert.equal(view.actionRequired.message, "Upload 3 months of bank statements.");
    assert.deepEqual(view.actionRequired.documentKinds, ["bank_statement"]);
    const [contact] = await q(`SELECT detail, actor_type FROM status_events WHERE application_id = $1 AND kind = 'contact'`, [app.id]);
    assert.equal(contact.actor_type, "operator");
    const [ask] = await q(`SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.action_required'`, [app.id]);
    assert.equal(ask.payload.accountId, app.accountId);
    assert.equal(ask.payload.message, "Upload 3 months of bank statements.");

    const bad = await transition(app.id, { to: "blocked", message: "x", documentKinds: ["Bank Statement!"] });
    assert.equal(bad.status, 400);
  });

  test("two operators filing at once: one wins, one gets 409", async () => {
    const app = await application("ready");
    const results = await Promise.all([transition(app.id, { to: "submitted" }), transition(app.id, { to: "submitted" })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const events = await q(`SELECT 1 FROM status_events WHERE application_id = $1 AND to_state = 'submitted'`, [app.id]);
    assert.equal(events.length, 1);
  });

  test("withdrawing a paid application before filing starts a full refund, once", async () => {
    const app = await application("ready");
    const [pay] = await q(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor, currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 260000, 99900, 'INR', NOW()) RETURNING id`,
      [app.id],
    );
    assert.equal((await transition(app.id, { to: "withdrawn", note: "Duplicate" })).status, 200);
    const refunds = await q(`SELECT amount_minor, reason, state FROM refunds WHERE payment_id = $1`, [pay.id]);
    assert.deepEqual(refunds, [{ amount_minor: "359900", reason: "withdrawn_before_filing", state: "pending" }]);

    // After filing the government fee is spent: no automatic refund.
    const filed = await application("submitted");
    const [pay2] = await q(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor, currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 260000, 99900, 'INR', NOW()) RETURNING id`,
      [filed.id],
    );
    assert.equal((await transition(filed.id, { to: "withdrawn" })).status, 200);
    assert.equal((await q(`SELECT 1 FROM refunds WHERE payment_id = $1`, [pay2.id])).length, 0);
  });

  test("a refusal refunds the Earth Visa fee only, once, and says so", async () => {
    const app = await application("in_progress");
    const [pay] = await q(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor, currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 260000, 99900, 'INR', NOW()) RETURNING id`,
      [app.id],
    );
    assert.equal((await transition(app.id, { to: "refused" })).status, 200);
    const refunds = await q(`SELECT amount_minor, reason, state FROM refunds WHERE payment_id = $1`, [pay.id]);
    assert.deepEqual(refunds, [{ amount_minor: "99900", reason: "refusal", state: "pending" }]);
    const [out] = await q(
      `SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.transition'`,
      [app.id],
    );
    assert.equal(Number(out.payload.serviceFeeRefundMinor), 99900);

    // A free service has nothing to refund, and the push says nothing about money.
    const free = await application("submitted");
    const [pay2] = await q(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor, currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 260000, 0, 'INR', NOW()) RETURNING id`,
      [free.id],
    );
    assert.equal((await transition(free.id, { to: "refused" })).status, 200);
    assert.equal((await q(`SELECT 1 FROM refunds WHERE payment_id = $1`, [pay2.id])).length, 0);
    const [out2] = await q(
      `SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.transition'`,
      [free.id],
    );
    assert.equal(out2.payload.serviceFeeRefundMinor, null);
  });

  test("bad input and unknown ids", async () => {
    const app = await application("ready");
    assert.equal((await transition(app.id, { to: "draft" })).status, 400);
    assert.equal((await transition(randomUUID(), { to: "submitted" })).status, 404);
    assert.equal((await transition("not-a-uuid", { to: "submitted" })).status, 404);
  });
});

// ── Outcome documents ────────────────────────────────────────────────────────

const PDF = (n: number) => {
  const b = new Uint8Array(new ArrayBuffer(n)).fill(0x20);
  b.set(new TextEncoder().encode("%PDF-1.7\n"));
  return b;
};
const PNG = (n: number) => {
  const b = new Uint8Array(new ArrayBuffer(n));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};

async function putToTicket(upload: { url: string; headers: Record<string, string> }, bytes: Uint8Array<ArrayBuffer>) {
  const token = new URL(upload.url).pathname.split("/").pop()!;
  return devStorage.PUT(new Request(upload.url, { method: "PUT", headers: upload.headers, body: bytes }), ctx({ token }));
}

async function createOutcome(appId: string, body: Record<string, unknown>) {
  return outcomeCreate.POST(req(`/api/ops/applications/${appId}/outcome-documents`, { method: "POST", headers: bearer, body }), ctx({ id: appId }));
}

async function complete(appId: string, docId: string) {
  return outcomeComplete.POST(req(`/x`, { method: "POST", headers: bearer }), ctx({ id: appId, docId }));
}

describe("outcome documents (local storage driver)", { skip }, () => {
  test("ticket -> PUT -> complete marks uploaded and queues outcome_ready once", async () => {
    const app = await application("in_progress");
    assert.equal((await transition(app.id, { to: "approved" })).status, 200);

    const bytes = PDF(4096);
    const created = await createOutcome(app.id, { kind: "visa", filename: "visa.pdf", contentType: "application/pdf", byteSize: bytes.length });
    assert.equal(created.status, 201);
    const { document, upload } = await created.json();
    assert.equal(document.origin, "operator");
    assert.equal(document.status, "awaiting_upload");
    assert.equal(upload.method, "PUT");

    const early = await complete(app.id, document.id);
    assert.equal(early.status, 422);
    assert.equal((await early.json()).code, "upload_missing");

    assert.equal((await putToTicket(upload, bytes)).status, 200);
    const done = await complete(app.id, document.id);
    assert.equal(done.status, 200);
    assert.equal((await done.json()).document.status, "uploaded");
    assert.equal((await complete(app.id, document.id)).status, 200, "complete is idempotent");

    const out = await q(`SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.outcome_ready'`, [app.id]);
    assert.equal(out.length, 1);
    assert.equal(out[0].payload.accountId, app.accountId);
    assert.equal(out[0].payload.documentId, document.id);
    assert.equal(out[0].payload.kind, "visa");

    // The app sees it as an outcome document.
    const detail = await appDetail.GET(req(`/api/ops/applications/${app.id}`, { headers: bearer }), ctx({ id: app.id }));
    const { application: view } = await detail.json();
    assert.equal(view.outcomeDocuments.length, 1);
    assert.equal(view.outcomeDocuments[0].status, "uploaded");
    assert.match(view.outcomeDocuments[0].url, /\/api\/dev\/storage\//);
  });

  test("bytes that are not the declared type are rejected and deleted", async () => {
    const app = await application("refused");
    const bytes = PNG(2048);
    const created = await createOutcome(app.id, { kind: "refusal_letter", filename: "letter.pdf", contentType: "application/pdf", byteSize: bytes.length });
    const { document, upload } = await created.json();
    assert.equal((await putToTicket(upload, bytes)).status, 200);
    const res = await complete(app.id, document.id);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).code, "upload_mismatch");
    const [row] = await q(`SELECT status FROM documents WHERE id = $1`, [document.id]);
    assert.equal(row.status, "rejected");
    assert.equal((await q(`SELECT 1 FROM outbox WHERE application_id = $1 AND topic = 'application.outcome_ready'`, [app.id])).length, 0);
  });

  test("validation: kind, type, size, state", async () => {
    const app = await application("submitted");
    const base = { kind: "visa", filename: "v.pdf", contentType: "application/pdf", byteSize: 4096 };
    assert.equal((await createOutcome(app.id, { ...base, kind: "passport" })).status, 400);
    const heic = await createOutcome(app.id, { ...base, contentType: "image/heic" });
    assert.equal(heic.status, 422);
    assert.equal((await heic.json()).code, "unsupported_type");
    const big = await createOutcome(app.id, { ...base, byteSize: 50 * 1024 * 1024 });
    assert.equal((await big.json()).code, "too_large");
    const draft = await application("collecting");
    const early = await createOutcome(draft.id, base);
    assert.equal(early.status, 409);
    assert.equal((await early.json()).code, "not_editable");
    assert.equal((await createOutcome(randomUUID(), base)).status, 404);
  });

  test("console upload route forwards the bytes to the signed URL", async () => {
    const app = await application("approved");
    const bytes = PDF(3000);
    const created = await createOutcome(app.id, { kind: "visa", filename: "v.pdf", contentType: "application/pdf", byteSize: bytes.length });
    const { document } = await created.json();

    // No server is listening in a test: route the forwarded PUT straight into
    // the dev storage handler, which is what would answer it in development.
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const token = new URL(url).pathname.split("/").pop()!;
      return devStorage.PUT(new Request(url, init), ctx({ token }));
    };
    try {
      const wrongSize = await outcomeContent.PUT(
        req(`/x`, { method: "PUT", headers: { ...bearer, "content-type": "application/pdf" }, body: bytes.slice(0, 2000) }),
        ctx({ id: app.id, docId: document.id }),
      );
      assert.equal(wrongSize.status, 422);
      const put = await outcomeContent.PUT(
        req(`/x`, { method: "PUT", headers: { ...bearer, "content-type": "application/pdf" }, body: bytes }),
        ctx({ id: app.id, docId: document.id }),
      );
      assert.equal(put.status, 204);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal((await complete(app.id, document.id)).status, 200);
  });
});

// ── Enquiries ────────────────────────────────────────────────────────────────

async function enquiry(state = "new") {
  const owner = await account();
  const [e] = await q(
    `INSERT INTO enquiries (account_id, reference_code, kind, state) VALUES ($1, $2, 'support', $3) RETURNING id`,
    [owner, `EQ-T${randomUUID().slice(0, 8).toUpperCase()}`, state],
  );
  await q(`INSERT INTO enquiry_messages (enquiry_id, author, body) VALUES ($1, 'applicant', 'Where is my visa?')`, [e.id]);
  return { id: e.id as string, accountId: owner };
}

async function reply(id: string, body: Record<string, unknown>) {
  return enqMessages.POST(req(`/x`, { method: "POST", headers: bearer, body }), ctx({ id }));
}

describe("enquiry replies", { skip }, () => {
  test("reply sets replied and queues enquiry.replied for the account", async () => {
    const e = await enquiry();
    const res = await reply(e.id, { body: "It was filed on Monday." });
    assert.equal(res.status, 200);
    const { enquiry: out } = await res.json();
    assert.equal(out.state, "replied");
    assert.equal(out.messages.at(-1).author, "operator");
    const rows = await q(`SELECT payload FROM outbox WHERE topic = 'enquiry.replied' AND payload->>'enquiryId' = $1`, [e.id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].payload.accountId, e.accountId);
  });

  test("close with a message closes and notifies; close without one only closes", async () => {
    const a = await enquiry("in_progress");
    assert.equal((await (await reply(a.id, { body: "Done, closing.", close: true })).json()).enquiry.state, "closed");
    assert.equal((await q(`SELECT 1 FROM outbox WHERE topic = 'enquiry.replied' AND payload->>'enquiryId' = $1`, [a.id])).length, 1);

    const b = await enquiry("replied");
    const res = await reply(b.id, { body: "", close: true });
    assert.equal((await res.json()).enquiry.state, "closed");
    assert.equal((await q(`SELECT 1 FROM outbox WHERE topic = 'enquiry.replied' AND payload->>'enquiryId' = $1`, [b.id])).length, 0);
    assert.equal((await q(`SELECT 1 FROM enquiry_messages WHERE enquiry_id = $1 AND author = 'operator'`, [b.id])).length, 0);
  });

  test("empty reply without close is refused; unknown enquiry is 404", async () => {
    const e = await enquiry();
    const res = await reply(e.id, { body: "  " });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, "message_required");
    assert.equal((await reply(randomUUID(), { body: "hi" })).status, 404);
  });
});

// ── access_log ───────────────────────────────────────────────────────────────

describe("access_log", { skip }, () => {
  test("list, detail, document open and enquiry reads are each logged against the operator", async () => {
    const app = await application("in_progress");
    const opId = (await operatorIdFor(null)) ?? null;

    const ref = (await q(`SELECT reference_code FROM applications WHERE id = $1`, [app.id]))[0].reference_code;
    const list = await appsList.GET(req(`/api/ops/applications?q=${ref}`, { headers: bearer }));
    assert.equal((await list.json()).applications.length, 1);

    // An uploaded applicant document, so detail has something to sign.
    const bytes = PNG(2048);
    const { document, upload } = await (await createOutcome(app.id, { kind: "receipt", filename: "r.png", contentType: "image/png", byteSize: bytes.length })).json();
    await putToTicket(upload, bytes);
    await complete(app.id, document.id);

    await appDetail.GET(req(`/api/ops/applications/${app.id}`, { headers: bearer }), ctx({ id: app.id }));
    const open = await docOpen.GET(req(`/x`, { headers: bearer }), ctx({ id: app.id, docId: document.id }));
    assert.equal(open.status, 302);
    assert.match(open.headers.get("location") ?? "", /\/api\/dev\/storage\//);

    const rows = await q(
      `SELECT action, operator_id, subject_account_id, document_id, user_agent FROM access_log WHERE application_id = $1 ORDER BY id`,
      [app.id],
    );
    assert.deepEqual(rows.map((r) => r.action), ["list", "read", "download", "download"]);
    for (const r of rows) {
      assert.equal(r.operator_id, opId);
      assert.equal(r.subject_account_id, app.accountId);
      assert.equal(r.user_agent, "ops-test");
    }
    assert.equal(rows[3].document_id, document.id);

    const e = await enquiry();
    await enqDetail.GET(req(`/x`, { headers: bearer }), ctx({ id: e.id }));
    const er = await q(`SELECT action, reason FROM access_log WHERE subject_account_id = $1`, [e.accountId]);
    assert.deepEqual(er, [{ action: "read", reason: `enquiry:${e.id}` }]);
  });

  test("a document of another application is 404 and logs nothing", async () => {
    const a = await application("approved");
    const b = await application("approved");
    const bytes = PDF(2048);
    const { document, upload } = await (await createOutcome(a.id, { kind: "visa", filename: "v.pdf", contentType: "application/pdf", byteSize: bytes.length })).json();
    await putToTicket(upload, bytes);
    await complete(a.id, document.id);
    const res = await docOpen.GET(req(`/x`, { headers: bearer }), ctx({ id: b.id, docId: document.id }));
    assert.equal(res.status, 404);
    assert.equal((await q(`SELECT 1 FROM access_log WHERE document_id = $1`, [document.id])).length, 0);
  });
});

// ── Corridors ────────────────────────────────────────────────────────────────

describe("corridors", { skip }, () => {
  test("list includes closed corridors; patch edits fees, opening and p50", async () => {
    const { corridorId } = await corridor(false);
    await q(`UPDATE corridors SET closed_reason = 'Fee unknown' WHERE id = $1`, [corridorId]);
    const list = await (await corrList.GET(req(`/api/ops/corridors`, { headers: bearer }))).json();
    const found = list.corridors.find((c: { id: string }) => c.id === corridorId);
    assert.equal(found.isOpen, false);
    assert.equal(found.closedReason, "Fee unknown");
    assert.equal(found.hasPublishedForm, true);

    const patch = (body: unknown) =>
      corrPatch.PATCH(req(`/x`, { method: "PATCH", headers: bearer, body }), ctx({ id: corridorId }));
    const res = await patch({ isOpen: true, govtFeeMinor: 270000, processingDaysP50: 5 });
    assert.equal(res.status, 200);
    const { corridor: c } = await res.json();
    assert.equal(c.isOpen, true);
    assert.equal(c.closedReason, null, "opening clears the stale reason");
    assert.equal(c.govtFeeMinor, 270000);
    assert.equal(c.serviceFeeMinor, 99900, "untouched fields stay");
    assert.equal(c.processingDaysP50, 5);

    assert.equal((await patch({ govtFeeMinor: -1 })).status, 400);
    assert.equal((await patch({ govtFeeMinor: 10.5 })).status, 400);
    assert.equal((await patch({})).status, 400);
    assert.equal((await patch({ processingDaysP50: null })).status, 200);
    assert.equal(
      (await corrPatch.PATCH(req(`/x`, { method: "PATCH", headers: bearer, body: { isOpen: false } }), ctx({ id: randomUUID() }))).status,
      404,
    );
  });
});
