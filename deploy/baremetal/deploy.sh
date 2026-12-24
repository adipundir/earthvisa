#!/usr/bin/env bash
# Builds the committed tree on this Mac for linux/amd64, loads the images onto
# the home server over SSH, migrates, and restarts.
#
#   EV_HOST=spinalcore deploy/baremetal/deploy.sh
#
# EV_HOST is anything ssh accepts (an ~/.ssh/config alias over Tailscale). The
# server needs Docker and /opt/earthvisa/{.env,tunnel.env}; see README.md.
#
# The server does not build: the production build prerenders ~3,000 pages with
# an 8 GB Node heap, and the home server has 4 GB. No registry is involved; the
# images travel as a `docker save` stream.
#
# Only COMMITTED code ships (git archive): a deploy must be reproducible from a
# commit, never from whatever happened to be in the working tree.
set -euo pipefail
cd "$(dirname "$0")/../.."
HOST="${EV_HOST:?set EV_HOST=user@host}"
DIR=/opt/earthvisa
REV=$(git rev-parse --short HEAD)

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "note: uncommitted changes are NOT deployed; shipping $REV as committed"
fi

echo "==> checks"
npm run data:check
npx tsc --noEmit -p .
ssh "$HOST" "sudo test -f $DIR/.env && sudo test -f $DIR/tunnel.env" \
  || { echo "missing $DIR/.env or $DIR/tunnel.env on $HOST (see deploy/baremetal/README.md)"; exit 1; }

echo "==> build $REV for linux/amd64 (the first build takes a while)"
CTX=$(mktemp -d)
trap 'rm -rf "$CTX"' EXIT
git archive --format=tar HEAD | tar -x -C "$CTX"
echo "$REV" > "$CTX/REVISION"
docker buildx build --platform linux/amd64 --target runner \
  -t "earthvisa-web:$REV" -t earthvisa-web:current --load "$CTX"
docker buildx build --platform linux/amd64 --target tools \
  -t earthvisa-tools:current --load "$CTX"

echo "==> ship images and compose to $HOST"
docker save "earthvisa-web:$REV" earthvisa-web:current earthvisa-tools:current \
  | gzip -1 | ssh "$HOST" "gunzip | sudo docker load -q"
COPYFILE_DISABLE=1 tar --no-xattrs -C deploy/baremetal -czf - compose.yaml edge | ssh "$HOST" "
  set -e; sudo tar -xzf - -C $DIR --no-same-owner; echo $REV | sudo tee $DIR/REVISION >/dev/null"

echo "==> database, bucket, schema"
ssh "$HOST" "set -e; dc() { sudo docker compose -f $DIR/compose.yaml \"\$@\"; }
  dc up -d --wait db minio
  dc run --rm tools node deploy/baremetal/init-bucket.mjs
  dc run --rm tools node scripts/migrate.mjs
  dc run --rm tools node scripts/seed-corridors.mjs
  dc run --rm tools node scripts/seed-mock-interview.mjs"

echo "==> start"
ssh "$HOST" "sudo docker compose -f $DIR/compose.yaml up -d --remove-orphans && sudo docker image prune -f >/dev/null"

echo "==> health"
if ssh "$HOST" "for i in \$(seq 1 90); do sudo docker compose -f $DIR/compose.yaml ps web | grep -q healthy && exit 0; sleep 2; done; exit 1"; then
  echo "web is healthy ($REV)"
else
  echo "web did not become healthy: ssh $HOST 'cd $DIR && sudo docker compose logs --tail 100 web'"
  exit 1
fi

# Cloudflare keeps page HTML at the edge (a day, a year for fully static pages),
# so drop the old copies now that the new build is serving.
echo "==> purge cloudflare"
PURGE="${CF_PURGE:-$HOME/Documents/Projects/spinalcore/cf-purge.sh}"
if [[ -x "$PURGE" ]]; then "$PURGE" earthvisa.in; else echo "warning: $PURGE not found, purge the Cloudflare cache by hand"; fi
