/* Inkjar 彈出視窗 */
const $ = (id) => document.getElementById(id);

const state = {
  tabId: null,
  clip: null,
  settings: null,
  folder: null,
  busy: false,
  blocked: null,
  blockOverride: false,
  notices: []
};

function setStatus(text, tone = '') {
  $('status').textContent = text;
  $('status').dataset.tone = tone;
}

function send(message) {
  return chrome.runtime.sendMessage(message).then((response) => response || { ok: false, error: '沒有回應' });
}

function setBusy(busy) {
  state.busy = busy;
  const ready = Boolean(state.clip) && !busy;
  const locked = Boolean(state.blocked?.blocked && !state.blockOverride);
  $('download').disabled = !ready || locked;
  $('copy').disabled = !ready;
  $('save').disabled = !ready;
}

function renderBlockAlert() {
  const box = $('blockAlert');
  if (!state.blocked?.blocked) {
    box.hidden = true;
    $('blockText').textContent = '';
    return;
  }
  $('blockText').textContent = `已阻擋存檔：${state.blocked.reason}。此頁面可能包含內部或本機資訊。`;
  box.hidden = false;
}

function renderNotices() {
  const list = $('noticeList');
  list.textContent = '';
  if (!state.notices.length) {
    list.hidden = true;
    return;
  }
  state.notices.forEach((text) => {
    const p = document.createElement('p');
    p.className = 'notice-item';
    p.textContent = text;
    list.appendChild(p);
  });
  list.hidden = false;
}

function currentMode() {
  return $('imageMode').value || 'download';
}

function charCount(markdown) {
  const body = markdown.replace(/^---[\s\S]*?\n---\n/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  return body.replace(/\s+/g, '').length;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/* ---------- 標頭資訊與預覽 ---------- */
function updateMeta() {
  const meta = $('meta');
  meta.textContent = '';
  if (!state.clip) return;
  const md = $('markdown').value;
  const images = mdvExtractImageUrls(md).length;
  [hostOf(state.clip.url), `約 ${charCount(md).toLocaleString('zh-TW')} 字`, `${images} 張圖片`].forEach((text) => {
    if (!text) return;
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = text;
    meta.appendChild(chip);
  });
  meta.title = state.clip.url;
}

function parseFrontMatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { fields: {}, body: markdown };
  const fields = {};
  match[1].split(/\r?\n/).forEach((line) => {
    const m = line.match(/^(\w+):\s*"?(.*?)"?\s*$/);
    if (m && m[2]) fields[m[1]] = m[2].replace(/\\"/g, '"');
  });
  return { fields, body: markdown.slice(match[0].length) };
}

function renderPreview() {
  const preview = $('preview');
  preview.textContent = '';
  const markdown = $('markdown').value;
  if (!markdown.trim()) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = '轉換結果會顯示在這裡。';
    preview.appendChild(empty);
    return;
  }
  const parsed = parseFrontMatter(markdown);
  const { fields } = parsed;
  /* 標題已經顯示在上方，預覽裡就不再重複第一個 # 標題 */
  const body = parsed.body.replace(/^\s*# .*\n?/, '');
  const info = [fields.author, fields.site, (fields.published || '').slice(0, 10)].filter(Boolean);
  if (info.length) {
    const fm = document.createElement('div');
    fm.className = 'fm';
    info.forEach((text) => {
      const span = document.createElement('span');
      span.textContent = text;
      fm.appendChild(span);
    });
    preview.appendChild(fm);
  }
  /* 網頁內容不可信：先轉 HTML，再用 DOMPurify 清掉腳本與事件屬性 */
  const html = DOMPurify.sanitize(marked.parse(body, { gfm: true, breaks: false }), {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'],
    FORBID_ATTR: ['style']
  });
  const holder = document.createElement('div');
  holder.innerHTML = html;
  holder.querySelectorAll('a[href]').forEach((a) => {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });
  holder.querySelectorAll('img').forEach((img) => {
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
  });
  preview.append(...holder.childNodes);
}

let renderTimer = 0;
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderPreview, 250);
}

