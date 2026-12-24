#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

history_root="${ASLUNG_MYSQL_CANDIDATE_STATE:-$HOME/.local/state/aslung-mysql-candidate}/history"
staging_dir="${1:-}"
if [[ -z $staging_dir ]]; then
  cfg_path="/srv/aslung/data/nas-backup/config.json"
  if [[ -f $cfg_path ]]; then
    staging_dir=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("staging_dir",""))' "$cfg_path" 2>/dev/null || true)
  fi
fi
staging_dir="${staging_dir:-/home/chunhu/nas-backup}"

full_dir=""
for candidate in "$history_root"/*/full; do
  if [[ -f "$candidate/rawdata.sql.gz" && -f "$candidate/SHA256SUMS" ]]; then
    full_dir="$candidate"
  fi
done

[[ -n $full_dir ]] || { echo "找不到歷史全量備份檔（$history_root/*/full/rawdata.sql.gz）。" >&2; exit 1; }

dest_dir="$staging_dir/mysql/history-base"
mkdir -p "$dest_dir"

need_bytes=$(stat -c '%s' "$full_dir/rawdata.sql.gz")
avail_bytes=$(df -PB1 "$dest_dir" | awk 'NR==2 {print $4}')
if (( avail_bytes < need_bytes + 1073741824 )); then
  echo "目的端磁碟空間不足（需要 $((need_bytes / 1073741824 + 1)) GiB，可用 $((avail_bytes / 1073741824)) GiB）。" >&2
  exit 1
fi

echo "來源：$full_dir"
echo "目的：$dest_dir"

for f in SHA256SUMS snapshot.json verification.tsv; do
  if [[ -f "$full_dir/$f" ]]; then
    cp -f "$full_dir/$f" "$dest_dir/$f"
    chmod 0600 "$dest_dir/$f"
  fi
done

if [[ -f "$dest_dir/rawdata.sql.gz" ]] && (cd "$dest_dir" && sha256sum -c SHA256SUMS >/dev/null 2>&1); then
  echo "rawdata.sql.gz 已存在且 SHA-256 驗證通過，略過重複複製。"
else
  echo "正在複製 rawdata.sql.gz（約 $((need_bytes / 1073741824)) GiB）..."
  cp -f "$full_dir/rawdata.sql.gz" "$dest_dir/rawdata.sql.gz.tmp"
  chmod 0600 "$dest_dir/rawdata.sql.gz.tmp"
  mv -f "$dest_dir/rawdata.sql.gz.tmp" "$dest_dir/rawdata.sql.gz"
  echo "正在驗證 SHA-256..."
  (cd "$dest_dir" && sha256sum -c SHA256SUMS)
fi

chmod 0700 "$dest_dir"
ls -lh "$dest_dir"
echo "歷史全量備份已完成並存放於 $dest_dir"
