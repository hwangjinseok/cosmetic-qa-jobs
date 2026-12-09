"""회사 자체 채용 사이트의 품질 공고 수집기.

사람인·잡코리아에 공고를 올리지 않는 회사의 공고를 그 회사 채용 사이트에서 읽어
docs/data/careers.json 에 적는다. collect.py 가 이 파일을 공고 목록에 합친다.

읽기 전에 robots.txt 를 확인하고, 허용된 목록 화면만 읽는다. 로그인이 필요한 화면은 읽지 않는다.

사용:
    python collector/careers.py            지난 수집 뒤 3시간이 지났으면 수집
    python collector/careers.py --force    바로 수집
    python collector/careers.py --only kolmar,ak
"""
import argparse
import json
import re
import time
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timedelta
from html import unescape

from playwright.sync_api import sync_playwright

from collect import (DELAY_SEC, KST, QUALITY_TITLE, USER_AGENT, classify, fetch, launch, load, norm, open_page, save)

EVERY_HOURS = 3
SOURCE = "자사 채용 사이트"
# 화장품 품질이 아닌 소프트웨어·광고 QA 는 받지 않는다
NOT_QUALITY = re.compile(r"QA\s*(Ops\s*)?Engineer|엔지니어|Test|Automation|광고|소프트웨어|게임", re.I)

# kind: greeting(그리팅), ninehire(나인하이어), recruiter(마이다스 리크루터), sf(석세스팩터스)
SITES = [
    {"key": "ap", "company": "amorepacific", "kind": "sf", "base": "https://careers.apgroup.com", "by_name": True},
    {"key": "kolmar", "company": "kolmar", "kind": "recruiter", "base": "https://kolmar.recruiter.co.kr", "by_name": True},
    {"key": "cosmax", "company": "cosmax", "kind": "recruiter", "base": "https://cosmax.recruiter.co.kr", "by_name": True},
    {"key": "cosmecca", "company": "cosmecca", "kind": "recruiter", "base": "https://cosmecca-k.recruiter.co.kr"},
    {"key": "ak", "company": "aekyung", "kind": "greeting", "base": "https://ak.career.greetinghr.com"},
    {"key": "oliveyoung", "company": "oliveyoung", "kind": "greeting", "base": "https://career.oliveyoung.com"},
    {"key": "cnc", "company": "cnc", "kind": "greeting", "base": "https://cnccosmetic.career.greetinghr.com"},
    {"key": "samhwa", "company": "samhwa", "kind": "greeting", "base": "https://samhwa.career.greetinghr.com"},
    {"key": "forcompany", "company": "forcompany", "kind": "greeting", "base": "https://fourcompany.career.greetinghr.com"},
    {"key": "dalba", "company": "dalba", "kind": "greeting", "base": "https://dalba.career.greetinghr.com"},
    {"key": "megacos", "company": "megacos", "kind": "ninehire", "base": "https://megacos.ninehire.site", "list": "/recruit"},
    {"key": "goodai", "company": "goodai", "kind": "ninehire", "base": "https://goodaiglobal.ninehire.site", "list": "/recruit"},
    {"key": "celimax", "company": "absolvelab", "kind": "ninehire", "base": "https://celimax.ninehire.site", "list": "/apply"},
    {"key": "oliveinter", "company": "oliveintl", "kind": "ninehire", "base": "https://oliveinter.ninehire.site", "list": "/"},
    {"key": "cosrx", "company": "cosrx", "kind": "ninehire", "base": "https://career.cosrx.com", "list": "/recruit"},
    {"key": "irisbright", "company": "irisbright", "kind": "ninehire", "base": "https://career.irisbright.co.kr", "list": "/career"},
]

SIDO = {"서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천", "광주광역시": "광주",
        "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종", "경기도": "경기", "강원특별자치도": "강원",
        "강원도": "강원", "충청북도": "충북", "충청남도": "충남", "전북특별자치도": "전북", "전라북도": "전북",
        "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주"}
