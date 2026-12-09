# Earthvisa on Google Cloud

## Launch configuration (2026-12-07)

```
visitor -> Cloudflare (DNS, TLS, edge cache, Worker earthvisa-edge) -> Cloud Run earthvisa (asia-south1, scales to zero)
```

No Google load balancer, and no Cloud SQL, KMS or Gmail until a feature needs them. Every backend
capability is optional at runtime (see "Runtime contract"): without a database the forms answer 503
and the information site is unaffected.

| Monthly cost at launch traffic | |
|---|---|
| Cloud Run, request-based, 0-3 instances | $0 inside the free tier (180,000 vCPU-s, 360,000 GiB-s, 2M requests) |
| Cloudflare Free + Workers Free | $0 up to 100,000 requests a day; Workers Paid is $5/month above that |
| Artifact Registry | under $1 (each image is ~2 GB; the cleanup policy keeps 3) |
| Cloud Build | about $0.20 a build (e2-highcpu-8) |
| Database | $0 while off, or a free hosted Postgres via `DATABASE_URL`; Cloud SQL from ~$10/month |
| Google load balancer instead of Cloudflare | +$18.25/month, +$0.008/GB |

Measured on the production build: memory plateaus at ~650 MB across ~2,600 on-demand corridor
renders (up to 80 at once), so 1 GiB holds. With Next's default `isrFlushToDisk`, each of those
renders would also be written under `.next/server` (~550 KB a page), and on Cloud Run that disk is
the instance's memory.

### Deploy

`gcloud` lives at `/Users/adityapundir/.local/share/ultrac-gcp-tools/google-cloud-sdk/bin/gcloud`
and needs `CLOUDSDK_PYTHON=/Users/adityapundir/.local/bin/python3.13`. Its stored login has expired:
run `gcloud auth login` first.

```sh
P=asymmetric-song-510414-e2

# 1. Check, then build (~10 min). Note the digest in the output.
npm run data:check && npm test
gcloud builds submit . --config=deploy/gcp/cloudbuild.yaml --project=$P --region=asia-south1 \
  --service-account=projects/$P/serviceAccounts/earthvisa-build@$P.iam.gserviceaccount.com

# 2. First time only: the secret the Worker sends and Cloud Run checks.
openssl rand -hex 32 | tr -d '\n' > .data/edge-secret          # gitignored
gcloud secrets create earthvisa-edge-secret --project=$P --data-file=.data/edge-secret
gcloud secrets add-iam-policy-binding earthvisa-edge-secret --project=$P \
  --member=serviceAccount:earthvisa-web@$P.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor

# 3. Deploy the digest.
gcloud run deploy earthvisa --project=$P --region=asia-south1 \
  --image=asia-south1-docker.pkg.dev/$P/earthvisa/web@sha256:DIGEST \
  --service-account=earthvisa-web@$P.iam.gserviceaccount.com --port=3000 \
  --cpu=1 --memory=1Gi --concurrency=80 --min-instances=0 --max-instances=3 \
  --cpu-throttling --cpu-boost --timeout=60 \
  --ingress=all --no-invoker-iam-check \
  --set-secrets=EDGE_SHARED_SECRET=earthvisa-edge-secret:latest

# 4. Push the Worker. A new Worker version starts with an empty edge cache, which is
#    what makes the new revision's pages visible.
cd deploy/cloudflare
npx wrangler secret put EDGE_SHARED_SECRET     # first time: paste .data/edge-secret
npx wrangler deploy
```

- `--min-instances=0 --cpu-throttling`: billed only while a request is in flight.
- `--max-instances=3`: the ceiling on what a spike or a runaway crawler can cost.
- `--ingress=all --no-invoker-iam-check`: the Worker reaches run.app over the internet. A request
  without the Worker's secret gets a 308 to https://earthvisa.in (`src/proxy.ts`) and its
  client-IP/country headers are ignored (`src/lib/edge.ts`). `--no-invoker-iam-check` works under
  domain-restricted sharing, where an `allUsers` binding is refused.
- Database: set `DATABASE_URL` (any Postgres with a publicly trusted certificate, e.g. a free Neon
  project) through Secret Manager the same way, then run `DATABASE_URL=... node scripts/migrate.mjs`
  once from a laptop. Or the Cloud SQL variables below.

### Cloudflare, one time

