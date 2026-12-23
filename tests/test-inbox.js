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
  check('I5 還沒存過檔時顯示存放位置，且不出現「扁平模式」', await popup.isVisible('#destRow') && (await popup.textContent('#destText')) === '會存到「下載/Inkjar」' && !(await popup.textContent('body')).includes('扁平'), await popup.textContent('#destText'));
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
  check('I45 存過一次後不再顯示存放位置', await popup.isHidden('#destRow'));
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

  /* 11. Popup + Threads single-post page (inboxMode: true, downloads) */
  await setSettings({ inboxMode: true, frontMatter: true, destination: 'downloads', imageMode: 'download', packAsZip: false });
  const tPostUrl = 'https://www.threads.com/@demo.author/post/DePOST777xyz?xmt=abc';
  const tPostPage = await ctx.newPage();
  watchErrors(tPostPage, 'threads-post');
  await tPostPage.goto(tPostUrl);
  await tPostPage.waitForSelector('.mdv-post-btn', { timeout: 10000 });
  const tPostTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.threads.com/@demo.author/post/DePOST777xyz*' }))[0].id);

  popup = await openPopupFor(tPostTabId);
  const tPostMd = await popup.inputValue('#markdown');
  const tPostTitle = await popup.inputValue('#title');
  const tPostStatus = (await popup.textContent('#status')).trim();
  const tPostFm = tPostMd.match(/^---\n([\s\S]*?)\n---/);
  const tPostKeys = tPostFm ? tPostFm[1].split('\n').map((l) => l.split(':')[0]) : [];
  check('I25 Threads 單篇頁 inboxMode 輸出精確 7 欄 frontmatter',
    JSON.stringify(tPostKeys) === JSON.stringify(['type', 'via', 'title', 'url', 'author', 'published', 'fetched'])
    && tPostFm[1].includes('type: clipping')
    && tPostFm[1].includes('via: clipper')
    && tPostFm[1].includes('url: "https://www.threads.com/@demo.author/post/DePOST777xyz"')
    && tPostFm[1].includes('author: "@demo.author"')
    && tPostFm[1].includes('published: 2026-11-12')
    && tPostFm[1].includes(`fetched: ${today}`),
    tPostFm ? tPostFm[0] : tPostMd.slice(0, 400));

  const tPostBody = tPostMd.replace(/^---\n[\s\S]*?\n---\n/, '');
  check('I26 Threads 單篇頁正文乾淨且只含目標主貼文與高畫質圖片',
    tPostBody.includes('這是單篇主貼文的第一行內容。')
    && tPostBody.includes('第二行說明文字保留換行格式。')
    && tPostBody.includes('最後一段補充重點與結論。')
    && tPostBody.includes('https://scontent-tpe1-1.cdninstagram.com/v/t51/t1.jpg')
    && !tPostBody.includes('t1_small.jpg')
    && !tPostBody.includes('avatar')
    && !tPostBody.includes('giphy.com')
    && !tPostBody.includes('t2.jpg')
    && !tPostBody.includes('返回')
    && !tPostBody.includes('追蹤')
    && !tPostBody.includes('檢視活動')
    && !tPostBody.includes('翻譯')
    && !tPostBody.includes('讚')
    && !tPostBody.includes('回覆')
    && !tPostBody.includes('轉發')
    && !tPostBody.includes('父貼文')
    && !tPostBody.includes('第一則留言回覆')
    && !tPostBody.includes('第二則留言回覆'),
    tPostBody);

  check('I27 Threads 單篇頁狀態列不顯示舊提示',
    !tPostStatus.includes('建議用貼文旁的 Inkjar 按鈕'),
    tPostStatus);
  check('I28 Threads 單篇頁 inboxMode 預設維持 remote 圖片模式',
    (await popup.inputValue('#imageMode')) === 'remote');

  await popup.click('#download');
  await popup.waitForFunction(() => /已下載/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const tPostFiles = await waitForFiles((f) => f.some((x) => x.includes('demo.author') && x.endsWith('.md')));
  const tPostRel = tPostFiles.find((x) => x.includes('demo.author') && x.endsWith('.md'));
  const tPostDisk = tPostRel ? read(tPostRel) : '';
  check('I29 Threads 單篇頁下載模式扁平輸出 {today} {title}.md 且保留遠端圖',
    Boolean(tPostRel)
    && tPostRel.startsWith(`Inkjar/${today} `)
    && tPostRel.endsWith('.md')
    && tPostRel.split('/').length === 2
    && tPostDisk.includes('https://scontent-tpe1-1.cdninstagram.com/v/t51/t1.jpg'),
    `files=${tPostFiles.join(', ')}\ntitle=${tPostTitle}`);
  await popup.close();

  /* 12. Duplicate clip reminder on Threads single-post page */
  popup = await openPopupFor(tPostTabId);
  const tDupNotice = await popup.textContent('#noticeList');
  check('I30 Threads 單篇頁再次開啟 Popup 顯示重複剪藏提醒',
    tDupNotice.includes(`曾於 ${today} 剪藏過`),
    tDupNotice);
  await popup.close();

  /* 13. Threads single-post page folder flat output */
  await setSettings({ destination: 'folder' });
  popup = await openPopupFor(tPostTabId);
  await popup.click('#download');
  await popup.waitForFunction(() => /已存到|失敗/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const tVaultFiles = await popup.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('InboxVault');
    const out = [];
    for await (const [name, handle] of vaultDir.entries()) {
      if (handle.kind === 'file' && name.includes('demo.author')) {
        const text = await (await handle.getFile()).text();
        out.push({ name, hasRemoteImg: text.includes('https://scontent-tpe1-1.cdninstagram.com/v/t51/t1.jpg') });
      }
    }
    return out;
  });
  check('I31 Threads 單篇頁指定資料夾扁平寫入 {today} {title}.md 且保留遠端圖',
    tVaultFiles.some((f) => f.name.startsWith(`${today} `) && f.name.endsWith('.md') && f.hasRemoteImg),
    JSON.stringify(tVaultFiles));
  await popup.close();

  /* 14. threads.net domain normalization */
  await setSettings({ destination: 'downloads', inboxMode: true });
  const tNetPage = await ctx.newPage();
  watchErrors(tNetPage, 'threads-net');
  await tNetPage.goto('https://www.threads.net/@demo.author/post/DePOST777xyz?xmt=net');
  await tNetPage.waitForSelector('.mdv-post-btn', { timeout: 10000 });
  const tNetTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.threads.net/@demo.author/post/DePOST777xyz*' }))[0].id);
  popup = await openPopupFor(tNetTabId);
  const tNetMd = await popup.inputValue('#markdown');
  const tNetStatus = (await popup.textContent('#status')).trim();
  check('I32 threads.net 單篇頁成功解析並正規化為 threads.com',
    tNetMd.includes('url: "https://www.threads.com/@demo.author/post/DePOST777xyz"')
    && tNetMd.includes('這是單篇主貼文的第一行內容。')
    && !tNetMd.includes('第一則留言回覆')
    && !tNetStatus.includes('建議用貼文旁的 Inkjar 按鈕'),
    `status=${tNetStatus}\n${tNetMd.slice(0, 400)}`);
  await popup.close();

  /* 15. Normal mode (inboxMode: false) on Threads single-post page */
  await setSettings({ inboxMode: false, frontMatter: true });
  popup = await openPopupFor(tPostTabId);
  const tLegacyMd = await popup.inputValue('#markdown');
  const tLegacyBody = tLegacyMd.replace(/^---\n[\s\S]*?\n---\n/, '');
  check('I33 非 inboxMode 在單篇貼文頁產出 Threads frontmatter 且內文乾淨',
    tLegacyMd.includes('platform: "Threads"')
    && tLegacyMd.includes('post_id: "DePOST777xyz"')
    && tLegacyBody.includes('這是單篇主貼文的第一行內容。')
    && !tLegacyBody.includes('第一則留言回覆')
    && !tLegacyBody.includes('父貼文'),
    tLegacyMd.slice(0, 500));
  await popup.close();

  /* 16. Threads home feed keeps fallback hint */
  const tFeedPage = await ctx.newPage();
  watchErrors(tFeedPage, 'threads-feed');
  await tFeedPage.goto('https://www.threads.com/');
  await tFeedPage.waitForSelector('.mdv-post-btn', { timeout: 10000 });
  const tFeedTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.threads.com/' }))[0].id);
  popup = await openPopupFor(tFeedTabId);
  const tFeedStatus = (await popup.textContent('#status')).trim();
  check('I34 Threads 首頁動態流維持原行為並顯示貼文旁按鈕提示',
    tFeedStatus.includes('建議用貼文旁的 Inkjar 按鈕'),
    tFeedStatus);
  await popup.close();

  /* 17. Fallback single-post page (no internal /post/ link) + Vault threads:<postId> dedup */
  await setSettings({ inboxMode: true, frontMatter: true });
  const tFallPage = await ctx.newPage();
  watchErrors(tFallPage, 'threads-fallback');
  await tFallPage.goto('https://www.threads.com/@demo.author/post/DeFALL888xyz');
  await tFallPage.waitForSelector('.mdv-post-btn', { timeout: 10000 });
  const tFallTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.threads.com/@demo.author/post/DeFALL888xyz*' }))[0].id);
  popup = await openPopupFor(tFallTabId);
  const tFallMd = await popup.inputValue('#markdown');
  const tFallBody = tFallMd.replace(/^---\n[\s\S]*?\n---\n/, '');
  check('I35 Threads 無內部貼文連結的 fallback 容器仍可精準擷取主貼文',
    tFallMd.includes('url: "https://www.threads.com/@demo.author/post/DeFALL888xyz"')
    && tFallMd.includes('published: 2026-11-13')
    && tFallBody.includes('無內部貼文連結的 fallback 主貼文內容。')
    && tFallBody.includes('https://scontent-tpe1-1.cdninstagram.com/v/t51/t3.jpg')
    && !tFallBody.includes('已追蹤')
    && !tFallBody.includes('父貼文內容不該進 fallback')
    && !tFallBody.includes('留言內容不該進 fallback'),
    tFallMd);
  await popup.click('#save');
  await popup.waitForFunction(() => /已存入收藏庫|已更新收藏/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  await popup.close();

  const savedThreadsItem = await sw.evaluate(() => mdvDbFindByPostKey('threads:DeFALL888xyz'));
  check('I36 Popup 收藏 Threads 單篇頁以 source=threads 與 postKey=threads:<id> 入庫',
    Boolean(savedThreadsItem) && savedThreadsItem.source === 'threads' && savedThreadsItem.postKey === 'threads:DeFALL888xyz',
    JSON.stringify(savedThreadsItem));
  popup = await openPopupFor(tFallTabId);
  const tVaultDupNotice = await popup.textContent('#noticeList');
  check('I37 checkClipped 可透過 Vault threads:<postId> 偵測重複剪藏',
    tVaultDupNotice.includes(`曾於 ${today} 剪藏過`),
    tVaultDupNotice);
  await popup.close();

  /* 18. Selection preference on Threads single-post page */
  await tPostPage.bringToFront();
  await tPostPage.evaluate(() => {
    const spans = [...document.querySelectorAll('.body [dir="auto"]')];
    const target = spans.find((s) => s.textContent.includes('這是單篇主貼文的第一行內容'));
    const r = document.createRange();
    r.selectNodeContents(target);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  popup = await openPopupFor(tPostTabId);
  check('I38 Threads 單篇頁有選取文字時優先走選取範圍剪藏',
    await popup.isVisible('#scopeRow'),
    `scopeRow hidden=${await popup.isHidden('#scopeRow')}`);
  await popup.close();

  /* 19. Popup 590px flex layout (no outer scroll, #download visible, .content >= 120px) */
  await setSettings({ inboxMode: true, frontMatter: true, destination: 'downloads', imageMode: 'download' });
  popup = await ctx.newPage();
  watchErrors(popup, 'popup-layout');
  await popup.setViewportSize({ width: 400, height: 590 });
  await popup.goto(ext(`popup/popup.html?tabId=${ipTabId}`));
  await popup.waitForFunction(() => document.getElementById('sheet').getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
  await sleep(300);
  const layout = await popup.evaluate(() => {
    const noticeList = document.getElementById('noticeList');
    for (let i = 1; i <= 5; i += 1) {
      const p = document.createElement('p');
      p.className = 'notice-item';
      p.textContent = `測試提醒訊息 ${i}：這是一則用來驗證內部捲動與高度上限的提醒。`;
      noticeList.appendChild(p);
    }
    noticeList.hidden = false;
    const preview = document.getElementById('preview');
    for (let i = 1; i <= 20; i += 1) {
      const p = document.createElement('p');
      p.textContent = `預覽內文段落 ${i}，確認超過高度時由內部預覽區捲動。`;
      preview.appendChild(p);
    }
    const content = document.querySelector('.content');
    const download = document.getElementById('download');
    return {
      docScrollHeight: document.documentElement.scrollHeight,
      downloadBottom: download.getBoundingClientRect().bottom,
      contentHeight: content.getBoundingClientRect().height,
      previewScrolls: preview.scrollHeight > preview.clientHeight,
      noticesScrolls: noticeList.scrollHeight > noticeList.clientHeight,
      noticesOverflowY: getComputedStyle(noticeList).overflowY,
      blockVisible: !document.getElementById('blockAlert').hidden
    };
  });
  check('I39 400x590 同時顯示阻擋與提醒時無外層捲軸、#download 可見且 .content >= 120px',
    layout.blockVisible
    && layout.docScrollHeight <= 590
    && layout.downloadBottom <= 590
    && layout.contentHeight >= 120
    && layout.previewScrolls
    && layout.noticesScrolls
    && layout.noticesOverflowY === 'auto',
    JSON.stringify(layout));
  await popup.close();

  /* 20. Permission hint hidden in remote mode even when destination=folder */
  await setSettings({ inboxMode: true, destination: 'folder', imageMode: 'remote' });
  popup = await ctx.newPage();
  watchErrors(popup, 'popup-hint');
  await popup.addInitScript(() => {
    const patch = () => {
      if (window.chrome && chrome.permissions) {
        chrome.permissions.contains = async () => false;
        return true;
      }
      return false;
    };
    if (!patch()) {
      const timer = setInterval(() => { if (patch()) clearInterval(timer); }, 10);
    }
  });
  await popup.setViewportSize({ width: 400, height: 590 });
  await popup.goto(ext(`popup/popup.html?tabId=${embedTabId}`));
  await popup.waitForFunction(() => document.getElementById('sheet').getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
  await sleep(200);
  const remoteHidden = await popup.isHidden('#modeHint');
  await popup.selectOption('#imageMode', 'download');
  await sleep(150);
  const downloadShown = await popup.isVisible('#modeHint');
  await popup.selectOption('#imageMode', 'base64');
  await sleep(150);
  const base64Shown = await popup.isVisible('#modeHint');
  await popup.selectOption('#imageMode', 'remote');
  await sleep(150);
  const remoteHiddenAgain = await popup.isHidden('#modeHint');
  check('I40 folder 模式下 remote 隱藏 #modeHint，download 與 base64 顯示',
    remoteHidden && downloadShown && base64Shown && remoteHiddenAgain,
    JSON.stringify({ remoteHidden, downloadShown, base64Shown, remoteHiddenAgain }));
  await popup.close();

  /* Inbox 模式記住彈出視窗選的圖片模式 */
  await setSettings({ inboxMode: true, destination: 'downloads', imageMode: 'base64', inboxImageMode: 'remote' });
  popup = await openPopupFor(embedTabId);
  await popup.selectOption('#imageMode', 'download');
  await sleep(200);
  await popup.close();
  popup = await openPopupFor(embedTabId);
  const remembered = await popup.inputValue('#imageMode');
  const stored = await sw.evaluate(() => chrome.storage.sync.get(['imageMode', 'inboxImageMode']));
  check('I44 inboxMode 記住選的圖片模式且不改一般模式設定',
    remembered === 'download' && stored.inboxImageMode === 'download' && stored.imageMode === 'base64',
    JSON.stringify({ remembered, stored }));
  await popup.close();
  await setSettings({ inboxImageMode: 'remote' });

  /* 21. Title truncation CSS & tooltip sync */
  await setSettings({ inboxMode: true, destination: 'downloads' });
  popup = await openPopupFor(embedTabId);
  const titleInfo = await popup.evaluate(() => {
    const el = document.getElementById('title');
    const cs = getComputedStyle(el);
    return {
      value: el.value,
      title: el.title,
      overflow: cs.overflow,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace
    };
  });
  const longTitle = '這是一個非常長的測試標題用來確認截斷樣式與滑鼠懸停完整標題提示都能正常更新';
  await popup.fill('#title', longTitle);
  await popup.press('#title', 'Tab');
  await sleep(100);
  const updatedTooltip = await popup.getAttribute('#title', 'title');
  check('I41 .title-input 具備省略號截斷樣式且 title 屬性同步完整標題',
    (titleInfo.overflow === 'hidden' || titleInfo.overflow === 'clip')
    && titleInfo.textOverflow === 'ellipsis'
    && titleInfo.whiteSpace === 'nowrap'
    && titleInfo.title === titleInfo.value
    && updatedTooltip === longTitle,
    JSON.stringify({ titleInfo, updatedTooltip }));
  await popup.close();

  /* 22. Folder button label */
  await setSettings({ inboxMode: true, destination: 'folder', imageMode: 'remote' });
  popup = await openPopupFor(embedTabId);
  const folderBtnLabel = (await popup.textContent('#downloadLabel')).trim();
  await popup.close();

  await setSettings({ inboxMode: false, destination: 'folder', imageMode: 'remote' });
  popup = await openPopupFor(embedTabId);
  const legacyFolderLabel = (await popup.textContent('#downloadLabel')).trim();
  await popup.close();

  check('I42 主按鈕寫出資料夾名稱，不分是否使用筆記庫格式',
    folderBtnLabel === '存入 InboxVault/' && legacyFolderLabel === '存入 InboxVault/',
    JSON.stringify({ folderBtnLabel, legacyFolderLabel }));

  /* 22b. 按鈕狀態：進度、完成、失敗都在按鈕上，下方文字只在需要處理時出現 */
  const ui = (p) => p.evaluate(() => {
    const status = document.getElementById('status');
    const read = (id) => {
      const el = document.getElementById(id);
      return {
        state: el.dataset.state,
        label: document.getElementById(`${id}Label`).textContent,
        disabled: el.disabled,
        opacity: getComputedStyle(el).opacity,
        title: el.title
      };
    };
    return {
      download: read('download'), copy: read('copy'), save: read('save'),
      status: status.textContent,
      statusShown: status.getBoundingClientRect().height > 4,
      focus: document.activeElement?.id
    };
  });
  /* 攔住彈出視窗送出的訊息：hold 讓它停在進行中，fake 直接換掉回應 */
  const intercept = (p) => p.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.__fake = {};
    chrome.runtime.sendMessage = async (message) => {
      const fake = window.__fake[message.type];
      if (fake === 'hold') await new Promise((resolve) => { window.__release = resolve; });
      if (fake === 'throw') throw new Error('背景程式沒有回應');
      if (fake && typeof fake === 'object') return fake;
      return original(message);
    };
  });
  const waitState = (p, id, value) => p.waitForFunction(([i, v]) => document.getElementById(i).dataset.state === v, [id, value], { timeout: 15000 });

  await setSettings({ inboxMode: true, destination: 'folder', inboxImageMode: 'remote' });
  popup = await openPopupFor(embedTabId);
  await intercept(popup);
  await popup.evaluate(() => { window.__fake['export-web'] = 'hold'; });
  await popup.click('#download');
  await waitState(popup, 'download', 'busy');
  await popup.waitForFunction(() => window.__release);
  await sleep(250);
  const busyUi = await ui(popup);
  check('I46 存檔中：按鈕顯示進度、維持原色，其他按鈕停用，下方沒有文字',
    busyUi.download.label === '正在存入…' && busyUi.download.opacity === '1' && busyUi.focus === 'download'
    && busyUi.copy.disabled && busyUi.save.disabled && !busyUi.statusShown,
    JSON.stringify(busyUi));
  await popup.evaluate(() => { window.__fake = {}; window.__release(); });
  await waitState(popup, 'download', 'done');
  const doneUi = await ui(popup);
  check('I47 存好後：按鈕顯示已存入，路徑放在滑鼠提示，下方沒有文字',
    doneUi.download.label === '已存入 InboxVault/' && doneUi.download.title.startsWith('InboxVault/') && doneUi.download.title.endsWith('.md')
    && !doneUi.download.disabled && !doneUi.statusShown && doneUi.status.includes('已存到「InboxVault/'),
    JSON.stringify(doneUi));
  await popup.selectOption('#imageMode', 'base64');
  const modeUi = await ui(popup);
  check('I48 改圖片模式後按鈕回到可以存檔的樣子', modeUi.download.state === 'idle' && modeUi.download.label === '存入 InboxVault/', JSON.stringify(modeUi));
  await popup.selectOption('#imageMode', 'remote');

  await popup.click('#copy');
  await waitState(popup, 'copy', 'done');
  await popup.click('#save');
  await waitState(popup, 'save', 'done');
  const bothUi = await ui(popup);
  check('I49 複製與收藏的結果也在各自的按鈕上',
    bothUi.copy.label === '已複製' && /^已(收藏|更新收藏)$/.test(bothUi.save.label), JSON.stringify(bothUi));
  await popup.fill('#title', '改過的標題');
  await popup.press('#title', 'Tab');
  const editedUi = await ui(popup);
  check('I50 改標題後三顆按鈕都恢復',
    ['download', 'copy', 'save'].every((id) => editedUi[id].state === 'idle'), JSON.stringify(editedUi));

  await popup.evaluate(() => { window.__fake['export-web'] = { ok: false, error: '測試錯誤原因' }; });
  await popup.click('#download');
  await waitState(popup, 'download', 'error');
  const errorUi = await ui(popup);
  check('I51 失敗時按鈕可以再試一次，下方說明原因',
    errorUi.download.label === '沒有存成功，再試一次' && !errorUi.download.disabled && errorUi.statusShown && errorUi.status === '測試錯誤原因',
    JSON.stringify(errorUi));
  /* 改完標題不離開欄位，直接按按鈕：錯誤說明收掉時按鈕不能從游標下跑掉 */
  await popup.evaluate(() => { window.__fake = {}; });
  await popup.fill('#title', '失敗後改標題');
  await popup.click('#download');
  const retried = await waitState(popup, 'download', 'done').then(() => true, () => false);
  check('I57 失敗後改標題直接再按一次，按得到也存得成功', retried, JSON.stringify(await ui(popup)));
  await popup.evaluate(() => { window.__fake['export-web'] = { ok: false, error: '測試錯誤原因' }; });
  await popup.click('#download');
  await waitState(popup, 'download', 'error');
  await popup.selectOption('#imageMode', 'base64');
  const recoveredUi = await ui(popup);
  check('I56 失敗後改了圖片模式，按鈕恢復，錯誤說明也收掉',
    recoveredUi.download.state === 'idle' && !recoveredUi.statusShown, JSON.stringify(recoveredUi));
  await popup.selectOption('#imageMode', 'remote');
  await popup.evaluate(() => { window.__fake = { 'save-web': 'throw' }; });
  await popup.click('#save');
  await waitState(popup, 'save', 'error');
  const throwUi = await ui(popup);
  check('I52 背景沒回應時按鈕不會卡在進行中',
    throwUi.save.label === '收藏失敗' && !throwUi.save.disabled && !throwUi.download.disabled && throwUi.statusShown, JSON.stringify(throwUi));
  await popup.evaluate(() => {
    window.__fake = { 'export-web': { ok: true, name: 'partial', failed: ['a', 'b'], bundle: { dirName: '', mdName: 'partial.md', markdown: '# partial', files: [] } } };
  });
  await popup.click('#download');
  await waitState(popup, 'download', 'done');
  const partialUi = await ui(popup);
  check('I53 部分檔案抓不到時，按鈕顯示已存入，下方說明少了什麼',
    partialUi.download.label === '已存入 InboxVault/' && partialUi.statusShown && partialUi.status === '2 個檔案抓不到，已保留原網址。',
    JSON.stringify(partialUi));
  await popup.close();

  /* 22c. 換了存放位置、或還沒選資料夾時，存放位置那一列會再出現 */
  await setSettings({ destination: 'downloads', rootFolder: 'Other' });
  popup = await openPopupFor(embedTabId);
  check('I54 換存放位置後再顯示一次', await popup.isVisible('#destRow') && (await popup.textContent('#destText')).includes('下載/Other'), await popup.textContent('#destText'));
  await popup.evaluate(() => mdvSetFolder(null));
  await popup.close();
  await setSettings({ destination: 'folder', rootFolder: 'Inkjar' });
  popup = await openPopupFor(embedTabId);
  await popup.click('#download');
  await waitState(popup, 'download', 'error');
  const missingUi = await ui(popup);
  check('I55 還沒選資料夾時顯示「選擇資料夾」，按下存檔會說明原因',
    await popup.isVisible('#destRow') && (await popup.textContent('#changeDest')) === '選擇資料夾'
    && missingUi.statusShown && missingUi.status.includes('選擇資料夾'),
    JSON.stringify(missingUi));
  await popup.close();
  await setSettings({ inboxMode: false });

  /* 23. Options page overridden rows visual state */
  const optCheck = await ctx.newPage();
  watchErrors(optCheck, 'options-override');
  await optCheck.goto(ext('options/options.html'));
  await sleep(200);
  const readOverrides = () => optCheck.evaluate(() => {
    const ids = ['imageMode', 'perClipFolder', 'webNameTemplate'];
    return ids.map((id) => {
      const el = document.getElementById(id);
      const row = el.closest('[data-inbox-override]');
      const badge = row ? row.querySelector('.override-badge') : null;
      return {
        id,
        overridden: Boolean(row && row.classList.contains('is-overridden')),
        badgeVisible: Boolean(badge && !badge.hidden),
        badgeText: badge ? badge.textContent.trim() : '',
        disabled: el.disabled
      };
    });
  });
  const offState = await readOverrides();
  await optCheck.check('#inboxMode');
  await sleep(150);
  const onState = await readOverrides();
  await optCheck.uncheck('#inboxMode');
  await sleep(150);
  const offAgain = await readOverrides();
  await optCheck.close();

  check('I43 設定頁切換 inboxMode 即時更新 3 個被接管列的淡化與標籤（不禁用輸入）',
    offState.every((r) => !r.overridden && !r.badgeVisible && !r.disabled)
    && onState.every((r) => r.overridden && r.badgeVisible && r.badgeText === '由筆記庫格式決定' && !r.disabled)
    && offAgain.every((r) => !r.overridden && !r.badgeVisible && !r.disabled),
    JSON.stringify({ offState, onState, offAgain }));

  const failed = results.filter((r) => !r.ok);
  console.log(`\nInbox E2E: ${results.length - failed.length}/${results.length} passed`);
  if (errors.length) console.log('Errors:\n' + errors.join('\n'));
  await ctx.close();
  if (failed.length || errors.length) process.exit(1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