SHORT = set(SIDO.values())
NEXT_DATA = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)


def region_of(address):
    """'대한민국 서울특별시 마포구 양화로 188' -> ('서울 마포구', '서울')"""
    words = re.sub(r"^대한민국\s*", "", address or "").replace(",", " ").split()
    if not words:
        return "", ""
    sido = SIDO.get(words[0]) or (words[0] if words[0] in SHORT else "")
    if not sido:
        return "", ""
    rest = [w for w in words[1:3] if re.search(r"[시군구]$", w)]
    return " ".join([sido] + rest), sido


def kst(iso):
    """'2026-12-09T14:59:59.000Z' -> (날짜, 시:분). 한국 시간으로 바꾼다."""
    if not iso:
        return None, None
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(KST)
    return t.date().isoformat(), t.strftime("%H:%M")


def career_text(kind, low=None, high=None):
    if kind == "new":
        return "신입"
    if kind == "any":
        return "경력무관"
    if kind == "exp":
        if low and high:
            return f"경력 {low}~{high}년"
        if low:
            return f"경력{low}년↑"
        return "경력"
    return ""


def record(site, company, jid, title, url, career="", employment="", region="", sido="", deadline=None, clock=None, posted=None):
    return {
        "id": f"career-{site['key']}-{jid}",
        "source": SOURCE,
        "site": site["key"],
        "company_id": company["id"],
        "company": company["name"],
        "registered": True,
        "title": title.strip(),
        "job": classify(title),
        "entry": ("신입" in career) or ("경력무관" in career),
        "career": career,
        "education": "",
        "employment": employment,
        "region": region,
        "sido": sido,
        "deadline": deadline,
        "deadline_text": "" if deadline else "채용 시 마감",
        "deadline_time": clock if deadline else None,
        "deadline_time_for": deadline,
        "posted": posted,
        "url": url,
    }


class Robots:
    """사이트마다 robots.txt 를 한 번 받아 두고, 읽어도 되는 주소인지 답한다."""

    def __init__(self):
        self.cache = {}

    def allowed(self, url):
        p = urllib.parse.urlsplit(url)
        root = f"{p.scheme}://{p.netloc}"
        if root not in self.cache:
            rp = None
            try:
                req = urllib.request.Request(root + "/robots.txt", headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=20) as f:
                    text = f.read().decode("utf-8", "replace")
                if "<html" not in text[:500].lower():   # robots.txt 자리에 화면이 오는 곳은 정해 둔 규칙이 없는 곳
                    rp = urllib.robotparser.RobotFileParser()
                    rp.parse(text.splitlines())
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    self.cache[root] = False
                    return False
            time.sleep(DELAY_SEC)
            self.cache[root] = rp
        rp = self.cache[root]
        if rp is False:
            return False
        return True if rp is None else rp.can_fetch(USER_AGENT, url)


def next_data(page, url):
    resp = fetch(page, url)
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    m = NEXT_DATA.search(page.content())
    if not m:
        raise RuntimeError("목록이 들어 있지 않은 화면")
    return json.loads(m.group(1))


def greeting(page, site, pick):
    data = next_data(page, site["base"] + "/")
    openings = None
    for q in data["props"]["pageProps"].get("dehydratedState", {}).get("queries", []):
        if q.get("queryKey") == ["openings"]:
            openings = q["state"].get("data") or []
    if openings is None:
        raise RuntimeError("공고 목록을 찾지 못함")
    out = []
    for o in openings:
        company = pick(o.get("title", ""))
        if not company:
            continue
        pos = ((o.get("openingJobPosition") or {}).get("openingJobPositions") or [{}])[0]
        c = pos.get("jobPositionCareer") or {}
        career = {"NEW_COMER": career_text("new"), "NOT_MATTER": career_text("any"),
                  "EXPERIENCED": career_text("exp", c.get("careerFrom"), c.get("careerTo"))}.get(c.get("careerType"), "")
        emp = {"FULL_TIME_WORKER": "정규직", "CONTRACT_WORKER": "계약직", "INTERN_WORKER": "인턴"}.get(
            (pos.get("jobPositionEmployment") or {}).get("employmentType"), "")
        region, sido = region_of((pos.get("workspacePlace") or {}).get("place"))
        day, clock = kst(o.get("dueDate"))
        out.append(record(site, company, o["openingId"], o["title"], f"{site['base']}/ko/o/{o['openingId']}",
                          career, emp, region, sido, day, clock, kst(o.get("openDate"))[0]))
    return out, len(openings), len(openings)


