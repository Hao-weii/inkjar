/* Inkjar 共用工具：設定、檔名、Markdown 圖片處理 */
/* 在 service worker（importScripts）與擴充頁面（<script>）都可使用 */

const MDV_DEFAULTS = Object.freeze({
  imageMode: 'download',      // 'remote' 保留網址 | 'download' 下載到資料夾 | 'base64' 嵌入
  inboxImageMode: 'remote',   // Inbox 扁平模式另外記的圖片模式
  destination: 'downloads',   // 'downloads' 下載資料夾 | 'ask' 每次詢問 | 'folder' 指定資料夾
  rootFolder: 'Inkjar',       // 下載資料夾（在瀏覽器下載資料夾底下）
  imageFolder: 'images',      // 圖片子資料夾名稱
  perClipFolder: true,        // 每次剪輯各自一個資料夾
  frontMatter: true,          // 檔案開頭加 YAML front matter
  preferSelection: true,      // 有選取文字時只轉換選取範圍
  packAsZip: false,           // 下載時打包成單一 ZIP
  inboxMode: false,           // Inbox 扁平模式（YYYY-MM-DD 標題.md、保留圖片網址、7 欄 front matter）
  webNameTemplate: '{title}',
  threadsButtons: true,       // 在 Threads 貼文顯示下載按鈕
  threadsNameTemplate: '{author}_{date}_{postId}',
  vaultCacheImages: true      // 存入收藏庫時一併保存圖片
});

const MDV_BLOCKED_DOMAINS_KEY = 'mdvBlockedDomains'; // 僅存於 chrome.storage.local，絕不同步

async function mdvGetSettings() {
  try {
    const stored = await chrome.storage.sync.get(MDV_DEFAULTS);
    return { ...MDV_DEFAULTS, ...stored };
  } catch {
    return { ...MDV_DEFAULTS };
  }
}

const MDV_WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function mdvFixReservedName(name) {
  const dot = name.indexOf('.');
  const stem = (dot === -1 ? name : name.slice(0, dot)).trim();
  if (!MDV_WIN_RESERVED_RE.test(stem)) return name;
  return dot === -1 ? `${stem}_` : `${stem}_${name.slice(dot)}`;
}

function mdvSanitizeFilename(name, max = 80) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|#^\[\]\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  const sliced = Array.from(cleaned).slice(0, max).join('').trim();
  return mdvFixReservedName(sliced || 'untitled');
}

function mdvSanitizePath(path) {
  return String(path || '')
    .split('/')
    .map((part) => mdvSanitizeFilename(part, 60))
    .filter((part) => part && part !== 'untitled')
    .join('/');
}

/* 找出 Markdown 中所有 ![alt](url) 的 http(s) 圖片網址（不重複、保留順序） */
function mdvExtractImageUrls(markdown) {
  const urls = [];
  const seen = new Set();
  const re = /!\[[^\]\n]*\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      urls.push(match[1]);
    }
  }
  return urls;
}

