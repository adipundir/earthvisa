# Earth Visa on a home Ubuntu server

This is the backend the iOS app talks to. It serves the sign-in, applications, uploads, push and
payment API under `/api/*` and the over-the-air visa data under `/mobile/*`. The website is the
same server. The app hard-codes `https://earthvisa.in` (`Auth.swift`, `DataStore.swift`), so
nothing in the app changes when the host moves. Only DNS does.

```
iPhone ──https──> Cloudflare ─┬─ earthvisa.in ──> earthvisa-edge Worker ──> origin.earthvisa.in ─┐
                              └─ files.earthvisa.in (presigned uploads/downloads) ──────────────┤
                                                                                   Cloudflare Tunnel
                                                                                                 │
home server (no open ports, CGNAT is fine):  cloudflared ─> web:3000 / minio:9000                │
                                             web ─> db (Postgres 17)          <───────────────────┘
                                             backup: nightly pg_dump
```

| Service | What | Data on disk |
|---|---|---|
| `web` | Next.js: site, app API, OTA bundle, pay page, /ops | none (stateless) |
| `db` | Postgres 17 | `/srv/earthvisa/pg` |
| `minio` | S3-compatible store for passport scans, photos, delivered visas | `/srv/earthvisa/minio` |
| `cloudflared` | outbound tunnel | none |
| `backup` | `pg_dump` every 24 h, keeps 14 | `/srv/earthvisa/backups` |
| `tools` | one-off: migrations, corridor seed, bucket (deploy.sh runs them) | none |

The every-minute job (`/api/cron/outbox`: push and email outbox, refunds, deletions, retention
sweeps) is fired by the Worker's cron trigger, which holds the edge secret.

## Hardware

- **16 GB RAM minimum.** The production build prerenders ~3,000 pages with an 8 GB Node heap
  (Dockerfile `NODE_OPTIONS`). Running needs far less: about 1 GB for everything.
- An SSD, and a UPS. Postgres and the document store are on this one disk, so the off-site copy
  below is not optional once real users exist.

## 1. The server, once (~20 min)

Ubuntu Server 24.04, then:

```sh
sudo apt update && sudo apt -y upgrade && sudo apt -y install unattended-upgrades
curl -fsSL https://get.docker.com | sudo sh
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --ssh   # SSH from anywhere, no open port
sudo mkdir -p /opt/earthvisa /srv/earthvisa && sudo chmod 700 /opt/earthvisa /srv/earthvisa
```

Copy `env.example` to `/opt/earthvisa/.env`, fill it in, `sudo chmod 600 /opt/earthvisa/.env`.

Wake up after a power cut: BIOS "Restore on AC power loss" = On. Docker starts at boot and every
service is `restart: unless-stopped`.

## 2. Cloudflare, once

1. Move earthvisa.in's nameservers from GoDaddy to Cloudflare. Copy **every** record first:
   Zoho MX (mx/mx2/mx3.zoho.in), SPF, DKIM, DMARC and verification TXT records. Mail breaks
   silently if one is missed.
2. Zero Trust > Networks > Tunnels > Create `earthvisa-home` (cloudflared). Put its token in
   `/opt/earthvisa/tunnel.env` as `TUNNEL_TOKEN=...` (chmod 600). Public hostnames:
   - `origin.earthvisa.in` -> `http://web:3000`
   - `files.earthvisa.in` -> `http://minio:9000`
3. Caching > Cache Rules: **Bypass cache** when hostname equals `files.earthvisa.in`. Those
   responses are passport scans behind signed URLs and must never sit in an edge cache.
4. `deploy/cloudflare`: `npx wrangler secret put EDGE_SHARED_SECRET` and `CRON_SECRET` (the same
   values as `.env`), then `npx wrangler deploy`. `ORIGIN_URL` already points at
   `https://origin.earthvisa.in`.
5. Only now point the apex at the Worker. Until this step Vercel keeps serving the site.

## 3. Deploy (every release, from the Mac)

```sh
EV_HOST=<user>@<tailscale-name> deploy/baremetal/deploy.sh
```

It ships the committed tree with `git archive`, builds on the server (native CPU, no registry),
creates the bucket, runs every migration and the corridor seed (all idempotent), restarts, and
waits for `/api/health`. The first build takes 10-20 minutes, later ones less.

Check it from anywhere:

```sh
curl -s https://earthvisa.in/api/health
curl -s https://earthvisa.in/api/auth/methods       # what sign-in the app will offer
curl -sI https://earthvisa.in/mobile/manifest.json  # OTA data for the app
```

## Backups: get a copy off this machine

Nightly dumps land in `/srv/earthvisa/backups`, which is the same disk as the database. Add an
off-site copy (Cloudflare R2's free 10 GB is enough) with rclone from the host's crontab:

```
30 3 * * * rclone sync /srv/earthvisa/backups r2:earthvisa-backups/pg && rclone sync /srv/earthvisa/minio r2:earthvisa-backups/minio
```

Restore: `docker compose exec -T db pg_restore -U earthvisa -d earthvisa --clean < file.dump`.
Test a restore once before launch: an untested backup is a hope.

## Operating

```sh
cd /opt/earthvisa
sudo docker compose ps                      # everything healthy?
sudo docker compose logs -f --tail 100 web  # start-up names any missing/half-set variable
sudo docker compose logs backup             # last dump written?
cat src/REVISION                            # which commit is live
```

Rollback: check out the previous commit on the Mac and run `deploy.sh` again. The schema scripts
are `CREATE ... IF NOT EXISTS` style and are not rolled back; read the diff of `scripts/init-*.mjs`
between the two commits before rolling back across a schema change.
