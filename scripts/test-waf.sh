#!/usr/bin/env bash
# Run real WAF + synthetic backend on an isolated network BEFORE production cutover.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
DOCKER=(docker)
if [[ "$EUID" -ne 0 ]]; then DOCKER=(sudo -n docker); fi
network="aslung-waf-test-$$-$RANDOM$RANDOM"
backend="$network-backend"
gateway="$network-gateway"
journal="$network-journal"
control="$network-control"
diagnostics(){
    echo "WAF 隔離測試診斷（僅測試容器，模式 ${test_mode:-not-started}）" >&2
    local container
    for container in "$backend" "$gateway"; do
        "${DOCKER[@]}" inspect --format '{{.Name}} status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}{{if .State.Health}} health={{.State.Health.Status}}{{end}}' "$container" >&2 || true
        # These are disposable fixtures, without .env/database/production mounts.
        # The WAF observer already sanitizes its child stdout and stderr.
        "${DOCKER[@]}" logs --tail 30 "$container" >&2 2>&1 || true
    done
    "${DOCKER[@]}" stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} memory={{.MemUsage}}' "$backend" "$gateway" >&2 || true
}
finish(){
    local status=$?
    trap - EXIT
    if [[ "$status" -ne 0 ]]; then diagnostics; fi
    cleanup
    exit "$status"
}
cleanup(){
    "${DOCKER[@]}" rm -f "$gateway" "$backend" >/dev/null 2>&1 || true
    "${DOCKER[@]}" network rm "$network" >/dev/null 2>&1 || true
    "${DOCKER[@]}" volume rm "$journal" "$control" >/dev/null 2>&1 || true
}
# `compose images` lists images of CREATED containers, so a first deployment has
# no waf row and an existing app row can still point at the previous image.
# Resolve build tags from configuration, then pin the actual local image IDs.
app_ref=$("${DOCKER[@]}" compose config --images app)
[[ -n "$app_ref" && "$app_ref" != *$'\n'* ]] || { echo '無法唯一解析 app 建置映像名稱。' >&2; exit 1; }
# Some Compose versions also list waf's app dependency; ignore that exact tag.
waf_ref=$("${DOCKER[@]}" compose config --images waf | awk -v app="$app_ref" 'NF && $0 != app && !seen[$0]++')
[[ -n "$waf_ref" && "$waf_ref" != *$'\n'* ]] || { echo '無法唯一解析 waf 建置映像名稱。' >&2; exit 1; }
app_image=$("${DOCKER[@]}" image inspect --format '{{.Id}}' "$app_ref") || { echo '找不到 app 建置映像，請先建置 app。' >&2; exit 1; }
waf_image=$("${DOCKER[@]}" image inspect --format '{{.Id}}' "$waf_ref") || { echo '找不到 waf 建置映像，請先建置 waf。' >&2; exit 1; }
[[ "$app_image" == sha256:* && "$waf_image" == sha256:* ]] || { echo '無法確認本機映像 ID。' >&2; exit 1; }
# Validate the effective Compose value without requiring Node on the EC2 host.
mode=$("${DOCKER[@]}" compose config --format json | "${DOCKER[@]}" run --rm -i --network none --entrypoint node "$app_image" scripts/check-waf-mode.mjs)
"${DOCKER[@]}" compose config --format json | "${DOCKER[@]}" run --rm -i --network none --entrypoint /usr/local/bin/waf-observer "$waf_image" --check-proxy-config
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"${DOCKER[@]}" network create --internal "$network" >/dev/null
"${DOCKER[@]}" volume create "$journal" >/dev/null
"${DOCKER[@]}" volume create "$control" >/dev/null
"${DOCKER[@]}" run --rm --network none --user 0:0 --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --security-opt no-new-privileges:true --entrypoint sh \
    --mount "type=volume,src=$journal,dst=/var/lib/aslung-waf" \
    --mount "type=volume,src=$control,dst=/var/lib/aslung-waf-control" "$waf_image" \
    -c 'chown nginx:nginx /var/lib/aslung-waf /var/lib/aslung-waf-control && chmod 755 /var/lib/aslung-waf /var/lib/aslung-waf-control'
"${DOCKER[@]}" run -d --name "$backend" --network "$network" --network-alias app \
    --mount "type=volume,src=$journal,dst=/app/waf-events,readonly" \
    --mount "type=volume,src=$control,dst=/app/waf-control,readonly" \
    --entrypoint node "$app_image" scripts/waf-fixture.mjs >/dev/null
