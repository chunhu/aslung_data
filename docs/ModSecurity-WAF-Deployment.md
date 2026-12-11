# EC2／Nginx 的 ModSecurity＋OWASP CRS 觀察模式

## 是否只要重新部署？

可以沿用既有 EC2、Docker 磁碟區、Nginx、TLS 憑證與 DNS，不需要 ALB。本版讓 WAF 接手原本的 `127.0.0.1:3000`，app 改為僅 Docker 網路可連線；Nginx 原本的 `proxy_pass http://127.0.0.1:3000` 不必改。

首次必須先取得本版程式，再執行新版部署腳本。不要僅執行伺服器上尚未更新的舊 `deploy_cal.sh`：舊腳本可能在更新程式後仍使用已載入記憶體的舊部署流程，只啟動 app 而未啟動 WAF。也不要只做 `docker compose restart`，因為本次有新映像與連接埠變更。

```text
訪客 → 既有 Nginx（HTTP／HTTPS、覆寫來源標頭）
     → 127.0.0.1:3000 → waf:8080（DetectionOnly）
     → app:3000（無主機 port mapping）
```

網站與 worker 的正式資料、會員權限、SMTP、MySQL／S3 設定均沿用，沒有新增資料庫 migration。WAF 不載入 `.env`、資料庫、S3 憑證或應用資料磁碟區，另以專用磁碟區保存已過濾的摘要。軟體無授權月費，但會使用原 EC2 CPU／記憶體與映像磁碟空間，不能保證完全沒有資源成本。

## 網站後台 WAF 偵測紀錄

更新本版並完整部署 app／WAF 後，系統管理員在「網站管理 → WAF 偵測紀錄」（`/#waf`）查看；匿名訪客、一般會員、研究會員、檢視會員及其他管理角色均無權查看，直接呼叫 `/api/waf` 亦會拒絕。讀取時重新檢查帳號與角色，非只隱藏選單。

狀態每 15 秒更新，顯示收集程序、代理／後端健康、設定模式、最近稽核確認模式、心跳與最近稽核時間。WAF 每 5 秒更新安全狀態檔；心跳超過 60 秒、停止、紀錄寫入失敗或代理檢查失敗，不會顯示正常。設定模式不是實際執行證據，請比對稽核模式及最後確認時間；沒有命中事件時，不把空清單解讀成沒有攻擊或 WAF 已完整驗證。

查詢支援臺灣日期（結束日包含當日）、事件類型、規則完整編號、模式，以及 request ID／路由／規則關鍵字。預設最近七天、稽核事件，每次最多 100 筆，可載入更早紀錄。稽核事件代表請求；規則診斷可能與它重複，不能把兩者相加當成攻擊次數。規則命中亦可能為誤判。

摘要寫入專用 `waf-events` volume，最多 5 份、每份約 2 MiB，合計約 10 MiB，依容量輪替而非保證固定天數；輪替後的事件無法在後台找回。只從這次更新開始累積，舊 Docker 日誌不會自動匯入。關閉網頁仍會持續記錄，不需要網頁輪詢才能收集。SQLite 不儲存 WAF 明細，沒有新增資料庫表。

app 僅唯讀掛載此磁碟區，不掛載 Docker socket、不取得 Docker 管理權限。WAF 僅寫過濾後摘要，不保存原始請求；API 再以白名單投影欄位，檔案讀取限制容量並拒絕符號連結。查詢結果不含 Cookie、Authorization、密碼、Token、內文、matched data 或完整 query string。每次查詢最多掃描保留的約 10 MiB，狀態輪詢只讀取小型狀態檔。

首次新增磁碟區由無網路、一次性 `waf-journal-init` 容器初始化目錄權限，避免 app 先掛載建立 root 擁有的空目錄而使 WAF 無法寫入。它以 Exited (0) 結束是正常狀態。部署的隔離測試使用獨立測試磁碟區驗證寫入及 app 唯讀查詢，部署後 `verify-waf.sh` 亦檢查正式摘要與心跳的可讀性。

