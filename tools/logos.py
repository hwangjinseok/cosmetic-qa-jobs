"""회사 로고 모으기

회사 홈페이지가 스스로 내건 아이콘(apple-touch-icon, icon)을 받아 docs/data/logo/<회사 번호>.webp 로 두고
docs/data/logos.json(회사 번호 → 파일 이름)을 쓴다. 홈페이지가 없거나 아이콘을 못 받은 회사는 화면에서 첫 글자로 나온다.

쓰는 법
  python tools/logos.py            아직 로고가 없는 회사만
  python tools/logos.py --all      전부 다시
  python tools/logos.py --sheet 파일.png   지금 있는 로고를 한 장으로 모아 본다(눈으로 확인할 때)
  python tools/logos.py --prune    받아 둔 것 중 기본 아이콘과 SKIP 에 적은 회사를 지운다

지키는 것
  robots.txt 에서 막은 주소는 받지 않는다. 403, 429 는 다시 시도하지 않는다
  회사마다 홈페이지 한 번, 그림은 최대 다섯 번(아이콘 셋, 머리 로고 둘)만 요청한다
  여러 회사가 똑같은 그림을 내놓으면(호스팅 회사 기본 아이콘) 모두 버린다
  홈페이지가 다른 사이트로 넘어가거나 그림이 다른 사이트 것이면 받지 않는다(주소가 팔린 곳, 대행사 화면)
  받은 뒤 --sheet 로 한 장에 모아 눈으로 보고, 엉뚱한 그림은 SKIP 에 회사 번호를 적는다
"""
import concurrent.futures
import functools
import hashlib
import http.server
import io
import json
import os
import re
import socketserver
import sys
import threading
import time
import urllib.parse
import urllib.robotparser

import requests
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
SIDE = "pharma/" if os.environ.get("SITE_SIDE") == "pharma" else ""      # 제약 쪽은 SITE_SIDE=pharma 로 돌린다
OUT = os.path.join(DOCS, SIDE, "data", "logo")
MAP = os.path.join(DOCS, SIDE, "data", "logos.json")
sys.path.insert(0, os.path.join(ROOT, "collector"))
try:
    from collect import USER_AGENT          # 공고 수집기와 같은 이름으로 요청한다
except Exception:
    USER_AGENT = "cosmetic-qa-jobs-bot/0.1"
HEAD = {"User-Agent": USER_AGENT, "Accept-Language": "ko-KR,ko;q=0.9"}
SIZE = 128            # 저장하는 그림의 긴 변
MIN = 32              # 이보다 작은 아이콘은 흐려서 쓰지 않는다
# 회사 것이 아니라 서비스 회사 아이콘이 나오는 주소
# 회사가 그림을 올려 두는 곳(홈페이지와 주소가 달라도 받는다)
UPLOADS = ("cdn.imweb.me/", "image.ninehire.com/", "storage.googleapis.com/cr-resource/", "static.wixstatic.com/", "cdn.shopify.com/", "cdn.sixshop.io/sf-gateway/public/stores/")
# 눈으로 보고 뺀 회사(회사 번호: 까닭)
SKIP = {
    "g-843a8a8084": "워드프레스 기본 아이콘",   # 우일씨앤텍
    "founders": "글자가 너무 작음",   # 더파운더즈
    "g-fbe2d351a0": "글자가 너무 작음",   # 새롭
    "s-bea1f72fda": "잘린 그림",   # 신도피앤지
    "s-702fbd3e95": "다른 상표 아이콘",   # 뷰케이코리아
    "s-4698053ae9": "대행사 주소의 아이콘",   # 오엔뷰
    "cosvision": "흐린 그림",   # 코스비전
    "g-9e69146510": "깨진 그림",   # 녹십초화장품
    "k-8afa46f26a": "흐린 그림",   # 에코바이오의학연구소
    # 제약 쪽
    "handok": "흐린 그림",   # 한독
    "hyundaipharm": "흐린 그림",   # 현대약품
    "j-c3c4b4e463": "잘린 그림",   # 셀락바이오
    "l-0bef94e7cd": "흐린 그림",   # 셀비온
    "l-a454ff8b8b": "잘린 그림",   # 이엔셀
    "l-a5aa63c3a9": "흐린 그림",   # 셀트리온제약
    "l-dc8b5f28b8": "다른 상표 아이콘",   # 대한뉴팜
    "otsuka": "잘린 그림",   # 한국오츠카제약
    "samsungbiologics": "회사 것이 아닌 아이콘",   # 삼성바이오로직스
    "w-4f47f0c215": "흐린 그림",   # 새한제약
    "cellbion": "흐린 그림",   # 셀비온
    "celltrionpharm": "흐린 그림",   # 셀트리온제약
    "dhnp": "다른 상표 아이콘",   # 대한뉴팜
    "encell": "잘린 그림",   # 이엔셀
    "itchem": "흐린 그림",   # 아이티켐
    "j-74a0841528": "회사 것이 아닌 아이콘",   # 리엔젠
    "j-ed6edb66ce": "잘린 그림",   # 이젠임플란트
    "l-4105dd3a1c": "흐린 그림",   # 티앤엘
    "l-64ee60a172": "왓츠앱 아이콘",   # 비스토스
    "medicakorea": "흐린 그림",   # 메디카코리아
    "l-e63ec95fc5": "그림이 거의 비어 있음",   # 셀바스헬스케어
    "s-639cd0bbf2": "글자가 너무 작음",   # 선메딕스
    "saehan": "흐린 그림",   # 새한제약
    "u-30b01ab2e0": "잘린 그림",   # 박스터코리아
    "u-9c45f10369": "글자가 너무 작음",   # 넥스팜코리아
    "u-b66d28682f": "흐린 그림",   # 그린제약
    "u-ec8c81ed6a": "흐린 그림",   # 신흥
    "u-f5b81d6263": "회사 것이 아닌 아이콘",   # 미래바이오제약
    "u-fa2897068c": "잘린 그림",   # 엔비케이제약
}
# 사이트 만드는 도구의 기본 아이콘(그림 지문). 회사 것이 아니므로 받지 않는다
DEFAULT_ICONS = {
    0xe7a5a51452cbc1e7: "워드프레스 기본 아이콘",
    0xc3813c3c181881c3: "Next.js 기본 아이콘",
}
SHARED = ("naver.com", "instagram.com", "facebook.com", "modoo.at", "cafe24.com", "imweb.me", "wixsite.com", "tistory.com",
          "youtube.com", "kakao.com", "coupang.com", "notion.site", "linktr.ee", "sixshop.com", "google.com")


