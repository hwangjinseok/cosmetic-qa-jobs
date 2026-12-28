"""회사별 소식: 화장품 업계지 RSS 와 DART 공시 목록에서 사이트에 있는 회사의 소식만 모은다.

실적, 공장과 투자, CGMP와 인증, 회수와 처분, 대표와 임원 인사, 채용 여섯 가지만 받는다. 할인, 이벤트, 신제품 홍보,
주가 기사는 뺀다. 제목에 회사 이름(또는 브랜드 이름)이 단어로 들어 있고 분류 단어가 있는 글만 남긴다.

    python collector/company_news.py              # 업계지 RSS 는 하루 두 번(오전 9시, 오후 6시 뒤 첫 수집 때), DART 최근 목록은 그 사이에도 새 공시가 있을 때만
    python collector/company_news.py --backfill 100   # 코스모닝, 장업신문 전체기사 목록 100쪽까지 더 읽기(처음 한 번)
"""
import argparse
import html
import json
import re
import time
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

import side
import store

KST = timezone(timedelta(hours=9))
USER_AGENT = side.USER_AGENT
DATA = side.DATA
OUT = DATA / "company_news.json"
DELAY_SEC = 2.5
KEEP_DAYS = 183
PER_COMPANY = 40

FEEDS = [
    ("코스모닝", "https://www.cosmorning.com/data/rss/news.xml"),
    ("장업신문", "https://www.jangup.com/rss/allArticle.xml"),
    ("CMN", "https://www.cmn.co.kr/rss/naver_rss.asp"),
    ("코스인코리아", "https://www.cosinkorea.com/data/rss/news.xml"),
]
DART_RSS = "https://dart.fss.or.kr/api/todayRSS.xml"
# --backfill 때 읽는 전체기사 목록. 한 쪽 20건 안팎
LISTS = [
    ("코스모닝", "https://www.cosmorning.com/news/article_list_all.html?page={page}", "https://www.cosmorning.com/news/article.html?no={no}",
     re.compile(r'<a href="/news/article\.html\?no=(\d+)">.*?<h2[^>]*>(.*?)</h2>.*?(20\d\d-\d\d-\d\d)', re.S)),
    ("장업신문", "https://www.jangup.com/news/articleList.html?page={page}&total=0&box_idxno=&view_type=sm", "https://www.jangup.com/news/articleView.html?idxno={no}",
     re.compile(r'<div class="list-titles"><a href="/news/articleView\.html\?idxno=(\d+)"[^>]*>(.*?)</a></div>.*?<div class="list-dated">[^<]*?(20\d\d-\d\d-\d\d)', re.S)),
]

