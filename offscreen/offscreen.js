/* Offscreen document：service worker 不能建立 Blob URL，所以檔案組裝與 ZIP 打包在這裡做 */

const REVOKE_AFTER_MS = 5 * 60 * 1000;

function toBlobUrl(blob) {
  const url = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  return url;
}

async function assetBytes(asset) {
  if (asset.text !== undefined) return new TextEncoder().encode(asset.text);
  if (asset.dataUrl) return new Uint8Array(await mdvDataUrlToBlob(asset.dataUrl).arrayBuffer());
  const response = await fetch(asset.url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function buildZip(files) {
  const entries = {};
  const failed = [];
  for (const file of files) {
    try {
      const bytes = await assetBytes(file);
      /* 已壓縮的媒體檔不再壓縮，省時間 */
      const level = /\.(jpe?g|png|gif|webp|avif|mp4|webm|mov|m4v|zip)$/i.test(file.path) ? 0 : 6;
      entries[file.path] = [bytes, { level }];
    } catch (error) {
      failed.push({ path: file.path, url: file.url, error: String(error.message || error) });
    }
  }
  const zipped = fflate.zipSync(entries);
  return { url: toBlobUrl(new Blob([zipped], { type: 'application/zip' })), failed };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;
  (async () => {
    switch (message.type) {
      case 'blob-url': {
        const blob = message.dataUrl
          ? mdvDataUrlToBlob(message.dataUrl)
          : new Blob([message.text ?? ''], { type: message.mime || 'text/markdown;charset=utf-8' });
        return { url: toBlobUrl(blob) };
      }
      case 'zip':
        return buildZip(message.files || []);
      default:
        throw new Error(`unknown offscreen task: ${message.type}`);
    }
  })().then(sendResponse, (error) => sendResponse({ error: String(error.message || error) }));
  return true;
});
