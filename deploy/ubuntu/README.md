# Ubuntu 本機部署

適用 Ubuntu Server、Docker Engine 28 以上、Docker Compose 2.24.4 以上與主機 Nginx。Docker Engine 28 起修正了同網段主機可存取 localhost 發佈埠的問題。從 Git 專案根目錄操作。Ubuntu 覆寫檔沿用網站、WAF 與 worker 的既有映像建置及健康檢查，會自動啟動 Garmin 所用的 worker。 [Docker 連接埠說明](https://docs.docker.com/engine/network/port-publishing/)

## 一鍵部署

若使用獨立資料碟，先把它掛載到 `/srv/aslung`，或在 `.env.ubuntu` 指定資料與備份路徑。然後從 Ubuntu VM 的 SSH 終端機執行：

```bash
cd ~/aslung-local-server
git pull --ff-only origin local-server
bash scripts/deploy_ubuntu.sh
```

腳本優先讀取 `.env.ubuntu` 已設定的 HTTPS 網址，首次部署則使用這次 SSH 連入的 VM IPv4。若要指定網域或 IP，將其加到腳本後方，例如 `bash scripts/deploy_ubuntu.sh aslung.example.com`。

後續要先同步程式碼再部署時，在 VM 執行 `bash scripts/redeploy_ubuntu.sh`。此指令會先把 `local-server` 快轉到 `origin/local-server`，再使用現有設定建置與驗證。遇到未提交變更、分支差異或 Git 連線失敗時，會在重建容器前停止。

腳本會安裝缺少的套件、準備本機資料目錄、建立本站的 HTTPS 設定、啟動容器，並驗證 HTTPS、WAF `On` 和 Garmin worker。有現成憑證時，請先將憑證鏈和私鑰放到 `/etc/ssl/aslung/fullchain.pem`、`/etc/ssl/aslung/privkey.pem`。兩個檔案均缺少時，腳本會建立 30 天的測試憑證。瀏覽器須信任使用的憑證或其 CA。若 VM 尚未信任內部 CA，可用 `ASLUNG_CA_CERT=/path/to/ca.pem bash scripts/deploy_ubuntu.sh aslung.example.com` 指定驗收用的 CA。

部署通過後腳本會印出建立首位管理員的指令，讓你在需要時另行執行。登入後可加入自己的 Garmin Personal API Key，先同步一天。腳本沿用現有本機資料，不匯入 EC2 備份。已建置映像且只切換網站網域時，先安裝涵蓋新網域的憑證，再執行 `bash scripts/deploy_ubuntu.sh 新網域 --no-build`。

## 在 VMware VM 安裝 Ubuntu

1. 從 Ubuntu 官方網站下載 Ubuntu Server 24.04 LTS 的 amd64 ISO。將 ISO 上傳到 VMware datastore，在 VM 的 CD/DVD 光碟機選擇「Datastore ISO 檔案」並勾選開機時連線，然後從 VMware 主控台開機安裝。裝完後中斷光碟機連線，讓 VM 從虛擬硬碟開機。 [Ubuntu 下載](https://releases.ubuntu.com/24.04/) · [Ubuntu Server 安裝](https://ubuntu.com/server/docs/installation/)
2. 8 vCPU 和 16 GB RAM 可作為起始配置。建議將 60–100 GiB 系統碟與大型資料碟分開。也可以保留單顆 4 TB 虛擬硬碟，以 UEFI 開機並使用 GPT，把系統 `/` 與資料 `/srv/aslung` 配置為不同分割區或邏輯磁碟區。確認選取的是新 VM 的磁碟，再套用分割。資料掛載設定使用 UUID，重開機後以 `findmnt /srv/aslung` 核對。
3. 將 VM 網卡接到可由管理端連入的內網，設定固定 IP 或 DHCP 保留位址。Ubuntu 安裝時啟用 OpenSSH，用管理端的 SSH 公鑰登入。安裝 Git、Nginx 及 Docker Engine 與 Compose 外掛。 [Docker 官方安裝步驟](https://docs.docker.com/engine/install/ubuntu/)
4. 在 VM 下載 `local-server` 分支。這個分支包含 Ubuntu 部署設定和 Garmin worker 修正。接著在 VM 建立專用的 `.env.ubuntu` 和網站憑證。

   ```bash
   git clone --single-branch --branch local-server https://github.com/chunhu/aslung_data.git ~/aslung-local-server
   cd ~/aslung-local-server
   ```

## 準備資料目錄與設定

1. 首次部署時複製設定，將 `APP_ORIGIN` 改成使用者實際開啟的 HTTPS 網址，結尾不加 `/`。如需 ASLUNG 原始量測，填入 Ubuntu 可經私有網路連線的 MySQL 位址與唯讀帳號。只啟用 Garmin 時可將 MySQL 欄位留空。只有使用 HOBO／LI-COR 時才需填入 `LICOR_API_TOKEN`。

   ```bash
   install -m 0600 .env.ubuntu.example .env.ubuntu
   nano .env.ubuntu
   ```

2. 掛載資料磁碟後建立目錄。將下例路徑與 `.env.ubuntu` 的 `ASLUNG_DATA_DIR`、`ASLUNG_BACKUP_DIR` 一併調整。容器內網站和 worker 使用 UID/GID `1001:1001`。若資料碟設為開機自動掛載，也要確認掛載完成後 Docker 才啟動服務。

   ```bash
   sudo mkdir -p /srv/aslung/data /srv/aslung/backups
   sudo "$(command -v gnuchown || command -v chown)" +1001:+1001 /srv/aslung/data /srv/aslung/backups
   sudo chmod 0700 /srv/aslung/data /srv/aslung/backups
   stat -c '%n %u:%g %a' /srv/aslung/data /srv/aslung/backups
   ```

   兩個目錄的擁有者和權限應顯示 `1001:1001 700`。Ubuntu 26.04 的 `install` 可能無法接受主機上沒有對應帳號的數字 UID。上面的指令會優先使用 `gnuchown`，直接指定容器需要的數字 UID 和 GID。 [Ubuntu 26.04 系統工具說明](https://ubuntu.com/server/docs/reference/other-tools/sudo-rs/)

   `/app/data` 保存 SQLite、上傳附件、校正成果及 Garmin 加密金鑰。Garmin 匯入資料和本機 HOBO 觀測值保存在 SQLite。`/app/backups` 是 SQLite 備份目的地，備份還應保存在另一顆磁碟或另一台主機。WAF 事件及模式使用獨立的 Docker 本機卷。

## 設定 HTTPS 入口

讓用戶端能解析網站網域，並準備該名稱適用的伺服器憑證及私鑰。若使用內部 CA，須先讓用戶端信任該 CA。Nginx 會將 HTTP 請求重導至 HTTPS，並保留 `/var/www/html` 下的 ACME HTTP-01 驗證路徑。HTTPS 送出 30 天的 HSTS，適用本站網域。`3000` 是主機 Nginx 的本機上游連接埠。

專用的新 VM 若仍啟用 Ubuntu 的預設 Nginx 網站，可先用 `sudo unlink /etc/nginx/sites-enabled/default` 解除該預設站台的連結。

```bash
sudo install -m 0644 deploy/ubuntu/nginx.conf /etc/nginx/sites-available/aslung-ubuntu
sudoedit /etc/nginx/sites-available/aslung-ubuntu
sudo ln -s /etc/nginx/sites-available/aslung-ubuntu /etc/nginx/sites-enabled/aslung-ubuntu
sudo nginx -t && sudo systemctl enable --now nginx && sudo systemctl reload nginx
```

編輯時替換 `server_name` 及兩條憑證路徑。流量由主機 Nginx 送往 `127.0.0.1:3000` 的 WAF，再由 WAF 轉給 Docker 網路內的網站。若需記錄真實來源 IP，先在 WAF 後台確認 Nginx 的實際代理 IP，再將該位址以 `/32` 或 `/128` 加入 `WAF_TRUSTED_PROXY_CIDRS`。確認入口只能經這個代理轉送且會覆寫來源標頭後，再設定 `TRUST_PROXY_HEADERS=1`，重新執行下方 `up` 指令。

## 啟動與驗收

在每個新的 Bash 工作階段，先設定以下指令陣列。以有本機 Docker 權限的帳號操作。

```bash
compose=(docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build --wait --wait-timeout 180
"${compose[@]}" ps -a
```

確認 `app`、`waf` 為 healthy，`calibration-worker` 持續執行，初始化事件卷的 `waf-journal-init` 正常退出（0）。從另一台已信任憑證的電腦確認只有 HTTPS 入口可達，`3000/tcp` 無法直接連線，並驗證登入與實際附件上傳。也可使用下例檢查健康端點，將網域換成實際名稱。回應應成功並包含 `X-ASLUNG-WAF-Request-ID`，再到後台核對 WAF 的實際模式、心跳和稽核紀錄。

```bash
curl --fail --silent --show-error --dump-header - https://aslung.example.com/api/health
```

WAF 首次啟動預設為 `On`。對正常業務流量做驗收時，可在受限的測試網段使用 `DetectionOnly` 觀察，驗收後恢復阻擋。若管理員曾從後台保存模式，以保存值為準。相關行為見 [WAF 部署說明](../../docs/ModSecurity-WAF-Deployment.md)。

全新安裝可執行 `"${compose[@]}" exec app node scripts/create-admin.mjs` 建立首位管理員。登入後開啟「監測與資料 → Garmin 手錶資料」，新增 Personal API Key，先排程同步一個日期，確認工作完成且可查詢及下載，再視需要啟用自動同步。worker 需能透過 HTTPS 連到 Garmin 官方服務。詳見 [Garmin 使用與備份](../../docs/Garmin-Integration.md)。

## 備份與遷移範圍

### 啟用每日 SQLite 備份

從已部署的 Ubuntu 專案根目錄執行以下命令。排程每天臺灣時間 03:30 備份 SQLite 和配對的 Garmin 金鑰，驗證 SQLite 與 Garmin 憑證後，才將備份發佈到備份目錄的 `daily/` 子目錄。預設選擇 `aslung-ubuntu` Compose 專案；若更名，可在 `/etc/default/aslung-ubuntu-backup` 設定 `ASLUNG_COMPOSE_PROJECT`。

```bash
sudo install -D -m 0755 scripts/backup_ubuntu.sh /usr/local/libexec/aslung-ubuntu-backup
sudo install -m 0644 deploy/ubuntu/aslung-ubuntu-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start aslung-ubuntu-backup.service
sudo systemctl enable --now aslung-ubuntu-backup.timer
sudo systemctl list-timers aslung-ubuntu-backup.timer
sudo journalctl -u aslung-ubuntu-backup.service -n 10 --no-pager
```

若備份和資料目錄位於同一顆磁碟，另存到獨立儲存設備，才可在 VM 或磁碟故障時還原。定期做還原演練，並妥善保護包含 Garmin 金鑰的備份。

### 將 Windows 本機測試站的資料搬到 VMware VM

先在 VMware VM 上執行 `git pull --ff-only origin local-server` 並完成網站部署。VM 的 Ubuntu 專案需位於 SSH 帳號家目錄下的 `aslung-local-server`。接著在已更新分支的 **Windows 專案目錄**開啟 PowerShell，執行：

```powershell
.\scripts\sync_vmware_data.ps1 -Target 'chunhu@192.168.1.50' -IdentityFile "$env:USERPROFILE\.ssh\aslung_vm_ed25519"
```

請換成 VM 的 SSH 帳號、IP 與私鑰路徑。若 SSH 已自動選用金鑰，可省略 `-IdentityFile`。若使用其他連接埠或專案目錄，可傳入 `-Port` 或 `-TargetProject`。若 VM 的 sudo 需要密碼，SSH 會提示輸入。

第一次執行時，可在指令最後加上 `-CheckOnly`，先確認本機 WSL、SSH 連線及 VM 部署檔案。預檢不會建立快照、上傳檔案或還原 SQLite。預檢通過後移除 `-CheckOnly`，將看到備份、上傳和還原的階段進度。

腳本從 `aslung-ubuntu-test` WSL 測試站取得一致的 SQLite 備份，檢查已加密的 Garmin API Key 能以配對金鑰解密，再透過 SSH 上傳。VM 在停止網站與 worker 後建立自己的回復備份，再用上傳的 SQLite 與金鑰取代現有資料庫。網站啟動或還原後驗證失敗時，腳本會嘗試用回復備份恢復原狀。原本的 WSL 備份和 VM 回復備份都會保留。

這是一次性的資料庫替換，會帶入來源站的帳號、設定、Garmin 匯入資料和排程。VM 原有帳號與資料保存在回復備份中。若來源已啟用 Garmin 自動同步，驗收後請確認只在預定的站台啟用正式排程。SQLite 之外的上傳附件、校正成果和舊 S3 檔案需另外搬移。

### 手動備份與注意事項

- 執行 `"${compose[@]}" exec -T app node scripts/backup.mjs` 產生 SQLite 備份和配對的 Garmin 金鑰備份（若已有金鑰）。完整還原還需要資料目錄內的附件與校正成果，以及相對應的部署設定。若要取得同一時間點的完整檔案副本，應在本機服務停止寫入後備份資料目錄。保護包含資料、金鑰與 `.env.ubuntu` 的備份。
- 搬入既有資料時，在第一次啟動前還原 SQLite 和配對的 `garmin-encryption.key`，保留 `1001:1001` 擁有者及金鑰的 `0600` 權限。先在測試環境驗證外部同步、排程及通知設定，再啟用正式執行。
- 此設定固定新資料使用本機儲存。舊 S3 校正成果與 HOBO 封存須獨立遷移，舊的索引仍可能引用 S3。ASLUNG 歷史批次和定期封存在現有版本仍依賴 S3，需另行開發本機支援。

### 拋棄式信箱黑名單更新

部署會替目前的 Compose 專案啟用 `aslung-disposable-email@<專案名稱>.timer`，在每天臺灣時間 03:17 從 GitHub 查詢上游版本。更新程式在網站容器內執行，將通過驗證的快照寫入 `/app/data/disposable-email/`。容器須可連線至 `api.github.com` 和 `raw.githubusercontent.com`。

部署時也會先嘗試更新一次。GitHub 連線失敗、資料格式不合或網域變動量超過目前的 20% 時，保留有效快照，服務會記錄錯誤。在超過 72 小時未成功檢查時，狀態指令回報過期，更新失敗時也會將過期訊息寫入日誌。若上游確實有大幅變動，先審核差異，再由新版部署提供新的初始快照。已存在的舊快照需先移至備份位置，讓新版採用新版初始快照。

以下命令以預設 Compose 專案 `aslung-ubuntu` 為例：

~~~bash
systemctl list-timers aslung-disposable-email@aslung-ubuntu.timer
sudo systemctl start aslung-disposable-email@aslung-ubuntu.service
sudo journalctl -u aslung-disposable-email@aslung-ubuntu.service -n 30 --no-pager
~~~

名單狀態和手動例外操作請見 [註冊與 Email 驗證](../../REGISTRATION.md#拋棄式信箱政策)。