本版需重新建置並更新 app／WAF，不能只重啟舊容器。沿用下方的 `DEPLOY_BRANCH=codex/modsecurity-waf bash scripts/deploy_cal.sh`，會自動完成磁碟區建立與初始化，現有 Nginx、DNS、TLS 及會員資料不變。備份腳本的 app-data 備份不包含這個輪替日誌磁碟區，需要保留的驗收紀錄應另行受控匯出。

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
4. 驗證 CRS 可偵測合成 XSS、仍回 200、日誌為 DetectionOnly、request ID 可對應；另測 256 KB JSON、來源標頭、Cookie／Authorization 與 CSP 原樣轉送。
5. 隔離測試通過後才暫停 worker、備份 SQLite，並更新 app＋WAF。首次切換 port 及容器更新時，可能短暫回應 502。
6. 檢查 WAF 健康、app 無直接主機入口、WAF 僅綁 localhost，以及正式健康端點的觀察日誌，再啟動並驗證 worker。

若 WAF 建置／隔離測試失敗，舊正式服務不會被停止。若更新後驗證失敗，部署會回報失敗，不會偷偷繞過 WAF；修正後重跑部署。部署不會自動改成 Block 模式。

初始資源上限為 `WAF_CPUS=0.5`、`WAF_MEMORY_LIMIT=384m`，可在 `.env` 調整後重建容器。這些是上限而非預先保留量；記憶體不足仍可能 OOM。固定版本使用官方 CRS 4.31.0 Nginx 映像並鎖定 digest；更新規則須修改固定版本、驗證後重建。Go 僅在 build stage 使用，執行階段沒有 Go 編譯工具。

## 部署後驗證

```bash
sudo docker compose --profile calibration ps app waf calibration-worker
bash scripts/verify-waf.sh
curl -sS -D - -o /dev/null https://api.lunglab.rcec.sinica.edu.tw/api/health
sudo docker compose logs --no-color --tail=100 waf
```

預期 app、waf 為 healthy，worker 穩定運行；外部回應應包含 `X-ASLUNG-WAF-Request-ID`。這個標頭只用來確認路徑與關聯日誌，不是單獨的防護證據。驗證腳本另檢查真實 CRS `941xxx` XSS 命中、同一 request ID、DetectionOnly，以及合成請求回 200。腳本只在健康端點加測試 query，不寫入正式資料。它驗證 Docker 與主機 localhost 路徑；正式 DNS／Nginx／TLS 路徑仍以最後一個外部 curl 和實際瀏覽器確認。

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

`waf.runtime` 的 `diagnostic-redacted` 是已遮蔽的啟動／診斷行，並非每筆都是攻擊。設定錯誤可用上方 `nginx -t` 查看；不要為除錯直接把原始 audit log 接回 Docker stdout。日誌 `client_ip` 是 WAF 的 TCP 對端（通常為 Docker bridge），不是保證為訪客 IP；真正來源 IP 沿用外層 Nginx 覆寫後傳給 app 的 X-Forwarded-For。必要時依時間、路由、rule ID 及 Nginx 紀錄交叉比對；現有主機 Nginx 的日誌不在此過濾器範圍。

Docker logger 每個檔案最多 10 MB，保留 3 個，限制磁碟用量而非保證保留幾天；大量事件會提早輪替。`backup_ec2.sh` 會將現有 WAF 映像一併備份（除非指定 skip-images），但輪替觀察日誌不納入資料備份。需長期保留的驗收摘要請另行受控匯出。

資源檢查：

```bash
sudo docker stats --no-stream
sudo docker compose ps -a waf
```

若主機有 Node，也可用 `node scripts/host-resources.mjs --docker`，已納入 WAF。觀察主機記憶體、swap、WAF restart count、OOM 與請求延遲，依實測調整上限或 EC2 規格。重開機由 restart: unless-stopped 恢復；不要在應保持啟動時手動 stop 後期待 restart policy 自動解除停止狀態。

## 誤判與下一階段

先至少涵蓋一個完整使用週期，整理高頻 rule ID 與業務操作，再針對特定規則、路由與參數調整，保留其他檢查。不要對全部 `/api/*` 停用 WAF。此版本固定 DetectionOnly，沒有後台開關，也不自動轉為阻擋；正式阻擋需另外確認規則調校與回歸測試。

資安報告結案應提供固定映像／CRS 版本、引擎設定、實際流量經過證據及去敏感命中摘要。**觀察模式尚未阻擋攻擊，不能描述成阻擋防護已完成**；掃描器也不一定辨識自架 WAF，由資安單位確認驗收要求。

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
