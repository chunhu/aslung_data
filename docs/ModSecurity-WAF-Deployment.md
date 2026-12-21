# EC2／Nginx 的 ModSecurity＋OWASP CRS 觀察與阻擋模式

## 是否只要重新部署？

可以沿用既有 EC2、Docker 磁碟區、Nginx、TLS 憑證與 DNS，不需要 ALB。本版讓 WAF 接手原本的 `127.0.0.1:3000`，app 改為僅 Docker 網路可連線；Nginx 原本的 `proxy_pass http://127.0.0.1:3000` 不必改。

首次必須先取得本版程式，再執行新版部署腳本。不要僅執行伺服器上尚未更新的舊 `deploy_cal.sh`：舊腳本可能在更新程式後仍使用已載入記憶體的舊部署流程，只啟動 app 而未啟動 WAF。也不要只做 `docker compose restart`，因為本次有新映像與連接埠變更。

```text
訪客 → 既有 Nginx（HTTP／HTTPS、覆寫來源標頭）
     → 127.0.0.1:3000 → waf:8080（DetectionOnly／On）
     → app:3000（無主機 port mapping）
```

網站與 worker 的正式資料、會員權限、SMTP、MySQL／S3 設定均沿用，沒有新增資料庫 migration。WAF 不載入 `.env`、資料庫、S3 憑證或應用資料磁碟區，另以專用磁碟區保存已過濾的摘要。軟體無授權月費，但會使用原 EC2 CPU／記憶體與映像磁碟空間，不能保證完全沒有資源成本。

## 網站後台 WAF 偵測紀錄

更新本版並完整部署 app／WAF 後，系統管理員在「網站管理 → WAF 偵測紀錄」（`/#waf`）查看；匿名訪客、一般會員、研究會員、檢視會員及其他管理角色均無權查看，直接呼叫 `/api/waf` 亦會拒絕。讀取時重新檢查帳號與角色，非只隱藏選單。

狀態每 15 秒更新，顯示收集程序、代理／後端健康、設定模式、最近稽核確認模式、心跳與最近稽核時間。WAF 每 5 秒更新安全狀態檔；心跳超過 60 秒、停止、紀錄寫入失敗或代理檢查失敗，不會顯示正常。首次啟動模式取自伺服器 `.env` 的 `WAF_MODE`；管理員可從本頁切換，網站不取得 Docker 管理權限。設定模式不是實際執行證據，請比對稽核模式及最後確認時間；沒有命中事件時，不把空清單解讀成沒有攻擊或 WAF 已完整驗證。

查詢支援臺灣日期（結束日包含當日）、事件類型、規則完整編號、模式、處理結果、來源／代理 IP 完全比對，以及 request ID／路由／規則／IP 關鍵字。預設最近七天、稽核事件，每次最多 100 筆，可載入更早紀錄。稽核事件代表請求；規則診斷可能與它重複，不能把兩者相加當成攻擊次數。規則命中亦可能為誤判。

摘要寫入專用 `waf-events` volume，最多 5 份、單份最多 2 MiB，事件分段合計上限 5 MiB，依容量輪替而非保證固定天數；輪替後的事件無法在後台找回。只從這次更新開始累積，舊 Docker 日誌不會自動匯入。關閉網頁仍會持續記錄，不需要網頁輪詢才能收集。SQLite 不儲存 WAF 明細，沒有新增資料庫表。

app 僅唯讀掛載此磁碟區，不掛載 Docker socket、不取得 Docker 管理權限。WAF 僅寫過濾後摘要，不保存原始請求；API 再以白名單投影欄位，檔案讀取限制容量並拒絕符號連結。查詢結果不含 Cookie、Authorization、密碼、Token、內文、matched data 或完整 query string。每次查詢最多掃描保留的約 5 MiB，狀態輪詢只讀取小型狀態檔。

首次新增磁碟區由無網路、一次性 `waf-journal-init` 容器初始化目錄權限，避免 app 先掛載建立 root 擁有的空目錄而使 WAF 無法寫入。它以 Exited (0) 結束是正常狀態。部署的隔離測試使用獨立測試磁碟區驗證寫入及 app 唯讀查詢，部署後 `verify-waf.sh` 亦檢查正式摘要與心跳的可讀性。

本版需重新建置並更新 app／WAF，不能只重啟舊容器。沿用下方的 `DEPLOY_BRANCH=codex/modsecurity-waf bash scripts/deploy_cal.sh`，會自動完成磁碟區建立與初始化，現有 Nginx、DNS、TLS 及會員資料不變。備份腳本的 app-data 備份不包含這個輪替日誌磁碟區，需要保留的驗收紀錄應另行受控匯出。

## 使用更新腳本（含權限修復）

專案提供 `scripts/update-waf.sh`，供 Ubuntu EC2 的一般部署帳號執行（不要以 `sudo bash` 啟動整個腳本）。 更新、部署、開機服務與 WAF 驗證流程均使用 `sudo -n`，需要部署帳號具備必要的免密 sudo 權限；權限不足時直接停止。已移除可能因混合 PASSWD／NOPASSWD 規則而要求密碼的 `sudo -v` 驗證，不必為此修改系統的 verifypw 政策。固定部署 `codex/modsecurity-waf`，沿用 `.env` 與主機 Nginx。一般更新：

```bash
cd ~/aslung-deployment/aslung_data
bash scripts/update-waf.sh
```

