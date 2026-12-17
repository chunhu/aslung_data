#!/usr/bin/env bash
set -Eeuo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
user_name=$(id -un)
key_dir="$HOME/.ssh"
key_path="$key_dir/aslung_nas_ed25519"

install -d -m 0700 -- "$key_dir"
if [[ ! -f $key_path ]]; then
    ssh-keygen -t ed25519 -N "" -C "aslung-nas-backup@$(hostname)" -f "$key_path"
    chmod 0600 "$key_path"
    chmod 0644 "${key_path}.pub"
fi

chmod +x "$repo/scripts/nas_backup_runner.sh"

data_dir=/srv/aslung/data
if [[ -f $repo/.env.ubuntu ]]; then
    configured_dir=$(sed -n 's|^ASLUNG_DATA_DIR=||p' "$repo/.env.ubuntu" | tail -n 1)
    if [[ -n $configured_dir ]]; then data_dir=$configured_dir; fi
fi
sudo install -d -m 0755 -o 1001 -g 1001 -- "$data_dir/nas-backup"

sudo tee /etc/systemd/system/aslung-nas-backup.service >/dev/null <<EOF
[Unit]
Description=AS-Lung NAS Offsite Backup Runner
After=docker.service

[Service]
Type=oneshot
Environment=HOME=$HOME
ExecStart=/usr/bin/env bash $repo/scripts/nas_backup_runner.sh
EOF

sudo tee /etc/systemd/system/aslung-nas-backup.timer >/dev/null <<EOF
[Unit]
Description=Run AS-Lung NAS Offsite Backup check every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now aslung-nas-backup.timer
sudo systemctl start aslung-nas-backup.service

echo "NAS backup timer installed. Public key:"
cat "${key_path}.pub"
