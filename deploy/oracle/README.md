# Earth Visa on free tiers: Oracle + Cloudflare + Neon

Decided 2026-12-09: no Google Cloud (it bills). Every piece below has a free tier that allows
commercial use and stays up without traffic.

| Piece | Service | Free allowance | Notes |
|---|---|---|---|
| Server | Oracle Cloud Always Free, Ampere A1 VM | 2 OCPU / 12 GB in total, 200 GB disk, 10 TB egress | `compose.yaml`: the Next.js image + a Cloudflare Tunnel |
| Edge, TLS, DNS, cron | Cloudflare (Worker `deploy/cloudflare`, Tunnel) | 100k Worker requests/day | Worker cron runs the outbox every minute |
| Database | Neon, database `earthvisa_app` | 100 CU-hours/month, ~0.5-1 GB | done; URLs in `~/.earthvisa/neon.env` |
| Documents | Oracle Object Storage (S3 API) | 20 GB | `STORAGE_DRIVER=s3`; same tenancy, stays in India |
| Email | Resend | 3,000/month, 100/day | key already exists |
| Payments | Razorpay | no fixed fee | per-transaction only |

## Oracle, once (owner, ~30 min)

1. Sign up at oracle.com/cloud/free. Home region **India South (Hyderabad)** or **India West
   (Mumbai)**; it cannot be changed later. A card is asked for verification only.
   Oracle may reclaim an Always Free VM that is nearly idle (CPU, network and memory all under
   20%) for 7 days. Real traffic and the Worker's once-a-minute cron help; upgrading the account
   to Pay As You Go (Always Free resources stay free) is widely reported to stop it. If you do,
   set a $1 budget alert so anything billable is noticed at once. Keep the VM disposable: this
   directory rebuilds it in minutes, and no data lives on it.
2. Compute > Instances > Create: Ubuntu 24.04, shape **VM.Standard.A1.Flex, 1 OCPU, 6 GB**
   (half the allowance; leaves room for a second VM). Paste your SSH public key. No ingress
   rules beyond SSH are needed: the tunnel is outbound.
3. Storage > Buckets > Create `earthvisa-docs` (private, Standard tier). Identity > your user >
   Customer secret keys > Generate: that pair is `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`.
   The S3 endpoint is `https://<namespace>.compat.objectstorage.<region>.oraclecloud.com`
   (namespace is on the Tenancy page; region e.g. `ap-hyderabad-1`).
4. On the VM:
   ```sh
   curl -fsSL https://get.docker.com | sudo sh
   sudo mkdir -p /opt/earthvisa && sudo chmod 700 /opt/earthvisa
   ```

## Cloudflare, once

1. Move earthvisa.in's nameservers from GoDaddy to Cloudflare, keeping MX, SPF, DKIM, DMARC and
   the verification TXT records (see docs/launch-2026-12-07.md).
2. Zero Trust > Networks > Tunnels > Create `earthvisa-origin`; copy its token into
   `/opt/earthvisa/tunnel.env` as `TUNNEL_TOKEN=...`. Public hostname `origin.earthvisa.in` ->
   `http://web:3000`.
3. `deploy/cloudflare/wrangler.toml`: `ORIGIN_URL = "https://origin.earthvisa.in"`, then
   `npx wrangler deploy` and `npx wrangler secret put EDGE_SHARED_SECRET` / `CRON_SECRET`.

## /opt/earthvisa/.env (chmod 600)

```
NEXT_PUBLIC_SITE_URL=https://earthvisa.in
DATABASE_URL=<pooled URL from ~/.earthvisa/neon.env>
EDGE_SHARED_SECRET=<openssl rand -hex 32, same as the Worker>
CRON_SECRET=<openssl rand -hex 32, same as the Worker>
STORAGE_DRIVER=s3
S3_ENDPOINT=https://<namespace>.compat.objectstorage.<region>.oraclecloud.com
S3_REGION=<region>
S3_BUCKET=earthvisa-docs
S3_FORCE_PATH_STYLE=1
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
RESEND_API_KEY=re_...
EMAIL_FROM=Earth Visa <hello@earthvisa.in>
RAZORPAY_KEY_ID=...  RAZORPAY_KEY_SECRET=...  RAZORPAY_WEBHOOK_SECRET=...
APNS_KEY_P8=...  APNS_KEY_ID=...  APNS_TEAM_ID=66886UQDD3  APNS_BUNDLE_ID=in.earthvisa.app
APPLE_TEAM_ID=66886UQDD3  APPLE_KEY_ID=...  APPLE_PRIVATE_KEY=...  APPLE_TOKEN_ENC_KEY=...
REVIEW_EMAIL=<unguessable address, in Keychain "earthvisa-review-account">  REVIEW_CODE=<six digits>
OPS_EMAILS=...  OPS_NOTIFY_EMAIL=...
```

Each capability is all-or-nothing: a partly configured one stops the server at start-up and the
log names the variable (src/instrumentation.ts).

Before the first deploy, prove the bucket honours what the driver signs (type, length,
create-only), from this Mac:

```sh
S3_TEST_ENDPOINT=... S3_TEST_REGION=... S3_TEST_BUCKET=earthvisa-docs \
S3_TEST_KEY=... S3_TEST_SECRET=... node --import tsx --test tests/storage-s3.test.ts
```

If only the create-only (412) assertion fails, the store ignores If-None-Match: set
`S3_CREATE_ONLY=0`. Every key is a fresh UUID, so nothing is overwritten in practice.

## Deploy

```sh
EV_HOST=ubuntu@<vm-ip> deploy/oracle/deploy.sh
```

Builds `linux/arm64` on this Mac, ships it over SSH, restarts, waits for `/api/health`.

## Database location

Neon's `earthvisa_app` is in AWS us-east-1 while this server is in India: ~230 ms per query,
~0.6 s for the trips list (measured). Create a Neon project in ap-southeast-1 (Singapore), rerun
`scripts/migrate.mjs` and `scripts/seed-corridors.mjs` there, and swap `DATABASE_URL`, before
any user data exists.
