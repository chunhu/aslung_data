#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
force=0
if [[ ${1:-} == --force ]]; then force=1; fi

data_dir=/srv/aslung/data
if [[ -f $repo/.env.ubuntu ]]; then
    configured_dir=$(sed -n 's|^ASLUNG_DATA_DIR=||p' "$repo/.env.ubuntu" | tail -n 1)
    if [[ -n $configured_dir ]]; then data_dir=$configured_dir; fi
fi
meta_dir="$data_dir/nas-backup"
install -d -m 0755 -- "$meta_dir"

exec 9>"$meta_dir/.runner.lock"
flock -n 9 || exit 0

python3 - "$repo" "$data_dir" "$meta_dir" "$force" <<'PY'
import calendar
import datetime
import gzip
import hashlib
import json
import os
import pwd
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
from pathlib import Path

repo, data_dir, meta_dir, force_arg = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4] == "1"
config_path = meta_dir / "config.json"
trigger_path = meta_dir / "trigger.json"
status_path = meta_dir / "status.json"

def load_json(path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default

def save_status(status):
    tmp = meta_dir / "status.json.tmp"
    tmp.write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o644)
    if os.geteuid() == 0:
        os.chown(tmp, 1001, 1001)
    tmp.replace(status_path)

status = load_json(status_path, {"runner_installed": True, "runs": []})
status["runner_installed"] = True

cfg = load_json(config_path, {})
key_raw = cfg.get("ssh_key_path") or "~/.ssh/aslung_nas_ed25519"
key_path = Path(os.path.expanduser(key_raw))
pub_path = Path(str(key_path) + ".pub")
if pub_path.exists():
    status["ssh_public_key"] = pub_path.read_text(encoding="utf-8").strip()
else:
    status.pop("ssh_public_key", None)

trig = load_json(trigger_path, {})
req_at = trig.get("requested_at", "")
has_trigger = bool(req_at and req_at != status.get("last_trigger_handled", ""))

taipei_tz = datetime.timezone(datetime.timedelta(hours=8))
now_tpe = datetime.datetime.now(taipei_tz)
today_str = now_tpe.strftime("%Y-%m-%d")

freq = cfg.get("schedule_frequency") or "daily"
if freq == "weekly":
    tpe_js_weekday = (now_tpe.weekday() + 1) % 7
    allowed_days = {int(x) for x in (cfg.get("schedule_weekdays") or [0])}
    day_matches = tpe_js_weekday in allowed_days
elif freq == "monthly":
    last_dom = calendar.monthrange(now_tpe.year, now_tpe.month)[1]
    target_day = min(max(1, int(cfg.get("schedule_month_day") or 1)), last_dom)
    day_matches = now_tpe.day == target_day
else:
    day_matches = True

is_scheduled_due = (
    bool(cfg.get("enabled"))
    and day_matches
    and now_tpe.hour == int(cfg.get("schedule_hour", 3))
    and now_tpe.minute == int(cfg.get("schedule_minute", 30))
    and status.get("last_scheduled_day") != today_str
)

if not force_arg and not has_trigger and not is_scheduled_due:
    save_status(status)
    sys.exit(0)

if not cfg:
    cfg = {
        "mode": "local_staging",
        "staging_dir": "/srv/aslung/nas-backup",
        "retention_days": 30,
        "include_mysql": True,
        "include_archives": True,
    }

started_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
run_entry = {
    "started_at": started_at,
    "finished_at": "",
    "mode": cfg.get("mode", "local_staging"),
    "mysql_range": "—",
    "staging_size": "—",
    "status": "RUNNING",
    "error": "",
}
status["runs"] = ([run_entry] + status.get("runs", []))[:20]
if has_trigger:
    status["last_trigger_handled"] = req_at
if is_scheduled_due:
    status["last_scheduled_day"] = today_str
save_status(status)

def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()

