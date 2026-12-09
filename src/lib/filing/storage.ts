import { Storage } from "@google-cloud/storage";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl as s3Presign } from "@aws-sdk/s3-request-presigner";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { getGcsUploadConfig } from "@/lib/gcp-config";

// ─────────────────────────────────────────────────────────────────────────────
// Document storage - the phone PUTs bytes straight to object storage.
//
// THE BYTES NEVER TOUCH THE APP SERVER in production. This module mints signed
// URLs; the phone does the transfer. There is nothing to buffer, no multipart
// body to parse, and no passport scan in a Cloud Run instance or a Postgres
// backup. The only reads this server does are `statObject` and a few bytes of
// `readHead`, which is what `complete` needs to check the upload is what the
// client said it was.
//
// Three drivers, chosen by configuration:
//
//   s3    - production on any S3-compatible store: Cloudflare R2, Oracle
//           Object Storage, AWS S3, MinIO. Signed V4 PUT with Content-Type,
//           Content-Length and (by default) If-None-Match: * inside the
//           signature, so the URL writes exactly the file it was minted for
//           and never overwrites one. The provider encrypts at rest.
//   gcs   - production on Google Cloud. Uploads land in the private quarantine bucket, signed
//           V4 with Content-Type, Content-Length, the CMEK key and a
//           create-only precondition all inside the signature. The bucket's
//           default CMEK is checked before the first signature.
//   local - development only (STORAGE_DRIVER=local). Files live under
//           <repo>/.data/uploads and the "signed URL" is an HMAC token served by
//           /api/dev/storage/[token]. Refused when NODE_ENV=production, because
//           a container's disk is RAM on Cloud Run and is gone on restart: a
//           passport scan stored there is a passport scan we have lost.
//
// A ref names its driver by its bucket: "local" for the local driver, a real
// bucket name otherwise. So a row written in dev is never mistaken for a GCS
// object and the reverse.
// ─────────────────────────────────────────────────────────────────────────────

/** Storage is not configured, or the provider failed. Callers answer 503
 *  `storage_unavailable`: nothing the applicant did caused it. */
export class StorageUnavailableError extends Error {}

export interface UploadRejection {
  code: "unsupported_type" | "too_large" | "too_small";
  message: string;
  allowed?: readonly string[];
  maxBytes?: number;
  minBytes?: number;
}

/** The request is not one we will sign. Callers answer 422 with `code` and the
 *  extras: retrying the same request will fail the same way. */
export class UploadRejectedError extends Error {
  constructor(readonly rejection: UploadRejection) {
    super(rejection.message);
  }
  get code() {
    return this.rejection.code;
  }
}

export interface ObjectRef {
  bucket: string;
  key: string;
}

export interface UploadTicket {
  url: string;
  method: "PUT";
  /** Headers the client MUST send, byte for byte; every one is signed. The body
   *  must also be exactly `byteSize` long (Content-Length is signed too, but
   *  URLSession sets it from the body, so it is not listed here). */
  headers: Record<string, string>;
  expiresAt: string;
}

export interface SignedDownload {
  url: string;
  expiresAt: string;
}

/** Five minutes, for both directions. GCS checks expiry when a request STARTS,
 *  so a slow upload already in flight is not cut off, and a URL captured from a
 *  log or a crash report is worthless by the time anyone reads it. */
const URL_TTL_SECONDS = 300;

/** 15 MB. A phone page scan is 2-5 MB; government portals rarely accept more,
 *  so a larger file is a file that cannot be filed. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** 1 KB. A floor under truncated files, not a real document limit. */
export const MIN_UPLOAD_BYTES = 1024;

/** What a government portal will actually accept. HEIC is deliberately absent:
 *  iPhones shoot it and essentially no portal takes it, so the app converts to
 *  JPEG and forgetting to is a clear 422 instead of a file that cannot be filed. */
export const ALLOWED_CONTENT_TYPES: readonly string[] = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export function extensionFor(contentType: string): string | null {
  return EXTENSIONS[contentType.trim().toLowerCase()] ?? null;
}

/** The type/size rules, which do not depend on the application, so routes can
 *  refuse a 20 MB HEIC before any database work. */