def host_of(u):
    return urllib.parse.urlsplit(u).netloc.lower().replace("www.", "")


def base_of(u):
    """주소의 뿌리 도메인(a.b.co.kr → b.co.kr)"""
    p = host_of(u).split(":")[0].split(".")
    n = 3 if len(p) >= 3 and len(p[-1]) == 2 and p[-2] in ("co", "or", "ne", "go", "ac", "re", "pe", "com") else 2
    return ".".join(p[-n:])


def label_of(u):
    """주소에서 회사를 가리키는 낱말(www.atomy.kr → atomy)"""
    return base_of(u).split(".")[0]


def same_owner(u, page):
    """두 주소가 같은 회사 것인가: 뿌리 도메인이 같거나, 한쪽 주소에 회사 낱말(넉 자 이상)이 들어 있다(atomy.kr 과 kr.atomy.com)"""
    k = label_of(page)
    return base_of(u) == base_of(page) or (len(k) >= 4 and k in host_of(u))


def own(u, page):
    """그 회사 홈페이지의 그림인가. 다른 사이트 그림과 기본 아이콘은 받지 않는다"""
    path = urllib.parse.urlsplit(u).path.lower()
    if "default" in path.rsplit("/", 1)[-1] or "addblock" in u:
        return False
    if "cafe24img.com/" in u and "/web/upload/" in path:      # 카페24 쇼핑몰이 올린 그림
        return True
    return same_owner(u, page) or any(k in u for k in UPLOADS)


class Robots:
    def __init__(self):
        self.cache, self.lock = {}, threading.Lock()

    def allowed(self, url):
        p = urllib.parse.urlsplit(url)
        root = "%s://%s" % (p.scheme, p.netloc)
        with self.lock:
            known = root in self.cache
        if not known:
            rp = None
            try:
                r = requests.get(root + "/robots.txt", headers=HEAD, timeout=12)
                if r.status_code in (401, 403):
                    rp = False
                elif r.status_code == 200 and "<html" not in r.text[:500].lower():
                    rp = urllib.robotparser.RobotFileParser()
                    rp.parse(r.text.splitlines())
            except Exception:
                rp = None
            with self.lock:
                self.cache[root] = rp
        rp = self.cache[root]
        if rp is False:
            return False
        return True if rp is None else rp.can_fetch(USER_AGENT, url)


ROBOTS = Robots()


