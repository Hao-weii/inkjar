# 端到端測試

在 Chromium 實際載入 Inkjar，用本機 HTTPS 伺服器模擬文章頁、Threads 與 CDN。

```bash
cd tests
npm init -y && npm i playwright && npx playwright install chromium
sudo node server.js &        # 需要 443 埠；自簽憑證自動產生於系統暫存目錄（避免 repo 出現 .pem）
node test.js                 # 結果寫到 report.json，截圖在 shots/
node test-inbox.js           # 筆記庫格式（程式裡叫 inboxMode）端到端測試
node unit.js                 # 共用函式單元測試
```

Linux 請在 UTF-8 語系下執行（harness 已設定 `LANG=C.UTF-8`），否則 Chrome 會拒絕中文檔名。