export function checkUploadRequest(contentType: string, byteSize: number): UploadRejection | null {
  const type = contentType.trim().toLowerCase();
  if (!ALLOWED_CONTENT_TYPES.includes(type)) {
    return {
      code: "unsupported_type",
      message: "Upload a PDF, JPEG or PNG.",
      allowed: ALLOWED_CONTENT_TYPES,
    };
  }
  if (byteSize > MAX_UPLOAD_BYTES) {
    return {
      code: "too_large",
      message: `That file is too large. The limit is ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      maxBytes: MAX_UPLOAD_BYTES,
    };
  }
  if (byteSize < MIN_UPLOAD_BYTES) {
    return { code: "too_small", message: "That file looks empty or cut short.", minBytes: MIN_UPLOAD_BYTES };
  }
  return null;
}

/** Magic-byte sniff of the first bytes of an object. Content-Type is whatever
 *  the client claimed; this is what the bytes are. */
export function sniffContentType(head: Uint8Array): string | null {
  const b = head;
  if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) {
    return "application/pdf"; // %PDF
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return "image/png";
  }
  return null;
}

// ── Driver selection ─────────────────────────────────────────────────────────

type Environment = Record<string, string | undefined>;
type DriverName = "gcs" | "s3" | "local";

const LOCAL_BUCKET = "local";

/** Which driver is configured, or null when storage is off.
 *
 *  STORAGE_DRIVER wins when set. Unset, the GCS variables imply gcs (that is
 *  how production has always been configured) and nothing implies off. */
export function storageDriver(env: Environment = process.env): DriverName | null {
  const explicit = env.STORAGE_DRIVER?.trim();
  if (explicit === "local") return env.NODE_ENV === "production" ? null : "local";
  if (explicit === "gcs") return "gcs";
  if (explicit === "s3") return "s3";
  if (explicit) return null;
  return env.GCS_DOCS_QUARANTINE_BUCKET?.trim() || env.GCS_DOCS_KMS_KEY?.trim() ? "gcs" : null;
}

/** Startup check, registered in src/instrumentation.ts. Present-but-wrong
 *  refuses to start; absent is simply off (routes answer 503). */
export function storageConfigErrors(env: Environment = process.env): string[] {
  const explicit = env.STORAGE_DRIVER?.trim();
  if (!explicit) return [];
  if (explicit === "local") {
    return env.NODE_ENV === "production"
      ? ["STORAGE_DRIVER=local is for development only and is refused in production"]
      : [];
  }
  if (explicit === "gcs") {
    try {
      getGcsUploadConfig(env);
      return [];
    } catch (err) {
      return [err instanceof Error ? err.message : String(err)];
    }
  }
  if (explicit === "s3") {
    try {
      getS3Config(env);
      return [];
    } catch (err) {
      return [err instanceof Error ? err.message : String(err)];
    }
  }
  return [`STORAGE_DRIVER must be "s3", "gcs" or "local", not "${explicit}"`];
}

function requireDriver(): DriverName {
  const driver = storageDriver();
  if (!driver) throw new StorageUnavailableError("document storage is not configured");
  return driver;
}

function driverForRef(ref: ObjectRef): DriverName {
  const driver = requireDriver();
  // A real bucket name belongs to whichever cloud driver is configured; only
  // "local" is pinned. A local row never reaches a cloud driver or the reverse.
  const isLocal = ref.bucket === LOCAL_BUCKET;
  const wanted: DriverName = isLocal ? "local" : driver === "local" ? "gcs" : driver;
  if (wanted !== driver) {
    throw new StorageUnavailableError(`object is in ${wanted} storage but the ${driver} driver is active`);
  }
  return driver;
}

/** A fresh object name for a document of this application.
 *
 *  A random uuid, NOT the document row's id: the row is minted by Postgres, and
 *  a key derived from it would force either signing before the ownership check
 *  or a row pointing at nothing when signing fails. A re-upload also never
 *  collides with the object it replaces (documents_object_key is unique). */
export function newObjectRef(applicationId: string, ext: string): ObjectRef {
  const driver = requireDriver();
  const key = `applications/${applicationId}/${randomUUID()}.${ext}`;
  if (driver === "local") return { bucket: LOCAL_BUCKET, key };
  if (driver === "s3") return { bucket: s3Config().bucket, key };
  try {
    return { bucket: getGcsUploadConfig().quarantineBucket, key };
  } catch (err) {
    throw new StorageUnavailableError(err instanceof Error ? err.message : "storage misconfigured");
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Signs one create-only PUT of exactly `byteSize` bytes of `contentType`.
 *  `origin` is only used by the local driver to build an absolute URL. */
export async function signUpload(
  ref: ObjectRef,
  opts: { contentType: string; byteSize: number; origin?: string },
): Promise<UploadTicket> {
  const contentType = opts.contentType.trim().toLowerCase();
  const rejection = checkUploadRequest(contentType, opts.byteSize);
  if (rejection) throw new UploadRejectedError(rejection);
  const driver = driverForRef(ref);
  if (driver === "local") return localSignUpload(ref, contentType, opts.byteSize, opts.origin);
  return driver === "s3"
    ? s3SignUpload(ref, contentType, opts.byteSize)
    : gcsSignUpload(ref, contentType, opts.byteSize);
}

/** A short-lived signed GET, served as an attachment named `filename`. */
export async function signDownload(
  ref: ObjectRef,
  opts: { filename?: string | null; contentType?: string; origin?: string; ttlSeconds?: number } = {},
): Promise<SignedDownload> {
  const ttl = opts.ttlSeconds ?? URL_TTL_SECONDS;
  const driver = driverForRef(ref);
  if (driver === "local") return localSignDownload(ref, opts.filename ?? null, ttl, opts.origin);
  return driver === "s3"
    ? s3SignDownload(ref, opts.filename ?? null, opts.contentType, ttl)
    : gcsSignDownload(ref, opts.filename ?? null, opts.contentType, ttl);
}

/** Size and stored content type, or null when there is no object. */
export async function statObject(
  ref: ObjectRef,
): Promise<{ byteSize: number; contentType: string | null } | null> {
  const driver = driverForRef(ref);
  return driver === "local" ? localStat(ref) : driver === "s3" ? s3Stat(ref) : gcsStat(ref);
}

/** The first `n` bytes (fewer when the object is shorter). */
export async function readHead(ref: ObjectRef, n: number): Promise<Uint8Array> {
  const driver = driverForRef(ref);
  return driver === "local" ? localReadHead(ref, n) : driver === "s3" ? s3ReadHead(ref, n) : gcsReadHead(ref, n);
}

/** Deletes the object. Idempotent: a missing object is success. */
export async function deleteObject(ref: ObjectRef): Promise<void> {
  const driver = driverForRef(ref);
  return driver === "local" ? localDelete(ref) : driver === "s3" ? s3Delete(ref) : gcsDelete(ref);
}

/** What `complete` needs: does the object exist, is it the size the row says,
 *  and do its bytes look like the type the row says. */
export async function verifyUploadedObject(
  ref: ObjectRef,
  expect: { contentType: string; byteSize: number },
): Promise<"ok" | "missing" | "mismatch"> {
  const info = await statObject(ref);
  if (!info) return "missing";
  if (info.byteSize !== expect.byteSize) return "mismatch";
  const sniffed = sniffContentType(await readHead(ref, 16));
  return sniffed === expect.contentType.trim().toLowerCase() ? "ok" : "mismatch";
}

// ── GCS driver ───────────────────────────────────────────────────────────────

let gcs: Storage | null = null;
const client = () => (gcs ??= new Storage());
let verifiedBucket: Promise<void> | null = null;

function gcsConfig() {
  try {
    return getGcsUploadConfig();
  } catch (err) {
    throw new StorageUnavailableError(err instanceof Error ? err.message : "storage misconfigured");
  }
}

async function verifyBucketEncryption(bucketName: string, kmsKey: string): Promise<void> {
  verifiedBucket ??= client()
    .bucket(bucketName)
    .getMetadata()
    .then(([metadata]) => {
      if (metadata.encryption?.defaultKmsKeyName !== kmsKey) {
        throw new Error("quarantine bucket default KMS key does not match GCS_DOCS_KMS_KEY");
      }
    })
    .catch((error: unknown) => {
      verifiedBucket = null;
      throw error;
    });
  return verifiedBucket;
}

/** Every provider failure becomes StorageUnavailableError, so a route never has
 *  to know which SDK error class means "try again later". */
async function provider<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError(err instanceof Error ? err.message : `could not ${what}`);
  }
}

const isNotFound = (err: unknown) =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === 404;

async function gcsSignUpload(ref: ObjectRef, contentType: string, byteSize: number): Promise<UploadTicket> {
  const { kmsKey } = gcsConfig();
  const expires = Date.now() + URL_TTL_SECONDS * 1000;
  const [url] = await provider("sign the upload", async () => {
    await verifyBucketEncryption(ref.bucket, kmsKey);
    return client().bucket(ref.bucket).file(ref.key).getSignedUrl({
      version: "v4",
      action: "write",
      expires,
      contentType,
      extensionHeaders: {
        "content-length": String(byteSize),
        "x-goog-encryption-kms-key-name": kmsKey,
        "x-goog-if-generation-match": "0",
      },
    });
  });
  return {
    url,
    method: "PUT",
    headers: {
      "content-type": contentType,
      "x-goog-encryption-kms-key-name": kmsKey,
      "x-goog-if-generation-match": "0",
    },
    expiresAt: new Date(expires).toISOString(),
  };
}

async function gcsSignDownload(
  ref: ObjectRef,
  filename: string | null,
  contentType: string | undefined,
  ttl: number,
): Promise<SignedDownload> {
  const expires = Date.now() + ttl * 1000;
  const [url] = await provider("sign the download", () =>
    client().bucket(ref.bucket).file(ref.key).getSignedUrl({
      version: "v4",
      action: "read",
      expires,
      responseDisposition: contentDisposition(filename),
      ...(contentType ? { responseType: contentType } : {}),
    }),
  );
  return { url, expiresAt: new Date(expires).toISOString() };
}

async function gcsStat(ref: ObjectRef) {
  return provider("read the object", async () => {
    try {
      const [meta] = await client().bucket(ref.bucket).file(ref.key).getMetadata();
      return { byteSize: Number(meta.size ?? 0), contentType: meta.contentType ?? null };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  });
}

async function gcsReadHead(ref: ObjectRef, n: number): Promise<Uint8Array> {
  return provider("read the object", async () => {
    const [buf] = await client().bucket(ref.bucket).file(ref.key).download({ start: 0, end: n - 1 });
    return new Uint8Array(buf);
  });
}

async function gcsDelete(ref: ObjectRef): Promise<void> {
  await provider("delete the object", () =>
    client().bucket(ref.bucket).file(ref.key).delete({ ignoreNotFound: true }),
  );
}

// ── S3-compatible driver ─────────────────────────────────────────────────────

export interface S3Config {
  bucket: string;
  endpoint: string | undefined;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** Sign If-None-Match: * so a URL can only create, never overwrite. R2, AWS
   *  and MinIO honour it; set S3_CREATE_ONLY=0 for a store that rejects it. */
  createOnly: boolean;
}

/** S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY are required; S3_ENDPOINT
 *  (https, or http to localhost only) is required for anything but AWS itself.
 *  S3_REGION defaults to "auto" (R2's value); S3_FORCE_PATH_STYLE=1 for MinIO
 *  and Oracle; S3_CREATE_ONLY=0 to stop signing If-None-Match. */
export function getS3Config(env: Environment = process.env): S3Config {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required when STORAGE_DRIVER=s3`);
    return value;
  };
  const bucket = need("S3_BUCKET");
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket === LOCAL_BUCKET) {
    throw new Error("S3_BUCKET is not a valid bucket name");
  }
  const endpoint = env.S3_ENDPOINT?.trim() || undefined;
  if (endpoint) {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new Error("S3_ENDPOINT must be a URL");
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
      throw new Error("S3_ENDPOINT must be https (http only to localhost)");
    }
  }
  return {
    bucket,
    endpoint,
    region: env.S3_REGION?.trim() || "auto",
    accessKeyId: need("S3_ACCESS_KEY_ID"),
    secretAccessKey: need("S3_SECRET_ACCESS_KEY"),
    forcePathStyle: env.S3_FORCE_PATH_STYLE?.trim() === "1",
    createOnly: env.S3_CREATE_ONLY?.trim() !== "0",
  };
}

