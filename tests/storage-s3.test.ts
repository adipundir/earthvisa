import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  deleteObject,
  getS3Config,
  readHead,
  signDownload,
  signUpload,
  statObject,
  storageConfigErrors,
  storageDriver,
  verifyUploadedObject,
} from "../src/lib/filing/storage";

// The S3-compatible document driver (Cloudflare R2, Oracle Object Storage,
// AWS S3, MinIO).
//
// The configuration tests always run. The round trip runs only against a real
// S3 endpoint, because the properties that matter are enforced by the STORE:
// that the signature binds the content type, and that the URL cannot overwrite.
// Locally:
//
//   docker run -d --name ev-minio -p 59000:9000 -e MINIO_ROOT_USER=evtest \
//     -e MINIO_ROOT_PASSWORD=evtest-secret-123 cgr.dev/chainguard/minio server /data
//   (create bucket ev-docs-test, then)
//   S3_TEST_ENDPOINT=http://localhost:59000 S3_TEST_BUCKET=ev-docs-test \
//     S3_TEST_KEY=evtest S3_TEST_SECRET=evtest-secret-123 \
//     node --import tsx --test tests/storage-s3.test.ts

const base = {
  STORAGE_DRIVER: "s3",
  S3_BUCKET: "ev-docs",
  S3_ENDPOINT: "https://example.r2.cloudflarestorage.com",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "secret",
};

test("s3 is a driver, chosen only when asked for", () => {
  assert.equal(storageDriver(base), "s3");
  assert.deepEqual(storageConfigErrors(base), []);
  assert.equal(storageDriver({ ...base, STORAGE_DRIVER: "S3" }), null);
});

test("s3 config refuses what would fail later, at start-up", () => {
  for (const missing of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) {
    const errors = storageConfigErrors({ ...base, [missing]: "" });
    assert.match(errors.join(), new RegExp(`${missing} is required`));
  }
  assert.match(storageConfigErrors({ ...base, S3_BUCKET: "Bad_Bucket" }).join(), /not a valid bucket/);
  assert.match(storageConfigErrors({ ...base, S3_BUCKET: "local" }).join(), /not a valid bucket/);
  assert.match(
    storageConfigErrors({ ...base, S3_ENDPOINT: "http://store.example.com" }).join(),
    /must be https/,
  );
  assert.deepEqual(storageConfigErrors({ ...base, S3_ENDPOINT: "http://localhost:9000" }), []);
});

test("s3 defaults: R2's region, virtual-host style, create-only", () => {
  const cfg = getS3Config(base);
  assert.equal(cfg.region, "auto");
  assert.equal(cfg.forcePathStyle, false);
  assert.equal(cfg.createOnly, true);
  assert.equal(getS3Config({ ...base, S3_CREATE_ONLY: "0" }).createOnly, false);
});

const live = process.env.S3_TEST_ENDPOINT;

test("s3 round trip against a real store", { skip: !live && "set S3_TEST_ENDPOINT to run" }, async () => {
  Object.assign(process.env, {
    STORAGE_DRIVER: "s3",
    S3_ENDPOINT: live,
    S3_BUCKET: process.env.S3_TEST_BUCKET,
    S3_ACCESS_KEY_ID: process.env.S3_TEST_KEY,
    S3_SECRET_ACCESS_KEY: process.env.S3_TEST_SECRET,
    S3_REGION: process.env.S3_TEST_REGION ?? "us-east-1",
    S3_FORCE_PATH_STYLE: "1",
  });
  const ref = { bucket: process.env.S3_TEST_BUCKET!, key: `applications/test/${randomUUID()}.pdf` };
  const body = new Uint8Array(2048);
  body.set([0x25, 0x50, 0x44, 0x46], 0); // %PDF

  const ticket = await signUpload(ref, { contentType: "application/pdf", byteSize: body.length });
  assert.equal(ticket.method, "PUT");

  // A different content type than the one signed is refused.
  const wrongType = await fetch(ticket.url, {
    method: "PUT",
    headers: { ...ticket.headers, "content-type": "image/png" },
    body,
  });
  assert.ok(wrongType.status === 403 || wrongType.status === 400, `wrong type got ${wrongType.status}`);

  // A different length than the one signed is refused.
  const wrongLength = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body: body.subarray(0, 1500) });
  assert.ok(wrongLength.status >= 400, `wrong length got ${wrongLength.status}`);

  const put = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body });
  assert.equal(put.status, 200, await put.text());

  // The same URL cannot overwrite what it wrote.
  const again = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body });
  assert.equal(again.status, 412, "create-only: a second PUT must fail its precondition");

  assert.deepEqual(await statObject(ref), { byteSize: 2048, contentType: "application/pdf" });
  assert.deepEqual([...(await readHead(ref, 4))], [0x25, 0x50, 0x44, 0x46]);
  assert.equal(await verifyUploadedObject(ref, { contentType: "application/pdf", byteSize: 2048 }), "ok");
  assert.equal(await verifyUploadedObject(ref, { contentType: "image/png", byteSize: 2048 }), "mismatch");

  const download = await signDownload(ref, { filename: "passport.pdf", contentType: "application/pdf" });
  const got = await fetch(download.url);
  assert.equal(got.status, 200);
  assert.match(got.headers.get("content-disposition") ?? "", /passport\.pdf/);
  assert.equal((await got.arrayBuffer()).byteLength, 2048);

  await deleteObject(ref);
  assert.equal(await statObject(ref), null);
  await deleteObject(ref); // idempotent
});
