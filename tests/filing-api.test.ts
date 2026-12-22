import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  ORIGIN,
  SKIP_REASON,
  call,
  closeDb,
  completeAnswers,
  db,
  fileBytes,
  newAccount,
  newCorridor,
  type CorridorFixture,
} from "./helpers/filing";

// The applicant API against a real Postgres (TEST_DATABASE_URL) and the local
// storage driver. Skips cleanly without a database so `npm test` stays green.

/* eslint-disable @typescript-eslint/no-explicit-any */
let routes: {
  list: any; item: any; validate: any; withdraw: any; respond: any;
  docs: any; doc: any; complete: any; url: any; storage: any; corridors: any;
};
let A: { id: string; token: string };
let B: { id: string; token: string };
let corridor: CorridorFixture;
let other: CorridorFixture;

const draftBody = (c: CorridorFixture, extra: Record<string, unknown> = {}) => ({
  residenceIso3: c.residenceIso3,
  destinationIso3: c.destinationIso3,
  visaProductId: c.visaProductId,
  ...extra,
});

async function createDraft(token: string, c = corridor, extra: Record<string, unknown> = {}) {
  const r = await call(routes.list.POST, { method: "POST", token, body: draftBody(c, extra) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.application;
}

/** Ticket -> local PUT -> complete, returning the completed document. */
async function upload(token: string, appId: string, kind: string, type: "image/png" | "image/jpeg" | "application/pdf" = "image/png") {
  const size = 2048;
  const t = await call(routes.docs.POST, {
    method: "POST", token, params: { id: appId },
    body: { kind, contentType: type, byteSize: size, filename: `${kind}.png` },
  });
  assert.equal(t.status, 201, JSON.stringify(t.json));
  await putTicket(t.json.upload, fileBytes(type, size));
  const done = await call(routes.complete.POST, {
    method: "POST", token, params: { id: appId, docId: t.json.document.id },
  });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return done.json.document;
}

async function putTicket(ticket: { url: string; headers: Record<string, string> }, bytes: Uint8Array) {
  assert.ok(ticket.url.startsWith(`${ORIGIN}/api/dev/storage/`), ticket.url);
  const token = ticket.url.split("/").pop()!;
  const r = await call(routes.storage.PUT, {
    method: "PUT", params: { token }, headers: ticket.headers, rawBody: bytes as BodyInit,
  });
  return r.status;
}

async function setState(appId: string, from: string, to: string) {
  const c = await db();
  await c.query(
    `UPDATE applications SET state = $2,
       submitted_at = CASE WHEN $2 IN ('submitted','in_progress') THEN NOW() ELSE submitted_at END
     WHERE id = $1`,
    [appId, to],
  );
  await c.query(
    `INSERT INTO status_events (application_id, kind, from_state, to_state, actor_type, summary)
     VALUES ($1, 'transition', $2, $3, 'operator', 'test')`,
    [appId, from, to],
  );
}

describe("filing applicant API", { skip: SKIP_REASON }, () => {
  before(async () => {
    routes = {
      list: await import("../src/app/api/applications/route"),
      item: await import("../src/app/api/applications/[id]/route"),
      validate: await import("../src/app/api/applications/[id]/validate/route"),
      withdraw: await import("../src/app/api/applications/[id]/withdraw/route"),
      respond: await import("../src/app/api/applications/[id]/respond/route"),
      docs: await import("../src/app/api/applications/[id]/documents/route"),
      doc: await import("../src/app/api/applications/[id]/documents/[docId]/route"),
      complete: await import("../src/app/api/applications/[id]/documents/[docId]/complete/route"),
      url: await import("../src/app/api/applications/[id]/documents/[docId]/url/route"),
      storage: await import("../src/app/api/dev/storage/[token]/route"),
      corridors: await import("../src/app/api/corridors/route"),
    };
    A = await newAccount();
    B = await newAccount();
    corridor = await newCorridor();
    other = await newCorridor({ destinationIso3: "KHM" });
  });
  after(closeDb);

  test("401 without a token, with no-store and the contract code", async () => {
    const r = await call(routes.list.GET);
    assert.equal(r.status, 401);
    assert.equal(r.json.code, "unauthenticated");
    assert.equal(r.headers.get("cache-control"), "no-store");
  });

  test("create draft: new group, quoted price, unpaid summary", async () => {
    const app = await createDraft(A.token);
    assert.equal(app.state, "draft");
    assert.match(app.groupId, /^[0-9a-f-]{36}$/);
    assert.notEqual(app.groupId, app.id);
    assert.equal(app.quotedGovtFeeMinor, 233000);
    assert.equal(app.quotedServiceFeeMinor, 99900);
    assert.deepEqual(app.payment, {
      state: "unpaid", amountMinor: 332900, refundAmountMinor: 0, currency: "INR", paidAt: null, checkoutId: null,
    });
    assert.equal(app.actionRequired, null);
    assert.equal(app.travellerName, null);
    assert.equal(app.corridor.processingDaysP50, 4);
    assert.deepEqual(app.corridor.documents.map((d: any) => d.kind), ["passport_bio_page", "photograph"]);
    assert.equal(app.form.uiSchema.version, 2);
    assert.deepEqual(app.documents, []);
    assert.deepEqual(app.outcomeDocuments, []);
  });

  test("groups: join, foreign group, unknown group, other corridor, closed corridor", async () => {
    const first = await createDraft(A.token);
    const second = await createDraft(A.token, corridor, { groupId: first.groupId });
    assert.equal(second.groupId, first.groupId);

    const foreign = await call(routes.list.POST, {
      method: "POST", token: B.token, body: draftBody(corridor, { groupId: first.groupId }),
    });
    assert.equal(foreign.status, 404);
    assert.equal(foreign.json.code, "group_not_found");

    const unknown = await call(routes.list.POST, {
      method: "POST", token: A.token, body: draftBody(corridor, { groupId: randomUUID() }),
    });
    assert.equal(unknown.json.code, "group_not_found");

    const mismatch = await call(routes.list.POST, {
      method: "POST", token: A.token, body: draftBody(other, { groupId: first.groupId }),
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.json.code, "group_mismatch");

    const closed = await newCorridor({ open: false });
    const unavailable = await call(routes.list.POST, { method: "POST", token: A.token, body: draftBody(closed) });
    assert.equal(unavailable.status, 422);
    assert.equal(unavailable.json.code, "corridor_unavailable");

    const noForm = await newCorridor({ form: false });
    const noFormRes = await call(routes.list.POST, { method: "POST", token: A.token, body: draftBody(noForm) });
    assert.equal(noFormRes.json.code, "corridor_unavailable");
  });

  test("Idempotency-Key replays the first response and refuses a different body", async () => {
    const key = randomUUID();
    const one = await call(routes.list.POST, {
      method: "POST", token: A.token, body: draftBody(corridor), headers: { "idempotency-key": key },
    });
    const two = await call(routes.list.POST, {
      method: "POST", token: A.token, body: draftBody(corridor), headers: { "idempotency-key": key },
    });
    assert.equal(one.status, 201);
    assert.equal(two.status, 201);
    assert.equal(two.json.application.id, one.json.application.id);

    const changed = await call(routes.list.POST, {
      method: "POST", token: A.token, body: draftBody(other), headers: { "idempotency-key": key },
    });
    assert.equal(changed.status, 400);

    // Same key, another account: its own namespace, so it runs.
    const otherAccount = await call(routes.list.POST, {
      method: "POST", token: B.token, body: draftBody(corridor), headers: { "idempotency-key": key },
    });
    assert.equal(otherAccount.status, 201);
    assert.notEqual(otherAccount.json.application.id, one.json.application.id);
  });

  test("PATCH replaces whole sections and moves draft to collecting", async () => {
    const app = await createDraft(A.token);
    const one = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { applicant: { surname: "Pundir", given_names: "Aditya" }, contact: { email: "a@example.com" } } },
    });
    assert.equal(one.status, 200);
    assert.equal(one.json.application.state, "collecting");
    assert.equal(one.json.application.travellerName, "Aditya Pundir");

    const two = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { applicant: { surname: "Sharma" } } },
    });
    assert.deepEqual(two.json.application.answers.applicant, { surname: "Sharma" });
    assert.deepEqual(two.json.application.answers.contact, { email: "a@example.com" });
    assert.equal(two.json.application.travellerName, "Sharma");
    const transitions = two.json.application.events.filter((e: any) => e.toState === "collecting");
    assert.equal(transitions.length, 1);

    const bad = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id }, body: { answers: [1] },
    });
    assert.equal(bad.json.code, "invalid_answers");
    const big = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { blob: "x".repeat(300 * 1024) } },
    });
    assert.equal(big.status, 413);
    assert.equal(big.json.code, "answers_too_large");
  });

  test("validate reports JSON-pointer paths, then passes once complete", async () => {
    const app = await createDraft(A.token);
    const empty = await call(routes.validate.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.equal(empty.status, 422);
    assert.equal(empty.json.code, "incomplete");
    const paths = empty.json.fields.map((f: any) => f.path);
    for (const p of ["/travel", "/applicant", "/contact", "/documents"]) assert.ok(paths.includes(p), p);

    const answers = { ...completeAnswers(), documents: {} };
    await call(routes.item.PATCH, { method: "PATCH", token: A.token, params: { id: app.id }, body: { answers } });
    const partial = await call(routes.validate.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.deepEqual(
      partial.json.fields.map((f: any) => f.path).sort(),
      ["/documents/passport_bio_page", "/documents/photograph"],
    );

    // A document id that is not an uploaded document of THIS application.
    const elsewhere = await createDraft(A.token);
    const foreignDoc = await upload(A.token, elsewhere.id, "photograph");
    const bio = await upload(A.token, app.id, "passport_bio_page", "application/pdf");
    await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { documents: { passport_bio_page: { document_id: bio.id }, photograph: { document_id: foreignDoc.id } } } },
    });
    const wrongRef = await call(routes.validate.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.deepEqual(wrongRef.json.fields, [
      { path: "/documents/photograph/document_id", message: "Upload this document again.", rule: "document" },
    ]);

    // Right document, wrong slot.
    await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { documents: { passport_bio_page: { document_id: bio.id }, photograph: { document_id: bio.id } } } },
    });
    const wrongKind = await call(routes.validate.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.equal(wrongKind.json.fields[0].path, "/documents/photograph/document_id");

    const photo = await upload(A.token, app.id, "photograph");
    await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id },
      body: { answers: { documents: { passport_bio_page: { document_id: bio.id }, photograph: { document_id: photo.id } } } },
    });
    const ok = await call(routes.validate.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { ok: true });
  });

  test("documents: ticket, local PUT, complete, url, delete", async () => {
    const app = await createDraft(A.token);

    const heic = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/heic", byteSize: 4096 },
    });
    assert.equal(heic.status, 422);
    assert.equal(heic.json.code, "unsupported_type");
    assert.ok(heic.json.allowed.includes("image/jpeg"));
    const huge = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/png", byteSize: 50 * 1024 * 1024 },
    });
    assert.equal(huge.json.code, "too_large");
    assert.equal(typeof huge.json.maxBytes, "number");
    const tiny = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/png", byteSize: 10 },
    });
    assert.equal(tiny.json.code, "too_small");

    const t = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/png", byteSize: 4096, filename: "../../me.png" },
    });
    assert.equal(t.status, 201);
    assert.equal(t.json.document.status, "awaiting_upload");
    assert.equal(t.json.document.origin, "applicant");
    assert.equal(t.json.document.filename, "me.png");
    assert.equal(t.json.upload.method, "PUT");
    assert.equal(t.json.upload.headers["content-type"], "image/png");
    const docId = t.json.document.id;

    // Complete before any bytes arrived.
    const early = await call(routes.complete.POST, { method: "POST", token: A.token, params: { id: app.id, docId } });
    assert.equal(early.status, 422);
    assert.equal(early.json.code, "upload_missing");

    // Not yet uploaded: no URL.
    const noUrl = await call(routes.url.GET, { token: A.token, params: { id: app.id, docId } });
    assert.equal(noUrl.status, 409);
    assert.equal(noUrl.json.code, "not_uploaded");

    // The signed PUT binds size and type.
    assert.equal(await putTicket(t.json.upload, fileBytes("image/png", 100)), 400);
    assert.equal(
      await putTicket({ ...t.json.upload, headers: { "content-type": "image/jpeg" } }, fileBytes("image/png", 4096)),
      403,
    );
    assert.equal(await putTicket(t.json.upload, fileBytes("image/png", 4096)), 200);
    assert.equal(await putTicket(t.json.upload, fileBytes("image/png", 4096)), 412);

    const done = await call(routes.complete.POST, { method: "POST", token: A.token, params: { id: app.id, docId } });
    assert.equal(done.status, 200);
    assert.equal(done.json.document.status, "uploaded");
    assert.ok(done.json.document.uploadedAt);
    // Repeat is harmless.
    const again = await call(routes.complete.POST, { method: "POST", token: A.token, params: { id: app.id, docId } });
    assert.equal(again.status, 200);

    const u = await call(routes.url.GET, { token: A.token, params: { id: app.id, docId } });
    assert.equal(u.status, 200);
    assert.ok(Date.parse(u.json.expiresAt) > Date.now());
    const got = await call(routes.storage.GET, { params: { token: u.json.url.split("/").pop() } });
    assert.equal(got.status, 200);
    assert.equal(got.headers.get("content-type"), "image/png");
    assert.match(got.headers.get("content-disposition") ?? "", /filename="me.png"/);
    assert.equal((await got.res.arrayBuffer()).byteLength, 4096);
    // A download token cannot be used to upload.
    const misuse = await call(routes.storage.PUT, {
      method: "PUT", params: { token: u.json.url.split("/").pop() }, headers: { "content-type": "image/png" },
      rawBody: fileBytes("image/png", 4096) as BodyInit,
    });
    assert.equal(misuse.status, 403);

    const listed = await call(routes.item.GET, { token: A.token, params: { id: app.id } });
    assert.equal(listed.json.application.documentCount, 1);

    const del = await call(routes.doc.DELETE, { method: "DELETE", token: A.token, params: { id: app.id, docId } });
    assert.equal(del.status, 204);
    assert.equal(del.headers.get("cache-control"), "no-store");
    const gone = await call(routes.url.GET, { token: A.token, params: { id: app.id, docId } });
    assert.equal(gone.status, 404);
    const stale = await call(routes.storage.GET, { params: { token: u.json.url.split("/").pop() } });
    assert.equal(stale.status, 404);
    const c = await db();
    const queued = await c.query("SELECT 1 FROM storage_deletions WHERE object_key LIKE $1", [`applications/${app.id}/%`]);
    assert.equal(queued.rowCount, 0, "inline delete clears the queue row");
  });

  test("quotas: documents per application, bytes per account, tickets per hour, applications per account", async () => {
    const C = await newAccount();
    const app = await createDraft(C.token);
    const c = await db();
    const ticket = (byteSize = 4096) =>
      call(routes.docs.POST, {
        method: "POST", token: C.token, params: { id: app.id },
        body: { kind: "photograph", contentType: "image/png", byteSize },
      });
    const fill = (n: number, size: number, status = "uploaded", ago = "2 hours") =>
      c.query(
        `INSERT INTO documents (application_id, kind, origin, s3_bucket, s3_key, content_type, byte_size, status, created_at)
         SELECT $1, 'photograph', 'applicant', 'test', 'quota/' || gen_random_uuid(), 'image/png', $2, $3, NOW() - $4::interval
         FROM generate_series(1, $5)`,
        [app.id, size, status, ago, n],
      );

    // 40 per application; rejected uploads do not count.
    await fill(39, 4096);
    await fill(5, 4096, "rejected");
    assert.equal((await ticket()).status, 201);
    const full = await ticket();
    assert.equal(full.status, 422);
    assert.equal(full.json.code, "document_limit");
    await c.query(`DELETE FROM documents WHERE application_id = $1`, [app.id]);

    // 1 GB of declared bytes across the account.
    await fill(1, 1024 * 1024 * 1024 - 8192);
    assert.equal((await ticket(4096)).status, 201);
    const over = await ticket(8192);
    assert.equal(over.status, 422);
    assert.equal(over.json.code, "storage_limit");
    await c.query(`DELETE FROM documents WHERE application_id = $1`, [app.id]);

    // 120 tickets an hour, rejected ones included.
    await fill(120, 4096, "rejected", "10 minutes");
    const fast = await ticket();
    assert.equal(fast.status, 429);
    assert.equal(fast.json.code, "rate_limited");
    await c.query(`DELETE FROM documents WHERE application_id = $1`, [app.id]);
    assert.equal((await ticket()).status, 201);

    // 50 applications started in 24 hours.
    await c.query(
      `INSERT INTO applications (account_id, corridor_id, form_version_id, reference_code, group_id,
         quoted_govt_fee_minor, quoted_service_fee_minor, quoted_currency, state)
       SELECT account_id, corridor_id, form_version_id, 'Q' || substr(md5(random()::text), 1, 11),
         gen_random_uuid(), 0, 0, quoted_currency, 'withdrawn'
       FROM applications, generate_series(1, 49) WHERE id = $1`,
      [app.id],
    );
    const tooMany = await call(routes.list.POST, { method: "POST", token: C.token, body: draftBody(corridor) });
    assert.equal(tooMany.status, 429);
    assert.equal(tooMany.json.code, "application_limit");
    // Another account is unaffected.
    await createDraft(B.token);
  });

  test("complete rejects bytes whose type or size does not match", async () => {
    const app = await createDraft(A.token);
    const t = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/png", byteSize: 2048 },
    });
    // A JPEG body under a PNG ticket: the PUT is honest about its header but the
    // bytes are not what was declared.
    const token = t.json.upload.url.split("/").pop();
    const { writeLocalObject } = await import("../src/lib/filing/storage");
    const claims = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
    await writeLocalObject(claims.k, fileBytes("image/jpeg", 2048), "image/png");
    const r = await call(routes.complete.POST, {
      method: "POST", token: A.token, params: { id: app.id, docId: t.json.document.id },
    });
    assert.equal(r.status, 422);
    assert.equal(r.json.code, "upload_mismatch");
    const doc = (await call(routes.item.GET, { token: A.token, params: { id: app.id } })).json.application.documents[0];
    assert.equal(doc.status, "rejected");

    const t2 = await call(routes.docs.POST, {
      method: "POST", token: A.token, params: { id: app.id },
      body: { kind: "photograph", contentType: "image/png", byteSize: 2048 },
    });
    const claims2 = JSON.parse(Buffer.from(t2.json.upload.url.split("/").pop().split(".")[0], "base64url").toString());
    await writeLocalObject(claims2.k, fileBytes("image/png", 3000), "image/png");
    const r2 = await call(routes.complete.POST, {
      method: "POST", token: A.token, params: { id: app.id, docId: t2.json.document.id },
    });
    assert.equal(r2.json.code, "upload_mismatch");
  });

  test("withdraw: draft and collecting yes, ready+paid starts a full refund, filed no", async () => {
    const draft = await createDraft(A.token);
    const w = await call(routes.withdraw.POST, {
      method: "POST", token: A.token, params: { id: draft.id }, body: { reason: "Plans changed" },
    });
    assert.equal(w.status, 200);
    assert.equal(w.json.application.state, "withdrawn");
    const twice = await call(routes.withdraw.POST, { method: "POST", token: A.token, params: { id: draft.id } });
    assert.equal(twice.status, 409);
    assert.equal(twice.json.code, "not_withdrawable");

    // Paid and waiting for an operator.
    const paid = await createDraft(A.token);
    const c = await db();
    const pay = await c.query<{ id: string }>(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor,
         currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 233000, 99900, 'INR', NOW()) RETURNING id`,
      [paid.id],
    );
    await setState(paid.id, "draft", "ready");
    const before = (await call(routes.item.GET, { token: A.token, params: { id: paid.id } })).json.application;
    assert.equal(before.payment.state, "paid");
    assert.equal(before.payment.amountMinor, 332900);

    const wp = await call(routes.withdraw.POST, { method: "POST", token: A.token, params: { id: paid.id } });
    assert.equal(wp.status, 200);
    assert.equal(wp.json.application.state, "withdrawn");
    assert.equal(wp.json.application.payment.state, "refund_pending");
    const refunds = await c.query(
      "SELECT amount_minor, reason, state FROM refunds WHERE payment_id = $1", [pay.rows[0].id],
    );
    assert.deepEqual(refunds.rows, [{ amount_minor: "332900", reason: "withdrawn_before_filing", state: "pending" }]);
    const outbox = await c.query(
      "SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.transition'", [paid.id],
    );
    assert.equal(outbox.rowCount, 1);
    assert.equal(outbox.rows[0].payload.accountId, A.id);
    assert.equal(outbox.rows[0].payload.to, "withdrawn");
    assert.equal(outbox.rows[0].payload.from, "ready");

    const filed = await createDraft(A.token);
    await setState(filed.id, "draft", "submitted");
    const wf = await call(routes.withdraw.POST, { method: "POST", token: A.token, params: { id: filed.id } });
    assert.equal(wf.status, 409);
    assert.equal(wf.json.code, "not_withdrawable");

    // A total-0 "paid" application (free ETA, no service fee) has nothing to
    // give back: it withdraws without a refunds row, which would violate
    // amount_minor > 0.
    const free = await createDraft(A.token);
    const freePay = await c.query<{ id: string }>(
      `INSERT INTO payments (application_id, state, collection_mode, govt_fee_minor, service_fee_minor,
         currency, captured_at)
       VALUES ($1, 'captured', 'earthvisa_collects', 0, 0, 'INR', NOW()) RETURNING id`,
      [free.id],
    );
    await setState(free.id, "draft", "ready");
    const wz = await call(routes.withdraw.POST, { method: "POST", token: A.token, params: { id: free.id } });
    assert.equal(wz.status, 200);
    assert.equal(wz.json.application.state, "withdrawn");
    assert.equal(wz.json.application.payment.state, "paid");
    const none = await c.query("SELECT 1 FROM refunds WHERE payment_id = $1", [freePay.rows[0].id]);
    assert.equal(none.rowCount, 0);
  });

  test("respond: blocked returns to the state it was blocked from", async () => {
    const app = await createDraft(A.token);
    await setState(app.id, "draft", "submitted");
    await setState(app.id, "submitted", "blocked");
    const c = await db();
    await c.query(
      `INSERT INTO status_events (application_id, kind, actor_type, summary, detail)
       VALUES ($1, 'contact', 'operator', 'Earth Visa needs something', $2::jsonb)`,
      [app.id, JSON.stringify({ message: "Please upload a clearer photo", documentKinds: ["photograph"] })],
    );
    const blocked = (await call(routes.item.GET, { token: A.token, params: { id: app.id } })).json.application;
    assert.equal(blocked.actionRequired.message, "Please upload a clearer photo");
    assert.deepEqual(blocked.actionRequired.documentKinds, ["photograph"]);

    // Editable while blocked.
    const patch = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id }, body: { answers: { contact: { email: "b@example.com" } } },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.json.application.state, "blocked");

    const r = await call(routes.respond.POST, {
      method: "POST", token: A.token, params: { id: app.id }, body: { message: "Done" },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.application.state, "submitted");
    assert.equal(r.json.application.actionRequired, null);
    const last = r.json.application.events.at(-1);
    assert.equal(last.fromState, "blocked");
    assert.equal(last.toState, "submitted");
    assert.equal(last.actorType, "applicant");
    const outbox = await c.query(
      "SELECT payload FROM outbox WHERE application_id = $1 AND topic = 'application.transition'", [app.id],
    );
    assert.equal(outbox.rows[0].payload.accountId, A.id);

    const again = await call(routes.respond.POST, { method: "POST", token: A.token, params: { id: app.id } });
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "not_blocked");

    // No longer editable once back with the operator.
    const locked = await call(routes.item.PATCH, {
      method: "PATCH", token: A.token, params: { id: app.id }, body: { answers: { contact: {} } },
    });
    assert.equal(locked.json.code, "not_editable");
  });

  test("another account gets 404 on every application route", async () => {
    const app = await createDraft(A.token);
    const doc = await upload(A.token, app.id, "photograph");
    const id = app.id;
    const docId = doc.id;
    const attempts = [
      await call(routes.item.GET, { token: B.token, params: { id } }),
      await call(routes.item.PATCH, { method: "PATCH", token: B.token, params: { id }, body: { answers: { x: {} } } }),
      await call(routes.validate.POST, { method: "POST", token: B.token, params: { id } }),
      await call(routes.withdraw.POST, { method: "POST", token: B.token, params: { id } }),
      await call(routes.respond.POST, { method: "POST", token: B.token, params: { id } }),
      await call(routes.docs.POST, {
        method: "POST", token: B.token, params: { id },
        body: { kind: "photograph", contentType: "image/png", byteSize: 2048 },
      }),
      await call(routes.complete.POST, { method: "POST", token: B.token, params: { id, docId } }),
      await call(routes.url.GET, { token: B.token, params: { id, docId } }),
      await call(routes.doc.DELETE, { method: "DELETE", token: B.token, params: { id, docId } }),
    ];
    for (const r of attempts) {
      assert.equal(r.status, 404, JSON.stringify(r.json));
      assert.equal(r.json.code, "not_found");
      assert.equal(r.headers.get("cache-control"), "no-store");
    }
    const list = await call(routes.list.GET, { token: B.token });
    assert.ok(!list.json.applications.some((a: any) => a.id === id));

    // A's application is untouched.
    const mine = (await call(routes.item.GET, { token: A.token, params: { id } })).json.application;
    assert.equal(mine.state, "draft");
    assert.equal(mine.documents.length, 1);
  });

  test("list is newest first with summaries only", async () => {
    const fresh = await newAccount();
    const one = await createDraft(fresh.token);
    const two = await createDraft(fresh.token);
    const r = await call(routes.list.GET, { token: fresh.token });
    assert.deepEqual(r.json.applications.map((a: any) => a.id), [two.id, one.id]);
    assert.equal(r.json.applications[0].form, undefined);
    assert.equal(r.json.applications[0].answers, undefined);
  });

  test("enquiries: applicationId must be the caller's own, every response no-store", async () => {
    const enquiries = await import("../src/app/api/enquiries/route");
    const app = await createDraft(A.token);
    const body = { kind: "support", subject: {}, message: "Where is my visa?", applicationId: app.id };

    const stranger = await call(enquiries.POST, { method: "POST", token: B.token, body });
    assert.equal(stranger.status, 404);
    assert.equal(stranger.json.code, "not_found");
    assert.equal(stranger.headers.get("cache-control"), "no-store");

    const owner = await call(enquiries.POST, { method: "POST", token: A.token, body });
    assert.equal(owner.status, 201);
    assert.equal(owner.json.enquiry.applicationId, app.id);
    const c = await db();
    const note = await c.query(
      "SELECT payload FROM outbox WHERE topic = 'enquiry.created' AND payload->>'enquiryId' = $1",
      [owner.json.enquiry.id],
    );
    assert.equal(note.rows[0].payload.accountId, A.id);
    const messages = await import("../src/app/api/enquiries/[id]/messages/route");
    const sent = await call(messages.POST, {
      method: "POST", token: A.token, params: { id: owner.json.enquiry.id }, body: { body: "Any news?" },
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const msgNote = await c.query(
      "SELECT payload FROM outbox WHERE topic = 'enquiry.message' AND payload->>'enquiryId' = $1",
      [owner.json.enquiry.id],
    );
    assert.equal(msgNote.rows[0].payload.accountId, A.id);

    const anon = await call(enquiries.GET);
    assert.equal(anon.status, 401);
    assert.equal(anon.headers.get("cache-control"), "no-store");
  });

  test("corridors lists only open corridors with a published form", async () => {
    const closed = await newCorridor({ open: false });
    const formless = await newCorridor({ form: false });
    const r = await call(routes.corridors.GET, { path: "/api/corridors?residence=IND" });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /public/);
    const ids = r.json.corridors.map((c: any) => c.id);
    assert.ok(ids.includes(corridor.id));
    assert.ok(!ids.includes(closed.id));
    assert.ok(!ids.includes(formless.id));
    const row = r.json.corridors.find((c: any) => c.id === corridor.id);
    assert.deepEqual(
      { gov: row.govtFeeMinor, svc: row.serviceFeeMinor, cur: row.currency, min: row.processingDaysMin, max: row.processingDaysMax, stay: row.maxStayDays, entries: row.entries, paidBy: row.govtFeePaidBy },
      { gov: 233000, svc: 99900, cur: "INR", min: 3, max: 5, stay: 90, entries: "single", paidBy: "earthvisa" },
    );
    const elsewhere = await call(routes.corridors.GET, { path: "/api/corridors?residence=ARE" });
    assert.ok(!elsewhere.json.corridors.some((c: any) => c.id === corridor.id));
    const bad = await call(routes.corridors.GET, { path: "/api/corridors?residence=India" });
    assert.equal(bad.status, 400);
  });
});
