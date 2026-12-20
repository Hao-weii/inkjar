/* Inkjar 收藏庫頁面 */
const $ = (id) => document.getElementById(id);

const state = {
  items: [],
  selectedId: null,
  query: '',
  source: 'all',
  tag: '',
  objectUrls: [],
  thumbs: new Map(),
  saveTimer: 0
};

let statusTimer = 0;
function flash(text, tone = '') {
  const node = $('status');
  node.textContent = text;
  node.dataset.tone = tone;
  node.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => node.classList.remove('show'), 2600);
}

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function matches(item) {
  if (state.source !== 'all' && item.source !== state.source) return false;
  if (state.tag && !(item.tags || []).includes(state.tag)) return false;
  if (!state.query) return true;
  const hay = [item.title, item.author, item.excerpt, item.note, (item.tags || []).join(' '), item.markdown, item.url]
    .join('\n').toLowerCase();
  return state.query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}

async function thumbFor(item) {
  if (state.thumbs.has(item.id)) return state.thumbs.get(item.id);
  let url = '';
  if (item.cachedCount) {
    const images = await mdvDbImagesFor(item.id);
    if (images[0]) url = URL.createObjectURL(images[0].blob);
  }
  state.thumbs.set(item.id, url);
  return url;
}

function renderTags() {
  const all = new Map();
  state.items.forEach((item) => (item.tags || []).forEach((tag) => all.set(tag, (all.get(tag) || 0) + 1)));
  const box = $('tagFilter');
  box.textContent = '';
  [...all.entries()].sort((a, b) => b[1] - a[1]).forEach(([tag, n]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tag';
    button.textContent = `${tag} ${n}`;
    button.setAttribute('aria-pressed', String(state.tag === tag));
    button.addEventListener('click', () => {
      state.tag = state.tag === tag ? '' : tag;
      renderTags();
      renderList();
    });
    box.appendChild(button);
  });
}

async function renderList() {
  const list = $('list');
  list.textContent = '';
  const visible = state.items.filter(matches);
  $('count').textContent = `${state.items.length} 筆`;
  if (!visible.length) {
    const li = document.createElement('li');
    li.className = 'list-empty';
    li.textContent = state.items.length ? '沒有符合條件的收藏' : '還沒有收藏';
    list.appendChild(li);
    return;
  }
  for (const item of visible) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-item';
    button.dataset.id = item.id;
    button.setAttribute('aria-current', String(item.id === state.selectedId));

    const title = document.createElement('span');
    title.className = 't';
    title.textContent = item.title || '（無標題）';

    const sub = document.createElement('span');
    sub.className = 's';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = item.source === 'threads' ? 'Threads' : (hostOf(item.url) || '網頁');
    sub.append(badge, `${item.author ? `${item.author}，` : ''}${formatDate(item.savedAt)}`);

    const excerpt = document.createElement('span');
    excerpt.className = 'e';
    excerpt.textContent = item.note || item.excerpt || '';

    button.append(title, sub, excerpt);
    button.addEventListener('click', () => select(item.id));
    li.appendChild(button);
    list.appendChild(li);

    thumbFor(item).then((url) => {
      if (!url) return;
      const img = document.createElement('img');
      img.className = 'thumb';
      img.alt = '';
      img.src = url;
      button.appendChild(img);
    });
  }
}

function clearObjectUrls() {
  state.objectUrls.forEach((url) => URL.revokeObjectURL(url));
  state.objectUrls = [];
}

async function select(id) {
  await flushSave();
  state.selectedId = id;
  const item = state.items.find((i) => i.id === id);
  document.querySelectorAll('.list-item').forEach((el) => el.setAttribute('aria-current', String(el.dataset.id === id)));
  if (!item) {
    $('item').hidden = true;
    $('empty').hidden = false;
    return;
  }
  $('empty').hidden = true;
  $('item').hidden = false;
  $('itemTitle').value = item.title || '';
  $('itemTags').value = (item.tags || []).join(', ');
  $('itemNote').value = item.note || '';
  $('itemMarkdown').value = item.markdown || '';
  const fm = (item.markdown || '').match(/^---\n[\s\S]*?\n---\n\n?/);
  const lineHeight = parseFloat(getComputedStyle($('itemMarkdown')).lineHeight) || 21;
  $('itemMarkdown').scrollTop = fm ? (fm[0].split('\n').length - 1) * lineHeight : 0;
  $('saveState').textContent = item.updatedAt ? `最後更新 ${formatDate(item.updatedAt)}` : '';

  const meta = $('itemMeta');
  meta.textContent = '';
  const source = item.source === 'threads' ? 'Threads' : hostOf(item.url);
  meta.append(`${source}${item.author ? `，${item.author}` : ''}，收藏於 ${formatDate(item.savedAt)}`);
  $('openSource').href = item.url || '#';
  $('openSource').hidden = !item.url;

  clearObjectUrls();
  const gallery = $('gallery');
  gallery.textContent = '';
  const images = await mdvDbImagesFor(id);
  images.forEach((record) => {
    const url = URL.createObjectURL(record.blob);
    state.objectUrls.push(url);
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    gallery.appendChild(img);
  });
  const total = mdvExtractImageUrls(item.markdown).length;
  $('mdInfo').textContent = total ? `${total} 張圖片，離線保存 ${images.length} 張` : '';
}

function scheduleSave() {
  $('saveState').textContent = '編輯中…';
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSave, 600);
}

