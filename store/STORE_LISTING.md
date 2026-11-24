# Chrome Web Store 上架資料（可直接複製貼上）

## 基本資訊

- **名稱**：Inkjar – 網頁轉 Markdown 與 Threads 收藏
- **類別**：工具（Tools）
- **語言**：中文（台灣）

## 簡短說明（132 字元內）

把網頁連同圖片轉成 Markdown；一鍵下載 Threads 貼文的文字、圖片與影片，並存進本地收藏庫。

## 詳細說明

Inkjar 幫你把看到的好內容存成乾淨的 Markdown，圖片不會掉、Obsidian 和 Notion 都能直接用。

【網頁轉 Markdown】
・自動抓出文章主體，去掉導覽列、側欄與廣告
・程式碼區塊保留語言標示，表格轉成 GFM 表格
・延遲載入與響應式圖片會抓到正確的大圖
・圖片三種處理方式：下載到 images 資料夾／保留原始網址／Base64 嵌入單一檔案
・先看排版後的預覽，也能切到 Markdown 直接修改，再下載、複製或收藏
・存放位置可選：下載資料夾、每次詢問，或直接存進你指定的資料夾（例如 Obsidian vault）
・選取一段文字，就只轉換那一段
・右鍵選單一鍵存檔，快捷鍵 Alt+Shift+M

【Threads 貼文】
・每則貼文的操作列多一顆 Inkjar 按鈕
・下載全部：Markdown＋原圖＋影片
・只下載圖片與影片
・複製 Markdown、複製去除追蹤參數的乾淨連結
・批次收集：開啟後往下捲動，看到的貼文自動加入，最後打包成一個 ZIP
・下載過的貼文按鈕會變綠，重新整理後仍記得

【本地收藏庫】
・文章和貼文存進瀏覽器，離線也看得到圖片（Threads 圖片網址會過期，收藏時會一併保存）
・搜尋、依來源篩選、加標籤與筆記
・匯出／匯入備份

【隱私】
所有處理都在你的瀏覽器裡完成，沒有伺服器、不需要帳號、不追蹤你。

請尊重原作者的著作權，下載的內容僅供個人保存與學習使用。

## 單一用途說明（Single purpose）

把使用者選擇的網頁或 Threads 貼文轉成 Markdown 並保存（下載成檔案或存入本機收藏庫）。

## 權限說明（Permission justification）

| 權限 | 用途說明 |
| --- | --- |
| activeTab | 使用者按下工具列按鈕或右鍵選單時，讀取目前分頁的內容以轉成 Markdown。 |
| scripting | 在使用者觸發轉換時，把擷取程式注入目前分頁。 |
| downloads | 把 Markdown、圖片、影片與 ZIP 存到使用者的下載資料夾，並保留子資料夾結構。 |
| storage | 儲存使用者設定，以及哪些 Threads 貼文已下載或已收藏。 |
| unlimitedStorage | 收藏庫會離線保存圖片，可能超過預設容量上限。 |
| contextMenus | 提供「將此頁存成 Markdown」等右鍵選單項目。 |
| offscreen | Service worker 無法建立 Blob URL，需要 offscreen document 產生下載連結與 ZIP 檔。 |
| 主機權限：threads.com、threads.net | 在 Threads 貼文旁顯示下載按鈕並讀取貼文內容。 |
| 主機權限：cdninstagram.com、fbcdn.net | Threads 的圖片與影片放在這些網域，下載與離線保存需要讀取。 |
| 選用主機權限：<all_urls> | 只有在使用者於設定頁主動授權後才會取得，用於一般網頁的「Base64 嵌入」、存到指定資料夾時下載圖片，以及收藏離線圖片。 |

**是否使用遠端程式碼**：否。所有程式碼都包含在擴充功能套件內。

## 資料使用揭露（Privacy practices 表單）

- 收集的資料類型：**網站內容**（僅在使用者主動轉換時讀取，存放在本機）
- 不販售給第三方：✓
- 不用於與單一用途無關的目的：✓
- 不用於判斷信用或放款：✓
- 隱私權政策網址：請把 `PRIVACY.md` 放到公開網址（例如 GitHub Pages 或 Notion 公開頁面）後填入

## 素材

- 圖示：`icons/icon-128.png`
- 截圖（1280×800）：介面已改版，請在真實網站與 Threads 上拍攝新的截圖
