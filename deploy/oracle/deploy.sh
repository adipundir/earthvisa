#!/usr/bin/env bash
# Builds the server image on this Mac (Apple Silicon builds linux/arm64
# natively, the same architecture as Oracle's Ampere A1), copies it to the VM
# over SSH and restarts it. No container registry: the image goes straight
# through `docker save | ssh docker load`.
#
#   EV_HOST=ubuntu@<vm-ip> deploy/oracle/deploy.sh
#
# The VM needs Docker and /opt/earthvisa/{.env,tunnel.env,compose.yaml}; see README.md.
set -euo pipefail
cd "$(dirname "$0")/../.."
HOST="${EV_HOST:?set EV_HOST=user@vm}"

echo "==> checks"
npm run data:check
npx tsc --noEmit -p .

echo "==> build linux/arm64 image"
docker build --platform linux/arm64 -t earthvisa-web:current .

echo "==> copy to $HOST"
docker save earthvisa-web:current | gzip -1 | ssh "$HOST" 'gunzip | sudo docker load'
scp deploy/oracle/compose.yaml "$HOST:/tmp/compose.yaml"
ssh "$HOST" 'sudo mv /tmp/compose.yaml /opt/earthvisa/compose.yaml && cd /opt/earthvisa && sudo docker compose up -d && sudo docker image prune -f >/dev/null'

echo "==> health"
ssh "$HOST" 'for i in $(seq 1 60); do sudo docker compose -f /opt/earthvisa/compose.yaml ps web | grep -q healthy && exit 0; sleep 2; done; exit 1' \
  && echo "web is healthy" || { echo "web did not become healthy; ssh $HOST 'sudo docker compose -f /opt/earthvisa/compose.yaml logs web'"; exit 1; }
