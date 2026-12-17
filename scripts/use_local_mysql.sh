#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo"

export ASLUNG_MYSQL_CANDIDATE_STATE="$HOME/.local/state/aslung-mysql-candidate"
state=$ASLUNG_MYSQL_CANDIDATE_STATE
[[ -s $state/reader-password && -s $state/server-tls/ca.pem ]] || {
    echo 'Run scripts/mysql_candidate.sh first.' >&2
    exit 1
}
[[ -f .env.ubuntu ]] || {
    echo 'Missing .env.ubuntu.' >&2
    exit 1
}

docker=(docker)
if (( EUID != 0 )) && ! docker info >/dev/null 2>&1; then
    if ! sudo -n true 2>/dev/null; then
        sudo -v
    fi
    docker=(sudo --preserve-env=ASLUNG_MYSQL_CANDIDATE_STATE docker)
fi

# Preserve EC2 source credentials for incremental sync before switching .env.ubuntu.
bash "$repo/scripts/mysql_candidate_sync.sh" >/dev/null

if [[ ! -f .env.ubuntu.bak.ec2 ]]; then
    cp -p .env.ubuntu .env.ubuntu.bak.ec2
fi

reader_pw=$(cat "$state/reader-password")
[[ $reader_pw =~ ^[0-9a-f]{64}$ ]]

python3 - "$repo/.env.ubuntu" "$reader_pw" <<'PY'
import sys
path, pw = sys.argv[1], sys.argv[2]
updates = {
    'MYSQL_HOST': 'aslung-mysql-candidate',
    'MYSQL_PORT': '3306',
    'MYSQL_DATABASE': 'aslung_candidate',
    'MYSQL_USER': 'aslung_reader',
    'MYSQL_PASSWORD': pw,
    'MYSQL_SSL_CA': '/run/aslung-mysql-ca.pem',
}
lines = open(path, encoding='utf-8').read().splitlines()
seen = set()
out = []
for line in lines:
    if '=' in line and not line.lstrip().startswith('#'):
        k = line.split('=', 1)[0].strip()
        if k in updates:
            out.append(f'{k}={updates[k]}')
            seen.add(k)
            continue
    out.append(line)
for k, v in updates.items():
    if k not in seen:
        out.append(f'{k}={v}')
with open(path, 'w', encoding='utf-8') as f:
    f.write('\n'.join(out) + '\n')
PY
chmod 0600 .env.ubuntu

compose=("${docker[@]}" compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml -f deploy/mysql-candidate/compose.app.yaml)
"${compose[@]}" up -d --build --wait --wait-timeout 180 app calibration-worker

app_id=$("${compose[@]}" ps -q app)
"${docker[@]}" exec "$app_id" node --input-type=module -e '
import mysql from "mysql2/promise";
import {mysqlOptions} from "./lib/mysql-options.mjs";
const pool = mysql.createPool(mysqlOptions("app", process.env));
const [[row]] = await pool.query("SELECT DATABASE() AS db, CAST(id AS CHAR) AS max_id, DATE_FORMAT(time, \"%Y-%m-%d %H:%i:%s\") AS max_time FROM rawdata ORDER BY id DESC LIMIT 1");
console.log(JSON.stringify(row));
await pool.end();
'
