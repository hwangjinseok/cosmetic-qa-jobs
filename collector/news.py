"""식약처 누리집에서 화장품 관련 보도자료, 제·개정 고시, 입법·행정예고, 공지의 제목을 받아 docs/data/news.json 에 저장한다.

- 제목, 날짜, 담당부서, 원문 주소만 남긴다. 본문과 첨부파일은 받지 않는다.
- robots.txt 가 허용하는 주소만 받는다. 하루 두 번(오전 9시, 오후 6시 뒤 첫 수집 때)만 받는다(--force 로 바로 받을 수 있다).
"""
import argparse
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path

import side
import store

DATA = side.DATA
KST = timezone(timedelta(hours=9))
USER_AGENT = side.USER_AGENT
HOST = "https://www.mfds.go.kr"
BOARDS = [("m_99", "보도자료"), ("m_207", "고시 제·개정"), ("m_209", "입법·행정예고"), ("m_74", "공지")]
LIST_URL = HOST + "/brd/{board}/list.do?srchWord={word}&srchTp=0&page={page}"
WORDS = [("화장품", ("m_99", "m_207", "m_209", "m_74")), ("뷰티", ("m_99",))]   # 제목 검색어와 그 말로 찾을 게시판
TITLE = re.compile(r"화장품|화장 |뷰티")
if side.PHARMA:   # 제약 쪽: 의약품 GMP, 허가, 안전관리 글만. 마약류 단속, 식품 글은 뺀다
    WORDS = [("의약품", ("m_99", "m_207", "m_209", "m_74")), ("GMP", ("m_99", "m_74")), ("약사법", ("m_207", "m_209"))]
    TITLE = re.compile(r"의약품|GMP|제조\s*및\s*품질관리|약사법|백신|바이오시밀러|신약|원료의약|생물학적\s*제제|밸리데이션|의약외품|품목허가|의료\s*기기|체외\s*진단|디지털\s*의료\s*제품")
VIEW_URL = HOST + "/brd/{board}/view.do?seq={seq}"
PAGES = 2
DELAY_SEC = 2.5
KEEP = 300

ITEM = re.compile(r"<li>\s*<div class=\"num\">(.*?)(?=<li>\s*<div class=\"num\">|</ul>\s*</div>\s*<!--|\Z)", re.S)
LINK = re.compile(r'<a href="\./view\.do\?seq=(\d+)[^"]*"[^>]*class="title"[^>]*>(.*?)</a>', re.S)
DAY = re.compile(r'<div class="right_column">\s*(\d{4}-\d{2}-\d{2})')
DEPT = re.compile(r"담당부서\s*\|\s*(.*?)\s*</p>", re.S)



def half_day(now):
    """하루 두 번(오전 9시, 오후 6시) 받는 구간. 9시 전은 전날 저녁 구간으로 친다"""
    if now.hour < 9:
        return (now.date() - timedelta(days=1)).isoformat() + " 저녁"
    return now.date().isoformat() + (" 아침" if now.hour < 18 else " 저녁")

def text(html):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "ko"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    path = DATA / "news.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"items": []}
    today = datetime.now(KST).date().isoformat()
    if old.get("slot") == half_day(datetime.now(KST)) and not args.force:
        print("이번 구간에 이미 받음")
        return
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(get(HOST + "/robots.txt").splitlines())
    items = {(x["board"], x["seq"]): x for x in old["items"]}
    new, read = 0, 0
    for word, board, kind in [(w, b, k) for w, boards in WORDS for b, k in BOARDS if b in boards]:
        for page in range(1, PAGES + 1):
            url = LIST_URL.format(board=board, word=urllib.parse.quote(word), page=page)
            if not rp.can_fetch(USER_AGENT, url):
                print("robots.txt 가 허용하지 않아 건너뜀", board)
                break
            time.sleep(DELAY_SEC)
            try:
                html = get(url)
            except Exception as e:
                print("FAIL", board, page, str(e)[:80])
                break
            got = 0
            for block in ITEM.findall(html):
                link, day = LINK.search(block), DAY.search(block)
                if not link or not day:
                    continue
                title = text(link.group(2))
                got += 1
                if not (side.news_title(title, TITLE) if side.PHARMA else TITLE.search(title)):   # 본문에만 화장품이 나오는 글은 뺀다
                    continue
                key = (board, link.group(1))
                new += key not in items
                dept = DEPT.search(block)
                items[key] = {"board": board, "kind": kind, "seq": link.group(1), "title": title, "date": day.group(1),
                              "dept": text(dept.group(1)) if dept else "", "url": VIEW_URL.format(board=board, seq=link.group(1))}
            read += got
            if got < 10:
                break
    # 게시판에서 글을 한 줄도 읽지 못했으면(접속 실패, 화면 구성이 바뀜) 확인한 날짜를 고쳐 적지 않는다.
    # 고쳐 적으면 소식이 멈춘 것이 '오늘 확인했는데 새 글이 없다'로 보인다. 다음 수집 때 다시 받는다
    if not read:
        print("게시판에서 글을 한 건도 읽지 못함")
        sys.exit(1)
    rows = sorted(items.values(), key=lambda x: (x["date"], x["seq"]), reverse=True)[:KEEP]
    if not rows:
        print("받은 글이 없음")
        return
    store.write_text(path, json.dumps({"checked": today, "slot": half_day(datetime.now(KST)), "items": rows}, ensure_ascii=False, indent=1) + "\n")
    print(f"식약처 소식 {len(rows)}건, 새 글 {new}건")


if __name__ == "__main__":
    main()