function selectTab(which) {
  const previewOn = which === 'preview';
  $('tabPreview').setAttribute('aria-selected', String(previewOn));
  $('tabMarkdown').setAttribute('aria-selected', String(!previewOn));
  $('preview').hidden = !previewOn;
  $('markdownPane').hidden = previewOn;
  if (previewOn) renderPreview();
}

/* ---------- 按鈕文字與存放位置 ---------- */
function updateDownloadLabel() {
  const mode = currentMode();
  const images = mdvExtractImageUrls($('markdown').value).length;
  const dest = state.settings?.destination;
  let label = '下載 Markdown';
  if (dest === 'folder') label = mode === 'download' && images ? `存到資料夾（含 ${images} 張圖片）` : '存到資料夾';
  else if (state.settings?.packAsZip || (dest === 'ask' && mode === 'download' && images)) label = '下載 ZIP';
  else if (mode === 'download' && images) label = `下載 .md 與 ${images} 張圖片`;
  $('downloadLabel').textContent = label;
}

function updateDestText() {
  const s = state.settings;
  let text = `存到 下載 / ${s.rootFolder}`;
  if (s.destination === 'ask') text = '每次下載時選擇存放位置';
  if (s.destination === 'folder') text = state.folder ? `存到 ${state.folder.name}` : '尚未選擇資料夾';
  if (s.inboxMode) text = `${text}（Inbox 扁平模式）`;
  $('destText').textContent = text;
}

async function updateModeHint() {
  const hint = $('modeHint');
  hint.hidden = true;
  hint.textContent = '';
  if (currentMode() !== 'base64' && state.settings?.destination !== 'folder') return;
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (granted) return;
  hint.append(currentMode() === 'base64'
    ? '嵌入圖片需要讀取各網站圖片的權限，未授權的圖片會保留網址。'
    : '存到資料夾時，下載圖片需要讀取各網站圖片的權限，未授權的圖片會保留網址。');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link-btn';
  button.textContent = '授予權限';
  button.addEventListener('click', async () => {
    const ok = await chrome.permissions.request({ origins: ['<all_urls>'] });
    if (ok) updateModeHint();
  });
  hint.append(' ', button);
  hint.hidden = false;
}

/* 標題改了，同步改 Markdown 裡的 front matter 與第一個 # 標題 */
function syncTitle(newTitle) {
  const textarea = $('markdown');
  let md = textarea.value;
  const quoted = `"${newTitle.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  md = md.replace(/^(---\n[\s\S]*?^title: ).*$/m, `$1${quoted}`);
  md = md.replace(/^# .*$/m, `# ${newTitle}`);
  textarea.value = md;
  state.clip.title = newTitle;
  renderPreview();
}

async function getBlockedDomains() {
  try {
    const data = await chrome.storage.local.get(MDV_BLOCKED_DOMAINS_KEY);
    return data[MDV_BLOCKED_DOMAINS_KEY] || '';
  } catch {
    return '';
  }
}

async function findFolderDuplicate(folder, targetUrl) {
  if (!folder || typeof folder.entries !== 'function') return null;
  if (typeof folder.queryPermission === 'function') {
    const state = await folder.queryPermission({ mode: 'read' });
    if (state !== 'granted') return null;
  }
  const cleanTarget = mdvCleanUrl(targetUrl);
  if (!cleanTarget) return null;
  try {
    for await (const [name, handle] of folder.entries()) {
      if (handle.kind !== 'file' || !/\.md$/i.test(name)) continue;
      try {
        const file = await handle.getFile();
        const head = await file.slice(0, 4096).text();
        const { fields } = parseFrontMatter(head);
        const existingUrl = fields.url || fields.source;
        if (existingUrl && mdvCleanUrl(existingUrl) === cleanTarget) {
          const at = mdvFormatDateOnly(fields.fetched || fields.clipped) || mdvFormatDateOnly(file.lastModified);
          return { at, name };
        }
      } catch { /* skip unreadable file */ }
    }
  } catch { /* skip folder scan error */ }
  return null;
}

