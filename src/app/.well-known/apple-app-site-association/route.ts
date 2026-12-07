// GET /.well-known/apple-app-site-association (contract section 10)
//
// Universal links and shared web credentials for the iOS app. Apple's CDN
// fetches this directly: it must be 200 with application/json and no
// redirect, which is why it is a route and not a file under public/ (a file
// without an extension would be served as application/octet-stream).
//
// Paths: corridor pages (/passport/<nationality>/<destination>) and
// destination pages (/visa/<country>) open in the app when it is installed.
// `components` is the iOS 13+ format; the app's minimum is far above that.

export const dynamic = "force-static";

const APP_ID = "66886UQDD3.in.earthvisa.app";

const BODY = JSON.stringify({
  applinks: {
    details: [
      {
        appIDs: [APP_ID],
        components: [{ "/": "/passport/*/*" }, { "/": "/visa/*" }],
      },
    ],
  },
  webcredentials: { apps: [APP_ID] },
});

export function GET() {
  return new Response(BODY, {
    headers: {
      "content-type": "application/json",
      // A day: Apple's CDN caches it on its own schedule anyway, and a change
      // here should not take a week to reach anyone.
      "cache-control": "public, max-age=86400",
    },
  });
}
