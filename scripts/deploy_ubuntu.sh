#!/usr/bin/env bash
set -Eeuo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }

if [[ $# -gt 2 || ( $# -eq 2 && $2 != --no-build ) ]]; then
    fail '用法：bash scripts/deploy_ubuntu.sh [網站網域或 VM 的 IPv4] [--no-build]';
fi
build_mode=--build
if [[ ${2:-} == --no-build ]]; then build_mode=--no-build; fi
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ -f compose.ubuntu.yaml && -f .env.ubuntu.example ]] || fail '找不到 Ubuntu 部署檔案。'
source /etc/os-release
[[ $ID == ubuntu ]] || fail '此腳本適用 Ubuntu VM。'

site=${1:-}
if [[ -z $site && -f .env.ubuntu ]]; then
    site=$(sed -n 's|^APP_ORIGIN=https://\([a-zA-Z0-9.-]*\)$|\1|p' .env.ubuntu | tail -n 1)
    if [[ $site == aslung.example.com ]]; then site=; fi
fi
if [[ -z $site && -n ${SSH_CONNECTION:-} ]]; then
    read -r _ _ site _ <<< "$SSH_CONNECTION"
fi
[[ $site =~ ^[[:alnum:]]([[:alnum:].-]*[[:alnum:]])?$ ]] ||
    fail '請提供網站網域或 VM 的 IPv4，例如 bash scripts/deploy_ubuntu.sh 192.168.1.50'

sudo -v
if ! command -v docker >/dev/null || ! sudo docker compose version >/dev/null 2>&1; then
    if ! command -v curl >/dev/null; then
        sudo apt-get update
        sudo apt-get install -y ca-certificates curl
    fi
    sudo install -d -m 0755 /etc/apt/keyrings
    sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    sudo chmod 0644 /etc/apt/keyrings/docker.asc
    sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
    sudo apt-get update
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if ! command -v nginx >/dev/null || ! command -v openssl >/dev/null ||
   ! command -v curl >/dev/null || ! command -v python3 >/dev/null; then
    sudo apt-get update
    sudo apt-get install -y ca-certificates curl nginx openssl python3
