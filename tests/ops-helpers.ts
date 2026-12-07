import { AsyncLocalStorage } from "node:async_hooks";
import { opsQuery } from "../src/lib/ops/db";

// A minimal Next request scope for rendering server components in node:test.
//
// Next installs AsyncLocalStorage on globalThis when its own server boots, and
// its request-store modules refuse to load without it. This module must be
// imported BEFORE anything that pulls in next/headers or next/navigation, so
// the assignment happens first and the Next modules are required after it.
(globalThis as { AsyncLocalStorage?: typeof AsyncLocalStorage }).AsyncLocalStorage ??= AsyncLocalStorage;

/* eslint-disable @typescript-eslint/no-require-imports */
const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = require("next/dist/server/app-render/work-unit-async-storage.external.js");
const { RequestCookiesAdapter } = require("next/dist/server/web/spec-extension/adapters/request-cookies.js");
const { RequestCookies } = require("next/dist/server/web/spec-extension/cookies.js");
/* eslint-enable @typescript-eslint/no-require-imports */

/** Runs `fn` as if inside a dynamic page render with this Cookie header. The
 *  stores carry only the fields cookies() and redirect() read; Next exports no
 *  constructor for them. */
export function inRequest<T>(cookie: string | null, fn: () => Promise<T>): Promise<T> {
  const headers = new Headers(cookie ? { cookie } : {});
  const cookies = RequestCookiesAdapter.seal(new RequestCookies(headers));
  const workStore = { route: "/ops", forceStatic: false, dynamicShouldError: false, isStaticGeneration: false };
  const unitStore = { type: "request", phase: "render", cookies, headers, implicitTags: { tags: [] } };
  return workAsyncStorage.run(workStore, () => workUnitAsyncStorage.run(unitStore, fn));
}

/** The target of a NEXT_REDIRECT error, or null for any other error. */
export function redirectTarget(err: unknown): string | null {
  const digest = err && typeof err === "object" && "digest" in err ? String(err.digest) : "";
  return digest.startsWith("NEXT_REDIRECT;") ? digest.split(";")[2] : null;
}

/** Opens the app's pooled connection before the first timed request. On a
 *  loaded laptop a fresh Postgres connection can take longer than the pool's
 *  5 s connect timeout; once one exists, later queries reuse it. Retries only
 *  the connect, never a test's own request. */
export async function warmOpsPool(attempts = 6): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await opsQuery((sql) => sql`SELECT 1`);
      return;
    } catch (err) {
      if (i >= attempts) throw err;
    }
  }
}
