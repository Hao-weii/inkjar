# Inkjar 改進建議

整理日期：2026-12-02。來源：逐檔讀過 `background.js`、`content/clipper.js`、`shared/*.js`，並比對 GitHub 上約 15 個同類開源專案（網頁轉 Markdown、Threads／X 下載、本機收藏庫）。

這份文件給接手的人（或 AI）用：第一部分是修正，第二部分是新功能，每項都寫了位置、原因和完成標準。沒有實際驗證過的地方會標「未驗證」。

## 動手前先知道

- **不能引入建置步驟**：專案是純 JavaScript、免建置的 MV3 擴充功能。第三方程式庫要用預先打包好的單一檔案放進 `lib/`，並更新 `THIRD_PARTY_NOTICES.md`。
- **不要搬動專案資料夾**：使用者用「載入未封裝項目」安裝，擴充功能 ID 是由資料夾路徑算出來的。路徑一變，ID 跟著變，IndexedDB 收藏庫和設定就讀不到了。
- **測試**：`tests/` 是 Playwright 端到端測試，目前共 92 項檢查，執行方式見 `tests/README.md`（需要 443 埠和自簽憑證）。每項改動都要補測試，並確認原本的檢查仍通過。
- **介面**：新增的 UI 照 `DESIGN.md` 的配色與元件規格做。
- **版本**：改完要調高 `manifest.json` 的 `version`。

## 一、修正

### 1-1　同名剪輯的圖片會互相覆蓋（優先）

**現象**：兩次剪輯的標題相同時（例如兩個網站的頁面都叫「首頁」，或同一篇文章改版後再存一次），第二次會把第一次的圖片蓋掉。第一次的 `.md` 還在，但裡面引用的圖片已經換成第二次的。

**原因**：`perClipFolder` 預設為 `true`，每次剪輯存進 `Inkjar/<標題>/`，圖片固定命名為 `images/001.jpg`、`002.jpg`……

- 下載資料夾模式：圖片用 `conflictAction: 'overwrite'` 下載（`background.js:121`），`.md` 則用預設的 `uniquify`，所以只有 `.md` 變成 `<標題> (1).md`，圖片直接被覆蓋。
- 指定資料夾模式（例如 Obsidian Vault）：`mdvWriteBundleToFolder` 寫圖片時沒有加 `unique`，只有 `.md` 有（`shared/folder.js:65`），結果一樣。
- `perClipFolder` 為 `false` 時，圖片資料夾是 `${name}_files`（`background.js:181`），同樣會撞名。

**修法方向**：在「資料夾」這一層就避開重名，讓 `.md` 和圖片一起換名字，例如 `<標題> (1)/`。

- 指定資料夾模式：可以直接檢查資料夾是否存在，再決定名稱。
- 下載資料夾模式：`chrome.downloads` 沒辦法事先查詢目標資料夾是否存在。可以考慮在資料夾名稱加上短時間戳記或內容雜湊，或用 `chrome.downloads.search` 查過去的下載紀錄，請評估後擇一。
- `perClipFolder` 為 `false` 時，圖片資料夾名稱要跟著 `.md` 實際使用的檔名走。

**完成標準**：

- 兩個不同頁面、標題相同，連續剪輯後各自的 `.md` 都指向自己的圖片，三種存放位置都要測。
- 現有測試 `S10`（`tests/test.js:269`）目前預期「同一個資料夾裡出現 `(1).md`」。修完後這個預期會改變，要一起更新，不能為了讓它通過而保留舊行為。

### 1-2　嵌入內容整個消失

**現象**：文章裡嵌入的 YouTube、X 貼文、CodePen、Google 地圖，轉成 Markdown 後沒有任何痕跡。

**原因**：Turndown 直接移除所有 `iframe`（`content/clipper.js:80`）。另外，Readability 本身也可能先把部分 `iframe` 清掉，這點未驗證。

**修法方向**：把 `iframe` 從移除清單拿掉，另外寫一條 Turndown 規則：

