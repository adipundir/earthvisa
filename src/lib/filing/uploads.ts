import { Storage } from "@google-cloud/storage";
import { randomUUID } from "node:crypto";
import { getGcsUploadConfig } from "@/lib/gcp-config";

// ─────────────────────────────────────────────────────────────────────────────
// Signed uploads - the phone PUTs a document straight to Cloud Storage.
//
// THE BYTES NEVER TOUCH THE APP SERVER. There is nothing here to buffer, no
// multipart body to parse, no passport scan sitting in a Cloud Run instance
// or in a Postgres backup, and no upload size that can exhaust the container.
// This module mints a URL; the phone does the transfer.
//
// Uploads land in the private quarantine bucket and only reach the clean bucket
// after scanning. Nothing in this file may ever point at the clean bucket: an
// unscanned object in the clean bucket is indistinguishable from a scanned one,
// which is the whole reason there are two.
//
// Application Default Credentials use the Cloud Run service account. Signed
// URLs require IAM signBlob permission but no downloadable service-account
// key. Content-Type, Content-Length and the create-only precondition are part
// of the V4 signature. The bucket's default CMEK is checked before signing.
// ─────────────────────────────────────────────────────────────────────────────

/** The upload could not be signed - the SDK, IAM, bucket, or KMS policy. A caller
 *  maps this to 503, never to a client error: nothing the applicant did caused
 *  it and retrying is the right advice. */
export class UploadUnavailableError extends Error {}

/** The request is not one we will sign. A caller maps this to 400: the file is
 *  the wrong type or the wrong size, and retrying the same request will fail
 *  the same way. */
export class UploadRejectedError extends Error {
  constructor(
    message: string,
    readonly code: "unsupported_type" | "too_large" | "too_small" | "bad_request",
  ) {
    super(message);
  }
}

/** Five minutes. Long enough for a slow upload to START on an Indian mobile
 *  connection - GCS checks the expiry when the request begins, not when it
 *  finishes, so a large file already in flight is not cut off - and short
 *  enough that a URL captured from a log or a crash report is worthless by the
 *  time anyone reads it. */
const URL_TTL_SECONDS = 300;

/** 15 MB. A phone camera page scan is 2-5 MB and a multi-page PDF passport
 *  scan rarely passes 10; a government portal will usually not accept more
 *  than this anyway, so a larger file is a file that cannot be filed. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** 1 KB. Not a real limit on documents, a floor under truncated ones: a
 *  sub-kilobyte "passport scan" is a failed export or an empty file, and
 *  catching it here beats an operator opening it three days later. */
export const MIN_UPLOAD_BYTES = 1024;

/** What a government portal will actually accept.
 *
 *  HEIC is deliberately ABSENT, and this is the one that will bite iOS: an
 *  iPhone shoots HEIC by default, and essentially no government portal takes
 *  it. Accepting it here would mean storing files that cannot be filed and
 *  discovering that at submission time. The app converts to JPEG before
 *  uploading - trivial with ImageIO - and this list is what makes forgetting
 *  to do so a clear 400 rather than a silent dead end. */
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

const storage = new Storage();
let verifiedBucket: Promise<void> | null = null;

async function verifyBucketEncryption(bucketName: string, kmsKey: string): Promise<void> {
  verifiedBucket ??= storage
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

export interface UploadTarget {
  /** Where the row must record the object, so the scanner and the promoter can
   *  find the bytes this row describes. */
  bucket: string;
  key: string;
  url: string;
  method: "PUT";
  /** Headers the client MUST send, byte for byte. Every one of these is in the
   *  signature; changing or dropping any is SignatureDoesNotMatch, not a
   *  silently different upload. */
  headers: Record<string, string>;
  /** Signed, and therefore mandatory - the body must be exactly this long.
   *
   *  Kept OUT of `headers` on purpose: URLSession sets Content-Length from the
   *  body it is given and ignores an application-set value, so listing it as a
   *  header to copy would suggest the client controls something it does not.
   *  What the client must do is send a body of exactly this size. */
  contentLength: number;
  expiresAt: string;
}

export interface PresignInput {
  applicationId: string;
  contentType: string;
  byteSize: number;
}

/** Signs a single PUT into quarantine.
 *
 *  The object key is `applications/<applicationId>/<random uuid>.<ext>`. The
 *  random component is NOT the document row's id, deliberately: the row id is
 *  minted by Postgres on insert, and a key derived from it would force the row
 *  to be written before the URL could be signed, or the URL to be signed
 *  before ownership had been checked. A key that depends on neither lets the
 *  caller do the guarded insert FIRST and sign only if it succeeded.
 *
 *  It also means a re-upload never collides with the object it replaces, which
 *  matters because `documents_object_key` is unique and a collision would make
 *  one row's delete erase another row's bytes. */
export async function presignDocumentUpload(input: PresignInput): Promise<UploadTarget> {
  const contentType = input.contentType.trim().toLowerCase();
  if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
    throw new UploadRejectedError(
      `Upload a PDF, JPEG or PNG. (${input.contentType || "no type"} is not accepted.)`,
      "unsupported_type",
    );
  }
  if (!Number.isSafeInteger(input.byteSize)) {
    throw new UploadRejectedError("byteSize must be a whole number of bytes.", "bad_request");
  }
  if (input.byteSize > MAX_UPLOAD_BYTES) {
    throw new UploadRejectedError(
      `That file is too large. The limit is ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      "too_large",
    );
  }
  if (input.byteSize < MIN_UPLOAD_BYTES) {
    throw new UploadRejectedError("That file looks empty or truncated.", "too_small");
  }

  const { quarantineBucket, kmsKey } = getGcsUploadConfig();
  const key = `applications/${input.applicationId}/${randomUUID()}.${EXTENSIONS[contentType]}`;
  const headers: Record<string, string> = {
    "content-type": contentType,
    "x-goog-encryption-kms-key-name": kmsKey,
    "x-goog-if-generation-match": "0",
  };

  let url: string;
  try {
    await verifyBucketEncryption(quarantineBucket, kmsKey);
    [url] = await storage.bucket(quarantineBucket).file(key).getSignedUrl({
      version: "v4",
      action: "write",
      expires: Date.now() + URL_TTL_SECONDS * 1000,
      contentType,
      extensionHeaders: {
        "content-length": String(input.byteSize),
        "x-goog-encryption-kms-key-name": kmsKey,
        "x-goog-if-generation-match": "0",
      },
    });
  } catch (err) {
    throw new UploadUnavailableError(
      err instanceof Error ? err.message : "could not sign the upload",
    );
  }

  return {
    bucket: quarantineBucket,
    key,
    url,
    method: "PUT",
    headers,
    contentLength: input.byteSize,
    // Computed from the same TTL the signature carries, so the client can stop
    // a doomed retry instead of discovering the expiry from a 403 it has to
    // guess the meaning of.
    expiresAt: new Date(Date.now() + URL_TTL_SECONDS * 1000).toISOString(),
  };
}
