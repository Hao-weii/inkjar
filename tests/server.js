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
const THREADS_ACTION_BAR = `<div class="actions-wrap"><div class="actions">` +
  `<div class="ab"><div role="button" tabindex="0"><svg viewBox="0 0 18 18" width="18" height="18"><title>讚</title><path d="M2 2h14v14H2z" fill="none" stroke="currentColor"/></svg><span dir="auto">1,234</span></div></div>` +
  `<div class="ab"><div role="button" tabindex="0"><svg viewBox="0 0 18 18" width="18" height="18"><title>留言</title><path d="M2 2h14v14H2z" fill="none" stroke="currentColor"/></svg><span dir="auto">56</span></div></div>` +
  `<div class="ab"><div role="button" tabindex="0"><svg viewBox="0 0 18 18" width="18" height="18"><title>轉發</title><path d="M2 2h14v14H2z" fill="none" stroke="currentColor"/></svg><span dir="auto">78</span></div></div>` +
  `<div class="ab"><div role="button" tabindex="0"><svg viewBox="0 0 18 18" width="18" height="18"><title>分享</title><path d="M2 2h14v14H2z" fill="none" stroke="currentColor"/></svg><span dir="auto">9</span></div></div>` +
  `</div></div>`;

const THREADS_SINGLE_POST_PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Threads 單篇貼文</title>
<style>
body{font:15px system-ui;margin:0;background:#fff;color:#000}
.feed{width:600px;margin:0 auto}
.topbar{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #eee}
.post{padding:12px 16px;border-bottom:1px solid #ddd}
.head{display:flex;gap:8px;align-items:center}
.avatar{border-radius:50%}
.body{margin:6px 0 8px}
.media{display:flex;gap:6px;margin-bottom:8px}
.media img{object-fit:cover;border-radius:8px}
.media img.gif{width:28px;height:24px}
.actions{display:flex;gap:4px}
.ab div[role=button]{display:flex;gap:4px;align-items:center;padding:6px 10px}
</style></head><body>
<div class="topbar">
  <span dir="auto">返回</span>
  <span dir="auto">串文</span>
  <span dir="auto">追蹤</span>
</div>
<div class="feed">
  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@parent.user"><img class="avatar" alt="parent.user的大頭貼照" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
      <a href="/@parent.user"><span dir="auto">parent.user</span></a>
      <a href="/@parent.user/post/DePARENT000aaa?xmt=parent"><time datetime="2026-11-11T02:00:00.000Z"><span dir="auto">1天</span></time></a>
    </div>
    <div class="body"><span dir="auto">這是上方的父貼文，不該被當成主貼文抓進來。</span></div>
    ${THREADS_ACTION_BAR}
  </div>

  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@demo.author"><img class="avatar" alt="demo.author的大頭貼照" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
      <a href="/@demo.author"><span dir="auto">demo.author</span></a>
      <a href="/@demo.author/post/DePOST777xyz?xmt=abc"><time datetime="2026-11-12T04:15:00.000Z"><span dir="auto">3小時</span></time></a>
      <span dir="auto">追蹤</span>
    </div>
    <div class="body">
      <span dir="auto">這是單篇主貼文的第一行內容。<br>第二行說明文字保留換行格式。<br><br>最後一段補充重點與結論。<br><span role="button">翻譯</span></span>
      <span dir="auto">檢視活動</span>
    </div>
    <div class="media">
      <img alt="主貼文圖片" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/t1_small.jpg" srcset="https://scontent-tpe1-1.cdninstagram.com/v/t51/t1_small.jpg 320w, https://scontent-tpe1-1.cdninstagram.com/v/t51/t1.jpg 1080w" width="300" height="200">
      <img alt="" class="gif" src="https://media.giphy.com/media/abc/200.gif" width="28" height="24">
    </div>
    ${THREADS_ACTION_BAR}
  </div>

  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@reply.one"><img class="avatar" alt="reply.one的大頭貼照" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
      <a href="/@reply.one"><span dir="auto">reply.one</span></a>
      <a href="/@reply.one/post/DeREPLY111bbb"><time datetime="2026-11-12T05:00:00.000Z"><span dir="auto">2小時</span></time></a>
    </div>
    <div class="body"><span dir="auto">這是第一則留言回覆，絕對不可混入主貼文。</span></div>
    ${THREADS_ACTION_BAR}
  </div>

  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@reply.two"><img class="avatar" alt="reply.two的大頭貼照" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
      <a href="/@reply.two"><span dir="auto">reply.two</span></a>
      <a href="/@reply.two/post/DeREPLY222ccc"><time datetime="2026-11-12T06:00:00.000Z"><span dir="auto">1小時</span></time></a>
    </div>
    <div class="body"><span dir="auto">這是第二則留言回覆，附帶圖片也不可混入。</span></div>
    <div class="media">
      <img alt="留言附圖" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/t2.jpg" width="300" height="200">
    </div>
    ${THREADS_ACTION_BAR}
  </div>
</div>
</body></html>`;

const THREADS_FALLBACK_POST_PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Threads Fallback</title></head>
<body>
<div data-pressable-container="true" class="wrapper">
  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@parent.user"><span dir="auto">parent.user</span></a>
      <a href="/@parent.user/post/DePARENT000aaa"><time datetime="2026-11-11T02:00:00.000Z"><span dir="auto">1天</span></time></a>
    </div>
    <div class="body"><span dir="auto">父貼文內容不該進 fallback。</span></div>
  </div>
  <article class="main-post">
    <div class="head">
      <a href="/@demo.author"><img class="avatar" alt="demo.author的大頭貼照" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
      <a href="/@demo.author"><span dir="auto">demo.author</span></a>
      <time datetime="2026-11-13T09:30:00.000Z"><span dir="auto">30分鐘</span></time>
      <span dir="auto">已追蹤</span>
    </div>
    <div class="body"><span dir="auto">無內部貼文連結的 fallback 主貼文內容。</span></div>
    <div class="media">
      <img alt="fallback圖片" src="https://scontent-tpe1-1.cdninstagram.com/v/t51/t3.jpg" width="300" height="200">
    </div>
  </article>
  <div data-pressable-container="true" class="post">
    <div class="head">
      <a href="/@reply.one"><span dir="auto">reply.one</span></a>
      <a href="/@reply.one/post/DeREPLY999zzz"><time datetime="2026-11-13T09:45:00.000Z"><span dir="auto">15分鐘</span></time></a>
    </div>
    <div class="body"><span dir="auto">留言內容不該進 fallback。</span></div>
  </div>
</div>
</body></html>`;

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
  if (/(^|\.)threads\.(com|net)$/i.test(host)) {
    if (url.pathname.startsWith('/img/')) return send(res, url.pathname);
    if (/^\/(?:@[^/]+\/)?post\/DePOST777xyz\/?$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(THREADS_SINGLE_POST_PAGE);
      return;
    }
    if (/^\/(?:@[^/]+\/)?post\/DeFALL888xyz\/?$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(THREADS_FALLBACK_POST_PAGE);
      return;
    }
    return send(res, 'threads.html');
  }
  if (host === 'blog.example.test') {
    if (url.pathname.startsWith('/img/')) return send(res, url.pathname);
    if (url.pathname === '/corp/hero.png') return send(res, 'img/hero.png', { 'Cross-Origin-Resource-Policy': 'same-origin' });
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