/* 只替換圖片語法裡的網址，避免誤改一般連結 */
function mdvReplaceImageUrl(markdown, fromUrl, toUrl) {
  const escaped = fromUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(!\\[[^\\]\\n]*\\]\\(\\s*<?)${escaped}(>?(?:\\s+"[^"]*")?\\s*\\))`, 'g');
  return String(markdown).replace(re, (_, head, tail) => `${head}${toUrl}${tail}`);
}

/* 影片：剪藏器輸出 [▶ 影片](網址)；下載模式存成檔案後改成嵌入語法 ![▶ 影片](路徑) */
function mdvExtractVideoUrls(markdown) {
  const re = /\[▶ 影片\]\((https?:\/\/[^\s)]+\.(?:mp4|webm|mov|m4v)(?:[?#][^\s)]*)?)\)/gi;
  return [...new Set(Array.from(String(markdown || '').matchAll(re), (m) => m[1]))];
}

function mdvEmbedVideo(markdown, url, path) {
  return String(markdown).split(`[▶ 影片](${url})`).join(`![▶ 影片](${path})`)
    .split(`!![▶ 影片](${path})`).join(`![▶ 影片](${path})`);
}

/* 影片沒抓到時改回原本的連結 */
function mdvRestoreVideoLink(markdown, path, url) {
  return String(markdown).split(`![▶ 影片](${path})`).join(`[▶ 影片](${url})`);
}

const MDV_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico'];

function mdvGuessExt(url, contentType) {
  const type = String(contentType || '').toLowerCase();
  if (type.includes('png')) return 'png';
  if (type.includes('gif')) return 'gif';
  if (type.includes('webp')) return 'webp';
  if (type.includes('avif')) return 'avif';
  if (type.includes('svg')) return 'svg';
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
  if (type.includes('mp4')) return 'mp4';
  if (type.includes('webm')) return 'webm';
  try {
    const u = new URL(url);
    const m = decodeURIComponent(u.pathname).match(/\.([a-z0-9]{2,5})$/i);
    if (m) {
      const ext = m[1].toLowerCase();
      if (ext === 'jpeg') return 'jpg';
      if (['heic', 'heif'].includes(ext)) return 'jpg'; // Threads CDN 多半實際回傳 jpg
      if (MDV_IMAGE_EXTS.includes(ext) || ['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return ext;
    }
    const fmt = u.searchParams.get('format') || u.searchParams.get('fm');
    if (fmt && MDV_IMAGE_EXTS.includes(fmt.toLowerCase())) return fmt.toLowerCase();
  } catch { /* ignore */ }
  return 'jpg';
}

function mdvYamlValue(value) {
  return `"${String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

function mdvFrontMatter(fields, { unquotedKeys = [] } = {}) {
  const raw = new Set(unquotedKeys);
  const lines = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      lines.push(`${key}:`);
      value.forEach((v) => lines.push(`  - ${mdvYamlValue(v)}`));
    } else {
      lines.push(`${key}: ${raw.has(key) ? String(value).replace(/[\r\n]+/g, ' ') : mdvYamlValue(value)}`);
    }
  }
  lines.push('---', '');
  return lines.join('\n');
}

/* 移除追蹤參數，並正規化 Threads / YouTube / Instagram 連結 */
function mdvCleanUrl(raw) {
  try {
    const u = new URL(raw);
    if (/(^|\.)threads\.(com|net)$/i.test(u.hostname)) {
      return `https://www.threads.com${u.pathname.replace(/\/$/, '')}`;
    }
    if (/^youtu\.be$/i.test(u.hostname)) {
      const id = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (id) return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    }
    if (/^(?:www\.|m\.)?youtube\.com$/i.test(u.hostname)) {
      const shorts = u.pathname.match(/^\/shorts\/([^/]+)/i);
      if (shorts) return `https://www.youtube.com/watch?v=${encodeURIComponent(shorts[1])}`;
      if (u.pathname === '/watch') {
        const id = u.searchParams.get('v');
        if (id) return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
      }
    }
    if (/^(?:www\.|m\.)?instagram\.com$/i.test(u.hostname)) {
      const ig = u.pathname.match(/^\/(reel|p)\/([^/]+)/i);
      if (ig) return `https://www.instagram.com/${ig[1].toLowerCase()}/${ig[2]}`;
    }
    [...u.searchParams.keys()].forEach((key) => {
      if (/^utm_|^(fbclid|gclid|igsh|igshid|fqnt|xmt|si|mc_cid|mc_eid|ref|ref_src)$/i.test(key)) {
        u.searchParams.delete(key);
      }
    });
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    return u.href;
  } catch {
    return raw;
  }
}

function mdvPad(n, width = 3) {
  return String(n).padStart(width, '0');
}

function mdvArrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function mdvBlobToDataUrl(blob) {
  const base64 = mdvArrayBufferToBase64(await blob.arrayBuffer());
  return `data:${blob.type || 'application/octet-stream'};base64,${base64}`;
}

function mdvDataUrlToBlob(dataUrl) {
  const [head, data] = String(dataUrl).split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function mdvTodayDate() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function mdvFormatDateOnly(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return '';
    const ymd = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymd) {
      const y = Number(ymd[1]);
      const m = Number(ymd[2]);
      const day = Number(ymd[3]);
      const check = new Date(Date.UTC(y, m - 1, day));
      if (check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === day) {
        return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
      }
      return '';
    }
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function mdvParseDomainList(input) {
  const lines = Array.isArray(input) ? input : String(input || '').split(/\r?\n/);
  return lines
    .map((line) => String(line || '').trim().toLowerCase().replace(/\.$/, ''))
    .filter((line) => line && !line.startsWith('#'));
}

function mdvIsPrivateIpv4(octets) {
  const [a, b] = octets;
  if (a === 10) return '10.0.0.0/8';
  if (a === 172 && b >= 16 && b <= 31) return '172.16.0.0/12';
  if (a === 192 && b === 168) return '192.168.0.0/16';
  if (a === 127) return '127.0.0.0/8';
  if (a === 169 && b === 254) return '169.254.0.0/16';
  return '';
}

function mdvExpandIpv6(host) {
  if (!host.includes(':')) return null;
  let value = host;
  const v4Tail = value.match(/:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4Tail) {
    const parts = v4Tail[1].split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return null;
    const h1 = ((parts[0] << 8) | parts[1]).toString(16);
    const h2 = ((parts[2] << 8) | parts[3]).toString(16);
    value = value.slice(0, v4Tail.index + 1) + `${h1}:${h2}`;
  }
  const sides = value.split('::');
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(':') : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  const fill = 8 - left.length - right.length;
  if (sides.length === 2 ? fill < 0 : left.length !== 8) return null;
  const groups = sides.length === 2 ? [...left, ...Array(fill).fill('0'), ...right] : left;
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

function mdvCheckBlockedUrl(rawUrl, customDomains = [], { checkPrivate = true } = {}) {
  let u;
  try { u = new URL(rawUrl); } catch { return { blocked: false, reason: '', match: '' }; }
  const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) return { blocked: false, reason: '', match: '' };

  for (const domain of mdvParseDomainList(customDomains)) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return { blocked: true, reason: `符合自訂封鎖網域：${domain}`, match: domain };
    }
  }

  if (!checkPrivate) return { blocked: false, reason: '', match: '' };

  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return { blocked: true, reason: '本機位址（localhost）', match: hostname };
  }
  if (hostname.endsWith('.local')) {
    return { blocked: true, reason: '區域網路網域（.local）', match: '.local' };
  }
  if (hostname.endsWith('.internal')) {
    return { blocked: true, reason: '內部網域（.internal）', match: '.internal' };
  }

  const ipv4 = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      const cidr = mdvIsPrivateIpv4(octets);
      if (cidr) return { blocked: true, reason: `私有／本機 IPv4 位址（${cidr}）`, match: cidr };
    }
  }

  const groups = mdvExpandIpv6(hostname);
  if (groups) {
    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) return { blocked: true, reason: '本機 IPv6 位址（::1）', match: '::1' };
    if ((groups[0] & 0xfe00) === 0xfc00) {
      return { blocked: true, reason: '私有 IPv6 位址（fc00::/7）', match: 'fc00::/7' };
    }
    if ((groups[0] & 0xffc0) === 0xfe80) {
      return { blocked: true, reason: '區域連結 IPv6 位址（fe80::/10）', match: 'fe80::/10' };
    }
    const isMappedV4 = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    if (isMappedV4) {
      const octets = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
      const cidr = mdvIsPrivateIpv4(octets);
      if (cidr) return { blocked: true, reason: `私有／本機 IPv4 映射位址（${cidr}）`, match: cidr };
    }
  }

  return { blocked: false, reason: '', match: '' };
}

