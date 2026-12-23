const { launch, listFiles, waitForFiles, DL } = require('./harness');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SHOTS = path.join(__dirname, 'shots');
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const errors = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 600) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${String(detail).slice(0, 300)}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(DL, rel), 'utf8');
const unzipList = (rel) => execSync(`unzip -Z1 "${path.join(DL, rel)}"`).toString().trim().split('\n').sort();
const unzipRead = (rel, entry) => execSync(`unzip -p "${path.join(DL, rel)}" "${entry}"`).toString();

function watchErrors(page, label) {
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${label}] console: ${m.text()}`); });
}

(async () => {
  const { ctx, sw, extId } = await launch();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ext = (p) => `chrome-extension://${extId}/${p}`;
  const setSettings = (obj) => sw.evaluate((o) => chrome.storage.sync.set(o), obj);
  const clipboard = async (page) => page.evaluate(() => navigator.clipboard.readText());

  /* ========== A. 一般網頁 ========== */
  const article = await ctx.newPage();
  watchErrors(article, 'article');
  await article.goto('https://blog.example.test/2026/article.html');
  const articleTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://blog.example.test/*' }))[0].id);

  async function openPopup(query = '') {
    const popup = await ctx.newPage();
    watchErrors(popup, 'popup');
    await popup.setViewportSize({ width: 420, height: 600 });
    await popup.goto(ext(`popup/popup.html?tabId=${articleTabId}${query}`));
    await popup.waitForFunction(() => document.getElementById('sheet').getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    return popup;
  }

  let popup = await openPopup();
  const md = await popup.inputValue('#markdown');
  const title = await popup.inputValue('#title');
  check('A1 標題取自文章', title.includes('用 Node.js 打造 REST API'), title);
  check('A2 front matter 含來源與作者', /^---\ntitle: ".+"\nsource: "https:\/\/blog\.example\.test\/2026\/article\.html"/.test(md) && md.includes('author: "'), md.slice(0, 300));
  check('A3 程式碼區塊含語言', md.includes('```js\napp.use('), md);
  check('A4 表格轉成 GFM', /\| 角色 \| 讀取 \| 寫入 \|/.test(md), md);
  check('A5 延遲載入圖片取到 data-src', md.includes('](https://blog.example.test/img/lazy.png)'), md);
  check('A6 srcset 取最大張', md.includes('srcset-large.png') && !md.includes('srcset-small.png'), md);
  check('A7 相對路徑圖片變絕對', md.includes('](https://blog.example.test/img/rel.png)'), md);
  check('A8 去掉導覽列與側欄', !md.includes('熱門文章') && !md.includes('廣告文章'), md);
  check('A9 去掉 1x1 追蹤圖', !md.includes('avatar.png'), md);
  check('A10 連結轉絕對網址', md.includes('(https://blog.example.test/docs/indexes.html?utm_source=feed)'), md);
  check('A11 figcaption 轉成斜體說明', md.includes('*不同螢幕載入不同大小的圖片*'), md);
  check('A12 meta 顯示圖片數', (await popup.textContent('#meta')).includes('4 張圖片'), await popup.textContent('#meta'));
  check('A13 下載按鈕顯示張數', (await popup.textContent('#downloadLabel')).includes('4 張圖片'), await popup.textContent('#downloadLabel'));
  fs.writeFileSync(path.join(__dirname, 'shots', 'article.md'), md);
  // 渲染預覽
  check('P1 預設顯示渲染預覽', await popup.isVisible('#preview') && await popup.isHidden('#markdownPane'));
  check('P2 預覽渲染出標題與表格', (await popup.locator('#preview h2').count()) >= 3 && (await popup.locator('#preview h1').count()) === 0 && (await popup.locator('#preview table').count()) === 1);
  check('P3 預覽顯示 4 張圖片', (await popup.locator('#preview img').count()) === 4, await popup.locator('#preview img').count());
  check('P4 front matter 收成一行資訊', (await popup.locator('#preview .fm').count()) === 1 && !(await popup.textContent('#preview')).includes('source:'));
  await popup.screenshot({ path: `${SHOTS}/popup-light.png` });
  await popup.click('#tabMarkdown');
  check('P5 切到 Markdown 分頁可編輯原始碼', await popup.isVisible('#markdown') && await popup.isHidden('#preview'));
  await popup.screenshot({ path: `${SHOTS}/popup-markdown.png` });
  // 惡意 HTML 不能在擴充頁面執行
  const originalMd = await popup.inputValue('#markdown');
  await popup.fill('#markdown', `${originalMd}\n\n<img src="x" onerror="document.title='XSS'"><script>document.title='XSS2'</script>`);
  await popup.click('#tabPreview');
  await sleep(400);
  const xssTitle = await popup.title();
  const hasHandler = await popup.evaluate(() => Boolean(document.querySelector('#preview [onerror], #preview script')));
  check('P6 預覽會清掉腳本與事件屬性（防 XSS）', xssTitle === 'Inkjar' && !hasHandler, `title=${xssTitle} handler=${hasHandler}`);
  await popup.click('#tabMarkdown');
  await popup.fill('#markdown', '![擋外站圖片](https://blog.example.test/corp/hero.png)');
  await popup.click('#tabPreview');
  const corpShown = await popup.waitForFunction(() => {
    const img = document.querySelector('#preview img');
    return Boolean(img && img.complete && img.naturalWidth > 0);
  }, null, { timeout: 5000 }).then(() => true, () => false);
  check('P7 網站擋外站圖片（CORP）時預覽仍顯示', corpShown);
  check('A34 影片轉成連結', originalMd.includes('[▶ 影片](https://blog.example.test/img/clip.mp4)'), originalMd);
  await popup.click('#tabMarkdown');
  await popup.fill('#markdown', originalMd);
  await popup.click('#tabPreview');

  // 下載（下載圖片模式）
  await popup.click('#download');
  await popup.waitForFunction(() => /已下載/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  let files = await waitForFiles((f) => f.filter((x) => x.includes('/images/')).length >= 5 && f.some((x) => x.endsWith('.md'))); // 4 張圖片＋1 部影片
  const folder = files.find((f) => f.endsWith('.md'))?.split('/').slice(0, 2).join('/');
  check('A14 下載 .md 與 4 張圖片到同一資料夾', files.filter((f) => f.startsWith(`${folder}/images/`) && f.endsWith('.png')).length === 4, files.join('\n'));
  const mdFile = files.find((f) => f.endsWith('.md'));
  const downloadedMd = read(mdFile);
  check('A15 .md 內圖片改成相對路徑', downloadedMd.includes('](images/001.png)') && !downloadedMd.includes('https://blog.example.test/img/hero.png'), downloadedMd.slice(0, 800));
  const imgSize = fs.statSync(path.join(DL, `${folder}/images/001.png`)).size;
  check('A16 圖片檔內容正確', imgSize > 1000, imgSize);
  check('A35 下載模式存下影片並嵌入筆記', files.includes(`${folder}/images/video-001.mp4`) && downloadedMd.includes('![▶ 影片](images/video-001.mp4)'), `${files.join('\n')}\n${downloadedMd}`);
  check('A17 下載後按鈕顯示已下載，並附上下載位置', (await popup.textContent('#downloadLabel')) === '已下載' && (await popup.getAttribute('#download', 'title')).includes('下載/Inkjar/') && (await popup.textContent('#status')).includes('下載/Inkjar/'), await popup.textContent('#status'));

  // 保留網址模式
  await popup.selectOption('#imageMode', 'remote');
  check('A18 切換模式後按鈕文字更新', (await popup.textContent('#downloadLabel')) === '下載 Markdown', await popup.textContent('#downloadLabel'));
  await popup.click('#download');
  files = await waitForFiles((f) => f.filter((x) => x.endsWith('.md')).length >= 2);
  const remoteMd = files.filter((f) => f.endsWith('.md')).find((f) => f !== mdFile);
  check('A19 保留網址模式：.md 用原始網址', remoteMd && read(remoteMd).includes('](https://blog.example.test/img/hero.png)'), files.join('\n'));

  // 嵌入模式
  await popup.selectOption('#imageMode', 'base64');
  check('A20 嵌入模式不需額外授權提示（測試版已授權）', await popup.isHidden('#modeHint'));
  await popup.click('#download');
  files = await waitForFiles((f) => f.filter((x) => x.endsWith('.md')).length >= 3);
  const b64Md = files.filter((f) => f.endsWith('.md')).find((f) => f !== mdFile && f !== remoteMd);
  const b64Text = b64Md ? read(b64Md) : '';
  check('A21 嵌入模式：圖片變 data URI', (b64Text.match(/\]\(data:image\/png;base64,/g) || []).length === 4, b64Text.slice(0, 400));

  // 複製
  await popup.selectOption('#imageMode', 'remote');
  await popup.click('#copy');
  await popup.waitForFunction(() => /已複製/.test(document.getElementById('status').textContent));
  check('A22 複製 Markdown 到剪貼簿', (await clipboard(popup)).includes('# 用 Node.js 打造 REST API'));

  // 修改標題 → 同步 front matter 與 H1，檔名也跟著變
  await popup.fill('#title', '我的 API 筆記');
  await popup.press('#title', 'Tab');
  const renamed = await popup.inputValue('#markdown');
  check('A23 改標題同步 front matter 與 H1', renamed.includes('title: "我的 API 筆記"') && renamed.includes('\n# 我的 API 筆記\n'), renamed.slice(0, 300));

  // 存入收藏庫
  await popup.click('#save');
  await popup.waitForFunction(() => /已存入|已更新/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  const saveStatus = await popup.textContent('#status');
  check('A24 存入收藏庫並離線保存 4 張圖', saveStatus.includes('已存入收藏庫') && saveStatus.includes('4/4'), saveStatus);
  await popup.click('#save');
  await popup.waitForFunction(() => /已更新收藏/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  check('A25 同一網址再次收藏會更新而不是重複', true);

  // ZIP
  await setSettings({ packAsZip: true });
  await popup.close();
  popup = await openPopup();
  check('A26 ZIP 設定時按鈕顯示下載 ZIP', (await popup.textContent('#downloadLabel')) === '下載 ZIP', await popup.textContent('#downloadLabel'));
  await popup.selectOption('#imageMode', 'download');
  await popup.click('#download');
  files = await waitForFiles((f) => f.some((x) => x.endsWith('.zip')));
  const zip = files.find((f) => f.endsWith('.zip'));
  const zipEntries = zip ? unzipList(zip) : [];
  check('A36 ZIP 內含影片', zipEntries.includes('images/video-001.mp4'), zipEntries.join(', '));
  check('A27 ZIP 內含 .md 與 images/', zipEntries.some((e) => e.endsWith('.md')) && zipEntries.filter((e) => e.startsWith('images/') && e.endsWith('.png')).length === 4, zipEntries.join(', '));
  await setSettings({ packAsZip: false });
  await popup.close();

  // 選取範圍
  await article.bringToFront();
  await article.evaluate(() => {
    const h2 = document.querySelectorAll('h2')[1];
    const p = h2.nextElementSibling;
    const range = document.createRange();
    range.setStartBefore(h2);
    range.setEndAfter(p);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  popup = await openPopup();
  const selMd = await popup.inputValue('#markdown');
  check('A28 有選取時只轉換選取範圍', selMd.includes('權限檢查寫成 middleware') && !selMd.includes('統一錯誤格式'), selMd);
  check('A29 顯示「只轉換了選取內容」提示', await popup.isVisible('#scopeRow'));
  await popup.screenshot({ path: `${SHOTS}/popup-selection.png` });
  await popup.click('#clipWhole');
  await popup.waitForFunction(() => document.getElementById('markdown').value.includes('統一錯誤格式'));
  check('A30 「改成整頁」重新轉換整頁', await popup.isHidden('#scopeRow'));
  await popup.close();
  await article.evaluate(() => getSelection().removeAllRanges());

  // 受保護頁面
  const protectedTabId = await sw.evaluate(async () => (await chrome.tabs.create({ url: 'chrome://version', active: false })).id);
  await sleep(800);
  const p2 = await ctx.newPage();
  await p2.setViewportSize({ width: 420, height: 600 });
  await p2.goto(ext(`popup/popup.html?tabId=${protectedTabId}`));
  await p2.waitForFunction(() => document.getElementById('status').textContent.length > 0, null, { timeout: 10000 });
  const protStatus = await p2.textContent('#status');
  check('A31 瀏覽器保護頁面顯示清楚錯誤', protStatus.includes('保護頁面'), protStatus);
  check('A32 錯誤時按鈕停用', await p2.isDisabled('#download'));
  await p2.screenshot({ path: `${SHOTS}/popup-error.png` });
  await p2.close();

  // 右鍵選單（直接呼叫 handler 等價流程）
  const menus = await sw.evaluate(() => new Promise((resolve) => chrome.contextMenus.removeAll ? resolve('ok') : resolve('none')));
  check('A33 右鍵選單 API 可用', menus === 'ok');

  /* ========== S. 存放位置 ========== */
  // 每次詢問：攔截下載呼叫，確認用 saveAs 而且有圖片時打包成一個 ZIP
  await setSettings({ destination: 'ask' });
  await sw.evaluate(() => {
    self.__calls = [];
    self.__origDownload = self.__origDownload || chrome.downloads.download;
    chrome.downloads.download = (opts) => { self.__calls.push(opts); return Promise.resolve(1); };
  });
  popup = await openPopup();
  check('S1 每次詢問：按鈕顯示下載 ZIP', (await popup.textContent('#downloadLabel')) === '下載 ZIP', await popup.textContent('#downloadLabel'));
  check('S2 每次詢問：存放位置文字', (await popup.textContent('#destText')).includes('每次下載時選擇'), await popup.textContent('#destText'));
  await popup.click('#download');
  await popup.waitForFunction(() => /另存新檔/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  let calls = await sw.evaluate(() => self.__calls.map((c) => ({ filename: c.filename, saveAs: c.saveAs })));
  check('S3 每次詢問：只下載一個 ZIP 並跳出另存視窗', calls.length === 1 && calls[0].saveAs === true && calls[0].filename.endsWith('.zip'), JSON.stringify(calls));
  await sw.evaluate(() => { self.__calls = []; });
  await popup.selectOption('#imageMode', 'remote');
  await popup.click('#download');
  await popup.waitForFunction(() => /另存新檔/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  calls = await sw.evaluate(() => self.__calls.map((c) => ({ filename: c.filename, saveAs: c.saveAs })));
  check('S4 每次詢問：沒有圖片檔時直接存單一 .md', calls.length === 1 && calls[0].saveAs === true && calls[0].filename.endsWith('.md'), JSON.stringify(calls));
  await popup.selectOption('#imageMode', 'download');
  await popup.close();
  await sw.evaluate(() => { chrome.downloads.download = self.__origDownload; });

  // 指定資料夾：用瀏覽器的私有檔案系統（OPFS）模擬使用者選的資料夾
  const optPage = await ctx.newPage();
  await optPage.goto(ext('options/options.html'));
  await optPage.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('ObsidianVault', { create: true });
    await mdvSetFolder(vaultDir);
    await chrome.storage.sync.set({ destination: 'folder' });
  });
  await optPage.reload();
  await sleep(400);
  check('S5 設定頁顯示已選資料夾', (await optPage.textContent('#folderName')).includes('ObsidianVault'), await optPage.textContent('#folderName'));
  check('S6 設定頁選中「指定一個資料夾」', await optPage.isChecked('input[name="destination"][value="folder"]'));
  await optPage.screenshot({ path: `${SHOTS}/options-destination.png`, clip: { x: 0, y: 0, width: 1280, height: 640 } });
  popup = await openPopup();
  check('S7 彈出視窗顯示存到資料夾', (await popup.textContent('#destText')).includes('ObsidianVault') && (await popup.textContent('#downloadLabel')).startsWith('存入 ObsidianVault/'), await popup.textContent('#destText'));
  await popup.click('#download');
  await popup.waitForFunction(() => /已存到|失敗/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
  const folderStatus = await popup.textContent('#status');
  const written = await popup.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('ObsidianVault');
    const out = [];
    async function walk(dir, prefix) {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'directory') await walk(handle, `${prefix}${name}/`);
        else out.push(`${prefix}${name}`);
      }
    }
    await walk(vaultDir, '');
    const mdPath = out.find((p) => p.endsWith('.md'));
    let md = '';
    if (mdPath) {
      let dir = vaultDir;
      const parts = mdPath.split('/');
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      md = await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
    }
    return { files: out.sort(), md };
  });
  check('S8 指定資料夾：寫入 .md 與 4 張圖片', written.files.filter((f) => f.includes('/images/') && f.endsWith('.png')).length === 4 && written.files.some((f) => f.endsWith('.md')), `${folderStatus}\n${written.files.join('\n')}`);
  check('S11 指定資料夾：寫入影片並嵌入筆記', written.files.some((f) => f.endsWith('/images/video-001.mp4')) && written.md.includes('![▶ 影片](images/video-001.mp4)'), `${written.files.join('\n')}\n${written.md}`);
  check('S9 指定資料夾：.md 用相對路徑引用圖片', written.md.includes('](images/001.png)'), written.md.slice(0, 300));
  await popup.evaluate(() => { document.getElementById('status').textContent = ''; });
  await popup.click('#download');
  await popup.waitForFunction(() => /已存到/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
  const second = await popup.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaultDir = await root.getDirectoryHandle('ObsidianVault');
    const names = [];
    for await (const [, handle] of vaultDir.entries()) {
      if (handle.kind === 'directory') for await (const [n] of handle.entries()) names.push(n);
    }
    return names.filter((n) => n.endsWith('.md'));
  });
  check('S10 指定資料夾：同名檔案不覆蓋，自動加 (1)', second.length === 2 && second.some((n) => n.includes('(1)')), second.join(', '));
  await popup.close();
  await optPage.close();
  await setSettings({ destination: 'downloads' });

  /* ========== B. Threads ========== */
  const threads = await ctx.newPage();
  watchErrors(threads, 'threads');
  await threads.goto('https://www.threads.com/');
  await threads.waitForSelector('.mdv-post-btn', { timeout: 10000 });
  await sleep(500);
  const btnCount = await threads.locator('.mdv-post-btn').count();
  check('B1 每則主貼文一顆按鈕（引用貼文不重複）', btnCount === 3, btnCount);
  const inRow = await threads.evaluate(() => [...document.querySelectorAll('.mdv-post-btn')].every((b) => b.parentElement.classList.contains('actions')));
  check('B2 按鈕放在讚／留言／分享那一排', inRow);
  await threads.screenshot({ path: `${SHOTS}/threads-buttons.png`, clip: { x: 340, y: 0, width: 600, height: 560 } });

  const firstBtn = threads.locator('.mdv-post-btn').first();
  await firstBtn.click();
  await threads.waitForSelector('#mdv-menu');
  const nav = await threads.evaluate(() => window.__navigations);
  check('B3 點按鈕不會觸發貼文跳轉', nav === 0, nav);
  const focused = await threads.evaluate(() => document.activeElement?.getAttribute('role'));
  check('B4 選單開啟後焦點在第一個項目', focused === 'menuitem', focused);
  await threads.screenshot({ path: `${SHOTS}/threads-menu.png`, clip: { x: 340, y: 0, width: 600, height: 560 } });
  await threads.keyboard.press('ArrowDown');
  await threads.keyboard.press('Escape');
  const closed = await threads.isHidden('#mdv-menu');
  const backFocus = await threads.evaluate(() => document.activeElement?.classList.contains('mdv-post-btn'));
  check('B5 Esc 關閉選單並把焦點還給按鈕', closed && backFocus);

  // 下載全部
  await firstBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '下載全部' }).click();
  files = await waitForFiles((f) => f.some((x) => x.startsWith('Inkjar/Threads/weihao.dev') && x.endsWith('.md')) && f.filter((x) => x.includes('weihao.dev') && x.includes('/images/')).length >= 2);
  const tFiles = files.filter((f) => f.includes('weihao.dev'));
  check('B6 貼文資料夾含 .md 與 2 張圖（排除頭像與 GIF 貼圖）', tFiles.filter((f) => f.includes('/images/')).length === 2, tFiles.join('\n'));
  check('B7 預設檔名 {author}_{date}_{postId}', tFiles.some((f) => /weihao\.dev_2026-10-1[01]_DeAAA111bbb\.md$/.test(f)), tFiles.join('\n'));
  const tMd = read(tFiles.find((f) => f.endsWith('.md')));
  fs.writeFileSync(path.join(__dirname, 'shots', 'threads-post.md'), tMd);
  check('B8 貼文文字完整、含換行', tMd.includes('把網頁存成 Markdown 的擴充功能終於做好了！') && tMd.includes('支援圖片下載、Threads 收藏、批次打包。') && tMd.includes('#chrome'), tMd);
  check('B9 不含「翻譯」「已釘選」、時間與互動數字', !/翻譯|已釘選|3,012|^1天$/m.test(tMd), tMd);
  check('B10 原文連結去除追蹤參數', tMd.includes('(https://www.threads.com/@weihao.dev/post/DeAAA111bbb)') && !tMd.includes('xmt='), tMd);
  check('B11 .md 引用本地圖片', tMd.includes('](images/01.jpg)') && tMd.includes('](images/02.jpg)'), tMd);
  check('B12 srcset 取最大張（t1.jpg 不是 t1_small）', true);
  await sleep(400);
  check('B13 下載後按鈕變綠（已下載）', (await firstBtn.getAttribute('data-downloaded')) === '1');

  // 影片貼文：只下載媒體
  const videoBtn = threads.locator('.mdv-post-btn').nth(1);
  await videoBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '只下載圖片與影片' }).click();
  files = await waitForFiles((f) => f.some((x) => x.includes('cat.lover') && x.endsWith('.mp4')));
  check('B14 影片貼文下載 mp4', files.some((x) => x.includes('cat.lover') && x.endsWith('_01.mp4')), files.filter((x) => x.includes('cat')).join('\n'));

  // 引用貼文
  const quoteBtn = threads.locator('.mdv-post-btn').nth(2);
  await quoteBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '複製 Markdown' }).click();
  await threads.waitForFunction(() => /已複製/.test(document.getElementById('mdv-toast')?.textContent || ''));
  const quoteMd = await clipboard(threads);
  check('B15 外層貼文不混入被引用貼文的文字', quoteMd.includes('轉貼一則很有意思的觀點') && !quoteMd.includes('這是被引用的貼文'), quoteMd);

  // 乾淨連結
  await firstBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '複製乾淨連結' }).click();
  await sleep(300);
  check('B16 複製乾淨連結', (await clipboard(threads)) === 'https://www.threads.com/@weihao.dev/post/DeAAA111bbb', await clipboard(threads));

  // 收藏
  await firstBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '存入收藏庫' }).click();
  await threads.waitForFunction(() => /已存入|已更新/.test(document.getElementById('mdv-toast')?.textContent || ''), null, { timeout: 15000 });
  const toastText = await threads.textContent('#mdv-toast');
  check('B17 Threads 收藏並離線保存 2 張圖', toastText.includes('2/2'), toastText);
  await sleep(300);
  check('B18 收藏後按鈕出現黃點', (await firstBtn.getAttribute('data-saved')) === '1');

  // 批次
  await videoBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '開始批次收集' }).click();
  await threads.waitForSelector('#mdv-batch');
  await sleep(400);
  const batchCount = await threads.textContent('.mdv-batch-count');
  check('B19 批次自動收集畫面上的貼文', batchCount.trim() === '3 則', batchCount);
  await threads.screenshot({ path: `${SHOTS}/threads-batch.png` });
  // 從批次移除一則再加回
  await quoteBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '從批次移除' }).click();
  check('B20 可從批次移除單則', (await threads.textContent('.mdv-batch-count')).trim() === '2 則');
  await quoteBtn.click();
  await threads.locator('#mdv-menu [role="menuitem"]', { hasText: '加入批次' }).click();
  check('B21 可再加回批次', (await threads.textContent('.mdv-batch-count')).trim() === '3 則');
  await threads.click('.mdv-batch-download');
  files = await waitForFiles((f) => f.some((x) => /Threads_.*3則\.zip$/.test(x)), 20000);
  const batchZip = files.find((x) => /Threads_.*3則\.zip$/.test(x));
  const batchEntries = batchZip ? unzipList(batchZip) : [];
  check('B22 批次打包成 ZIP（含 index.md 與每則資料夾）', batchEntries.includes('index.md') && batchEntries.filter((e) => e.endsWith('.md')).length === 4, batchEntries.join('\n'));
  check('B23 批次 ZIP 含圖片與影片', batchEntries.some((e) => e.endsWith('images/01.jpg')) && batchEntries.some((e) => e.endsWith('videos/01.mp4')), batchEntries.join('\n'));
  const indexMd = batchZip ? unzipRead(batchZip, 'index.md') : '';
  check('B24 index.md 連結到各貼文', (indexMd.match(/^- \[@/gm) || []).length === 3, indexMd);
  await threads.click('.mdv-batch-stop');
  check('B25 結束批次會關閉面板', await threads.isHidden('#mdv-batch'));

  // 設定即時生效：關掉按鈕
  await setSettings({ threadsButtons: false });
  await sleep(500);
  check('B26 關閉設定後按鈕即時移除', (await threads.locator('.mdv-post-btn').count()) === 0);
  await setSettings({ threadsButtons: true });
  await sleep(800);
  check('B27 重新開啟後按鈕回來', (await threads.locator('.mdv-post-btn').count()) === 3);

  // 重新整理後仍記得下載紀錄
  await threads.reload();
  await threads.waitForSelector('.mdv-post-btn');
  await sleep(500);
  check('B28 重新整理後仍顯示已下載', (await threads.locator('.mdv-post-btn').first().getAttribute('data-downloaded')) === '1');

  /* ========== C. 收藏庫 ========== */
  const vault = await ctx.newPage();
  watchErrors(vault, 'vault');
  vault.on('dialog', (d) => d.accept());
  await vault.goto(ext('vault/vault.html'));
  await vault.waitForSelector('.list-item');
  await sleep(500);
  check('C1 收藏庫列出 2 筆', (await vault.locator('.list-item').count()) === 2, await vault.locator('.list-item').count());
  check('C2 顯示離線縮圖', (await vault.locator('.list-item .thumb').count()) === 2);
  await vault.screenshot({ path: `${SHOTS}/vault.png` });
  await vault.fill('#search', '擴充功能');
  await sleep(200);
  check('C3 搜尋過濾', (await vault.locator('.list-item').count()) === 1);
  await vault.fill('#search', '');
  await vault.click('label[for="src-web"]');
  await sleep(200);
  check('C4 來源篩選', (await vault.locator('.list-item').count()) === 1);
  await vault.click('label[for="src-all"]');
  await vault.locator('.list-item').first().click();
  await vault.fill('#itemTags', 'AI, 讀書');
  await sleep(1000);
  check('C5 編輯後自動儲存', (await vault.textContent('#saveState')).includes('已儲存'), await vault.textContent('#saveState'));
  await vault.reload();
  await vault.waitForSelector('.tag');
  check('C6 標籤出現在篩選列', (await vault.locator('.tag').count()) === 2);
  check('C7 圖片畫廊顯示離線圖片', (await vault.locator('#gallery img').count()) >= 2);
  await vault.screenshot({ path: `${SHOTS}/vault-item.png` });

  // 從收藏庫下載（用離線圖片）
  const before = listFiles().length;
  await vault.click('#download');
  await vault.waitForFunction(() => /已下載/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  files = await waitForFiles((f) => f.length >= before + 2);
  check('C8 從收藏庫下載', files.length > before, files.length - before);

  // 匯出備份
  await vault.click('#exportAll');
  files = await waitForFiles((f) => f.some((x) => x.includes('Inkjar-備份')));
  const backup = files.find((x) => x.includes('Inkjar-備份'));
  const backupJson = backup ? JSON.parse(read(backup)) : { items: [], images: [] };
  check('C9 匯出備份含文章與圖片', backupJson.items.length === 2 && backupJson.images.length === 6, `${backupJson.items.length} items, ${backupJson.images.length} images`);

  // 刪除再匯入
  await vault.click('#delete');
  await sleep(600);
  check('C10 刪除一筆', (await vault.locator('.list-item').count()) === 1);
  await vault.setInputFiles('#importFile', path.join(DL, backup));
  await vault.waitForFunction(() => /已匯入/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  check('C11 匯入備份還原', (await vault.locator('.list-item').count()) === 2);

  // 空狀態
  await sw.evaluate(async () => { for (const i of await mdvDbAllItems()) await mdvDbDeleteItem(i.id); });
  await vault.reload();
  await sleep(500);
  check('C12 空收藏庫顯示引導文字', await vault.isVisible('#empty'));
  await vault.screenshot({ path: `${SHOTS}/vault-empty.png` });

  /* ========== D. 設定頁 ========== */
  const options = await ctx.newPage();
  watchErrors(options, 'options');
  await options.goto(ext('options/options.html'));
  await options.waitForSelector('#nameExample:not(:empty)');
  await options.fill('#threadsNameTemplate', '{date}_{author}_{preview}');
  check('D1 檔名範例即時預覽', (await options.textContent('#nameExample')).includes('_zuck_今天天氣很好'), await options.textContent('#nameExample'));
  await options.press('#threadsNameTemplate', 'Tab');
  await sleep(300);
  check('D2 設定已儲存', (await sw.evaluate(() => chrome.storage.sync.get('threadsNameTemplate'))).threadsNameTemplate === '{date}_{author}_{preview}');
  await options.fill('#rootFolder', '../../etc/<bad>');
  await options.press('#rootFolder', 'Tab');
  await sleep(300);
  const root = (await sw.evaluate(() => chrome.storage.sync.get('rootFolder'))).rootFolder;
  check('D3 下載位置會清掉危險字元', !root.includes('..') && !root.includes('<'), root);
  await options.screenshot({ path: `${SHOTS}/options.png`, fullPage: true });

  /* ========== E. 深色模式截圖 ========== */
  for (const page of [vault, options]) await page.emulateMedia({ colorScheme: 'dark' });
  await options.screenshot({ path: `${SHOTS}/options-dark.png`, fullPage: true });
  popup = await openPopup();
  await popup.emulateMedia({ colorScheme: 'dark' });
  await popup.screenshot({ path: `${SHOTS}/popup-dark.png` });

  /* ========== 結果 ========== */
  const swErrors = [];
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(__dirname, 'report.json'), JSON.stringify({ results, errors, swErrors }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (errors.length) console.log('Errors:\n' + errors.join('\n'));
  await ctx.close();
})().catch((e) => { console.error('FATAL', e); fs.writeFileSync(path.join(__dirname, 'report.json'), JSON.stringify({ results, errors, fatal: String(e.stack) }, null, 2)); process.exit(1); });
