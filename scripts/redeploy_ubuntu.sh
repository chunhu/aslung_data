#!/usr/bin/env bash
set -Eeuo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ $(git branch --show-current) == local-server ]] ||
    fail '請從 local-server 分支執行 Ubuntu 重新部署。'

exec 9>"$(git rev-parse --git-path aslung-redeploy.lock)"
flock -n 9 || fail '此 checkout 已有重新部署正在執行。'
[[ -z $(git status --porcelain) ]] ||
    fail 'Git 工作目錄有本機變更。請先整理這些變更，再重新部署。'

git fetch origin local-server:refs/remotes/origin/local-server
git merge-base --is-ancestor HEAD origin/local-server ||
    fail '本機分支有尚未同步到 origin/local-server 的提交。請先處理分支差異。'
git merge --ff-only origin/local-server
printf '部署 Git 版本 %s\n' "$(git rev-parse --short HEAD)"

exec bash scripts/deploy_ubuntu.sh "$@"
