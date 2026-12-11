#!/usr/bin/env bash
# Run real WAF + synthetic backend on an isolated network BEFORE production cutover.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
DOCKER=(docker)
if [[ "$EUID" -ne 0 ]]; then DOCKER=(sudo docker); fi
network="aslung-waf-test-$$-$RANDOM$RANDOM"
backend="$network-backend"
gateway="$network-gateway"
cleanup(){
    "${DOCKER[@]}" rm -f "$gateway" "$backend" >/dev/null 2>&1 || true
    "${DOCKER[@]}" network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
app_image=$("${DOCKER[@]}" compose images -q app)
waf_image=$("${DOCKER[@]}" compose images -q waf)
[[ -n "$app_image" && -n "$waf_image" ]] || { echo '請先建置 app 與 waf 映像。' >&2; exit 1; }
"${DOCKER[@]}" network create --internal "$network" >/dev/null
"${DOCKER[@]}" run -d --name "$backend" --network "$network" --network-alias app \
    --entrypoint node "$app_image" scripts/waf-fixture.mjs >/dev/null
"${DOCKER[@]}" run -d --name "$gateway" --network "$network" --network-alias waf \
    --cap-drop ALL --security-opt no-new-privileges:true --memory 384m "$waf_image" >/dev/null
probe=$("${DOCKER[@]}" exec "$backend" node scripts/check-waf-probe.mjs http://waf:8080)
for attempt in 1 2 3 4 5; do
    if "${DOCKER[@]}" logs "$gateway" 2>&1 | "${DOCKER[@]}" exec -i "$backend" node scripts/check-waf-audit.mjs "$probe"; then exit 0; fi
    sleep 1
done
echo 'WAF 隔離測試失敗；既有正式入口尚未切換。' >&2
exit 1