它會先保存 Git 差異、原始提交及 `.env` 到 `$HOME/aslung-update-backups/update-<時間>-<隨機值>`（目錄 0700），修復程式／Git 擁有者，取得遠端並檢查只可 fast-forward，然後短暫停止 WAF、複製完整紀錄卷、恢復 WAF。紀錄備份失敗會嘗試恢復 WAF 並停止，不進行程式覆寫或部署。接著呼叫完整部署腳本，檢查健康狀態、5 MiB 上限與目前事件用量。備份不在專案內，不會干擾 Git 的乾淨目錄檢查，也不會自動清除。部署腳本原有 SQLite 備份仍會執行。

若主機尚無此腳本，或 `git pull` 因 root 擁有的程式檔而更新中斷，可先只抓遠端 Git 物件，將腳本匯出到 `/tmp`，不必先 checkout 整個專案：

```bash
cd ~/aslung-deployment/aslung_data
UPDATE_SCRIPT="$(mktemp /tmp/aslung-update-waf.XXXXXX)"

sudo -n git -c "safe.directory=$PWD" fetch origin \
  refs/heads/codex/modsecurity-waf:refs/remotes/origin/codex/modsecurity-waf &&
sudo -n git -c "safe.directory=$PWD" show \
  origin/codex/modsecurity-waf:scripts/update-waf.sh > "$UPDATE_SCRIPT" &&
bash "$UPDATE_SCRIPT" --project-dir "$PWD" --repair-interrupted-update
```

`--repair-interrupted-update` 明確允許在備份成功後，將所有受 Git 追蹤的本機差異恢復至目前 HEAD，再同步遠端；因此只在確定這些差異可由備份取回時使用。一般更新不帶此選項，發現本機差異會停止。未追蹤檔案、分支錯誤或本機未推送提交都會停止，不會強制覆蓋。腳本不切換到其他分支、不執行 `reset --hard`、不自動 stash、不刪除資料卷。修復後 Git 與部署本體以一般帳號運行，只有必要的 Docker／擁有者操作使用 sudo。

腳本會使用既有 `.git/deploy-cal.lock` 與部署互斥，不能與另一個部署同時操作。完整部署失敗時，請依部署腳本輸出的階段處理；不會自動回復 SQLite。執行成功後，仍需由系統管理員在後台預覽、複核密碼並清除全部舊紀錄；腳本不代替網站管理員執行清除。

## 第一次部署

先確認 Nginx 的網站流量確實轉送 `127.0.0.1:3000`（若是其他架構，先由管理員確認），且公網沒有其他直接進入 app 的入口。既有 Nginx 必須覆寫 `Host`、`X-Forwarded-Host`、`X-Forwarded-Proto` 與單一來源的 `X-Forwarded-For`，參考 `deploy/nginx.conf`。若前面還有其他可信代理，必須依實際代理鏈設定，不可直接信任訪客自填的 IP。

在 EC2 的專案目錄，確認工作樹沒有需保留的未提交修改，依原有作業規範先備份，再執行：

```bash
git status --short --branch
git fetch origin
git switch codex/modsecurity-waf
git pull --ff-only origin codex/modsecurity-waf
DEPLOY_BRANCH=codex/modsecurity-waf bash scripts/deploy_cal.sh
```

本版尚未推送時，以上命令不會取得新 WAF；須先將變更提交推送。部署腳本會要求 sudo，並依序完成：

`DEPLOY_BRANCH` 只選擇這次部署的 Git 分支，不寫入 `.env`。目前 WAF 在 `codex/modsecurity-waf` 獨立開發，請保留上述設定；未指定時腳本仍部署原本的 `codex/calibration-management`。下文所有重跑部署指令也需帶相同的 `DEPLOY_BRANCH=codex/modsecurity-waf`。將來合併回原分支後，才可改用原本的預設部署方式。

1. 檢查工作樹與 Compose，更新分支。
2. 先建置 app／worker，再單獨建置 WAF，避免 Go 與 Next.js 同時編譯增加主機記憶體壓力。
3. 在獨立、無對外 port 的測試網路啟動真實 WAF＋合成後端，不帶正式資料、Token 或磁碟區。
4. 驗證兩種模式：合成 XSS 在 DetectionOnly 回 200、On 回 403，日誌模式與 request ID 可對應；另測 256 KB JSON、來源標頭、Cookie／Authorization 與 CSP 原樣轉送。
5. 隔離測試通過後才暫停 worker、備份 SQLite，並更新 app＋WAF。首次切換 port 及容器更新時，可能短暫回應 502。
6. 檢查 WAF 健康、app 無直接主機入口、WAF 僅綁 localhost，以及正式健康端點的觀察日誌，再啟動並驗證 worker。

若啟動診斷顯示 `cannot open /etc/nginx/templates/conf.d/default.conf.template: Permission denied`，代表映像中的範本無法由 `nginx` 使用者讀取。Git 在 `umask 077` 下簽出時可產生 0600 原始檔；新版 Dockerfile 使用 `COPY --chmod=0644` 固定範本權限、`--chmod=0755` 固定 observer 執行權限，並在建置階段以 `USER nginx` 檢查可讀／可執行。更新腳本也會在備份完成後、Git 同步前恢復呼叫者原本的 umask，避免把備份的私有權限設定傳遞到程式碼簽出與建置。需要重新建置 WAF 映像才能修正；單純重啟舊映像無效。容器仍以 nginx 身分執行，保留原有能力限制與日誌過濾。

