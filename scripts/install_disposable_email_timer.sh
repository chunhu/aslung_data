#!/usr/bin/env bash
set -Eeuo pipefail

project=${1:-}
[[ $# -eq 1 && $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || {
    echo 'Usage: bash scripts/install_disposable_email_timer.sh COMPOSE_PROJECT' >&2
    exit 1
}
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

sudo install -d -m 0755 /usr/local/libexec
sudo install -m 0755 deploy/ubuntu/update-disposable-email.sh /usr/local/libexec/aslung-update-disposable-email
for kind in service timer; do
    file="aslung-disposable-email@.$kind"
    sudo install -m 0644 "deploy/ubuntu/$file" "/etc/systemd/system/$file"
done

sudo systemctl daemon-reload
sudo systemctl enable --now "aslung-disposable-email@${project}.timer"
if ! sudo systemctl start "aslung-disposable-email@${project}.service"; then
    printf '黑名單首次更新未完成。網站會使用最近有效名單，請檢查 journalctl -u aslung-disposable-email@%s.service 並確認下次排程執行。\n' "$project" >&2
fi