1. Add earthvisa.in to a Cloudflare account (Free plan). Before switching nameservers, check the
   import kept: MX `smtp.google.com`, the SPF TXT, `_dmarc`, Google Workspace DKIM, the Zoho TXT and
   both `google-site-verification` TXT records (Search Console ownership hangs on them).
2. At GoDaddy, replace ns13/ns14.domaincontrol.com with Cloudflare's two nameservers.
3. Delete the apex A record `8.233.70.225`; `wrangler deploy` creates the apex record for the Worker's
   custom domain. Keep `www` as a proxied CNAME to earthvisa.in.
4. Rules: Redirect Rules template "Redirect from WWW to root" (301, keep query string). SSL/TLS:
   Always Use HTTPS on, minimum TLS 1.2. Do not bind the Worker to www: its cache is keyed by path,
   so www would be served apex pages instead of a redirect.
5. Move to Workers Paid ($5/month) before daily requests near 100,000; on Free, requests over the
   limit get Cloudflare error pages.

### After each deploy

- `curl -sI https://earthvisa.in/` is 200 with `cf-cache-status`; `https://www.earthvisa.in/x` is a
  301; `https://earthvisa-22oaqosdqa-el.a.run.app/` is a 308 to earthvisa.in; `/api/geo` shows your
  country.
- Bing/Yandex: `npm run indexnow <changed URLs>`. Without arguments it announces every URL; do that
  once at relaunch, not after routine deploys.

### Cost guardrails, one time

```sh
gcloud artifacts repositories set-cleanup-policies earthvisa --project=$P --location=asia-south1 \
  --policy=deploy/gcp/artifact-cleanup.json
gcloud billing budgets create --billing-account=012785-4A33D6-CB390A --display-name=earthvisa \
  --budget-amount=10USD --filter-projects=projects/$P \
  --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0
gcloud compute forwarding-rules list --project=$P   # earthvisa.in points at 8.233.70.225, a Google
gcloud compute addresses list --project=$P          # address: release leftovers once Cloudflare serves
```

A leftover forwarding rule costs ~$18/month and a reserved, unused address ~$7/month.

### Alternative: Google external Application Load Balancer

Everything stays in Google Cloud for +$18.25/month: serverless NEG, backend service with Cloud CDN
(without it every page view reaches Cloud Run), URL map with a www redirect, HTTPS proxy with a
Google-managed certificate for earthvisa.in and www, forwarding rule on the reserved address. Deploy
with `--ingress=internal-and-cloud-load-balancing`, set `GCP_TRUST_LOAD_BALANCER_HEADERS=1` instead of
`EDGE_SHARED_SECRET`, and add custom request headers `X-Earthvisa-Client-IP: {client_ip_address}` and
`X-Earthvisa-Client-Country: {client_region}`.

## App backend (iOS 1.0)

**Database: done 2026-12-09.** Neon, database `earthvisa_app` in the existing Neon project
(AWS us-east-1), separate from the website's old `neondb`. Every migration and the corridor
seed have run (59 corridors, 19 open). The connection strings live in `~/.earthvisa/neon.env`
on the owner's Mac, never in git: `DATABASE_URL` (pooled, for the server) and
`DATABASE_URL_DIRECT` (migrations, pg_dump). Smoke-tested with the real server: sign-in,
catalogue, create an application, delete the account (cascades).

Latency: the database is in Virginia. A server in Mumbai pays ~230 ms per query, so a
request with three queries takes ~0.6 s (measured). Either run the server in a US East
region next to it, or create a Neon project in ap-southeast-1 (Singapore) and re-run
`migrate.mjs` and `seed-corridors.mjs` there before launch, while it holds no user data.

The same Cloud Run service serves the app's API (`docs/app-api-v1.md`), the pay page and the ops
console (`/ops`). Everything below is one-time setup plus the env the deploy passes. Each group
is all-or-nothing: partially configured, the server refuses to start and says which variable.

