# 關西冒險者手札 LINE 收件程式

兩個元件分別負責 LINE webhook 驗證與私人收件。網站本身不接收 LINE 訊息。

## 私人收件

1. 建立獨立的私人 Google 試算表、名為「LINE 投稿」的分頁，以及私人 Drive 資料夾。
2. 在 Apps Script 貼上 Inbox.gs。於專案設定的指令碼屬性存入 SHEET_ID、IMAGE_FOLDER_ID、INBOX_SECRET。收件密鑰可用密碼管理工具產生，與 LINE Channel Secret 分開。
3. 部署網頁應用程式，選擇以擁有者身分執行並允許任何人呼叫。呼叫端仍必須提供 INBOX_SECRET 才能寫入。保留 /exec 網址。

## LINE webhook

使用 Node 22 至 24，先執行 \`npm ci --ignore-scripts\`，再執行 \`npm start\`。Render 免費 Web Service 可用 Node Runtime，Build Command 建議為 \`npm ci --ignore-scripts\`，Start Command 為 \`npm start\`。既有服務若使用 \`true\` 作為建置指令，只有需要圖片文字辨識且套件尚未安裝時才補裝依賴。免費服務可能休眠。於服務的環境變數存入 LINE_CHANNEL_SECRET、LINE_ACCESS_TOKEN、INBOX_URL 和 INBOX_SECRET。

1. 在 LINE Developers 開啟 Messaging API 頻道，將服務的 /line/webhook HTTPS URL 設為 Webhook URL，驗證後啟用 Webhook。建議開啟 Webhook redelivery。
2. 啟用允許機器人加入群組，再邀請官方帳號進入旅遊群組。若還不知道群組 ID，先設定一組高強度隨機 LINE_SETUP_CODE，在指定群組傳「#綁定 設定的代碼」，從部署日誌取得 LINE_GROUP_ID。設定 LINE_GROUP_ID 後移除 LINE_SETUP_CODE。程式以群組 ID 限制收件。
3. 在群組內使用 LINE 的 @ 功能提及機器人，並在同則訊息貼上景點名稱或網址。也可使用 #查景點。圖片請先引用原圖再提及機器人。查詢只回覆資訊，一律不寫入試算表或 Drive。若要直接加入景點清單，在訊息開頭使用 #景點推薦，可同時 @機器人。圖片支援 JPEG、PNG、WebP、GIF，上限 5 MiB。

Google 試算表與 Drive 資料夾維持私人權限。指定群組中的明確投稿直接進入景點清單。原始群組文字及圖片只留在私人收件處。

## 測試版景點分析

只處理指定測試群組中的主動投稿。圖片先在服務內以 OCR 辨識文字，再與內建的關西景點資料比對。明確以 #景點推薦 投稿時，辨識結果和原始投稿才寫入私人收件表，原圖寫入私人 Drive。LINE 個別回覆辨識結果或需要補充的資料。

瀏覽 /demo 可試用資料辨識、候選選擇與 HTML 景點卡。展示頁的投稿直接更新當前頁面的展示清單。遇到未辨識的景點，會標記為待補資料。正式旅遊網站目前不會同步這份清單。

綁定群組時，機器人會回覆投稿用法。在已綁定的群組單獨傳「#」、傳「#使用方式」，或 @機器人並問「怎麼用」，可重新查看說明。這類使用說明請求不會寫入私人收件表。

收件端會驗證 LINE 簽章，僅處理已綁定群組。每分鐘最多處理每人 6 次投稿或使用說明觸發、每群 24 次。計數保存在記憶體內，重新部署會重設。機器人沒有讀取私人試算表或圖片資料夾的公開端點。

在已綁定的群組傳「#手札」或「#網站」（「#旅遊網站」仍可用），也可 @機器人並說「開啟旅遊網站」，會收到正式四日行程的可點擊網址。此指令不會寫入私人收件表。

## AI 問答（預設關閉）

先用新版 Inbox.gs 更新 Apps Script 的現有網頁應用程式部署，以原本的「執行身分」和「誰可以存取」設定發佈新版本。程式使用指令碼屬性在同一把鎖內預留額度。每天最多 30 次，以台灣日期計算，整個收件服務累計最多 150 次。服務重啟不會重設；同一 LINE 事件重送時不重複發出模型請求。無法確認額度時停止呼叫模型。

在 Render 的 LINE 收件服務設定 AI_ENABLED=true 和 AI_PROVIDER，再設定對應的金鑰。

- AI_PROVIDER=openrouter 使用 OPENROUTER_API_KEY。預設 google/gemma-4-26b-a4b-it:free，也可選 google/gemma-4-31b-it:free。只允許這兩個免費模型、零單價及拒絕資料蒐集的端點。無符合端點或遇到額度限制時，直接回退手札查詢。
- AI_PROVIDER=gemini 使用 GEMINI_API_KEY（Google AI Studio 免費層），預設 gemini-3.5-flash-lite，可用 GEMINI_MODEL 修改。免費層資料可能被 Google 用於改善產品，只送問題與公開手札資料。AI_DAILY_LIMIT 為本地每日上限（預設 300）。
- AI_PROVIDER=openai 使用 OPENAI_API_KEY，預設 gpt-4.1-mini，可用 OPENAI_MODEL 修改。此選項依用量計費。OPENAI_WEB_SEARCH=true 可額外允許每次最多一次搜尋。

每次最多輸出 320 tokens，回覆預設約 200 個中文字，先給結論，最多三個補充點。程式只送當次查詢文字、團員明確引用的圖片，以及回答用的公開手札或 Threads 貼文預覽。群組 ID、LINE 憑證、投稿試算表和聊天紀錄不送給模型。#手札、#使用方式及 #景點推薦仍走原有程式。
