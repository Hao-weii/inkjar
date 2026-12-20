/* Inkjar service worker：擷取、組檔、下載、收藏庫 */
importScripts('shared/common.js', 'shared/db.js');

const VAULT_IMAGE_LIMIT = 40;
const VAULT_IMAGE_MAX_BYTES = 12 * 1024 * 1024;

/* ---------- Offscreen：建立 Blob URL 與 ZIP ---------- */
let offscreenCreating = null;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['BLOBS'],
      justification: '建立 Markdown 與 ZIP 檔案的下載連結'
    }).finally(() => { offscreenCreating = null; });
  }
  await offscreenCreating;
}

async function offscreenTask(task) {
  await ensureOffscreen();
  const response = await chrome.runtime.sendMessage({ target: 'offscreen', ...task });
  if (!response || response.error) throw new Error(response?.error || '背景處理失敗');
  return response;
}

/* 同樣的資料夾名稱永遠換成同樣的英數名稱，讓 .md 與圖片仍在同一個資料夾 */
function asciiFallback(part) {
  if (/^[\x20-\x7e]+$/.test(part)) return part;
  let hash = 2166136261;
  for (const ch of part) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
  const ext = (part.match(/\.[a-z0-9]{1,5}$/i) || [''])[0];
  return `clip-${hash.toString(36)}${ext}`;
}

async function startDownload(url, filename, conflictAction = 'uniquify', saveAs = false) {
  try {
    return await chrome.downloads.download({ url, filename, conflictAction, saveAs });
  } catch (error) {
    if (!/invalid filename/i.test(String(error.message))) throw error;
    /* 少數系統不接受某些字元：改用英數檔名再試一次 */
    const safe = filename.split('/').map(asciiFallback).join('/');
    return chrome.downloads.download({ url, filename: safe, conflictAction, saveAs });
  }
}

/* 「每次詢問」時只跳一次另存視窗：有多個檔案就打包成 ZIP */
function askMode(settings) {
  return settings.destination === 'ask';
}

/* ---------- 圖片處理 ---------- */
async function fetchAsDataUrl(url) {
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (!/^image\//.test(blob.type) && !/\.(jpe?g|png|gif|webp|avif|svg)(\?|$)/i.test(url)) {
    throw new Error('不是圖片');
  }
  return mdvBlobToDataUrl(blob);
}

function mimeOfDataUrl(dataUrl) {
  return (String(dataUrl).match(/^data:([^;,]+)/) || [])[1] || '';
}

function mdPath(path) {
  return path.replace(/ /g, '%20');
}

