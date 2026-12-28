"""화장품 회수·판매중지 공표 목록을 소비자24(공정거래위원회)에서 받아 docs/data/recalls.json 에 저장한다.

- 원자료는 식약처 의약품통합정보시스템의 회수·폐기 공표이고, 소비자24 가 같은 내용을 싣는다.
- robots.txt 가 허용하는 주소만 받는다. 허용되지 않으면 아무것도 받지 않고 끝낸다.
- 해외에서 회수된 화장품의 국내 판매차단 안내는 한국소비자원 소비자위해감시시스템 목록에서 제목과 날짜만 받는다.
- 목록에서 내려간 공표도 지우지 않고 남겨 둔다.
- 하루 두 번(오전 9시, 오후 6시 뒤 첫 수집 때)만 받는다(--force 로 바로 받을 수 있다). 목록 한 번, 새로 올라온 건만 상세 한 번씩.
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
HOST = "https://www.consumer.go.kr"
MENU, CODE, KIND = ("624", "0204", "의약품") if side.PHARMA else ("627", "0206", "화장품")   # 소비자24 메뉴 번호와 품목 번호
BASE = HOST + "/user/ftc/consumer/recallInfo/" + MENU + "/"
LIST_URL = BASE + "selectRecallInfoInternalList.do?hbrdSe=1&searchCondition1=" + CODE + "&page={page}&row=30"
DETAIL_URL = BASE + "selectRecallInfoInternalDetail.do?recallSn={sn}&searchCondition1=" + CODE
# 제약 쪽: 한약재(약초) 회수는 싣지 않는다. 이산화황, 중금속, 잔류농약처럼 약초에만 있는 시험 이름이거나 사유가 성상(관능)뿐인 리콜명령
HERB = re.compile(r"이산화황|중금속|카드뮴|잔류농약|벤조피렌|곰팡이독소|회분|확인시험|정량법|순도시험\s*\[?\(?\d|이물-|관능|성상|주피")
DELAY_SEC = 2.5
MAX_PAGES = 5
CISS = "https://www.ciss.go.kr"
CISS_LIST = CISS + "/www/selectBbsNttPrductList.do?key=738&pKnd=&bKnd=brknews&searchCnd=SJ&searchKrwd={word}&pageUnit=50&pageIndex={page}"
CISS_RECENT = 2   # 검색어 없이 읽는 최근 목록 쪽수(한 쪽 50건, 3주쯤)
# 제목에 '화장품'이 없이 품목 이름만 적힌 글도 화장품이면 받는다
CISS_TITLE = re.compile(r"화장품|향수|퍼퓸|립\s*(?:밤|스틱|글로스|틴트|오일)|틴트|(?<!아이스)크림(?!빵|치즈)|로션|세럼|에센스|샴푸|린스|컨디셔너|바디\s*워시|클렌[징저]"
                        r"|비누(?!\s*방울)|선크림|선스크린|자외선\s*차단|마스카라|아이라이너|아이\s*섀도|파운데이션|매니큐어|네일\s*(?:폴리시|젤|리무버)|젤\s*네일"
                        r"|염모|염색약|헤어\s*(?:오일|에센스|스프레이|왁스|젤|토닉|컬러)|데오도란트|물티슈|(?:바디|마사지|베이비)\s*오일")
CISS_NOT = re.compile(r"식품|과자|음료|완구|장난감|의약품|치아|치약|디스펜서|반려동물|커스터드|램프|키트|마취|의료용|초음파|점\s*제거")



def half_day(now):
    """하루 두 번(오전 9시, 오후 6시) 받는 구간. 9시 전은 전날 저녁 구간으로 친다"""
    if now.hour < 9:
        return (now.date() - timedelta(days=1)).isoformat() + " 저녁"
    return now.date().isoformat() + (" 아침" if now.hour < 18 else " 저녁")

def ciss_wanted(title):
    return "화장품" in title or bool(CISS_TITLE.search(title) and not CISS_NOT.search(title))
CISS_WORDS = ["향수", "립", "비누", "크림", "샴푸", "로션", "세럼", "염모", "마스카라", "네일", "클렌", "선크림", "물티슈", "틴트"]   # --backfill 때 지난 글을 찾는 검색어
CISS_VIEW = CISS + "/www/selectBbsNttPrductView.do?key=738&pKnd=&bKnd=brknews&nttNo={no}"

ITEM = re.compile(r'<li class="structured-item">(.*?)(?=<li class="structured-item">|</ul>\s*</div>\s*<div class="pag|\Z)', re.S)
PAIR = re.compile(r'<strong class="key">\s*(.*?)\s*</strong>\s*<span class="value">(.*?)</span>', re.S)


def herbal(row):
    return side.PHARMA and row.get("kind") == "리콜명령" and "영업자" not in row.get("reason", "") and bool(HERB.search(row.get("reason", "")))


def text(html):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "ko"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def field(html, key):
    m = re.search(r'"%s"\s*:\s*"(.*?)"\s*[\n\r,}]' % re.escape(key), html)
    return unescape(m.group(1)).strip() if m else ""


def overseas(old, backfill=False):
    """해외 리콜 화장품 판매차단 안내. 제목, 날짜, 글 번호만."""
    known = {x["no"]: x for x in old if ciss_wanted(x["title"])}
    urls = [CISS_LIST.format(word=urllib.parse.quote("화장품"), page=1)] + [CISS_LIST.format(word="", page=n) for n in range(1, CISS_RECENT + 1)]
    if backfill:
        urls += [CISS_LIST.format(word=urllib.parse.quote(w), page=1) for w in CISS_WORDS]
    try:
        rp = urllib.robotparser.RobotFileParser()
        rp.parse(get(CISS + "/robots.txt").splitlines())
        for url in urls:
            if not rp.can_fetch(USER_AGENT, url):
                continue
            time.sleep(DELAY_SEC)
            for tr in re.findall(r"<tr.*?</tr>", get(url), re.S):
                no = re.search(r"nttNo=(\d+)", tr)
                day = re.search(r"(\d{4})\.(\d{2})\.(\d{2})", tr)
                a = re.search(r"<a[^>]*nttNo=[^>]*>(.*?)</a>", tr, re.S)
                title = text(a.group(1)) if a else ""
                if no and day and ciss_wanted(title):
                    known[no.group(1)] = {"no": no.group(1), "title": title, "date": "-".join(day.groups())}
    except Exception as e:
        print("FAIL 해외", str(e)[:80])
    return sorted(known.values(), key=lambda x: (x["date"], x["no"]), reverse=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--backfill", action="store_true", help="해외 판매차단의 지난 글을 품목 이름으로 찾아 채운다")
    args = ap.parse_args()
    path = DATA / "recalls.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"items": []}
    today = datetime.now(KST).date().isoformat()
    if old.get("slot") == half_day(datetime.now(KST)) and not args.force:
        print("이번 구간에 이미 받음")
        return

    rp = urllib.robotparser.RobotFileParser()
    rp.parse(get(HOST + "/robots.txt").splitlines())
    if not (rp.can_fetch(USER_AGENT, LIST_URL.format(page=1)) and rp.can_fetch(USER_AGENT, DETAIL_URL.format(sn="x"))):
        print("robots.txt 가 허용하지 않아 받지 않음")
        return

    known = {x["sn"]: x for x in old["items"]}
    rows, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        time.sleep(DELAY_SEC)
        html = get(LIST_URL.format(page=page))
        got = 0
        for block in ITEM.findall(html):
            sn = re.search(r"fnDetail\('(RCLL_\d+)'\)", block)
            name = re.search(r'<p class="c-tit">(.*?)</p>', block, re.S)
            if not sn or not name or sn.group(1) in seen:
                continue
            seen.add(sn.group(1))
            kv = {text(k): text(v) for k, v in PAIR.findall(block)}
            span = re.findall(r"(\d{4})\.(\d{2})\.(\d{2})", kv.get("리콜공표일", ""))
            rows.append({"sn": sn.group(1), "product": text(name.group(1)), "company": kv.get("사업자명", ""),
                         "start": "-".join(span[0]) if span else "", "end": "-".join(span[1]) if len(span) > 1 else "",
                         "office": kv.get("정보생성기관명", "")})
            got += 1
        if got < 30:
            break
    if not rows:
        print("목록을 읽지 못함")
        sys.exit(1)

    new = 0
    skip = set(old.get("skip") or [])   # 전에 상세를 읽고 뺀 한약재 회수. 다시 받지 않는다
    rows = [r for r in rows if r["sn"] not in skip]
    for row in rows:
        prev = known.get(row["sn"])
        if prev and prev.get("kind"):
            row.update({k: prev.get(k, "") for k in ("maker", "lot", "kind", "reason")})
            continue
        time.sleep(DELAY_SEC)
        try:
            html = get(DETAIL_URL.format(sn=row["sn"]))
        except Exception as e:
            print("FAIL 상세", row["sn"], str(e)[:80])
            row.update({"maker": "", "lot": "", "kind": "", "reason": ""})
            continue
        row.update({"maker": field(html, "제조사"), "lot": field(html, "제조번호"), "kind": field(html, "리콜구분"), "reason": field(html, "결함의 내용")})
        new += 1
    for sn, prev in known.items():
        if sn not in seen:
            rows.append(prev)
    skip.update(r["sn"] for r in rows if herbal(r))
    rows = [r for r in rows if r["sn"] not in skip]
    rows.sort(key=lambda r: (r["start"], r["sn"]), reverse=True)
    abroad = [] if side.PHARMA else overseas(old.get("overseas") or [], args.backfill)   # 해외 판매차단 안내는 화장품만
    store.write_text(path, json.dumps({"checked": today, "slot": half_day(datetime.now(KST)), "source": "소비자24 리콜-" + KIND + "(식품의약품안전처 공표)", "items": rows, "overseas": abroad, **({"skip": sorted(skip)} if skip else {})}, ensure_ascii=False, indent=1) + "\n")
    print(f"회수 공표 {len(rows)}건, 새로 읽은 상세 {new}건, 해외 판매차단 {len(abroad)}건")


if __name__ == "__main__":
    main()
