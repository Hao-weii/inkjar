# Design System: Inkjar

依 Stitch design-md 格式整理。風格由 UI-UX-Pro-Max 建議：Soft UI Evolution（柔和層次、低飽和、文字對比 ≥ 4.5:1）。造型參考 Threads 的極簡線條，色調走 INS 風的莫蘭迪色。

## 1. Visual Theme & Atmosphere

輕盈、溫柔、留白多，像一個整理得很乾淨的 IG 帳號。造型極簡：單線條圖示、膠囊形按鈕、大圓角卡片；色彩低飽和，用一個沉穩的主色搭配同色系的淺色。層次靠白色卡片浮在淡色底上，配一層很淡的陰影，不用粗邊框或漸層。

## 2. Color Palette & Roles

配色圍繞「墨水」：預設「鋼筆藍」，另有松煙墨、墨綠、靛紫三組候選（數值見草稿畫布的配色候選）。

- **Paper Mist (#F2F4F8)**：彈出視窗與頁面的底色。
- **Cloud White (#FFFFFF)**：卡片、預覽區、次要按鈕的底色。
- **Fountain Blue (#2F4A6D)**：主要按鈕、圖示底色、連結；白字在上面對比約 9:1。
- **Wash Blue (#DCE3EE)**：標籤膠囊、分段切換底槽、柔色版圖示底色。
- **Deep Ink (#1F2A37)**：主要文字。
- **Slate (#5F6B7A)**：次要文字、說明（對底色約 5:1）。
- **Hairline Blue (#DDE3EC)**：分隔線、輸入框與次要按鈕邊框。
- **Alert (#B42318)**：只用於錯誤訊息。

## 3. Typography Rules

- 中文：Noto Sans TC（系統有蘋方／微軟正黑體時優先用系統字）。
- 字標與數字：Nunito（圓潤、友善），字標寫作 `Inkjar`，字重 800。
- 圖示：一筆畫線條、圓角方形底（圓角約 27%），推薦「收進罐子」：箭頭落進開口的罐子。
- 字級：標題 17px／700，內文 13–14px／400、行高 1.7，說明 12px。最小 12px。

## 4. Component Stylings

- **Buttons**：主要按鈕主色底白字，圓角 16px、高 46px；次要按鈕白底、1px Linen 邊框。圖示按鈕 36px 圓形。焦點框 2px 主色。
- **Cards/Containers**：白色卡片圓角 18–20px，陰影極淡（0 2px 12px，透明度 6%），不加邊框。
- **Chips**：膠囊形，Latte Tint 底、深色字。
- **Segmented control**：膠囊形底槽，選中項白底、細陰影。
- **狀態**：已收藏、已下載用實心／空心圖示表示，顏色只做輔助。

## 5. Layout Principles

- 彈出視窗寬 400px，左右 16px，元件間距 8／12／16。
- 由上到下：品牌列 → 標題與標籤 → 預覽 → 圖片模式 → 主要動作 → 存放位置。
- Threads 貼文上的按鈕維持 Threads 原生的尺寸與線寬，選單與面板套用同一組柔和配色。