async function flushSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = 0;
  const item = state.items.find((i) => i.id === state.selectedId);
  if (!item || $('item').hidden) return;
  const next = {
    title: $('itemTitle').value.trim() || item.title,
    tags: $('itemTags').value.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
    note: $('itemNote').value,
    markdown: $('itemMarkdown').value
  };
  const changed = next.title !== item.title || next.note !== item.note || next.markdown !== item.markdown
    || JSON.stringify(next.tags) !== JSON.stringify(item.tags || []);
  if (!changed) return;
  Object.assign(item, next, { updatedAt: Date.now() });
  await mdvDbPutItem(item);
  $('saveState').textContent = '已儲存';
  renderTags();
  const row = document.querySelector(`.list-item[data-id="${item.id}"] .t`);
  if (row) row.textContent = item.title;
}

async function load(selectId) {
  state.items = await mdvDbAllItems();
  renderTags();
  await renderList();
  const target = selectId || state.selectedId || state.items[0]?.id;
  if (target) await select(target);
  else { $('item').hidden = true; $('empty').hidden = false; }
}

async function onDownload() {
  await flushSave();
  const settings = await mdvGetSettings();
  const toFolder = settings.destination === 'folder';
  let folder = null;
  if (toFolder) {
    folder = await mdvGetFolder();
    if (!folder) { flash('還沒選擇要存的資料夾，請到設定頁選擇', 'error'); return; }
    if (!(await mdvEnsureFolderPermission(folder, true))) { flash(`沒有「${folder.name}」的寫入權限`, 'error'); return; }
  }
  flash('正在準備檔案…');
  const result = await chrome.runtime.sendMessage({
    type: 'vault-export', id: state.selectedId, mode: settings.inboxMode ? settings.inboxImageMode : settings.imageMode, target: toFolder ? 'folder' : undefined
  });
  if (!result?.ok) { flash(result?.error || '下載失敗', 'error'); return; }
  const failed = result.failed?.length ? `，${result.failed.length} 個檔案失敗` : '';
  if (toFolder) {
    try {
      const path = await mdvWriteBundleToFolder(folder, result.bundle);
      const missed = (result.failed?.length || 0) + result.bundle.failed.length;
      flash(`已存到「${path}」${missed ? `，${missed} 個檔案失敗` : ''}`, missed ? '' : 'ok');
    } catch (error) {
      flash(`寫入資料夾失敗：${error.message}`, 'error');
    }
    return;
  }
  flash(result.asked ? `已開啟另存新檔視窗${failed}` : `已下載「${result.name}」${failed}`, failed ? '' : 'ok');
}

async function onCopy() {
  await navigator.clipboard.writeText($('itemMarkdown').value);
  flash('已複製 Markdown', 'ok');
}

async function onDelete() {
  const item = state.items.find((i) => i.id === state.selectedId);
  if (!item) return;
  if (!confirm(`要刪除「${item.title}」嗎？離線圖片也會一起刪除，無法復原。`)) return;
  clearTimeout(state.saveTimer);
  await mdvDbDeleteItem(item.id);
  if (item.postKey?.startsWith('threads:')) {
    const { mdvSaved = {} } = await chrome.storage.local.get('mdvSaved');
    delete mdvSaved[item.postKey.slice(8)];
    await chrome.storage.local.set({ mdvSaved });
  }
  const index = state.items.findIndex((i) => i.id === item.id);
  state.selectedId = null;
  state.thumbs.delete(item.id);
  const next = state.items[index + 1] || state.items[index - 1];
  await load(next?.id);
  flash('已刪除', 'ok');
}

async function exportAll() {
  await flushSave();
  flash('正在匯出…');
  const items = await mdvDbAllItems();
  const images = [];
  for (const record of await mdvDbAllImages()) {
    images.push({ key: record.key, itemId: record.itemId, url: record.url, dataUrl: await mdvBlobToDataUrl(record.blob) });
  }
  const json = JSON.stringify({ app: 'Inkjar', version: 1, exportedAt: new Date().toISOString(), items, images });
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const stamp = mdvFormatDate();
  await chrome.downloads.download({ url, filename: `Inkjar/Inkjar-備份-${stamp.date}.json`, conflictAction: 'uniquify', saveAs: false });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  flash(`已匯出 ${items.length} 筆收藏`, 'ok');
}

async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'Inkjar' || !Array.isArray(data.items)) throw new Error('不是 Inkjar 備份檔');
    for (const item of data.items) await mdvDbPutItem(item);
    for (const image of data.images || []) {
      const blob = mdvDataUrlToBlob(image.dataUrl);
      await mdvDbPutImage({ key: image.key, itemId: image.itemId, url: image.url, blob, type: blob.type });
    }
    state.thumbs.clear();
    await load();
    flash(`已匯入 ${data.items.length} 筆收藏`, 'ok');
  } catch (error) {
    flash(`匯入失敗：${error.message}`, 'error');
  }
}

function init() {
  $('search').addEventListener('input', () => { state.query = $('search').value.trim(); renderList(); });
  document.querySelectorAll('input[name="source"]').forEach((input) => {
    input.addEventListener('change', () => { state.source = input.value; renderList(); });
  });
  ['itemTitle', 'itemTags', 'itemNote', 'itemMarkdown'].forEach((id) => $(id).addEventListener('input', scheduleSave));
  $('download').addEventListener('click', onDownload);
  $('copy').addEventListener('click', onCopy);
  $('delete').addEventListener('click', onDelete);
  $('exportAll').addEventListener('click', exportAll);
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', () => {
    const file = $('importFile').files[0];
    if (file) importFile(file);
    $('importFile').value = '';
  });
  window.addEventListener('beforeunload', () => { if (state.saveTimer) flushSave(); });
  /* 其他分頁新增收藏時，回到這頁就重新整理清單 */
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
}

init();
