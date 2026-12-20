/* Inkjar for Threads：在每則貼文加上下載按鈕、批次收集、收藏 */
(() => {
  if (window.__mdvThreadsLoaded) return;
  window.__mdvThreadsLoaded = true;

  const BOUNDARY = '[data-pressable-container], article, [role="article"]';
  const UI_ATTR = 'data-mdv-ui';
  const MIN_MEDIA = 96;
  const ACTION_LABELS = /^(讚|赞|like|unlike|收回讚|回覆|回复|reply|comment|留言|轉發|转发|repost|分享|share|傳送|send)$/i;
  const SKIP_TEXT = /^(翻譯|查看翻譯|translate|see translation|作者|author|已編輯|edited|更多|more|返回|back|追蹤|追蹤中|已追蹤|follow|following|檢視活動|view activity|·|•|\d[\d,.]*\s*[萬万kKmM]?|\d+\s*(秒|分鐘?|小時|天|週|周|個月|月|年|[smhdwy]))$/i;

  let settings = { ...MDV_DEFAULTS };
  let downloaded = {};
  let saved = {};
  const batch = { active: false, posts: new Map(), content: 'both' };

  /* ---------- 小工具 ---------- */
  const isOurs = (el) => Boolean(el && el.closest && el.closest(`[${UI_ATTR}]`));

  function send(message) {
    return chrome.runtime.sendMessage(message).then((r) => r || { ok: false, error: '沒有回應' })
      .catch((error) => ({ ok: false, error: /context invalidated/i.test(String(error)) ? '擴充功能已更新，請重新整理頁面' : String(error.message || error) }));
  }

  function svg(paths) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  }
  const ICONS = {
    main: svg('<path d="M12 3.5c0 0 3.3 3.9 3.3 6.2a3.3 3.3 0 0 1-6.6 0c0-2.3 3.3-6.2 3.3-6.2z"/><path d="M4.5 13v4a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4"/>'),
    done: svg('<path d="m8.5 8.2 2.6 2.6 4.6-5.2"/><path d="M4.5 13v4a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4"/>'),
    all: svg('<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5 12 16l2.5-2.5"/>'),
    media: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 9"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    vault: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/>'),
    link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    batch: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M17.5 14v7M14 17.5h7"/>'),
    check: svg('<path d="m5 12 5 5 9-10"/>')
  };

  function swallow(el) {
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick'].forEach((type) => {
      el.addEventListener(type, (event) => event.stopPropagation());
    });
    el.addEventListener('click', (event) => event.stopPropagation());
    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') event.stopPropagation();
    });
  }

  let toastTimer = 0;
  function toast(text, tone = '') {
    let node = document.getElementById('mdv-toast');
    if (!node) {
      node = document.createElement('div');
      node.id = 'mdv-toast';
      node.setAttribute(UI_ATTR, '');
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      document.body.appendChild(node);
    }
    node.textContent = text;
    node.dataset.tone = tone;
    node.classList.add('mdv-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('mdv-show'), 3200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute(UI_ATTR, '');
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    }
  }

  /* ---------- 找貼文 ---------- */
  function isNested(el, root) {
    const boundary = el.closest(BOUNDARY);
    return Boolean(boundary && boundary !== root && root.contains(boundary));
  }

  function findPostRoots(scope = document) {
    const roots = [];
    scope.querySelectorAll(BOUNDARY).forEach((el) => {
      if (isOurs(el)) return;
      if (!ownTime(el) || !el.querySelector('a[href*="/post/"]')) return;
      /* 被包在另一則貼文裡的是引用貼文，交給外層處理 */
      const outer = el.parentElement && el.parentElement.closest(BOUNDARY);
      if (outer && ownTime(outer) && outer.querySelector('a[href*="/post/"]')) return;
      roots.push(el);
    });
    return roots;
  }

  function parsePostUrl(href) {
    try {
      const url = new URL(href, location.href);
      const m = url.pathname.match(/^\/@([^/]+)\/post\/([^/?#]+)/);
      if (!m) return null;
      return {
        author: decodeURIComponent(m[1]),
        postId: decodeURIComponent(m[2]),
        url: `https://www.threads.com/@${m[1]}/post/${m[2]}`
      };
    } catch {
      return null;
    }
  }

  function ownTime(root) {
    return Array.from(root.querySelectorAll('time[datetime]')).find((t) => !isNested(t, root)) || null;
  }

  function postInfo(root) {
    const time = ownTime(root);
    const timeLink = time && time.closest('a[href*="/post/"]');
    let info = timeLink ? parsePostUrl(timeLink.getAttribute('href')) : null;
    if (!info) {
      const link = Array.from(root.querySelectorAll('a[href*="/post/"]')).find((a) => !isNested(a, root));
      info = link ? parsePostUrl(link.getAttribute('href')) : null;
    }
    if (!info) return null;
    info.published = time ? time.getAttribute('datetime') : '';
    return info;
  }

  function extractText(root, info) {
    const time = ownTime(root);
    const candidates = Array.from(root.querySelectorAll('[dir="auto"]')).filter((el) => {
      if (isOurs(el) || isNested(el, root)) return false;
      if (el.closest('a[href], time')) return false;
      if (el.closest('button, [role="button"], nav, h1, h2')) return false;
      if (el.querySelector('time, video, img[src]')) return false;
      if (time && !(time.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      const text = (el.innerText || el.textContent || '').trim();
      if (!text) return false;
      if (SKIP_TEXT.test(text)) return false;
      if (info && text.replace(/^@/, '') === info.author) return false;
      return true;
    });
    /* 內外層重複時只留最外層 */
    const outer = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
    const fragments = [];
    outer.forEach((el) => {
      const text = (el.innerText || el.textContent || '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t ]*\n[ \t ]*(翻譯|查看翻譯|翻译|translate|see translation|翻訳)[ \t ]*$/i, '')
        .replace(/[ \t ]+$/gm, '')
        .trim();
      if (text && !fragments.includes(text)) fragments.push(text);
    });
    return fragments.join('\n\n');
  }

  function bestFromSrcset(srcset) {
    let best = '';
    let weight = -1;
    String(srcset || '').split(/,\s+(?=\S)/).forEach((entry) => {
      const [url, d = '1x'] = entry.trim().split(/\s+/);
      const n = parseFloat(d) * (d.endsWith('w') ? 1 : 1000);
      if (url && n > weight) { best = url; weight = n; }
    });
    return best;
  }

  function isAvatar(img) {
    const alt = img.getAttribute('alt') || '';
    const src = img.currentSrc || img.src || '';
    return /大頭貼|頭像|profile|avatar/i.test(alt) || /s150x150|profile_pic|emoji|\/static\//i.test(src);
  }

  /* 影片的封面圖會疊在影片上：用畫面重疊判斷，只看同一則貼文裡的影片 */
  function overlapsVideo(img, videos) {
    const a = img.getBoundingClientRect();
    return videos.some((video) => {
      const b = video.getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const smaller = Math.min(a.width * a.height, b.width * b.height);
      return w > 0 && h > 0 && smaller > 0 && (w * h) / smaller > 0.45;
    });
  }

  function extractImages(root) {
    const urls = [];
    const videos = Array.from(root.querySelectorAll('video')).filter((v) => !isNested(v, root));
    root.querySelectorAll('img').forEach((img) => {
      if (isOurs(img) || isNested(img, root) || isAvatar(img) || overlapsVideo(img, videos)) return;
      /* 有尺寸就看畫面大小（排除 28px 的 GIF 貼圖）；隱藏的輪播圖才看原始寬度 */
      const rect = img.getBoundingClientRect();
      const big = rect.width > 0
        ? rect.width >= MIN_MEDIA && rect.height >= MIN_MEDIA
        : img.naturalWidth >= 240;
      if (!big) return;
      const src = bestFromSrcset(img.getAttribute('srcset')) || img.currentSrc || img.getAttribute('src') || '';
      if (!/^https?:/i.test(src)) return;
      const abs = new URL(src, location.href).href;
      if (!urls.includes(abs)) urls.push(abs);
    });
    return urls;
  }

  /* blob: 影片抓不到檔案時，試著從頁面內嵌資料找同一則貼文的 mp4 */
  function findVideoUrlInScripts(postId) {
    if (!postId) return '';
    for (const script of document.querySelectorAll('script[type="application/json"], script:not([src])')) {
      const text = script.textContent || '';
      const at = text.indexOf(`"code":"${postId}"`);
      if (at < 0) continue;
      const windowText = text.slice(Math.max(0, at - 30000), at + 30000);
      const match = windowText.match(/"video_versions":\[\{[^\]]*?"url":"(https:[^"]+)"/);
      if (match) return match[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    }
    return '';
  }

  function extractVideos(root, info) {
    const videos = [];
    root.querySelectorAll('video').forEach((video) => {
      if (isOurs(video) || isNested(video, root)) return;
      const source = video.querySelector('source[src]');
      let url = video.currentSrc || video.getAttribute('src') || (source && source.getAttribute('src')) || '';
      if (!/^https?:/i.test(url)) url = findVideoUrlInScripts(info && info.postId);
      videos.push({ url, poster: video.getAttribute('poster') || '' });
    });
    return videos;
  }

  function collectPost(root, overrideInfo = null) {
    const info = overrideInfo || postInfo(root);
    if (!info) return null;
    return {
      ...info,
      text: extractText(root, info),
      images: extractImages(root),
      videos: extractVideos(root, info)
    };
  }

  function parseCurrentPostUrl(href = location.href) {
    try {
      const url = new URL(href, location.href);
      if (!/(^|\.)threads\.(com|net)$/i.test(url.hostname)) return null;
      const full = parsePostUrl(url.href);
      if (full) return full;
      const m = url.pathname.match(/^\/post\/([^/?#]+)/);
      if (!m) return null;
      return {
        author: '',
        postId: decodeURIComponent(m[1]),
        url: `https://www.threads.com/post/${m[1]}`
      };
    } catch {
      return null;
    }
  }

  function matchesAuthor(root, author) {
    if (!author) return false;
    const lower = author.toLowerCase();
    return Array.from(root.querySelectorAll('a[href]')).some((a) => {
      if (isOurs(a) || isNested(a, root)) return false;
      const m = (a.getAttribute('href') || '').match(/^\/@([^/?#]+)(?:\/|$)/);
      return Boolean(m && decodeURIComponent(m[1]).toLowerCase() === lower);
    });
  }

  function findFallbackPostRoot(target) {
    const candidates = Array.from(document.querySelectorAll(BOUNDARY)).filter((el) => {
      if (isOurs(el) || !ownTime(el)) return false;
      const outer = el.parentElement && el.parentElement.closest(BOUNDARY);
      if (outer && !isOurs(outer) && ownTime(outer)) return false;
      const info = postInfo(el);
      if (info && info.postId !== target.postId) return false;
      return true;
    });
    if (!candidates.length) return null;
    return candidates.find((el) => matchesAuthor(el, target.author)) || candidates[0];
  }

  function extractCurrentPost({ preferSelection = false } = {}) {
    const target = parseCurrentPostUrl(location.href);
    if (!target) return { ok: false, error: '目前不是 Threads 單篇貼文頁' };

    if (preferSelection) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) {
        return { ok: true, hasSelection: true };
      }
    }

    const roots = findPostRoots();
    const matched = roots.find((root) => postInfo(root)?.postId === target.postId);
    if (matched) {
      const post = collectPost(matched);
      if (post) return { ok: true, post };
    }

    const fallbackRoot = findFallbackPostRoot(target);
    if (fallbackRoot) {
      const time = ownTime(fallbackRoot);
      let author = target.author;
      if (!author) {
        const authorLink = Array.from(fallbackRoot.querySelectorAll('a[href^="/@"]'))
          .find((a) => !isOurs(a) && !isNested(a, fallbackRoot) && !a.getAttribute('href').includes('/post/'));
        const m = authorLink && authorLink.getAttribute('href').match(/^\/@([^/?#]+)/);
        if (m) author = decodeURIComponent(m[1]);
      }
      const info = {
        author,
        postId: target.postId,
        url: author ? `https://www.threads.com/@${author}/post/${target.postId}` : target.url,
        published: time ? time.getAttribute('datetime') : ''
      };
      return { ok: true, post: collectPost(fallbackRoot, info) };
    }

    return { ok: false, error: '找不到主貼文' };
  }

  /* ---------- 按鈕與選單 ---------- */
  /* Threads 的動作圖示用 <svg><title>讚</title> 標示，舊版用 aria-label，兩種都認 */
  function iconLabel(svgEl) {
    return (svgEl.getAttribute('aria-label') || svgEl.querySelector('title')?.textContent || '').trim();
  }

  function findActionRow(root) {
    const actionButtons = Array.from(root.querySelectorAll('svg'))
      .filter((s) => !isOurs(s) && !isNested(s, root) && ACTION_LABELS.test(iconLabel(s)))
      .map((s) => s.closest('[role="button"], button'))
      .filter(Boolean);
    if (actionButtons.length < 2) return null;
    let row = actionButtons[0].parentElement;
    while (row && row !== root && !actionButtons.every((b) => row.contains(b))) row = row.parentElement;
    if (!row || row === root) return null;
    /* 往下找到真正放按鈕的那一層 flex 容器 */
    while (row.children.length === 1 && row.firstElementChild && actionButtons.every((b) => row.firstElementChild.contains(b))) {
      row = row.firstElementChild;
    }
    return row;
  }

  function refreshButtonState(button) {
    const id = button.dataset.postId;
    const isDone = Boolean(downloaded[id]);
    if (button.dataset.downloaded !== (isDone ? '1' : '0')) {
      /* 狀態用形狀表示：下載過的改成「罐子＋勾勾」 */
      button.innerHTML = `${isDone ? ICONS.done : ICONS.main}<span class="mdv-dot" aria-hidden="true"></span>`;
    }
    button.dataset.downloaded = isDone ? '1' : '0';
    button.dataset.saved = saved[id] ? '1' : '0';
    button.dataset.batched = batch.active && batch.posts.has(id) ? '1' : '0';
    const parts = ['Inkjar：下載或收藏這則貼文'];
    if (downloaded[id]) parts.push('已下載過');
    if (saved[id]) parts.push('已在收藏庫');
    button.title = parts.join('，');
    button.setAttribute('aria-label', button.title);
  }

  function attach(root) {
    if (root.querySelector(`.mdv-post-btn`) && !isNested(root.querySelector('.mdv-post-btn'), root)) return;
    const info = postInfo(root);
    if (!info) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mdv-post-btn';
    button.setAttribute(UI_ATTR, '');
    button.dataset.postId = info.postId;
    button.innerHTML = `${ICONS.main}<span class="mdv-dot" aria-hidden="true"></span>`;
    swallow(button);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      openMenu(button, root);
    });
    refreshButtonState(button);

    const row = findActionRow(root);
    if (row) {
      row.appendChild(button);
    } else {
      const bar = document.createElement('div');
      bar.className = 'mdv-fallback-bar';
      bar.setAttribute(UI_ATTR, '');
      bar.appendChild(button);
      root.appendChild(bar);
    }
  }

  function closeMenu() {
    const menu = document.getElementById('mdv-menu');
    if (!menu) return;
    const anchor = menu.__anchor;
    menu.remove();
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onMenuKey, true);
    window.removeEventListener('scroll', positionMenu, true);
    window.removeEventListener('resize', positionMenu);
  }

  function onOutside(event) {
    const menu = document.getElementById('mdv-menu');
    if (menu && !menu.contains(event.target) && event.target !== menu.__anchor && !menu.__anchor.contains(event.target)) closeMenu();
  }

  function onMenuKey(event) {
    const menu = document.getElementById('mdv-menu');
    if (!menu) return;
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const anchor = menu.__anchor;
      closeMenu();
      anchor?.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  }

  function menuItem(icon, label, hint, action) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.className = 'mdv-menu-item';
    item.innerHTML = `${icon}<span class="mdv-menu-text"><span></span>${hint ? '<small></small>' : ''}</span>`;
    item.querySelector('.mdv-menu-text span').textContent = label;
    if (hint) item.querySelector('small').textContent = hint;
    item.addEventListener('click', async (event) => {
      event.preventDefault();
      closeMenu();
      await action();
    });
    return item;
  }

  function openMenu(button, root) {
    const wasOpen = document.getElementById('mdv-menu')?.__anchor === button;
    closeMenu();
    if (wasOpen) return;

    const menu = document.createElement('div');
    menu.id = 'mdv-menu';
    menu.setAttribute(UI_ATTR, '');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Inkjar');
    menu.__anchor = button;
    swallow(menu);

    const id = button.dataset.postId;
    const zipHint = settings.packAsZip ? '打包成 ZIP' : 'Markdown＋圖片＋影片';
    menu.append(
      menuItem(ICONS.all, '下載全部', downloaded[id] ? `${zipHint}（已下載過）` : zipHint, () => runDownload(root, button, 'all')),
      menuItem(ICONS.media, '只下載圖片與影片', '', () => runDownload(root, button, 'media')),
      menuItem(ICONS.copy, '複製 Markdown', '', () => runCopyMarkdown(root)),
      menuItem(ICONS.vault, saved[id] ? '更新收藏' : '存入收藏庫', saved[id] ? '已在收藏庫' : '離線保存文字與圖片', () => runSave(root, button)),
      menuItem(ICONS.link, '複製乾淨連結', '去除追蹤參數', () => runCopyLink(root))
    );
    const divider = document.createElement('div');
    divider.className = 'mdv-menu-divider';
    menu.append(divider);
    if (batch.active) {
      const inBatch = batch.posts.has(id);
      menu.append(menuItem(ICONS.batch, inBatch ? '從批次移除' : '加入批次', `已收集 ${batch.posts.size} 則`, () => toggleInBatch(root, button)));
    } else {
      menu.append(menuItem(ICONS.batch, '開始批次收集', '捲動時自動收集貼文', () => startBatch()));
    }

    document.body.appendChild(menu);
    positionMenu();
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-haspopup', 'menu');
    menu.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });

    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('scroll', positionMenu, { capture: true, passive: true });
    window.addEventListener('resize', positionMenu, { passive: true });
  }

  /* 捲動時選單跟著按鈕走；按鈕捲出畫面才關閉 */
  function positionMenu() {
    const menu = document.getElementById('mdv-menu');
    if (!menu) return;
    const rect = menu.__anchor.getBoundingClientRect();
    if (!menu.__anchor.isConnected || rect.bottom < 0 || rect.top > window.innerHeight) {
      closeMenu();
      return;
    }
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - menuRect.height - 6);
    const left = Math.min(Math.max(8, rect.right - menuRect.width), window.innerWidth - menuRect.width - 8);
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }

  /* ---------- 動作 ---------- */
  function getPostOrWarn(root) {
    const post = collectPost(root);
    if (!post) toast('找不到這則貼文的連結，請重新整理頁面再試', 'error');
    return post;
  }

  async function runDownload(root, button, kind) {
    const post = getPostOrWarn(root);
    if (!post) return;
    button.dataset.busy = '1';
    toast(kind === 'media' ? '正在下載圖片與影片…' : '正在準備檔案…');
    const result = await send({ type: 'threads-download', post, kind });
    button.dataset.busy = '0';
    if (!result.ok) { toast(result.error || '下載失敗', 'error'); return; }
    downloaded[post.postId] = Date.now();
    refreshButtonState(button);
    const missingVideo = post.videos.some((v) => !v.url);
    const failed = result.failed?.length ? `，${result.failed.length} 個檔案失敗` : '';
    const video = missingVideo ? '，有影片無法取得檔案（已附貼文連結）' : '';
    toast(kind === 'media' ? `已下載 ${result.count} 個檔案${failed}${video}` : `已下載貼文${result.zip ? ' ZIP' : ''}${failed}${video}`, failed || video ? '' : 'ok');
  }

  async function runCopyMarkdown(root) {
    const post = getPostOrWarn(root);
    if (!post) return;
    const result = await send({ type: 'threads-markdown', post });
    if (!result.ok) { toast(result.error || '轉換失敗', 'error'); return; }
    toast(await copyText(result.markdown) ? '已複製 Markdown' : '無法寫入剪貼簿', 'ok');
  }

  async function runSave(root, button) {
    const post = getPostOrWarn(root);
    if (!post) return;
    toast('正在存入收藏庫…');
    const result = await send({ type: 'threads-save', post });
    if (!result.ok) { toast(result.error || '收藏失敗', 'error'); return; }
    saved[post.postId] = Date.now();
    refreshButtonState(button);
    const images = result.imageCount ? `，離線保存 ${result.cached}/${result.imageCount} 張圖片` : '';
    toast(`${result.updated ? '已更新收藏' : '已存入收藏庫'}${images}`, 'ok');
  }

  async function runCopyLink(root) {
    const info = postInfo(root);
    if (!info) { toast('找不到這則貼文的連結', 'error'); return; }
    toast(await copyText(info.url) ? '已複製乾淨連結' : '無法寫入剪貼簿', 'ok');
  }

  /* ---------- 批次收集 ---------- */
  function batchPanel() {
    let panel = document.getElementById('mdv-batch');
    if (panel) return panel;
    panel = document.createElement('section');
    panel.id = 'mdv-batch';
    panel.setAttribute(UI_ATTR, '');
    panel.setAttribute('aria-label', 'Inkjar 批次收集');
    panel.innerHTML = `
      <div class="mdv-batch-head">
        <span class="mdv-batch-pulse" aria-hidden="true"></span>
        <strong>批次收集中</strong>
        <span class="mdv-batch-count" aria-live="polite">0 則</span>
      </div>
      <p class="mdv-batch-tip">往下捲動，看到的貼文會自動加入。</p>
      <label class="mdv-batch-field">內容
        <select class="mdv-batch-content">
          <option value="both">文字＋圖片＋影片</option>
          <option value="text">只要文字</option>
          <option value="media">只要圖片與影片</option>
        </select>
      </label>
      <div class="mdv-batch-actions">
        <button type="button" class="mdv-batch-download">打包下載</button>
        <button type="button" class="mdv-batch-clear">清空</button>
        <button type="button" class="mdv-batch-stop">結束</button>
      </div>`;
    swallow(panel);
    panel.querySelector('.mdv-batch-content').addEventListener('change', (e) => { batch.content = e.target.value; });
    panel.querySelector('.mdv-batch-download').addEventListener('click', downloadBatch);
    panel.querySelector('.mdv-batch-clear').addEventListener('click', () => { batch.posts.clear(); updateBatchUi(); });
    panel.querySelector('.mdv-batch-stop').addEventListener('click', stopBatch);
    document.body.appendChild(panel);
    return panel;
  }

  function updateBatchUi() {
    const panel = document.getElementById('mdv-batch');
    if (panel) {
      panel.querySelector('.mdv-batch-count').textContent = `${batch.posts.size} 則`;
      panel.querySelector('.mdv-batch-download').disabled = batch.posts.size === 0;
    }
    document.querySelectorAll('.mdv-post-btn').forEach(refreshButtonState);
  }

  function collectVisibleIntoBatch() {
    if (!batch.active) return;
    let added = 0;
    findPostRoots().forEach((root) => {
      const rect = root.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight * 1.2) return;
      const post = collectPost(root);
      if (!post || batch.posts.has(post.postId) || root.dataset.mdvExcluded === '1') return;
      batch.posts.set(post.postId, post);
      added += 1;
    });
    if (added) updateBatchUi();
  }

  function startBatch() {
    batch.active = true;
    batchPanel();
    collectVisibleIntoBatch();
    updateBatchUi();
    toast('已開始批次收集，往下捲動即可加入貼文');
  }

  function stopBatch() {
    batch.active = false;
    batch.posts.clear();
    document.getElementById('mdv-batch')?.remove();
    updateBatchUi();
  }

  function toggleInBatch(root, button) {
    const id = button.dataset.postId;
    if (batch.posts.has(id)) {
      batch.posts.delete(id);
      root.dataset.mdvExcluded = '1';
    } else {
      const post = collectPost(root);
      if (post) batch.posts.set(id, post);
      delete root.dataset.mdvExcluded;
    }
    updateBatchUi();
  }

  async function downloadBatch() {
    if (!batch.posts.size) return;
    const panel = batchPanel();
    const button = panel.querySelector('.mdv-batch-download');
    button.disabled = true;
    button.textContent = '打包中…';
    const result = await send({ type: 'threads-batch', posts: Array.from(batch.posts.values()), content: batch.content });
    button.textContent = '打包下載';
    button.disabled = false;
    if (!result.ok) { toast(result.error || '打包失敗', 'error'); return; }
    batch.posts.forEach((_, id) => { downloaded[id] = Date.now(); });
    updateBatchUi();
    const failed = result.failed?.length ? `，${result.failed.length} 個檔案失敗` : '';
    toast(`已下載 ${result.count} 則貼文（${result.zipName}）${failed}`, failed ? '' : 'ok');
  }

  /* ---------- 掃描 ---------- */
  function scan() {
    if (!settings.threadsButtons) return;
    findPostRoots().forEach(attach);
    collectVisibleIntoBatch();
  }

  let scanTimer = 0;
  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 250);
  }

  function removeAllUi() {
    document.querySelectorAll('.mdv-post-btn, .mdv-fallback-bar').forEach((el) => el.remove());
    closeMenu();
  }

  async function init() {
    settings = await mdvGetSettings();
    const local = await chrome.storage.local.get(['mdvDownloaded', 'mdvSaved']);
    downloaded = local.mdvDownloaded || {};
    saved = local.mdvSaved || {};

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync') {
        Object.entries(changes).forEach(([key, { newValue }]) => { settings[key] = newValue ?? MDV_DEFAULTS[key]; });
        if (changes.threadsButtons) {
          if (settings.threadsButtons) scan(); else removeAllUi();
        }
      }
      if (area === 'local') {
        if (changes.mdvDownloaded) downloaded = changes.mdvDownloaded.newValue || {};
        if (changes.mdvSaved) saved = changes.mdvSaved.newValue || {};
        document.querySelectorAll('.mdv-post-btn').forEach(refreshButtonState);
      }
    });

    new MutationObserver((mutations) => {
      if (mutations.every((m) => isOurs(m.target))) return;
      scheduleScan();
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', () => { if (batch.active) scheduleScan(); }, { passive: true });
    scan();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'threads-clip-current') return false;
    sendResponse(extractCurrentPost({ preferSelection: Boolean(message.preferSelection) }));
    return false;
  });

  /* 測試用：讓端到端測試可以直接呼叫擷取邏輯 */
  window.__mdvThreadsDebug = { findPostRoots, collectPost, extractCurrentPost };

  init();
})();
