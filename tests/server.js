const https = require('https');
const fs = require('fs');
const path = require('path');
const SITE = path.join(__dirname, 'site');
const log = [];
const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.gif': 'image/gif' };
function send(res, file, extraHeaders = {}) {
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', ...extraHeaders });
  fs.createReadStream(path.join(SITE, file)).pipe(res);
}
https.createServer({ key: fs.readFileSync(path.join(__dirname, 'key.pem')), cert: fs.readFileSync(path.join(__dirname, 'cert.pem')) }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const url = new URL(req.url, `https://${host}`);
  log.push(`${host}${url.pathname}`);
  if (url.pathname === '/__log') { res.end(JSON.stringify(log)); return; }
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
  }
  res.writeHead(404); res.end('not found');
}).listen(443, () => console.log('listening'));