/* 依圖片模式把 Markdown 轉成「檔案組」：markdown + 需要一起下載的資產 */
async function buildBundle(markdown, { mode, imageFolder, cached = {}, extraAssets = [] }) {
  let md = markdown;
  const assets = [];
  const failed = [];
  /* 副檔名是影片的不算圖片，避免重複下載 */
  const videos = mdvExtractVideoUrls(markdown);
  const urls = mdvExtractImageUrls(markdown).filter((url) => !videos.includes(url));

  if (mode === 'download') {
    videos.forEach((url, index) => {
      const ext = url.split(/[?#]/)[0].split('.').pop().toLowerCase();
      const rel = `${imageFolder}/video-${mdvPad(index + 1)}.${ext}`;
      assets.push({ path: rel, url, video: true });
      md = mdvEmbedVideo(md, url, mdPath(rel));
    });
    urls.forEach((url, index) => {
      const cachedDataUrl = cached[url];
      const ext = mdvGuessExt(url, cachedDataUrl ? mimeOfDataUrl(cachedDataUrl) : '');
      const rel = `${imageFolder}/${mdvPad(index + 1)}.${ext}`;
      assets.push(cachedDataUrl ? { path: rel, dataUrl: cachedDataUrl } : { path: rel, url });
      md = mdvReplaceImageUrl(md, url, mdPath(rel));
    });
  } else if (mode === 'base64') {
    for (const url of urls) {
      try {
        const dataUrl = cached[url] || await fetchAsDataUrl(url);
        md = mdvReplaceImageUrl(md, url, dataUrl);
      } catch (error) {
        failed.push(url);
      }
    }
  }
  return { markdown: md, assets: assets.concat(extraAssets), failed, imageCount: urls.length };
}

/* 把檔案組交給瀏覽器下載：散檔放進資料夾，或打包成 ZIP */
async function deliverBundle(bundle, { dir, mdName, zip, zipPath, saveAs = false }) {
  if (saveAs && bundle.assets.length) zip = true;
  if (zip) {
    const files = [{ path: mdName, text: bundle.markdown }].concat(
      bundle.assets.map((asset) => ({ path: asset.path, url: asset.url, dataUrl: asset.dataUrl }))
    );
    const result = await offscreenTask({ type: 'zip', files });
    await startDownload(result.url, zipPath, 'uniquify', saveAs);
    return { zip: true, failed: bundle.failed.concat(result.failed.map((f) => f.url || f.path)) };
  }
  if (saveAs) {
    const { url } = await offscreenTask({ type: 'blob-url', text: bundle.markdown });
    await startDownload(url, `${dir}/${mdName}`, 'uniquify', true);
    return { zip: false, failed: bundle.failed };
  }
  for (const asset of bundle.assets) {
    try {
      const url = asset.dataUrl ? (await offscreenTask({ type: 'blob-url', dataUrl: asset.dataUrl })).url : asset.url;
      await startDownload(url, `${dir}/${asset.path}`, 'overwrite');
    } catch (error) {
      bundle.failed.push(asset.url || asset.path);
    }
  }
  const { url } = await offscreenTask({ type: 'blob-url', text: bundle.markdown });
  await startDownload(url, `${dir}/${mdName}`);
  return { failed: bundle.failed };
}

function rootFolder(settings) {
  return mdvSanitizePath(settings.rootFolder) || 'Inkjar';
}

/* ---------- Threads URL 判斷 ---------- */
function parseThreadsPostId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!/(^|\.)threads\.(com|net)$/i.test(u.hostname)) return '';
    const m = u.pathname.match(/^(?:\/@[^/]+)?\/post\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  } catch {
    return '';
  }
}

function isThreadsPostUrl(rawUrl) {
  return Boolean(parseThreadsPostId(rawUrl));
}

async function clipThreadsTab(tabId, { preferSelection = true } = {}) {
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabId, { type: 'threads-clip-current', preferSelection });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['shared/common.js', 'content/threads.js']
      });
      res = await chrome.tabs.sendMessage(tabId, { type: 'threads-clip-current', preferSelection });
    } catch {
      return null;
    }
  }
  if (!res) return null;
  if (res.hasSelection) return { fallbackToSelection: true };
  if (!res.ok || !res.post) return null;
  const settings = await mdvGetSettings();
  const post = res.post;
  return {
    ok: true,
    source: 'threads',
    post,
    url: mdvCleanUrl(post.url),
    title: threadsTitle(post),
    byline: post.author ? `@${post.author}` : '',
    siteName: 'Threads',
    publishedTime: post.published || '',
    excerpt: String(post.text || '').slice(0, 160),
    usedSelection: false,
    markdown: threadsBody(post),
    composedMarkdown: threadsMarkdown(post, settings)
  };
}