| Capability | Secrets / env | Where it comes from |
|---|---|---|
| Database | `DATABASE_URL` | Neon (existing project) or any Postgres with a public CA cert |
| Documents | `GCS_DOCS_QUARANTINE_BUCKET`, `GCS_DOCS_KMS_KEY` | bucket + key below |
| Email (codes, updates) | `RESEND_API_KEY`, `EMAIL_FROM` | Resend; the domain's DKIM/SPF records already exist |
| Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay dashboard (live keys) |
| Push | `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID=66886UQDD3`, `APNS_BUNDLE_ID=in.earthvisa.app` | Apple Developer > Keys (APNs) |
| Apple token revocation | `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `APPLE_TOKEN_ENC_KEY` | Apple Developer > Keys (Sign in with Apple); `openssl rand -base64 32` |
| App Review login | `REVIEW_EMAIL`, `REVIEW_CODE` | any address on a domain you own + six digits |
| Ops console | `OPS_EMAILS` (comma list), optional `OPS_API_TOKEN` | operator addresses |
| Ops alerts | `OPS_NOTIFY_EMAIL` | where new paid applications and messages are announced |
| Cron | `CRON_SECRET` (32+ chars) | `openssl rand -hex 32`; same value as the Worker's secret |

```sh
# Documents: private bucket in Mumbai, default CMEK key, no lifecycle, no public access.
gcloud kms keyrings create earthvisa --location=asia-south1 --project=$P
gcloud kms keys create documents --keyring=earthvisa --location=asia-south1 --purpose=encryption --project=$P
gcloud storage buckets create gs://$P-documents --location=asia-south1 --uniform-bucket-level-access \
  --public-access-prevention --default-encryption-key=projects/$P/locations/asia-south1/keyRings/earthvisa/cryptoKeys/documents \
  --project=$P
gcloud storage service-agent --project=$P --authorize-cmek=projects/$P/locations/asia-south1/keyRings/earthvisa/cryptoKeys/documents
gcloud storage buckets add-iam-policy-binding gs://$P-documents --project=$P \
  --member=serviceAccount:earthvisa-web@$P.iam.gserviceaccount.com --role=roles/storage.objectAdmin
gcloud storage buckets add-iam-policy-binding gs://$P-documents --project=$P \
  --member=serviceAccount:earthvisa-web@$P.iam.gserviceaccount.com --role=roles/storage.legacyBucketReader
gcloud iam service-accounts add-iam-policy-binding earthvisa-web@$P.iam.gserviceaccount.com --project=$P \
  --member=serviceAccount:earthvisa-web@$P.iam.gserviceaccount.com --role=roles/iam.serviceAccountTokenCreator

# Schema and catalog, from a laptop, once per release that changes them.
DATABASE_URL=... node scripts/migrate.mjs
DATABASE_URL=... node scripts/seed-corridors.mjs            # prints open/closed corridors with prices

# Each secret: gcloud secrets create <name> --data-file=-  (then grant earthvisa-web secretAccessor),
# then add to the deploy in step 3 above, e.g.
#   --set-secrets=EDGE_SHARED_SECRET=earthvisa-edge-secret:latest,DATABASE_URL=earthvisa-database-url:latest,...
#   --set-env-vars=GCS_DOCS_QUARANTINE_BUCKET=$P-documents,GCS_DOCS_KMS_KEY=projects/$P/locations/asia-south1/keyRings/earthvisa/cryptoKeys/documents,EMAIL_FROM=Earth\ Visa\ <hello@earthvisa.in>,APNS_TEAM_ID=66886UQDD3,APNS_BUNDLE_ID=in.earthvisa.app,OPS_EMAILS=...,OPS_NOTIFY_EMAIL=...
cd deploy/cloudflare && npx wrangler secret put CRON_SECRET      # same value as Cloud Run's
```

Then, once:
- Razorpay > Webhooks: `https://earthvisa.in/api/webhooks/razorpay`, secret = `RAZORPAY_WEBHOOK_SECRET`,
  events `payment.captured`, `payment.authorized`, `payment.failed`, `order.paid`, `refund.processed`,
  `refund.failed`.
- Check: `curl -s https://earthvisa.in/api/auth/methods` shows `email: true`;
  `curl -s 'https://earthvisa.in/api/corridors?residence=IND'` lists the open corridors;
  `curl -sI https://earthvisa.in/.well-known/apple-app-site-association` is 200 `application/json`;
  sign in at `https://earthvisa.in/ops` with an `OPS_EMAILS` address.
- Prices and which corridors are open are operator decisions: change them in `/ops` (Corridors),
  not by re-running the seed (a re-run never re-prices or re-opens an open corridor).

## Migration record (2026-10-03)

Deployment project: `asymmetric-song-510414-e2`; billing `012785-4A33D6-CB390A`; region `asia-south1` (Mumbai). Spinalfluid is explicitly excluded from this migration.

