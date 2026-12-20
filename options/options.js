/* Inkjar 設定頁：變更即儲存 */
const $ = (id) => document.getElementById(id);
const TEXT_KEYS = ['rootFolder', 'imageFolder', 'webNameTemplate', 'threadsNameTemplate'];
const BOOL_KEYS = ['perClipFolder', 'packAsZip', 'frontMatter', 'preferSelection', 'inboxMode', 'threadsButtons', 'vaultCacheImages'];

let statusTimer = 0;
function saved(text = '已儲存', tone = 'ok') {
  $('status').textContent = text;
  $('status').dataset.tone = tone;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('status').textContent = ''; }, 2200);
}

function renderExample() {
  const name = mdvApplyTemplate($('threadsNameTemplate').value || MDV_DEFAULTS.threadsNameTemplate, {
    author: 'zuck', published: new Date().toISOString(), postId: 'C8xYz12AbCd', preview: '今天天氣很好，來分享一下最近在做的東西'
  });
  $('nameExample').textContent = `範例：${name}.md`;
}

async function renderPermission() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  $('permButton').textContent = granted ? '移除權限' : '授予權限';
  $('permButton').dataset.granted = granted ? '1' : '0';
}

async function renderFolder() {
  const handle = await mdvGetFolder();
  $('folderName').textContent = handle ? `目前：${handle.name}` : '尚未選擇';
  $('pickFolder').textContent = handle ? '換一個資料夾…' : '選擇資料夾…';
}

async function pickFolder() {
  if (typeof window.showDirectoryPicker !== 'function') {
    saved('這個瀏覽器不支援選擇資料夾，請改用 Chrome 最新版。', 'error');
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({ id: 'inkjar', mode: 'readwrite' });
    await mdvSetFolder(handle);
    document.querySelector('input[name="destination"][value="folder"]').checked = true;
    await chrome.storage.sync.set({ destination: 'folder' });
    await renderFolder();
    saved(`之後會存到「${handle.name}」`);
  } catch (error) {
    if (error.name !== 'AbortError') saved(`沒有選到資料夾：${error.message}`, 'error');
  }
}

function renderInboxOverrides() {
  const on = $('inboxMode').checked;
  document.querySelectorAll('[data-inbox-override]').forEach((row) => {
    row.classList.toggle('is-overridden', on);
    const badge = row.querySelector('.override-badge');
    if (badge) badge.hidden = !on;
  });
}

async function init() {
  const settings = await mdvGetSettings();
  const localData = await chrome.storage.local.get(MDV_BLOCKED_DOMAINS_KEY);
  $('imageMode').value = settings.imageMode;
  $('blockedDomains').value = localData[MDV_BLOCKED_DOMAINS_KEY] || '';
  TEXT_KEYS.forEach((key) => { $(key).value = settings[key]; });
  BOOL_KEYS.forEach((key) => { $(key).checked = Boolean(settings[key]); });
  renderInboxOverrides();
  const dest = document.querySelector(`input[name="destination"][value="${settings.destination}"]`);
  if (dest) dest.checked = true;
  renderExample();
  renderPermission();
  renderFolder();

  document.querySelectorAll('input[name="destination"]').forEach((input) => {
    input.addEventListener('change', async () => {
      if (input.value === 'folder' && !(await mdvGetFolder())) {
        await pickFolder();
        if (!(await mdvGetFolder())) {
          document.querySelector(`input[name="destination"][value="${settings.destination}"]`).checked = true;
          return;
        }
      }
      settings.destination = input.value;
      await chrome.storage.sync.set({ destination: input.value });
      saved();
    });
  });
  $('pickFolder').addEventListener('click', (event) => {
    event.preventDefault();
    pickFolder();
  });

  $('imageMode').addEventListener('change', async () => {
    await chrome.storage.sync.set({ imageMode: $('imageMode').value });
    saved();
  });
  TEXT_KEYS.forEach((key) => {
    $(key).addEventListener('change', async () => {
      let value = $(key).value.trim();
      if (key === 'rootFolder') value = mdvSanitizePath(value) || MDV_DEFAULTS.rootFolder;
      if (key === 'imageFolder') value = mdvSanitizeFilename(value, 40) || MDV_DEFAULTS.imageFolder;
      if (!value) value = MDV_DEFAULTS[key];
      $(key).value = value;
      await chrome.storage.sync.set({ [key]: value });
      saved();
    });
  });
  $('threadsNameTemplate').addEventListener('input', renderExample);
  BOOL_KEYS.forEach((key) => {
    $(key).addEventListener('change', async () => {
      await chrome.storage.sync.set({ [key]: $(key).checked });
      if (key === 'inboxMode') renderInboxOverrides();
      saved();
    });
  });
  $('blockedDomains').addEventListener('change', async () => {
    await chrome.storage.local.set({ [MDV_BLOCKED_DOMAINS_KEY]: $('blockedDomains').value });
    saved();
  });
  $('permButton').addEventListener('click', async () => {
    if ($('permButton').dataset.granted === '1') {
      await chrome.permissions.remove({ origins: ['<all_urls>'] });
      saved('已移除權限');
    } else {
      const ok = await chrome.permissions.request({ origins: ['<all_urls>'] });
      saved(ok ? '已授予權限' : '沒有授予權限', ok ? 'ok' : 'error');
    }
    renderPermission();
  });

  if (location.hash === '#destination') $('destination').scrollIntoView();
}

init();
