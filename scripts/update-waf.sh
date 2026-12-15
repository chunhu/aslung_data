#!/usr/bin/env bash
# Ubuntu EC2 updater. Load all functions before Git may replace this file.
set -Eeuo pipefail
WAF_UPDATE_ORIGINAL_UMASK="$(umask)"
umask 077

usage() {
    cat <<'HELP'
用法：bash scripts/update-waf.sh [--project-dir PATH] [--repair-interrupted-update]
預設專案：$HOME/aslung-deployment/aslung_data
固定分支：codex/modsecurity-waf
請以 ubuntu 等一般部署帳號執行，不要 sudo 整個腳本。
需要免密 sudo 權限，權限不足直接停止，不會等待輸入密碼。
先備份程式差異、.env 及完整 WAF 紀錄卷，再修復權限、同步、完整部署並驗證 5 MiB。
--repair-interrupted-update：備份後恢復受 Git 追蹤的本機差異，再更新。
未指定修復選項時，若程式有本機修改即停止，不會自動覆寫。
不會清空 WAF 紀錄；部署後由系統管理員在網站後台確認執行。
HELP
}

git_repo() { git -c "safe.directory=$PROJECT_DIR" "$@"; }
die() { echo "$*" >&2; return 1; }
on_error() {
    local code=$?
    trap - ERR
    if [[ "$WAF_STOPPED" -eq 1 ]]; then
        echo '嘗試恢復備份前暫停的 WAF...' >&2
        if ! sudo -n docker compose start waf; then
            echo 'WAF 恢復失敗，請立即檢查 docker compose ps 及 waf 日誌。' >&2
        fi
    fi
    printf '\n更新中止（結束碼 %s）。備份位置：%s\n' "$code" "${BACKUP_DIR:-尚未建立}" >&2
    echo '請保留上方錯誤；不會自動回復資料庫或刪除資料磁碟區。' >&2
    exit "$code"
}

repair_permissions() {
    local owner directory
    owner="$(id -un):$(id -gn)"
    sudo -n chown -- "$owner" "$PROJECT_DIR"
    for directory in .git app components deploy docs lib tests scripts; do
        if [[ -e "$directory" ]]; then sudo -n chown -R -- "$owner" "$directory"; fi
    done
    git_repo ls-files -z | sudo -n xargs -0 -r chown -h -- "$owner"
}

