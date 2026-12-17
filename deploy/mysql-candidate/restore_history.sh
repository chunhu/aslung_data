#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $EUID == 0 && $# == 2 ]] || { echo 'Run from the authorized VMware migration launcher.' >&2; exit 1; }
owner=$1
run=$2
[[ $owner =~ ^[a-z_][a-z0-9_-]*$ && $run =~ ^[0-9a-f]{16}$ ]]
grep -qi vmware /sys/class/dmi/id/sys_vendor
tools=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
home=$(getent passwd "$owner" | cut -d: -f6)
state="$home/.local/state/aslung-mysql-candidate"
result="$state/history/$run"
[[ -d $result && ! -L $result ]]
exec 9>"$state/history-migration.lock"
flock -n 9 || { echo 'Another history migration is already running.' >&2; exit 1; }
exec >>"$result/report.txt" 2>&1
phase=preflight
printf '%s\n' "$phase" >"$result/status.txt"
private=$(mktemp -d /run/aslung-history.XXXXXXXX)
finish() {
    code=$?
    rm -f -- "$private/source.json" "$private/source-ca.pem"
    rmdir -- "$private"
    if (( code != 0 )); then printf 'failed:%s:%s\n' "$phase" "$code" >"$result/status.txt"; fi
}
trap finish EXIT
trap 'exit 143' TERM HUP INT

app=$(docker ps --filter label=com.docker.compose.project=aslung-ubuntu --filter label=com.docker.compose.service=app --format '{{.ID}}')
candidate=$(docker ps --filter label=com.docker.compose.project=aslung-mysql-candidate --filter label=com.docker.compose.service=mysql --format '{{.ID}}')
[[ $app =~ ^[0-9a-f]+$ && $candidate =~ ^[0-9a-f]+$ ]]
[[ $(docker inspect --format '{{len .HostConfig.PortBindings}}' "$candidate") == 0 ]]
image=$(docker inspect --format '{{.Image}}' "$app")
formal="$home/aslung-local-server"
before=$(sha256sum "$formal/.env.ubuntu")
mysql_candidate() {
    docker exec -i "$candidate" mysql --defaults-extra-file=/run/secrets/mysql_candidate_client \
        --protocol=socket --batch --skip-column-names --raw --binary-mode --local-infile=0 "$@"
}
[[ $(mysql_candidate aslung_candidate -e 'SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()' </dev/null) == 0 ]] ||
    { echo 'Candidate database must be empty before a full history restore.'; exit 1; }
available=$(df -PB1 "$result" | awk 'NR==2 {print $4}')
# Space for the downloaded snapshot, restored rows and index construction.
(( available >= 3 * 64297582592 ))
python3 "$tools/source_ca.py" 35.160.61.178 3306 \
    31e60c920f33679ed1fbeb41c59a461dab7f9e817fc76d3cbc13ad584cc3108a \
    ada2cbc341929b3d714fbf8313f3c48f761f717058a063e7e45096279d05e705 >"$private/source-ca.pem"
docker exec "$app" node --input-type=module -e '
    const e=process.env;
    const port=Number(e.MYSQL_PORT||3306);
    if(e.MYSQL_HOST!=="35.160.61.178"||port!==3306||e.MYSQL_DATABASE!=="rcec_lung"||!e.MYSQL_USER) process.exit(1);
    process.stdout.write(JSON.stringify({host:e.MYSQL_HOST,port,user:e.MYSQL_USER,password:e.MYSQL_PASSWORD,database:e.MYSQL_DATABASE}));
' >"$private/source.json"

export_snapshot() {
    local mode=$1 dir=$2
    phase="export_$mode"
    printf '%s\n' "$phase" >"$result/status.txt"
    install -d -m 0700 -- "$dir"
    docker run --rm --network bridge --user 0 --memory 768m --entrypoint node \
        --mount "type=bind,source=$tools/export_rawdata.mjs,target=/app/aslung-history-export.mjs,readonly" \
        --mount "type=bind,source=$private/source.json,target=/run/aslung-source.json,readonly" \
        --mount "type=bind,source=$private/source-ca.pem,target=/run/aslung-source-ca.pem,readonly" \
        --mount "type=bind,source=$dir,target=/backup" \
        "$image" /app/aslung-history-export.mjs "$mode" /backup/snapshot.json |
        gzip -1 >"$dir/rawdata.sql.gz.pending"
    gzip -t -- "$dir/rawdata.sql.gz.pending"
    test -s "$dir/snapshot.json"
    mv -- "$dir/rawdata.sql.gz.pending" "$dir/rawdata.sql.gz"
    (cd "$dir"; sha256sum rawdata.sql.gz snapshot.json >SHA256SUMS)
}

restore_snapshot() {
    local mode=$1 dir=$2 database=$3 ids
    phase="restore_$mode"
    printf '%s\n' "$phase" >"$result/status.txt"
    (cd "$dir"; sha256sum -c SHA256SUMS)
    { printf 'SET SESSION sql_log_bin=0;\n'; gzip -dc -- "$dir/rawdata.sql.gz"; } | mysql_candidate "$database"
    phase="verify_$mode"
    printf '%s\n' "$phase" >"$result/status.txt"
    ids=$(python3 -c 'import json,sys; a=json.load(open(sys.argv[1])); print(int(a["firstId"]),int(a["lastId"]),sep=",")' "$dir/snapshot.json")
    mysql_candidate "$database" >"$dir/verification.tsv" <<SQL
SELECT COUNT(*),DATE_FORMAT(MIN(time),'%Y-%m-%d %H:%i:%s'),DATE_FORMAT(MAX(time),'%Y-%m-%d %H:%i:%s'),MIN(id),MAX(id) FROM rawdata;
SELECT CAST(id AS CHAR),DATE_FORMAT(time,'%Y-%m-%d %H:%i:%s'),COALESCE(HEX(uid),'-'),COALESCE(HEX(ch1),'-'),COALESCE(HEX(ch2),'-'),COALESCE(HEX(ch3),'-') FROM rawdata WHERE id IN ($ids) ORDER BY id;
SQL
    python3 "$tools/verify_rawdata.py" "$dir/snapshot.json" "$dir/verification.tsv"
}

pilot_db="aslung_pilot_$run"
export_snapshot pilot "$result/pilot"
mysql_candidate -e "CREATE DATABASE $pilot_db DEFAULT CHARACTER SET utf8mb4" </dev/null
restore_snapshot pilot "$result/pilot" "$pilot_db"
export_snapshot full "$result/full"
restore_snapshot full "$result/full" aslung_candidate
[[ $before == "$(sha256sum "$formal/.env.ubuntu")" ]]
curl --fail --silent --show-error --max-time 10 -o /dev/null https://data.lunglab.rcec.sinica.edu.tw/api/health
chown -R -- "$owner":"$(id -gn "$owner")" "$result"
printf '%s\n' succeeded >"$result/status.txt"
echo ASLUNG_HISTORY_RESTORE_VERIFIED
