#!/usr/bin/env bash
set -euo pipefail
release=${1:?release directory}
exec 8>/var/lock/aist-core-deploy.lock
flock -w 600 8
bash "$release/infra/scripts/prepare-host.sh" "$release/infra"