# 분류: 위에서부터 맞춰 보고 처음 맞는 것. 제목에 이 단어가 없으면 받지 않는다
CATS = [
    ("회수와 처분", r"회수|리콜|판매\s*중지|행정\s*처분|업무\s*정지|광고\s*정지|과징금|적발|부적합\s*판정|고발"),
    ("대표와 임원 인사", r"대표\s*(?:이사)?\s*(?:선임|취임|교체|내정|사임|사퇴|변경|발탁|승진)|신임\s*(?:대표|사장|CEO)|새\s*대표|각자\s*대표|사장\s*(?:선임|승진|취임)|임원\s*인사|정기\s*인사|CEO\s*(?:선임|교체)"),
    ("실적", r"(?=.*(?:실적|매출|영업\s*이익|영업\s*손실|영업익|순이익|순손실|흑자|(?<![가-힣])적자))(?=.*(?:분기|반기|연간|\d\s*[억조]|\d\s*%|최대|증가|감소|흑자|(?<![가-힣])적자|돌파|달성|전환|성장))"),
    ("공장과 투자", r"공장|증설|착공|준공|신축|생산\s*(?:라인|설비|기지|능력|시설)|설비\s*투자|스마트\s*팩토리|캐파|투자\s*유치|인수|합병|M&A|지분|IPO|상장\s*(?:추진|예비|심사|승인)"),
    ("CGMP와 인증", r"CGMP|GMP|ISO\s*\d+|(?:할랄|비건|코셔|COSMOS|에코서트|ECOCERT|RSPO|FDA|NSF|KS|HACCP|유기농|천연|원료|제품|안전|품질|미생물|EWG|피부\s*자극)\S*\s*\S*\s*인증(?!샷)|할랄|FDA|수출\s*(?:의\s*)?탑|장관\s*(?:상|표창)|대통령\s*(?:상|표창)|총리\s*(?:상|표창)|훈장|산업\s*포장|품질\s*(?:경영|혁신|분임조|대상)"),
    ("채용", r"^(?!(?=.*(?:마케팅|세일즈|디자인|MD|영업|브랜드\s*매니저|크리에이터))(?!.*(?:품질|QA|QC|생산|연구|공채|전\s*직군|전\s*부문))).*(?:채용|공채|신입\s*사원|인턴\s*모집)"),
]
CATS = [(k, re.compile(v, re.I)) for k, v in CATS]
NOT = re.compile(r"어워즈|어워드|레드닷|굿디자인|고객\s*신뢰도|브랜드\s*대상|소비자\s*대상|올영\s*픽|올영픽|아마존|프라임\s*(?:데이|빅딜)|빅딜\s*데이|무신사|할인|특가|이벤트|기획전|프로모션|라이브|라방|팝업|증정|사은품|앰배서더|앰버서더|엠버서더|모델\s*(?:발탁|선정)|화보|컬래버|콜라보|특징주|주가|목표가|증권가|기부|봉사|캠페인|체험단|선물\s*세트|올영세일|블프|블랙\s*프라이데이|\[인사\]|\[부고\]|\[포토\]|\[오늘\s*하루")
DART_CATS = [
    ("실적", re.compile(r"영업\(잠정\)실적|매출액또는손익구조|분기보고서|반기보고서|사업보고서")),
    ("공장과 투자", re.compile(r"신규시설투자|유형자산\s*취득|타법인주식및출자증권\s*취득|회사합병|영업양수|회사분할|주식교환")),
    ("대표와 임원 인사", re.compile(r"대표이사\s*변경|대표이사변경")),
]
if side.PHARMA:
    FEEDS, LISTS = side.FEEDS, side.NEWS_LISTS
    CATS = [(k, re.compile(v, re.I)) for k, v in side.FEED_CATS]
    NOT = re.compile(side.FEED_NOT, re.I)
JOSA = "은는이가을를의에와과도로만"


def half_day(now):
    """하루 두 번(오전 9시, 오후 6시) 받는 구간. 9시 전은 전날 저녁 구간으로 친다"""
    if now.hour < 9:
        return (now.date() - timedelta(days=1)).isoformat() + " 저녁"
    return now.date().isoformat() + (" 아침" if now.hour < 18 else " 저녁")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
    head = raw[:300].decode("ascii", "ignore")
    m = re.search(r'encoding="([^"]+)"', head)
    return raw.decode(m.group(1) if m else "utf-8", "ignore")


def text(s):
    s = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", s, flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def clean_name(n):
    n = re.sub(r"\(구[ ,].*$", "", n)
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사", "", n).strip()


def norm(n):
    return re.sub(r"[\s.·\-]", "", clean_name(n)).lower()


def companies():
    """사이트 회사 목록과 같은 방식으로 회사와 이름을 모은다(app.js getCompanies 와 같은 순서, 같은 제외)."""
    load = lambda f, d: json.loads((DATA / f).read_text(encoding="utf-8")) if (DATA / f).exists() else d
    drop = load("scope.json", {}).get("drop", {})
    drop_names = {norm(v) for v in drop.values()}
    seen, out = {}, []
    for f in ["companies.json", "companies_auto.json", "companies_gmp.json", "companies_kcia.json"]:
        for c in load(f, []):
            if c["id"] in drop or norm(c["name"]) in drop_names:
                continue
            if f == "companies_auto.json" and (c.get("agency") or c.get("not_cosmetic")):
                continue
            k = norm(c["name"])
            if k in seen:
                continue
            names = [clean_name(c["name"])] + ([clean_name(a) for a in c.get("aliases", [])] if f == "companies.json" else [])
            for n in names:
                seen[norm(n)] = c["id"]
            out.append((c["id"], clean_name(c["name"]), names))
    return out