- YouTube（`youtube.com/embed/<id>`、`youtube-nocookie.com`）轉成 `[YouTube 影片](https://www.youtube.com/watch?v=<id>)`，可以再附縮圖 `https://img.youtube.com/vi/<id>/hqdefault.jpg`。
- 其他有 `src` 的 `iframe` 轉成 `[嵌入內容：<網域>](<src>)`。
- 沒有 `src`、`about:blank`、廣告或追蹤用的 `iframe`（尺寸 0 或 1）照舊丟掉。

**完成標準**：測試頁加一個 YouTube `iframe` 和一個一般 `iframe`，輸出的 Markdown 裡有對應的連結。

### 1-3　數學公式被吃掉

**現象**：用 MathJax 或 KaTeX 排版的公式，轉換後會消失或變成亂碼。同類專案的 issue 常常抱怨這點（MarkDownload #299、#186）。

**修法方向**（擇一）：

- 自己寫 Turndown 規則：KaTeX 從 `annotation[encoding="application/x-tex"]` 取出 TeX 原文；MathJax v3 從 `mjx-container` 附近的 `script[type^="math/tex"]` 或 `data-*` 屬性取得。行內輸出 `$...$`，區塊輸出 `$$...$$`。
- 或者等 2-1 換成 Defuddle 引擎，它已經處理好這件事。

**完成標準**：測試頁各放一個 KaTeX 和 MathJax 的行內公式與區塊公式，輸出正確的 TeX。

### 1-4　小問題

| 問題 | 位置 | 修法 |
|---|---|---|
| `CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9` 這類 Windows 保留名稱沒有擋，存檔會失敗；`asciiFallback` 也救不回來，因為它們本來就是 ASCII | `shared/common.js` 的 `mdvSanitizeFilename` | 檔名主幹（不分大小寫）符合保留名稱時，後面加 `_` |
| 網頁裡原本就是 `data:` 格式的圖片，在「下載圖片」模式仍會直接留在 `.md` 裡，檔案可能變得很大 | `mdvExtractImageUrls` 只抓 `http(s)` | 下載模式下把 `data:` 圖片也拆成檔案 |
| 徽章（Badge）用 `setTimeout` 2.5 秒後清除，但 Service Worker 可能在這之前就被回收，徽章會一直留著 | `background.js` 的 `flashBadge` | 改用 `chrome.alarms`，或下次顯示前先清除 |
| 重新存入收藏庫時，如果文章圖片換了網址，舊圖片記錄會留在 `images` store 變成孤兒資料 | `background.js` 的 `saveToVault` | 更新前先刪掉該 `itemId` 中已經不在新網址清單裡的圖片 |

## 二、新功能

依建議順序排列。

### 2-1　擷取引擎改用 Defuddle，或讓使用者切換

