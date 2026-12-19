#!/usr/bin/env bash
set -Eeuo pipefail

project=${1:-}
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo 'Invalid ASLUNG Compose project' >&2; exit 1; }
container=$(/usr/bin/docker ps --quiet \
    --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=app")
[[ $container =~ ^[a-f0-9]{12,64}$ ]] || { echo 'Expected one running ASLUNG app container' >&2; exit 1; }
exec /usr/bin/docker exec --user 1001:1001 "$container" node /app/scripts/disposable-email.mjs update
