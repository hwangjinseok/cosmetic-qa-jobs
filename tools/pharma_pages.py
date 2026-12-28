"""화장품 쪽 화면(docs/*.html)을 바탕으로 제약 쪽 화면(docs/pharma/*.html)을 만든다.

화면의 짜임과 단추는 화장품 쪽과 똑같이 두고, 이름, 업종, 분류, 출처와 준비 탭의 글만 제약 것으로 바꾼다.
준비 탭의 글은 tools/pharma/guide.html(용어, 기준, 면접 질문)과 tools/pharma/essay.html(QA 소재)에 있다.
화장품 화면을 고치거나 ?v= 를 올린 뒤에는 `python tools/pharma_pages.py` 를 다시 돌린다.
"""
import re
from pathlib import Path

import pages

ROOT = Path(__file__).resolve().parent.parent
DOCS, SRC = ROOT / "docs", ROOT / "tools" / "pharma"
OUT = DOCS / "pharma"
PHARMA_JS = 1   # docs/pharma/pharma.js 를 고치면 올린다
NAME, NEW = "화장품 품질 채용", "제약 품질 채용"
INFO = ("회사 정보 출처: 사람인 기업정보, 각 회사 홈페이지, 식약처 화장품 GMP 적합업소 현황, 대한화장품협회 회원사 소개",
        "회사 정보 출처: 사람인 기업정보, 각 회사 홈페이지, 한국거래소 상장법인목록")
DESC = ("화장품 회사의 품질보증(QA), 품질관리(QC) 채용 공고와 회사 정보", "제약, 의료기기 회사의 품질보증(QA) 채용 공고와 회사 정보")
KIND = ('<option value="">업종 전체</option><option>브랜드사</option><option>제조, ODM</option><option>용기</option><option>원료</option><option>유통</option>',
        '<option value="">업종 전체</option><option>완제의약품</option><option>바이오의약품</option><option>원료의약품</option><option>위탁생산</option><option>수입, 유통</option><option>의료기기</option>')
CATS = ["실적", "공장과 투자", "GMP와 인증", "허가와 신약", "회수와 처분", "대표와 임원 인사", "채용"]


def one(s, a, b):
    if s.count(a) != 1:
        raise SystemExit("화장품 화면에서 바꿀 자리를 찾지 못함 (%d곳): %s" % (s.count(a), a[:80]))
    return s.replace(a, b)


def cut(s, a, b, new):
    """a 부터 b 앞까지를 new 로 바꾼다"""
    i = s.index(a)
    return s[:i] + new + s[s.index(b, i):]


