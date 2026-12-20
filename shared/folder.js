/* 「指定資料夾」：用 File System Access API 直接寫進使用者選的資料夾（例如 Obsidian vault） */
/* 只在擴充頁面（彈出視窗、收藏庫、設定頁）可用；需要 shared/db.js */

const MDV_FOLDER_KEY = 'folderHandle';

async function mdvGetFolder() {
  try { return await mdvKvGet(MDV_FOLDER_KEY); } catch { return null; }
}

async function mdvSetFolder(handle) {
  return mdvKvSet(MDV_FOLDER_KEY, handle || undefined);
}

/* 確認有寫入權限；request 為 true 時（必須在使用者點擊後）會跳出授權 */
async function mdvEnsureFolderPermission(handle, request = true) {
  if (!handle) return false;
  const opts = { mode: 'readwrite' };
  if (typeof handle.queryPermission !== 'function') return true;
  let state = await handle.queryPermission(opts);
  if (state !== 'granted' && request && typeof handle.requestPermission === 'function') {
    state = await handle.requestPermission(opts);
  }
  return state === 'granted';
}

async function mdvExists(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
}

/* 檔名重複時加上 (1)、(2)…，不覆蓋使用者原本的檔案 */
async function mdvUniqueName(dir, name) {
  if (!(await mdvExists(dir, name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; i < 1000; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!(await mdvExists(dir, candidate))) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

async function mdvWriteFile(dir, path, data, { unique = false } = {}) {
  const parts = path.split('/').filter(Boolean);
  let current = dir;
  for (const part of parts.slice(0, -1)) {
    current = await current.getDirectoryHandle(part, { create: true });
  }
  const name = unique ? await mdvUniqueName(current, parts[parts.length - 1]) : parts[parts.length - 1];
  const file = await current.getFileHandle(name, { create: true });
  const writable = await file.createWritable();
  await writable.write(data);
  await writable.close();
  return name;
}

/* bundle: { dirName, mdName, markdown, files: [{ path, dataUrl } 或 { path, url, video }] }
   抓不到的影片會改回連結，網址記在 bundle.failed */
async function mdvWriteBundleToFolder(handle, bundle) {
  const root = bundle.dirName
    ? await handle.getDirectoryHandle(bundle.dirName, { create: true })
    : handle;
  let markdown = bundle.markdown;
  bundle.failed = [];
  for (const file of bundle.files || []) {
    let data;
    if (file.dataUrl) {
      data = mdvDataUrlToBlob(file.dataUrl);
    } else {
      try {
        const response = await fetch(file.url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        data = await response.blob();
      } catch {
        markdown = mdvRestoreVideoLink(markdown, file.path.replace(/ /g, '%20'), file.url);
        bundle.failed.push(file.url);
        continue;
      }
    }
    await mdvWriteFile(root, file.path, data);
  }
  const mdName = await mdvWriteFile(root, bundle.mdName, new Blob([markdown], { type: 'text/markdown' }), { unique: true });
  return [handle.name, bundle.dirName, mdName].filter(Boolean).join('/');
}
