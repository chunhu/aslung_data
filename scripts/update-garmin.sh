#!/usr/bin/env bash
# Load all functions before switching branches can replace this file.
set -Eeuo pipefail

usage() {
    cat <<'HELP'
用法：bash scripts/update-garmin.sh [--project-dir PATH] [--no-cache]
固定分支：codex/garmin-integration
預設專案：$HOME/aslung-deployment/aslung_data
檢查本機修改、同步分支，再執行既有完整部署與資料庫備份。
建議以 ubuntu 部署帳號執行；需要免密碼 sudo，不會等待輸入密碼。
遇到本機修改、未追蹤檔案或分支分歧即停止，不會自動覆寫。
HELP
}

die() { echo "$*" >&2; return 1; }
git_repo() { git -c "safe.directory=$PROJECT_DIR" "$@"; }
on_error() {
    local code=$?
    trap - ERR
    echo "Garmin 更新中止（結束碼 ${code}）。請保留上方錯誤並修正後重跑。" >&2
    echo '不會自動回復資料庫；部署階段與備份資訊請見上方輸出。' >&2
    exit "$code"
}

main() {
    local branch='codex/garmin-integration' path command_name
    local -a deploy_options=()
    PROJECT_DIR="$HOME/aslung-deployment/aslung_data"
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --help|-h) usage; return 0 ;;
            --project-dir) [[ $# -ge 2 && -n "$2" ]] || die '缺少專案路徑。'; PROJECT_DIR=$2; shift 2 ;;
            --no-cache) deploy_options+=(--no-cache); shift ;;
            *) die "不支援的參數：$1" ;;
        esac
    done
    trap on_error ERR
    for command_name in git bash docker flock; do
        command -v "$command_name" >/dev/null || die "缺少必要指令：$command_name"
    done
    if [[ "$EUID" -ne 0 ]]; then
        command -v sudo >/dev/null || die '缺少 sudo。'
        sudo -n true || die '無法取得免密碼 sudo；停止更新，不會要求輸入密碼。'
    fi
    cd -- "$PROJECT_DIR"
    PROJECT_DIR=$(pwd -P)
    [[ "$(git_repo rev-parse --show-toplevel)" == "$PROJECT_DIR" ]] || die '請指定專案根目錄。'
    [[ -f compose.yaml && -f .env ]] || die '缺少 compose.yaml 或 .env。'
    # Refuse to race a running deployment before changing any refs or files.
    local git_directory
    git_directory=$(git_repo rev-parse --git-common-dir)
    exec 9>"$git_directory/deploy-cal.lock"
    flock -n 9 || die '另一個部署正在執行，請稍後重試。'
    git_repo diff --quiet || die '有未提交修改，請先保留並處理後再執行。'
    git_repo diff --cached --quiet || die '暫存區有未提交修改，請先處理。'
    while IFS= read -r -d '' path; do
        die "有未追蹤檔案：${path}；請先移出專案或提交，不會自動刪除。"
    done < <(git_repo ls-files --others --exclude-standard -z)

    echo "=== 同步 $branch ==="
    git_repo fetch origin "refs/heads/$branch:refs/remotes/origin/$branch"
    if git_repo show-ref --verify --quiet "refs/heads/$branch"; then
        git_repo merge-base --is-ancestor "$branch" "origin/$branch" ||
            die 'Garmin 本機分支有未推送提交或與遠端分歧，停止更新。'
        git_repo switch "$branch"
    else
        git_repo switch --track -c "$branch" "origin/$branch"
    fi
    git_repo merge --ff-only "origin/$branch"
    git_repo log -1 --oneline
    # Release before deploy_cal.sh acquires this same lock itself.
    flock -u 9
    exec 9>&-
    echo '=== 備份資料庫、建置並部署網站、WAF 與背景 worker ==='
    DEPLOY_BRANCH="$branch" bash scripts/deploy_cal.sh "${deploy_options[@]}"
    echo 'Garmin 更新部署完成，請登入網站驗證一日資料同步。'
}

main "$@"