def get(url, limit):
    """한 번만 요청한다. 실패, 막힘, 너무 큰 파일은 None"""
    if not ROBOTS.allowed(url):
        return None, "robots"
    try:
        r = requests.get(url, headers=HEAD, timeout=15, stream=True)
        if r.status_code != 200:
            return None, str(r.status_code)
        body = b""
        for part in r.iter_content(32768):
            body += part
            if len(body) > limit:
                break
        return (r, body), ""
    except Exception as e:
        m = re.search(r"getaddrinfo failed|WinError \d+|timed out|CERTIFICATE_VERIFY_FAILED|RemoteDisconnected|refused|reset", str(e))
        return None, type(e).__name__ + (" " + m.group(0) if m else "")


def links(html, base):
    """홈페이지가 내건 아이콘 주소를 좋은 순서로"""
    out = []
    for tag in re.findall(r"<link\b[^>]*>", html, re.I):
        at = dict((k.lower(), v) for k, _, v in re.findall(r"""([a-zA-Z-]+)\s*=\s*(["'])(.*?)\2""", tag))
        rel, href = at.get("rel", "").lower(), at.get("href", "").strip()
        if not href or "icon" not in rel or "mask-icon" in rel or href.startswith("data:"):
            continue
        m = re.findall(r"(\d+)x\d+", at.get("sizes", ""))
        n = max(int(x) for x in m) if m else 0
        svg = "svg" in at.get("type", "") or href.lower().split("?")[0].endswith(".svg")
        if "apple-touch-icon" in rel:
            score = 300 + min(n or 180, 512)
        elif svg:
            score = 250
        elif n:
            score = min(n, 512)
        else:
            score = 20 if href.lower().split("?")[0].endswith(".ico") else 30
        out.append((score, urllib.parse.urljoin(base, href)))
    out.sort(key=lambda x: -x[0])
    seen, urls = set(), []
    for _, u in out:
        if u not in seen and u.startswith("http"):
            seen.add(u)
            urls.append(u)
    fav = urllib.parse.urljoin(base, "/favicon.ico")
    if fav not in seen:
        urls.append(fav)
    return urls[:3]


def header_logos(html, base):
    """아이콘이 없거나 너무 작을 때: 화면 머리의 로고 그림(아래쪽, 협력사, 인증 그림은 뺀다)"""
    out = []
    for tag in re.findall(r"<img\b[^>]*>", html[:html.lower().find("<footer") if "<footer" in html.lower() else len(html)], re.I):
        low = tag.lower()
        if "logo" not in low or re.search(r"foot|tail|bottom|sns|partner|family|award|cert|mark_|banner|kakao|naver|insta|facebook|youtube|blog", low):
            continue
        m = re.search(r"""\bsrc\s*=\s*(["'])(.*?)\1""", tag, re.I)
        if m and m.group(2).strip() and not m.group(2).startswith("data:"):
            u = urllib.parse.urljoin(base, m.group(2).strip())
            if u.startswith("http") and u not in out:
                out.append(u)
    return out[:2]


def ahash(im):
    """그림 지문: 흰 바탕에 얹어 8x8 로 줄인 뒤 평균보다 밝은 칸을 1로(저장 방식이 달라도 같은 그림이면 거의 같다)"""
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    bg.alpha_composite(im.convert("RGBA"))
    px = list(bg.convert("L").resize((8, 8), Image.LANCZOS).getdata())
    m = sum(px) / 64.0
    return sum(1 << i for i, v in enumerate(px) if v > m)


def is_default(im):
    h = ahash(im)
    return any(bin(h ^ k).count("1") <= 1 for k in DEFAULT_ICONS)     # 2 이상 다르면 다른 그림으로 본다(검은 원 로고가 많다)


