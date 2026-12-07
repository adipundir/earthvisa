import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  GcpConfigurationError,
  disabledCapabilities,
  getGcsUploadConfig,
  getGmailConfig,
  validateGcpRuntimeConfig,
} from "../src/lib/gcp-config";
import { clientIp } from "../src/lib/client-ip";
import { isPhoneAuthAvailable } from "../src/lib/auth/sms";
import {
  UploadRejectedError,
  presignDocumentUpload,
} from "../src/lib/filing/uploads";

const originalEnv = { ...process.env };
const mutableEnv = process.env as Record<string, string | undefined>;

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
});

const validEnv = {
  CLOUD_SQL_CONNECTION_NAME:
    "asymmetric-song-510414-e2:asia-south1:earthvisa",
  PGUSER: "earthvisa-web@asymmetric-song-510414-e2.iam",
  PGDATABASE: "earthvisa",
  GCS_DOCS_QUARANTINE_BUCKET: "earthvisa-docs-quarantine-asia-south1",
  GCS_DOCS_KMS_KEY:
    "projects/earthvisa/locations/asia-south1/keyRings/docs/cryptoKeys/quarantine",
  EMAIL_FROM: "Earth Visa <noreply@earthvisa.in>",
  GMAIL_DELEGATED_USER: "noreply@earthvisa.in",
  GMAIL_SERVICE_ACCOUNT_EMAIL:
    "earthvisa-web@asymmetric-song-510414-e2.iam.gserviceaccount.com",
  GCP_TRUST_LOAD_BALANCER_HEADERS: "1",
};

test("accepts complete GCP runtime configuration", () => {
  assert.deepEqual(validateGcpRuntimeConfig(validEnv), []);
  assert.equal(
    getGcsUploadConfig(validEnv).quarantineBucket,
    validEnv.GCS_DOCS_QUARANTINE_BUCKET,
  );
  assert.equal(getGmailConfig(validEnv).fromEmail, "noreply@earthvisa.in");
});

test("rejects a sender that differs from the delegated Workspace user", () => {
  assert.throws(
    () =>
      getGmailConfig({
        ...validEnv,
        EMAIL_FROM: "hello@earthvisa.in",
      }),
    GcpConfigurationError,
  );
});

test("rejects an incomplete KMS resource name", () => {
  assert.throws(
    () => getGcsUploadConfig({ ...validEnv, GCS_DOCS_KMS_KEY: "docs-key" }),
    GcpConfigurationError,
  );
});

test("trusts only the configured GCP load-balancer IP header in production", () => {
  mutableEnv.NODE_ENV = "production";
  process.env.GCP_TRUST_LOAD_BALANCER_HEADERS = "1";
  const trusted = new Request("https://earthvisa.in", {
    headers: {
      "x-earthvisa-client-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.9",
    },
  });
  assert.equal(clientIp(trusted), "203.0.113.7");

  process.env.GCP_TRUST_LOAD_BALANCER_HEADERS = "0";
  assert.equal(clientIp(trusted), "unknown");
});

test("phone auth is fail-closed in production", () => {
  mutableEnv.NODE_ENV = "production";
  assert.equal(isPhoneAuthAvailable(), false);
  mutableEnv.NODE_ENV = "development";
  assert.equal(isPhoneAuthAvailable(), true);
});

test("upload validation rejects unsupported files before GCP access", async () => {
  await assert.rejects(
    presignDocumentUpload({
      applicationId: "00000000-0000-0000-0000-000000000000",
      contentType: "image/heic",
      byteSize: 2048,
    }),
    UploadRejectedError,
  );
});

test("starts with no backend configured and reports what is off", () => {
  assert.deepEqual(validateGcpRuntimeConfig({}), []);
  assert.deepEqual(disabledCapabilities({}), ["database", "document uploads", "email"]);
  assert.deepEqual(
    validateGcpRuntimeConfig({ DATABASE_URL: "postgresql://u:p@db.example.com/earthvisa" }),
    [],
  );
});

test("refuses a half-configured backend", () => {
  assert.deepEqual(validateGcpRuntimeConfig({ PGUSER: "earthvisa" }), [
    "CLOUD_SQL_CONNECTION_NAME is required",
  ]);
  assert.deepEqual(validateGcpRuntimeConfig({ DATABASE_URL: "mysql://u:p@db/earthvisa" }), [
    "DATABASE_URL must be a postgres:// URL",
  ]);
  assert.deepEqual(validateGcpRuntimeConfig({ GMAIL_DELEGATED_USER: "noreply@earthvisa.in" }), [
    "EMAIL_FROM is required",
  ]);
  assert.equal(validateGcpRuntimeConfig({ EDGE_SHARED_SECRET: "too-short" }).length, 1);
});

test("with an edge secret, trusts the client IP only from requests that carry it", () => {
  mutableEnv.NODE_ENV = "production";
  const secret = "s".repeat(48);
  process.env.EDGE_SHARED_SECRET = secret;
  // Ignored once a secret exists: run.app is public, so ingress proves nothing.
  process.env.GCP_TRUST_LOAD_BALANCER_HEADERS = "1";
  const request = (auth?: string) =>
    new Request("https://earthvisa.in", {
      headers: {
        "x-earthvisa-client-ip": "203.0.113.7",
        ...(auth === undefined ? {} : { "x-earthvisa-edge-auth": auth }),
      },
    });
  assert.equal(clientIp(request(secret)), "203.0.113.7");
  assert.equal(clientIp(request()), "unknown");
  assert.equal(clientIp(request("s".repeat(47) + "t")), "unknown");
  assert.equal(clientIp(request(secret + "s")), "unknown");
});
