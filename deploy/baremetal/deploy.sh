#!/usr/bin/env bash
# Ships the committed tree to the home server, builds it THERE (native CPU, no
# emulation, no registry), migrates, and restarts.
#
#   EV_HOST=aditya@earthvisa-home deploy/baremetal/deploy.sh
#
# EV_HOST is anything ssh accepts (a Tailscale name works). The server needs
# Docker and /opt/earthvisa/{.env,tunnel.env}; see README.md.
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

echo "==> ship $REV to $HOST"
scp -q deploy/baremetal/compose.yaml "$HOST:/tmp/ev-compose.yaml"
git archive --format=tar HEAD | gzip -1 | ssh "$HOST" "
  set -e
  sudo test -f $DIR/.env || { echo 'missing $DIR/.env (see deploy/baremetal/README.md)'; exit 1; }
  sudo rm -rf $DIR/src.new && sudo mkdir -p $DIR/src.new
  gunzip | sudo tar -x -C $DIR/src.new
  echo $REV | sudo tee $DIR/src.new/REVISION >/dev/null
  sudo rm -rf $DIR/src && sudo mv $DIR/src.new $DIR/src
  sudo mv /tmp/ev-compose.yaml $DIR/compose.yaml"

echo "==> build on $HOST (the first build takes a while)"
ssh "$HOST" "cd $DIR && sudo docker compose build web tools"

echo "==> database, bucket, schema"
ssh "$HOST" "set -e; cd $DIR
  sudo docker compose up -d --wait db minio
  sudo docker compose run --rm tools node deploy/baremetal/init-bucket.mjs
  sudo docker compose run --rm tools node scripts/migrate.mjs
  sudo docker compose run --rm tools node scripts/seed-corridors.mjs"

echo "==> start"
ssh "$HOST" "cd $DIR && sudo docker compose up -d --remove-orphans && sudo docker image prune -f >/dev/null"

echo "==> health"
if ssh "$HOST" "for i in \$(seq 1 90); do sudo docker compose -f $DIR/compose.yaml ps web | grep -q healthy && exit 0; sleep 2; done; exit 1"; then
  echo "web is healthy ($REV)"
else
  echo "web did not become healthy: ssh $HOST 'cd $DIR && sudo docker compose logs --tail 100 web'"
  exit 1
fi
