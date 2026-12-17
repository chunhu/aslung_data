#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
    printf '%s\n' 'Usage: bash scripts/mysql_test.sh start | import SAMPLE.csv [ROWS] | query [DATABASE] | backup | restore BACKUP.sql.gz'
}

command_name=${1:-}
case "$command_name" in
    start|backup) [[ $# == 1 ]] || { usage; exit 1; } ;;
    import) [[ $# == 2 || $# == 3 ]] || { usage; exit 1; } ;;
    query) [[ $# -le 2 ]] || { usage; exit 1; } ;;
    restore) [[ $# == 2 ]] || { usage; exit 1; } ;;
    *) usage; exit 1 ;;
esac

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export ASLUNG_MYSQL_TEST_STATE="$HOME/.local/state/aslung-mysql-test"
state=$ASLUNG_MYSQL_TEST_STATE
install -d -m 0700 -- "$state" "$state/backups"
exec 9>"$state/operation.lock"
flock -n 9 || fail 'Another MySQL test operation is in progress.'

docker=(docker)
if (( EUID != 0 )) && ! docker info >/dev/null 2>&1; then
    sudo -v
    docker=(sudo --preserve-env=ASLUNG_MYSQL_TEST_STATE docker)
fi
compose=("${docker[@]}" compose --project-name aslung-mysql-test -f "$repo/deploy/mysql-test/compose.yaml")
client=(--defaults-extra-file=/run/secrets/mysql_test_client --protocol=socket)
mysql_query() { "${compose[@]}" exec -T mysql mysql "${client[@]}" --batch "$@"; }

case "$command_name" in
    start)
        # The image initializes as its mysql user. The host parent directory is private.
        if [[ ! -s $state/root-password ]]; then
            openssl rand -hex 32 >"$state/root-password"
        fi
        chmod 0444 "$state/root-password"
        if [[ ! -s $state/root-client.cnf ]]; then
            printf '[client]\nuser=root\npassword=%s\n' "$(cat "$state/root-password")" >"$state/root-client.cnf"
        fi
        chmod 0600 "$state/root-client.cnf"
        "${compose[@]}" up -d --wait --wait-timeout 180
        mysql_query aslung_test <"$repo/deploy/mysql-test/rawdata.sql"
        ;;
    import)
        python3 "$repo/deploy/mysql-test/prepare_sample.py" "$2" "${3:-1000}" |
            mysql_query --binary-mode --local-infile=0 aslung_test
        ;;
    query)
        database=${2:-aslung_test}
        [[ $database == aslung_test || $database =~ ^aslung_restore_[0-9_]+$ ]] ||
            fail 'Use aslung_test or a database returned by the restore command.'
        mysql_query "$database" <<'SQL'
START TRANSACTION READ ONLY;
SELECT COUNT(*) AS rows_total, COUNT(DISTINCT uid) AS devices, MIN(time) AS first_utc, MAX(time) AS last_utc FROM rawdata;
SET @device = (SELECT uid FROM rawdata ORDER BY time, id LIMIT 1);
SET @start = (SELECT MIN(time) FROM rawdata WHERE uid=@device);
SELECT time AS latest_device_reading_utc FROM rawdata WHERE uid=@device ORDER BY time DESC, id DESC LIMIT 1;
SELECT COUNT(*) AS readings_in_first_hour FROM rawdata
WHERE uid=@device AND time>=@start AND time<DATE_ADD(@start, INTERVAL 1 HOUR);
COMMIT;
SQL
        ;;
    backup)
        stamp=$(date -u +%Y%m%dT%H%M%SZ)
        stage=$(mktemp -d "$state/backups/.pending.XXXXXXXX")
        trap 'rm -f -- "$stage/aslung_test.sql.gz" "$stage/aslung_test.sql.gz.sha256"; rmdir -- "$stage"' EXIT
        archive="$stage/aslung_test.sql.gz"
        "${compose[@]}" exec -T --interactive=false mysql mysqldump "${client[@]}" --single-transaction --quick \
            --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table --skip-triggers aslung_test </dev/null |
            gzip -c >"$archive"
        gzip -t -- "$archive"
        (cd "$stage" && sha256sum aslung_test.sql.gz >aslung_test.sql.gz.sha256)
        destination="$state/backups/$stamp-${stage##*.}"
        mv -T -- "$stage" "$destination"
        trap - EXIT
        printf '%s\n' "$destination/aslung_test.sql.gz"
        ;;
    restore)
        archive=$2
        [[ -s $archive && -s $archive.sha256 ]] || fail 'Backup or SHA-256 sidecar is missing.'
        read -r expected _ <"$archive.sha256"
        actual=$(sha256sum <"$archive")
        [[ $expected =~ ^[0-9a-f]{64}$ && ${actual%% *} == "$expected" ]] ||
            fail 'Backup SHA-256 verification failed.'
        gzip -t -- "$archive"
        database="aslung_restore_$(date -u +%Y%m%d_%H%M%S)_$BASHPID"
        mysql_query -e "CREATE DATABASE \`$database\` DEFAULT CHARACTER SET utf8mb4" </dev/null
        if ! gzip -dc -- "$archive" | mysql_query --binary-mode --local-infile=0 "$database"; then
            fail "Restore failed. The partial test database was kept for inspection: $database"
        fi
        mysql_query "$database" -e 'SELECT COUNT(*) AS restored_rows FROM rawdata' </dev/null >&2
        printf '%s\n' "$database"
        ;;
esac
