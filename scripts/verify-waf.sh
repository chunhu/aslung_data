#!/usr/bin/env bash
# Verify the configured mode after cutover. Health endpoint only; no data writes.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
DOCKER=(docker)
if [[ "$EUID" -ne 0 ]]; then DOCKER=(sudo -n docker); fi
COMPOSE=("${DOCKER[@]}" compose)
app=$("${COMPOSE[@]}" ps -q app)
waf=$("${COMPOSE[@]}" ps -q waf)
[[ -n "$app" && -n "$waf" ]]
"${DOCKER[@]}" inspect --format '{{json .HostConfig.PortBindings}}' "$app" "$waf" | "${COMPOSE[@]}" exec -T app node scripts/check-waf-bindings.mjs
mode=$("${COMPOSE[@]}" config --format json | "${COMPOSE[@]}" exec -T app node scripts/check-waf-mode.mjs --effective)
command -v curl >/dev/null
headers=$(curl --fail --silent --show-error --max-time 10 -H 'Host: api.lunglab.rcec.sinica.edu.tw' -H 'Accept: application/json' -A ASLUNG-WAF-Verification/1.0 -I http://127.0.0.1:3000/api/health)
printf '%s\n' "$headers" | tr -d '\r' | awk 'tolower($1)=="x-aslung-waf-request-id:"{found=1}END{exit !found}'
probe=$("${COMPOSE[@]}" exec -T app node scripts/check-waf-probe.mjs http://waf:8080 --live "--mode=$mode")
for attempt in 1 2 3 4 5; do
    if "${COMPOSE[@]}" logs --no-color --no-log-prefix --since 2m waf | "${COMPOSE[@]}" exec -T app node scripts/check-waf-audit.mjs "$probe" "$mode"; then
        "${COMPOSE[@]}" exec -T app node scripts/check-waf-journal.mjs "$probe" "$mode"
        exit 0
    fi
    sleep 1
done
echo 'WAF 驗證失敗；請檢查 waf 健康、模式與觀察日誌。' >&2
exit 1
