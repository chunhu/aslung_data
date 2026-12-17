#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export ASLUNG_MYSQL_CANDIDATE_STATE="$HOME/.local/state/aslung-mysql-candidate"
state=$ASLUNG_MYSQL_CANDIDATE_STATE
sync_dir=$state/sync
install -d -m 0700 -- "$state" "$sync_dir"

docker=(docker)
if (( EUID != 0 )) && ! docker info >/dev/null 2>&1; then
    if ! sudo -n true 2>/dev/null; then
        sudo -v
    fi
    docker=(sudo --preserve-env=ASLUNG_MYSQL_CANDIDATE_STATE,ASLUNG_SYNC_IMAGE,ASLUNG_SYNC_STATUS_DIR docker)
fi

cand_compose=("${docker[@]}" compose -f "$repo/deploy/mysql-candidate/compose.yaml")
sync_compose=("${docker[@]}" compose -f "$repo/deploy/mysql-candidate/compose.sync.yaml")

if [[ ${1:-} == --status ]]; then
    "${cand_compose[@]}" exec -T mysql mysql --defaults-extra-file=/run/secrets/mysql_candidate_client \
        --protocol=socket -t aslung_candidate <<'SQL'
SELECT watermark_id, last_source_high_id, last_source_max_time, last_cand_max_time, last_synced_at, last_rows_fetched, last_rows_upserted, last_lag_seconds, last_error FROM aslung_sync_state WHERE id=1;
SELECT id, started_at, finished_at, from_id, to_id, rows_fetched, rows_upserted, lag_seconds, status, error FROM aslung_sync_runs ORDER BY id DESC LIMIT 10;
SQL
    exit 0
fi

app=$("${docker[@]}" ps -q --filter label=com.docker.compose.project=aslung-ubuntu --filter label=com.docker.compose.service=app)
candidate=$("${docker[@]}" ps -q --filter label=com.docker.compose.project=aslung-mysql-candidate --filter label=com.docker.compose.service=mysql)
[[ $app =~ ^[0-9a-f]+$ && $candidate =~ ^[0-9a-f]+$ ]] || {
    echo 'Both aslung-ubuntu app and aslung-mysql-candidate mysql containers must be running.' >&2
    exit 1
}

export ASLUNG_SYNC_IMAGE=$("${docker[@]}" inspect --format '{{.Image}}' "$app")
data_dir=
if [[ -f $repo/.env.ubuntu ]]; then
    data_dir=$(sed -n 's|^ASLUNG_DATA_DIR=||p' "$repo/.env.ubuntu" | tail -n 1)
fi
if [[ -n $data_dir && -d $data_dir ]]; then
    export ASLUNG_SYNC_STATUS_DIR="$data_dir/candidate-sync"
else
    export ASLUNG_SYNC_STATUS_DIR="$state/sync-status"
fi
if (( EUID == 0 )); then
    install -d -m 0755 -o 1001 -g 1001 -- "$ASLUNG_SYNC_STATUS_DIR"
else
    sudo install -d -m 0755 -o 1001 -g 1001 -- "$ASLUNG_SYNC_STATUS_DIR"
fi
if [[ ! -s $state/sync-password ]]; then
    openssl rand -hex 32 >"$state/sync-password"
fi
chmod 0400 "$state/sync-password"
sync_password=$(cat "$state/sync-password")
[[ $sync_password =~ ^[0-9a-f]{64}$ ]]

"${cand_compose[@]}" exec -T mysql mysql --defaults-extra-file=/run/secrets/mysql_candidate_client --protocol=socket <<SQL
CREATE USER IF NOT EXISTS 'aslung_sync'@'%' IDENTIFIED BY '$sync_password' REQUIRE SSL;
GRANT SELECT, INSERT, UPDATE ON aslung_candidate.rawdata TO 'aslung_sync'@'%';
GRANT SELECT, INSERT, UPDATE, CREATE ON aslung_candidate.aslung_sync_state TO 'aslung_sync'@'%';
GRANT SELECT, INSERT, UPDATE, CREATE ON aslung_candidate.aslung_sync_runs TO 'aslung_sync'@'%';
FLUSH PRIVILEGES;
SQL

python3 "$repo/deploy/mysql-candidate/source_ca.py" 35.160.61.178 3306 \
    31e60c920f33679ed1fbeb41c59a461dab7f9e817fc76d3cbc13ad584cc3108a \
    ada2cbc341929b3d714fbf8313f3c48f761f717058a063e7e45096279d05e705 >"$sync_dir/source-ca.pem.tmp"
chmod 0444 "$sync_dir/source-ca.pem.tmp"
mv -f -- "$sync_dir/source-ca.pem.tmp" "$sync_dir/source-ca.pem"

app_host=$("${docker[@]}" exec "$app" node --input-type=module -e 'process.stdout.write(process.env.MYSQL_HOST||"")')
if [[ $app_host == "35.160.61.178" || ! -s $sync_dir/source.json ]]; then
    "${docker[@]}" exec "$app" node --input-type=module -e '
        const e=process.env;
        const port=Number(e.MYSQL_PORT||3306);
        if(e.MYSQL_HOST!=="35.160.61.178"||port!==3306||e.MYSQL_DATABASE!=="rcec_lung"||!e.MYSQL_USER) process.exit(1);
        process.stdout.write(JSON.stringify({host:e.MYSQL_HOST,port,user:e.MYSQL_USER,password:e.MYSQL_PASSWORD,database:e.MYSQL_DATABASE}));
    ' >"$sync_dir/source.json.tmp"
    chmod 0444 "$sync_dir/source.json.tmp"
    mv -f -- "$sync_dir/source.json.tmp" "$sync_dir/source.json"
fi

python3 -c '
import json, sys
json.dump({"host": "aslung-mysql-candidate", "port": 3306, "user": "aslung_sync", "password": sys.argv[1], "database": "aslung_candidate"}, sys.stdout)
' "$sync_password" >"$sync_dir/candidate.json.tmp"
chmod 0444 "$sync_dir/candidate.json.tmp"
mv -f -- "$sync_dir/candidate.json.tmp" "$sync_dir/candidate.json"

if [[ ${1:-} == --once ]]; then
    exec "${sync_compose[@]}" run --rm sync --once
fi

"${sync_compose[@]}" up -d --force-recreate --remove-orphans
"${sync_compose[@]}" ps