若隔離階段顯示 `WAF/backend not healthy`，代表還未通過測試入口，不足以判定正式 MySQL／S3 或網站資料異常。新版會先獨立驗證合成後端，失敗時在清除測試容器前輸出 backend／gateway 的 status、退出碼、OOM、健康狀態與最近測試日誌，協助區分後端啟動、WAF 退出或代理連線問題；不會輸出正式容器設定、`.env` 或原始正式 audit log。健康探測例外只帶最後 HTTP 狀態或白名單網路錯誤碼，不包含回應內文或完整 URL。

當 app／WAF 映像已建置成功，可單獨重跑隔離測試（不會更新正式容器）：

```bash
cd ~/aslung-deployment/aslung_data
bash -o pipefail -c 'bash scripts/test-waf.sh 2>&1 | tee "$HOME/waf-isolated-diagnostics.log"'
```

若仍失敗，保留上述檔案中「WAF 隔離測試診斷」與健康檢查錯誤。不要略過隔離驗證後直接切換正式容器。新增的容器診斷在更新主機測試腳本後即生效；最後 HTTP／網路錯誤的精確探測訊息則隨新 app 映像生效。

若 WAF 建置／隔離測試失敗，舊正式服務不會被停止。若更新後驗證失敗，部署會回報失敗，不會偷偷繞過 WAF；修正後重跑部署。首次預設觀察；後續以管理員保存模式優先，否則採 `.env` 的 `WAF_MODE`。

初始資源上限為 `WAF_CPUS=0.5`、`WAF_MEMORY_LIMIT=384m`，可在 `.env` 調整後重建容器。這些是上限而非預先保留量；記憶體不足仍可能 OOM。固定版本使用官方 CRS 4.31.0 Nginx 映像並鎖定 digest；更新規則須修改固定版本、驗證後重建。Go 僅在 build stage 使用，執行階段沒有 Go 編譯工具。

## 部署後驗證

```bash
sudo docker compose --profile calibration ps app waf calibration-worker
bash scripts/verify-waf.sh
curl -sS -D - -o /dev/null https://data.lunglab.rcec.sinica.edu.tw/api/health
sudo docker compose logs --no-color --tail=100 waf
```

預期 app、waf 為 healthy，worker 穩定運行；外部回應應包含 `X-ASLUNG-WAF-Request-ID`。這個標頭只用來確認路徑與關聯日誌，不是單獨的防護證據。驗證腳本另檢查真實 CRS `941xxx` XSS 命中、同一 request ID，以及符合設定模式的結果：DetectionOnly 回 200；On 回 403 並包含 CRS 入站 deny 評估規則。腳本只在健康端點加測試 query，不寫入正式資料。它驗證 Docker 與主機 localhost 路徑；正式 DNS／Nginx／TLS 路徑仍以最後一個外部 curl 和實際瀏覽器確認。

日誌的安全摘要範例：

```json
{"type":"waf.audit","at":"2026-12-11T12:00:00Z","request_id":"0123456789abcdef0123456789abcdef","route":"/api/health","method":"GET","status":200,"engine":"DetectionOnly","rule_ids":["941100"]}
```

手動查看模式／語法（不會送攻擊流量）：

```bash
sudo docker compose exec -T waf sh -c 'grep "^SecRuleEngine" /etc/modsecurity.d/modsecurity.conf'
sudo docker compose exec -T waf nginx -t
```

再以瀏覽器測試：登入／忘記密碼、中英文文章與圖片、檔案上下載、API Token 查詢、HOBO 管理、批量操作及長時間 ZIP 匯出。資料庫與 LI-COR 背景同步不經 WAF，WAF 處理瀏覽器／外部研究程式到網站的 HTTP 請求。

觀察模式只是不依 WAF 規則阻擋；既有 Nginx／應用程式的權限與大小限制仍生效，WAF 本身的程序／資源故障仍可能造成 502。request body 最多檢查 12.5 MiB，超出採 ProcessPartial；不新增 Nginx 上傳大小限制。關閉 response body 檢查與 proxy buffering，保留既有 1100 秒讀取逾時，避免整份下載結果被掃描／緩衝。HTTP 標頭與 CSP 不覆寫。

## 觀察日誌與維運

ModSecurity 原始 JSON 即使省略 headers／body，URI 與 matched data 仍可能包含密碼或 Token，因此使用常駐 `waf-observer` 在 stdout、stderr 進入 Docker logger **之前**做白名單輸出。只保留時間、合法 request ID、IP、固定路由分類、方法、HTTP 狀態、引擎模式及數字 rule IDs；不保存 query string、Cookie、Authorization、request/response body、matched data、原始錯誤文字或未知格式。原始內容只經由程序 pipe 記憶體傳遞，不建立原始 audit 檔案；debug log 關閉、不保留上傳檔。

`waf.runtime` 的 `diagnostic-redacted` 是已遮蔽的啟動／診斷行，並非每筆都是攻擊。設定錯誤可用上方 `nginx -t` 查看；不要為除錯直接把原始 audit log 接回 Docker stdout。新紀錄的 `proxy_ip` 為本版未套用 real_ip 重寫的 WAF TCP 連線對端，`source_ip` 依可信代理清單與單一 X-Forwarded-For 驗證；`client_ip` 保留舊欄位相容性，不能當作訪客來源。來源判定不會改寫 ModSecurity 既有 REMOTE_ADDR 或新增自動 IP 封鎖。現有主機 Nginx 的日誌不在此過濾器範圍。

