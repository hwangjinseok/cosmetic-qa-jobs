"""화장품 품질 공고 수집기.

docs/data/companies.json 에 등록된 회사의 사람인 공고를 확인해
docs/data/postings.json 과 docs/data/status.json 을 갱신한다.

사용:
    python collector/collect.py              전체 수집
    python collector/collect.py --limit 3    앞의 3개 회사만(시험용)
    python collector/collect.py --no-discovery   새 회사 찾기 생략
"""
import argparse
import hashlib
import json
import re
import sys
import time
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "docs" / "data"
KST = timezone(timedelta(hours=9))

# 수집기 이름을 밝히고 접속한다. 일반 브라우저로 위장하지 않는다.
USER_AGENT = "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)"
SEARCH_URL = "https://www.saramin.co.kr/zf_user/search/recruit?searchword={kw}&recruitPageCount=40"
VIEW_URL = "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx={idx}"
COMPANY_URL = "https://www.saramin.co.kr/zf_user/company-info/view?csn={csn}"
MAX_NEW_COMPANIES = 60   # 한 번에 새로 확인하는 회사 수 상한
AGENCY = re.compile(r"헤드헌팅|인재|파견|아웃소싱|인력|서치펌|채용대행")
DELAY_SEC = 2.5

COMPANY_KEYWORDS = ["{name} 품질", "{name} QA"]
DISCOVERY_KEYWORDS = ["화장품 품질보증", "화장품 QA"]

QUALITY_TITLE = re.compile(r"품질|QA|QC|Q\.A|Q\.C|검사원|완제품검사|GMP", re.I)
COSMETIC = re.compile(r"화장품|코스메틱|뷰티|cosmetic", re.I)

EXTRACT_JS = """els => els.map(e => ({
  title: (e.querySelector('.job_tit a')?.innerText || '').trim(),
  corp: (e.querySelector('.corp_name a')?.innerText || '').trim(),
  corp_href: e.querySelector('.corp_name a')?.getAttribute('href') || '',
  date: (e.querySelector('.job_date .date')?.innerText || '').trim(),
  cond: [...e.querySelectorAll('.job_condition > span')].map(s => s.innerText.trim()),
  sector: (e.querySelector('.job_sector')?.innerText || '').trim(),
  idx: e.getAttribute('value') || ''
}))"""


COMPANY_JS = r"""() => {
  const items = [...document.querySelectorAll('.company_summary_item')].map(e => (e.textContent || '').replace(/\s+/g, ' ').trim());
  const dl = {};
  document.querySelectorAll('dl dt').forEach(dt => {
    const dd = dt.nextElementSibling;
    if (dd) dl[dt.textContent.trim()] = (dd.textContent || '').replace(/\s+/g, ' ').trim();
  });
  return {form: items.find(t => t.includes('기업형태')) || '', industry: dl['업종'] || '', address: dl['주소'] || ''};
}"""


READY_JS = r"""() => {
  if (document.querySelector('.item_recruit')) return true;
  const t = document.body ? document.body.innerText : '';
  if (/검색결과가 없습니다|검색 결과가 없습니다/.test(t)) return true;
  return document.readyState === 'complete';
}"""


COMPANY_READY_JS = r"""() => {
  if (document.querySelector('.item_corp, .company_summary_item')) return true;
  const t = document.body ? document.body.innerText : '';
  if (/검색결과가 없습니다|검색 결과가 없습니다/.test(t)) return true;
  return document.readyState === 'complete';
}"""


def csn_of(item):
    m = re.search(r"csn=([^&]+)", item.get("corp_href", ""))
    return urllib.parse.unquote(m.group(1)) if m else ""


def auto_id(csn):
    return "s-" + hashlib.md5(csn.encode()).hexdigest()[:10]


def group_of(form):
    if "대기업" in form:
        return "대기업"
    if "중견기업" in form:
        return "중견기업"
    if re.search(r"중소기업|스타트업|벤처", form):
        return "중소기업"
    return "기타"