async function runClipChecks(result) {
  const customDomains = await getBlockedDomains();
  state.blockOverride = false;
  $('blockOverride').checked = false;
  state.blocked = mdvCheckBlockedUrl(result.url, customDomains, { checkPrivate: Boolean(state.settings.inboxMode) });
  renderBlockAlert();
  setBusy(state.busy);

  const notices = [];
  if (state.settings.inboxMode && !result.usedSelection) {
    notices.push(...mdvCheckContentQuality($('markdown').value, { usedSelection: result.usedSelection }));
  }

  let dup = null;
  try {
    const res = await send({ type: 'check-clipped', url: result.url });
    if (res.ok && res.clipped) dup = res.clipped;
  } catch { /* ignore */ }
  if (!dup && state.settings.destination === 'folder' && state.folder) {
    dup = await findFolderDuplicate(state.folder, result.url);
  }
  if (dup) {
    const dateStr = mdvFormatDateOnly(dup.at);
    notices.unshift(dateStr ? `曾於 ${dateStr} 剪藏過` : '先前已剪藏過這個網址');
  }

  state.notices = notices;
  renderNotices();
}

/* ---------- 擷取 ---------- */
async function clip({ preferSelection }) {
  $('sheet').setAttribute('aria-busy', 'true');
  state.blocked = null;
  state.blockOverride = false;
  $('blockOverride').checked = false;
  renderBlockAlert();
  state.notices = [];
  renderNotices();
  setBusy(true);
  setStatus('');
  const result = await send({ type: 'clip', tabId: state.tabId, preferSelection });
  $('sheet').setAttribute('aria-busy', 'false');
  if (!result.ok) {
    state.clip = null;
    $('markdown').value = '';
    $('title').value = '';
    $('meta').textContent = '';
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = '無法轉換這個頁面';
    $('meta').appendChild(chip);
    renderPreview();
    setStatus(result.error || '轉換失敗', 'error');
    setBusy(false);
    return;
  }
  state.clip = result;
  $('title').value = result.title;
  $('markdown').value = mdvComposeDocument(result, state.settings);
  $('scopeRow').hidden = !result.usedSelection;
  updateMeta();
  updateDownloadLabel();
  renderPreview();
  await runClipChecks(result);
  setBusy(false);

  if (/(^|\.)threads\.(com|net)$/.test(new URL(result.url).hostname)) {
    setStatus('Threads 貼文建議用貼文旁的 Inkjar 按鈕，文字和圖片會更完整。');
  }
}

/* ---------- 動作 ---------- */
function currentClip() {
  return { ...state.clip, title: $('title').value.trim() || state.clip.title };
}

async function downloadToFolder() {
  if (!state.folder) {
    setStatus('還沒選擇要存的資料夾，請按「更改」到設定頁選擇。', 'error');
    return;
  }
  /* 這裡是使用者點擊後，可以跳出授權 */
  const allowed = await mdvEnsureFolderPermission(state.folder, true);
  if (!allowed) {
    setStatus(`沒有「${state.folder.name}」的寫入權限，請再按一次並選擇允許。`, 'error');
    return;
  }
  setStatus('正在準備檔案…');
  const result = await send({ type: 'export-web', clip: currentClip(), markdown: $('markdown').value, mode: currentMode(), target: 'folder' });
  if (!result.ok) { setStatus(result.error || '儲存失敗', 'error'); return; }
  try {
    const path = await mdvWriteBundleToFolder(state.folder, result.bundle);
    const clipData = currentClip();
    await send({ type: 'record-clipped', url: clipData.url, title: clipData.title });
    const failed = result.failed?.length ? `，${result.failed.length} 張圖片保留原網址` : '';
    setStatus(`已存到「${path}」${failed}`, failed ? '' : 'ok');
  } catch (error) {
    setStatus(`寫入資料夾失敗：${error.message}`, 'error');
  }
}

