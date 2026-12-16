#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

project=${ASLUNG_COMPOSE_PROJECT:-aslung-ubuntu}
app=$(docker ps --filter "label=com.docker.compose.project=$project" \
    --filter 'label=com.docker.compose.service=app' --format '{{.ID}}')
[[ $app =~ ^[a-f0-9]+$ ]] || { echo 'Expected one running ASLUNG app container.' >&2; exit 1; }
docker exec "$app" mkdir -p -m 0700 /app/backups/daily
stage=$(docker exec "$app" mktemp -d /app/backups/daily/.snapshot.XXXXXXXX)
[[ $stage =~ ^/app/backups/daily/\.snapshot\.[a-zA-Z0-9]+$ ]] || exit 1
cleanup() {
    if [[ -n $stage ]]; then docker exec "$app" rm -rf -- "$stage"; fi
}
trap cleanup EXIT

output=$(docker exec -e "BACKUP_PATH=$stage" "$app" node scripts/backup.mjs)
file=$(sed -n 's/^備份完成：//p' <<< "$output")
[[ $file == "$stage/"aslung-*.sqlite && $file != *$'\n'* ]] || { echo 'Unexpected backup path.' >&2; exit 1; }
docker exec -i "$app" node --input-type=module - "$file" <<'JS'
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {decryptGarminSecret} from './lib/garmin-secrets.mjs';

const file = process.argv[2];
const db = new DatabaseSync(file, {readOnly: true});
try {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
    throw Error('SQLite backup failed integrity_check');
  }
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='garmin_sources'").get()) {
    const secrets = db.prepare("SELECT id,secret FROM garmin_sources WHERE secret<>''");
    let key;
    for (const row of secrets.iterate()) {
      key ??= readFileSync(file+'.garmin-key');
      if (key.length !== 32) throw Error('Invalid Garmin backup key');
      decryptGarminSecret(row.secret, row.id, key);
    }
  }
} finally { db.close(); }
JS

target="/app/backups/daily/$(date -u +%Y%m%dT%H%M%SZ)-${stage##*.}"
docker exec "$app" mv -T -- "$stage" "$target"
stage=
printf 'Validated SQLite backup: %s/%s\n' "$target" "${file##*/}"
