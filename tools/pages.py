"""모든 화면의 상단 메뉴를 한 번에 맞춘다. 메뉴를 바꾸면 이 파일을 고치고 `python tools/pages.py` 를 돌린다."""
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"
MENU = [("index.html", "공고"), ("companies.html", "회사"), ("guide.html", "준비"), ("news.html", "소식"),
        ("saved.html", '즐겨찾기<b class="n" id="fav-n"></b>'),
        ("chat.html", "자기소개서 첨삭 및 면접 준비 (클로드)")]
ACTIVE = {"company.html": "companies.html", "essay.html": "guide.html", "keywords.html": "guide.html", "exams.html": "guide.html"}
NL = chr(10)


def nav(page):
    on = ACTIVE.get(page, page)
    links = NL.join('  <a href="%s"%s>%s</a>' % (href, ' class="on"' if href == on else "", label) for href, label in MENU)
    return ('<nav class="gnav"><div class="gnav-in">' + NL
            + '  <a class="brand" href="index.html" aria-label="화장품 품질 채용"><span>화장품 품질 채용</span></a>' + NL
            + links + NL + '  <a class="checked" href="status.html" id="checked"></a>' + NL + '</div></nav>')


for f in sorted(DOCS.glob("*.html")):
    s = f.read_text(encoding="utf-8")
    new = re.sub(r'<nav class="gnav">.*?</nav>', lambda m: nav(f.name), s, count=1, flags=re.S)
    if new != s:
        f.write_text(new, encoding="utf-8", newline=NL)
        print("메뉴 고침", f.name)