fi
sudo systemctl enable --now docker
engine_version=$(sudo docker version --format '{{.Server.Version}}')
compose_version=$(sudo docker compose version --short)
dpkg --compare-versions "$engine_version" ge 28 || fail 'Docker Engine 須為 28 以上。'
dpkg --compare-versions "${compose_version#v}" ge 2.24.4 || fail 'Docker Compose 須為 2.24.4 以上。'

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
cert_dir=/etc/ssl/aslung
cert=$cert_dir/fullchain.pem
key=$cert_dir/privkey.pem
san=DNS:$site
identity_check=-verify_hostname
if [[ $site =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    san=IP:$site
    identity_check=-verify_ip
fi
sudo install -d -m 0700 "$cert_dir"
if ! sudo test -e "$cert" && ! sudo test -e "$key"; then
    openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 30 \
        -subj "/CN=$site" -addext "subjectAltName=$san" \
        -keyout "$scratch/key.pem" -out "$scratch/cert.pem" 2>"$scratch/openssl.log" || {
        cat "$scratch/openssl.log" >&2; fail '無法建立 HTTPS 測試憑證。'
    }
    sudo install -m 0600 "$scratch/key.pem" "$key"
    sudo install -m 0644 "$scratch/cert.pem" "$cert"
fi
sudo test -s "$cert" && sudo test -s "$key" || fail '請在 /etc/ssl/aslung 放入配對的 fullchain.pem 與 privkey.pem。'
sudo openssl verify -partial_chain -trusted "$cert" -purpose sslserver "$identity_check" "$site" "$cert" >/dev/null ||
    fail "目前憑證無法用於 $site。請先安裝涵蓋該網域或 IP 的有效憑證。網站網址設定尚未修改。"

if [[ ! -e .env.ubuntu ]]; then install -m 0600 .env.ubuntu.example .env.ubuntu; fi
chmod 0600 .env.ubuntu
if grep -q '^APP_ORIGIN=' .env.ubuntu; then
    sed -i "s|^APP_ORIGIN=.*|APP_ORIGIN=https://$site|" .env.ubuntu
else
    printf '\nAPP_ORIGIN=https://%s\n' "$site" >> .env.ubuntu
fi

compose=(sudo docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml)
if grep -q '^MYSQL_HOST=aslung-mysql-candidate$' .env.ubuntu &&
   [[ -s $HOME/.local/state/aslung-mysql-candidate/server-tls/ca.pem ]]; then
    export ASLUNG_MYSQL_CANDIDATE_STATE="$HOME/.local/state/aslung-mysql-candidate"
    compose=(sudo --preserve-env=ASLUNG_MYSQL_CANDIDATE_STATE docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml -f deploy/mysql-candidate/compose.app.yaml)
fi
mount_paths=$("${compose[@]}" config --format json | python3 -c '
import json, sys
volumes = json.load(sys.stdin)["services"]["app"]["volumes"]
for target in ("/app/data", "/app/backups"):
    path = next(v["source"] for v in volumes if v["target"] == target and v["type"] == "bind")
    if not path.startswith("/") or path == "/" or "\n" in path:
        sys.exit("資料與備份須使用專用的絕對目錄路徑。")
    print(path)
')
mapfile -t paths <<< "$mount_paths"
sudo mkdir -p -- "${paths[@]}"
sudo "$(command -v gnuchown || command -v chown)" +1001:+1001 -- "${paths[@]}"
sudo chmod 0700 -- "${paths[@]}"

site_config=/etc/nginx/sites-available/aslung-ubuntu
enabled=/etc/nginx/sites-enabled/aslung-ubuntu
if sudo test -e "$enabled" || sudo test -L "$enabled"; then
    [[ $(readlink -- "$enabled") == "$site_config" ]] || fail "請先確認 $enabled 指向哪個站台。"
fi
if sudo test -f "$site_config"; then sudo cat "$site_config" >"$scratch/previous-site"; fi
sed "s|server_name aslung.example.com;|server_name $site;|" deploy/ubuntu/nginx.conf >"$scratch/site"
sudo install -m 0644 "$scratch/site" "$site_config"
if ! sudo test -L "$enabled"; then
    sudo ln -s "$site_config" "$enabled"
    touch "$scratch/linked-site"
fi
if ! sudo nginx -t; then
    if [[ -e $scratch/linked-site ]]; then sudo unlink "$enabled"; fi
    if [[ -f $scratch/previous-site ]]; then
        sudo install -m 0644 "$scratch/previous-site" "$site_config"
    else
        sudo unlink "$site_config"
    fi
    fail 'Nginx 設定檢查失敗，已回復先前的站台設定。'
fi
sudo systemctl enable --now nginx
sudo systemctl reload nginx

printf '開始啟動網站、WAF 與 Garmin worker。首次建置可能需要幾分鐘。\n'
"${compose[@]}" up -d "$build_mode" --wait --wait-timeout 180
"${compose[@]}" ps -a

probe=(curl --fail --silent --show-error --max-time 15 --dump-header "$scratch/headers"
       --connect-to "$site:443:127.0.0.1:443" "https://$site/api/health")
: >"$scratch/headers"
if ! health=$("${probe[@]}" 2>/dev/null); then
    health=$(sudo "${probe[@]}" --cacert "${ASLUNG_CA_CERT:-$cert}")
    printf 'HTTPS 驗證已使用指定憑證。用戶端瀏覽器也須信任該憑證或簽發它的 CA。\n'
fi
grep -qi '^x-aslung-waf-request-id:' "$scratch/headers" || fail 'HTTPS 回應未經 WAF。'
printf '%s' "$health" | python3 -c 'import json, sys; assert json.load(sys.stdin)["status"] == "ok"'

app=$("${compose[@]}" ps -q app)
waf=$("${compose[@]}" ps -q waf)
worker=$("${compose[@]}" ps -q calibration-worker)
sudo docker inspect --format '{{json .HostConfig.PortBindings}}' "$app" "$waf" |
    "${compose[@]}" exec -T app node scripts/check-waf-bindings.mjs
mode=$("${compose[@]}" config --format json |
    "${compose[@]}" exec -T app node scripts/check-waf-mode.mjs --effective)
[[ $mode == On ]] || fail "網站已啟動，WAF 目前為 $mode。請在後台切回 On 再驗收。"
status=$(sudo docker inspect --format '{{.State.Status}}' "$worker")
[[ $status == running ]] || fail "Garmin worker 狀態為 $status，請查看校正 worker 日誌。"

if sudo docker exec "$app" test -f /app/scripts/disposable-email.mjs; then
    project=$(sudo docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$app")
    bash scripts/install_disposable_email_timer.sh "$project"
fi

printf '驗證通過：HTTPS、WAF On、Garmin worker 運行。\n網站：https://%s/login\n' "$site"
printf '全新資料庫可執行下列指令建立首位管理員：\n'
printf 'sudo docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml exec app node scripts/create-admin.mjs\n'
printf '登入後可在 Garmin 手錶資料新增 Personal API Key，排程同步一天做驗收。\n'
