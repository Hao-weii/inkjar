# 端到端測試

在 Chromium 實際載入 Inkjar，用本機 HTTPS 伺服器模擬文章頁、Threads 與 CDN。

```bash
cd tests
npm init -y && npm i playwright && npx playwright install chromium
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj "/CN=test"
sudo node server.js &        # 需要 443 埠
node test.js                 # 結果寫到 report.json，截圖在 shots/
```

Linux 請在 UTF-8 語系下執行（harness 已設定 `LANG=C.UTF-8`），否則 Chrome 會拒絕中文檔名。