/* ---------- 一般網頁 ---------- */
async function clipTab(tabId, { selectionOnly = false, preferSelection = true } = {}) {
  try {
    if (!selectionOnly) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (isThreadsPostUrl(tab?.url)) {
        const threadsClip = await clipThreadsTab(tabId, { preferSelection });
        if (threadsClip && !threadsClip.fallbackToSelection) return threadsClip;
      }
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['lib/Readability.js', 'lib/turndown.js', 'lib/turndown-plugin-gfm.js', 'content/clipper.js']
    });
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (options) => window.__mdvClip(options),
      args: [{ selectionOnly, preferSelection }]
    });
    return injection?.result || { ok: false, error: '無法讀取頁面內容' };
  } catch (error) {
    const message = String(error.message || error);
    if (/Cannot access|chrome:\/\/|extensions gallery|edge:\/\//i.test(message)) {
      return { ok: false, error: '這個頁面是瀏覽器保護頁面，擴充功能無法讀取。' };
    }
    return { ok: false, error: message };
  }
}

/* 把檔案組的遠端圖片抓成 data URL（給「指定資料夾」用）；抓不到的改回原始網址 */
async function inlineAssets(bundle) {
  const files = [];
  for (const asset of bundle.assets) {
    if (asset.dataUrl) { files.push({ path: asset.path, dataUrl: asset.dataUrl }); continue; }
    /* 影片可能很大，不經訊息傳遞，交給寫檔的擴充頁面自己抓 */
    if (asset.video) { files.push(asset); continue; }
    try {
      files.push({ path: asset.path, dataUrl: await fetchAsDataUrl(asset.url) });
    } catch {
      bundle.markdown = mdvReplaceImageUrl(bundle.markdown, mdPath(asset.path), asset.url);
      bundle.failed.push(asset.url);
    }
  }
  return files;
}

async function recordClippedUrl(url, title = '') {
  const clean = mdvCleanUrl(url);
  if (!clean || !/^https?:\/\//i.test(clean)) return;
  const { mdvClippedUrls = {} } = await chrome.storage.local.get('mdvClippedUrls');
  mdvClippedUrls[clean] = { at: Date.now(), title: String(title || '') };
  const trimmed = Object.fromEntries(
    Object.entries(mdvClippedUrls)
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0))
      .slice(0, 5000)
  );
  await chrome.storage.local.set({ mdvClippedUrls: trimmed });
}

async function checkClipped({ url }) {
  const clean = mdvCleanUrl(url);
  if (!clean) return { ok: true, clipped: null };
  const { mdvClippedUrls = {} } = await chrome.storage.local.get('mdvClippedUrls');
  const entry = mdvClippedUrls[clean];
  if (entry && entry.at) {
    return { ok: true, clipped: { at: entry.at, source: 'downloads' } };
  }
  const existing = await mdvDbFindByPostKey(`web:${clean}`);
  if (existing) {
    return { ok: true, clipped: { at: existing.savedAt || existing.updatedAt || Date.now(), source: 'vault' } };
  }
  const postId = parseThreadsPostId(clean);
  if (postId) {
    const existingThreads = await mdvDbFindByPostKey(`threads:${postId}`);
    if (existingThreads) {
      return { ok: true, clipped: { at: existingThreads.savedAt || existingThreads.updatedAt || Date.now(), source: 'vault' } };
    }
  }
  return { ok: true, clipped: null };
}

async function exportWeb({ clip, markdown, mode, target }) {
  const settings = await mdvGetSettings();
  const inbox = Boolean(settings.inboxMode);
  const imageMode = mode || (inbox ? settings.inboxImageMode : settings.imageMode);
  const nameTemplate = inbox ? '{today} {title}' : settings.webNameTemplate;
  const name = mdvApplyTemplate(nameTemplate, {
    title: clip.title, site: clip.siteName, published: clip.publishedTime
  });
  const root = rootFolder(settings);
  const zip = settings.packAsZip;
  const perFolder = inbox ? false : (zip || settings.perClipFolder);
  const imageFolder = perFolder ? (mdvSanitizeFilename(settings.imageFolder, 40) || 'images') : `${name}_files`;
  const bundle = await buildBundle(markdown, { mode: imageMode, imageFolder, cached: clip.cached || {} });

  /* 指定資料夾：由擴充頁面自己寫檔，這裡只負責把內容準備好 */
  if (target === 'folder') {
    const files = await inlineAssets(bundle);
    return {
      ok: true, name, imageCount: bundle.imageCount, failed: bundle.failed,
      bundle: { dirName: perFolder ? name : '', mdName: `${name}.md`, markdown: bundle.markdown, files }
    };
  }

  const result = await deliverBundle(bundle, {
    dir: perFolder ? `${root}/${name}` : root,
    mdName: `${name}.md`,
    zip,
    zipPath: `${root}/${name}.zip`,
    saveAs: askMode(settings)
  });
  await recordClippedUrl(clip.url, clip.title);
  return { ok: true, name, imageCount: bundle.imageCount, failed: result.failed, zip: result.zip, asked: askMode(settings) };
}