def page(name, s):
    if name == "index.html":
        s = one(s, "<title>화장품 품질 채용 | QA, QC 공고</title>", "<title>제약 품질 채용 | QA 공고</title>")
        s = one(s, "<h1>화장품 품질 공고</h1>", "<h1>제약 품질 공고</h1>")
        s = cut(s, '  <button type="button" class="chip" data-job="QA"', '  <button type="button" class="chip" data-toggle="entry"', "")
        s = one(s, '  <button type="button" class="chip" data-toggle="exp" aria-pressed="false">경력</button>\n',
                '  <button type="button" class="chip" data-toggle="exp" aria-pressed="false">경력</button>\n  <button type="button" class="chip" data-toggle="temp" aria-pressed="false">인턴, 계약직</button>\n')
        s = one(s, *KIND)
    elif name == "companies.html":
        s = one(s, *KIND)
        s = one(s, '  <button type="button" class="chip" data-toggle="cgmp" aria-pressed="false">CGMP 적합업소</button>\n', "")
    elif name == "keywords.html":
        s = one(s, "화장품 품질 공고의 자격요건과 우대사항에 나오는 조건", "제약 QA 공고의 자격요건과 우대사항에 나오는 조건")
        s = cut(s, '  <button type="button" class="chip" data-job="all"', '  <button type="button" class="chip on" data-sec=""', "")
    elif name == "conews.html":
        s = one(s, "화장품 회사별 실적, 공장과 투자, CGMP와 인증, 회수와 처분, 대표와 임원 인사, 채용 소식", "제약 회사별 " + ", ".join(CATS[:-1]) + ", 채용 소식")
        s = cut(s, '  <button type="button" class="chip" data-cat="실적"', '  <select class="chip" id="f-co"',
                "".join('  <button type="button" class="chip" data-cat="%s" aria-pressed="false">%s</button>\n' % (c, c) for c in CATS))
        s = one(s, "출처: 코스모닝, 장업신문, CMN, 코스인코리아 RSS, DART 오늘의 공시", "출처: 히트뉴스, 팜뉴스, 의학신문, 더바이오, 의약뉴스 RSS, DART 오늘의 공시")
    elif name == "news.html":
        s = one(s, "식약처 화장품 보도자료, 고시 제정과 개정, 입법예고와 행정예고", "식약처 의약품 보도자료, 고시 제정과 개정, 입법예고와 행정예고")
    elif name == "exams.html":
        s = one(s, "토익, 맞춤형화장품조제관리사, 기사 시험 일정", "토익, 품질과 분석, 바이오 분야 기사 시험 일정")
        s = one(s, "일정 출처: 한국TOEIC위원회, 대한상공회의소 자격평가사업단, 고용노동부 2027년도 국가기술자격 검정시행계획", "일정 출처: 한국TOEIC위원회, 고용노동부 2027년도 국가기술자격 검정시행계획")
    elif name == "essay.html":
        s = one(s, "화장품 회사별 자기소개서 문항과 문항 유형별 작성 팁", "제약 회사별 자기소개서 문항과 문항 유형별 작성 팁")
        s = cut(s, '<section class="guide" data-toc="length">', '<section class="guide" data-toc="types">', (SRC / "essay.html").read_text(encoding="utf-8").strip() + "\n")
    elif name == "guide.html":
        s = re.sub(r'<meta name="description" content="[^"]*">', '<meta name="description" content="제약 QA 면접에 나오는 의약품 GMP 용어, 기준, 면접 질문">', s, count=1)
        s = re.sub(r"<title>[^<]*</title>", "<title>용어와 면접 | 제약 품질 채용</title>", s, count=1)
        s = cut(s, '<section class="guide" data-group="term" data-toc="must"', "<!-- recall-more -->", (SRC / "guide.html").read_text(encoding="utf-8").strip() + "\n\n")
        s = cut(s, "<!-- recall-overseas -->", '<nav class="pnext"', "")
        s = one(s, "기준 출처: 화장품법, 화장품법 시행규칙, 우수화장품 제조 및 품질관리기준, 화장품 안전기준 등에 관한 규정",
                "기준 출처: 약사법, 의약품 등의 안전에 관한 규칙, 의약품 제조 및 품질관리에 관한 규정, 대한민국약전, PIC/S GMP Guide, ICH 가이드라인")
        s = one(s, "회수 공표 출처: 소비자24 리콜-화장품(식품의약품안전처 공표)", "회수 공표 출처: 소비자24 리콜-의약품(식품의약품안전처 공표)")
    s = s.replace(*INFO).replace(*DESC).replace(NAME, NEW)
    s = one(s, '<html lang="ko">', '<html lang="ko" data-side="pharma">')
    s = re.sub(r'<nav class="sides".*?</nav>\n', "<!--sides-->\n", s, count=1, flags=re.S)
    # 글꼴, 모양, 코드는 화장품 쪽 것을 같이 쓴다
    s = re.sub(r'(href|src)="(fonts/|style\.css|sync\.js|app\.js|voice\.js|chat\.js|calendar\.js)', r'\1="../\2', s)
    s = one(s, '<script src="../sync.js', '<script src="pharma.js?v=%d"></script>\n<script src="../sync.js' % PHARMA_JS)
    left = [m for m in re.findall(r"[^<>\n]{0,20}화장품[^<>\n]{0,20}", s) if name != "guide.html" and name != "essay.html"]
    if left:
        raise SystemExit("%s 에 화장품 글이 남음: %s" % (name, left[:3]))
    return s.replace("<!--sides-->\n", pages.sides(name, pharma=True), 1)


def main():
    OUT.mkdir(exist_ok=True)
    for f in sorted(DOCS.glob("*.html")):
        s = page(f.name, f.read_bytes().decode("utf-8").replace("\r\n", "\n"))
        out = OUT / f.name
        if not out.exists() or out.read_bytes().decode("utf-8") != s:
            out.write_bytes(s.encode("utf-8"))
            print("만듦", f.name)


if __name__ == "__main__":
    main()