function s3Config(): S3Config {
  try {
    return getS3Config();
  } catch (err) {
    throw new StorageUnavailableError(err instanceof Error ? err.message : "storage misconfigured");
  }
}

let s3: S3Client | null = null;
function s3Client(): S3Client {
  if (s3) return s3;
  const cfg = s3Config();
  s3 = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // The SDK otherwise adds a CRC32 of the EMPTY body to a presigned PUT, and
    // every real upload then fails its checksum. Checksums only when required.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return s3;
}

const s3NotFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
};

async function s3SignUpload(ref: ObjectRef, contentType: string, byteSize: number): Promise<UploadTicket> {
  const { createOnly } = s3Config();
  const expires = Date.now() + URL_TTL_SECONDS * 1000;
  const headers: Record<string, string> = { "content-type": contentType };
  if (createOnly) headers["if-none-match"] = "*";
  const url = await provider("sign the upload", () =>
    s3Presign(
      s3Client(),
      new PutObjectCommand({
        Bucket: ref.bucket,
        Key: ref.key,
        ContentType: contentType,
        ContentLength: byteSize,
        ...(createOnly ? { IfNoneMatch: "*" } : {}),
      }),
      {
        expiresIn: URL_TTL_SECONDS,
        // Signed as HEADERS, not hoisted into the query: a different type, a
        // different length or a missing create-only condition fails the signature.
        signableHeaders: new Set(["content-type", "content-length", ...(createOnly ? ["if-none-match"] : [])]),
        unhoistableHeaders: new Set(["content-type", ...(createOnly ? ["if-none-match"] : [])]),
      },
    ),
  );
  return { url, method: "PUT", headers, expiresAt: new Date(expires).toISOString() };
}

