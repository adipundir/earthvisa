import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import worker from "../deploy/cloudflare/worker.mjs";

// The Cloudflare worker that fronts the public run.app origin. These cases are
// the ones where a mistake is silent: a forged client header reaching the app,
// a host-dependent redirect landing in the path-keyed edge cache, or an origin
// URL leaking into a Location header.

const SECRET = "e".repeat(48);
let originUrl = "";
let originHits = 0;

const origin = createServer(async (req: IncomingMessage, res) => {
  originHits++;
  if (req.url === "/moved") {
    res.writeHead(307, { location: `${originUrl}/elsewhere?x=1` }).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }));
});

before(async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  origin.listen(0, "127.0.0.1", resolve);
  await promise;
  originUrl = `http://127.0.0.1:${(origin.address() as AddressInfo).port}`;
});
after(() => origin.close());

const edge = (url: string, init: RequestInit = {}, country = "IN") => {
  const request = new Request(url, init);
  Object.defineProperty(request, "cf", { value: { country } });
  return worker.fetch(request, { ORIGIN_URL: originUrl, EDGE_SHARED_SECRET: SECRET }) as Promise<Response>;
};

test("overwrites client-supplied edge headers with Cloudflare's own values", async () => {
  const res = await edge("https://earthvisa.in/passport/india?tab=all", {
    headers: {
      "cf-connecting-ip": "203.0.113.9",
      "x-earthvisa-client-ip": "198.51.100.66",
      "x-earthvisa-client-country": "US",
      "x-earthvisa-edge-auth": "forged",
    },
  });
  const seen = await res.json();
  assert.equal(seen.url, "/passport/india?tab=all");
  assert.equal(seen.headers["x-earthvisa-edge-auth"], SECRET);
  assert.equal(seen.headers["x-earthvisa-client-ip"], "203.0.113.9");
  assert.equal(seen.headers["x-earthvisa-client-country"], "IN");
});

test("redirects other hosts without reaching the origin or the cache", async () => {
  const before = originHits;
  const res = await edge("https://www.earthvisa.in/destination/japan?x=1");
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://earthvisa.in/destination/japan?x=1");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(originHits, before);
});

test("forwards form posts and keeps the origin's URL out of redirects", async () => {
  const posted = await edge("https://earthvisa.in/api/report", { method: "POST", body: '{"reason":"wrong fee"}' });
  assert.deepEqual(
    (({ method, body }) => ({ method, body }))(await posted.json()),
    { method: "POST", body: '{"reason":"wrong fee"}' },
  );

  const moved = await edge("https://earthvisa.in/moved");
  assert.equal(moved.status, 307);
  assert.equal(moved.headers.get("location"), "https://earthvisa.in/elsewhere?x=1");
});

test("the minute cron reaches the origin through the edge secret and fails loudly", async () => {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) };
  const cron = "c".repeat(40);

  await worker.scheduled({}, { ORIGIN_URL: originUrl, EDGE_SHARED_SECRET: SECRET, CRON_SECRET: cron }, ctx);
  assert.equal(pending.length, 1);
  await pending[0];

  // A dead origin must reject the run so Cloudflare records the failure,
  // rather than resolving and looking healthy.
  const failing: Promise<unknown>[] = [];
  await worker.scheduled(
    {},
    { ORIGIN_URL: "http://127.0.0.1:9", EDGE_SHARED_SECRET: SECRET, CRON_SECRET: cron },
    { waitUntil: (p: Promise<unknown>) => failing.push(p) },
  );
  await assert.rejects(failing[0] as Promise<unknown>);
});

test("the cron request carries the cron secret and the edge secret", async () => {
  let seen: { method?: string; url?: string; auth?: string; edge?: string } = {};
  const probe = createServer((req, res) => {
    seen = {
      method: req.method,
      url: req.url,
      auth: req.headers.authorization,
      edge: req.headers["x-earthvisa-edge-auth"] as string,
    };
    res.writeHead(200).end("{}");
  });
  const { promise, resolve } = Promise.withResolvers<void>();
  probe.listen(0, "127.0.0.1", resolve);
  await promise;
  try {
    const pending: Promise<unknown>[] = [];
    await worker.scheduled(
      {},
      {
        ORIGIN_URL: `http://127.0.0.1:${(probe.address() as AddressInfo).port}`,
        EDGE_SHARED_SECRET: SECRET,
        CRON_SECRET: "k".repeat(40),
      },
      { waitUntil: (p: Promise<unknown>) => pending.push(p) },
    );
    await Promise.all(pending);
    assert.deepEqual(seen, {
      method: "POST",
      url: "/api/cron/outbox",
      auth: `Bearer ${"k".repeat(40)}`,
      edge: SECRET,
    });
  } finally {
    probe.close();
  }
});