Docker logger 每個檔案最多 10 MB，保留 3 個，限制磁碟用量而非保證保留幾天；大量事件會提早輪替。`backup_ec2.sh` 會將現有 WAF 映像一併備份（除非指定 skip-images），但輪替觀察日誌不納入資料備份。需長期保留的驗收摘要請另行受控匯出。

資源檢查：

```bash
sudo docker stats --no-stream
sudo docker compose ps -a waf
```

若主機有 Node，也可用 `node scripts/host-resources.mjs --docker`，已納入 WAF。觀察主機記憶體、swap、WAF restart count、OOM 與請求延遲，依實測調整上限或 EC2 規格。重開機由 restart: unless-stopped 恢復；不要在應保持啟動時手動 stop 後期待 restart policy 自動解除停止狀態。

## 健康檢查雜訊與流量分類

Docker／WAF 自我檢查仍使用固定 localhost 端點，但改由 `waf-observer --healthcheck` 發出正確 Host、Accept: application/json 及固定健康檢查 User-Agent。部署驗證的 Node／curl 請求也送出正確 Host／Accept；不再因數字 Host 等一般格式問題反覆命中協定規則。本版沒有停用 `/api/health` 的 WAF 檢查，也沒有新增依路由、IP 或 User-Agent 放行的規則。

WAF 主程序啟動時產生隨機 256-bit 私有標記，存於容器本身 `/tmp/aslung-waf-health.token`，權限 0600；不掛載給 app、不回傳給瀏覽器、不列在命令列或日誌。健康檢查及 WAF 內部切換驗證才會讀取該標記。WAF 在轉送到 app 前會移除 `X-ASLUNG-Internal-Check`；主機 Nginx 範本也加入移除訪客同名標頭的設定。若更新主機設定，仍須先 nginx -t 再 reload，但分類安全性不只依賴此項移除。

只有 loopback 連線與私有標記以固定時間比對通過，才有資格列為內部請求；正常分類還要求 GET、完全相符的 `/api/health`（無 query）、正確且不重複的 Host／Accept／User-Agent、沒有轉送／認證／Cookie／非零內容長度、HTTP 200、沒有任何命中規則。標記不同、重複或只偽造 User-Agent／localhost 位址，都不會標示正常內部檢查。

後台流量分類與查詢值：

| 類別 | 說明 |
| --- | --- |
| 正常內部檢查 `internal_health` | 完整符合上述條件；通常不會產生 RelevantOnly audit。若有摘要，仍保留，可切換全部／正常內部檢查查詢。 |
| 內部異常 `internal_anomaly` | 內部標記有效，但出現規則命中、非 200、不預期路由／方法／query 或其他格式異常；預設保留顯示。 |
| 內部 XSS 驗證 `internal_verification` | WAF 控制程序帶私有標記的特定合成 XSS 驗證；無論放行、阻擋或失敗都保留。 |
| 外部／代理請求 `external` | 非 loopback 的一般連線，包含外層代理及 app 容器發出的驗證；不等於已確認惡意攻擊。 |
| 未確認／舊紀錄 `unknown` | 沒有新版分類資料，或 loopback 請求未通過私有標記驗證；不依 IP／User-Agent 回推內部正常。 |

app 或外部 curl 的合成驗證無權取得私有標記，會列為外部／代理或未確認，仍保留規則與阻擋結果。不能靠 `waf_probe`、健康路由、127.0.0.1 或 User-Agent 單獨將異常藏起來。

預設「安全相關」只排除已確認正常的內部檢查；內部異常、內部 XSS 驗證、外部及未知紀錄都顯示。IP／阻擋統計排除已確認正常的內部檢查，即使選擇全部流量也不計入攻擊來源數；異常與驗證仍依原規則統計，資料仍限約 5 MiB 的保留範圍。既有 localhost 稽核不會自動刪除、不假定都是健康檢查，會保留為未知直到輪替；管理員可使用下節的保守清除流程。可依新版部署後的日期觀察新增雜訊是否減少。

需完整更新 app 與 WAF，Docker healthcheck 與 Go 心跳才會一起改用新版。部署前隔離測試會執行正常健康檢查並確認不新增 WAF audit，同時保留兩種模式的 XSS 偵測、阻擋、切換與 IP 防偽驗證。部署完成後執行 `bash scripts/verify-waf.sh`，再確認一般健康檢查仍為 healthy、XSS 在 On 為 403／DetectionOnly 為 200。若正常檢查仍命中其他規則，會以異常保留，應依 rule ID 檢查；不要整段排除健康端點或關閉規則以隱藏紀錄。

### 全部舊紀錄清除與 5 MiB 容量

管理員在「WAF 偵測紀錄 → 清除 WAF 舊紀錄」，將「清除範圍」選為「全部舊紀錄（以預覽當下為準）」，按預覽後確認筆數、輸入目前管理員密碼並勾選包含攻擊／XSS 紀錄的確認，再按「先備份並清除」。此範圍不依日期、IP、類型或規則篩選，包含稽核、攻擊、XSS 驗證、診斷及舊格式無法解析的行。先備份完整分段，再清除固定的檔案／行位置及雜湊名單，後續新增紀錄保留；不會停止 WAF，也不清除既有備份、模式、可信代理設定、SQLite 或 Docker logger 的獨立日誌。