# Validate the disposable backend independently before attributing failure to WAF.
"${DOCKER[@]}" exec "$backend" node --input-type=module -e '
import {setTimeout as delay} from "node:timers/promises";
for(let n=0;n<30;n++){
 try{const r=await fetch("http://127.0.0.1:3000/api/health",{signal:AbortSignal.timeout(2000)});await r.body?.cancel();if(r.status===200){console.log("PASS: isolated backend ready.");process.exit(0)}}catch{}
 if(n<29)await delay(1000);
}
console.error("Isolated backend health check failed before WAF startup.");process.exit(1);
'
proxy_ip=$("${DOCKER[@]}" inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$backend")
[[ -n "$proxy_ip" ]] || { echo "無法取得隔離後端 IP。" >&2; exit 1; }
# Both directions must pass before a production cutover, regardless of target mode.
for test_mode in DetectionOnly On; do
    "${DOCKER[@]}" run --rm --network none --entrypoint sh --mount "type=volume,src=$control,dst=/var/lib/aslung-waf-control" "$waf_image" -c 'rm -f /var/lib/aslung-waf-control/mode.json'
    "${DOCKER[@]}" run -d --name "$gateway" --network "$network" --network-alias waf \
        -e "MODSEC_RULE_ENGINE=$test_mode" -e "WAF_TRUSTED_PROXY_CIDRS=$proxy_ip" \
        --mount "type=volume,src=$journal,dst=/var/lib/aslung-waf" \
        --mount "type=volume,src=$control,dst=/var/lib/aslung-waf-control" \
        --cap-drop ALL --security-opt no-new-privileges:true --memory 384m "$waf_image" >/dev/null
    probe=$("${DOCKER[@]}" exec "$backend" node scripts/check-waf-probe.mjs http://waf:8080 "--mode=$test_mode")
    passed=0
    for attempt in 1 2 3 4 5; do
        if "${DOCKER[@]}" logs "$gateway" 2>&1 | "${DOCKER[@]}" exec -i "$backend" node scripts/check-waf-audit.mjs "$probe" "$test_mode"; then
            "${DOCKER[@]}" exec "$backend" node scripts/check-waf-journal.mjs "$probe" "$test_mode"
            "${DOCKER[@]}" exec "$backend" node scripts/check-waf-ip.mjs "$probe" trusted_proxy 192.0.2.10 "$proxy_ip"
            passed=1
            break
        fi
        sleep 1
    done
    [[ "$passed" -eq 1 ]] || { echo "WAF 隔離測試失敗：$test_mode；既有正式入口尚未切換。" >&2; exit 1; }
    spoof_headers=$("${DOCKER[@]}" exec "$gateway" curl --silent --show-error --max-time 10 -D - -o /dev/null -H 'Host: api.lunglab.rcec.sinica.edu.tw' -H 'Accept: application/json' -A ASLUNG-WAF-Verification/1.0 -H 'X-Forwarded-For: 203.0.113.222' 'http://127.0.0.1:8080/api/health?waf_probe=%3Cscript%3Ealert%281%29%3C%2Fscript%3E')
    spoof_id=$(printf '%s\n' "$spoof_headers" | tr -d '\r' | awk 'tolower($1)=="x-aslung-waf-request-id:"{print $2;found=1}END{if(!found)exit 1}')
    "${DOCKER[@]}" exec "$backend" node scripts/check-waf-ip.mjs "$spoof_id" untrusted_proxy '' 127.0.0.1
    "${DOCKER[@]}" exec "$backend" node scripts/check-waf-control.mjs "$test_mode"
    "${DOCKER[@]}" exec "$backend" node scripts/check-waf-posts.mjs http://waf:8080
    "${DOCKER[@]}" exec "$backend" node scripts/check-waf-article-assets.mjs http://waf:8080 "$test_mode"
    health_baseline=$("${DOCKER[@]}" exec "$backend" node scripts/check-waf-health.mjs --baseline)
    for check in 1 2 3; do "${DOCKER[@]}" exec "$gateway" /usr/local/bin/waf-observer --healthcheck; done
    "${DOCKER[@]}" exec "$backend" node scripts/check-waf-health.mjs "$health_baseline"
    "${DOCKER[@]}" rm -f "$gateway" >/dev/null
done
echo "PASS: both WAF modes verified; deployment target is $mode."
