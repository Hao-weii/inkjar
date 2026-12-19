const { launch, waitForFiles, DL } = require('./harness');
const fs = require('fs');
const path = require('path');

const results = [];
const errors = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 600) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${String(detail).slice(0, 300)}`}`);
}
const read = (rel) => fs.readFileSync(path.join(DL, rel), 'utf8');
const todayLocal = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function watchErrors(page, label) {
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${label}] console: ${m.text()}`); });
}

(async () => {
  const { ctx, sw, extId } = await launch();
  const ext = (p) => `chrome-extension://${extId}/${p}`;
  const setSettings = (obj) => sw.evaluate((o) => chrome.storage.sync.set(o), obj);
  const today = todayLocal();

  async function openPopupFor(tabId) {
    const popup = await ctx.newPage();
    watchErrors(popup, 'popup');
    await popup.setViewportSize({ width: 420, height: 640 });
    await popup.goto(ext(`popup/popup.html?tabId=${tabId}`));
    await popup.waitForFunction(() => document.getElementById('sheet').getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    await sleep(300);
    return popup;
  }

  /* 1. Options page: inboxMode (sync) & blockedDomains (local only) */
  const opt = await ctx.newPage();
  watchErrors(opt, 'options');
  await opt.goto(ext('options/options.html'));
  await opt.check('#inboxMode');
  await opt.fill('#blockedDomains', '# local test rules\ncorp.example.test\n');
  await opt.press('#blockedDomains', 'Tab');
  await sleep(300);

  const syncData = await sw.evaluate(() => chrome.storage.sync.get(null));
  const localData = await sw.evaluate(() => chrome.storage.local.get(null));
  check('I1 設定頁 inboxMode 存入 sync', syncData.inboxMode === true, JSON.stringify(syncData));
  check('I2 自訂封鎖網域只存 local、不進 sync',
    String(localData.mdvBlockedDomains || '').includes('corp.example.test') && !('mdvBlockedDomains' in syncData),
    `local=${JSON.stringify(localData.mdvBlockedDomains)} syncKeys=${Object.keys(syncData).join(',')}`);
  await opt.reload();
  await sleep(300);
  check('I3 重整設定頁後保留 inboxMode 與封鎖網域',
    await opt.isChecked('#inboxMode') && (await opt.inputValue('#blockedDomains')).includes('corp.example.test'));

  /* 2. Metadata fallback (JSON-LD) + iframe preservation + Inbox flat download */
  await setSettings({ imageMode: 'download', destination: 'downloads', packAsZip: false });
  const embedPage = await ctx.newPage();
  watchErrors(embedPage, 'embed');
  await embedPage.goto('https://blog.example.test/2026/inbox-embed.html');
  const embedTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://blog.example.test/2026/inbox-embed.html' }))[0].id);

  let popup = await openPopupFor(embedTabId);
  const embedMd = await popup.inputValue('#markdown');
  const fmMatch = embedMd.match(/^---\n([\s\S]*?)\n---/);
  const fmKeys = fmMatch ? fmMatch[1].split('\n').map((l) => l.split(':')[0]) : [];

  check('I4 inboxMode 預設圖片模式為 remote 且不覆寫儲存設定',
    (await popup.inputValue('#imageMode')) === 'remote'
    && (await sw.evaluate(() => chrome.storage.sync.get('imageMode'))).imageMode === 'download');
  check('I5 #destText 顯示 Inbox 扁平模式', (await popup.textContent('#destText')).includes('Inbox 扁平模式'), await popup.textContent('#destText'));
  check('I6 frontmatter 為精確 7 欄（JSON-LD author/datePublished）',
    JSON.stringify(fmKeys) === JSON.stringify(['type', 'via', 'title', 'url', 'author', 'published', 'fetched'])
    && fmMatch[1].includes('type: clipping')
    && fmMatch[1].includes('via: clipper')
    && fmMatch[1].includes('author: "張小華"')
    && fmMatch[1].includes('published: 2026-07-15')
    && fmMatch[1].includes(`fetched: ${today}`),
    fmMatch ? fmMatch[0] : embedMd.slice(0, 300));
  check('I7 保留 YouTube 與一般 iframe，過濾追蹤與無效 iframe',
    embedMd.includes('[YouTube 影片](https://www.youtube.com/watch?v=dQw4w9WgXcQ)')
    && embedMd.includes('[YouTube 影片](https://www.youtube.com/watch?v=abc123DEF45)')
    && embedMd.includes('[嵌入內容：codepen.io](https://codepen.io/demo/embed/xyz)')
    && !embedMd.includes('tracker.example.org')
    && !embedMd.includes('about:blank')
    && !embedMd.includes('javascript:'),
    embedMd);
  check('I8 內容品質正常時不顯示警告', await popup.isHidden('#noticeList'), await popup.textContent('#noticeList'));

  await popup.click('#download');
  await popup.waitForFunction(() => /已下載/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const files = await waitForFiles((f) => f.some((x) => x.endsWith('.md')));
  const flatMdPath = files.find((x) => x.endsWith('.md'));
  const normalizedPath = flatMdPath ? flatMdPath.replace(/\\/g, '/') : '';
  check('I9 下載模式扁平輸出 YYYY-MM-DD 標題.md（無子資料夾）',
    normalizedPath === `Inkjar/${today} 嵌入與 JSON-LD 測試.md`,
    files.join('\n'));
  const savedText = flatMdPath ? read(flatMdPath) : '';
  check('I10 扁平輸出保留遠端圖片網址', savedText.includes('](https://blog.example.test/img/hero.png)'), savedText.slice(0, 500));
  await popup.close();

  /* 3. Duplicate clip detection from mdvClippedUrls */
  popup = await openPopupFor(embedTabId);
  const dupNotice = await popup.textContent('#noticeList');
  check('I11 重複剪藏提醒（mdvClippedUrls）', dupNotice.includes(`曾於 ${today} 剪藏過`), dupNotice);
  await popup.close();

  /* 4. article:author / pubdate fallback + short & login-wall warning */
  const wallPage = await ctx.newPage();
  await wallPage.goto('https://blog.example.test/2026/inbox-meta-tags.html');
  const wallTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://blog.example.test/2026/inbox-meta-tags.html' }))[0].id);
  popup = await openPopupFor(wallTabId);
  const wallMd = await popup.inputValue('#markdown');
  const wallNotice = await popup.textContent('#noticeList');
  check('I12 meta fallback: article:author 與 pubdate',
    wallMd.includes('author: "Meta 作者"') && wallMd.includes('published: 2026-06-02'),
    wallMd.slice(0, 300));
  check('I13 短文與登入牆警告（非阻斷）',
    wallNotice.includes('正文過短') && wallNotice.includes('Cloudflare') && wallNotice.includes('Sign in to continue') && !(await popup.isDisabled('#download')),
    wallNotice);
  await popup.close();

  /* 5. twitter:creator + <time datetime> fallback */
  const timePage = await ctx.newPage();
  await timePage.goto('https://blog.example.test/2026/inbox-time.html');
  const timeTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://blog.example.test/2026/inbox-time.html' }))[0].id);
  popup = await openPopupFor(timeTabId);
  const timeMd = await popup.inputValue('#markdown');
  check('I14 meta fallback: twitter:creator 與 time[datetime]',
    timeMd.includes('author: "@demo_creator"') && timeMd.includes('published: 2026-08-20'),
    timeMd.slice(0, 300));
  await popup.close();

  /* 6. Selection suppresses short-content warning */
  await wallPage.bringToFront();
  await wallPage.evaluate(() => {
    const p = document.querySelector('p');
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  popup = await openPopupFor(wallTabId);
  check('I15 選取範圍模式略過內容品質警告',
    await popup.isHidden('#noticeList'),
    await popup.textContent('#noticeList'));
  await popup.close();

  /* 7. Folder mode flat write + record-clipped + folder scan duplicate */
  await opt.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('InboxVault', { create: true });
    const existing = await vaultDir.getFileHandle('old-note.md', { create: true });
    const w = await existing.createWritable();
    await w.write('---\ntype: clipping\nvia: clipper\ntitle: "Old"\nurl: "https://blog.example.test/2026/inbox-time.html"\nfetched: 2026-11-01\n---\n\nbody\n');
    await w.close();
    await mdvSetFolder(vaultDir);
    await chrome.storage.sync.set({ destination: 'folder' });
  });
  popup = await openPopupFor(timeTabId);
  const folderDup = await popup.textContent('#noticeList');
  check('I16 指定資料夾既有 .md url 重複偵測', folderDup.includes('曾於 2026-11-01 剪藏過'), folderDup);
  await popup.click('#download');
  await popup.waitForFunction(() => /已存到|失敗/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const vaultFiles = await popup.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('InboxVault');
    const out = [];
    for await (const [name, handle] of vaultDir.entries()) out.push(`${handle.kind}:${name}`);
    return out.sort();
  });
  check('I17 指定資料夾扁平寫入 YYYY-MM-DD 標題.md',
    vaultFiles.includes(`file:${today} Time 與 Twitter Creator 測試.md`),
    vaultFiles.join('\n'));
  const recorded = await sw.evaluate(() => chrome.storage.local.get('mdvClippedUrls'));
  check('I18 指定資料夾寫入後呼叫 record-clipped 記錄 URL',
    Boolean(recorded.mdvClippedUrls && recorded.mdvClippedUrls['https://blog.example.test/2026/inbox-time.html']),
    JSON.stringify(recorded));
  await popup.close();

  /* 8. Private IP block + override unlock */
  const ipPage = await ctx.newPage();
  await ipPage.goto('https://127.0.0.1/internal');
  const ipTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://127.0.0.1/*' }))[0].id);
  popup = await openPopupFor(ipTabId);
  check('I19 inboxMode 阻擋私有／本機 IP 並鎖住 #download',
    await popup.isVisible('#blockAlert') && await popup.isDisabled('#download'),
    await popup.textContent('#blockText'));
  await popup.check('#blockOverride');
  check('I20 勾選強制存檔確認後解鎖 #download', !(await popup.isDisabled('#download')));
  await popup.close();

  /* 9. Custom blocked domain (blocks in both inboxMode true & false) */
  const corpPage = await ctx.newPage();
  await corpPage.goto('https://corp.example.test/internal.html');
  const corpTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://corp.example.test/*' }))[0].id);
  popup = await openPopupFor(corpTabId);
  check('I21 自訂封鎖網域在 inboxMode 阻擋並鎖住 #download',
    await popup.isVisible('#blockAlert') && await popup.isDisabled('#download'),
    await popup.textContent('#blockText'));
  await popup.close();

  await setSettings({ inboxMode: false });
  popup = await openPopupFor(corpTabId);
  check('I22 自訂封鎖網域在非 inboxMode 也阻擋並鎖住 #download',
    await popup.isVisible('#blockAlert') && await popup.isDisabled('#download'),
    await popup.textContent('#blockText'));
  await popup.close();

  popup = await openPopupFor(ipTabId);
  check('I23 非 inboxMode 不以預設規則阻擋 127.0.0.1',
    await popup.isHidden('#blockAlert') && !(await popup.isDisabled('#download')));
  await popup.close();

  /* 10. Threads inboxMode frontmatter */
  await setSettings({ inboxMode: true, frontMatter: true });
  const tRes = await sw.evaluate(() => new Promise((resolve) => {
    chrome.runtime.onMessage;
    resolve(threadsMarkdown({
      author: 'demo_user',
      postId: 'Abc123',
      url: 'https://www.threads.com/@demo_user/post/Abc123?xmt=track',
      text: 'Hello inbox threads!',
      published: '2026-10-10T05:00:00Z',
      images: []
    }, { inboxMode: true, frontMatter: true }));
  }));
  const tFm = tRes.match(/^---\n([\s\S]*?)\n---/);
  const tKeys = tFm ? tFm[1].split('\n').map((l) => l.split(':')[0]) : [];
  check('I24 Threads inboxMode 輸出標準 7 欄 frontmatter',
    JSON.stringify(tKeys) === JSON.stringify(['type', 'via', 'title', 'url', 'author', 'published', 'fetched'])
    && tFm[1].includes('type: clipping')
    && tFm[1].includes('via: clipper')
    && tFm[1].includes('url: "https://www.threads.com/@demo_user/post/Abc123"')
    && tFm[1].includes('published: 2026-10-10')
    && tFm[1].includes(`fetched: ${today}`),
    tFm ? tFm[0] : tRes);

  const failed = results.filter((r) => !r.ok);
  console.log(`\nInbox E2E: ${results.length - failed.length}/${results.length} passed`);
  if (errors.length) console.log('Errors:\n' + errors.join('\n'));
  await ctx.close();
  if (failed.length || errors.length) process.exit(1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