def ninehire(page, site, pick):
    data = next_data(page, site["base"] + site["list"])
    fallback = data["props"]["pageProps"].get("jobPostingsFallback") or {}
    if not fallback:
        raise RuntimeError("공고 목록을 찾지 못함")
    out, total, got = [], 0, 0
    for block in fallback.values():
        results = block.get("results") or []
        total, got = max(total, block.get("count") or 0), max(got, len(results))
        for r in results:
            if r.get("status") != "in_progress":
                continue
            title = r.get("externalTitle") or r.get("title") or ""
            company = pick(title)
            if not company or any(x["id"].endswith("-" + r["addressKey"]) for x in out):
                continue
            c = r.get("career") or {}
            rng = c.get("range") or {}
            kind = {"experienced": "exp", "irrelevant": "any"}.get(c.get("type"), "new" if "new" in str(c.get("type")) else "")
            career = career_text(kind, rng.get("over") or None, rng.get("below") or None)
            emp = "·".join({"full_time": "정규직", "contractor": "계약직", "intern": "인턴"}.get(e, "") for e in r.get("employmentType") or [])
            region, sido = region_of(((r.get("jobLocations") or [{}])[0]).get("addressName"))
            day, clock = kst(r.get("endAt"))
            out.append(record(site, company, r["addressKey"], title, f"{site['base']}/job_posting/{r['addressKey']}",
                              career, emp.strip("·"), region, sido, day, clock, kst((r.get("reception") or {}).get("startAt") or r.get("createdAt"))[0]))
    return out, total, got


def text_of(fragment):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def successfactors(page, site, pick, robots):
    out, seen, rows, starts, done = [], set(), 0, [0], set()
    while starts and len(done) < 6:
        start = starts.pop(0)
        done.add(start)
        url = f"{site['base']}/search/?q=&startrow={start}"
        if not robots.allowed(url):
            raise RuntimeError("robots.txt 가 막은 주소")
        resp = fetch(page, url)
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        html = page.content()
        for block in re.split(r'(?=<div class="row job job-row)', html)[1:]:
            a = re.search(r'<a class="jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', block, re.S)
            if not a:
                continue
            href, title = unescape(a.group(1)), text_of(a.group(2))
            jid = re.search(r"/(\d+)/?$", href)
            if not jid or jid.group(1) in seen:
                continue
            seen.add(jid.group(1))
            rows += 1
            desk = text_of(re.split(r"sub-section-(?:tablet|mobile)", block)[0])
            m = re.search(r"회사\s*(.*?)\s*지역\s*(.*?)\s*근무 유형\s*(.*?)\s*공고 마감일\s*(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})", desk)
            company = pick(title, m.group(1) if m else "")
            if not company:
                continue
            place = re.sub(r",\s*KR$", "", m.group(2)).strip() if m else ""
            day = f"{m.group(4)}-{int(m.group(5)):02d}-{int(m.group(6)):02d}" if m else None
            lead = re.match(r"\[(신입|경력|인턴)[^\]]*\]", title)
            career = {"신입": "신입", "경력": "경력", "인턴": "신입"}.get(lead.group(1), "") if lead else ""
            out.append(record(site, company, jid.group(1), title, site["base"] + urllib.parse.quote(href, safe="/%&;="),
                              career, m.group(3).strip() if m else "", place, place if place in SHORT else "", day))
        for s in re.findall(r"startrow=(\d+)", html):
            if int(s) not in done and int(s) not in starts:
                starts.append(int(s))
        time.sleep(DELAY_SEC)
    return out, rows, rows