def dir_size_human(path: Path) -> str:
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            try:
                total += (Path(root) / name).stat().st_size
            except OSError:
                pass
    for unit in ["B", "KiB", "MiB", "GiB", "TiB"]:
        if total < 1024 or unit == "TiB":
            return f"{total:.1f} {unit}" if unit != "B" else f"{total} B"
        total /= 1024
    return f"{total:.1f} GiB"

try:
    staging_str = cfg.get("staging_dir") or "/srv/aslung/nas-backup"
    if not staging_str.startswith("/") or ".." in staging_str or staging_str == "/":
        raise ValueError("Invalid staging_dir")
    staging = Path(staging_str)
    daily_dir = staging / "daily" / today_str
    mysql_dir = staging / "mysql"
    files_dir = staging / "files"
    daily_dir.mkdir(parents=True, exist_ok=True)
    mysql_dir.mkdir(parents=True, exist_ok=True)
    files_dir.mkdir(parents=True, exist_ok=True)

    # 1. Consistent SQLite snapshot
    src_sqlite = data_dir / "aslung.sqlite"
    if src_sqlite.exists():
        snap_raw = daily_dir / "aslung.sqlite.tmp"
        snap_gz = daily_dir / "aslung.sqlite.gz"
        with sqlite3.connect(f"file:{src_sqlite}?mode=ro", uri=True, timeout=30) as src_db:
            with sqlite3.connect(str(snap_raw)) as dst_db:
                src_db.backup(dst_db)
        with snap_raw.open("rb") as f_in, gzip.open(snap_gz, "wb", compresslevel=1) as f_out:
            shutil.copyfileobj(f_in, f_out)
        snap_raw.unlink(missing_ok=True)
        (daily_dir / "aslung.sqlite.gz.sha256").write_text(f"{sha256_file(snap_gz)}  aslung.sqlite.gz\n", encoding="utf-8")

    # 2. Config and candidate MySQL TLS/credentials (excluding large history dumps)
    secrets_tar = daily_dir / "config-and-keys.tar.gz"
    with tarfile.open(secrets_tar, "w:gz") as tar:
        env_file = Path(repo) / ".env.ubuntu"
        if env_file.exists():
            tar.add(env_file, arcname="env.ubuntu")
        cand_state = Path.home() / ".local" / "state" / "aslung-mysql-candidate"
        if cand_state.exists():
            for item in cand_state.iterdir():
                if item.name in {"history", "operation.lock", "history-migration.lock"}:
                    continue
                tar.add(item, arcname=f"mysql-candidate-state/{item.name}")
    os.chmod(secrets_tar, 0o600)

    # 3. MySQL incremental logical dump (aslung_candidate)
    if cfg.get("include_mysql", True):
        wm_file = mysql_dir / ".watermark"
        watermark = int(wm_file.read_text().strip()) if wm_file.exists() else 380190601
        docker_bin = ["docker"] if os.geteuid() == 0 else ["sudo", "-n", "docker"]
        cand_id = subprocess.check_output(
            docker_bin + ["ps", "-q", "--filter", "label=com.docker.compose.project=aslung-mysql-candidate", "--filter", "label=com.docker.compose.service=mysql"],
            text=True,
        ).strip()
        if cand_id:
            max_id_out = subprocess.check_output(
                docker_bin + ["exec", cand_id, "mysql", "--defaults-extra-file=/run/secrets/mysql_candidate_client", "--protocol=socket", "-N", "-e", "SELECT COALESCE(MAX(id),0) FROM aslung_candidate.rawdata"],
                text=True,
            ).strip()
            max_id = int(max_id_out or "0")
            if max_id > watermark:
                inc_name = f"rawdata_inc_{watermark + 1}_{max_id}.sql.gz"
                inc_path = mysql_dir / inc_name
                inc_tmp = mysql_dir / f"{inc_name}.tmp"
                dump_proc = subprocess.Popen(
                    docker_bin + [
                        "exec", cand_id, "mysqldump",
                        "--defaults-extra-file=/run/secrets/mysql_candidate_client",
                        "--protocol=socket", "--single-transaction", "--no-create-info", "--skip-triggers",
                        f"--where=id > {watermark} AND id <= {max_id}",
                        "aslung_candidate", "rawdata",
                    ],
                    stdout=subprocess.PIPE,
                )
                with gzip.open(inc_tmp, "wb", compresslevel=1) as gz_out:
                    shutil.copyfileobj(dump_proc.stdout, gz_out)
                rc = dump_proc.wait()
                if rc != 0:
                    inc_tmp.unlink(missing_ok=True)
                    raise RuntimeError(f"mysqldump failed with exit {rc}")
                inc_tmp.replace(inc_path)
                (mysql_dir / f"{inc_name}.sha256").write_text(f"{sha256_file(inc_path)}  {inc_name}\n", encoding="utf-8")
                wm_file.write_text(f"{max_id}\n", encoding="utf-8")
                run_entry["mysql_range"] = f"{watermark + 1} -> {max_id}"
            else:
                run_entry["mysql_range"] = f"無新增 (水位 {watermark})"

    # 4. Sync local archives and uploaded files
    if cfg.get("include_archives", True):
        subprocess.check_call([
            "rsync", "-a", "--delete",
            "--exclude=aslung.sqlite*",
            "--exclude=candidate-sync",
            "--exclude=nas-backup",
            f"{data_dir}/",
            f"{files_dir}/",
        ])

    # 5. Retention cleanup for daily snapshots
    keep_days = int(cfg.get("retention_days", 30))
    cutoff = (now_tpe - datetime.timedelta(days=keep_days)).strftime("%Y-%m-%d")
    daily_root = staging / "daily"
    if daily_root.exists():
        for d in daily_root.iterdir():
            if d.is_dir() and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name) and d.name < cutoff:
                shutil.rmtree(d, ignore_errors=True)

    run_entry["staging_size"] = dir_size_human(staging)

    # Ensure non-root home staging owner (e.g. chunhu for SSH / QNAP HBS 3 pull) can inspect and read backups.
    if os.geteuid() == 0:
        target_uid, target_gid = None, None
        parts = staging.parts
        if len(parts) >= 3 and parts[0] == "/" and parts[1] == "home":
            try:
                pw = pwd.getpwnam(parts[2])
                target_uid, target_gid = pw.pw_uid, pw.pw_gid
            except KeyError:
                pass
        if target_uid is None and staging.parent.exists():
            st = staging.parent.stat()
            if st.st_uid != 0:
                target_uid, target_gid = st.st_uid, st.st_gid
        if target_uid is not None:
            subprocess.check_call(["chown", "-R", f"{target_uid}:{target_gid}", str(staging)])
            subprocess.check_call(["chmod", "-R", "u+rwX,go-rwx", str(staging)])

    # 6. Push to QNAP via SSH rsync if mode == ssh_push
    if cfg.get("mode") == "ssh_push":
        host = (cfg.get("nas_host") or "").strip()
        port = int(cfg.get("nas_port") or 22)
        user = (cfg.get("nas_user") or "").strip()
        target = (cfg.get("nas_target_path") or "").strip()
        if not re.fullmatch(r"[a-zA-Z0-9.-]+", host) or not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9._-]{0,63}", user) or not target.startswith("/"):
            raise ValueError("Invalid QNAP SSH parameters")
        if not key_path.exists():
            raise FileNotFoundError(f"SSH key not found: {key_path}")
        ssh_cmd = f"ssh -i {key_path} -p {port} -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
        subprocess.check_call(["rsync", "-az", "-e", ssh_cmd, f"{staging}/", f"{user}@{host}:{target}/"])

    run_entry["status"] = "OK"
    run_entry["finished_at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    status["runs"][0] = run_entry
    save_status(status)
except Exception as exc:
    run_entry["status"] = "FAILED"
    run_entry["error"] = str(exc)[:400]
    run_entry["finished_at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    status["runs"][0] = run_entry
    save_status(status)
    sys.exit(1)
PY
