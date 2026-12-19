# 會員自行註冊與審核

- 中文註冊：`/register`；英文註冊：`/register?lang=en`。
- 姓名、Email、登入帳號、密碼、國家／地區、機構／團隊、計畫名稱及簡述為必填；申請資料範圍為選填。
- 國家以 ISO 兩碼儲存，選單支援中英文國名及代碼搜尋。計畫簡述、資料範圍各最多 1,000 字。
- 註冊帳號一律為停用的一般會員。流程為 `pending_email → pending_review → approved / rejected`。
- 驗證信有效期為 24 小時，驗證碼只以雜湊存入資料庫；驗證頁須按下確認，避免郵件掃描器直接核銷連結。重新寄送需原 Email 及密碼。
- 管理員在「會員管理 → 會員註冊申請」查看合作資料、審核及留下備註。核准只啟用帳號，不會新增設備、地點或檔案授權。
- 新註冊者的姓名不會自動匹配既有維護人員權限；維護權限須由管理員明確登記相同 Email。
- 會員登入後可在側邊欄「我的合作資料」補填資料；既有帳號不需重新註冊或驗證。

## 郵件設定

沿用「斷線告警監控 → 郵件設定」的 SMTP 主機、連接埠、帳密及寄件者。會員申請清單亦提供「設定郵件」入口。註冊郵件不受告警監控啟用／停用影響。

`APP_ORIGIN` 必須設定成使用者可連線的網站網址；正式環境使用 HTTPS。SMTP 使用 465 的 TLS 或其他連接埠的 STARTTLS，且驗證憑證。

未設定 SMTP 主機或寄件者時，註冊服務會明確提示未設定並拒絕建立申請。若郵件傳送失敗，已建立的申請仍維持停用，可於設定修復後重新寄送。審核通知寄送失敗不會撤銷已儲存的審核決定，管理員會看到通知。

## 資料庫

版本 14 新增 `member_profiles`、`email_verifications`、`registration_attempts`；啟動時自動升級，不改變既有帳號狀態與資料授權。合作資料及驗證紀錄會隨會員 Email 更新或刪除。

註冊、重新寄送及驗證均有限流；測試使用隔離資料庫與攔截郵件，避免寄出真實郵件。

## 拋棄式信箱政策

自助註冊會檢查 GitHub 開源網域黑名單。命中時，在建立會員與寄出驗證信之前提示改用可長期收信的 Email。重寄、兌換驗證連結和核准申請時都會重新檢查。重寄回覆沿用相同訊息，避免暴露帳號是否存在。既有已啟用會員的登入與密碼重設照常使用。

網站讀取與 SQLite 同層的 `disposable-email/`，也可用 `DISPOSABLE_EMAIL_DIR` 指定獨立目錄。首次啟動使用隨程式附上的快照。更新失敗時沿用有效快照。來源為 [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains)，初始快照記載上游 commit，授權文字保存在 `lib/disposable-email-data/LICENSE.txt`。

Ubuntu 部署會安裝每日更新排程。伺服器管理員可從 Ubuntu 執行以下指令查狀態，或為確定誤擋的網域新增、移除例外。理由與修改時間會保存在本機。允許例外只適用於指定的完整網域。

系統管理員可在「網站管理 → 拋棄式信箱紀錄」查看名單更新結果及攔截發生的階段。明細從新版啟用後開始累積，保留 90 天。攔截明細只保存時間、階段及名單版本。

~~~bash
compose=(sudo docker compose --env-file .env.ubuntu -f compose.yaml -f compose.ubuntu.yaml)
"${compose[@]}" exec -T app node scripts/disposable-email.mjs status
"${compose[@]}" exec -T app node scripts/disposable-email.mjs allow institution.example.org '確認為長期使用的機構信箱'
"${compose[@]}" exec -T app node scripts/disposable-email.mjs remove institution.example.org '已解除例外'
~~~
