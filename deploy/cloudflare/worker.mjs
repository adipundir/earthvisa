// Cloudflare in front of the Cloud Run origin: free TLS, a global cache and the
// visitor's real IP and country, without Google's ~$18/month load balancer.
//
// A Worker rather than a proxied DNS record because run.app only answers
// requests whose Host is its own run.app name, and rewriting Host in an Origin
// Rule is Enterprise-only. A Worker can fetch run.app directly on any plan.
//
// Caching is Workers Cache ([cache] in wrangler.toml): Cloudflare answers from
// its edge before this code runs, honouring the origin's Cache-Control and Vary,
// and keys entries by path and query only. Two consequences shape this file:
//   - only the canonical host may reach the cache, so the Worker is bound to
//     earthvisa.in alone and www is a zone Redirect Rule (a cached apex page
//     would otherwise be served on www with no redirect);
//   - anything host-dependent it returns is marked no-store.
// Each `wrangler deploy` is a new Worker version with an empty cache, which is
// how a new Cloud Run revision is made visible (deploy/gcp/README.md).

const CANONICAL_HOST = "earthvisa.in";

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== CANONICAL_HOST) {
      url.hostname = CANONICAL_HOST;
      url.protocol = "https:";
      url.port = "";
      return new Response(null, {
        status: 301,
        headers: { "cache-control": "no-store", location: url.toString() },
      });
    }

    const origin = new URL(env.ORIGIN_URL);
    const headers = new Headers(request.headers);
    headers.delete("host");
    // set(), never append(): a client-sent value under these names is discarded.
    headers.set("x-earthvisa-edge-auth", env.EDGE_SHARED_SECRET);
    headers.set("x-earthvisa-client-ip", request.headers.get("cf-connecting-ip") ?? "");
    headers.set("x-earthvisa-client-country", request.cf?.country ?? "");
    headers.set("x-forwarded-host", CANONICAL_HOST);
    headers.set("x-forwarded-proto", "https");

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    let response;
    try {
      response = await fetch(new URL(url.pathname + url.search, origin), {
        method: request.method,
        headers,
        // Bodies here are small JSON forms; document uploads go straight to
        // Cloud Storage on signed URLs and never pass through the site.
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: "manual",
      });
    } catch {
      return new Response(null, { status: 502, headers: { "cache-control": "no-store" } });
    }

    const location = response.headers.get("location");
    if (location?.startsWith(origin.origin)) {
      const out = new Response(response.body, response);
      out.headers.set("location", `https://${CANONICAL_HOST}${location.slice(origin.origin.length)}`);
      return out;
    }
    return response;
  },

  // Every minute (wrangler.toml [triggers]): drains the notification outbox,
  // sends queued refunds and runs housekeeping on the origin. Here rather than
  // Cloud Scheduler because the origin only trusts requests carrying the edge
  // secret, which only this Worker holds, and Worker cron triggers are free.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};

async function runCron(env) {
  const res = await fetch(new URL("/api/cron/outbox", env.ORIGIN_URL), {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.CRON_SECRET}`,
      "x-earthvisa-edge-auth": env.EDGE_SHARED_SECRET,
      "x-forwarded-host": CANONICAL_HOST,
      "x-forwarded-proto": "https",
    },
    redirect: "manual",
  });
  // A failed run is retried by the next minute's trigger; throwing marks this
  // invocation failed in the Worker's metrics so a run of failures is visible.
  if (!res.ok) throw new Error(`cron: origin answered ${res.status}`);
}

export default worker;