def fetch_company(page, csn, name):
    resp = page.goto(COMPANY_URL.format(csn=urllib.parse.quote(csn)), wait_until="commit", timeout=30000)
    if resp is None or resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
    page.wait_for_function(COMPANY_READY_JS, timeout=30000)
    page.wait_for_timeout(300)
    info = page.evaluate(COMPANY_JS)
    address = re.sub(r"\s*지도보기.*$", "", info["address"]).strip()
    return {
        "id": auto_id(csn),
        "name": name,
        "group": group_of(info["form"]),
        "type": "",
        "business": info["industry"],
        "site": " ".join(address.split(" ")[:2]),
        "hiring": "",
        "process": "",
        "career_url": "",
        "saramin_url": COMPANY_URL.format(csn=urllib.parse.quote(csn)),
        "agency": bool(AGENCY.search(info["industry"])),
        "auto": True,
    }


def norm(name):
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|\s", "", name).lower()


def classify(title):
    """제목에 적힌 말 그대로 나눈다. 품질보증, QA 는 QA. 품질관리, QC, 검사는 QC. 둘 다 적혀 있으면 QA/QC."""
    t = re.sub(r"\s", "", title).upper()
    both = bool(re.search(r"QAC|QA/C", t))
    qa = both or bool(re.search(r"품질보증|QA|Q\.A", t))
    qc = both or bool(re.search(r"품질관리|QC|Q\.C|품질검사|검사원|입고검사|완제품검사|미생물", t))
    if qa and qc:
        return "QA/QC"
    if qa:
        return "QA"
    if qc:
        return "QC"
    return "품질"


def parse_deadline(text, today):
    if "오늘" in text:
        return today
    if "내일" in text:
        return today + timedelta(days=1)
    m = re.search(r"(\d{1,2})/(\d{1,2})", text)
    if not m:
        return None  # 채용시, 상시
    month, day = int(m.group(1)), int(m.group(2))
    try:
        d = date(today.year, month, day)
    except ValueError:
        return None
    if d < today - timedelta(days=60):
        d = date(today.year + 1, month, day)
    return d


def parse_posted(sector):
    m = re.search(r"(?:등록일|수정일)\s*(\d{2})/(\d{2})/(\d{2})", sector)
    if not m:
        return None
    return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}"


def to_record(item, company, today):
    cond = item["cond"] + ["", "", "", ""]
    region, career, education, employment = cond[0], cond[1], cond[2], cond[3]
    deadline = parse_deadline(item["date"], today)
    return {
        "id": "saramin-" + item["idx"],
        "source": "사람인",
        "company_id": company["id"] if company else (auto_id(csn_of(item)) if csn_of(item) else None),
        "company": company["name"] if company else re.sub(r"\(주\)|㈜|주식회사", "", item["corp"]).strip(),
        "registered": bool(company),
        "title": item["title"],
        "job": classify(item["title"]),
        "entry": ("신입" in career) or ("경력무관" in career),
        "career": career,
        "education": education,
        "employment": employment,
        "region": region,
        "sido": re.sub(r"전체|,", "", region.split(" ")[0]) if region else "",
        "deadline": deadline.isoformat() if deadline else None,
        "deadline_text": item["date"],
        "posted": parse_posted(item["sector"]),
        "url": VIEW_URL.format(idx=item["idx"]),
    }


def search(page, keyword):
    url = SEARCH_URL.format(kw=urllib.parse.quote(keyword))
    resp = page.goto(url, wait_until="commit", timeout=30000)
    if resp is None or resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
    # 공고 목록(또는 결과 없음 문구)이 나타나면 바로 읽는다. 광고, 통계 스크립트까지 다 뜨기를 기다리지 않는다
    page.wait_for_function(READY_JS, timeout=30000)
    page.wait_for_timeout(500)
    title = page.title()
    if "사람인" not in title:
        raise RuntimeError(f"예상과 다른 페이지: {title[:40]}")
    items = page.eval_on_selector_all(".item_recruit", EXTRACT_JS)
    return [i for i in items if i["idx"] and i["title"]]


def launch(p):
    try:
        return p.chromium.launch(headless=True)
    except Exception:
        return p.chromium.launch(channel="chrome", headless=True)


