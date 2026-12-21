const DEFAULT_SITE_ORIGIN = 'https://data.lunglab.rcec.sinica.edu.tw';
const VALID_VISIBILITIES = new Set(['admin', 'members', 'public']);
const ready = new WeakSet();

export class DocsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function resolveSiteOrigin(env = process.env) {
  const raw = String(env.APP_ORIGIN || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(raw) ? raw : DEFAULT_SITE_ORIGIN;
}

export function ensureDocsSchema(d) {
  if (ready.has(d)) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS doc_visibility (
      doc_id TEXT PRIMARY KEY,
      visibility TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  ready.add(d);
}

export function buildDocModules(origin) {
  return [
    {
      id: 'overview',
      defaultVisibility: 'public',
      zhTitle: '1. 系統連線、登入與帳號申請',
      enTitle: '1. Connecting, Login & Account Registration',
      zhSummary: '正式網址、HTTPS 登入方式、註冊審核流程與個人時區／語系設定。',
      enSummary: 'Official URL, HTTPS access, registration review workflow, and timezone/language settings.',
      zhBody: `### 正式連線網址
本平台目前正式對外網址為：
- **網站與 API 位址**：\`${origin}\`

> **網址變更時要在哪裡修改？**
> 1. VMware 主機設定：編輯 \`~/aslung-local-server/.env.ubuntu\` 中的 \`APP_ORIGIN=https://<新網域>\`，再執行 \`bash scripts/deploy_ubuntu.sh <新網域>\`（會自動更新 Nginx 設定與容器環境，並檢查 \`/etc/ssl/aslung/\` 憑證）。
> 2. 說明文件與範例：本頁面會自動讀取伺服器設定的 \`APP_ORIGIN\`；若需調整預設值或靜態檔，可更新程式碼中的 \`lib/docs-catalog.mjs\` 與 \`docs/\`、\`public/docs/\`。

### 帳號註冊與登入
1. 於登入頁（\`${origin}/login\`）點擊「註冊帳號」，填寫姓名、Email、登入名稱、密碼與所屬研究團隊／計畫資訊。
2. 至信箱收取驗證信並於 24 小時內完成 Email 驗證。
3. 等待管理員於「會員管理」審核開通；開通後即可登入，但設備或資料存取仍須依「資料授權」設定為準。
4. 登入後可在左下角個人資訊區修改密碼、維護合作資料，或設定設備斷線通知收信偏好；右上角可調整介面字體大小、中／英文語系與顯示時區（預設 \`Asia/Taipei\`，匯出資料時間戳記預設為 UTC）。`,
      enBody: `### Official Service URL
The official HTTPS endpoint for this platform is:
- **Website & API Base URL**: \`${origin}\`

> **Where to update if the domain changes?**
> 1. VMware host configuration: update \`APP_ORIGIN=https://<new-domain>\` in \`~/aslung-local-server/.env.ubuntu\` and run \`bash scripts/deploy_ubuntu.sh <new-domain>\` (updates Nginx \`server_name\`, verifies TLS certificates in \`/etc/ssl/aslung/\`, and restarts containers).
> 2. Documentation: this guide dynamically reads \`APP_ORIGIN\`. Default fallback and static files are in \`lib/docs-catalog.mjs\`, \`docs/\`, and \`public/docs/\`.

### Registration & Login
1. On the login page (\`${origin}/login\`), submit your registration with name, Email, username, password, and team/project information.
2. Verify your Email address within 24 hours.
3. Wait for administrator approval. Approval activates login, while device/data access is governed separately by data grants.
4. Use the top bar to switch language, font size, and timezone (exported timestamps remain UTC unless noted).`,
    },
    {
      id: 'realtime',
      defaultVisibility: 'members',
      zhTitle: '2. 即時線上狀態',
      enTitle: '2. Realtime Device Status',
      zhSummary: '檢視授權設備的最新回報時間、線上／斷線判定、所在位置與各感測器數值。',
      enSummary: 'Monitor latest measurement timestamp, online/offline status, deployment location, and sensor values.',
      zhBody: `### 即時監控說明
1. 本頁面直接從 **VMware 本機資料庫（\`aslung_candidate\`）** 讀取每台設備的最新一筆量測紀錄（已由背景同步服務每 30 秒與來源資料保持同步）。
2. 系統依「會員資料授權」與「維護人員列管」過濾顯示設備；未部署且超過一年未回報的設備預設隱藏。
3. **線上狀態判定**：最新回報時間距離現在超過 **60 分鐘** 顯示「已斷線」，其餘為「連線中」。
4. 右上角可調整自動更新頻率（或暫停自動更新），亦可依 ASLUNG ID 或位置編號（Lab ID）即時搜尋。
5. 管理員額外可透過「探索未建檔設備」尋找近期有回報但尚未建立至設備清冊的 ID，並一鍵補登。`,
      enBody: `### Realtime Monitoring
1. Data is queried directly from the **local VMware database (\`aslung_candidate\`)**, continuously updated by the incremental sync worker.
2. Only authorized or maintained devices are displayed; undeployed devices inactive for over a year are hidden by default.
3. **Status threshold**: devices without reports in the last **60 minutes** are marked offline.
4. Adjust auto-refresh intervals or filter by ASLUNG ID / Lab ID from the toolbar.`,
    },
    {
      id: 'data-query',
      defaultVisibility: 'members',
      zhTitle: '3. 量測資料查詢與批次匯出',
      enTitle: '3. Measurement Query & Batch Export',
      zhSummary: '依設備／追蹤區段、時間範圍與校正模式查詢資料，並下載 CSV 或 JSON ZIP 壓縮檔。',
      enSummary: 'Query measurements by device/segment, time range, and calibration mode; export CSV or JSON ZIP.',
      zhBody: `### 查詢與下載流程
1. 在「**資料查詢**」選擇一台或多台設備（支援依實驗室／地點追蹤區段選擇），設定開始與結束時間（依右上角所選時區輸入）。
2. 選擇「資料校正」模式後點擊「查詢資料」；若一次選取多台設備，系統將改為「打包下載 CSV (ZIP)」。
3. 單台查詢結果可用表格與 JSON 預覽檢視，並點擊 **CSV ZIP** 或 **JSON ZIP** 下載完整區間資料（系統會自動合併所有分頁）。
4. **時間欄位與時區轉換**：匯出的 CSV 第一欄固定為 \`timestamp\`（一律為 **UTC+0**）。可在查詢區選擇「時間轉換時區」（預設為瀏覽器預設時區，或切換為右上角設定時區／僅 UTC+0）；啟用轉換後，第二欄會附上 \`timestamp_local\`（含時區偏移），且第一欄 UTC+0 仍會完整保留。
5. 完整欄位意義（含校正後 \`*_clean\`、\`*_calibrated\`、\`*_final\` 與品質旗標）可點擊查詢區右上角「**欄位資料說明**」（支援中／英文與列印 PDF）。
6. 注意：\`viewer\`（唯讀瀏覽者）可線上查詢但不可下載匯出檔案；空白或 \`null\` 代表缺測，並非數值 \`0\`。`,
      enBody: `### Query & Export Workflow
1. Select one or more devices/tracking segments in **Data Query**, then set start/end timestamps using your active timezone.
2. Choose a calibration mode and run the query (multi-device selection triggers batch ZIP export).
3. Use **CSV ZIP** or **JSON ZIP** to download the complete merged range across all pages.
4. **Timestamp & Timezone Conversion**: CSV exports always place \`timestamp\` (**UTC+0**) in the first column. When timezone conversion is enabled (browser default or header timezone), \`timestamp_local\` is added as the second column while preserving UTC+0.
5. Note: \`viewer\` accounts can preview queries online without export download permissions; blank/\`null\` indicates missing data, not zero.`,
    },
    {
      id: 'calibration',
      defaultVisibility: 'members',
      zhTitle: '4. 資料校正模式說明',
      enTitle: '4. Calibration Modes',
      zhSummary: '原始值、即時係數計算、個人校正參數、歷史原始封存與六項清理校正成果說明。',
      enSummary: 'Original values, live coefficient calculation, personal calibration, archived raw data, and 6-rule processed results.',
      zhBody: `### 五種資料校正模式
- **原始值** (\`raw\`)：直接回傳設備的原始量測欄位。
- **原始值＋即時計算係數** (\`both\`)：保留原始值，並依「校正管理」的 Google 試算表係數計算 \`*_calibrated\` 與 \`NO_FACTOR\` 狀態；等於分段點採第二段，負值保留不歸零。
- **原始值＋我的校正參數** (\`personal\`)：套用會員在「我的設備與校正」設定的專屬參數。
- **歷史原始封存** (\`archived\`)：讀取已封存的歷史原始量測資料，不重新計算。
- **已完成清理與校正（六項規則）** (\`processed\`)：直接讀取背景已完成清理與校正的最終成果（\`*_final\`）；若區間尚未完成會提示缺漏，不會回退成原始值。`,
      enBody: `### Five Calibration Modes
- **Original** (\`raw\`): raw sensor measurements.
- **Original + Coefficients** (\`both\`): adds \`*_calibrated\` values using active calibration sheets.
- **Personal Calibration** (\`personal\`): uses member-configured private calibration coefficients.
- **Archived Originals** (\`archived\`): reads archived historical raw measurements without recalculating.
- **Completed Cleaning + Calibration** (\`processed\`): reads pre-computed 6-rule results (\`*_final\`).`,
    },
    {
      id: 'devices-maintenance',
      defaultVisibility: 'members',
      zhTitle: '5. 設備管理、部署追蹤與維修保養',
      enTitle: '5. Device Inventory, Tracking & Maintenance',
      zhSummary: 'ASLUNG ID 清冊、Lab ID 地點庫、設備位置移動歷史、負責人關聯與維修保養單。',
      enSummary: 'Device registry, Lab IDs, deployment location history, maintainers, and maintenance work orders.',
      zhBody: `### 功能重點
- **ASLUNG ID 管理**：集中管理設備型號、狀態（使用中／待命／維修中）、QR Code 與批次匯入。
- **設備追蹤與地點庫（Lab ID）**：記錄設備於各實驗室／國內外站點的起訖時間，查詢資料時可依特定部署區段（Segment）精準授權。
- **維護人員名單**：設定儀器負責人與 Email，支援與 Google 試算表同步。
- **維修保養**：建立維修單（待處理 → 處理中 → 待驗收 → 已完成）並留存歷程；設備有未結案維修單時不可直接改為待命或部署。`,
      enBody: `### Key Modules
- **Devices**: manage ASLUNG IDs, operational status, QR codes, and batch CSV/Google Sheet imports.
- **Device Tracking & Labs**: track historical deployment intervals at each Lab ID for segment-level data permissions.
- **Maintainers & Maintenance**: manage maintainer contacts and track repair/calibration orders from creation to completion.`,
    },
    {
      id: 'garmin',
      defaultVisibility: 'members',
      zhTitle: '6. Garmin 手錶資料同步與 CSV 匯出',
      enTitle: '6. Garmin Watch Sync & CSV Export',
      zhSummary: 'Personal API Key 綁定、自動切月排程、手動批次同步、紀錄刪除與表格式 CSV 下載。',
      enSummary: 'Personal API Key encryption, automatic monthly range splitting, batch sync, deletion, and CSV export.',
      zhBody: `### 使用步驟
1. **新增連線**：輸入連線名稱、手錶識別／研究編號、Garmin Connect Personal API Key 與區域（全球／中國），金鑰會以帳號綁定方式加密保存於伺服器。
2. **排程同步（支援自動依月切割）**：
   - 選擇開始／結束日期與資料類型（或全部 28 個端點）。
   - 若期間超過 Garmin API 單批 31 天上限，系統會**自動以日曆月為單位分段切割**（最長支援單次 5 年），由背景 worker 逐項抓取。
   - 亦可在「手動批次同步」一次勾選多筆帳號同步。
3. **查詢、預覽與 CSV 下載**：
   - 點擊「查詢已匯入資料」後，可於網頁上「預覽表格」、單筆「下載 CSV 表格」，或一鍵「**下載查詢結果 CSV**」。
   - 下載之 CSV（UTF-8 BOM 編碼，Excel 可直接開啟）每一列皆自動包含 **連線名稱（\`connection_name\`）** 與 **手錶識別（\`watch_id\`）** 等欄位，不提供原始 JSON 檔下載。
4. **刪除同步紀錄與工作**：
   - 單筆資料或查詢期間內資料可直接刪除；「最近 100 個同步工作」亦支援單筆刪除或一鍵清除已結束／非執行中的工作紀錄。`,
      enBody: `### Workflow
1. **Connect**: save connection name, watch ID, region, and Personal API Key (encrypted at rest).
2. **Schedule Sync (Auto Monthly Split)**: date ranges over 31 days are automatically split by calendar month (up to 5 years per schedule) and processed by the background worker.
3. **Preview & CSV Export**: preview data in tables and export UTF-8 BOM CSV files (each row includes \`connection_name\`, \`watch_id\`, endpoint metadata, and flattened values; raw JSON downloads are disabled).
4. **Delete**: remove individual records, queried date ranges, or finished job logs.`,
    },
    {
      id: 'hobo',
      defaultVisibility: 'admin',
      zhTitle: '7. LI-COR / HOBO 感測器同步與查詢',
      enTitle: '7. LI-COR / HOBO Sensor Sync & Query',
      zhSummary: 'HOBO Logger 序號設定、自動與手動歷史匯入、本機資料搜尋與清除。',
      enSummary: 'Logger serial setup, scheduled/manual imports, local search, and cleanup.',
      zhBody: `### 功能說明（預設僅管理員）
1. 至 LI-COR 平台取得 Logger Serial Number 與 API Token 後於本頁建檔。
2. 可設定定期自動同步或手動指定起訖日期匯入；長區間會依臺灣月份自動分段並斷點續傳。
3. 匯入後資料保存於 VMware 本機 SQLite（\`HOBO_STORAGE=local\`），可依設備、時間、感測器種類篩選查詢或下載 CSV，亦可依設備日預覽並輸入 \`DELETE\` 清除本機資料。`,
      enBody: `### Overview (Admin by default)
1. Configure Logger Serial Numbers and API credentials.
2. Run scheduled or manual imports (long ranges split by Taiwan calendar month with resume support).
3. Query local SQLite observations, export CSV, or preview/delete by device-day.`,
    },
    {
      id: 'alerts-files',
      defaultVisibility: 'members',
      zhTitle: '8. 設備斷線通知與檔案專區',
      enTitle: '8. Disconnection Alerts & Shared Files',
      zhSummary: '定時斷線偵測門檻、SMTP 通知信與回復通知、資料夾與群組檔案授權管理。',
      enSummary: 'Offline threshold checks, SMTP alert/recovery emails, and folder/group file sharing.',
      zhBody: `### 設備斷線通知
- 管理員可設定斷線門檻（例如超過 60 分鐘未回報）與定時檢查週期；系統自動比對「設備追蹤」與「維護人員名單」，寄送告警信與恢復正常通知信。
- 會員可在個人設定選擇是否接收告警通知信。

### 檔案專區
- 支援建立資料夾與會員群組，分別授予「檢視」、「下載」、「管理」或「授權」權限，並可設定有效期間。`,
      enBody: `### Disconnection Alerts
- Configure offline thresholds and check intervals to notify assigned maintainers via SMTP, with optional recovery alerts.

### File Sharing
- Organize folders and member groups with granular view, download, manage, and grant permissions plus validity windows.`,
    },
    {
      id: 'api-integration',
      defaultVisibility: 'members',
      zhTitle: '9. API Token 與程式串接指南',
      enTitle: '9. API Token & Programmatic Integration',
      zhSummary: '產生個人 API Token、使用 Bearer Token 呼叫 /api/data、分頁與 ZIP 下載範例。',
      enSummary: 'Generate personal API tokens, authenticate /api/data calls, paginate, and download ZIPs.',
      zhBody: `### 驗證與 Base URL
- **正式 Base URL**：\`${origin}\`
- 登入後於「**資料串接**」建立個人 API Token，外部程式於 Header 帶入：
  \`\`\`http
  Authorization: Bearer <YOUR_TOKEN>
  \`\`\`
- Token 權限與帳號本身完全相同（不會擴大設備或時間授權；\`viewer\` 不可下載）。

### 主要端點：\`GET ${origin}/api/data\`
- 常用參數：\`aslung_id\`、\`start\`（ISO 8601 UTC）、\`end\`、\`calibration\`（\`raw\` / \`both\` / \`processed\` / \`archived\`）、\`cursor\`、\`segment_id\`。
- **完整匯出下載**：加上 \`download=1&format=csv\`（或 \`json\`）會回傳 ZIP 壓縮檔，請以二進位寫檔或解壓縮，勿直接將回應當作純 JSON 解析。

### Python 範例
\`\`\`python
import requests

BASE = "${origin}"
TOKEN = "YOUR_TOKEN"
resp = requests.get(
    f"{BASE}/api/data",
    headers={"Authorization": f"Bearer {TOKEN}"},
    params={
        "aslung_id": "AL-0001",
        "start": "2026-12-01T00:00:00Z",
        "end": "2026-12-01T23:59:59Z",
        "calibration": "raw",
    },
    timeout=30,
)
resp.raise_for_status()
print(resp.json())
\`\`\``,
      enBody: `### Authentication & Base URL
- **Base URL**: \`${origin}\`
- Generate a personal token under **Data Integration** and pass:
  \`\`\`http
  Authorization: Bearer <YOUR_TOKEN>
  \`\`\`
- A token never elevates role, device, or date-range grants.

### Main Endpoint: \`GET ${origin}/api/data\`
- Parameters: \`aslung_id\`, \`start\` (ISO UTC), \`end\`, \`calibration\` (\`raw\` / \`both\` / \`processed\` / \`archived\`), \`cursor\`, \`segment_id\`.
- Add \`download=1&format=csv\` (or \`json\`) to download a merged ZIP archive.`,
    },
    {
      id: 'admin-ops',
      defaultVisibility: 'admin',
      zhTitle: '10. 系統維運：EC2 增量同步、NAS 備份與 WAF 防護',
      enTitle: '10. Admin Operations: EC2 Sync, NAS Backup & WAF',
      zhSummary: 'VMware 候選資料庫同步監控、QNAP NAS 排程備份與 ModSecurity WAF 防護管理。',
      enSummary: 'VMware candidate MySQL incremental sync, QNAP NAS offsite backup, and ModSecurity WAF controls.',
      zhBody: `### EC2 增量同步狀態（\`/#candidate-sync\`）
- VMware 本機的 \`aslung_candidate\` 透過背景容器 \`aslung-mysql-candidate-sync\` 每 30 秒輪詢 EC2（\`rcec_lung.rawdata\`），以主鍵水位與重疊檢查追補新增資料，並於網頁即時顯示水位、延遲與最近 20 輪紀錄。

### QNAP NAS 異地備份（\`/#nas-backup\`）
- 網頁可設定每日備份時間（臺灣時間）、保留天數與模式（本機暫存等 QNAP HBS 3 拉取，或 SSH \`rsync\` 主動推送）。
- 每次備份皆包含：SQLite 一致性熱備份（\`.sqlite.gz\`）、設定與金鑰打包、\`aslung_candidate\` MySQL 增量匯出（\`.sql.gz\`）與本機封存檔案。

### WAF 偵測紀錄與代理設定（\`/#waf\`）
- 前置 Nginx 轉送請求至 Docker WAF 容器（對端為 \`172.18.0.1\`），\`.env.ubuntu\` 須設定 \`WAF_TRUSTED_PROXY_CIDRS=172.18.0.1/32\` 方可顯示真實訪客來源 IP。
- 管理員可於 WAF 頁面切換 \`On\`（阻擋）／\`DetectionOnly\`（僅觀察）模式並查詢稽核事件。`,
      enBody: `### EC2 Incremental Sync (\`/#candidate-sync\`)
- \`aslung-mysql-candidate-sync\` polls EC2 every 30s and upserts new \`rawdata\` rows into local \`aslung_candidate\` with overlap verification.

### QNAP NAS Offsite Backup (\`/#nas-backup\`)
- Configure daily schedule, retention days, local staging or SSH \`rsync\` push from the web UI. Backups include consistent SQLite snapshots, config/keys, MySQL incremental dumps, and local archives.

### WAF Protection (\`/#waf\`)
- Keep \`WAF_TRUSTED_PROXY_CIDRS=172.18.0.1/32\` in \`.env.ubuntu\` so ModSecurity verifies \`X-Forwarded-For\` from host Nginx and displays real client IPs.`,
    },
  ];
}

export function getDocsGuide(d, role, env = process.env) {
  ensureDocsSchema(d);
  const origin = resolveSiteOrigin(env);
  const modules = buildDocModules(origin);
  const savedRows = d.prepare('SELECT doc_id, visibility, updated_at FROM doc_visibility').all();
  const savedMap = new Map(savedRows.map((r) => [r.doc_id, r]));
  const isAdmin = role === 'admin';
  const isSignedIn = Boolean(role && role !== 'guest');

  const items = [];
  for (const mod of modules) {
    const saved = savedMap.get(mod.id);
    const visibility = saved && VALID_VISIBILITIES.has(saved.visibility) ? saved.visibility : mod.defaultVisibility;
    const readable =
      isAdmin ||
      visibility === 'public' ||
      (visibility === 'members' && isSignedIn);
    if (!readable) continue;
    items.push({
      id: mod.id,
      visibility,
      updated_at: saved?.updated_at || '',
      zhTitle: mod.zhTitle,
      enTitle: mod.enTitle,
      zhSummary: mod.zhSummary,
      enSummary: mod.enSummary,
      zhBody: mod.zhBody,
      enBody: mod.enBody,
    });
  }
  return {siteOrigin: origin, isAdmin, items};
}

export function setDocVisibility(d, p) {
  ensureDocsSchema(d);
  const origin = resolveSiteOrigin();
  const validIds = new Set(buildDocModules(origin).map((m) => m.id));
  const visibility = String(p.visibility || '');
  if (!VALID_VISIBILITIES.has(visibility)) {
    throw new DocsError(400, '閱讀權限設定不正確。');
  }
  const now = new Date().toISOString();
  if (p.all === true) {
    const stmt = d.prepare(
      'INSERT INTO doc_visibility (doc_id, visibility, updated_at) VALUES (?, ?, ?) ON CONFLICT(doc_id) DO UPDATE SET visibility=excluded.visibility, updated_at=excluded.updated_at',
    );
    for (const id of validIds) {
      stmt.run(id, visibility, now);
    }
    return {ok: true, updated: validIds.size, visibility};
  }
  const docId = String(p.doc_id || '');
  if (!validIds.has(docId)) {
    throw new DocsError(404, '找不到指定的功能說明項目。');
  }
  d.prepare(
    'INSERT INTO doc_visibility (doc_id, visibility, updated_at) VALUES (?, ?, ?) ON CONFLICT(doc_id) DO UPDATE SET visibility=excluded.visibility, updated_at=excluded.updated_at',
  ).run(docId, visibility, now);
  return {ok: true, doc_id: docId, visibility};
}
