# CSP 修正與 WAF 部署

## 本次 CSP 修正

`proxy.ts` 為每個頁面請求產生 32 bytes 隨機 nonce，覆寫客戶端傳入的 CSP 與 `x-nonce`，並把一致的 CSP 傳給 Next.js 與瀏覽器。`app/layout.tsx` 讀取 request headers，使頁面動態產生，且替自訂的 translation-dom-compat Script 加上 nonce。正式環境的 script-src 不允許 unsafe-inline 或 unsafe-eval，並以 script-src-attr 禁止 onclick 等內嵌事件。

`lib/csp.mjs` 定義頁面、非頁面、說明文件三種政策。富文字與圖表元件使用 inline styles，因此 style-src 暫保留 unsafe-inline；這不會開放 inline JavaScript。開發模式額外允許 unsafe-eval 與 WebSocket，正式模式不允許。瀏覽器圖片只開放同源、data、blob；Google 試算表、LI-COR 等下載是伺服器執行，無須加入瀏覽器來源白名單。

文件可由同源 iframe 讀取，以 `/docs/print.js` 綁定列印事件，不再使用 onclick。上傳檔案沿用 sandbox 與 MIME 限制，文件權限沿用原設定。

Nonce HTML／RSC 必須保持 private/no-store，CDN、Nginx 與其他代理不得另設共享 HTML 快取或固定 CSP 蓋掉應用標頭。靜態 JS/CSS 可維持既有資產快取。此策略使原本可靜態產生的登入等頁面改成動態回應；共用量測快取與背景排程不受影響。

## 上線與驗證

這是程式變更，沒有新增資料庫結構或遷移。必須重新 build 並部署 app，單純重啟舊映像不會生效；沿用專案原有部署與備份流程。部署後在外部網路檢查首頁與登入頁：

```sh
curl -sS -D - -o /dev/null https://data.lunglab.rcec.sinica.edu.tw/
curl -sS -D - -o /dev/null https://data.lunglab.rcec.sinica.edu.tw/login
```

確認實際回應有 script-src、nonce、strict-dynamic，正式環境沒有 script unsafe-inline/unsafe-eval；兩次獨立請求的 nonce 不同。檢查瀏覽器 Console 的 CSP 訊息、登入、切換頁面、中英文文章編輯／圖片、檔案下載及說明文件 iframe／列印。若 Nginx/ALB/CDN 另外設定 CSP，應移除衝突覆寫，不能以寬鬆第二份 CSP 修補；多份 CSP 會同時限制執行。

本機驗證：`pnpm build`、`node --test tests/csp.test.mjs`、`node tests/csp-http.mjs`、`node tests/public-home-http.mjs`。HTTP 測試使用獨立暫存 SQLite；不連正式 MySQL、S3 或 SMTP。

## WAF 架構選擇

已另提供免 ALB 的 ModSecurity＋OWASP CRS，預設觀察並可切換阻擋模式，部署在現有 EC2，見 [自架 WAF 部署與驗證](ModSecurity-WAF-Deployment.md)。下方保留 AWS WAF＋ALB 的替代方案，並非本版自架 WAF 必要步驟。

先向機構網管確認網域是否已有院內 WAF，以及公開 DNS 實際經過哪些代理。掃描「未偵測到」不能單獨證明完全沒有防護，需以關聯設定與日誌證明。

若 EC2 前已有 Application Load Balancer（ALB），把 AWS WAF Web ACL 關聯到既有 ALB。若目前為公開 EC2 → Nginx → app，建議新增 ALB + AWS WAF：

```text
訪客 → HTTPS / ALB（關聯 AWS WAF）→ EC2 / Nginx → 127.0.0.1:3000
```

AWS WAF 不能直接關聯一般 EC2 instance；也可選 CloudFront + WAF，但此專案含需授權的 API、檔案與長時間匯出，使用 CloudFront 需另行評估逾時、Cookie、Authorization、查詢字串與快取政策，不能直接啟用通用網站快取。新增 ALB、WAF、日誌會增加 AWS 費用；本次沒有建立付費資源。

## AWS WAF + ALB 操作步驟

