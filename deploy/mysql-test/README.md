# VMware AS-Lung MySQL 測試環境

測試服務使用獨立的 MySQL 8.4 容器、Docker 卷和 `aslung_test` 資料庫。容器只接受 Unix socket 連線。請在 VMware 用平常的 SSH 帳號執行，腳本會視需要使用 sudo 呼叫 Docker。

## 啟動與匯入

```bash
bash scripts/mysql_test.sh start
bash scripts/mysql_test.sh import /path/to/aslung-sample.csv
bash scripts/mysql_test.sh query
```

匯入使用 AS-Lung CSV 的 `datatime(UTC+0)`、`aslung_id` 及 PM、溫濕度、CO₂、電池等已支援欄位。預設讀取前 1,000 筆，第三個參數可調整至 10,000 筆。CSV 沒有原始資料庫的記錄 ID，所以測試庫另行編號。同一份 CSV 重跑會按檔案 SHA-256 和資料列序號略過已有的紀錄。

## 備份與驗證還原

```bash
backup=$(bash scripts/mysql_test.sh backup) &&
restored=$(bash scripts/mysql_test.sh restore "$backup") &&
bash scripts/mysql_test.sh query "$restored"
```

完整備份和 SHA-256 檔案放在 `~/.local/state/aslung-mysql-test/backups/`。請把配對的兩個檔案一起保存。只用此腳本產生且來源可信的備份還原。還原會建立 `aslung_restore_...` 測試資料庫，保留原本的 `aslung_test`。

此環境只供小批量匯入、查詢和還原演練。正式資料庫的完整結構、100 GB 效能、增量同步及異機備份需另行驗證。
