import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { makeSql } from "../src/lib/db";
import { createSession, setAppleRefreshToken } from "../src/lib/auth/store";
import {
  appleTokenConfig,
  decryptRefreshToken,
  encryptRefreshToken,
  exchangeAuthorizationCode,
} from "../src/lib/auth/apple-tokens";
import * as devicesRoute from "../src/app/api/devices/route";
import * as deviceRoute from "../src/app/api/devices/[token]/route";
import * as signout from "../src/app/api/auth/signout/route";
import * as accountRoute from "../src/app/api/auth/account/route";
import * as outbox from "../src/lib/notify/outbox";
import * as apns from "../src/lib/notify/apns";
import * as cron from "../src/app/api/cron/outbox/route";
import * as housekeeping from "../src/lib/notify/housekeeping";
import { GET as aasa } from "../src/app/.well-known/apple-app-site-association/route";

// Devices, account deletion, the outbox sender (fake email + a real HTTP/2
// APNs stand-in on localhost), cron auth, housekeeping and the AASA file,
// against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ev_accounts \
//     node --import tsx --test tests/notify-outbox.test.ts

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : "TEST_DATABASE_URL is not set (needs a migrated Postgres)";
if (DB) process.env.DATABASE_URL = DB;
const env = process.env as Record<string, string | undefined>;

