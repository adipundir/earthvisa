import { edgeConfigErrors } from "@/lib/edge";

const BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const KMS_KEY_RE =
  /^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/;
const SERVICE_ACCOUNT_RE =
  /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const CLOUD_SQL_CONNECTION_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]:[a-z0-9-]+:[a-z][a-z0-9-]+$/;

export class GcpConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GcpConfigurationError";
  }
}

type Environment = Record<string, string | undefined>;

function required(env: Environment, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new GcpConfigurationError(`${name} is required`);
  return value;
}

function mailbox(value: string): string {
  const match = /^(?:[^<>\r\n]+<)?([^<>\s\r\n]+@[^<>\s\r\n]+)>?$/.exec(value.trim());
  const email = match?.[1]?.toLowerCase() ?? "";
  if (!EMAIL_RE.test(email)) {
    throw new GcpConfigurationError("EMAIL_FROM must contain one valid email address");
  }
  return email;
}

export function getGcsUploadConfig(env: Environment = process.env) {
  const quarantineBucket = required(env, "GCS_DOCS_QUARANTINE_BUCKET");
  const kmsKey = required(env, "GCS_DOCS_KMS_KEY");

  if (!BUCKET_RE.test(quarantineBucket)) {
    throw new GcpConfigurationError("GCS_DOCS_QUARANTINE_BUCKET is not a valid bucket name");
  }
  if (!KMS_KEY_RE.test(kmsKey)) {
    throw new GcpConfigurationError(
      "GCS_DOCS_KMS_KEY must be a full Cloud KMS CryptoKey resource name",
    );
  }

  return { quarantineBucket, kmsKey };
}

export function getCloudSqlConfig(env: Environment = process.env) {
  const connectionName = required(env, "CLOUD_SQL_CONNECTION_NAME");
  const user = required(env, "PGUSER");
  const database = required(env, "PGDATABASE");
  if (!CLOUD_SQL_CONNECTION_RE.test(connectionName)) {
    throw new GcpConfigurationError(
      "CLOUD_SQL_CONNECTION_NAME must use project:region:instance format",
    );
  }
  return { connectionName, user, database };
}

/** Resend REST transport for src/lib/email/send.ts. */
export function getResendConfig(env: Environment = process.env) {
  const apiKey = required(env, "RESEND_API_KEY");
  const from = required(env, "EMAIL_FROM");
  const fromEmail = mailbox(from);
  if (!/^re_[A-Za-z0-9_]{8,}$/.test(apiKey)) {
    throw new GcpConfigurationError("RESEND_API_KEY must be a Resend API key (re_...)");
  }
  return { apiKey, from, fromEmail };
}

export function getGmailConfig(env: Environment = process.env) {
  const from = required(env, "EMAIL_FROM");
  const delegatedUser = required(env, "GMAIL_DELEGATED_USER").toLowerCase();
  const serviceAccountEmail = required(env, "GMAIL_SERVICE_ACCOUNT_EMAIL").toLowerCase();
  const fromEmail = mailbox(from);

  if (!EMAIL_RE.test(delegatedUser)) {
    throw new GcpConfigurationError("GMAIL_DELEGATED_USER must be an email address");
  }
  if (!SERVICE_ACCOUNT_RE.test(serviceAccountEmail)) {
    throw new GcpConfigurationError(
      "GMAIL_SERVICE_ACCOUNT_EMAIL must be a service-account email address",
    );
  }
  if (fromEmail !== delegatedUser) {
    throw new GcpConfigurationError(
      "EMAIL_FROM mailbox must match GMAIL_DELEGATED_USER. Use an existing Workspace seat; do not create a billed user for sending.",
    );
  }

  return { from, fromEmail, delegatedUser, serviceAccountEmail };
}

function getDatabaseUrlConfig(env: Environment) {
  const raw = required(env, "DATABASE_URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new GcpConfigurationError("DATABASE_URL is not a valid URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new GcpConfigurationError("DATABASE_URL must be a postgres:// URL");
  }
  return { url };
}

// Each backend capability is optional. Absent entirely, it is off and its
// stores fail closed (the API answers 503 with a plain sentence), which is how
// the information site runs without paying for Cloud SQL, KMS or a mail seat.
// Present at all, it must be complete and valid, or the server refuses to start
// rather than run half-configured.
const CAPABILITIES: {
  name: string;
  vars: string[];
  read: (env: Environment) => unknown;
}[] = [
  {
    name: "database",
    vars: ["CLOUD_SQL_CONNECTION_NAME", "PGUSER", "PGDATABASE", "DATABASE_URL"],
    // Cloud SQL wins when both are present, matching createPool() in db.ts.
    read: (env) =>
      env.DATABASE_URL?.trim() && !env.CLOUD_SQL_CONNECTION_NAME?.trim()
        ? getDatabaseUrlConfig(env)
        : getCloudSqlConfig(env),
  },
  {
    name: "document uploads",
    vars: ["GCS_DOCS_QUARANTINE_BUCKET", "GCS_DOCS_KMS_KEY"],
    read: getGcsUploadConfig,
  },
  {
    name: "email",
    vars: ["EMAIL_FROM", "RESEND_API_KEY", "GMAIL_DELEGATED_USER", "GMAIL_SERVICE_ACCOUNT_EMAIL"],
    // Resend (src/lib/email/send.ts) or the Gmail seat. Resend alone needs no
    // Gmail variables; any Gmail variable present means Gmail must be whole.
    read: (env) => {
      if (env.RESEND_API_KEY?.trim()) getResendConfig(env);
      if (!env.RESEND_API_KEY?.trim() || env.GMAIL_DELEGATED_USER?.trim() || env.GMAIL_SERVICE_ACCOUNT_EMAIL?.trim()) {
        getGmailConfig(env);
      }
    },
  },
];

export function disabledCapabilities(env: Environment = process.env): string[] {
  return CAPABILITIES.filter((c) => !c.vars.some((v) => env[v]?.trim()))
    // The GCS quarantine pair is only one way to store documents: with an
    // S3-compatible store (deploy/baremetal) uploads are on, not off.
    .filter((c) => !(c.name === "document uploads" && env.STORAGE_DRIVER?.trim() === "s3"))
    .map((c) => c.name);
}

export function validateGcpRuntimeConfig(env: Environment = process.env): string[] {
  const errors: string[] = edgeConfigErrors(env);
  for (const { vars, read } of CAPABILITIES) {
    if (!vars.some((v) => env[v]?.trim())) continue;
    try {
      read(env);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return errors;
}
