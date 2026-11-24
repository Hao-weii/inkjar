# Inkjar – 網頁轉 Markdown 與 Threads 收藏

Chrome 擴充功能（Manifest V3，純 JavaScript、免建置）。

- **網頁轉 Markdown**：Readability 擷取主文 → Turndown 轉 Markdown，圖片可下載到資料夾、保留網址或 Base64 嵌入。
- **Threads 貼文**（參考 PostVault）：貼文旁按鈕可下載全部／只下載媒體／複製 Markdown／收藏／複製乾淨連結；批次收集後打包 ZIP；下載過的按鈕變綠。
- **本地收藏庫**：IndexedDB 離線保存文字與圖片，可搜尋、篩選、標籤、筆記、匯出匯入。
- **存放位置**：下載資料夾（預設，可改子資料夾）、每次詢問（有圖片時自動打包成 ZIP），或指定一個資料夾（例如 Obsidian vault，從彈出視窗與收藏庫下載時直接寫入）。

## 安裝（開發者模式）

1. 打開 `chrome://extensions`，右上角開啟「開發人員模式」。
2. 按「載入未封裝項目」，選擇這個資料夾（有 `manifest.json` 的那層）。
3. 把 Inkjar 釘選到工具列。快捷鍵 `Alt+Shift+M` 開啟彈出視窗。

## 使用方式

| 想做的事 | 操作 |
| --- | --- |
| 把文章存成 .md | 工具列 Inkjar → 檢查預覽 → 下載 |
| 只存一段 | 先選取文字再開 Inkjar；或右鍵「將選取內容存成 Markdown」 |
| 存一則 Threads | 貼文操作列最右邊的下載圖示 → 下載全部 |
| 一次存很多則 Threads | 任一按鈕 → 開始批次收集 → 往下捲 → 打包下載 |
| 之後再看 | 「存入收藏庫」，在彈出視窗右上角開啟收藏庫 |

檔案預設存到 `下載/Inkjar/`。設定頁可以改存放位置、檔名格式（`{author}_{date}_{postId}` 等）與是否打包成 ZIP。介面設計規格見 `DESIGN.md`。

## 專案結構

```
manifest.json
background.js          service worker：擷取、組檔、下載、收藏庫、右鍵選單
offscreen/             建立 Blob URL 與 ZIP（service worker 不能建立 Blob URL）
content/clipper.js     注入一般網頁：Readability + Turndown
content/threads.js     Threads 貼文按鈕、選單、批次收集
popup/  options/  vault/   介面
shared/                共用工具、IndexedDB、指定資料夾寫入、樣式
fonts/                 Nunito 字標字型
icons/src/             圖示原始 SVG
lib/                   第三方程式庫（見 THIRD_PARTY_NOTICES.md）
tests/                 端到端測試（Playwright）
store/                 上架文案、權限說明、草稿截圖
```

## 測試

`tests/` 內是 Playwright 端到端測試：在 Chromium 實際載入擴充功能，用本機 HTTPS 伺服器模擬文章頁、Threads 頁與圖片 CDN，跑 92 項檢查（三種圖片模式、ZIP、選取範圍、渲染預覽與 XSS 防護、三種存放位置、Threads 下載／收藏／批次、收藏庫搜尋編輯匯出匯入、設定頁）。執行方式見 `tests/README.md`。

## 已知限制

- Threads 改版可能讓按鈕位置或文字擷取失效。選擇器已用真實 Threads 頁面驗證（2026/10），失效時按鈕會退到貼文底部，仍可使用。
- 部分 Threads 影片以串流（blob）播放，抓不到檔案時 Markdown 會附上原貼文連結。
- 被引用的貼文不會併入外層貼文的內容。
- 一般網頁的「Base64 嵌入」與收藏離線圖片，需要在設定頁授予「讀取其他網站的圖片」權限；Threads 不需要。

## 上架 Chrome Web Store

1. 到 [Chrome Web Store 開發人員資訊主頁](https://chrome.google.com/webstore/devconsole) 註冊開發者帳號，付一次性註冊費。
2. 把 `PRIVACY.md` 放到公開網址（GitHub Pages、Notion 公開頁面都可以）。
3. 上傳 `inkjar-1.0.0.zip`（根目錄就是 `manifest.json`）。
4. 照 `store/STORE_LISTING.md` 填寫說明、單一用途、權限理由與資料使用揭露。
5. 上傳 128×128 圖示與至少一張 1280×800 截圖（請在真實網站與 Threads 上拍攝）後送審。

更新版本時記得調高 `manifest.json` 的 `version`。
