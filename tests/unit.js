const assert = require('assert');
const common = require('../shared/common.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name} -> ${err.message}`);
    process.exitCode = 1;
  }
}

test('MDV_DEFAULTS has inboxMode: false and MDV_BLOCKED_DOMAINS_KEY defined', () => {
  assert.strictEqual(common.MDV_DEFAULTS.inboxMode, false);
  assert.strictEqual(common.MDV_BLOCKED_DOMAINS_KEY, 'mdvBlockedDomains');
});

test('mdvCleanUrl strips tracking params, hash, and trailing slash', () => {
  assert.strictEqual(
    common.mdvCleanUrl('https://example.com/post/?utm_source=feed&utm_medium=email&fbclid=1&gclid=2&igsh=3&igshid=4&fqnt=5&xmt=6&si=7&mc_cid=8&mc_eid=9&ref=nav&ref_src=twsrc&keep=ok#top'),
    'https://example.com/post?keep=ok'
  );
  assert.strictEqual(common.mdvCleanUrl('https://example.com/post/'), 'https://example.com/post');
  assert.strictEqual(common.mdvCleanUrl('https://example.com/'), 'https://example.com/');
  assert.strictEqual(
    common.mdvCleanUrl('https://www.threads.net/@author/post/Abc123/?xmt=foo#bar'),
    'https://www.threads.com/@author/post/Abc123'
  );
});

