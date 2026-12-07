import { NextResponse } from "next/server";
import { contentDisposition, readLocalObject, verifyLocalToken, writeLocalObject } from "@/lib/filing/storage";

// The local storage driver's "bucket" (STORAGE_DRIVER=local, development only).
//
// Stands in for a GCS signed URL so the app's upload and download code paths
// run unchanged against a laptop: the token is an HMAC over method, key,
// expiry and, for PUT, the exact content type and size, mirroring what a V4
// signature binds. verifyLocalToken returns null whenever the local driver is
// not active, which includes every production process (the driver is refused
// when NODE_ENV=production), so this route is a 404 there.
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const deny = (status: number, code: string, error: string) =>
  NextResponse.json({ error, code }, { status, headers: NO_STORE });

export async function PUT(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const claims = await verifyLocalToken(token);
  if (!claims || claims.m !== "PUT") return deny(403, "forbidden", "This upload link is not valid.");

  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== claims.ct) return deny(403, "forbidden", "Content-Type does not match the signed upload.");

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength !== claims.n) return deny(400, "bad_request", "The body is not the signed size.");

  const written = await writeLocalObject(claims.k, bytes, type);
  // GCS answers a failed if-generation-match with 412; so does this.
  if (written === "exists") return deny(412, "precondition_failed", "This upload already happened.");
  return new NextResponse(null, { status: 200, headers: NO_STORE });
}

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const claims = await verifyLocalToken(token);
  if (!claims || claims.m !== "GET") return deny(403, "forbidden", "This download link is not valid.");

  const object = await readLocalObject(claims.k);
  if (!object) return deny(404, "not_found", "Not found.");
  return new NextResponse(new Uint8Array(object.bytes), {
    status: 200,
    headers: {
      ...NO_STORE,
      "content-type": object.contentType ?? "application/octet-stream",
      "content-length": String(object.bytes.byteLength),
      "content-disposition": contentDisposition(claims.fn ?? null),
    },
  });
}