async function s3SignDownload(
  ref: ObjectRef,
  filename: string | null,
  contentType: string | undefined,
  ttl: number,
): Promise<SignedDownload> {
  const expires = Date.now() + ttl * 1000;
  const url = await provider("sign the download", () =>
    s3Presign(
      s3Client(),
      new GetObjectCommand({
        Bucket: ref.bucket,
        Key: ref.key,
        ResponseContentDisposition: contentDisposition(filename),
        ...(contentType ? { ResponseContentType: contentType } : {}),
      }),
      { expiresIn: ttl },
    ),
  );
  return { url, expiresAt: new Date(expires).toISOString() };
}

async function s3Stat(ref: ObjectRef) {
  return provider("read the object", async () => {
    try {
      const head = await s3Client().send(new HeadObjectCommand({ Bucket: ref.bucket, Key: ref.key }));
      return { byteSize: Number(head.ContentLength ?? 0), contentType: head.ContentType ?? null };
    } catch (err) {
      if (s3NotFound(err)) return null;
      throw err;
    }
  });
}

async function s3ReadHead(ref: ObjectRef, n: number): Promise<Uint8Array> {
  return provider("read the object", async () => {
    const out = await s3Client().send(
      new GetObjectCommand({ Bucket: ref.bucket, Key: ref.key, Range: `bytes=0-${n - 1}` }),
    );
    const bytes = out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
    return bytes.subarray(0, n);
  });
}

