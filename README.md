# 關西冒險者手札 KANSAI QUEST 2026

2026 年 12 月 24 日至 27 日的關西四日團員行程。此版以提供的 V1.6 原始 HTML 為基礎，移除私人住宿與集合細節。

正式網站：https://kansai-quest-2026.onrender.com/

## 本機預覽

在專案根目錄執行 `python3 -m http.server 3000`，開啟 `http://localhost:3000/`。網站由 `index.html` 和附錄的清單圖片提供，不需安裝套件或編譯。

## 正式部署

在 Render 建立 Static Site，連接此 repo 的 `main` 分支。Root Directory 留空，Build Command 可使用 `true`，Publish Directory 使用 `.`，Auto-Deploy 選 On Commit。透過 Render 提供的 HTTPS 網址分享。靜態站可使用免費額度，流量與建置超額計費取決於工作區方案。若改用 GitHub Pages，從 `main` 的 `/(root)` 發佈。

## 維護

編輯 `index.html`，更新頁尾版本號。核對時刻、預約狀態、頁內章節及外部連結後提交至 `main`。Git 歷史及網站均為公開資料，私人預約與管理資料請留在獨立來源。`noindex` 只供搜尋引擎辨識，網站仍可透過網址公開存取。

## 網站安全設定

公開頁透過 HTTPS 提供閱讀。頁面設定 no-referrer，點往外部站點時不送出旅遊網站來源網址。Content-Security-Policy 只允許雜湊指定的 CSS 與同站圖片，停用腳本、其他外部資源和表單送出。更新內嵌 CSS 後，需以 UTF-8 計算 style 標籤內文的 SHA-256，並更新 CSP 中的 Base64 雜湊。Render 安全標頭可視需要在靜態站的 Headers 設定中維護。