Enabled Cloud Run, Cloud Build, Artifact Registry and Secret Manager APIs. Created the `earthvisa` Docker repository and two service accounts: `earthvisa-build` and `earthvisa-web`. The builder has repository-scoped image write access, build-source bucket read access, and project log writing. The web identity currently has no application data access. No service-account keys were created.

Build source upload uses `.gcloudignore`, an explicit allowlist including the generated data manifest. Local secrets, caches, git metadata and development stores are excluded. `npm run data:check` passed, all 11 existing tests passed, and TypeScript checking passed. Fixed error-boundary navigation to use Next Link and made reduced-motion count updates cancellable via the existing animation-frame lifecycle. Lint now passes with 17 pre-existing warnings; this is not a full production-readiness claim.

Cloud Build: `d90c7890-5672-477b-b099-e04553b57b09`. Build is asynchronous; check completion and image digest before deploying. Image tag: `asia-south1-docker.pkg.dev/asymmetric-song-510414-e2/earthvisa/web:d90c7890-5672-477b-b099-e04553b57b09`.

## Deployment conditions (2026-10-03)

Use the immutable digest from the successful build, port 3000, the `earthvisa-web@asymmetric-song-510414-e2.iam.gserviceaccount.com` runtime identity, zero minimum instances, a small maximum instance count and authenticated access for the initial validation deployment. Do not provide AWS credentials to make the GCP deployment appear migrated. Canonical site URL remains https://earthvisa.in; avoid publishing an indexed duplicate preview.

Verify HTTP health, the home page, representative passport/corridor pages, CSS, robots/sitemap, and mobile manifest/bundle integrity before domain cutover. The health route is liveness only and does not validate database, email, SMS or uploads.

## Outstanding migration dependencies (as of 2026-10-03)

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

## Runtime contract

A production server validates this when it starts. Each capability is optional: absent entirely, it
is off, its API routes answer 503 and the startup log names it; present at all, it must be complete
and valid or the server refuses to start.

- Database: `CLOUD_SQL_CONNECTION_NAME`, `PGUSER` and `PGDATABASE` select Cloud SQL IAM
  authentication (runtime service account needs `roles/cloudsql.client` and must exist as a Cloud
  SQL IAM database user). Otherwise `DATABASE_URL`, verified TLS against the system trust store.
- `GCS_DOCS_QUARANTINE_BUCKET` names a private, uniform-access quarantine
  bucket. `GCS_DOCS_KMS_KEY` is the full CryptoKey resource name configured as
  that bucket's default KMS key. The runtime identity needs object creation,
  bucket metadata read, and `iam.serviceAccounts.signBlob`; the Cloud Storage
  service agent needs encrypt/decrypt on the key. NO lifecycle rule: this
  bucket is where application documents live until the account is deleted
  (a seven-day rule would delete passports mid-application). The app uploads
  with signed PUTs from a native client and the ops console uploads through the
  server, so the bucket needs no CORS.
- `EMAIL_FROM`, `GMAIL_DELEGATED_USER`, and `GMAIL_SERVICE_ACCOUNT_EMAIL`
  configure keyless Gmail API sending. The sender mailbox and delegated user
  must match. Enable Gmail API and IAM Service Account Credentials API, grant
  the runtime identity `iam.serviceAccounts.signJwt` on the named service
  account, and authorize that service account's OAuth client ID for
  `https://www.googleapis.com/auth/gmail.send` in Google Workspace domain-wide
  delegation.
- Edge trust, one of: `EDGE_SHARED_SECRET` (32+ characters, the same value as the Worker's secret;
  client headers are trusted only on requests carrying it), or `GCP_TRUST_LOAD_BALANCER_HEADERS=1`
  (only with ingress `internal-and-cloud-load-balancing`). With neither, rate limits share one
  bucket and `/api/geo` returns null.

Phone auth is deliberately unavailable in production. Identity Platform does
not accept an application-generated OTP: it changes the start/verify contract
to use client attestation and Identity Platform session state. The iOS client,
server verification routes, replay handling, and account linking must migrate
together before it can be enabled.

There is no malware scanner: uploads are checked for size and file signature
(PDF/JPEG/PNG magic bytes) on `complete`, `scanState` stays `pending`, and the
ops console labels documents as unscanned. The outbox worker runs every minute
from the Worker's cron trigger (`deploy/cloudflare/worker.mjs`).