def to_image(body):
    """받은 파일을 그림으로. (종류, 내용, 지문) 또는 None"""
    head = body[:600].lstrip().lower()
    if head.startswith(b"<svg") or (head.startswith(b"<?xml") and b"<svg" in body[:3000].lower()):
        if len(body) > 60000 or b"<script" in body.lower():
            return None
        return "svg", body, hashlib.md5(body).hexdigest()
    try:
        im = Image.open(io.BytesIO(body))
        if getattr(im, "format", "") == "ICO":
            sizes = sorted(im.ico.sizes())
            im = im.ico.getimage(sizes[-1])
        im = im.convert("RGBA")
    except Exception:
        return None
    w, h = im.size
    if min(w, h) < MIN:
        return None
    box = im.getchannel("A").getbbox()
    if not box:
        return None
    im = im.crop(box)
    if min(im.size) < 20 or max(im.size) > 2.6 * min(im.size):
        return None                       # 너무 길쭉한 글자 로고는 작은 칸에서 안 읽힌다
    if max(im.size) > SIZE:
        im.thumbnail((SIZE, SIZE), Image.LANCZOS)
    px = [p for p in im.getdata() if p[3] > 40]
    if not px:
        return None
    lum = [(p[0] * 299 + p[1] * 587 + p[2] * 114) // 1000 for p in px]
    if max(lum) - min(lum) < 12 and len(px) == im.size[0] * im.size[1]:
        return None                       # 한 가지 색으로 꽉 찬 그림
    if is_default(im):
        return None                       # 워드프레스 같은 도구의 기본 아이콘
    if sum(lum) / len(lum) > 238 and len(px) < im.size[0] * im.size[1]:
        dark = Image.new("RGBA", im.size, (38, 43, 51, 255))   # 흰 로고는 어두운 바탕에 얹는다
        dark.alpha_composite(im)
        im = dark
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=90, method=6)
    return "webp", buf.getvalue(), hashlib.md5(im.tobytes()).hexdigest()


def raster(svgs):
    """SVG 를 브라우저로 그려 PNG 로 바꾼다(빈 그림, 흰 로고, 길쭉한 로고를 다른 그림과 같은 기준으로 거르려고)"""
    import base64
    from playwright.sync_api import sync_playwright
    out = []
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", headless=True)
        pg = b.new_page(viewport={"width": 700, "height": 700})
        pg.route(lambda u: not u.startswith("data:") and not u.startswith("about:"), lambda r: r.abort())
        for s in svgs:
            try:
                pg.set_content('<body style="margin:0;background:transparent"><img id="i" src="data:image/svg+xml;base64,%s"></body>' % base64.b64encode(s).decode())
                pg.wait_for_function("() => { const i = document.getElementById('i'); return i.complete && i.naturalWidth > 0; }", timeout=4000)
                pg.evaluate("() => { const i = document.getElementById('i'), k = 256 / Math.max(i.naturalWidth, i.naturalHeight); i.style.width = i.naturalWidth * k + 'px'; i.style.height = i.naturalHeight * k + 'px'; }")
                out.append(pg.locator("#i").screenshot(omit_background=True))
            except Exception:
                out.append(None)
                pg.goto("about:blank")
        b.close()
    return out


def one(c):
    if c["id"] in SKIP:
        return c, None, "눈으로 보고 뺌"
    url = c["homepage"]
    if "://" not in url:
        url = "http://" + url
    if any(host_of(url) == s or host_of(url).endswith("." + s) for s in SHARED):
        return c, None, "공용 서비스 주소"
    got, why = get(url, 700000)
    if not got and "getaddrinfo" in why:      # 주소 찾기가 잠깐 실패한 것은 한 번 더
        time.sleep(3)
        got, why = get(url, 700000)
    if not got:
        return c, None, "홈페이지 " + why
    r, body = got
    if not same_owner(r.url, url):
        return c, None, "다른 사이트로 넘어감"
    html = body.decode(r.encoding or "utf-8", "replace") if r.encoding else body.decode("utf-8", "replace")
    last = "아이콘 없음"
    for u in links(html, r.url) + header_logos(html, r.url):
        if not own(u, r.url):
            last = "다른 사이트 그림"
            continue
        got, why = get(u, 500000)
        if not got:
            last = "아이콘 " + why
            continue
        img = to_image(got[1])
        if img:
            return c, img, u
        last = "아이콘 쓸 수 없음"
    return c, None, last


def companies():
    """화면에 나오는 회사 목록을 그대로 얻는다(app.js 가 합친 결과)"""
    from playwright.sync_api import sync_playwright

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=DOCS))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel="msedge", headless=True)
            pg = b.new_page()

            def hook(route):
                body = route.fetch().text().replace("function getCompanies() {", "window.__gc = function () { return getCompanies(); };\n  function getCompanies() {", 1)
                route.fulfill(status=200, body=body, headers={"content-type": "application/javascript; charset=utf-8"})
            pg.route("**/app.js*", hook)
            pg.route(lambda u: "127.0.0.1" not in u, lambda r: r.abort())
            pg.goto("http://127.0.0.1:%d/%scompanies.html" % (srv.server_address[1], SIDE), wait_until="load")
            pg.wait_for_function("() => window.__gc")
            cos = pg.evaluate("() => window.__gc().then(a => a.map(c => ({ id: c.id, name: c.name, homepage: c.homepage || '' })))")
            b.close()
        return cos
    finally:
        srv.shutdown()