async function renderMarkdown({ markdown, mode }) {
  if (mode !== 'base64') return { ok: true, markdown };
  const bundle = await buildBundle(markdown, { mode: 'base64' });
  return { ok: true, markdown: bundle.markdown, failed: bundle.failed };
}

/* ---------- Threads ---------- */
/* 標題用作者＋第一行內文，收藏庫清單裡才分得出每一則 */
function threadsTitle(post) {
  const author = `@${post.author || 'unknown'}`;
  const firstLine = String(post.text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (!firstLine) return `${author} 的 Threads 貼文`;
  const chars = Array.from(firstLine);
  return `${author}：${chars.slice(0, 28).join('')}${chars.length > 28 ? '…' : ''}`;
}

/* 摘要取內文第一段，跳過 front matter、標題、圖片與過短的署名行 */
function excerptFromMarkdown(markdown, fallback = '') {
  if (fallback && Array.from(fallback).length >= 24) return fallback;
  const body = String(markdown || '').replace(/^---\n[\s\S]*?\n---\n/, '');
  const paragraph = body.split(/\n{2,}/).map((p) => p
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()).find((p) => Array.from(p).length >= 24);
  return Array.from(paragraph || fallback || '').slice(0, 160).join('');
}

function threadsBody(post, { imagePaths, videoPaths } = {}) {
  const parts = [];
  const title = threadsTitle(post);
  parts.push(`# ${title}\n`);
  const text = String(post.text || '').trim();
  /* 單一換行在 Markdown 會被吃掉：行尾加兩個空白保留；空行維持段落 */
  if (text) parts.push(`${text.replace(/([^\n])\n(?=[^\n])/g, '$1  \n')}\n`);
  (post.images || []).forEach((url, index) => {
    const target = imagePaths ? mdPath(imagePaths[index]) : url;
    parts.push(`![圖片 ${index + 1}](${target})`);
  });
  if ((post.images || []).length) parts.push('');
  (post.videos || []).forEach((video, index) => {
    if (videoPaths && videoPaths[index]) {
      parts.push(`🎬 [影片 ${index + 1}](${mdPath(videoPaths[index])})`);
    } else if (video.url) {
      parts.push(`🎬 [影片 ${index + 1}（原始網址，可能會過期）](${video.url})`);
    } else {
      parts.push(`🎬 影片 ${index + 1}：無法取得檔案，請到原貼文觀看`);
    }
  });
  if ((post.videos || []).length) parts.push('');
  if (post.url) parts.push(`---\n\n[在 Threads 查看原文](${post.url})`);
  return `${parts.join('\n').trim()}\n`;
}

function threadsMarkdown(post, settings, { imagePaths, videoPaths } = {}) {
  const parts = [];
  const title = threadsTitle(post);
  if (settings.frontMatter) {
    if (settings.inboxMode) {
      parts.push(mdvFrontMatter({
        type: 'clipping',
        via: 'clipper',
        title,
        url: mdvCleanUrl(post.url),
        author: post.author ? `@${post.author}` : '',
        published: mdvFormatDateOnly(post.published),
        fetched: mdvTodayDate()
      }, { unquotedKeys: ['type', 'via', 'published', 'fetched'] }));
    } else {
      parts.push(mdvFrontMatter({
        title,
        source: post.url,
        author: post.author ? `@${post.author}` : '',
        platform: 'Threads',
        post_id: post.postId,
        published: post.published,
        clipped: new Date().toISOString()
      }));
    }
  }
  parts.push(threadsBody(post, { imagePaths, videoPaths }));
  return `${parts.join('\n').trim()}\n`;
}

function threadsName(post, settings) {
  return mdvApplyTemplate(settings.threadsNameTemplate, {
    author: post.author, published: post.published, postId: post.postId, preview: post.text, title: threadsTitle(post)
  });
}

/* 整理一則 Threads 貼文要下載的檔案；prefix 用於批次 ZIP 內的子資料夾 */
function threadsAssets(post, { includeText, includeMedia, prefix = '' }) {
  const imagePaths = [];
  const videoPaths = [];
  const assets = [];
  if (includeMedia) {
    (post.images || []).forEach((url, index) => {
      const path = `images/${mdvPad(index + 1, 2)}.${mdvGuessExt(url)}`;
      imagePaths.push(path);
      assets.push({ path: `${prefix}${path}`, url });
    });
    (post.videos || []).forEach((video, index) => {
      if (!video.url) { videoPaths.push(''); return; }
      const ext = (String(video.url).match(/\.(mp4|webm|mov|m4v)(?:\?|$)/i) || [])[1] || 'mp4';
      const path = `videos/${mdvPad(index + 1, 2)}.${ext.toLowerCase()}`;
      videoPaths.push(path);
      assets.push({ path: `${prefix}${path}`, url: video.url });
    });
  }
  return { assets, imagePaths: includeMedia ? imagePaths : null, videoPaths: includeMedia ? videoPaths : null, includeText };
}

async function markDownloaded(postIds) {
  const { mdvDownloaded = {} } = await chrome.storage.local.get('mdvDownloaded');
  const now = Date.now();
  postIds.filter(Boolean).forEach((id) => { mdvDownloaded[id] = now; });
  /* 只保留最近 5000 筆，避免無限長大 */
  const trimmed = Object.fromEntries(Object.entries(mdvDownloaded).sort((a, b) => b[1] - a[1]).slice(0, 5000));
  await chrome.storage.local.set({ mdvDownloaded: trimmed });
}

async function threadsDownload({ post, kind }) {
  const settings = await mdvGetSettings();
  const root = rootFolder(settings);
  const name = threadsName(post, settings);
  const dir = `${root}/Threads/${name}`;

  if (kind === 'media') {
    const { assets } = threadsAssets(post, { includeMedia: true });
    if (!assets.length) return { ok: false, error: '這則貼文沒有可下載的圖片或影片' };
    if (askMode(settings) && assets.length > 1) {
      const zipped = await offscreenTask({ type: 'zip', files: assets });
      await startDownload(zipped.url, `${root}/Threads/${name}_媒體.zip`, 'uniquify', true);
      await markDownloaded([post.postId]);
      return { ok: true, count: assets.length, failed: zipped.failed.map((f) => f.url || f.path), zip: true };
    }
    const failed = [];
    for (const asset of assets) {
      try { await startDownload(asset.url, `${dir}/${asset.path.replace(/^(images|videos)\//, `${name}_`)}`, 'uniquify', askMode(settings)); }
      catch { failed.push(asset.url); }
    }
    await markDownloaded([post.postId]);
    return { ok: true, count: assets.length, failed };
  }

  const pack = threadsAssets(post, { includeText: true, includeMedia: true });
  const markdown = threadsMarkdown(post, settings, pack);
  const bundle = { markdown, assets: pack.assets, failed: [], imageCount: (post.images || []).length };
  const result = await deliverBundle(bundle, {
    dir, mdName: `${name}.md`, zip: settings.packAsZip, zipPath: `${root}/Threads/${name}.zip`, saveAs: askMode(settings)
  });
  await markDownloaded([post.postId]);
  return { ok: true, count: pack.assets.length, failed: result.failed, zip: Boolean(result.zip) };
}

async function threadsBatch({ posts, content }) {
  const settings = await mdvGetSettings();
  const includeText = content !== 'media';
  const includeMedia = content !== 'text';
  const files = [];
  const index = ['# Threads 批次下載', '', `共 ${posts.length} 則 · ${new Date().toLocaleString('zh-TW')}`, ''];
  const usedNames = new Set();

  posts.forEach((post) => {
    let name = threadsName(post, settings);
    while (usedNames.has(name)) name = `${name}_1`;
    usedNames.add(name);
    const pack = threadsAssets(post, { includeText, includeMedia, prefix: `${name}/` });
    files.push(...pack.assets);
    if (includeText) {
      files.push({ path: `${name}/${name}.md`, text: threadsMarkdown(post, settings, pack) });
      const preview = Array.from(String(post.text || '').replace(/\s+/g, ' ')).slice(0, 40).join('');
      index.push(`- [@${post.author}｜${preview || '（無文字）'}](${encodeURI(`${name}/${name}.md`)})`);
    }
  });
  if (includeText) files.unshift({ path: 'index.md', text: `${index.join('\n')}\n` });
  if (!files.length) return { ok: false, error: '收集到的貼文沒有可下載的內容' };

  const stamp = mdvFormatDate();
  const zipName = `Threads_${stamp.date}_${stamp.time}_${posts.length}則.zip`;
  const result = await offscreenTask({ type: 'zip', files });
  await startDownload(result.url, `${rootFolder(settings)}/Threads/${zipName}`, 'uniquify', askMode(settings));
  await markDownloaded(posts.map((p) => p.postId));
  return { ok: true, count: posts.length, failed: result.failed.map((f) => f.url || f.path), zipName };
}

/* ---------- 收藏庫 ---------- */
async function cacheImages(itemId, urls) {
  let cached = 0;
  for (const url of urls.slice(0, VAULT_IMAGE_LIMIT)) {
    try {
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!blob.size || blob.size > VAULT_IMAGE_MAX_BYTES) continue;
      await mdvDbPutImage({ key: `${itemId}|${url}`, itemId, url, blob, type: blob.type });
      cached += 1;
    } catch { /* 沒有權限或 CORS 失敗：保留遠端網址 */ }
  }
  return cached;
}

