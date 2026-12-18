import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { makeSql } from "../src/lib/db";
import { POST as start } from "../src/app/api/auth/email/start/route";
import { POST as verify } from "../src/app/api/auth/email/verify/route";
import { POST as link } from "../src/app/api/auth/email/link/route";
import * as me from "../src/app/api/auth/me/route";
import { GET as methods } from "../src/app/api/auth/methods/route";

// Email sign-in, review login, account linking, /me, against a real Postgres.
//
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ev_accounts \
//     node --import tsx --test tests/auth-email.test.ts
//
// Routes are called with real Request objects. Outgoing mail goes through the
// real Resend transport with `fetch` replaced, so the test reads the code from
// the message that would have been sent.

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : "TEST_DATABASE_URL is not set (needs a migrated Postgres)";
if (DB) process.env.DATABASE_URL = DB;

const env = process.env as Record<string, string | undefined>;
const realFetch = globalThis.fetch;
let sent: { to: string; subject: string; text: string }[] = [];

function installFakeResend() {
  env.RESEND_API_KEY = "re_test_0123456789";
  env.EMAIL_FROM = "Earth Visa <hello@earthvisa.in>";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.resend.com/emails") {
      const body = JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string };
      sent.push({ to: body.to[0], subject: body.subject, text: body.text });
      return Response.json({ id: `msg_${sent.length}` });
    }
    return realFetch(input, init);
  }) as typeof fetch;
}

const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const address = (tag: string) => `${tag}-${randomUUID().slice(0, 8)}@example.com`;

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": headers["x-real-ip"] ?? ip(), ...headers },
    body: JSON.stringify(body),
  });
}

const bearer = (token: string, init: RequestInit = {}) =>
  new Request("http://localhost/api", {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });

const codeFor = (email: string) => {
  const msg = [...sent].reverse().find((m) => m.to === email);
  const match = msg && /code: (\d{6})$/.exec(msg.subject);
  assert.ok(match, `no code email for ${email}`);
  return match[1];
};

