const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const SITE = path.join(__dirname, 'site');
const CERT_DIR = process.env.MDV_CERT_DIR || path.join(os.tmpdir(), 'inkjar-test-certs');

function ensureCerts() {
  const keyPath = path.join(CERT_DIR, 'key.pem');
  const certPath = path.join(CERT_DIR, 'cert.pem');
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath,
      '-days', '30', '-subj', '/CN=test'
    ], { stdio: 'ignore' });
  }
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}
const log = [];
const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.gif': 'image/gif' };
function send(res, file, extraHeaders = {}) {
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', ...extraHeaders });
  fs.createReadStream(path.join(SITE, file)).pipe(res);
}
const EXTRA_PAGES = {
  'inbox-embed': `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>嵌入與 JSON-LD 測試</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","author":[{"name":"張小華"}],"datePublished":"2026-07-15T10:30:00+08:00"}</script></head>
<body><main><article><h1>嵌入與 JSON-LD 測試</h1>
<p>${'這是一篇用來驗證中繼資料備援與嵌入影片保留功能的測試文章，內容包含多個段落以符合 Readability 擷取門檻。'.repeat(12)}</p>
<img src="/img/hero.png" alt="封面圖" width="640" height="420">
<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" width="560" height="315"></iframe>
<iframe src="https://www.youtube-nocookie.com/embed/abc123DEF45" width="560" height="315"></iframe>
<iframe src="https://codepen.io/demo/embed/xyz" width="600" height="400"></iframe>
<iframe src="https://tracker.example.org/pixel" width="1" height="1"></iframe>
<iframe src="about:blank" width="300" height="200"></iframe>
<iframe src="javascript:alert(1)" width="300" height="200"></iframe>
<iframe width="300" height="200"></iframe>
<p>${'文章結尾補充一些說明文字，確保內文長度足以通過內容品質檢查，不會觸發過短提示。'.repeat(10)}</p>
</article></main></body></html>`,
  'inbox-meta-tags': `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>登入牆測試</title>
<meta property="article:author" content="Meta 作者">
<meta name="pubdate" content="2026-06-02"></head>
<body><main><article><h1>登入牆測試</h1><p>Please Sign in to continue reading this article behind Cloudflare protection.</p></article></main></body></html>`,
  'inbox-time': `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Time 與 Twitter Creator 測試</title>
<meta name="twitter:creator" content="@demo_creator"></head>
<body><main><article><h1>Time 與 Twitter Creator 測試</h1><time datetime="2026-08-20T12:00:00Z">2026/08/20</time>
<p>${'這是一篇使用 time 標籤與 twitter creator meta 標記作者及發布日期的測試文章內容。'.repeat(16)}</p>
</article></main></body></html>`,
  'internal': `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>內部文件測試</title></head>
<body><main><article><h1>內部文件測試</h1><p>${'這是模擬內部網站頁面的測試內容，用來驗證內網防誤存機制。'.repeat(16)}</p></article></main></body></html>`
};

https.createServer(ensureCerts(), (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const url = new URL(req.url, `https://${host}`);
  log.push(`${host}${url.pathname}`);
  if (url.pathname === '/__log') { res.end(JSON.stringify(log)); return; }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (host.endsWith('cdninstagram.com') || host.endsWith('giphy.com')) {
    const p = url.pathname;
    if (p.includes('clip_abc.mp4')) return send(res, 'img/clip.mp4');
    if (p.includes('avatar') || host.endsWith('giphy.com')) return send(res, 'img/avatar.png');
    const m = p.match(/(t\d)(_small)?\.jpg$/);
    if (m) return send(res, `img/${m[1]}.jpg`); // 沒有 CORS 標頭，模擬真實 CDN 需要 host 權限
  }
  if (host === 'www.threads.com') {
    if (url.pathname.startsWith('/img/')) return send(res, url.pathname);
    return send(res, 'threads.html');
  }
  if (host === 'blog.example.test') {
    if (url.pathname.startsWith('/img/')) return send(res, url.pathname);
    if (url.pathname === '/2026/article.html') return send(res, 'article.html');
    const extra = url.pathname.match(/^\/2026\/(inbox-embed|inbox-meta-tags|inbox-time)\.html$/);
    if (extra) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(EXTRA_PAGES[extra[1]]);
      return;
    }
  }
  if (host === 'corp.example.test' || host === '127.0.0.1') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(EXTRA_PAGES.internal);
    return;
  }
  res.writeHead(404); res.end('not found');
}).listen(443, () => console.log('listening'));