async function saveToVault(entry) {
  const settings = await mdvGetSettings();
  const existing = entry.postKey ? await mdvDbFindByPostKey(entry.postKey) : null;
  const now = Date.now();
  const item = {
    id: existing?.id || mdvNewId(),
    tags: existing?.tags || [],
    note: existing?.note || '',
    savedAt: existing?.savedAt || now,
    ...entry,
    updatedAt: now
  };
  if (existing) {
    item.tags = existing.tags;
    item.note = existing.note;
  }
  const urls = mdvExtractImageUrls(item.markdown);
  item.imageCount = urls.length;
  await mdvDbPutItem(item);
  let cached = 0;
  if (settings.vaultCacheImages && urls.length) {
    cached = await cacheImages(item.id, urls);
    item.cachedCount = cached;
    await mdvDbPutItem(item);
  }
  if (entry.postKey?.startsWith('threads:')) {
    const { mdvSaved = {} } = await chrome.storage.local.get('mdvSaved');
    mdvSaved[entry.postKey.slice(8)] = now;
    await chrome.storage.local.set({ mdvSaved });
  }
  return { ok: true, id: item.id, updated: Boolean(existing), imageCount: urls.length, cached };
}

async function saveThreadsPost({ post }) {
  const settings = await mdvGetSettings();
  return saveToVault({
    source: 'threads',
    postKey: `threads:${post.postId || post.url}`,
    title: threadsTitle(post),
    url: post.url,
    author: post.author ? `@${post.author}` : '',
    published: post.published || '',
    excerpt: String(post.text || '').slice(0, 160),
    markdown: threadsMarkdown(post, { ...settings, frontMatter: settings.frontMatter })
  });
}