test('mdvCleanUrl normalizes YouTube and Instagram URLs', () => {
  assert.strictEqual(
    common.mdvCleanUrl('https://youtu.be/dQw4w9WgXcQ?si=xyz'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.strictEqual(
    common.mdvCleanUrl('https://www.youtube.com/shorts/abcDEF_12-3?feature=share'),
    'https://www.youtube.com/watch?v=abcDEF_12-3'
  );
  assert.strictEqual(
    common.mdvCleanUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL123'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.strictEqual(
    common.mdvCleanUrl('https://www.instagram.com/reel/C12345abc/?igsh=xyz'),
    'https://www.instagram.com/reel/C12345abc'
  );
  assert.strictEqual(
    common.mdvCleanUrl('https://www.instagram.com/p/C67890xyz/?img_index=1'),
    'https://www.instagram.com/p/C67890xyz'
  );
});

test('mdvTodayDate and mdvFormatDateOnly return YYYY-MM-DD', () => {
  const today = common.mdvTodayDate();
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.strictEqual(common.mdvFormatDateOnly('2026-10-01T09:00:00+08:00'), '2026-10-01');
  assert.strictEqual(common.mdvFormatDateOnly('2026-10-05'), '2026-10-05');
  assert.strictEqual(common.mdvFormatDateOnly('not-a-date'), '');
  assert.strictEqual(common.mdvFormatDateOnly('2026-13-45'), '');
  assert.strictEqual(common.mdvFormatDateOnly(''), '');
  const ts = new Date(2026, 4, 15, 12, 0, 0).getTime();
  assert.strictEqual(common.mdvFormatDateOnly(ts), '2026-05-15');
});

test('mdvApplyTemplate supports {today} without altering {date}', () => {
  const today = common.mdvTodayDate();
  assert.strictEqual(
    common.mdvApplyTemplate('{today} {title}', { title: 'My Post', published: '2025-01-02T10:00:00Z' }),
    `${today} My Post`
  );
  assert.strictEqual(
    common.mdvApplyTemplate('{date}_{title}', { title: 'My Post', published: '2025-01-02T10:00:00+08:00' }),
    '2025-01-02_My Post'
  );
});

test('mdvSanitizeFilename handles Windows reserved device names', () => {
  for (const name of ['CON', 'prn', 'Aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9']) {
    assert.strictEqual(common.mdvSanitizeFilename(name), `${name}_`);
    assert.strictEqual(common.mdvSanitizeFilename(`${name}.md`), `${name}_.md`);
  }
  assert.strictEqual(common.mdvSanitizeFilename('CON.tar.gz'), 'CON_.tar.gz');
  assert.strictEqual(common.mdvSanitizeFilename('console'), 'console');
  assert.strictEqual(common.mdvSanitizeFilename('COM10'), 'COM10');
});

test('mdvComposeDocument outputs exact 7-field frontmatter in inboxMode', () => {
  const today = common.mdvTodayDate();
  const doc = common.mdvComposeDocument({
    title: 'Sample Article',
    url: 'https://example.org/post/?utm_source=x#h',
    byline: 'Alice',
    siteName: 'Example Site',
    publishedTime: '2026-09-10T08:00:00+08:00',
    tags: ['demo'],
    markdown: 'Hello world'
  }, { frontMatter: true, inboxMode: true });

  const fm = doc.match(/^---\n([\s\S]*?)\n---/)[1];
  const keys = fm.split('\n').map((l) => l.split(':')[0]);
  assert.deepStrictEqual(keys, ['type', 'via', 'title', 'url', 'author', 'published', 'fetched']);
  assert.ok(fm.includes('type: clipping'));
  assert.ok(fm.includes('via: clipper'));
  assert.ok(fm.includes('url: "https://example.org/post"'));
  assert.ok(fm.includes('published: 2026-09-10'));
  assert.ok(fm.includes(`fetched: ${today}`));
  assert.ok(!fm.includes('site:'));
  assert.ok(!fm.includes('tags:'));
  assert.ok(!fm.includes('clipped:'));
  assert.ok(!fm.includes('source:'));
});

test('mdvComposeDocument omits empty author/published in inboxMode and preserves legacy mode', () => {
  const inboxDoc = common.mdvComposeDocument({
    title: 'No Meta',
    url: 'https://example.org/a/',
    byline: '',
    publishedTime: 'invalid',
    markdown: 'Body'
  }, { frontMatter: true, inboxMode: true });
  const inboxKeys = inboxDoc.match(/^---\n([\s\S]*?)\n---/)[1].split('\n').map((l) => l.split(':')[0]);
  assert.deepStrictEqual(inboxKeys, ['type', 'via', 'title', 'url', 'fetched']);

  const legacyDoc = common.mdvComposeDocument({
    title: 'Legacy',
    url: 'https://example.org/b/?utm_source=keep',
    byline: 'Bob',
    siteName: 'Blog',
    publishedTime: '2026-09-10T08:00:00+08:00',
    tags: ['t1'],
    markdown: 'Body'
  }, { frontMatter: true, inboxMode: false });
  assert.ok(legacyDoc.includes('source: "https://example.org/b/?utm_source=keep"'));
  assert.ok(legacyDoc.includes('site: "Blog"'));
  assert.ok(legacyDoc.includes('clipped: "'));
  assert.ok(legacyDoc.includes('tags:'));
});

test('mdvCheckBlockedUrl blocks private IPs, local domains, and custom domains', () => {
  const shouldBlock = [
    'http://10.0.0.1/admin',
    'http://172.16.0.1/',
    'http://172.31.255.254/',
    'http://192.168.1.10/',
    'http://127.0.0.1:8080/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:3000/',
    'http://[fc00::1]/',
    'http://[fd12:3456::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:192.168.1.1]/',
    'http://localhost:5173/',
    'http://sub.localhost/',
    'http://nas.local/',
    'http://docs.internal/'
  ];
  for (const url of shouldBlock) {
    const res = common.mdvCheckBlockedUrl(url);
    assert.strictEqual(res.blocked, true, `expected blocked: ${url}`);
    assert.ok(res.reason, `expected reason: ${url}`);
    assert.ok(res.match, `expected match: ${url}`);
  }

  const shouldAllow = [
    'https://blog.example.test/2026/article.html',
    'https://example.org/article',
    'http://172.15.0.1/',
    'http://172.32.0.1/'
  ];
  for (const url of shouldAllow) {
    const res = common.mdvCheckBlockedUrl(url);
    assert.strictEqual(res.blocked, false, `expected allowed: ${url}`);
  }

  const custom = '# internal sites\n\nCORP.EXAMPLE\nintranet.sample.org\n';
  assert.strictEqual(common.mdvCheckBlockedUrl('https://corp.example/page', custom).blocked, true);
  assert.strictEqual(common.mdvCheckBlockedUrl('https://wiki.corp.example/page', custom).blocked, true);
  assert.strictEqual(common.mdvCheckBlockedUrl('https://notcorp.example/page', custom).blocked, false);
  assert.strictEqual(common.mdvCheckBlockedUrl('http://10.0.0.1/', custom, { checkPrivate: false }).blocked, false);
});

test('mdvCheckContentQuality detects short content and login walls', () => {
  const longZh = `---\ntype: clipping\n---\n\n${'這是一段測試文章內容用來驗證長度檢查機制。'.repeat(20)}\n![](https://example.org/a.png)`;
  assert.deepStrictEqual(common.mdvCheckContentQuality(longZh), []);

  const shortZh = '---\ntype: clipping\n---\n\n這是一段很短的中文文章。';
  assert.strictEqual(common.mdvCheckContentQuality(shortZh).length, 1);
  assert.deepStrictEqual(common.mdvCheckContentQuality(shortZh, { usedSelection: true }), []);

  const longEn = Array(160).fill('article').join(' ');
  assert.deepStrictEqual(common.mdvCheckContentQuality(longEn), []);

  const shortEn = 'Just a tiny English stub.';
  assert.strictEqual(common.mdvCheckContentQuality(shortEn).length, 1);

  const wall = `${longEn} Please Sign in to continue and verify with Cloudflare.`;
  const wallWarnings = common.mdvCheckContentQuality(wall);
  assert.strictEqual(wallWarnings.length, 1);
  assert.ok(wallWarnings[0].includes('Cloudflare'));
  assert.ok(wallWarnings[0].includes('Sign in to continue'));

  const zhWall = `${'內文內容足夠長。'.repeat(50)} 請登入後閱讀或付費訂閱。`;
  const zhWallWarnings = common.mdvCheckContentQuality(zhWall);
  assert.strictEqual(zhWallWarnings.length, 1);
  assert.ok(zhWallWarnings[0].includes('付費訂閱'));
  assert.ok(zhWallWarnings[0].includes('登入後閱讀'));

  const selWall = 'Checking your browser... Just a moment...';
  const selWarnings = common.mdvCheckContentQuality(selWall, { usedSelection: true });
  assert.strictEqual(selWarnings.length, 1);
  assert.ok(selWarnings[0].includes('Checking your browser'));
});

test('影片連結下載時改成嵌入、抓不到改回連結', () => {
  const url = 'https://a.test/v.mp4?x=1';
  const md = `[▶ 影片](${url})\n\n[▶ 影片](https://a.test/live.m3u8)`;
  assert.deepStrictEqual(common.mdvExtractVideoUrls(md), [url]);
  const embedded = common.mdvEmbedVideo(md, url, 'images/video-001.mp4');
  assert.ok(embedded.startsWith('![▶ 影片](images/video-001.mp4)'));
  assert.strictEqual(common.mdvRestoreVideoLink(embedded, 'images/video-001.mp4', url), md);
});

console.log(`\nUnit tests passed: ${passed}`);
