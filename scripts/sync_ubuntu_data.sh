#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# == 2 && ( $1 == snapshot || $1 == restore ) && $2 == /* ]] ||
    fail '用法：bash scripts/sync_ubuntu_data.sh {snapshot|restore} /絕對路徑/備份.tar.gz'
[[ $EUID == 0 && -f .env.ubuntu && -f compose.ubuntu.yaml ]] ||
    fail '請以 root 從已部署的 Ubuntu 專案根目錄執行。'

compose=(docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml)
archive=$2
db_container=/app/data/aslung.sqlite
key_container=/app/data/garmin-encryption.key

verify_garmin() {
    "${compose[@]}" exec -T app node --input-type=module - "$1" "$2" <<'JS'
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {decryptGarminSecret} from './lib/garmin-secrets.mjs';

const [, , database, keyFile] = process.argv;
const db = new DatabaseSync(database, {readOnly: true});
try {
  if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('SQLite quick_check failed');
  const hasTable = name => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  if (!hasTable('members')) throw Error('Expected ASLUNG membership database');
  let key;
  try { key = readFileSync(keyFile); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (key && key.length !== 32) throw Error('Garmin encryption key is invalid');
  if (hasTable('garmin_sources')) {
    for (const {id, secret} of db.prepare("SELECT id,secret FROM garmin_sources WHERE secret<>''").iterate()) {
      if (!key) throw Error('Garmin credentials require the paired encryption key');
      try { decryptGarminSecret(secret, id, key); }
      catch { throw Error('The Garmin encryption key does not match this database'); }
    }
  }
  const records = hasTable('garmin_records') ? db.prepare('SELECT count(*) AS n FROM garmin_records').get().n : 0;
  console.log(`SQLite 與 Garmin 金鑰驗證通過。Garmin 資料：${records} 筆。`);
} finally { db.close(); }
JS
}

if [[ $1 == snapshot ]]; then
    "${compose[@]}" config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
env = config["services"]["app"]["environment"]
if config["name"] != "aslung-local-test" or env["APP_ORIGIN"] != "https://localhost":
    sys.exit("Expected the local WSL test site.")
'
    scratch=$(mktemp -d /tmp/aslung-snapshot.XXXXXXXX)
    trap 'rm -rf -- "$scratch"' EXIT
    output=$("${compose[@]}" exec -T app node scripts/backup.mjs)
    snapshot=$(sed -n 's/^備份完成：//p' <<< "$output")
    [[ $snapshot =~ ^/app/backups/aslung-[0-9TZ.\-]+\.sqlite$ ]] || fail '無法辨識 SQLite 備份位置。'
    verify_garmin "$snapshot" "$snapshot.garmin-key"
    "${compose[@]}" cp "app:$snapshot" "$scratch/aslung.sqlite"
    files=(aslung.sqlite)
    if "${compose[@]}" exec -T app test -f "$snapshot.garmin-key"; then
        "${compose[@]}" cp "app:$snapshot.garmin-key" "$scratch/garmin-encryption.key"
        files+=(garmin-encryption.key)
    fi
    (cd "$scratch"; sha256sum "${files[@]}" >SHA256SUMS)
    tar -C "$scratch" -czf "$archive" SHA256SUMS "${files[@]}"
    printf '來源備份保留在本機 WSL 容器 %s。\n' "$snapshot"
    exit 0
fi

grep -qi vmware /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null ||
    fail '還原目標須為 VMware Ubuntu VM。'
[[ -f $archive ]] || fail '找不到上傳的備份。'
[[ -n $("${compose[@]}" ps --status running -q app) ]] || fail '請先啟動 VM 上的 local-server 網站。'

paths=$("${compose[@]}" config --format json | python3 -c '
import json, os, sys
app = json.load(sys.stdin)["services"]["app"]
env = app["environment"]
if (env["DATABASE_PATH"], env["BACKUP_PATH"]) != ("/app/data/aslung.sqlite", "/app/backups"):
    sys.exit("Unsupported database or backup path.")
for target in ("/app/data", "/app/backups"):
    path = next(v["source"] for v in app["volumes"] if v["target"] == target and v["type"] == "bind")
    path = os.path.realpath(path)
    if path == "/" or "\n" in path or not os.path.isdir(path):
        sys.exit("Database and backups need existing host directories.")
    print(path)
')
mapfile -t mounts <<< "$paths"
data=${mounts[0]}
backups=${mounts[1]}
database=$data/aslung.sqlite
key=$data/garmin-encryption.key
[[ -f $database && ! -L $database && ! -L $key ]] || fail 'VM 資料庫或 Garmin 金鑰路徑異常。'
exec {restore_lock}>"$data/.aslung-restore.lock"
flock -n "$restore_lock" || fail '已有另一個資料庫還原程序。'
scratch=$(mktemp -d "$data/.aslung-restore.XXXXXXXX")
phase=staging

install_snapshot() {
    # The staging directory and database share a filesystem, so rename is atomic.
    local input=$1
    if [[ -f $input/garmin-encryption.key ]]; then
        install -m 0600 "$input/garmin-encryption.key" "$scratch/next.key"
        "$(command -v gnuchown || command -v chown)" +1001:+1001 "$scratch/next.key"
        mv -fT -- "$scratch/next.key" "$key"
    else
        rm -f -- "$key"
    fi
    if [[ $input == "$scratch" ]]; then
        mv -fT -- "$scratch/aslung.sqlite" "$scratch/next.sqlite"
    else
        install -m 0600 "$input/aslung.sqlite" "$scratch/next.sqlite"
    fi
    "$(command -v gnuchown || command -v chown)" +1001:+1001 "$scratch/next.sqlite"
    rm -f -- "$database-wal" "$database-shm" "$database-journal"
    mv -fT -- "$scratch/next.sqlite" "$database"
}

finish() {
    local status=$?
    trap - EXIT
    if [[ $phase == swapped ]]; then
        printf '還原驗證失敗，正在回復 VM 原資料庫。回復點：%s\n' "$previous" >&2
        if ! "${compose[@]}" stop calibration-worker app >&2; then exit 1; fi
        # install_snapshot must retain errexit if any rollback step fails.
        install_snapshot "$previous"
    fi
    if [[ $phase == stopped || $phase == swapped ]]; then
        "${compose[@]}" up -d --no-build --wait --wait-timeout 180 app waf calibration-worker >&2
    fi
    rm -rf -- "$scratch"
    exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

python3 - "$archive" "$scratch" <<'PY'
from pathlib import Path
import hashlib
import shutil
import sqlite3
import sys
import tarfile

archive, folder = map(Path, sys.argv[1:])
required = {"SHA256SUMS", "aslung.sqlite"}
optional = "garmin-encryption.key"
with tarfile.open(archive, "r:gz") as tar:
    members = tar.getmembers()
    names = {m.name for m in members}
    if names not in (required, required | {optional}) or len(members) != len(names):
        sys.exit("Unexpected files in the backup archive.")
    for member in members:
        if not member.isfile() or (member.name == optional and member.size != 32):
            sys.exit("Invalid backup archive entry.")
        with tar.extractfile(member) as src, (folder / member.name).open("xb") as dst:
            shutil.copyfileobj(src, dst)
    hashes = dict(line.split()[::-1] for line in (folder / "SHA256SUMS").read_text().splitlines())
    if set(hashes) != names - {"SHA256SUMS"}:
        sys.exit("Backup checksum manifest is incomplete.")
    for name, expected in hashes.items():
        with (folder / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                sys.exit("Backup archive checksum failed.")

with sqlite3.connect((folder / "aslung.sqlite").as_uri() + "?mode=ro&immutable=1", uri=True) as db:
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        sys.exit("Incoming SQLite integrity check failed.")
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
    if "members" not in tables:
        sys.exit("Incoming SQLite file is not an ASLUNG database.")
    if "garmin_sources" in tables and not (folder / optional).exists():
        if db.execute("SELECT 1 FROM garmin_sources WHERE secret<>'' LIMIT 1").fetchone():
            sys.exit("Incoming database is missing its Garmin encryption key.")
PY

previous=$(mktemp -d "$backups/pre-wsl-restore-$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")
phase=stopped
"${compose[@]}" stop calibration-worker app
python3 - "$database" "$previous/aslung.sqlite" <<'PY'
from pathlib import Path
import sqlite3
import sys

source, destination = map(Path, sys.argv[1:])
with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as current, sqlite3.connect(destination) as backup:
    current.backup(backup)
    if backup.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        sys.exit("Previous VM database backup failed integrity check.")
PY
if [[ -f $key ]]; then install -m 0600 "$key" "$previous/garmin-encryption.key"; fi
printf '已備份 VM 原資料庫：%s/aslung.sqlite\n' "$previous"

phase=swapped
install_snapshot "$scratch"
"${compose[@]}" up -d --no-build --wait --wait-timeout 180 app waf calibration-worker
verify_garmin "$db_container" "$key_container"
worker=$("${compose[@]}" ps --status running -q calibration-worker)
[[ -n $worker ]] || fail 'Garmin worker 未能啟動。'
phase=complete
printf 'VM 還原完成，原有資料的回復點：%s\n' "$previous"