async function saveWebClip({ clip, markdown }) {
  const isThreads = clip?.source === 'threads' && Boolean(clip.post?.postId);
  return saveToVault({
    source: isThreads ? 'threads' : 'web',
    postKey: isThreads ? `threads:${clip.post.postId}` : `web:${mdvCleanUrl(clip.url)}`,
    title: clip.title,
    url: clip.url,
    author: clip.byline || '',
    siteName: clip.siteName || '',
    published: clip.publishedTime || '',
    excerpt: excerptFromMarkdown(markdown, clip.excerpt || ''),
    markdown
  });
}

async function exportVaultItem({ id, mode, target }) {
  const item = await mdvDbGetItem(id);
  if (!item) return { ok: false, error: '找不到這筆收藏' };
  const images = await mdvDbImagesFor(id);
  const cached = {};
  for (const record of images) cached[record.url] = await mdvBlobToDataUrl(record.blob);
  return exportWeb({
    clip: { title: item.title, siteName: item.siteName, publishedTime: item.published, cached },
    markdown: item.markdown,
    mode,
    target
  });
}

/* ---------- 右鍵選單與工具列徽章 ---------- */
async function flashBadge(text, color) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
  } catch { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'mdv-page', title: '將此頁存成 Markdown', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'mdv-selection', title: '將選取內容存成 Markdown', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'mdv-vault', title: '存入 Inkjar 收藏庫', contexts: ['page', 'selection'] });
    chrome.contextMenus.create({ id: 'mdv-open-vault', title: '開啟收藏庫', contexts: ['action'] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'mdv-open-vault') {
    chrome.tabs.create({ url: chrome.runtime.getURL('vault/vault.html') });
    return;
  }
  if (!tab?.id) return;
  const settings = await mdvGetSettings();
  const clip = await clipTab(tab.id, {
    selectionOnly: info.menuItemId === 'mdv-selection',
    preferSelection: info.menuItemId !== 'mdv-page' && settings.preferSelection
  });
  if (!clip.ok) { flashBadge('!', '#b42318'); return; }
  const markdown = clip.composedMarkdown || mdvComposeDocument(clip, settings);
  try {
    if (info.menuItemId === 'mdv-vault') await saveWebClip({ clip, markdown });
    else await exportWeb({ clip, markdown });
    flashBadge('✓', '#1f7a4d');
  } catch (error) {
    console.error(error);
    flashBadge('!', '#b42318');
  }
});

/* ---------- 訊息路由 ---------- */
const handlers = {
  'clip': (msg) => clipTab(msg.tabId, msg),
  'export-web': exportWeb,
  'render': renderMarkdown,
  'save-web': saveWebClip,
  'check-clipped': checkClipped,
  'record-clipped': async ({ url, title }) => { await recordClippedUrl(url, title); return { ok: true }; },
  'threads-markdown': async ({ post }) => ({ ok: true, markdown: threadsMarkdown(post, await mdvGetSettings()) }),
  'threads-download': threadsDownload,
  'threads-batch': threadsBatch,
  'threads-save': saveThreadsPost,
  'vault-export': exportVaultItem,
  'open-vault': async () => { await chrome.tabs.create({ url: chrome.runtime.getURL('vault/vault.html') }); return { ok: true }; },
  'open-options': async () => { await chrome.runtime.openOptionsPage(); return { ok: true }; }
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;
  const handler = handlers[message.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message))
    .then(sendResponse, (error) => {
      console.error('[Inkjar]', message.type, error);
      sendResponse({ ok: false, error: String(error.message || error) });
    });
  return true;
});
