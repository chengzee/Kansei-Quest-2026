# 關西冒險者手札 LINE 收件程式

兩個元件分別負責 LINE webhook 驗證與私人收件。網站本身不接收 LINE 訊息。

## 私人收件

1. 建立獨立的私人 Google 試算表、名為「LINE 投稿」的分頁，以及私人 Drive 資料夾。
2. 在 Apps Script 貼上 Inbox.gs。於專案設定的指令碼屬性存入 SHEET_ID、IMAGE_FOLDER_ID、INBOX_SECRET。收件密鑰可用密碼管理工具產生，與 LINE Channel Secret 分開。
3. 部署網頁應用程式，選擇以擁有者身分執行並允許任何人呼叫。呼叫端仍必須提供 INBOX_SECRET 才能寫入。保留 /exec 網址。

## LINE webhook

使用 Node 22 或以上執行 npm start。Render 若採免費 Web Service，可使用 Node Runtime，Build Command 設為 true，Start Command 設為 npm start。免費服務可能休眠。於服務的環境變數存入 LINE_CHANNEL_SECRET、LINE_ACCESS_TOKEN、INBOX_URL 和 INBOX_SECRET。

1. 在 LINE Developers 開啟 Messaging API 頻道，將服務的 /line/webhook HTTPS URL 設為 Webhook URL，驗證後啟用 Webhook。建議開啟 Webhook redelivery。
2. 啟用允許機器人加入群組，再邀請官方帳號進入旅遊群組。若還不知道群組 ID，先設定一組高強度隨機 LINE_SETUP_CODE，在指定群組傳「#綁定 設定的代碼」，從部署日誌取得 LINE_GROUP_ID。設定 LINE_GROUP_ID 後移除 LINE_SETUP_CODE。程式以群組 ID 限制收件。
3. 群組中傳「#景點推薦 https://…」測試。若要收錄圖片，請用 LINE 的回覆功能引用該張圖片，再傳「#景點推薦」，可加上景點名稱。圖片支援 JPEG、PNG、WebP、GIF，上限 5 MiB。

Google 試算表與 Drive 資料夾維持私人權限。群組貼文先進私人收件處，公開網站的內容仍由主揪確認後更新。