def load(name, default):
    path = DATA / name
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def save(name, obj):
    (DATA / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


WATCHED = ["title", "deadline", "career", "education", "employment", "region"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--no-discovery", action="store_true")
    ap.add_argument("--discovery-only", action="store_true")
    args = ap.parse_args()

    now = datetime.now(KST)
    today = now.date()
    stamp = now.strftime("%Y-%m-%dT%H:%M:%S+09:00")

    companies = load("companies.json", [])
    if args.limit:
        companies = companies[: args.limit]
    if args.discovery_only:
        companies = []
    auto = load("companies_auto.json", [])
    auto_ids = {c["id"] for c in auto}
    pending = {}          # 새로 본 회사: id -> (csn, 이름)
    by_alias = {}
    for c in load("companies.json", []):
        for a in c["aliases"]:
            by_alias[norm(a)] = c

    info = load("company_info.json", {})   # enrich.py 가 채운 회사별 기업정보(사람인 회사 번호 포함)
    old = {p["id"]: p for p in load("postings.json", [])}
    found = {}            # id -> record
    checked_ok = set()    # 이번에 확인에 성공한 company_id
    discovery_ok = False
    sources = []

    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_context(locale="ko-KR", user_agent=USER_AGENT).new_page()

        streak, blocked = 0, False
        for c in companies:
            ok, count, err = True, 0, ""
            for tmpl in COMPANY_KEYWORDS:
                kw = tmpl.format(name=c["name"])
                try:
                    for item in search(page, kw):
                        if (by_alias.get(norm(item["corp"])) or {}).get("id") != c["id"]:
                            continue
                        # 이름만 같은 다른 회사의 공고는 받지 않는다
                        want = info.get(c["id"], {}).get("csn")
                        if want and csn_of(item) and csn_of(item) != want:
                            continue
                        if not QUALITY_TITLE.search(item["title"]):
                            continue
                        rec = to_record(item, c, today)
                        if rec["id"] not in found:
                            count += 1
                        found[rec["id"]] = rec
                except Exception as e:  # 한 회사가 실패해도 나머지는 계속한다
                    ok, err = False, str(e).splitlines()[0][:120]
                time.sleep(DELAY_SEC)
            if ok:
                checked_ok.add(c["id"])
            streak = 0 if ok else streak + 1
            sources.append({"company_id": c["id"], "name": c["name"], "ok": ok, "found": count, "error": err})
            print(("OK  " if ok else "FAIL"), c["name"], count, err, flush=True)
            if streak >= 3:   # 사람인에 접속이 안 되는 상태면 더 두드리지 않는다
                blocked = True
                print("연속 실패로 수집 중단", flush=True)
                break

        if not args.no_discovery and not blocked:
            discovery_ok = True
            dcount = 0
            for kw in DISCOVERY_KEYWORDS:
                try:
                    for item in search(page, kw):
                        if not QUALITY_TITLE.search(item["title"]):
                            continue
                        if not COSMETIC.search(item["title"] + " " + item["sector"] + " " + item["corp"]):
                            continue
                        c = by_alias.get(norm(item["corp"]))
                        want = info.get(c["id"], {}).get("csn") if c else ""
                        if want and csn_of(item) and csn_of(item) != want:
                            c = None
                        rec = to_record(item, c, today)
                        if not c and rec["company_id"] and rec["company_id"] not in auto_ids:
                            pending[rec["company_id"]] = (csn_of(item), rec["company"])
                        if rec["id"] not in found:
                            dcount += 1
                            found[rec["id"]] = rec
                except Exception as e:
                    discovery_ok = False
                    print("FAIL 새 회사 찾기", kw, str(e).splitlines()[0][:120])
                time.sleep(DELAY_SEC)
            sources.append({"company_id": None, "name": "새 회사 찾기(화장품 품질보증, 화장품 QA)", "ok": discovery_ok, "found": dcount, "error": ""})
            print(("OK  " if discovery_ok else "FAIL"), "새 회사 찾기", dcount)

        # 새로 본 회사의 기업 규모와 업종을 한 번만 확인해 둔다
        added = 0
        for cid, (csn, name) in list(pending.items())[:MAX_NEW_COMPANIES]:
            try:
                auto.append(fetch_company(page, csn, name))
                auto_ids.add(cid)
                added += 1
            except Exception as e:
                msg = str(e).splitlines()[0][:100]
                if "404" in msg:
                    # 기업정보 페이지가 없는 회사: 이름만 넣어 두고 다시 확인하지 않는다
                    auto.append({"id": cid, "name": name, "group": "기타", "type": "", "business": "", "site": "",
                                 "hiring": "", "process": "", "career_url": "", "saramin_url": "", "agency": False, "auto": True})
                    auto_ids.add(cid)
                    added += 1
                else:
                    print("FAIL 회사 정보", name, msg)
            time.sleep(DELAY_SEC)
        if pending:
            sources.append({"company_id": None, "name": "새 회사 정보 확인", "ok": added == min(len(pending), MAX_NEW_COMPANIES), "found": added, "error": ""})
            print("새 회사", added, "/", len(pending))
        browser.close()

    auto.sort(key=lambda c: c["name"])
    save("companies_auto.json", auto)

    any_ok = bool(checked_ok) or discovery_ok
    result = {}

    # 1. 이번에 보인 공고: 새로 넣거나 고친다
    for pid, rec in found.items():
        prev = old.get(pid)
        if prev is None:
            # 첫 수집 때는 이미 올라와 있던 공고이므로 등록일을 발견일로 쓴다
            first = stamp if old or not rec["posted"] else rec["posted"] + "T00:00:00+09:00"
            rec.update({"status": "open", "first_seen": first, "last_seen": stamp, "closed_at": None,
                        "changed_at": None, "changes": [], "miss": 0})
        else:
            changes = list(prev.get("changes", []))
            changed_at = prev.get("changed_at")
            for f in WATCHED:
                if prev.get(f) != rec.get(f):
                    changes.append({"at": stamp, "field": f, "from": prev.get(f), "to": rec.get(f)})
                    changed_at = stamp
            if not rec["registered"] and prev.get("registered"):
                rec["company_id"], rec["company"], rec["registered"] = prev["company_id"], prev["company"], True
            rec.update({"status": "open", "first_seen": prev["first_seen"], "last_seen": stamp, "closed_at": None,
                        "changed_at": changed_at, "changes": changes[-10:], "miss": 0})
        result[pid] = rec

    # 2. 이번에 안 보인 공고: 확인에 성공한 출처의 것만 마감 여부를 판단한다
    for pid, prev in old.items():
        if pid in result or pid.startswith("manual-"):
            continue
        rec = dict(prev)
        if rec["status"] == "open":
            if rec["registered"]:
                verified = rec["company_id"] in checked_ok
                if verified:
                    rec["miss"] = rec.get("miss", 0) + 1
                    if rec["miss"] >= 2:
                        rec["status"], rec["closed_at"] = "closed", stamp
            else:
                last = datetime.fromisoformat(rec["last_seen"])
                if discovery_ok and not rec.get("deadline") and now - last > timedelta(days=7):
                    rec["status"], rec["closed_at"] = "closed", stamp
        result[pid] = rec

    # 3. 직접 넣은 공고
    for m in load("manual.json", []):
        rec = dict(m)
        prev = old.get(rec["id"], {})
        rec.setdefault("source", "자사 채용 사이트")
        rec.setdefault("registered", True)
        rec.setdefault("job", classify(rec["title"]))
        rec.update({"status": "open", "first_seen": prev.get("first_seen", stamp), "last_seen": stamp,
                    "closed_at": None, "changed_at": None, "changes": [], "miss": 0})
        result[rec["id"]] = rec

    # 분류는 매번 제목으로 다시 매긴다
    for rec in result.values():
        if rec.get("source") == "사람인":
            rec["job"] = classify(rec["title"])

    # 손으로 고친 값(overrides.json)을 덮어쓴다
    for pid, fields in load("overrides.json", {}).items():
        if pid in result:
            result[pid].update(fields)

    # 4. 마감일이 지난 공고는 마감
    for rec in result.values():
        if rec["status"] == "open" and rec.get("deadline") and rec["deadline"] < today.isoformat():
            rec["status"], rec["closed_at"] = "closed", rec["deadline"]

    postings = sorted(result.values(), key=lambda r: r["id"])
    if any_ok or not old:
        save("postings.json", postings)

    failures = [s for s in sources if not s["ok"]]
    save("status.json", {
        "last_run": stamp,
        "ok": any_ok,
        "open": sum(1 for r in postings if r["status"] == "open"),
        "closed": sum(1 for r in postings if r["status"] == "closed"),
        "new": sum(1 for r in postings if r["id"] not in old),
        "sources": sources,
        "failures": len(failures),
    })
    print(f"접수 중 {sum(1 for r in postings if r['status'] == 'open')}건, 실패 {len(failures)}곳")
    if not any_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