事件分段的合計容量上限已由約 10 MiB 降為 5 MiB，單份仍最多 2 MiB、最多 5 份，實際檔案數依容量變動；寫入及重啟均會從最舊分段開始淘汰以符合上限。**更新後若原有紀錄超過 5 MiB，啟動時即會按容量輪替淘汰，若需完整保留更新前全部紀錄，須先另外備份 WAF 事件卷。** 後台顯示事件已用容量與上限。備份另計（仍為 128 MiB 上限），Docker 日誌亦另計，因此整個磁碟用量不等於 5 MiB。

全部清除備份的 `scope` 為 `all`，`line_keys` 保存 `分段檔名:從0開始的行索引`，對應 `files_base64` 解碼後的原始行；此模式不使用 `record_ids` 還原。舊健康檢查模式的 `scope` 為 `health`，仍使用 `record_ids`。兩者皆為預覽固定名單、備份成功才清除，且僅供管理員操作。

### 舊健康檢查紀錄的預覽、備份與清除

完整部署新版 **app 與 WAF** 後，管理員進入「WAF 偵測紀錄 → 清除 WAF 舊紀錄 → 僅舊健康檢查紀錄」：

1. 指定開始及結束日期（臺灣時間，含結束當日），按「預覽可清除筆數」。
2. 確認日期與筆數；預覽固定名單、15 分鐘有效，其他管理員重新預覽會取代它。預覽後新增資料不納入，輪替、變更或後續發現關聯異常的資料略過。
3. 輸入目前管理員密碼、勾選確認，再按「先備份並清除」。先落盤完整備份，再改寫紀錄分段；備份失敗不清除。不是直接清空 Docker 日誌或整個磁碟區。
4. 查看已清除／略過數量並下載此次 JSON 備份。若部分完成或逾時，先重新整理備份與紀錄，再重新預覽剩餘資料，勿重送舊名單。

清除資格限 **舊版無 traffic_schema 分類、localhost、GET、/api/health、HTTP 200、只有規則 920350（數字 Host）** 的稽核，來源 IP 不得是已確認的外部來源。相同 request ID 有其他事件／規則時保留。無規則、其他協定規則、XSS／SQL 注入規則、403／5xx、非 GET、非健康路由、無法解析或資訊不足、新版分類紀錄與規則診斷行都不刪除。舊摘要未保存 query、Host／User-Agent，這是「僅數字 Host 雜訊候選」的保守篩選，不能回溯證明原始請求一定正常；因此須由管理員確認，不會批量刪掉所有 127.0.0.1 事件。

清除與寫入使用同一程序的 journal 鎖；並與模式切換互斥，不停用 WAF／CRS。網站不掛載 Docker socket、不新增事件卷寫入權。預覽、執行與下載 API 每次驗證目前管理員資格；執行另外要求同源、網站登入 session、密碼複核及限流，使用一次性且綁定管理員的預覽 token。一般會員、API Key 與 Bearer 呼叫不可使用。

備份保存在既有 `waf-events` 持久卷的 `cleanup-backup-<32位hex>.json`，不參與事件 5 份輪替，不放在公開靜態目錄；僅管理員可透過 `/api/waf/cleanup?backup=<id>` 下載。內含 version、日期、候選 record_ids 及當時所有保留分段的 `files_base64`（解碼後為去敏摘要 NDJSON，不是原始 HTTP 請求）。後台顯示最近 20 份備份；**所有備份總上限 128 MiB，額滿即拒絕再清除，不會自動刪除舊備份**。先下載並妥善封存，再由伺服器管理員將指定舊備份移出卷內；不要使用 `docker compose down -v`。SQLite 網站備份不等於 WAF 卷備份。

如需還原，先由伺服器管理員保全目前事件卷並安排維護，從備份的 `files_base64` 解碼 NDJSON，只取 manifest `record_ids` 中目前缺少的紀錄，依 record ID 去重後合併；不要直接用整份舊分段覆蓋正式卷，否則會遺失清除後新增事件。此版沒有網站一鍵還原功能。

驗證時先在隔離環境建立舊 920350 健康稽核、XSS／異常、新版正常／驗證紀錄，確認預覽只計舊 920350 稽核；新增同條件紀錄後再執行，新增紀錄應保留。下載備份確認候選 ID 與完整原始摘要均存在，重新查詢確認異常與 XSS 仍存在，並確認新事件繼續寫入。Go 測試包含這些案例、備份失敗／額滿、過期與重送、輪替和同時寫入；HTTP 測試涵蓋角色、同源、密碼及下載權限。

## 真實來源 IP、代理信任及統計

來源紀錄與 IP 統計僅在系統管理員的 WAF 頁面／API 提供，其他角色及匿名請求仍被拒絕。新增欄位為來源 IP、代理 IP、來源判定；來源與代理 IP 可分別完全比對 IPv4／IPv6，也可用關鍵字查詢。IPv6 壓縮、大小寫與 IPv4-mapped IPv6 會正規化；不以 IP 推定人員身分。

