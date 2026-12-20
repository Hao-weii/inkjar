/* 注入到一般網頁：用 Readability 擷取主要內容，再用 Turndown 轉成 Markdown */
/* 依賴先注入的 lib/Readability.js、lib/turndown.js、lib/turndown-plugin-gfm.js */

(() => {
  const LAZY_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'data-url', 'data-actualsrc', 'data-hi-res-src'];

  function bestFromSrcset(srcset) {
    if (!srcset) return '';
    let best = '';
    let bestWeight = -1;
    srcset.split(/,\s+(?=\S)/).forEach((entry) => {
      const [url, descriptor = '1x'] = entry.trim().split(/\s+/);
      const n = parseFloat(descriptor);
      const weight = descriptor.endsWith('w') ? n : n * 1000;
      if (url && weight > bestWeight) { best = url; bestWeight = weight; }
    });
    return best;
  }

  function absolute(url) {
    if (!url) return '';
    try { return new URL(url, document.baseURI).href; } catch { return ''; }
  }

  function resolveImgSrc(img) {
    const candidates = [];
    LAZY_ATTRS.forEach((attr) => candidates.push(img.getAttribute(attr)));
    candidates.push(bestFromSrcset(img.getAttribute('data-srcset')));
    candidates.push(bestFromSrcset(img.getAttribute('srcset')));
    const picture = img.closest && img.closest('picture');
    if (picture) {
      picture.querySelectorAll('source[srcset]').forEach((source) => {
        candidates.push(bestFromSrcset(source.getAttribute('srcset')));
      });
    }
    candidates.push(img.currentSrc, img.getAttribute('src'));
    for (const candidate of candidates) {
      if (!candidate || /^data:image\/(gif|svg)/i.test(candidate)) continue;
      if (/^data:/i.test(candidate)) return candidate;
      const abs = absolute(candidate);
      if (abs) return abs;
    }
    return '';
  }

  /* 先在原頁面上標記每張圖片「真正」的網址（currentSrc 只有原頁面有） */
  function tagLiveImages(root) {
    const tagged = [];
    root.querySelectorAll('img').forEach((img) => {
      const src = resolveImgSrc(img);
      if (src) {
        img.setAttribute('data-mdv-src', src);
        tagged.push(img);
      }
    });
    return () => tagged.forEach((img) => img.removeAttribute('data-mdv-src'));
  }

  function selectionHtml() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
    const wrapper = document.createElement('div');
    for (let i = 0; i < selection.rangeCount; i += 1) {
      wrapper.appendChild(selection.getRangeAt(i).cloneContents());
    }
    return wrapper.innerHTML;
  }

  function isTinyDimension(val) {
    if (val === null || val === undefined) return false;
    const trimmed = String(val).trim();
    if (!trimmed || /%$/.test(trimmed)) return false;
    const m = trimmed.match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
    return m ? Number(m[1]) <= 1 : false;
  }

  function isInvalidIframe(node) {
    const rawSrc = (node.getAttribute('src') || '').trim();
    if (!rawSrc || /^about:blank$/i.test(rawSrc) || /^\s*javascript:/i.test(rawSrc)) return true;
    if (isTinyDimension(node.getAttribute('width')) || isTinyDimension(node.getAttribute('height'))) return true;
    const absSrc = absolute(rawSrc);
    return !/^https?:\/\//i.test(absSrc);
  }

  function sanitizeIframes(root) {
    root.querySelectorAll('iframe').forEach((iframe) => {
      if (isInvalidIframe(iframe)) { iframe.remove(); return; }
      iframe.setAttribute('src', absolute((iframe.getAttribute('src') || '').trim()));
    });
  }

  function readMeta(doc, selector) {
    const el = doc.querySelector(selector);
    return el ? (el.getAttribute('content') || '').trim() : '';
  }

  function iterJsonLdNodes(doc) {
    const nodes = [];
    const visit = (item) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) { item.forEach(visit); return; }
      nodes.push(item);
      if (Array.isArray(item['@graph'])) item['@graph'].forEach(visit);
    };
    doc.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
      try { visit(JSON.parse(script.textContent || '')); } catch { /* ignore invalid JSON-LD */ }
    });
    return nodes;
  }

  function jsonLdAuthor(nodes) {
    for (const node of nodes) {
      const a = node.author;
      if (!a) continue;
      if (typeof a === 'string' && a.trim()) return a.trim();
      if (Array.isArray(a)) {
        const names = a.map((item) => (typeof item === 'string' ? item : item && item.name) || '')
          .map((s) => String(s).trim())
          .filter(Boolean);
        if (names.length) return names.join(', ');
      } else if (typeof a === 'object' && a.name && String(a.name).trim()) {
        return String(a.name).trim();
      }
    }
    return '';
  }

  function jsonLdDatePublished(nodes) {
    for (const node of nodes) {
      if (typeof node.datePublished === 'string' && node.datePublished.trim()) {
        return node.datePublished.trim();
      }
    }
    return '';
  }

  function applyMetadataFallback(doc, result) {
    const needsByline = !result.byline;
    const needsPublished = !result.publishedTime;
    if (!needsByline && !needsPublished) return;

    let ldNodes = null;
    const getLd = () => (ldNodes || (ldNodes = iterJsonLdNodes(doc)));

    if (needsByline) {
      result.byline = readMeta(doc, 'meta[name="author"]')
        || readMeta(doc, 'meta[property="article:author"]')
        || readMeta(doc, 'meta[name="twitter:creator"]')
        || jsonLdAuthor(getLd())
        || '';
    }
    if (needsPublished) {
      const timeEl = doc.querySelector('time[datetime]');
      result.publishedTime = readMeta(doc, 'meta[property="article:published_time"]')
        || readMeta(doc, 'meta[name="pubdate"]')
        || readMeta(doc, 'meta[name="publish-date"]')
        || readMeta(doc, 'meta[name="date"]')
        || (timeEl ? (timeEl.getAttribute('datetime') || '').trim() : '')
        || jsonLdDatePublished(getLd())
        || '';
    }
  }

  function createTurndown() {
    const td = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
      emDelimiter: '*',
      strongDelimiter: '**',
      hr: '---',
      linkStyle: 'inlined'
    });
    if (typeof turndownPluginGfm !== 'undefined') td.use(turndownPluginGfm.gfm);
    td.remove(['script', 'style', 'noscript', 'form', 'button', 'input', 'select', 'textarea', 'canvas']);

    td.addRule('mdvIframe', {
      filter: 'iframe',
      replacement: (_content, node) => {
        if (isInvalidIframe(node)) return '';
        const absSrc = absolute((node.getAttribute('src') || '').trim());
        try {
          const u = new URL(absSrc);
          const yt = /(?:^|\.)(?:youtube\.com|youtube-nocookie\.com)$/i.test(u.hostname)
            && u.pathname.match(/^\/embed\/([A-Za-z0-9_-]+)/);
          if (yt) return `\n\n[YouTube 影片](https://www.youtube.com/watch?v=${yt[1]})\n\n`;
          return `\n\n[嵌入內容：${u.hostname}](${absSrc})\n\n`;
        } catch {
          return '';
        }
      }
    });

    td.addRule('mdvImage', {
      filter: 'img',
      replacement: (_content, node) => {
        const src = node.getAttribute('src') || '';
        if (!src) return '';
        const alt = (node.getAttribute('alt') || '').replace(/[\[\]\r\n]+/g, ' ').trim();
        const safe = src.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
        return `![${alt}](${safe})`;
      }
    });

    /* Markdown 沒有影片語法：留下影片連結；封面圖只在頁面沒有另附同一張時補上 */
    td.addRule('mdvVideo', {
      filter: 'video',
      replacement: (_content, node) => {
        const source = node.querySelector('source[src]');
        const src = absolute(node.getAttribute('src') || (source && source.getAttribute('src')) || '');
        const poster = absolute(node.getAttribute('poster') || '');
        const safe = (url) => url.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
        const parts = [];
        const hasStill = poster && Array.from(node.ownerDocument.querySelectorAll('img'))
          .some((img) => img.getAttribute('src') === poster);
        if (/^https?:/i.test(poster) && !hasStill) parts.push(`![影片封面](${safe(poster)})`);
        if (/^https?:/i.test(src)) parts.push(`[▶ 影片](${safe(src)})`);
        return parts.length ? `\n\n${parts.join('\n\n')}\n\n` : '';
      }
    });

    td.addRule('mdvPre', {
      filter: (node) => node.nodeName === 'PRE',
      replacement: (_content, node) => {
        const code = node.querySelector('code');
        const classes = `${node.className || ''} ${code ? code.className || '' : ''} ${node.getAttribute('data-lang') || ''}`;
        const langMatch = classes.match(/(?:language|lang|highlight-source)-([\w+#.-]+)/i) || classes.match(/^\s*([a-z][\w+#-]*)\s*$/i);
        const text = (code || node).textContent.replace(/\n+$/, '');
        const fence = text.includes('```') ? '~~~~' : '```';
        return `\n\n${fence}${langMatch ? langMatch[1].toLowerCase() : ''}\n${text}\n${fence}\n\n`;
      }
    });

    td.addRule('mdvFigcaption', {
      filter: 'figcaption',
      replacement: (content) => (content.trim() ? `\n\n*${content.trim()}*\n\n` : '')
    });

    return td;
  }

  function fixDocument(doc) {
    doc.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('data-mdv-src') || resolveImgSrc(img);
      if (!src) { img.remove(); return; }
      img.setAttribute('src', src);
      img.removeAttribute('srcset');
    });
    doc.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (/^\s*javascript:/i.test(href)) { a.removeAttribute('href'); return; }
      if (href && !href.startsWith('#')) a.setAttribute('href', absolute(href));
    });
    /* 移除 1x1 追蹤圖 */
    doc.querySelectorAll('img[width="1"], img[height="1"]').forEach((img) => img.remove());
    sanitizeIframes(doc);
  }

  window.__mdvClip = function mdvClip(options = {}) {
    const result = {
      ok: true,
      url: location.href,
      title: document.title || location.hostname,
      byline: '',
      siteName: '',
      excerpt: '',
      publishedTime: '',
      usedSelection: false,
      markdown: ''
    };

    const untag = tagLiveImages(document);
    try {
      let html = '';
      if (options.preferSelection || options.selectionOnly) {
        html = selectionHtml();
        if (html) result.usedSelection = true;
      }
      if (!html && options.selectionOnly) {
        return { ok: false, error: '沒有選取任何內容' };
      }
      if (!html) {
        const clone = document.cloneNode(true);
        sanitizeIframes(clone);
        let article = null;
        try {
          article = new Readability(clone, {
            charThreshold: 200,
            keepClasses: true,
            allowedVideoRegex: /^https?:\/\//i
          }).parse();
        } catch (error) {
          article = null;
        }
        if (article && article.content) {
          html = article.content;
          result.title = (article.title || result.title).trim();
          result.byline = (article.byline || '').trim();
          result.siteName = (article.siteName || '').trim();
          result.excerpt = (article.excerpt || '').trim();
          result.publishedTime = article.publishedTime || '';
        } else {
          html = document.body ? document.body.innerHTML : '';
        }
      }

      applyMetadataFallback(document, result);

      /* DOMParser 產生的文件是惰性的：不會載入圖片、不會執行腳本 */
      const parsed = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
      fixDocument(parsed);
      const td = createTurndown();
      let markdown = td.turndown(parsed.body.innerHTML || '');
      markdown = markdown.replace(/\n{3,}/g, '\n\n').trim();
      result.markdown = markdown;
      return result;
    } catch (error) {
      return { ok: false, error: String(error && error.message || error) };
    } finally {
      untag();
    }
  };
})();