**為什麼**：[kepano/defuddle](https://github.com/kepano/defuddle)（約 1 萬星，Obsidian 官方 Web Clipper 在用）是 Readability 的替代品，內容品質提升會最明顯。它會：

- 統一處理數學公式、註腳、程式碼語言
- 內建網站專屬規則：YouTube 逐字稿、Reddit、Substack、Medium、ChatGPT／Claude 對話、Threads 等
- 讀取 schema.org 的 metadata（作者、發布日期）

**要先確認（未驗證）**：npm 套件有沒有可以直接放進 `lib/` 的瀏覽器版單一打包檔。如果沒有，評估要自己打包一次再放進 repo（打包只做一次，不讓專案變成需要建置），還是放棄這項。

**做法**：設定頁加「擷取引擎：Readability／Defuddle」，預設先維持 Readability。`content/clipper.js` 依設定選用不同引擎，回傳的 `result` 欄位維持一樣，讓後續流程不必修改。

### 2-2　Threads 連續貼文合併成一篇

作者自己接連發的串文（self-thread），現在要一則一則存。可以參考 Defuddle 的 `src/extractors/threads.ts`：把同一作者連續的回覆合併成一篇，其他人的回覆依設定決定要不要附上。

選單加一個「存整串」選項，輸出成一個 `.md`，圖片依序編號。

### 2-3　批次收集更穩，對平台更低調

X 曾經偵測到 TwitterMediaHarvest，封鎖使用者到停用擴充功能為止（該專案 #293、#296）。Threads 同屬 Meta，有類似風險。

- 加暫停、繼續；被限流（HTTP 429 或連續失敗）時自動放慢。
- 媒體下載加入間隔與並行數上限。
- 檢查 `content/threads.js` 注入的 DOM 和 MutationObserver 範圍，能少就少。
- 可參考 [sytelus/xarchive](https://github.com/sytelus/xarchive)（同樣免建置）的續傳與 backoff 做法。

### 2-4　一般網頁存過時提醒

Threads 存過的按鈕已經會變色，一般網頁還沒有類似提示。Obsidian Clipper 有人提過這個需求（#112，17 個讚）。

收藏庫已經用 `postKey = web:<清理過的網址>` 去重複。在彈出視窗打開時用同一把 key 查詢，存過就顯示「已在收藏庫（存於 某日）」，並提供「更新這筆」的選項。

### 2-5　模板強化

- 檔名模板支援 filters，例如 `{date:YYYYMMDD}`、`{title|slug}`、`{title|max:30}`。
- 設定頁可勾選 Front Matter 要包含哪些欄位，`clipped` 時間可選本地時區或 UTC。
- 依網站套用不同規則，例如某網域固定存到某個子資料夾、用某個圖片模式。參考 MarkSnip、MaoXian 的 Site Rules。

### 2-6　Threads 批次匯出 JSON／CSV

批次下載的 ZIP 加一份 `posts.json`（和選用的 `posts.csv`），欄位包含作者、時間、內文、網址、媒體檔名，方便後續分析或匯入其他工具。參考 [zendegani/XClipper](https://github.com/zendegani/XClipper)。

### 2-7　收藏庫搜尋強化

目前是逐字比對（`vault/vault.js:42`），資料量大時會變慢，中文也沒有斷詞。可以內附 MiniSearch 或 FlexSearch，中文用字元 n-gram（雙字詞）建索引。

### 2-8　螢光筆（工程量較大，可以最後做）

在頁面上畫重點，存檔時把重點帶進 Markdown（例如用 `==重點==`，或在文末列出）。參考 obsidian-clipper、MarkSnip。

## 參考專案

| 專案 | 參考什麼 |
|---|---|
| [kepano/defuddle](https://github.com/kepano/defuddle) | 擷取引擎、網站專屬規則、Threads 串文合併 |
| [obsidianmd/obsidian-clipper](https://github.com/obsidianmd/obsidian-clipper) | 模板、螢光筆、存過提醒的需求 |
| [DhruvParikh1/MarkSnip](https://github.com/DhruvParikh1/MarkSnip) | MarkDownload 的 MV3 版本：Site Rules、MathJax 轉 TeX、元素選取 |
| [deathau/markdownload](https://github.com/deathau/markdownload) | 技術組合和 Inkjar 相同（Readability + Turndown），它的 issue 能預告 Inkjar 會遇到的問題 |
| [gildas-lormeau/SingleFile](https://github.com/gildas-lormeau/SingleFile) | lazy-load 圖片處理、檔名非法字元處理 |
| [sytelus/xarchive](https://github.com/sytelus/xarchive) | 批次續傳、backoff、去重複合併 |
| [zendegani/XClipper](https://github.com/zendegani/XClipper) | 批次匯出 JSON／CSV、已匯出清單（授權為 PolyForm Noncommercial，只參考做法，不要複製程式碼） |
| [EltonChou/TwitterMediaHarvest](https://github.com/EltonChou/TwitterMediaHarvest) | 被平台偵測的前車之鑑 |
