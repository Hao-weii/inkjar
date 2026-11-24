/* Inkjar 共用工具：設定、檔名、Markdown 圖片處理 */
/* 在 service worker（importScripts）與擴充頁面（<script>）都可使用 */

const MDV_DEFAULTS = Object.freeze({
  imageMode: 'download',      // 'remote' 保留網址 | 'download' 下載到資料夾 | 'base64' 嵌入
  destination: 'downloads',   // 'downloads' 下載資料夾 | 'ask' 每次詢問 | 'folder' 指定資料夾
  rootFolder: 'Inkjar',       // 下載資料夾（在瀏覽器下載資料夾底下）
  imageFolder: 'images',      // 圖片子資料夾名稱
  perClipFolder: true,        // 每次剪輯各自一個資料夾
  frontMatter: true,          // 檔案開頭加 YAML front matter
  preferSelection: true,      // 有選取文字時只轉換選取範圍
  packAsZip: false,           // 下載時打包成單一 ZIP
  webNameTemplate: '{title}',
  threadsButtons: true,       // 在 Threads 貼文顯示下載按鈕
  threadsNameTemplate: '{author}_{date}_{postId}',
  vaultCacheImages: true      // 存入收藏庫時一併保存圖片
});

async function mdvGetSettings() {
  try {
    const stored = await chrome.storage.sync.get(MDV_DEFAULTS);
    return { ...MDV_DEFAULTS, ...stored };
  } catch {
    return { ...MDV_DEFAULTS };
  }
}

function mdvSanitizeFilename(name, max = 80) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|#^\[\]\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  const sliced = Array.from(cleaned).slice(0, max).join('').trim();
  return sliced || 'untitled';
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

function mdvFrontMatter(fields) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      lines.push(`${key}:`);
      value.forEach((v) => lines.push(`  - ${mdvYamlValue(v)}`));
    } else {
      lines.push(`${key}: ${mdvYamlValue(value)}`);
    }
  }
  lines.push('---', '');
  return lines.join('\n');
}

/* 移除追蹤參數，Threads 連結只保留路徑 */
function mdvCleanUrl(raw) {
  try {
    const u = new URL(raw);
    if (/(^|\.)threads\.(com|net)$/i.test(u.hostname)) {
      return `https://www.threads.com${u.pathname.replace(/\/$/, '')}`;
    }
    [...u.searchParams.keys()].forEach((key) => {
      if (/^utm_|^(fbclid|gclid|igsh|igshid|xmt|si|mc_cid|mc_eid|ref_src)$/i.test(key)) {
        u.searchParams.delete(key);
      }
    });
    u.hash = '';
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

/* 把擷取結果組成完整 Markdown（front matter + 標題 + 內文） */
function mdvComposeDocument(clip, settings) {
  const parts = [];
  if (settings.frontMatter) {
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

/* 自訂檔名：{author} {date} {time} {postId} {preview} {title} {site} */
function mdvApplyTemplate(template, vars) {
  const { date, time } = mdvFormatDate(vars.published);
  const map = {
    author: String(vars.author || '').replace(/^@/, ''),
    date,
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
    MDV_DEFAULTS, mdvSanitizeFilename, mdvSanitizePath, mdvExtractImageUrls,
    mdvReplaceImageUrl, mdvGuessExt, mdvFrontMatter, mdvCleanUrl, mdvPad,
    mdvComposeDocument, mdvApplyTemplate
  };
}
