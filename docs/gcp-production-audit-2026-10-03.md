# Earthvisa: requirements for full GCP deployment

Inspected October 3, 2026. This is a source and configuration audit, not a complete security review. No cloud settings changed during this audit.

## Verified current deployment

Cloud Run `earthvisa` in `asia-south1`, project `asymmetric-song-510414-e2`, serves revision `earthvisa-00002-pbx`. It is private. Its only explicit environment variable is `NEXT_PUBLIC_SITE_URL`; no DATABASE_URL or messaging settings are attached. Secret Manager lists no secrets. Cloud SQL Admin API is disabled, so this audit cannot enumerate SQL instances. Prior HTTP checks verified informational pages and static/mobile assets, not transactional features.

## Required work, in dependency order

1. **Recover and migrate PostgreSQL.** AWS RDS was verified in terminal inaccessible-encryption-credentials state; an available September 1 final snapshot exists. Restore to a temporary instance, inspect/export actual tables and rows, import to Cloud SQL, reconcile counts and relationships, and retain the recovery snapshot. Do not claim an empty schema as migrated data. Provision Cloud SQL in Mumbai with backups/PITR, an application database role and a migration role. `src/lib/db.ts` and `scripts/lib/db.mjs` currently force RDS CA-based TLS: adapt both to a Cloud SQL connector or Auth Proxy socket. Run `scripts/migrate.mjs`, which includes six schema scripts in dependency order; verify existing corridor/form publication rather than blindly reseeding. Source evidence: src/lib/db.ts:59, scripts/migrate.mjs:27, scripts/init-filing-db.mjs.

2. **Attach runtime secrets and permissions.** Store database/messaging credentials in Secret Manager; give the web identity access only to required secrets and Cloud SQL connectivity. Build identity must remain separate. Preserve the server-side Apple audience (`APPLE_BUNDLE_ID`, default in.earthvisa.app); Apple login itself uses public JWKS and does not require Cognito or a wholesale auth rewrite. Accounts, sessions, OTPs and throttles are PostgreSQL-backed.

3. **Replace AWS messaging.** `src/lib/auth/sms.ts` calls AWS End User Messaging and requires AWS_SMS_SENDER_ID, AWS_SMS_ENTITY_ID and AWS_SMS_TEMPLATE_ID. Select a real replacement compatible with the intended Indian OTP delivery; implement and test delivery, expiry, replay, rate limits and account linking. `src/lib/earthling/email.ts` directly calls SES and requires EMAIL_FROM, restricted to noreply@earthvisa.in. Replace its transport and configure sender/domain authentication. Moving the container does not migrate either service. Credentials/provider onboarding are still needed; a GCP deployment API key is not the solution.

4. **Replace document storage and implement processing.** `src/lib/filing/uploads.ts` hardcodes ap-south-1, the AWS quarantine bucket, KMS alias and x-amz headers. Implement Cloud Storage signed uploads with equivalent ownership, content-type/size, expiry and overwrite protections; validate against actual GCS requests and the iOS client. Create private quarantine/clean buckets, CORS where browser uploads need it, retention/lifecycle controls and appropriate signing permissions. Both AWS document buckets were empty. A scanner/promotion worker is not present in this repo: implement event delivery, scan results, DB state changes, retries and cleanup before treating uploads as usable filing documents.

5. **Replace ingress assumptions and wire the domain.** `src/lib/client-ip.ts` trusts cloudfront-viewer-address; direct Cloud Run does not provide the origin restrictions that made that trust valid. Establish and test a trusted load-balancer client-IP strategy; reject spoofed headers and prevent bypass of that edge. `src/app/api/geo/route.ts` needs the selected edge's country signal or an honest unknown fallback. Configure HTTPS for earthvisa.in/www, redirects and canonical URLs; update GoDaddy DNS while preserving email/TXT records. Direct Cloud Run domain mapping is not offered in Mumbai and is not Google's recommended production path. A global external Application Load Balancer with serverless NEG is the documented option. Restrict origin ingress appropriately. No DNS change is complete today.

6. **Complete missing product workers.** This repo inserts notification events into `outbox` (src/lib/enquiries.ts and src/lib/filing/store.ts), but no outbox publisher/consumer implementation was found. Schema fields also describe retention cleanup and document scanning without corresponding workers. Implement and deploy these with retries, idempotency, failure visibility and scheduling. Payment capture is explicitly unimplemented in scripts/init-filing-db.mjs:764; payment/refund tables do not establish a working checkout. Verify any separate operator service before asserting end-to-end filing is available. These are product gaps, not GCP configuration fixes.

7. **Finish release operations and acceptance checks.** cloudbuild.yaml builds/pushes an image only; no repo GitHub workflow directory was found. Add repeatable infrastructure/deploy configuration, migration job, secret bindings, image-digest rollout, rollback and monitoring. Configure error/availability/budget alerts and test backup restore. Validate real PostgreSQL-backed subscriptions, reports, Earthling claim/verification, Apple/phone sessions, account deletion, enquiries, draft/submit ownership, uploads/scanning, notifications and payment only where implemented. Current 11 tests cover data parsing; they do not verify these backend flows. `/api/health` intentionally checks only liveness.

## Configuration classification

- Build-time: NEXT_PUBLIC_SITE_URL=https://earthvisa.in, optional NEXT_PUBLIC_CLARITY_ID, GOOGLE_SITE_VERIFICATION, BING_SITE_VERIFICATION. Preserve generated data timestamps and manifests; data/ is authoritative.
- Runtime: database connection and its secure GCP transport; email sender/transport credentials; replacement SMS configuration; Apple bundle audience; configurable GCS bucket/signing/encryption settings replacing hardcoded AWS constants.
- Infrastructure: Cloud SQL Admin API, SQL instance/backup policy; Secret Manager versions and IAM; GCS buckets/event processing; load balancer/TLS/DNS; worker/job schedules; logging/alerts and CI identity.

## Practical release boundary

The informational site can be published independently after ingress/DNS/SEO checks and making unavailable transactions explicit. Full feature parity requires database, authentication/messaging and storage work. Fully operational visa filing additionally requires the missing processing/notification/payment/operator workflows. None should be labelled complete based on a 200 health response.

Official references:
- https://docs.cloud.google.com/sql/docs/postgres/connect-run
- https://docs.cloud.google.com/run/docs/mapping-custom-domains
- https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html