RC_ITEM = 'main li > a[href*="/career/jobs/"]'
RC_READ = "els => els.map(a => ({href: a.getAttribute('href'), text: a.innerText}))"


def recruiter(browser, site, pick, robots, today):
    """목록을 화면이 그린 뒤에야 볼 수 있어, 이 사이트만 스크립트를 켜고 읽는다. 접수중인 공고만 고른다."""
    api = "https://api-recruiter.recruiter.co.kr/position/v1/jobflex"
    if not robots.allowed(api):
        raise RuntimeError("robots.txt 가 막은 주소")
    ctx = browser.new_context(locale="ko-KR", user_agent=USER_AGENT)

    def route(r):
        host = urllib.parse.urlsplit(r.request.url).netloc
        if not host.endswith("recruiter.co.kr") or r.request.resource_type in ("image", "font", "media"):
            return r.abort()
        return r.continue_()

    ctx.route("**/*", route)
    page = ctx.new_page()
    try:
        resp = page.goto(site["base"] + "/career/home", wait_until="domcontentloaded", timeout=30000)
        if resp is None or resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
        page.wait_for_selector('a[href^="/career/"]', timeout=25000, state="attached")
        links = page.eval_on_selector_all('a[href^="/career/"]', "els => els.map(a => ({href: a.getAttribute('href'), text: a.textContent.trim()}))")
        path = next((l["href"] for l in links if re.fullmatch(r"채용\s*공고", l["text"]) and re.fullmatch(r"/career/[\w-]+", l["href"])), None)
        if not path:
            raise RuntimeError("채용공고 목록 주소를 찾지 못함")
        if not robots.allowed(site["base"] + path):
            raise RuntimeError("robots.txt 가 막은 주소")
        time.sleep(DELAY_SEC)
        resp = page.goto(site["base"] + path, wait_until="domcontentloaded", timeout=30000)
        if resp is None or resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
        try:
            page.wait_for_selector(RC_ITEM, timeout=20000)
        except Exception:
            pass   # 접수 중인 공고가 하나도 없는 날
        # 접수상태를 고르는 칸이 있는 사이트는 접수중만 고른다. 없는 사이트는 진행 중인 공고만 보여 준다
        # 고르지 못하면 보이는 공고를 그대로 읽고, 아래에서 접수마감·접수전인 것을 뺀다
        time.sleep(3)
        try:
            page.get_by_text("접수상태", exact=True).first.click(timeout=6000)
            page.locator("button", has_text=re.compile(r"^\s*접수중\s*$")).first.click(timeout=6000)
            time.sleep(3)
        except Exception:
            page.keyboard.press("Escape")
        out, rows, pageno = [], 0, 1
        while True:
            items = page.eval_on_selector_all(RC_ITEM, RC_READ)
            for it in items:
                lines = [x.strip() for x in it["text"].splitlines() if x.strip()]
                jid = re.search(r"/career/jobs/(\d+)", it["href"] or "")
                if not jid or not lines or "접수마감" in lines or "접수전" in lines:
                    continue
                rows += 1
                named = [x for x in lines if x.startswith("[")]
                title = named[0] if named else max(lines, key=len)
                lead = re.match(r"\s*\[([^\]]+)\]", title)
                company = pick(title, lead.group(1) if lead else None)
                if not company or any(x["id"].endswith("-" + jid.group(1)) for x in out):
                    continue
                joined = " ".join(lines)
                end = re.search(r"~\s*(\d{4})\.(\d{2})\.(\d{2})(?:\s+(\d{2}:\d{2}))?", joined)
                begin = re.search(r"(\d{4})\.(\d{2})\.(\d{2})\s*~", joined)
                career = next((x for x in lines if re.fullmatch(r"신입|경력|신입/경력|경력\s*무관", x)), "")
                out.append(record(site, company, jid.group(1), title, site["base"] + "/career/jobs/" + jid.group(1),
                                  career.replace("/", "·").replace(" ", ""), "", "", "",
                                  "-".join(end.groups()[:3]) if end else None, end.group(4) if end else None,
                                  "-".join(begin.groups()) if begin else None))
            pageno += 1
            nxt = page.locator(f'li[aria-label="{pageno}페이지"]')
            if pageno > 10 or nxt.count() == 0:
                break
            time.sleep(DELAY_SEC)
            nxt.first.click()
            page.wait_for_selector(f'li[aria-label="{pageno}페이지"][aria-current="page"]', timeout=15000)
            time.sleep(2)
        return out, rows, rows
    finally:
        ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--only", default="")
    args = ap.parse_args()

    now = datetime.now(KST)
    stamp = now.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    prev = load("careers.json", {})
    if not args.force and not args.only and prev.get("at"):
        if now - datetime.fromisoformat(prev["at"]) < timedelta(hours=EVERY_HOURS):
            print("지난 수집 뒤 3시간이 지나지 않아 건너뜀")
            return

    companies = {c["id"]: c for c in load("companies.json", [])}
    by_alias = {}
    for c in companies.values():
        for a in c["aliases"]:
            by_alias[norm(a)] = c
    only = {k for k in args.only.split(",") if k}
    prev_posts = {}
    for p in prev.get("postings", []):
        prev_posts.setdefault(p["site"], []).append(p)
    prev_sites = {s["key"]: s for s in prev.get("sites", [])}

    robots = Robots()
    postings, sites = [], []
    with sync_playwright() as p:
        browser = launch(p)
        page = open_page(browser)
        for site in SITES:
            if site["company"] not in companies:
                continue
            if only and site["key"] not in only:
                postings += prev_posts.get(site["key"], [])
                if site["key"] in prev_sites:
                    sites.append(prev_sites[site["key"]])
                continue
            home = companies[site["company"]]

            def pick(title, name=None, home=home, site=site):
                """품질 공고이고 회사 탭에 있는 회사의 것이면 그 회사를 돌려준다."""
                if not QUALITY_TITLE.search(title) or NOT_QUALITY.search(title):
                    return None
                if name and site.get("by_name"):
                    return by_alias.get(norm(name))
                return home

            ok, err, found, total, got = True, "", [], 0, 0
            try:
                first = site["base"] + site.get("list", "/")
                if not robots.allowed(first):
                    raise RuntimeError("robots.txt 가 막은 주소")
                if site["kind"] == "greeting":
                    found, total, got = greeting(page, site, pick)
                elif site["kind"] == "ninehire":
                    found, total, got = ninehire(page, site, pick)
                elif site["kind"] == "sf":
                    found, total, got = successfactors(page, site, pick, robots)
                else:
                    found, total, got = recruiter(browser, site, pick, robots, now.date())
            except Exception as e:
                ok, err = False, str(e).splitlines()[0][:120]
                found = prev_posts.get(site["key"], [])   # 이번에 못 읽은 곳은 지난 결과를 그대로 둔다
            postings += found
            sites.append({"key": site["key"], "company_id": home["id"], "name": home["name"], "url": site["base"],
                          "ok": ok, "found": len(found), "total": total, "read": got, "error": err, "at": stamp})
            print(("OK  " if ok else "FAIL"), home["name"], f"품질 {len(found)}건 / 읽은 공고 {got}건 / 전체 {total}건", err, flush=True)
            time.sleep(DELAY_SEC)
        browser.close()

    save("careers.json", {"at": stamp, "sites": sites, "postings": postings})
    print(f"자사 채용 사이트 {sum(1 for s in sites if s['ok'])}/{len(sites)}곳, 품질 공고 {len(postings)}건")


if __name__ == "__main__":
    main()
