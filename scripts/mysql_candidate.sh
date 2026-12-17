#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export ASLUNG_MYSQL_CANDIDATE_STATE="$HOME/.local/state/aslung-mysql-candidate"
state=$ASLUNG_MYSQL_CANDIDATE_STATE
install -d -m 0700 -- "$state"
exec 9>"$state/operation.lock"
flock -n 9 || { echo 'Another MySQL candidate operation is in progress.' >&2; exit 1; }

docker=(docker)
if (( EUID != 0 )) && ! docker info >/dev/null 2>&1; then
    sudo -v
    docker=(sudo --preserve-env=ASLUNG_MYSQL_CANDIDATE_STATE docker)
fi
compose=("${docker[@]}" compose -f "$repo/deploy/mysql-candidate/compose.yaml")

if [[ ! -s $state/root-password ]]; then
    openssl rand -hex 32 >"$state/root-password"
fi
# MySQL reads the bind-mounted password as its own user. The host parent is private.
chmod 0444 "$state/root-password"
if [[ ! -s $state/root-client.cnf ]]; then
    printf '[client]\nuser=root\npassword=%s\n' "$(cat "$state/root-password")" >"$state/root-client.cnf"
fi
if [[ ! -s $state/reader-password ]]; then
    openssl rand -hex 32 >"$state/reader-password"
fi
reader_password=$(cat "$state/reader-password")
[[ $reader_password =~ ^[0-9a-f]{64}$ ]]
printf '[client]\nuser=aslung_reader\npassword=%s\n' "$reader_password" >"$state/reader-client.cnf"

if [[ ! -d $state/server-tls ]]; then
    scratch=$(mktemp -d "$state/.tls.XXXXXXXX")
    mkdir "$scratch/server"
    openssl req -x509 -newkey rsa:3072 -noenc -sha256 -days 730 \
        -subj '/CN=AS-Lung VMware Candidate CA' -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
        -addext 'keyUsage=critical,keyCertSign,cRLSign' \
        -keyout "$scratch/ca.key" -out "$scratch/server/ca.pem"
    openssl req -new -newkey rsa:3072 -noenc \
        -subj '/CN=aslung-mysql-candidate' \
        -keyout "$scratch/server/server.key" -out "$scratch/server.csr"
    printf '%s\n' 'subjectAltName=DNS:aslung-mysql-candidate' 'extendedKeyUsage=serverAuth' \
        'keyUsage=critical,digitalSignature,keyEncipherment' >"$scratch/server.ext"
    openssl x509 -req -sha256 -days 365 -in "$scratch/server.csr" \
        -CA "$scratch/server/ca.pem" -CAkey "$scratch/ca.key" \
        -CAserial "$scratch/ca.srl" -CAcreateserial -extfile "$scratch/server.ext" -out "$scratch/server/server.pem"
    chmod 0444 "$scratch/server/"*
    mv -- "$scratch/ca.key" "$state/ca.key"
    mv -- "$scratch/server" "$state/server-tls"
    chmod 0555 "$state/server-tls"
    rm -- "$scratch/server.csr" "$scratch/server.ext" "$scratch/ca.srl"
    rmdir -- "$scratch"
fi
openssl verify -CAfile "$state/server-tls/ca.pem" -verify_hostname aslung-mysql-candidate \
    "$state/server-tls/server.pem"

"${compose[@]}" up -d --wait --wait-timeout 180
"${compose[@]}" exec -T mysql mysql --defaults-extra-file=/run/secrets/mysql_candidate_client --protocol=socket <<SQL
CREATE USER IF NOT EXISTS 'aslung_reader'@'%' IDENTIFIED BY '$reader_password' REQUIRE SSL;
GRANT SELECT ON aslung_candidate.* TO 'aslung_reader'@'%';
SQL
"${docker[@]}" run --rm --network aslung-mysql-candidate-private \
    --mount "type=bind,source=$state/reader-client.cnf,target=/run/aslung-reader.cnf,readonly" \
    --mount "type=bind,source=$state/server-tls/ca.pem,target=/run/aslung-ca.pem,readonly" \
    mysql:8.4.13 mysql --defaults-extra-file=/run/aslung-reader.cnf \
    --host=aslung-mysql-candidate --ssl-mode=VERIFY_IDENTITY --ssl-ca=/run/aslung-ca.pem \
    --batch aslung_candidate -e "SELECT DATABASE() AS candidate_database; SHOW SESSION STATUS LIKE 'Ssl_cipher'; SHOW GRANTS;" </dev/null
