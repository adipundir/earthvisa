# Earthvisa on Google Cloud

## Current migration record (2026-10-03)

Deployment project: `asymmetric-song-510414-e2`; billing `012785-4A33D6-CB390A`; region `asia-south1` (Mumbai). Spinalfluid is explicitly excluded from this migration.

Enabled Cloud Run, Cloud Build, Artifact Registry and Secret Manager APIs. Created the `earthvisa` Docker repository and two service accounts: `earthvisa-build` and `earthvisa-web`. The builder has repository-scoped image write access, build-source bucket read access, and project log writing. The web identity currently has no application data access. No service-account keys were created.

Build source upload uses `.gcloudignore`, an explicit allowlist including the generated data manifest. Local secrets, caches, git metadata and development stores are excluded. `npm run data:check` passed, all 11 existing tests passed, and TypeScript checking passed. Fixed error-boundary navigation to use Next Link and made reduced-motion count updates cancellable via the existing animation-frame lifecycle. Lint now passes with 17 pre-existing warnings; this is not a full production-readiness claim.

Cloud Build: `d90c7890-5672-477b-b099-e04553b57b09`. Build is asynchronous; check completion and image digest before deploying. Image tag: `asia-south1-docker.pkg.dev/asymmetric-song-510414-e2/earthvisa/web:d90c7890-5672-477b-b099-e04553b57b09`.

## Deployment conditions

Use the immutable digest from the successful build, port 3000, the `earthvisa-web@asymmetric-song-510414-e2.iam.gserviceaccount.com` runtime identity, zero minimum instances, a small maximum instance count and authenticated access for the initial validation deployment. Do not provide AWS credentials to make the GCP deployment appear migrated. Canonical site URL remains https://earthvisa.in; avoid publishing an indexed duplicate preview.

Verify HTTP health, the home page, representative passport/corridor pages, CSS, robots/sitemap, and mobile manifest/bundle integrity before domain cutover. The health route is liveness only and does not validate database, email, SMS or uploads.

## Outstanding migration dependencies

- Current public earthvisa.in responds HTTP 402 / DEPLOYMENT_DISABLED from Vercel. DNS remains at GoDaddy (ns13/ns14.domaincontrol.com), not the AWS hosted zone. No DNS changed.
- `earthvisa-db` PostgreSQL 18.3 is in terminal `inaccessible-encryption-credentials` state. Its KMS key is enabled, but this does not revive the terminal instance. Latest final snapshot `rds-final:earthvisa-db-db-3inm6mfrhbvkrw2juv7wrpof4e` is available, dated September 1. A restore/export and verified import are required before switching data-backed features. Do not initialize an empty replacement and claim data migrated.
- Both `earthvisa-docs-aps1` and `earthvisa-docs-quarantine-aps1` currently have zero objects.
- Source now uses Cloud Storage signed uploads, Workspace Gmail API, the Cloud SQL connector, and GCP load-balancer headers. The resource and IAM requirements below still must be provisioned and verified before release.
- Phone auth is fail-closed pending a coordinated Identity Platform client and server migration.
- Direct Cloud Run ingress remains unsafe for trusted client headers; restrict it before enabling public access.
- No AWS database restored, no production data exported, no DNS or existing service changed.

## Commands

Google CLI is installed locally at `/Users/adityapundir/.local/share/ultrac-gcp-tools/google-cloud-sdk/bin/gcloud`; set `CLOUDSDK_PYTHON=/Users/adityapundir/.local/bin/python3.13` when invoking it.

```sh
gcloud builds submit . --config=deploy/gcp/cloudbuild.yaml \
  --project=asymmetric-song-510414-e2 --region=asia-south1 \
  --service-account=projects/asymmetric-song-510414-e2/serviceAccounts/earthvisa-build@asymmetric-song-510414-e2.iam.gserviceaccount.com
```

Final lint-fixed build submitted: `41ab48d5-1a42-4a3f-ac33-fbfc358e097c`. Initial successful digest: `sha256:f79a8b419e602592ea8bd06aec2919b1c6befedb95e66e0e9e33ced78f6e1881`. An authenticated Cloud Run deployment of the initial build is in progress, 1 CPU / 1 GiB, concurrency 20, 0–2 instances, port 3000. No application credentials attached.

## First deployment verification

Cloud Run revision `earthvisa-00001-n4h` is Ready. URL: https://earthvisa-22oaqosdqa-el.a.run.app (IAM authentication required). Authenticated checks returned 200 for `/api/health`, `/`, `/passport/india/thailand`, `/robots.txt`, `/sitemap.xml`, CSS and `/mobile/manifest.json`. Core/detail/VFS mobile bundle SHA-256 hashes and byte lengths match the manifest; no unintended Content-Encoding header was present. Robots and sitemap retain the earthvisa.in canonical host. This is a privately deployed website, not a completed database/email/SMS migration or domain cutover.

## Final image deployment

Build `41ab48d5-1a42-4a3f-ac33-fbfc358e097c` succeeded. Deployed immutable digest `sha256:6d92e914fa097f87e245410fa32762cf86d478efddbbd4f6792bde3f4da383b6` as revision `earthvisa-00002-pbx`, with 100% of this private service's traffic. No public-domain cutover or database recovery performed. GoDaddy access question is pending.

## GCP-only runtime contract

The application now validates this contract when a production server starts:

- `CLOUD_SQL_CONNECTION_NAME`, `PGUSER`, and `PGDATABASE` select Cloud SQL IAM
  authentication. The runtime service account needs `roles/cloudsql.client` and
  must exist as a Cloud SQL IAM database user.
- `GCS_DOCS_QUARANTINE_BUCKET` names a private, uniform-access quarantine
  bucket. `GCS_DOCS_KMS_KEY` is the full CryptoKey resource name configured as
  that bucket's default KMS key. The runtime identity needs object creation,
  bucket metadata read, and `iam.serviceAccounts.signBlob`; the Cloud Storage
  service agent needs encrypt/decrypt on the key. Configure a seven-day
  lifecycle and CORS for `PUT`, `Content-Type`, `Content-Length`, and
  `x-goog-encryption-kms-key-name` and `x-goog-if-generation-match`.
- `EMAIL_FROM`, `GMAIL_DELEGATED_USER`, and `GMAIL_SERVICE_ACCOUNT_EMAIL`
  configure keyless Gmail API sending. The sender mailbox and delegated user
  must match. Enable Gmail API and IAM Service Account Credentials API, grant
  the runtime identity `iam.serviceAccounts.signJwt` on the named service
  account, and authorize that service account's OAuth client ID for
  `https://www.googleapis.com/auth/gmail.send` in Google Workspace domain-wide
  delegation.
- `GCP_TRUST_LOAD_BALANCER_HEADERS=1` is valid only after Cloud Run ingress is
  `internal-and-cloud-load-balancing`. Configure the Application Load
  Balancer to replace `X-Earthvisa-Client-IP` with `{client_ip_address}` and
  `X-Earthvisa-Client-Country` with `{client_region}`.

Phone auth is deliberately unavailable in production. Identity Platform does
not accept an application-generated OTP: it changes the start/verify contract
to use client attestation and Identity Platform session state. The iOS client,
server verification routes, replay handling, and account linking must migrate
together before it can be enabled.

The clean document bucket, malware scanner/promotion worker, outbox worker, and
their event delivery remain separate release blockers. A signed quarantine
upload is not evidence that a filing document is ready for use.