信任邊界為「指定 TCP 代理 → 單一 X-Forwarded-For」。本版不啟用 WAF Nginx 的 real_ip 重寫，保留原始 TCP peer 作為 proxy_ip。`WAF_TRUSTED_PROXY_CIDRS` 只接受逗號分隔 IP／CIDR，最多 64 項；空白信任清單不採信任何轉送來源，拒絕 DNS 名稱、無效位址及 0.0.0.0/0、::/0。來源判定規則：

- 可信 peer ＋單一有效 X-Forwarded-For → `trusted_proxy`，保存來源及代理 IP。
- 非可信 peer 帶轉送欄位 → `untrusted_proxy`，不採信來源。
- 多個 IP、重複標頭、陣列、格式錯誤或缺少必要資訊 → 不採信來源，顯示對應原因。
- 未受信任或缺少轉送資訊的連線，即使是本機驗證，也只保存對端／代理 IP，不推定為真正訪客。
- 舊版摘要只有 client_ip → 僅列為舊代理資訊，來源未確認，不做回推。

外層主機 Nginx 必須覆寫 X-Forwarded-For，不能保留訪客自填值或追加不受信任的鏈。確認真正服務該網域的 HTTPS location 內已有：

```nginx
proxy_set_header X-Forwarded-For $remote_addr;
```

若 Nginx 前還有 CloudFront、ALB、院內代理等，須先由主機 Nginx 依實際可信代理鏈確認來源，不能直接照用訪客標頭。修改主機設定後先 `sudo nginx -t`，通過才 `sudo systemctl reload nginx`。只有本機管理者與被指定代理應能進入 WAF，本版仍只發佈 localhost:3000；信任 CIDR 應盡量縮到 /32 或 /128，不要將整個 Docker 網段列為可信。

### 第一次設定

完整部署新版後，先從外部網路送出下方健康端點合成測試，在後台用回應 request ID 找到新事件的「代理 IP」。此時空白白名單下，轉送來源未確認是預期行為。核對該 peer 確實為主機 Nginx 到 Docker WAF 的對端，再在伺服器 `.env` 設定，例如實際 peer 為 172.18.0.1 時：

```dotenv
WAF_TRUSTED_PROXY_CIDRS=172.18.0.1/32
```

此 IP 僅為範例，不能直接當作該 EC2 的位址。Docker 網路重建可能改變 gateway；變動時來源會安全地回到未確認，需重新核對並更新清單。更新 `.env` 後：

```bash
cd ~/aslung-deployment/aslung_data
unset WAF_TRUSTED_PROXY_CIDRS
sudo docker compose up -d --no-deps --force-recreate --wait --wait-timeout 180 waf
bash scripts/verify-waf.sh
```

這只套用代理白名單，不清除後台保存的 WAF 模式。完整部署會在正式更新前驗證清單格式；隔離測試用獨立後端的精確 IP 作為唯一可信代理，在兩種 WAF 模式核對可信來源，並確認由 WAF loopback 直接偽造 X-Forwarded-For 不會被採信。首次仍須完整建置 app／WAF，不能只重啟舊映像。

### 外部來源與防偽驗證

從外部電腦執行，健康端點不寫入資料；On 預期 403，DetectionOnly 預期 200：

```bash
curl -sS --max-time 30 -D - -o /dev/null --get \
  --data-urlencode 'waf_probe=<script>alert(1)</script>' \
  https://data.lunglab.rcec.sinica.edu.tw/api/health
```

以 X-ASLUNG-WAF-Request-ID 查後台，來源判定應為可信代理，來源 IP 應與主機 Nginx 核實的該次連線出口一致，代理 IP 則維持內部 peer。再重送同一測試，加上訪客偽造欄位：

```bash
curl -sS --max-time 30 -D - -o /dev/null --get \
  -H 'X-Forwarded-For: 203.0.113.222' \
  --data-urlencode 'waf_probe=<script>alert(1)</script>' \
  https://data.lunglab.rcec.sinica.edu.tw/api/health
```

外層 Nginx 必須覆寫該值；後台來源應仍為真正連線出口，不應變成 203.0.113.222。若不符，先修正外層 Nginx，再啟用可信 peer。不要用此範例 IP 封鎖真實使用者。

來源 IP 統計依目前日期、規則、模式、處理結果及 IP 篩選，掃描所有保留分頁的 audit 請求，列出偵測事件數、WAF 阻擋次數、僅觀察次數、最近發生與最近阻擋時間；規則診斷不重複算成請求。同一 request ID／時間／模式／HTTP 的稽核摘要去重。顯示前 100 個來源（依阻擋數、最近時間排序），可縮小條件；來源未確認事件另行計數，不歸入代理 IP 當成攻擊者。驗證流量也會計入，不是全站終生攻擊次數。保留仍約 5 MiB，輪替後的事件不在統計內，沒有新增 SQLite 表或外部 IP 查詢服務。

