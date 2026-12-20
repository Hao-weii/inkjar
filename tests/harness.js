const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..');
const WORK = process.env.MDV_TEST_DIR || path.join(require('os').tmpdir(), 'mdvault-e2e');
const EXT = path.join(WORK, 'ext');
const DL = path.join(WORK, 'downloads');

function buildTestExtension() {
  fs.rmSync(EXT, { recursive: true, force: true });
  fs.cpSync(SRC, EXT, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  // 測試版：直接給 <all_urls>，因為自動化無法點權限對話框（真實使用時由 activeTab 提供）
  manifest.host_permissions.push('<all_urls>');
  fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

async function launch({ colorScheme = 'light' } = {}) {
  buildTestExtension();
  fs.rmSync(DL, { recursive: true, force: true });
  fs.mkdirSync(DL, { recursive: true });
  const userDataDir = (fs.mkdirSync(WORK, { recursive: true }), fs.mkdtempSync(path.join(WORK, 'profile-')));
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'Default', 'Preferences'), JSON.stringify({
    download: { default_directory: DL, prompt_for_download: false, directory_upgrade: true },
    intl: { accept_languages: 'zh-TW,zh' }
  }));
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env.MDV_CHROME_PATH ? { executablePath: process.env.MDV_CHROME_PATH } : { channel: 'chromium' }),
    headless: true,
    acceptDownloads: false,
    colorScheme,
    locale: 'zh-TW',
    viewport: { width: 1280, height: 860 },
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--host-resolver-rules=MAP blog.example.test 127.0.0.1, MAP corp.example.test 127.0.0.1, MAP www.threads.com 127.0.0.1, MAP threads.com 127.0.0.1, MAP www.threads.net 127.0.0.1, MAP threads.net 127.0.0.1, MAP scontent-tpe1-1.cdninstagram.com 127.0.0.1, MAP media.giphy.com 127.0.0.1',
      '--ignore-certificate-errors',
      '--no-proxy-server',
      '--lang=zh-TW'
    ]
  });
  const first = ctx.pages()[0] || await ctx.newPage();
  const cdp = await ctx.newCDPSession(first);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  return { ctx, sw, extId };
}

function listFiles(dir = DL, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? listFiles(full, base) : [path.relative(base, full).replace(/\\/g, '/')];
  }).filter((f) => !f.endsWith('.crdownload')).sort();
}

async function waitForFiles(predicate, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const files = listFiles();
    if (predicate(files)) return files;
    await new Promise((r) => setTimeout(r, 250));
  }
  return listFiles();
}

module.exports = { launch, listFiles, waitForFiles, DL, EXT };