const MDV_QUALITY_PATTERNS = [
  { label: 'Cloudflare', re: /\bcloudflare\b/i },
  { label: 'Just a moment', re: /just a moment/i },
  { label: 'Checking your browser', re: /checking your browser/i },
  { label: 'Enable JavaScript', re: /enable javascript/i },
  { label: 'Sign in to continue', re: /sign in to continue/i },
  { label: 'Log in', re: /\blog in\b/i },
  { label: 'Subscribe to read', re: /subscribe to read/i },
  { label: 'Members only', re: /members only/i },
  { label: '付費訂閱', re: /付費訂閱/ },
  { label: '登入後閱讀', re: /登入後閱讀/ }
];

function mdvCheckContentQuality(markdown, { usedSelection = false } = {}) {
  const warnings = [];
  const body = String(markdown || '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  const plain = body
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!usedSelection) {
    const cjkCount = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) || []).length;
    const withoutCjk = plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ');
    const wordCount = (withoutCjk.match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g) || []).length;
    if (cjkCount > 0 && cjkCount >= wordCount) {
      if (cjkCount < 300) {
        warnings.push(`正文過短（約 ${cjkCount} 個中文字），可能未完整擷取。`);
      }
    } else if (wordCount < 150) {
      warnings.push(`正文過短（約 ${wordCount} 個字詞），可能未完整擷取。`);
    }
  }

  const hits = MDV_QUALITY_PATTERNS.filter((p) => p.re.test(plain)).map((p) => p.label);
  if (hits.length) {
    warnings.push(`偵測到疑似登入牆或反爬蟲字樣（${hits.join('、')}），請確認內容是否完整。`);
  }

  return warnings;
}