def matcher(cos):
    """제목에서 회사 이름을 찾는 함수. 이름 앞뒤가 다른 글자로 이어지면(예: 삼화페인트의 삼화) 맞지 않은 것으로 본다."""
    pats = []
    for cid, name, names in cos:
        for n in set(names):
            if len(re.sub(r"\s", "", n)) < 2:
                continue
            body = re.escape(n).replace(r"\ ", r"\s?")
            pats.append((cid, name, re.compile(r"(?<![가-힣A-Za-z0-9])" + body + r"(?:그룹|[" + JOSA + r"]|으로|에서)?(?![가-힣A-Za-z0-9])", re.I)))

    def find(title):
        hits = []
        for cid, name, p in pats:
            for m in p.finditer(title):
                hits.append((m.start(), m.end(), cid, name))
        # 더 긴 이름 안에 든 짧은 이름은 버린다(코스맥스비티아이 안의 코스맥스)
        hits = [h for h in hits if not any(o[0] <= h[0] and h[1] <= o[1] and (o[1] - o[0]) > (h[1] - h[0]) for o in hits)]
        out = {}
        for h in hits:
            out.setdefault(h[2], h[3])
        return out
    return find


def category(title):
    if NOT.search(title):
        return None
    for k, p in CATS:
        if p.search(title):
            return k
    return None


def rss_items(src, url):
    out = []
    for it in re.findall(r"<item>(.*?)</item>", get(url), re.S):
        t = re.search(r"<title>(.*?)</title>", it, re.S)
        link = re.search(r"<link>(.*?)</link>", it, re.S)
        d = re.search(r"<pubDate>(.*?)</pubDate>|<dc:date>(.*?)</dc:date>", it, re.S)
        if not (t and link and d):
            continue
        raw = (d.group(1) or d.group(2)).strip()
        try:
            day = parsedate_to_datetime(raw).astimezone(KST).date().isoformat() if "," in raw else raw[:10]
        except Exception:
            day = raw[:10]
        # 날짜가 YYYY-MM-DD 꼴이 아닌 글은 받지 않는다(뒤에서 날짜로 견주므로 한 건이 전체를 멈춘다)
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                raise ValueError(day)
            date.fromisoformat(day)
        except ValueError:
            continue
        out.append({"t": text(t.group(1)), "u": text(link.group(1)) if side.PHARMA and "newsmp" in url else text(link.group(1)).replace("http://", "https://"), "d": day, "s": src})
    return out


def dart_items(cos):
    by = {}
    for cid, name, names in cos:
        for n in names:
            by.setdefault(norm(n), (cid, name))
    out = []
    for x in rss_items("DART 공시", DART_RSS):
        m = re.match(r"\((?:유가|코스닥|코넥스|기타)\)\s*(.+?)\s+-\s+(.+)$", x["t"])
        if not m or norm(m.group(1)) not in by:
            continue
        rep = m.group(2)
        for k, p in DART_CATS:
            if p.search(rep):
                cid, name = by[norm(m.group(1))]
                out.append({"id": cid, "co": name, "c": k, "t": rep.strip(), "u": x["u"], "d": x["d"], "s": "DART 공시"})
                break
    return out


def iso_day(s):
    """목록에 적힌 날짜(2026-12-28, 2026.12.28 09:19, 올해 글은 12.28 15:52)를 YYYY-MM-DD 로"""
    m = re.search(r"(20\d\d)[.\-](\d\d)[.\-](\d\d)", s)
    if m:
        return "-".join(m.groups())
    m = re.search(r"(\d\d)[.\-](\d\d)", s)
    today = datetime.now(KST).date().isoformat()
    day = today[:4] + "-" + "-".join(m.groups()) if m else today
    return day if day <= today else str(int(today[:4]) - 1) + day[4:]


def backfill(pages, find, allowed, only=""):
    got = []
    for src, list_url, view_url, pat in LISTS:
        if only and src != only:
            continue
        last = None
        for page in range(1, pages + 1):
            url = list_url.format(page=page)
            if not allowed(url):
                break
            time.sleep(DELAY_SEC)
            try:
                rows = pat.findall(get(url))
            except Exception as e:
                print("FAIL", src, page, str(e)[:60])
                break
            if not rows or rows == last:   # 끝 쪽 뒤로는 같은 쪽을 되풀이하는 곳이 있다
                break
            last = rows
            for no, title, day in rows:
                got.append({"t": text(title), "u": view_url.format(no=no), "d": iso_day(day), "s": src})
            if page % 20 == 0:
                print(src, page, "쪽", rows[-1][2])
    return got