main() {
    PROJECT_DIR="$HOME/aslung-deployment/aslung_data"
    local repair=0 dirty=0
    local branch='codex/modsecurity-waf'
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --help|-h) usage; return 0 ;;
            --project-dir) [[ $# -ge 2 && -n "$2" ]] || die '缺少專案路徑。'; PROJECT_DIR=$2; shift 2 ;;
            --repair-interrupted-update) repair=1; shift ;;
            *) die "不支援的參數：$1" ;;
        esac
    done
    [[ "$EUID" -ne 0 ]] || die '請以一般部署帳號執行，不要 sudo bash 整個腳本。'
    local command_name
    for command_name in git sudo docker flock xargs; do command -v "$command_name" >/dev/null || die "缺少指令：$command_name"; done
    cd -- "$PROJECT_DIR"
    PROJECT_DIR=$(pwd -P)
    [[ -f compose.yaml && -f .env && -d .git ]] || die '找不到 compose.yaml、.env 或一般 Git 專案目錄。'
    [[ "$(git_repo rev-parse --show-toplevel)" == "$PROJECT_DIR" ]] || die '路徑不是專案根目錄。'
    [[ "$(git_repo branch --show-current)" == "$branch" ]] || die "請先確認目前分支為 $branch，停止操作。"
    WAF_STOPPED=0
    BACKUP_DIR=''
    trap on_error ERR
    sudo -n true || die '無法免密碼取得管理權限，請確認目前帳號的 sudo 規則。'

    echo '=== 備份程式差異與環境設定 ==='
    mkdir -p -m 700 "$HOME/aslung-update-backups"
    BACKUP_DIR=$(mktemp -d "$HOME/aslung-update-backups/update-$(date +%Y%m%d-%H%M%S)-XXXXXX")
    git_repo status --short --branch > "$BACKUP_DIR/git-status.txt"
    git_repo diff --binary HEAD > "$BACKUP_DIR/tracked-changes.patch"
    git_repo rev-parse HEAD > "$BACKUP_DIR/original-commit.txt"
    cp .env "$BACKUP_DIR/env.backup"
    git_repo ls-files --others --exclude-standard > "$BACKUP_DIR/untracked-files.txt"
    if [[ -s "$BACKUP_DIR/untracked-files.txt" ]]; then
        cat "$BACKUP_DIR/untracked-files.txt" >&2
        die '有未追蹤檔案，請先保留並處理；不會自動移除。'
    fi
    if ! git_repo diff --quiet || ! git_repo diff --cached --quiet; then dirty=1; fi
    if [[ "$dirty" -eq 1 && "$repair" -ne 1 ]]; then
        die '本機有程式差異，已備份但未覆寫。若確認為更新中斷留下的差異，使用 --repair-interrupted-update 重跑。'
    fi

    echo '=== 修復程式碼及 Git 權限 ==='
    repair_permissions
    exec 9>.git/deploy-cal.lock
    flock -n 9 || die '另一個部署正在執行，請稍後再試。'

    echo '=== 取得遠端版本並確認可 fast-forward ==='
    git_repo fetch origin "refs/heads/$branch:refs/remotes/origin/$branch"
    git_repo merge-base --is-ancestor HEAD "origin/$branch" || die '本機有未推送提交或與遠端分歧，不會強制覆蓋。'
    git_repo merge-base --is-ancestor 3d950cd "origin/$branch" || die '遠端尚未包含全部清除及 5 MiB 更新。'

    echo '=== 備份 WAF 紀錄卷，網站會短暫無法連線 ==='
    [[ -n "$(sudo -n docker compose ps -q waf)" ]] || die '找不到運行中的 WAF，停止操作。'
    WAF_STOPPED=1
    sudo -n docker compose stop waf
    sudo -n docker compose cp waf:/var/lib/aslung-waf "$BACKUP_DIR/waf-events"
    [[ -d "$BACKUP_DIR/waf-events" ]] || die 'WAF 備份目錄未建立。'
    sudo -n docker compose start waf
    WAF_STOPPED=0

    # Keep backups private without propagating their umask into Git/build contexts.
    umask "$WAF_UPDATE_ORIGINAL_UMASK"
    echo '=== 同步程式碼 ==='
    if [[ "$dirty" -eq 1 ]]; then
        echo "差異備份：$BACKUP_DIR/tracked-changes.patch"
        git_repo restore --source=HEAD --staged --worktree -- .
    fi
    git_repo merge --ff-only "origin/$branch"
    git_repo log -1 --oneline
    # Deployment takes this same lock itself. Release it before handing over.
    flock -u 9
    exec 9>&-

    echo '=== 完整建置與部署 ==='
    DEPLOY_BRANCH="$branch" bash scripts/deploy_cal.sh

    echo '=== 確認容器及可信代理 ==='
    sudo -n docker compose --profile calibration ps app waf calibration-worker
    sudo -n docker compose exec -T waf printenv WAF_TRUSTED_PROXY_CIDRS

    echo '=== 確認 WAF 狀態及 5 MiB 容量 ==='
    sudo -n docker compose exec -T app node --input-type=module -e '
import {wafStatus} from "./lib/waf-events.mjs";
const status = await wafStatus();
console.log(JSON.stringify({state:status.state,retention:status.retention},null,2));
if(status.state!=="healthy"||status.retention.total_limit_bytes!==5242880||!Number.isSafeInteger(status.retention.event_bytes)||status.retention.event_bytes<0||status.retention.event_bytes>5242880){
 console.error("WAF 健康或容量驗證未通過。");process.exit(1);
}
'
    echo
    echo "更新完成，WAF 事件容量上限為 5 MiB。備份位置：$BACKUP_DIR"
    echo '後台：WAF 偵測紀錄 → 清除 WAF 舊紀錄 → 全部舊紀錄 → 預覽 → 管理員密碼確認 → 先備份並清除。'
}

main "$@"; exit "$?"
