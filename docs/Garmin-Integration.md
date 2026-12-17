# Garmin 手錶資料

## 使用方式

登入工作空間 →「監測與資料」→「Garmin 手錶資料」。

1. 新增連線，填寫名稱、手錶／研究編號、Personal API Key 與 Garmin 區域。管理員也可指定資料擁有者。
2. 選擇日期與資料類型，按「排程同步」。每批最多 31 天，可分段補匯歷史資料。
3. 背景 calibration-worker 逐項執行；「最近 100 個同步工作」可檢查結果、重試失敗或取消待執行工作。
4. 按「查詢已匯入資料」可檢視 JSON 或下載原始內容。活動原始檔以二進位附件下載，檔案副檔名為 .bin，內容保持官方回傳格式。

要補抓多個帳號時，設定一次起訖日期，展開「手動批次同步」，勾選帳號或按「全選已啟用帳號」，再按「排程批次同步」。此操作會同步所選帳號的全部支援資料類型。會員只可排程自己管理的連線，管理員可排程所有已啟用且有金鑰的連線。畫面會顯示新增的工作數。

涵蓋目前官方 Swagger 全部 28 個 GET 資料端點：活動清單、類型、詳細、訓練、原始檔與心率區間，以及健康摘要、心率、步數、睡眠、HRV、壓力、血氧、Body Battery、體重、水分、飲食、生理週期、VO2 max、體適能年齡、帳號設定等。實際有無資料依帳號、手錶支援及 Garmin 授權而定。活動清單會自動接續分頁並建立每項活動的詳細／訓練／原始檔工作。

自動同步預設關閉，可設定每 6、12 或 24 小時同步臺灣時間前一日的全部類型。延遲上傳與更早日期的變更請手動重排該日期；相同來源、端點與參數會更新既有紀錄，避免重複保存。無資料回應不刪除既有匯入資料。同範圍尚未完成的工作不重複排入。

## 金鑰與權限

Personal API Key 綁定 Garmin Connect **帳號**，不直接綁定實體手錶。若一個帳號使用多支手錶，帳號健康摘要可能合併；手錶／研究編號是本平台識別欄位，不是官方裝置過濾器。

- 研究資料角色可新增自己的來源，管理員可管理全部來源。一般會員 basic 維持僅能使用最新消息、文章、檔案。
- 可透過既有「功能存取」設定進一步限制 Garmin 功能。
- 資料預設僅本人及管理員可見。管理員可授權其他研究資料會員查看指定來源的資料日期範圍；這是資料期間授權，並非授權的到期時間。
- 資料必須完整落在授權期間才可讀取。帳號設定、活動類型、詳細、訓練、心率區間及活動原始檔，因含有完整活動或帳號資訊，仍僅本人及管理員可讀取。
- 每次查詢、下載與背景寫入均重查會員及權限。
- 編輯時金鑰留白表示保留。移除金鑰會停用來源、關閉自動同步並取消待執行工作，已匯入資料保留；也應到 Garmin 撤銷不再使用的 Personal API Key。
- 金鑰使用 AES-256-GCM 加密，不回傳前端。access token 在伺服器記憶體快取並於到期前重新換發。
- 金鑰無效會停用來源；個別資料未授權會標示 SKIPPED，不停用整個帳號。暫時性錯誤及限流最多自動嘗試 3 次，之後可手動重試。
- 所有遠端請求僅使用固定 Garmin 官方網域與白名單參數，禁止任意 URL、重新導向及超量回應。

## 部署、儲存與備份

沿用現有網站 app 與 calibration-worker 部署流程，兩個服務都需更新到相同版本。沒有啟動 worker 時，網站可建立連線與排程，但工作不會執行。預設沒有自動同步，必須自行啟用。

首次使用自動新增 garmin_sources、garmin_grants、garmin_jobs、garmin_records 四張 SQLite 資料表，不修改來源 MySQL。匯入 JSON 與二進位資料經 gzip 後保存在同一 SQLite 資料庫，請監控磁碟及備份容量。

首次儲存金鑰時，於 DATABASE_PATH 同一目錄產生 garmin-encryption.key（32 bytes，權限 0600）。app 與 worker 必須使用相同資料目錄及同一份金鑰。Docker 部署沿用既有持久化 data volume。

執行既有 scripts/backup.mjs 時，SQLite 備份旁會另存 <備份檔>.garmin-key。部署前備份也包含這份伴隨檔案。還原資料庫時，必須將對應金鑰還原至資料庫目錄的 garmin-encryption.key；僅還原 SQLite 而遺失金鑰，將無法解密已保存的 API Key。備份亦應限制權限並存放於受保護位置。

## 驗證

```sh
node --test tests/garmin.test.mjs tests/feature-access.test.mjs tests/worker-resources.test.mjs
pnpm build
node tests/garmin-http.mjs
```

以上使用假金鑰、模擬 Garmin 回應及獨立測試資料庫，不會連線讀取真實健康資料。正式端到端驗證：由本人在網站輸入官方金鑰，先同步有資料的一天，確認 SUCCESS、JSON 與原始檔下載，再以另一會員驗證未授權來源不可見及撤權後不可下載。

Garmin Personal API 官方說明以個人用途為範圍；多人研究平台使用前，應向 Garmin 確認適用條件。

官方參考：
- https://developer.garmin.com/gc-developer-program/personal/personal-api/
- https://developer.garmin.com/gc-developer-program/personal/swagger-docs/
- https://developer.garmin.com/gc-developer-program/personal/personal-faq/

## EC2 一鍵更新

以 ubuntu 部署帳號執行。首次取得新腳本（可從原 WAF 分支開始，不必先手動切換）：

```bash
cd /home/ubuntu/aslung-deployment/aslung_data &&
GARMIN_UPDATE_SCRIPT="$(mktemp /tmp/aslung-update-garmin.XXXXXX)" &&
git fetch origin refs/heads/codex/garmin-integration:refs/remotes/origin/codex/garmin-integration &&
git show origin/codex/garmin-integration:scripts/update-garmin.sh > "$GARMIN_UPDATE_SCRIPT" &&
bash "$GARMIN_UPDATE_SCRIPT" --project-dir "$PWD"
```

腳本檢查本機修改與部署鎖，同步 codex/garmin-integration，接續呼叫 scripts/deploy_cal.sh 更新網站、WAF 與 calibration-worker；沿用部署前 SQLite 及 Garmin 加密金鑰備份、WAF 隔離測試與健康檢查。

後續直接執行：

```bash
bash /home/ubuntu/aslung-deployment/aslung_data/scripts/update-garmin.sh
```

需要重建而不使用快取時加上 --no-cache；專案不在預設路徑時指定 --project-dir。不要 sudo 整個腳本。若有本機修改、未追蹤檔案、權限問題或分支分歧，先處理錯誤再重跑，腳本不會自動修復或覆寫。首次切換後，伺服器目錄會停留在 Garmin 分支；WAF 設定及持久化資料沿用既有部署。

成功後於網站 Garmin 頁面以一日資料驗證同步。新增腳本的 Git／部署流程使用替身指令測試；實際 Docker、EC2 及真實 Garmin 金鑰仍需在正式環境驗證。
