CDN = "https://scontent-tpe1-1.cdninstagram.com"
def actions():
    items = [("讚","3,012"),("留言","365"),("轉發","228"),("分享","31")]
    btns = "".join(f'<div class="ab"><div role="button" tabindex="0"><svg viewBox="0 0 18 18" width="18" height="18"><title>{t}</title><path d="M2 2h14v14H2z" fill="none" stroke="currentColor"/></svg><span dir="auto">{n}</span></div></div>' for t,n in items)
    return f'<div class="actions-wrap"><div class="actions">{btns}</div></div>'

def header(user, code, dt, rel):
    return f'''<div class="head">
  <a href="/@{user}"><img class="avatar" alt="{user}的大頭貼照" src="{CDN}/v/t51/avatar_s150x150.jpg" width="36" height="36"></a>
  <span dir="auto" class="pinned">已釘選</span>
  <a href="/@{user}"><span dir="auto">{user}</span></a>
  <a href="/@{user}/post/{code}?xmt=AQF0abc"><time datetime="{dt}" title="{dt}"><span dir="auto">{rel}</span></time></a>
  <div role="button" tabindex="0"><svg viewBox="0 0 24 24" width="20" height="20"><title>更多</title><circle cx="12" cy="12" r="2"/></svg></div>
</div>'''

def post(user, code, dt, rel, body, media="", inner=""):
    return f'''<div data-pressable-container="true" class="post">
{header(user, code, dt, rel)}
<div class="body"><span dir="auto">{body}</span></div>
{media}
{inner}
{actions()}
</div>'''

p1 = post("weihao.dev","DeAAA111bbb","2026-10-10T08:30:00.000Z","1天",
  '把網頁存成 Markdown 的擴充功能終於做好了！<br>支援圖片下載、Threads 收藏、批次打包。<br><br>歡迎試用 <a href="/search?q=chrome">#chrome</a><br><span role="button">翻譯</span>',
  media=f'''<div class="media">
    <img alt="擴充功能截圖" src="{CDN}/v/t51/t1_small.jpg" srcset="{CDN}/v/t51/t1_small.jpg 320w, {CDN}/v/t51/t1.jpg 1080w" width="300" height="200">
    <img alt="設定頁截圖" src="{CDN}/v/t51/t2.jpg" width="300" height="200">
    <img alt="" class="gif" src="https://media.giphy.com/media/abc/200.gif" width="28" height="24">
  </div>''')

p2 = post("cat.lover","DeBBB222ccc","2026-10-09T12:00:00.000Z","2天",
  "我家貓今天學會開門了 😂",
  media=f'<div class="media"><div><div><video src="{CDN}/o1/v/t16/clip_abc.mp4?efg=xyz" playsinline muted width="300" height="300"></video></div></div></div>')

quoted = post("quoted.user","DeQQQ999zzz","2026-10-01T00:00:00.000Z","10天","這是被引用的貼文，不應該出現在外層的文字裡",
  media=f'<div class="media"><img alt="引用圖" src="{CDN}/v/t51/t3.jpg" width="200" height="140"></div>')
p3 = post("news.tw","DeCCC333ddd","2026-10-11T01:00:00.000Z","3小時","轉貼一則很有意思的觀點：", inner=f'<div class="quote">{quoted}</div>')

html = f'''<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Threads</title>
<style>
body{{font:15px system-ui;margin:0;background:#fff;color:#000}}
.feed{{width:600px;margin:0 auto}}
.post{{padding:12px 16px;border-bottom:1px solid #ddd;cursor:pointer}}
.head{{display:flex;gap:8px;align-items:center}}
.avatar{{border-radius:50%}}
.pinned{{color:#999;font-size:13px}}
.body{{margin:6px 0 8px}}
.media{{display:flex;gap:6px;margin-bottom:8px}}
.media img{{object-fit:cover;border-radius:8px}}
.media img.gif{{width:28px;height:24px}}
.actions-wrap{{width:520px}}
.actions{{display:flex;gap:4px}}
.ab div[role=button]{{display:flex;gap:4px;align-items:center;padding:6px 10px;border-radius:20px}}
.quote{{border:1px solid #ddd;border-radius:12px;padding:4px}}
</style></head><body>
<div class="feed" id="feed">{p1}{p2}{p3}</div>
<script>
  window.__navigations = 0;
  document.getElementById('feed').addEventListener('click', (e) => {{
    if (e.target.closest('[data-pressable-container]')) window.__navigations++;
  }});
</script>
</body></html>'''
open(__import__('os').path.join(__import__('os').path.dirname(__file__),'threads.html'),'w').write(html)
print('ok')
