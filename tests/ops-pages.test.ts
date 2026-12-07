// First: installs the AsyncLocalStorage global Next needs before its modules load.
import { inRequest, redirectTarget, warmOpsPool } from "./ops-helpers";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { before, test } from "node:test";
import { startOpsSignIn, verifyOpsSignIn } from "../src/lib/ops/auth";
import { requireOperator } from "../src/lib/ops/session";

// Every console page except /ops/login must send a visitor without a session
// to the login page, BEFORE it reads anything. Pages are discovered from disk,
// so a page added later is covered without anyone remembering to list it.
//
// Pages call cookies() and redirect() from Next, which need Next's request
// scope (tests/ops-helpers.ts). If a Next upgrade changes its shape, this
// test fails loudly rather than passing vacuously (see the positive control).

const DB_URL = process.env.TEST_DATABASE_URL;
const skip = DB_URL ? false : "TEST_DATABASE_URL not set; ops page tests need a migrated Postgres";

const OPS_DIR = join(process.cwd(), "src", "app", "ops");
// Unique per run: the code send throttle is real database state.
const EMAIL = `pages-${Date.now()}@earthvisa.test`;

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pageFiles(join(dir, e.name)) : e.name === "page.tsx" ? [join(dir, e.name)] : [],
  );
}

before(async () => {
  if (!DB_URL) return;
  Object.assign(process.env, { DATABASE_URL: DB_URL, OPS_EMAILS: EMAIL });
  await warmOpsPool();
});

test("every /ops page redirects to /ops/login without a session", { skip }, async () => {
  const pages = pageFiles(OPS_DIR).filter((f) => !f.includes(`${join("ops", "login")}`));
  assert.ok(pages.length >= 4, `found ${pages.length} pages`);
  const params = Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" });
  const searchParams = Promise.resolve({});

  for (const file of pages) {
    const name = relative(OPS_DIR, file);
    // Runtime-discovered modules: the point of the test is to cover pages
    // nobody listed, so the specifier cannot be static.
    const mod = await import(file);
    for (const cookie of [null, "ev_ops=forged-session-token"]) {
      let target: string | null = null;
      try {
        await inRequest(cookie, () => mod.default({ params, searchParams }));
      } catch (err) {
        target = redirectTarget(err);
        if (!target) throw err;
      }
      assert.equal(target, "/ops/login", `${name} with cookie ${cookie ?? "none"}`);
    }
  }
});

test("positive control: a real session passes the same gate", { skip }, async () => {
  let code = "";
  await startOpsSignIn(EMAIL, async (m) => { code = /(\d{6})$/.exec(m.subject)![1]; });
  const result = await verifyOpsSignIn(EMAIL, code);
  assert.ok(result.ok);
  const op = await inRequest(`ev_ops=${result.token}`, () => requireOperator());
  assert.equal(op.email, EMAIL);
});