1. **準備入口。** 在 EC2 相同 Region 建立 internet-facing ALB，選至少兩個可用區的子網路。用 ACM 取得此網域憑證並完成 DNS 驗證；Regional ALB 使用同 Region 的憑證。HTTPS 443 listener 轉送 EC2 的 Nginx target group；HTTP 80 listener 重新導向 HTTPS。
2. **確認目標健康。** 以 `/api/health` 作健康檢查，確認 Nginx 可接受 ALB 健康檢查的 Host 並回 200，避免落入預設站台或重新導向。這個 health endpoint 不表示 MySQL、S3 與 LI-COR 都健康。先透過受控測試 DNS／測試入口驗證；網站 `APP_ORIGIN` 維持核准的正式 HTTPS 網域。
3. **建立 Web ACL。** 在 AWS WAF 主控台建立 Regional Web ACL，Region 與 ALB 一致，關聯 ALB；預設動作 Allow。不要把一般 EC2 security group 當作 WAF。
4. **加入規則。** 先加入 `AWSManagedRulesCommonRuleSet`、`AWSManagedRulesKnownBadInputsRuleSet`、`AWSManagedRulesSQLiRuleSet`，視需求加 IP reputation。加入限定登入與忘記密碼端點的 rate-based 規則；觀察機構共用 NAT 的流量後決定門檻，避免把同 IP 的多位會員一併阻擋。不要對研究 API 一律要求 CAPTCHA／Challenge，外部 Python／R 程式無法完成瀏覽器互動。
5. **先 Count 再 Block。** 測試期間把相關規則逐條 override 為 Count（不是只改最外層規則群組結果）。觀察完整日常使用週期與日誌，測試大篇文章、圖片／CSV 上傳、批量授權與匯出後，逐條轉成原有 Block 動作。CommonRuleSet 的 `SizeRestrictions_BODY` 會比對超過 8 KB 的 body，此網站正常請求可能超過；XSS/SQLi 規則也可能誤判文章／JSON。針對實際命中規則做精確調整，不要將整個 `/api/*` Allow 略過其餘檢查。依目前 AWS 文件，ALB body 檢查預設前 8 KB，可於支援的關聯設定提高到 64 KB（可能增加費用）；仍不等於完整掃描大型上傳，需設定 oversize handling，並保留後端完整 body 大小、格式與權限檢查。
6. **啟用可追蹤的日誌。** 設定 WAF logging 與 CloudWatch 指標／告警、保留期限和存取權限。遮蔽 Authorization、Cookie、X-API-Key 及含密碼／分享 Token 的敏感欄位；抽樣請求另有隱私設定，不能假設 logging redaction 會自動涵蓋 sampled requests。避免保存完整敏感 query string；不要把 SMTP／LI-COR Token 放入測試攻擊內容。
7. **設定代理信任。** ALB 終止 HTTPS 時，ALB → Nginx 可能是 HTTP，現有範例的 `$scheme` 會變成 http；部署前須正確傳遞可信 ALB 的 X-Forwarded-Proto 與 Host。用限定 ALB 來源的 Nginx real-IP 設定取得真正客戶 IP，再覆寫送給 app 的 X-Forwarded-For；不能直接取客戶可自填的第一個 IP。只有可信代理鏈與來源封鎖已完成，才設 `TRUST_PROXY_HEADERS=1`，並驗證稽核與限流顯示正確 IP。
8. **切 DNS 並封鎖繞路。** 將正式網域指向 ALB（由網管操作 CNAME，或 Route 53 Alias）。確認新入口健康後，EC2 的服務埠只允許 ALB security group，移除原本全網可直接連 EC2 80/443 的規則；Docker 3000 維持 localhost，SSH 限管理來源或 SSM。涵蓋 IPv4／IPv6，避免透過舊 IP、其他 Host 或其他入口繞過 WAF。確認長時間匯出需要的 ALB idle timeout 與既有 Nginx timeout 相容。
9. **保留驗收證據。** 保存 Web ACL 與 ALB 關聯、啟用的 Block 規則、去識別化阻擋日誌、正常業務回歸結果，以及無法繞過來源的驗證，再請資安單位重掃。不要只靠偽裝 Server header 或 WAF 標示申請結案。

若發生誤擋，優先把命中規則暫轉 Count 並調整，保持流量經 WAF 入口，不要為恢復服務而開放 EC2 公網繞路。DNS 切換與 security group 變更前，由網管保存原設定及受控回復方案。

## 官方參考

- [Next.js CSP 與 nonce](https://nextjs.org/docs/app/guides/content-security-policy)
- [AWS WAF 支援的關聯資源與 Region](https://docs.aws.amazon.com/waf/latest/developerguide/how-aws-waf-works-resources.html)
- [AWS WAF 測試與 Count 模式](https://docs.aws.amazon.com/waf/latest/developerguide/web-acl-testing.html)
- [AWS CommonRuleSet 與 body 大小規則](https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-baseline.html)

- [AWS WAF body 檢查範圍](https://docs.aws.amazon.com/waf/latest/developerguide/web-acl-setting-body-inspection-limit.html)
- [AWS WAF 日誌與抽樣隱私](https://docs.aws.amazon.com/waf/latest/developerguide/logging.html)