const hexToken = () => randomBytes(32).toString("hex");
const p8 = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function req(token: string | null, init: RequestInit & { headers?: Record<string, string> } = {}): Request {
  return new Request("http://localhost/api", {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
}

/** Verifies a compact ES256 JWT against the public half of `pem`. */
function verifyJwt(jwt: string, pem: string): { header: Record<string, unknown>; claims: Record<string, unknown> } {
  const [h, c, s] = jwt.split(".");
  const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key: createPublicKey(pem), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  assert.ok(ok, "JWT signature verifies with the configured key");
  return {
    header: JSON.parse(Buffer.from(h, "base64url").toString()),
    claims: JSON.parse(Buffer.from(c, "base64url").toString()),
  };
}

describe("devices, deletion, outbox", { skip }, () => {
  const sql = makeSql();
  let corridorId: string;
  let formVersionId: string;

  before(async () => {
    delete env.RESEND_API_KEY;
    delete env.GMAIL_DELEGATED_USER;

    const product = `test-${randomUUID().slice(0, 8)}`;
    [{ id: corridorId }] = await sql`
      INSERT INTO corridors (residence_iso3, destination_iso3, visa_product_id, visa_type, display_name,
                             channel, govt_fee_minor, service_fee_minor, currency)
      VALUES ('IND', 'VNM', ${product}, 'e-Visa', 'Vietnam e-Visa', 'e_visa', 100, 100, 'INR')
      RETURNING id`;
    [{ id: formVersionId }] = await sql`
      INSERT INTO form_versions (corridor_id, version, json_schema, ui_schema, checksum)
      VALUES (${corridorId}::uuid, 1, '{}'::jsonb, '{}'::jsonb, 'x') RETURNING id`;
  });

  async function account(email: string | null = null) {
    const [{ id }] = await sql`
      INSERT INTO accounts (email, email_verified) VALUES (${email}, ${email !== null}) RETURNING id`;
    return { id: id as string, token: await createSession(id) };
  }

  async function application(accountId: string) {
    const [{ id }] = await sql`
      INSERT INTO applications (account_id, corridor_id, form_version_id, reference_code, quoted_currency, state)
      VALUES (${accountId}::uuid, ${corridorId}::uuid, ${formVersionId}::uuid,
              ${`EV-${randomUUID().slice(0, 8).toUpperCase()}`}, 'INR', 'collecting')
      RETURNING id`;
    return id as string;
  }

  const register = (session: string, token: string, environment = "sandbox") =>
    devicesRoute.POST(
      req(session, {
        method: "POST",
        body: JSON.stringify({ token, platform: "ios", environment, bundleId: "in.earthvisa.app" }),
      }),
    );
  const removeDevice = (session: string, token: string) =>
    deviceRoute.DELETE(req(session, { method: "DELETE" }), { params: Promise.resolve({ token }) });

  test("devices: register, move between accounts, delete only your own", async () => {
    const a = await account();
    const b = await account();
    const token = hexToken();

    assert.equal((await register(a.token, token)).status, 204);
    assert.equal((await register(a.token, "not-hex")).status, 400);
    assert.equal((await register("dead-session", token)).status, 401);
    const bad = await devicesRoute.POST(
      req(a.token, { method: "POST", body: JSON.stringify({ token, platform: "android", environment: "sandbox", bundleId: "x.y" }) }),
    );
    assert.equal(bad.status, 400);

    // Another account cannot delete it, and learns nothing: 404.
    const foreign = await removeDevice(b.token, token);
    assert.equal(foreign.status, 404);
    assert.equal(foreign.headers.get("cache-control"), "no-store");
    assert.equal((await sql`SELECT 1 FROM devices WHERE token = ${token}`).length, 1);

    // Registering from B moves the phone to B.
    assert.equal((await register(b.token, token, "production")).status, 204);
    const [row] = await sql`SELECT account_id, environment FROM devices WHERE token = ${token}`;
    assert.deepEqual([row.account_id, row.environment], [b.id, "production"]);
    assert.equal((await removeDevice(a.token, token)).status, 404);
    assert.equal((await removeDevice(b.token, token)).status, 204);
    assert.equal((await sql`SELECT 1 FROM devices WHERE token = ${token}`).length, 0);
  });

  test("signout deletes the device named in X-Device-Token, only for that session's account", async () => {
    const a = await account();
    const b = await account();
    const mine = hexToken();
    const theirs = hexToken();
    await register(a.token, mine);
    await register(b.token, theirs);

    // A cannot sign out B's phone.
    const other = await account();
    await signout.POST(req(other.token, { method: "POST", headers: { "x-device-token": theirs } }));
    assert.equal((await sql`SELECT 1 FROM devices WHERE token = ${theirs}`).length, 1);

    const res = await signout.POST(req(a.token, { method: "POST", headers: { "x-device-token": mine } }));
    assert.equal(res.status, 200);
    assert.equal((await sql`SELECT 1 FROM devices WHERE token = ${mine}`).length, 0);
    assert.equal((await sql`SELECT 1 FROM auth_sessions s JOIN accounts a ON a.id = s.account_id WHERE a.id = ${a.id}::uuid`).length, 0);
  });

  test("account deletion: devices, pending notification rows and stored files go; Apple token is revoked", async () => {
    const key = p8();
    const realFetch = globalThis.fetch;
    const revoked: URLSearchParams[] = [];
    Object.assign(env, {
      APPLE_TEAM_ID: "TEAM123456",
      APPLE_KEY_ID: "KEY1234567",
      APPLE_PRIVATE_KEY: key.replace(/\n/g, "\\n"),
      APPLE_TOKEN_ENC_KEY: randomBytes(32).toString("base64"),
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "https://appleid.apple.com/auth/revoke") {
        revoked.push(new URLSearchParams(String(init?.body)));
        return new Response(null, { status: 200 });
      }
      return realFetch(input, init);
    }) as typeof fetch;

    try {
      const victim = await account(`gone-${randomUUID().slice(0, 8)}@example.com`);
      const bystander = await account();
      await setAppleRefreshToken(victim.id, encryptRefreshToken("r.refresh-token", victim.id, appleTokenConfig()!));
      const [stored] = await sql`SELECT apple_refresh_token_enc FROM accounts WHERE id = ${victim.id}::uuid`;
      assert.ok(!String(stored.apple_refresh_token_enc).includes("refresh-token"), "stored encrypted");

      const device = hexToken();
      await register(victim.token, device);
      await register(bystander.token, hexToken());
      const app = await application(victim.id);
      const key1 = `docs/${randomUUID()}.pdf`;
      await sql`
        INSERT INTO documents (application_id, kind, s3_bucket, s3_key, content_type, byte_size)
        VALUES (${app}::uuid, 'passport_bio_page', 'test-bucket', ${key1}, 'application/pdf', 2048)`;
      const payload = (id: string) => JSON.stringify({ accountId: id, applicationId: app });
      const [{ id: pending }] = await sql`
        INSERT INTO outbox (topic, payload, application_id) VALUES ('application.paid', ${payload(victim.id)}::jsonb, ${app}::uuid) RETURNING id`;
      const [{ id: published }] = await sql`
        INSERT INTO outbox (topic, payload, published_at) VALUES ('application.paid', ${payload(victim.id)}::jsonb, NOW()) RETURNING id`;
      const [{ id: otherTopic }] = await sql`
        INSERT INTO outbox (topic, payload) VALUES ('storage.purge', ${payload(victim.id)}::jsonb) RETURNING id`;
      const [{ id: bystanderRow }] = await sql`
        INSERT INTO outbox (topic, payload) VALUES ('application.paid', ${payload(bystander.id)}::jsonb) RETURNING id`;

      const res = await accountRoute.DELETE(req(victim.token, { method: "DELETE" }));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");

      assert.equal((await sql`SELECT 1 FROM accounts WHERE id = ${victim.id}::uuid`).length, 0);
      assert.equal((await sql`SELECT 1 FROM devices WHERE token = ${device}`).length, 0);
      assert.equal((await sql`SELECT 1 FROM applications WHERE id = ${app}::uuid`).length, 0);
      const left = (await sql`SELECT id FROM outbox WHERE id = ANY(${[pending, published, otherTopic, bystanderRow]}::bigint[])`).map(
        (r) => String(r.id),
      );
      assert.deepEqual(left.sort(), [published, otherTopic, bystanderRow].map(String).sort());
      // No storage driver in tests, so the object stays queued for the sweep.
      const [queued] = await sql`SELECT reason, attempts FROM storage_deletions WHERE bucket = 'test-bucket' AND object_key = ${key1}`;
      assert.equal(queued.reason, "account_deleted");
      assert.equal(revoked.length, 1);
      assert.equal(revoked[0].get("token"), "r.refresh-token");
      assert.equal(revoked[0].get("token_type_hint"), "refresh_token");
      assert.equal(revoked[0].get("client_id"), "in.earthvisa.app");
      const { header, claims } = verifyJwt(revoked[0].get("client_secret")!, key);
      assert.equal(header.kid, "KEY1234567");
      assert.equal(claims.iss, "TEAM123456");
      assert.equal(claims.aud, "https://appleid.apple.com");
      assert.equal(claims.sub, "in.earthvisa.app");

      // A dead token cannot delete anything.
      assert.equal((await accountRoute.DELETE(req(victim.token, { method: "DELETE" }))).status, 401);
    } finally {
      globalThis.fetch = realFetch;
      for (const k of ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY", "APPLE_TOKEN_ENC_KEY"]) delete env[k];
    }
  });

  test("Apple code exchange checks the subject and returns the refresh token", async () => {
    const key = p8();
    const cfg = appleTokenConfig({
      APPLE_TEAM_ID: "TEAM123456",
      APPLE_KEY_ID: "KEY1234567",
      APPLE_PRIVATE_KEY: key,
      APPLE_TOKEN_ENC_KEY: randomBytes(32).toString("base64"),
    })!;
    const idToken = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
    let form = new URLSearchParams();
    const fake = (sub: string) =>
      (async (_: RequestInfo | URL, init?: RequestInit) => {
        form = new URLSearchParams(String(init?.body));
        return Response.json({ refresh_token: "r.abc", id_token: idToken(sub) });
      }) as typeof fetch;

    assert.equal(await exchangeAuthorizationCode("c.code", "apple-sub", cfg, fake("apple-sub")), "r.abc");
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("code"), "c.code");
    verifyJwt(form.get("client_secret")!, key);
    await assert.rejects(exchangeAuthorizationCode("c.code", "apple-sub", cfg, fake("someone-else")));

    const enc = encryptRefreshToken("r.abc", "acct-1", cfg);
    assert.equal(decryptRefreshToken(enc, "acct-1", cfg), "r.abc");
    assert.throws(() => decryptRefreshToken(enc, "acct-2", cfg), "bound to the account");
    assert.throws(() => appleTokenConfig({ APPLE_TEAM_ID: "TEAM123456" }), /required/);
  });

  describe("outbox sender", () => {
    let server: http2.Http2Server;
    let origin: string;
    const received: { path: string; headers: http2.IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
    const deadTokens = new Set<string>();
    const key = p8();

    before(async () => {
      // A stand-in for APNs: cleartext HTTP/2 on localhost, same protocol.
      server = http2.createServer();
      server.on("stream", (stream, headers) => {
        let body = "";
        stream.setEncoding("utf8");
        stream.on("data", (c: string) => (body += c));
        stream.on("end", () => {
          const path = String(headers[":path"]);
          received.push({ path, headers, body: JSON.parse(body) });
          const token = path.split("/").pop()!;
          if (deadTokens.has(token)) {
            stream.respond({ ":status": 410, "content-type": "application/json" });
            stream.end(JSON.stringify({ reason: "Unregistered" }));
          } else {
            stream.respond({ ":status": 200 });
            stream.end();
          }
        });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    after(() => server.close());

    test("sends email then push, deletes devices APNs calls dead, skips the applicant's own moves", async () => {
      // Clear rows other tests left due, so this batch is exactly ours.
      await sql`UPDATE outbox SET published_at = NOW() WHERE published_at IS NULL`;
      const email = `push-${randomUUID().slice(0, 8)}@example.com`;
      const person = await account(email);
      const live = hexToken();
      const dead = hexToken();
      deadTokens.add(dead);
      await register(person.token, live);
      await register(person.token, dead, "production");
      const app = await application(person.id);
      const insert = async (topic: string, extra: Record<string, unknown> = {}) => {
        const payload = JSON.stringify({ accountId: person.id, applicationId: app, ...extra });
        const [{ id }] = await sql`
          INSERT INTO outbox (topic, payload, application_id) VALUES (${topic}, ${payload}::jsonb, ${app}::uuid) RETURNING id`;
        return String(id);
      };
      const approved = await insert("application.transition", { from: "in_progress", to: "approved", actor: "operator" });
      const own = await insert("application.transition", { from: "draft", to: "withdrawn", actor: "applicant" });
      const ready = await insert("application.ready");

      const mails: { to: string; subject: string; text: string; html?: string }[] = [];
      const sender = apns.createApnsSender(
        { ...apns.apnsConfig({ APNS_KEY_P8: key, APNS_KEY_ID: "APNSKEY123", APNS_TEAM_ID: "TEAM123456" })! },
        { sandbox: origin, production: origin },
      );
      try {
        const run = await outbox.processOutbox({
          transports: { sendEmail: async (m) => void mails.push(m), push: sender, opsEmail: "ops@earthvisa.in" },
        });
        assert.deepEqual(run, { claimed: 3, published: 3, failed: 0 });
      } finally {
        sender.close();
      }

      // Applicant: one email, one push per device.
      const toPerson = mails.filter((m) => m.to === email);
      assert.equal(toPerson.length, 1);
      assert.equal(toPerson[0].subject, "Your Vietnam visa is ready");
      assert.match(toPerson[0].text, /Open Earth Visa to download it\./);
      assert.ok(!/[\u2013\u2014]/.test(toPerson[0].text + toPerson[0].html));
      assert.equal(received.length, 2);
      const push = received.find((r) => r.path === `/3/device/${live}`)!;
      assert.deepEqual(push.body, {
        aps: { alert: { title: "Your Vietnam visa is ready", body: "Open Earth Visa to download it." }, sound: "default", "thread-id": app },
        route: `application:${app}`,
      });
      assert.equal(push.headers["apns-topic"], "in.earthvisa.app");
      assert.equal(push.headers["apns-push-type"], "alert");
      const jwt = verifyJwt(String(push.headers.authorization).replace(/^bearer /, ""), key);
      assert.deepEqual([jwt.header.kid, jwt.claims.iss], ["APNSKEY123", "TEAM123456"]);

      // 410 deleted the dead device; the live one stays.
      const tokens = (await sql`SELECT token FROM devices WHERE account_id = ${person.id}::uuid`).map((r) => r.token);
      assert.deepEqual(tokens, [live]);

      // Ops got the ready email, with no applicant details in it.
      const toOps = mails.filter((m) => m.to === "ops@earthvisa.in");
      assert.equal(toOps.length, 1);
      assert.match(toOps[0].subject, /^Ready to file: EV-/);
      assert.ok(!toOps[0].text.includes(email));

      const rows = await sql`SELECT id, published_at, last_error FROM outbox WHERE id = ANY(${[approved, own, ready]}::bigint[]) ORDER BY id`;
      assert.ok(rows.every((r) => r.published_at !== null));
      assert.match(String(rows.find((r) => String(r.id) === approved)!.last_error), /push 410 Unregistered/);
      assert.match(String(rows.find((r) => String(r.id) === own)!.last_error), /nothing to send/);
    });

    test("an email failure leaves the row unpublished with a backoff and the error", async () => {
      const person = await account(`fail-${randomUUID().slice(0, 8)}@example.com`);
      const app = await application(person.id);
      const [{ id }] = await sql`
        INSERT INTO outbox (topic, payload, application_id)
        VALUES ('application.action_required', ${JSON.stringify({ accountId: person.id, applicationId: app })}::jsonb, ${app}::uuid)
        RETURNING id`;
      const run = await outbox.processOutbox({
        transports: {
          sendEmail: async () => {
            throw new Error("provider down");
          },
          push: null,
          opsEmail: null,
        },
      });
      assert.equal(run.failed, 1);
      const [row] = await sql`SELECT published_at, attempts, last_error, available_at > NOW() AS later FROM outbox WHERE id = ${id}`;
      assert.deepEqual([row.published_at, row.attempts, row.last_error, row.later], [null, 1, "provider down", true]);
      await sql`UPDATE outbox SET published_at = NOW() WHERE id = ${id}`;
    });
  });

  test("cron: 503 without CRON_SECRET, 401 with the wrong one, runs with the right one", async () => {
    const call = (auth?: string) =>
      cron.POST(new Request("http://localhost/api/cron/outbox", { method: "POST", headers: auth ? { authorization: auth } : {} }));
    delete env.CRON_SECRET;
    assert.equal((await call("Bearer anything")).status, 503);
    env.CRON_SECRET = "c".repeat(40);
    try {
      assert.equal((await call()).status, 401);
      assert.equal((await call(`Bearer ${"c".repeat(39)}`)).status, 401);
      assert.equal((await call(`Bearer ${"d".repeat(40)}`)).status, 401);
      const ok = await call(`Bearer ${"c".repeat(40)}`);
      assert.equal(ok.status, 200);
      const body = (await ok.json()) as Record<string, unknown>;
      assert.deepEqual(Object.keys(body).sort(), ["housekeeping", "outbox", "refunds", "storage"]);
    } finally {
      delete env.CRON_SECRET;
    }
  });

  test("housekeeping deletes dead codes, sessions, old rate-limit rows and old published outbox rows", async () => {
    const tag = randomUUID().slice(0, 8);
    const { id: acct } = await account();
    await sql`INSERT INTO auth_email_codes (email, code_hash, expires_at) VALUES (${`old-${tag}`}, 'h', NOW() - INTERVAL '1 minute'), (${`new-${tag}`}, 'h', NOW() + INTERVAL '5 minutes')`;
    await sql`INSERT INTO auth_email_code_requests (email, ip, created_at) VALUES (${`old-${tag}`}, 'x', NOW() - INTERVAL '25 hours'), (${`new-${tag}`}, 'x', NOW() - INTERVAL '23 hours')`;
    await sql`INSERT INTO auth_code_requests (phone, ip, created_at) VALUES (${`old-${tag}`}, 'x', NOW() - INTERVAL '25 hours')`;
    await sql`INSERT INTO auth_sessions (token_hash, account_id, expires_at) VALUES (${`dead-${tag}`}, ${acct}::uuid, NOW() - INTERVAL '1 second')`;
    await sql`INSERT INTO enquiry_attempts (account_id, at) VALUES (${acct}::uuid, NOW() - INTERVAL '25 hours')`;
    const [{ id: oldRow }] = await sql`INSERT INTO outbox (topic, payload, published_at) VALUES ('t', '{}', NOW() - INTERVAL '31 days') RETURNING id`;
    const [{ id: recentRow }] = await sql`INSERT INTO outbox (topic, payload, published_at) VALUES ('t', '{}', NOW() - INTERVAL '29 days') RETURNING id`;

    const deleted = await housekeeping.runHousekeeping();
    assert.ok(deleted.auth_email_codes >= 1 && deleted.outbox >= 1 && deleted.enquiry_attempts >= 1);

    assert.deepEqual((await sql`SELECT email FROM auth_email_codes WHERE email LIKE ${`%-${tag}`}`).map((r) => r.email), [`new-${tag}`]);
    assert.deepEqual((await sql`SELECT email FROM auth_email_code_requests WHERE email LIKE ${`%-${tag}`}`).map((r) => r.email), [`new-${tag}`]);
    assert.equal((await sql`SELECT 1 FROM auth_code_requests WHERE phone = ${`old-${tag}`}`).length, 0);
    assert.equal((await sql`SELECT 1 FROM auth_sessions WHERE token_hash = ${`dead-${tag}`}`).length, 0);
    assert.deepEqual((await sql`SELECT id FROM outbox WHERE id = ANY(${[oldRow, recentRow]}::bigint[])`).map((r) => String(r.id)), [String(recentRow)]);
    // Idempotent: a second run finds nothing of ours and does not fail.
    await housekeeping.runHousekeeping();
  });

  test("AASA is static JSON for the app's universal links", async () => {
    const res = aasa();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/json");
    assert.match(res.headers.get("cache-control") ?? "", /max-age=\d{5,}/);
    assert.deepEqual(await res.json(), {
      applinks: {
        details: [
          { appIDs: ["66886UQDD3.in.earthvisa.app"], components: [{ "/": "/passport/*/*" }, { "/": "/visa/*" }] },
        ],
      },
      webcredentials: { apps: ["66886UQDD3.in.earthvisa.app"] },
    });
  });
});