def similar(a, b):
    """제목 두 글자 묶음 겹침 비율. 같은 보도자료를 여러 매체가 실은 것을 하나로 묶는 데 쓴다."""
    g = lambda s: {s[i:i + 2] for i in range(len(s) - 1)}
    x, y = g(re.sub(r"[^가-힣A-Za-z0-9]", "", a)), g(re.sub(r"[^가-힣A-Za-z0-9]", "", b))
    return len(x & y) / max(1, min(len(x), len(y)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", type=int, default=0)
    ap.add_argument("--src", default="", help="--backfill 때 이 매체만")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"items": []}
    cos = companies()
    find = matcher(cos)

    robots = {}

    def allowed(url):
        host = urllib.parse.urlsplit(url)
        base = host.scheme + "://" + host.netloc
        if base not in robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                rp.parse(get(base + "/robots.txt").splitlines())
            except Exception:
                rp.parse([])
            robots[base] = rp
        return robots[base].can_fetch(USER_AGENT, url)

    slot = half_day(datetime.now(KST))
    full = args.force or args.backfill or old.get("slot") != slot
    raw, fails = [], []
    for src, url in (FEEDS if full else []):
        if not allowed(url):
            continue
        time.sleep(DELAY_SEC)
        try:
            raw += rss_items(src, url)
        except Exception as e:
            fails.append(src)
            print("FAIL", src, str(e)[:80])
    if args.backfill:
        raw += backfill(args.backfill, find, allowed, args.src)

    def judge(title):
        hit = find(title)
        rest = title
        for n in sorted({n for c in cos if c[0] in hit for n in c[2]}, key=len, reverse=True):
            rest = re.sub(re.escape(n).replace(r"\ ", r"\s?"), " ", rest, flags=re.I)
        return hit, category(rest)

    new = []
    for x in raw:
        hit, cat = judge(x["t"])
        if not cat:
            continue
        for cid, name in hit.items():
            new.append(dict(x, id=cid, co=name, c=cat))
    # 저장해 둔 글도 지금 기준으로 다시 거른다(공시는 보고서 이름으로 이미 거른 것)
    kept = []
    for x in old["items"]:
        if x["s"] != "DART 공시":
            hit, cat = judge(x["t"])
            if not cat or x["id"] not in hit:
                continue
            x["c"] = cat
        kept.append(x)
    old["items"] = kept
    if allowed(DART_RSS):
        try:
            new += dart_items(cos)
        except Exception as e:
            fails.append("DART")
            print("FAIL DART", str(e)[:80])

    if not full:
        # 구간 사이에는 DART 공시만 본다(최근 50건만 보여 주는 목록이라 자주 봐야 빠지지 않음). 새 공시가 없으면 파일을 그대로 둔다
        have = {(x["id"], x["u"]) for x in old["items"]}
        new = [x for x in new if (x["id"], x["u"]) not in have]
        if not new:
            print("이번 구간에 이미 받음, 새 공시 없음")
            return
    cut = (datetime.now(KST) - timedelta(days=KEEP_DAYS)).date().isoformat()
    valid = {c[0] for c in cos}
    items, seen_u = [], set()
    for x in sorted(old["items"] + new, key=lambda x: (x["d"], x["s"] != "DART 공시")):
        if x["d"] < cut or x["id"] not in valid or (x["id"], x["u"]) in seen_u:
            continue
        # 같은 회사, 3일 안, 제목이 많이 겹치면 먼저 나온 글 하나만
        if any(y["id"] == x["id"] and y["s"] != x["s"] and abs((datetime.fromisoformat(y["d"]) - datetime.fromisoformat(x["d"])).days) <= 3
               and similar(y["t"], x["t"]) >= 0.6 for y in items[-300:]):
            continue
        seen_u.add((x["id"], x["u"]))
        items.append(x)
    items.sort(key=lambda x: x["d"], reverse=True)
    per = {}
    items = [x for x in items if per.setdefault(x["id"], 0) < PER_COMPANY and not per.__setitem__(x["id"], per[x["id"]] + 1)]
    store.write_text(OUT, json.dumps({"checked": datetime.now(KST).isoformat(timespec="minutes") if full else old.get("checked", ""), "slot": slot if full else old.get("slot", ""), "fail": fails if full else old.get("fail", []), "items": items},
                                     ensure_ascii=False, indent=0) + "\n")
    print("회사 소식", len(items), "건, 회사", len(per), "곳, 새로", len([x for x in new if x["d"] >= cut]), "건 확인", ("실패 " + ", ".join(fails)) if fails else "")


if __name__ == "__main__":
    main()