async function onDownload() {
  setBusy(true);
  try {
    if (state.settings.destination === 'folder') {
      await downloadToFolder();
      return;
    }
    setStatus('正在準備檔案…');
    const result = await send({ type: 'export-web', clip: currentClip(), markdown: $('markdown').value, mode: currentMode() });
    if (!result.ok) { setStatus(result.error || '下載失敗', 'error'); return; }
    const failed = result.failed?.length ? `，${result.failed.length} 張圖片沒抓到（保留原網址）` : '';
    if (result.asked) {
      setStatus(`已開啟另存新檔視窗${result.zip ? '（圖片一起打包成 ZIP）' : ''}${failed}`, failed ? '' : 'ok');
    } else {
      const where = result.zip
        ? `${state.settings.rootFolder}/${result.name}.zip`
        : (state.settings.inboxMode ? `${state.settings.rootFolder}/${result.name}.md` : `${state.settings.rootFolder}/${result.name}`);
      setStatus(`已下載到「下載/${where}」${failed}`, failed ? '' : 'ok');
    }
  } finally {
    setBusy(false);
  }
}

async function onCopy() {
  setBusy(true);
  let text = $('markdown').value;
  let note = '';
  if (currentMode() === 'base64') {
    setStatus('正在嵌入圖片…');
    const rendered = await send({ type: 'render', markdown: text, mode: 'base64' });
    if (rendered.ok) {
      text = rendered.markdown;
      if (rendered.failed?.length) note = `，${rendered.failed.length} 張圖片保留網址`;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`已複製 Markdown${note}`, 'ok');
  } catch {
    setStatus('無法寫入剪貼簿，請到 Markdown 分頁手動複製', 'error');
  }
  setBusy(false);
}

async function onSave() {
  setBusy(true);
  setStatus('正在存入收藏庫…');
  const result = await send({ type: 'save-web', clip: currentClip(), markdown: $('markdown').value });
  setBusy(false);
  if (!result.ok) { setStatus(result.error || '收藏失敗', 'error'); return; }
  const images = result.imageCount ? `，離線保存 ${result.cached}/${result.imageCount} 張圖片` : '';
  setStatus(`${result.updated ? '已更新收藏' : '已存入收藏庫'}${images}`, 'ok');
}

async function init() {
  state.settings = await mdvGetSettings();
  state.folder = state.settings.destination === 'folder' ? await mdvGetFolder() : null;
  $('imageMode').value = state.settings.inboxMode ? 'remote' : state.settings.imageMode;
  updateDestText();
  updateModeHint();

  $('imageMode').addEventListener('change', async () => {
    await chrome.storage.sync.set({ imageMode: currentMode() });
    updateDownloadLabel();
    updateModeHint();
  });
  $('blockOverride').addEventListener('change', () => {
    state.blockOverride = $('blockOverride').checked;
    setBusy(state.busy);
  });
  $('tabPreview').addEventListener('click', () => selectTab('preview'));
  $('tabMarkdown').addEventListener('click', () => selectTab('markdown'));
  $('markdown').addEventListener('input', () => { updateMeta(); updateDownloadLabel(); scheduleRender(); });
  $('title').addEventListener('change', () => { if (state.clip) syncTitle($('title').value.trim() || state.clip.title); });
  $('title').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.currentTarget.blur(); });
  $('download').addEventListener('click', onDownload);
  $('copy').addEventListener('click', onCopy);
  $('save').addEventListener('click', onSave);
  $('clipWhole').addEventListener('click', () => clip({ preferSelection: false }));
  $('openVault').addEventListener('click', () => { send({ type: 'open-vault' }); window.close(); });
  $('openOptions').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
  $('changeDest').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#destination') });
    window.close();
  });

  const params = new URLSearchParams(location.search);
  if (params.get('tabId')) {
    state.tabId = Number(params.get('tabId')); // 測試用：指定分頁
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    state.tabId = tab?.id;
  }
  if (!state.tabId) { setStatus('找不到目前的分頁', 'error'); return; }
  await clip({ preferSelection: state.settings.preferSelection });
}

init();
