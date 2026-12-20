"""모든 화면의 상단 메뉴를 한 번에 맞춘다. 메뉴를 바꾸면 이 파일을 고치고 `python tools/pages.py` 를 돌린다."""
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"
MENU = [("index.html", "공고"), ("companies.html", "회사"), ("guide.html", "준비"), ("conews.html", "소식"), ("calendar.html", "캘린더"),
        ("saved.html", '지원 현황<b class="n" id="fav-n"></b>'),
        ("chat.html", "첨삭.이력서.면접 (클로드)")]
ACTIVE = {"company.html": "companies.html", "essay.html": "guide.html", "keywords.html": "guide.html", "exams.html": "guide.html", "news.html": "conews.html"}
NL = chr(10)


def nav(page):
    on = ACTIVE.get(page, page)
    # 아주 좁은 화면에서 접힌 메뉴 단추에 쓸 짧은 이름
    short = {"chat.html": "첨삭"}
    links = NL.join('  <a href="%s"%s%s>%s</a>' % (href, ' class="on"' if href == on else "", ' data-short="%s"' % short[href] if href in short else "", label) for href, label in MENU)
    return ('<nav class="gnav"><div class="gnav-in">' + NL
            + '  <a class="brand" href="index.html" aria-label="화장품 품질 채용"><span>화장품 품질 채용</span></a>' + NL
            + links + NL + '</div></nav>')


for f in sorted(DOCS.glob("*.html")):
    raw = f.read_bytes().decode("utf-8")
    crlf = chr(13) + NL in raw
    s = raw.replace(chr(13) + NL, NL)
    new = re.sub(r'<nav class="gnav">.*?</nav>', lambda m: nav(f.name), s, count=1, flags=re.S)
    if new != s:
        f.write_bytes((new.replace(NL, chr(13) + NL) if crlf else new).encode("utf-8"))
        print("메뉴 고침", f.name)