為讀取 X-Forwarded-For，audit parts 改為 ABHZ；原始 request headers 只經匿名 pipe 在 WAF／過濾程序記憶體內解析。仍在寫入 Docker logger 與摘要檔之前做白名單輸出，不保存 Cookie、Authorization、完整 headers、URI query、body 或 matched data；無效轉送值不保留原文。不要停用過濾程序或將原始 audit 串流直接接到 Docker 日誌。相關設定依據：[Nginx 可信代理定義](https://nginx.org/en/docs/http/ngx_http_realip_module.html)。

## 切換觀察／阻擋模式

首次啟動預設 `WAF_MODE=DetectionOnly`；`WAF_MODE=On` 啟用 CRS 阻擋。後台成功切換後會保存模式，以保存值優先；重啟、重新部署或只修改 `.env` 都不會清掉後台選擇。只接受這兩個大小寫完全一致的值，`Off`、拼錯或其他值均會使驗證／WAF 啟動失敗，不會靜默關閉防護。Docker Compose 將 `WAF_MODE` 傳入 WAF 的 `MODSEC_RULE_ENGINE`；不要只在 app 的環境變數設定 `MODSEC_RULE_ENGINE`。入口及資料庫不變，切換 WAF 容器可能有短暫 502，不會清空紀錄磁碟區。

先至少涵蓋一個完整使用週期，整理高頻 rule ID，測試登入、密碼重設、文章富文字、圖片／檔案上傳、API、HOBO 與大量下載。規則可能誤判正常內容；需要排除時應限縮到特定規則、路由及參數，不要整段 `/api/*` 免檢，也不要移除 CRS 的 949110／949111 評估規則。On 只會阻擋達到規則門檻的請求，不代表能防範所有攻擊。保留 PL1、原有門檻與 request body 部分檢查限制，不在此版同時提高敏感度。

### 第一次更新到支援切換的版本

先取得已提交推送的最新程式碼，再完整建置 app／WAF，讓頁面、驗證工具及映像一致。第一次先以觀察模式驗證：

```bash
cd ~/aslung-deployment/aslung_data
git fetch origin
git switch codex/modsecurity-waf
git pull --ff-only origin codex/modsecurity-waf
# 編輯 .env，新增或修改唯一一行 WAF_MODE=DetectionOnly
nano .env
unset WAF_MODE
DEPLOY_BRANCH=codex/modsecurity-waf bash scripts/deploy_cal.sh
```

`unset WAF_MODE` 避免目前 shell 中同名變數蓋過 `.env`。請勿將完整 `.env` 或 `docker compose config` 輸出貼到公開場合，因為它包含其他服務憑證。未設定／留空 WAF_MODE 沿用預設觀察模式；可直接把 `.env` 設為 On 再完整部署，但正式切換前須先完成正常業務測試。

部署前的隔離測試會以獨立網路、測試磁碟區及合成後端依序驗證 **DetectionOnly 200 與 On 403**，兩種模式都通過後才更新正式服務。健康請求、Host／來源標頭、CSP、Cookie／Authorization 與 256 KB 正常 JSON 上傳也須成功。正式驗證透過專用 Unix socket 讀取實際模式，核對請求、同一 request ID 的稽核及心跳；不會拿 `.env` 的初始值誤判後台設定。控制服務不可用、恢復狀態異常或實際稽核不一致則失敗。隔離測試另驗證從 app 唯讀掛載的 socket 切換、回復原模式及真實 CRS 結果。

### 從網站後台切換（建議方式）

首次需完整部署新版 app 與 WAF，建立 `waf-control` 專用磁碟區及 socket。完成後以系統管理員登入「網站管理 → WAF 偵測紀錄 → 切換 WAF 模式」：

1. 選擇「阻擋模式（On）」或「觀察模式（DetectionOnly）」。
2. 重新輸入目前管理員密碼，勾選影響確認，再按「套用模式」。
3. 等待設定檢查、Nginx 平滑重載及健康／實際 CRS 驗證；成功訊息會附上驗證 request ID。
4. 確認設定模式、最近稽核模式及該 request ID 的事件結果。On 的測試請求應為 403 並有入站 deny 規則；DetectionOnly 應為 200 並標為僅觀察。

僅有效登入工作階段且當下仍為 admin 的帳號可執行，拒絕一般會員、其他管理角色及 API Token 操作。操作要求同源 Origin、限制 JSON 大小、密碼再驗證、每個帳號每分鐘最多 5 次，並檢查版本避免兩位管理員互相覆寫。切換期間不接受下一個切換。密碼不會送到 WAF、不寫入模式檔或紀錄；活動紀錄保留申請人、目標模式及成功／失敗。切換嘗試紀錄無法寫入時不會執行。

網站只透過專用 Unix socket 要求兩個列舉模式，不可傳入命令、檔案路徑或 Nginx 設定；沒有 Docker socket、Docker API、sudo、額外公網 port 或 app 容器重啟權限。app 對控制磁碟區仍為唯讀，但可連接 socket；只有 WAF 寫入持久模式。WAF 以固定參數修改單一 SecRuleEngine，執行 nginx -t、平滑重載，再核對健康請求及同一 request ID 的實際稽核；重載命令成功本身不算驗證通過。

切換或模式保存失敗會嘗試重載並驗證原模式，不會回報成功。若恢復也無法驗證，控制服務進入異常狀態、後台顯示錯誤並禁止下一次切換，需由伺服器處理。模式切換不修改 SQLite 結構，不重建 app；既有連線由 Nginx 平滑重載處理，仍需測試正常登入、富文字、上傳、下載與 API。若 WAF 已誤擋到無法登入或送出操作，請使用下方 SSH 恢復。

### 伺服器驗證實際模式

```bash
cd ~/aslung-deployment/aslung_data
bash scripts/verify-waf.sh
```

此指令不改模式。若修改後台模式後驗證失敗，先查看控制狀態與對應偵測事件，不要僅根據 `.env` 推測生效值。保存模式位於 WAF 專用 `waf-control` 磁碟區的 `mode.json`，檔案僅 nginx 使用者可讀寫，app 只能透過控制服務取得安全摘要。此磁碟區不在 SQLite／app-data 備份內，重建主機時需依正式防護策略重新確認模式。

### SSH 緊急切回觀察模式

若網站無法操作、控制狀態異常，或需由 `.env` 強制接管，先將 `.env` 的唯一 `WAF_MODE` 設為 `DetectionOnly`，再停止 WAF，清除**僅模式覆寫檔**，以初始值重建。會短暫停止網站入口，但保留資料庫、檔案與事件紀錄。

```bash
cd ~/aslung-deployment/aslung_data
nano .env
# 設為 WAF_MODE=DetectionOnly，儲存離開
unset WAF_MODE
sudo docker compose stop waf
sudo docker compose run --rm --no-deps --entrypoint rm waf -f /var/lib/aslung-waf-control/mode.json
sudo docker compose up -d --no-deps --force-recreate --wait --wait-timeout 180 waf
bash scripts/verify-waf.sh
```

清除模式覆寫檔後可同樣以 `WAF_MODE=On` 接管為阻擋模式。不要刪除整個 volume。只做 restart 或只改 `.env` 不會清除已保存的後台選擇。切回觀察後，舊阻擋紀錄保留，請比對事件時間；新測試請求為 200／DetectionOnly。若完整部署失敗且 worker 已被停止，修正後重跑完整部署腳本，單獨重建 WAF 不會代為恢復 worker。

### 阻擋紀錄如何判斷

後台使用固定 CRS 4.31.0 的入站 deny 規則判斷：同筆稽核須同時有啟用模式 On（Enabled 會正規化）、HTTP 403，以及 949110 或 949111，才標示「WAF 已阻擋」。DetectionOnly 稽核為「僅觀察」，其餘稽核為「未確認 WAF 阻擋」，診斷行另列；不能把所有 HTTP 403 都算成 WAF 擋下，會員授權不足也會回 403。摘要不足、自訂規則／其他拒絕狀況可能未被計為阻擋，因此數字不是所有封鎖的完整總量。

統計顯示目前篩選條件及保留範圍內的摘要數，不是累積總攻擊次數。原有觀察紀錄保持可查，舊摘要不需轉檔或資料庫遷移。規則／引擎變更後應重新驗證分類條件。不要把 403 或標頭單獨當成成功證據。

資安驗收應保存固定映像／CRS 版本、實際 On 設定、同一請求的 403 與去敏感稽核證據、正常業務測試、入口無繞路的結果，再請資安單位重掃。觀察模式只能證明偵測，不能描述成已完成阻擋防護。

## 緊急手動恢復舊入口

只有需要恢復服務且管理員決定暫時繞過觀察 WAF 時才使用。此方式回到原本 Nginx → app，保留 app 的既有權限檢查；不是正常部署方式，也不變更資料庫：

```bash
sudo docker compose stop waf
sudo docker compose -f compose.yaml -f deploy/waf/compose.recovery.yaml up -d --no-deps --no-build --wait app
curl -fsS http://127.0.0.1:3000/api/health
```

修正後重跑 `DEPLOY_BRANCH=codex/modsecurity-waf bash scripts/deploy_cal.sh`，使用原本 compose.yaml 會移除 app 的直接 port、恢復 WAF，再完成完整驗證。回復舊 Git 版本時也需一併處理 WAF 佔用 3000 的容器；不要使用 `docker compose down -v`，那會刪除資料磁碟區。

## 官方參考

- [OWASP CRS 官方容器、設定參數](https://github.com/coreruleset/modsecurity-crs-docker)
- [ModSecurity SecRuleEngine](https://github.com/owasp-modsecurity/ModSecurity/wiki/Reference-Manual-%28v3.x%29#secruleengine)

- [固定 CRS 4.31.0 入站阻擋評估規則](https://github.com/coreruleset/coreruleset/blob/v4.31.0/rules/REQUEST-949-BLOCKING-EVALUATION.conf)

## 公開文章 JavaScript 的 932130 誤判

公開文章的 HTML 可能回應 200，但 Next.js 動態頁面資源
`/_next/static/chunks/app/articles/%5Bid%5D/page-<hash>.js` 遭 CRS 932130
（Unix shell expression）與 949110 阻擋，造成頁面無法完成載入。

映像內的 `REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf` 在 CRS 前載入，
僅針對 GET／HEAD、上述文章路徑及帶雜湊的 `.js` 檔名，排除
`932130` 的 `REQUEST_FILENAME` 檢查。查詢參數、Cookie 及其他規則照常檢查。
不要全站停用 932130／949110 或關閉 WAF。

此修正需要重新建置及部署 WAF 映像，僅重新啟動容器不會加入新規則。
正常部署的 `scripts/test-waf.sh` 會在隔離網路中驗證觀察／阻擋兩種模式：
原始與 URL 編碼路徑可載入，HEAD 可通過；附帶命令注入參數／Cookie 的
資源請求及一般 API 攻擊請求，在阻擋模式仍須回應 403。
部署後以瀏覽器開發者工具確認上述文章 `.js` 回應 200，再測試公開頁。