async function s3Delete(ref: ObjectRef): Promise<void> {
  await provider("delete the object", async () => {
    try {
      await s3Client().send(new DeleteObjectCommand({ Bucket: ref.bucket, Key: ref.key }));
    } catch (err) {
      if (!s3NotFound(err)) throw err;
    }
  });
}

/** RFC 6266 attachment with an ASCII fallback and the UTF-8 original, so a
 *  name with a quote or a Devanagari character can neither break the header
 *  nor be mangled into something else. */
export function contentDisposition(filename: string | null): string {
  if (!filename) return "attachment";
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

// ── Local driver (development only) ──────────────────────────────────────────

const LOCAL_ROOT = resolve(process.cwd(), ".data", "uploads");

/** The file for a key, refusing anything that would resolve outside the root.
 *  Keys are minted here, but a token is client-supplied text until verified,
 *  and the check is cheaper than reasoning about every caller. */
function localPath(key: string): string {
  const path = resolve(LOCAL_ROOT, key);
  if (!path.startsWith(LOCAL_ROOT + sep)) throw new StorageUnavailableError("bad object key");
  return path;
}

let localSecret: Promise<Buffer> | null = null;

/** HMAC key for local tokens. From STORAGE_LOCAL_SECRET when set, else a random
 *  key persisted next to the files, so tokens survive a dev-server restart and
 *  every worker process agrees on them. */
function secret(): Promise<Buffer> {
  const fromEnv = process.env.STORAGE_LOCAL_SECRET?.trim();
  if (fromEnv) return Promise.resolve(Buffer.from(fromEnv));
  localSecret ??= (async () => {
    const file = join(LOCAL_ROOT, ".hmac-key");
    try {
      return await readFile(file);
    } catch {
      await mkdir(LOCAL_ROOT, { recursive: true });
      const key = randomBytes(32);
      try {
        await writeFile(file, key, { flag: "wx" });
        return key;
      } catch {
        return readFile(file); // another process won the race
      }
    }
  })();
  return localSecret;
}

export interface LocalToken {
  m: "PUT" | "GET";
  k: string;
  exp: number;
  ct?: string;
  n?: number;
  fn?: string | null;
}

async function sign(payload: LocalToken): Promise<string> {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", await secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

/** Verifies a token from /api/dev/storage/[token]. Null for anything forged,
 *  expired or malformed, and when the local driver is not the active one. */
export async function verifyLocalToken(token: string): Promise<LocalToken | null> {
  if (storageDriver() !== "local") return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = createHmac("sha256", await secret()).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as LocalToken;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    localPath(payload.k);
    return payload;
  } catch {
    return null;
  }
}

function localUrl(token: string, origin: string | undefined): string {
  const base = origin ?? process.env.STORAGE_LOCAL_BASE_URL?.trim() ?? "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/api/dev/storage/${token}`;
}

async function localSignUpload(
  ref: ObjectRef,
  contentType: string,
  byteSize: number,
  origin: string | undefined,
): Promise<UploadTicket> {
  const exp = Date.now() + URL_TTL_SECONDS * 1000;
  const token = await sign({ m: "PUT", k: ref.key, exp, ct: contentType, n: byteSize });
  return {
    url: localUrl(token, origin),
    method: "PUT",
    headers: { "content-type": contentType },
    expiresAt: new Date(exp).toISOString(),
  };
}

async function localSignDownload(
  ref: ObjectRef,
  filename: string | null,
  ttl: number,
  origin: string | undefined,
): Promise<SignedDownload> {
  const exp = Date.now() + ttl * 1000;
  const token = await sign({ m: "GET", k: ref.key, exp, fn: filename });
  return { url: localUrl(token, origin), expiresAt: new Date(exp).toISOString() };
}

const metaPath = (path: string) => `${path}.meta.json`;

/** Writes an uploaded body. Create-only, like the GCS precondition: a second
 *  PUT to the same key is refused instead of silently replacing the bytes a
 *  completed document row already vouched for. */
export async function writeLocalObject(
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<"created" | "exists"> {
  const path = localPath(key);
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, bytes, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return "exists";
    throw err;
  }
  await writeFile(metaPath(path), JSON.stringify({ contentType }));
  return "created";
}

export async function readLocalObject(
  key: string,
): Promise<{ bytes: Buffer; contentType: string | null } | null> {
  const path = localPath(key);
  try {
    const bytes = await readFile(path);
    const meta = await readFile(metaPath(path), "utf8").then(JSON.parse).catch(() => ({}));
    return { bytes, contentType: meta.contentType ?? null };
  } catch {
    return null;
  }
}

async function localStat(ref: ObjectRef) {
  const path = localPath(ref.key);
  try {
    const s = await stat(path);
    const meta = await readFile(metaPath(path), "utf8").then(JSON.parse).catch(() => ({}));
    return { byteSize: s.size, contentType: (meta.contentType as string | undefined) ?? null };
  } catch {
    return null;
  }
}

async function localReadHead(ref: ObjectRef, n: number): Promise<Uint8Array> {
  const handle = await open(localPath(ref.key), "r").catch(() => {
    throw new StorageUnavailableError("object is missing");
  });
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await handle.read(buf, 0, n, 0);
    return new Uint8Array(buf.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

async function localDelete(ref: ObjectRef): Promise<void> {
  const path = localPath(ref.key);
  await rm(path, { force: true });
  await rm(metaPath(path), { force: true });
}