/* 把擷取結果組成完整 Markdown（front matter + 標題 + 內文） */
function mdvComposeDocument(clip, settings) {
  const parts = [];
  if (settings.frontMatter) {
    if (settings.inboxMode) {
      parts.push(mdvFrontMatter({
        type: 'clipping',
        via: 'clipper',
        title: clip.title,
        url: mdvCleanUrl(clip.url),
        author: clip.byline,
        published: mdvFormatDateOnly(clip.publishedTime),
        fetched: mdvTodayDate()
      }, { unquotedKeys: ['type', 'via', 'published', 'fetched'] }));
    } else {
      parts.push(mdvFrontMatter({
        title: clip.title,
        source: clip.url,
        author: clip.byline,
        site: clip.siteName,
        published: clip.publishedTime,
        clipped: new Date().toISOString(),
        tags: clip.tags
      }));
    }
  }
  if (clip.title && !/^#\s/.test(clip.markdown || '')) parts.push(`# ${clip.title}\n`);
  parts.push(clip.markdown || '');
  return `${parts.join('\n').trim()}\n`;
}

function mdvFormatDate(value) {
  const date = value ? new Date(value) : new Date();
  const d = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}`
  };
}

/* 自訂檔名：{author} {date} {today} {time} {postId} {preview} {title} {site} */
function mdvApplyTemplate(template, vars) {
  const { date, time } = mdvFormatDate(vars.published);
  const map = {
    author: String(vars.author || '').replace(/^@/, ''),
    date,
    today: mdvTodayDate(),
    time,
    postId: vars.postId || '',
    preview: Array.from(String(vars.preview || '').replace(/\s+/g, ' ').trim()).slice(0, 20).join(''),
    title: vars.title || '',
    site: vars.site || ''
  };
  const filled = String(template || '{title}').replace(/\{(\w+)\}/g, (m, key) => (key in map ? map[key] : m));
  return mdvSanitizeFilename(filled.replace(/_+/g, '_').replace(/^_|_$/g, ''), 90);
}

function mdvNewId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    MDV_DEFAULTS, MDV_BLOCKED_DOMAINS_KEY, mdvSanitizeFilename, mdvSanitizePath,
    mdvExtractImageUrls, mdvReplaceImageUrl, mdvExtractVideoUrls, mdvEmbedVideo, mdvRestoreVideoLink, mdvGuessExt, mdvFrontMatter,
    mdvCleanUrl, mdvPad, mdvTodayDate, mdvFormatDateOnly, mdvParseDomainList,
    mdvCheckBlockedUrl, mdvCheckContentQuality, mdvComposeDocument, mdvApplyTemplate
  };
}
