#!/usr/bin/env bash
set -euo pipefail
infra=${1:?infra bundle}
[[ $(id -u) = 0 ]] || { echo 'Deployment requires root on the target' >&2; exit 1; }
if ! command -v docker >/dev/null; then
  command -v curl >/dev/null || { apt-get update; apt-get install -y curl ca-certificates; }
  curl -fsSL https://get.docker.com -o /tmp/aist-install-docker.sh
  sh /tmp/aist-install-docker.sh
  rm -f /tmp/aist-install-docker.sh
fi
systemctl enable --now docker
# Installing the official plugin is needed on hosts with an older Docker install.
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker-compose-plugin
fi
# The running proxy serves other apps: an app release never recreates or reconfigures it.
if [[ "$(docker inspect -f '{{.State.Running}}' nginx-proxy 2>/dev/null)" = true ]]; then
  docker network inspect ai-toolkit-network >/dev/null
else
  [[ -e /opt/aist-infra ]] || cp -a "$infra" /opt/aist-infra
  bash /opt/aist-infra/bootstrap.sh
fi
docker exec nginx-proxy nginx -t