describe("email sign-in", { skip }, () => {
  const sql = makeSql();

  before(installFakeResend);
  beforeEach(() => {
    sent = [];
    delete env.REVIEW_EMAIL;
    delete env.REVIEW_CODE;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  async function signIn(email: string) {
    assert.equal((await start(post({ email }))).status, 200);
    const res = await verify(post({ email, code: codeFor(email) }));
    assert.equal(res.status, 200);
    return (await res.json()) as { token: string; account: { id: string; email: string; emailVerified: boolean } };
  }

  test("methods reports email available when a transport is configured", async () => {
    const res = methods();
    assert.deepEqual(await res.json(), { apple: true, email: true, phone: true });
    assert.match(res.headers.get("cache-control") ?? "", /public/);
  });

  test("start sends a code; first verify creates a verified account, the next signs into it", async () => {
    const email = address("Happy").toUpperCase();
    const res = await start(post({ email }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const lower = email.toLowerCase();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, lower);
    assert.match(sent[0].subject, /^Your Earth Visa code: \d{6}$/);
    assert.ok(!/[\u2013\u2014]/.test(sent[0].text), "no en or em dashes in copy");

    const first = await verify(post({ email: lower, code: codeFor(lower) }));
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "no-store");
    const a = (await first.json()) as { token: string; account: Record<string, unknown> };
    assert.equal(a.account.email, lower);
    assert.equal(a.account.emailVerified, true);
    assert.ok(a.token.length >= 40);

    // Codes are single use.
    const reused = await verify(post({ email: lower, code: codeFor(lower) }));
    assert.equal(reused.status, 400);
    assert.equal(((await reused.json()) as { code: string }).code, "code_expired");

    const again = await signIn(lower);
    assert.equal(again.account.id, a.account.id, "same address, same account");
    assert.notEqual(again.token, a.token);

    const stored = await sql`SELECT code_hash FROM auth_email_codes WHERE email = ${lower}`;
    assert.equal(stored.length, 0, "a consumed code leaves no row");
  });

  test("codes are stored hashed", async () => {
    const email = address("hash");
    await start(post({ email }));
    const [row] = await sql`SELECT code_hash FROM auth_email_codes WHERE email = ${email}`;
    assert.notEqual(row.code_hash, codeFor(email));
    assert.match(row.code_hash, /^[0-9a-f]{64}$/);
  });

  test("a wrong code counts down, and five wrong guesses burn the code", async () => {
    const email = address("wrong");
    await start(post({ email }));
    const right = codeFor(email);
    const wrong = right === "000000" ? "111111" : "000000";
    for (const remaining of [4, 3, 2, 1, 0]) {
      const res = await verify(post({ email, code: wrong }));
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), {
        error: "That code is not right.",
        code: "code_incorrect",
        attemptsRemaining: remaining,
      });
    }
    const late = await verify(post({ email, code: right }));
    assert.equal(late.status, 400);
    assert.equal(((await late.json()) as { code: string }).code, "code_expired");
  });

  test("an expired code is refused even when correct", async () => {
    const email = address("expired");
    await start(post({ email }));
    await sql`UPDATE auth_email_codes SET expires_at = NOW() - INTERVAL '1 second' WHERE email = ${email}`;
    const res = await verify(post({ email, code: codeFor(email) }));
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code: string }).code, "code_expired");
  });

  test("a new code replaces the old one", async () => {
    const email = address("replace");
    await start(post({ email }));
    const first = codeFor(email);
    await start(post({ email }));
    const second = codeFor(email);
    if (first !== second) {
      const old = await verify(post({ email, code: first }));
      assert.equal(old.status, 400);
    }
    assert.equal((await verify(post({ email, code: second }))).status, 200);
  });

  test("rate limits: 5 per address per hour, 20 per IP per hour", async () => {
    const email = address("limit");
    for (let i = 0; i < 5; i++) assert.equal((await start(post({ email }))).status, 200);
    const limited = await start(post({ email }));
    assert.equal(limited.status, 429);
    const body = (await limited.json()) as { code: string; retryAfter: number };
    assert.equal(body.code, "rate_limited");
    assert.ok(body.retryAfter > 0 && body.retryAfter <= 3600);
    assert.equal(sent.length, 5, "nothing sent when limited");

    const shared = ip();
    for (let i = 0; i < 20; i++) {
      assert.equal((await start(post({ email: address("ip") }, { "x-real-ip": shared }))).status, 200);
    }
    const ipLimited = await start(post({ email: address("ip") }, { "x-real-ip": shared }));
    assert.equal(ipLimited.status, 429);
  });

  test("invalid input", async () => {
    const bad = await start(post({ email: "not-an-email" }));
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as { code: string }).code, "invalid_email");
    const notJson = await start(new Request("http://localhost/api", { method: "POST", body: "{" }));
    assert.equal(notJson.status, 400);
  });

  test("without a transport in production, start answers 503 email_unavailable and stores nothing", async () => {
    const saved = { key: env.RESEND_API_KEY, node: env.NODE_ENV };
    delete env.RESEND_API_KEY;
    env.NODE_ENV = "production";
    try {
      const email = address("noemail");
      const res = await start(post({ email }));
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, "email_unavailable");
      assert.equal((await sql`SELECT 1 FROM auth_email_codes WHERE email = ${email}`).length, 0);
    } finally {
      env.RESEND_API_KEY = saved.key;
      env.NODE_ENV = saved.node;
    }
  });

  test("review login: sends nothing, accepts exactly REVIEW_CODE, skips the per-address limit", async () => {
    const email = address("review");
    env.REVIEW_EMAIL = email.toUpperCase();
    env.REVIEW_CODE = "246810";
    for (let i = 0; i < 7; i++) assert.equal((await start(post({ email }))).status, 200);
    assert.equal(sent.length, 0);
    const wrong = await verify(post({ email, code: "135791" }));
    assert.equal(((await wrong.json()) as { code: string }).code, "code_incorrect");
    // Two reviewers on two devices: the shared code is not used up by the first.
    const [ok, again] = await Promise.all([
      verify(post({ email, code: "246810" })),
      verify(post({ email, code: "246810" })),
    ]);
    assert.deepEqual([ok.status, again.status], [200, 200]);
    const body = (await ok.json()) as { account: { email: string; emailVerified: boolean } };
    assert.equal(body.account.email, email);
    const ids = await Promise.all([ok, again].map(async (r, i) => (i === 0 ? body : await r.json()) as { account: { id?: string } }));
    assert.equal(ids[0].account.id, ids[1].account.id);

    // Everyone else's code is still single-use.
    const single = address("single");
    await start(post({ email: single }));
    const code = codeFor(single);
    const [first, second] = await Promise.all([
      verify(post({ email: single, code })),
      verify(post({ email: single, code })),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 400]);

    // Any other address still gets a real, random code (the "single" address
    // above was the first; this is the second).
    const other = address("notreview");
    await start(post({ email: other }));
    assert.equal(sent.length, 2);
  });

  test("review login: asking again does not reset a live code's attempts", async () => {
    const email = address("review-reset");
    env.REVIEW_EMAIL = email;
    env.REVIEW_CODE = "246810";
    assert.equal((await start(post({ email }))).status, 200);
    for (const remaining of [4, 3]) {
      const res = await verify(post({ email, code: "000000" }));
      assert.equal(((await res.json()) as { attemptsRemaining: number }).attemptsRemaining, remaining);
    }
    assert.equal((await start(post({ email }))).status, 200);
    const res = await verify(post({ email, code: "000000" }));
    assert.equal(((await res.json()) as { attemptsRemaining: number }).attemptsRemaining, 2);
    // Once the code has expired, asking again arms a fresh one.
    await sql`UPDATE auth_email_codes SET expires_at = NOW() - INTERVAL '1 second' WHERE email = ${email}`;
    assert.equal((await start(post({ email }))).status, 200);
    assert.equal((await verify(post({ email, code: "246810" }))).status, 200);
  });

  test("review login: 10 wrong codes in a day lock it, even for the right code, until reset", async () => {
    const email = address("review-lock");
    env.REVIEW_EMAIL = email;
    env.REVIEW_CODE = "246810";
    for (let round = 0; round < 2; round++) {
      await sql`DELETE FROM auth_email_codes WHERE email = ${email}`;
      assert.equal((await start(post({ email }))).status, 200);
      for (let i = 0; i < 5; i++) assert.equal((await verify(post({ email, code: "000000" }))).status, 400);
    }
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM auth_email_failures WHERE email = ${email}`;
    assert.equal(n, 10);

    await sql`DELETE FROM auth_email_codes WHERE email = ${email}`;
    const refused = await start(post({ email }));
    assert.equal(refused.status, 429);
    const body = (await refused.json()) as { code: string; retryAfter: number };
    assert.equal(body.code, "rate_limited");
    assert.ok(body.retryAfter > 86_000 && body.retryAfter <= 86_400);

    // Even a live, correct code is refused while locked.
    await sql`
      INSERT INTO auth_email_codes (email, code_hash, expires_at)
      VALUES (${email}, encode(sha256('246810'::bytea), 'hex'), NOW() + INTERVAL '10 minutes')`;
    const locked = await verify(post({ email, code: "246810" }));
    assert.equal(locked.status, 429);
    assert.equal(((await locked.json()) as { code: string }).code, "rate_limited");

    // The operator reset, as documented in lib/auth/store.ts.
    await sql`DELETE FROM auth_email_failures WHERE email = ${email}`;
    await sql`DELETE FROM auth_email_codes WHERE email = ${email}`;
    assert.equal((await start(post({ email }))).status, 200);
    assert.equal((await verify(post({ email, code: "246810" }))).status, 200);
  });

  test("any address: 30 wrong codes in 24 hours lock start and verify; older failures do not count", async () => {
    const email = address("cap");
    await sql`
      INSERT INTO auth_email_failures (email, ip, created_at)
      SELECT ${email}, '10.0.0.1', NOW() - INTERVAL '25 hours' FROM generate_series(1, 40)`;
    assert.equal((await start(post({ email }))).status, 200);
    const code = codeFor(email);
    await sql`
      INSERT INTO auth_email_failures (email, ip)
      SELECT ${email}, '10.0.0.1' FROM generate_series(1, 30)`;
    assert.equal((await verify(post({ email, code }))).status, 429, "right code refused while locked");
    assert.equal((await start(post({ email }))).status, 429);
    assert.equal(sent.length, 1, "nothing sent while locked");
  });

  test("per-IP: 30 wrong codes in an hour from one network refuse further verifies from it", async () => {
    const email = address("ipcap");
    const net = "2001:db8:aa:bb";
    await start(post({ email }));
    const code = codeFor(email);
    await sql`
      INSERT INTO auth_email_failures (email, ip)
      SELECT 'someone-' || g || '@example.com', ${net + "::/64"} FROM generate_series(1, 30) g`;
    // Any address in the same /64 shares the budget.
    const limited = await verify(post({ email, code }, { "x-real-ip": `${net}:1:2:3:4` }));
    assert.equal(limited.status, 429);
    assert.equal((await verify(post({ email, code }, { "x-real-ip": "2001:db8:cc:dd::1" }))).status, 200);
  });

  test("link: puts a verified address on the account; a taken address is 409 email_taken", async () => {
    const a = await signIn(address("owner"));
    const b = await signIn(address("linker"));

    const fresh = address("fresh");
    await start(post({ email: fresh }));
    const linked = await link(bearer(b.token, { method: "POST", body: JSON.stringify({ email: fresh, code: codeFor(fresh) }) }));
    assert.equal(linked.status, 200);
    const linkedBody = (await linked.json()) as { account: { id: string; email: string; emailVerified: boolean } };
    assert.deepEqual(
      { id: linkedBody.account.id, email: linkedBody.account.email, verified: linkedBody.account.emailVerified },
      { id: b.account.id, email: fresh, verified: true },
    );

    // A's address: the code is right, but the address belongs to A.
    await start(post({ email: a.account.email }));
    const taken = await link(
      bearer(b.token, { method: "POST", body: JSON.stringify({ email: a.account.email, code: codeFor(a.account.email) }) }),
    );
    assert.equal(taken.status, 409);
    assert.equal(taken.headers.get("cache-control"), "no-store");
    assert.equal(((await taken.json()) as { code: string }).code, "email_taken");

    // A wrong code never reveals whether the address is taken.
    await start(post({ email: a.account.email }));
    const probe = await link(bearer(b.token, { method: "POST", body: JSON.stringify({ email: a.account.email, code: "000000" }) }));
    assert.equal(((await probe.json()) as { code: string }).code === "email_taken", false);

    const anon = await link(post({ email: fresh, code: "123456" }));
    assert.equal(anon.status, 401);
    assert.equal(anon.headers.get("cache-control"), "no-store");
  });

  test("DELETE /sessions signs the account out everywhere, and only that account", async () => {
    const { DELETE: revokeAll } = await import("../src/app/api/auth/sessions/route");
    const email = address("everywhere");
    const one = await signIn(email);
    const two = await signIn(email);
    const other = await signIn(address("bystander"));
    const res = await revokeAll(bearer(one.token, { method: "DELETE" }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, revoked: 2 });
    for (const t of [one.token, two.token]) assert.equal((await me.GET(bearer(t))).status, 401);
    assert.equal((await me.GET(bearer(other.token))).status, 200);
    assert.equal((await revokeAll(bearer(one.token, { method: "DELETE" }))).status, 401);
  });

  test("GET and PATCH /me", async () => {
    const a = await signIn(address("me"));
    const got = await me.GET(bearer(a.token));
    assert.equal(got.status, 200);
    assert.equal(got.headers.get("cache-control"), "no-store");
    const body = (await got.json()) as { account: Record<string, unknown> };
    assert.deepEqual(Object.keys(body.account).sort(), ["createdAt", "displayName", "email", "emailVerified", "id", "phone"]);

    const patch = (displayName: unknown) =>
      me.PATCH(bearer(a.token, { method: "PATCH", body: JSON.stringify({ displayName }) }));
    const named = await patch("  Aditya   Pundir ");
    assert.equal(((await named.json()) as { account: { displayName: string } }).account.displayName, "Aditya Pundir");
    const tooLong = await patch("x".repeat(121));
    assert.equal(tooLong.status, 400);
    assert.equal(((await tooLong.json()) as { code: string }).code, "invalid_display_name");
    assert.equal((await patch(42)).status, 400);
    const cleared = await patch("   ");
    assert.equal(((await cleared.json()) as { account: { displayName: null } }).account.displayName, null);

    const dead = await me.GET(bearer("not-a-real-token"));
    assert.equal(dead.status, 401);
    assert.equal(dead.headers.get("cache-control"), "no-store");
    assert.equal(((await dead.json()) as { code: string }).code, "unauthenticated");
  });
});