def sheet(path):
    logos = json.load(open(MAP, encoding="utf-8"))
    names = sorted(v for v in logos.values() if v.endswith(".webp"))
    cell, cols = 72, 20
    im = Image.new("RGB", (cols * cell, ((len(names) + cols - 1) // cols) * cell), "#ffffff")
    for i, n in enumerate(names):
        t = Image.open(os.path.join(OUT, n)).convert("RGBA")
        t.thumbnail((56, 56))
        im.paste(t, ((i % cols) * cell + (cell - t.size[0]) // 2, (i // cols) * cell + (cell - t.size[1]) // 2), t)
    im.save(path)
    print("모아 보기", path, len(names), "개, 왼쪽 위부터", names[0], "순")


def prune():
    """받아 둔 로고를 다시 본다: 기본 아이콘과 SKIP 에 적은 회사를 지운다(요청 없음)"""
    logos = json.load(open(MAP, encoding="utf-8"))
    for cid, name in list(logos.items()):
        if cid in SKIP or is_default(Image.open(os.path.join(OUT, name))):
            del logos[cid]
            os.remove(os.path.join(OUT, name))
            print("지움", cid, name)
    with open(MAP, "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(sorted(logos.items())), f, ensure_ascii=False, indent=0)
    print("로고", len(logos), "개")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if "--sheet" in sys.argv:
        return sheet(sys.argv[sys.argv.index("--sheet") + 1])
    if "--prune" in sys.argv:
        return prune()
    os.makedirs(OUT, exist_ok=True)
    old = json.load(open(MAP, encoding="utf-8")) if os.path.exists(MAP) else {}
    if "--all" in sys.argv:
        old = {}
    cos = companies()
    ids = set(c["id"] for c in cos)
    todo = [c for c in cos if c["homepage"] and c["id"] not in old]
    print("회사", len(cos), "| 홈페이지 있음", sum(1 for c in cos if c["homepage"]), "| 이번에 받을 곳", len(todo))
    got, why, again = [], {}, []
    with concurrent.futures.ThreadPoolExecutor(4) as ex:
        for c, img, note in ex.map(one, todo):
            if img:
                got.append((c, img, note))
            elif re.search(r" 50\d|timed out|ConnectionError$|RemoteDisconnected|reset|getaddrinfo", note):
                again.append(c)          # 잠깐 안 된 곳(서버 오류, 시간 초과)은 끝에 한 번만 더
            else:
                why[note] = why.get(note, 0) + 1
    time.sleep(5)
    for c in again:
        c, img, note = one(c)
        if img:
            got.append((c, img, note))
        else:
            why[note] = why.get(note, 0) + 1
    # SVG 는 그려서 다른 그림과 같은 기준으로 본다
    vec = [i for i, g in enumerate(got) if g[1][0] == "svg"]
    for i, png in zip(vec, raster([got[i][1][1] for i in vec]) if vec else []):
        img = to_image(png) if png else None
        got[i] = (got[i][0], img, got[i][2])
        if not img:
            why["아이콘 쓸 수 없음"] = why.get("아이콘 쓸 수 없음", 0) + 1
    got = [g for g in got if g[1]]
    # 서로 다른 홈페이지가 똑같은 그림을 내놓으면 호스팅 회사 기본 아이콘이다
    by = {}
    for c, img, note in got:
        by.setdefault(img[2], set()).add(host_of(c["homepage"] if "://" in c["homepage"] else "http://" + c["homepage"]))
    logos = dict((k, v) for k, v in old.items() if k in ids)
    for c, img, note in got:
        if len(by[img[2]]) > 1:
            why["여러 회사가 같은 그림"] = why.get("여러 회사가 같은 그림", 0) + 1
            continue
        name = "%s.%s" % (c["id"], img[0])
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(img[1])
        logos[c["id"]] = name
    keep = set(logos.values())
    for n in os.listdir(OUT):
        if n not in keep:
            os.remove(os.path.join(OUT, n))
    with open(MAP, "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(sorted(logos.items())), f, ensure_ascii=False, indent=0)
    size = sum(os.path.getsize(os.path.join(OUT, n)) for n in os.listdir(OUT))
    print("로고", len(logos), "개 |", size // 1024, "KB | 못 받은 까닭", dict(sorted(why.items(), key=lambda x: -x[1])))


if __name__ == "__main__":
    main()
