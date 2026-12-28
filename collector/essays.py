"""회사별 자기소개서 문항을 잡코리아 합격자소서와 링커리어 합격 자소서에서 받아 docs/data/essays.json 에 저장한다.

- 받는 것은 회사, 연도·반기, 채용 구분, 직무, 문항과 글자 수 제한뿐이다. 답변과 합격자 정보는 저장하지 않는다.
- robots.txt 가 허용하는 주소만, 로그인 없이 받는다. 허용되지 않으면 아무것도 받지 않고 끝낸다.
- 대상은 회사 목록의 모든 화장품 회사(scope.json 에 적힌, 화장품이 주업이 아닌 회사는 뺀다). 회사마다 30일에 한 번 다시 확인한다.
- 2020년 이후 자기소개서만 받는다(--since).
- 요청이 한 번이라도 막히면(403, 429) 다시 시도하지 않고 그 자리에서 멈춘다.
- 그 밖의 까닭으로 한 회사를 받지 못하면 그 회사는 며칠 뒤로 미루고 다음 회사로 넘어간다(한 회사 때문에 뒤의 회사가 계속 밀리지 않게).
  연달아 두 곳을 받지 못하면 멈춘다.
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import date, datetime, timedelta, timezone
from html import unescape
from pathlib import Path

import side
import store

DATA = side.DATA
KST = timezone(timedelta(hours=9))
USER_AGENT = side.USER_AGENT
HOST = "https://www.jobkorea.co.kr"
LIST_URL = HOST + "/starter/PassAssay?schTxt={q}&Page={page}"
VIEW_URL = HOST + "/starter/PassAssay/View/{id}"
DELAY_SEC = 2.5
RECHECK_DAYS = 30
RETRY_DAYS = 3     # 받다가 실패한 회사를 다시 받아 보기까지 두는 날 수
STOP_AFTER = 2     # 연달아 이만큼 실패하면 멈춘다
MAX_PAGES = 2
MAX_NEW = 14
LK_HOST = "https://linkareer.com"
LK_LIST = LK_HOST + "/cover-letter/search?organizationName={q}&page={page}&sort=PASSED_AT&tab=all"
LK_VIEW = LK_HOST + "/cover-letter/{id}"
NEXT = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
Q_HEAD = re.compile(r"^\s*(?:\[?\s*(?:문항|질문|항목)?\s*\d{1,2}\s*\]?\s*[.)\]:]|Q\s*\d{1,2}\s*[.):]?|[①-⑩]|\[[^\]]{2,30}\])\s*")
Q_LIMIT = re.compile(r"[\[(]?\s*(?:최대|최소|공백\s*포함)?\s*(\d{1,2},\d{3}|\d{3,4})\s*(?:자|byte)\s*(?:이내|내외|이상|이하)?[^)\]]{0,12}[\])]?\s*$", re.I)
# 글자 수를 떼고 남은 여는 괄호: '(최대 1,' '(최소 500자,' '(~' '(필수입력사항 최대'
Q_CUT = re.compile(r"\s*[\[(（](?:\s|최대|최소|공백\s*포함|필수\s*입력\s*사항|필수|한글|[~,]|\d{1,2},\d{3}\s*(?:자|byte)?|(?!20[0-4]\d(?!\d)(?:\s*[^\s자b]|$))\d{3,4}\s*(?:자|byte)?(?:\s*(?:이상|이내))?|(\d{1,2}),(?=\s*$))+[)\]）]?\s*$", re.I)
Q_TITLE = re.compile(r"^\[[^\[\]]*\]$")   # 줄 전체가 대괄호인 것은 문항이 아니라 합격자가 답변에 붙인 소제목
Q_ASK = re.compile(r"주세요|주십시오|주시오|하시오|하세요|바랍니다|바람|기술|서술|작성|무엇|\?|말씀|소개|설명")
BIG = ("대기업", "중견기업")


def norm(name):
    name = re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사", "", name or "")
    return re.sub(r"[\s·.,&()\-]", "", name).lower()


def text(html):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "ko"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def dropped():
    """scope.json 의 화장품이 주업이 아닌 회사. (id 집합, 이름 집합)"""
    d = load("scope.json", {}).get("drop", {})
    return set(d), {norm(n) for n in d.values()}


def targets(essays=None):
    """(id, 이름, 다른 이름들) 목록. 이미 문항이 있는 회사, 직접 정리한 회사, 대기업·중견기업, 나머지 화장품 회사 순서."""
    info = load("company_info.json", {})
    drop_ids, drop_names = dropped()
    out, seen = [], set()
    for c in load("companies.json", []):
        if c["id"] in drop_ids or norm(c["name"]) in drop_names:
            continue
        out.append((c["id"], c["name"], c.get("aliases") or []))
        seen |= {norm(n) for n in [c["name"]] + (c.get("aliases") or [])}
    rest = []
    for fname in ("companies_auto.json", "companies_gmp.json", "companies_kcia.json"):
        for c in load(fname, []):
            if c.get("agency") or c.get("not_cosmetic") or c["id"] in drop_ids:
                continue
            group = c.get("group") or (info.get(c["id"]) or {}).get("group")
            name = re.sub(r"\(주\)|㈜|주식회사", "", c["name"]).strip()
            if norm(name) in seen or norm(name) in drop_names:
                continue
            seen.add(norm(name))
            (out if group in BIG else rest).append((c["id"], name, []))
    out += rest
    has = {k for k, v in ((essays or {}).get("companies") or {}).items() if any(x.get("qs") for x in v.get("items", []))}
    return sorted(out, key=lambda t: t[0] not in has)



def rekey(companies, hand):
    """목록 번호로 모아 둔 문항을, 나중에 직접 조사한 회사의 번호로 옮긴다(이름이나 다른 이름이 같은 회사). 옮긴 수"""
    to = {}
    for c in hand:
        for n in [c["name"]] + (c.get("aliases") or []):
            to.setdefault(norm(n), c)
    ids, moved = {c["id"] for c in hand}, 0
    for cid in [k for k in companies if k not in ids]:
        c = to.get(norm(companies[cid].get("name")))
        if not c:
            continue
        old = companies.pop(cid)
        now = companies.setdefault(c["id"], {"name": c["name"], "checked": old["checked"], "items": []})
        have = {x["id"] for x in now["items"]}
        now["items"] = sorted(now["items"] + [x for x in old["items"] if x["id"] not in have], key=lambda x: (x["year"], x["half"] == "하반기", x["id"]), reverse=True)
        moved += 1
    return moved


def parse_list(html):
    i = html.find('<ul class="selfLists">')
    block = html[i:html.find("</ul>", i)] if i >= 0 else ""
    rows = []
    for li in re.findall(r"<li.*?</li>", block, re.S):
        vid = re.search(r"/PassAssay/View/(\d+)", li)
        name = re.search(r'class="titTx">(.*?)<', li, re.S)
        if not vid or not name:
            continue
        when = re.search(r'class="career">(.*?)<', li, re.S)
        fields = [text(x) for x in re.findall(r'class="field">(.*?)<', li, re.S)]
        m = re.match(r"(\d{4})년\s*(상반기|하반기)?", text(when.group(1)) if when else "")
        rows.append({"id": vid.group(1), "company": text(name.group(1)), "year": int(m.group(1)) if m else 0,
                     "half": (m.group(2) or "") if m else "", "kind": fields[0] if fields else "",
                     "job": fields[1] if len(fields) > 1 else ""})
    return rows


LIMIT_TAIL = re.compile(r"\s*[\[(（<]?\s*(?:최대|최소|공백\s*포함|한글)?\s*(\d{1,2},\d{3}|\d{3,4})\s*(?:자|byte)[^\])）>]{0,14}[\])）>]?\s*$", re.I)


def limit_of(m):
    """글자 수 표기에서 제한 글자 수. '최소 500자, 최대 1,000자'처럼 둘이면 큰 쪽(byte 는 '자'가 없을 때만)."""
    nums = re.findall(r"(\d{1,2},\d{3}|\d{3,4})\s*자", m.group(0)) or [m.group(1)]
    return max(int(x.replace(",", "")) for x in nums)


def split_limit(q):
    """문항 끝의 글자 수 제한 표기를 떼어 (문항, 글자 수)로 돌려준다."""
    m = LIMIT_TAIL.search(q)
    if m:
        n = limit_of(m)
        if 100 <= n <= 5000 and len(q[:m.start()].strip()) >= 6:
            return q[:m.start()].strip(), n
    return q, 0


def tidy(q, limit):
    """글자 수를 떼다가 남은 괄호를 지운다. '1,000자'에서 앞의 '1,'만 남은 것은 제한 글자 수에 천 단위를 되돌린다."""
    limit = limit if limit <= 10000 else 0   # 15,000자처럼 입력 칸의 끝값이 적힌 것은 글자 수 제한이 아니다
    # 입력 칸의 글자 수 표시 '1487/2000' 과, 덧붙인 말 앞에 낀 '(1500자 이내)(※ …)'
    m = re.search(r"\s*(?<![\d/])\d{1,4}\s*/\s*(\d{3,4})\s*$", q) or re.search(r"\s*\((?:최대\s*)?(\d{3,4})\s*자(?:\s*이내)?\)(?=\s*\()", q)
    if m and len(q[:m.start()].strip()) >= 6 and int(m.group(1)) % 50 == 0:
        q, limit = (q[:m.start()] + " " + q[m.end():].strip()).strip(), limit or int(m.group(1))
    m = Q_CUT.search(q)
    if m and len(q[:m.start()].strip()) >= 4:
        if m.group(1) and limit < 1000:
            limit += int(m.group(1)) * 1000
        # '(800)', '(최대 600 최소 100)'처럼 숫자만 적힌 제한. 50자 단위가 아니면 답변 글자 수를 적은 것이라 쓰지 않는다
        got = [int(n.replace(",", "")) for n in re.findall(r"\d{1,2},\d{3}|\d{3,4}", m.group())]
        if not limit and got and max(got) % 50 == 0 and 100 <= max(got) <= 5000:
            limit = max(got)
        return q[:m.start()].strip(), limit
    # 닫는 괄호까지 글자 수로 보고 뗀 것: '(약점은 극복 방안도 기술하여 주십시오.'
    tail = q[q.rfind("("):] if "(" in q else ""
    if tail and ")" not in tail and len(tail) >= 10 and q.count("(") > len(re.findall(r"(?<!\d)\)", q)):
        q = q.rstrip() + ")"
    return q, limit


def parse_view(html):
    i = html.find('<dl class="qnaLists">')
    block = html[i:html.find("</dl>", i)] if i >= 0 else ""
    out = []
    for dt in re.findall(r"<dt.*?</dt>", block, re.S):
        tx = re.search(r'<span class="tx">(.*?)</span>', dt, re.S)
        if not tx:
            continue
        q, limit = tidy(*split_limit(text(tx.group(1))))
        if limit:
            out.append([q, limit])
            continue
        m = re.match(r"^(.*\D)\s+(\d{3,4})\s*(자|byte|Byte)?$", q)
        if m and 100 <= int(m.group(2)) <= 5000:
            q, limit = m.group(1).strip(), int(m.group(2))
        q = re.sub(r"\s*[\[(]?\s*(최대|최소)?\s*\d{3,4}\s*(자|byte)\s*(이내|내외|이상)?\s*[\])]?\s*$", "", q, flags=re.I).strip() or q
        if len(q) >= 4:
            out.append([q, limit])
    return out


def apollo(html):
    m = NEXT.search(html)
    if not m:
        return {}
    return json.loads(m.group(1)).get("props", {}).get("pageProps", {}).get("__APOLLO_STATE__", {})


def lk_list(html):
    rows = []
    for key, n in apollo(html).items():
        if not key.startswith("CoverLetter:"):
            continue
        year, half = 0, ""
        if n.get("passedAt"):
            d = datetime.fromtimestamp(int(n["passedAt"]) / 1000, KST)
            year, half = d.year, "하반기" if d.month >= 7 else "상반기"
        types = n.get("types") or []
        rows.append({"id": str(n["id"]), "company": n.get("organizationName") or "", "year": year, "half": half,
                     "kind": "인턴" if "INTERN" in types else "신입" if "NEWCOMER" in types else "", "job": (n.get("role") or "").strip()})
    return rows


def lk_questions(html):
    """본문에서 문항으로 보이는 줄만 고른다. 답변 줄은 저장하지 않는다."""
    body = ""
    for key, n in apollo(html).items():
        if key.startswith("CoverLetter:") and n.get("content"):
            body = n["content"]
    out = []
    for line in re.split(r"\n+", body):
        line = re.sub(r"\s+", " ", line).strip()
        if not (8 <= len(line) <= 330) or not Q_HEAD.match(line):
            continue
        lim = Q_LIMIT.search(line)
        if not lim and Q_TITLE.match(line):
            continue
        if not lim and not Q_ASK.search(line):
            continue
        q = Q_LIMIT.sub("", line).strip() if lim else line
        q = Q_HEAD.sub("", q, count=1).strip() if re.match(r"^\s*(\[?\s*(문항|질문|항목)?\s*\d|Q\s*\d|[①-⑩])", q) else q
        q, limit = tidy(q, limit_of(lim) if lim else 0)
        if len(q) >= 6 and all(q != x[0] for x in out):
            out.append([q, limit])
    return out[:12]


SOURCES = [
    {"key": "jk", "name": "잡코리아", "host": HOST, "list": LIST_URL, "view": VIEW_URL, "rows": parse_list, "qs": parse_view, "full": 20},
    {"key": "lk", "name": "링커리어", "host": LK_HOST, "list": LK_LIST, "view": LK_VIEW, "rows": lk_list, "qs": lk_questions, "full": 20},
]


def heal(companies):
    """먼저 받아 둔 문항도 지금 기준으로 다듬는다. 바뀐 것이 있으면 True"""
    changed = False
    for c in companies.values():
        for item in c["items"]:
            qs = []
            for q, n in item["qs"]:
                if not n:
                    q, n = split_limit(q)
                q, n = tidy(q, n)
                if n or not Q_TITLE.match(q):
                    qs.append([q, n])
            if qs != item["qs"]:
                item["qs"], changed = qs, True
    return changed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=4, help="한 번에 확인할 회사 수")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--since", type=int, default=2020, help="이 해 이후 자기소개서만 받는다")
    ap.add_argument("--pages", type=int, default=MAX_PAGES, help="사이트마다 넘겨 볼 목록 쪽수")
    ap.add_argument("--max-new", type=int, default=MAX_NEW, help="회사마다, 사이트마다 새로 받을 자기소개서 수")
    args = ap.parse_args()
    path = DATA / "essays.json"
    data = load("essays.json", {"companies": {}})
    today = datetime.now(KST).date()
    drop_ids, drop_names = dropped()
    for cid in [k for k, v in data["companies"].items() if k in drop_ids or norm(v.get("name")) in drop_names]:
        del data["companies"][cid]

    healed = heal(data["companies"])
    if rekey(data["companies"], load("companies.json", [])) or healed:
        store.write_text(path, json.dumps(data, ensure_ascii=False, indent=1) + "\n")

    # 받다가 실패한 회사: id -> 실패한 날. 며칠 지나면 다시 받아 본다
    tried = {k: v for k, v in (data.get("tried") or {}).items() if (today - date.fromisoformat(v)).days < RETRY_DAYS}
    data["tried"] = tried
    todo = []
    for cid, name, aliases in targets(data):
        prev = data["companies"].get(cid)
        if prev and not args.force and (today - date.fromisoformat(prev["checked"])).days < RECHECK_DAYS:
            continue
        if cid in tried and not args.force:
            continue
        todo.append((cid, name, aliases))
    todo = todo[:args.limit]
    if not todo:
        print("확인할 회사 없음")
        return

    sources = []
    for src in SOURCES:
        rp = urllib.robotparser.RobotFileParser()
        rp.parse(get(src["host"] + "/robots.txt").splitlines())
        if rp.can_fetch(USER_AGENT, src["list"].format(q="x", page=1)) and rp.can_fetch(USER_AGENT, src["view"].format(id="1")):
            sources.append(src)
        else:
            print(src["name"], "robots.txt 가 허용하지 않아 받지 않음")
    if not sources:
        return

    def save():
        data["checked"] = today.isoformat()
        heal(data["companies"])
        store.write_text(path, json.dumps(data, ensure_ascii=False, indent=1) + "\n")

    streak = 0
    for cid, name, aliases in todo:
        first = cid not in data["companies"]   # 처음 받는 회사의 옛 문항은 새 자료(fresh.py)로 치지 않는다
        prev = data["companies"].get(cid) or {"items": []}
        known = {x["id"]: x for x in prev["items"]}
        names = {norm(n) for n in [name] + list(aliases)}
        found = 0
        try:
            for src in sources:
                rows = []
                for page in range(1, args.pages + 1):
                    time.sleep(DELAY_SEC)
                    got = src["rows"](get(src["list"].format(q=urllib.parse.quote(name), page=page)))
                    rows += [r for r in got if norm(r["company"]) in names]
                    if len(got) < src["full"]:
                        break
                    # 링커리어 목록은 합격 시기 최근 순이라, 쪽 전체가 기준 해보다 앞서면 더 넘기지 않는다
                    if src["key"] == "lk" and got and all(0 < r["year"] < args.since for r in got):
                        break
                rows = [r for r in rows if not r["year"] or r["year"] >= args.since]
                rows.sort(key=lambda r: (r["year"], r["half"] == "하반기"), reverse=True)
                found += len(rows)
                new = 0
                for r in rows:
                    key = src["key"] + "-" + r["id"]
                    if key in known:
                        continue
                    if new >= args.max_new:
                        break
                    time.sleep(DELAY_SEC)
                    qs = src["qs"](get(src["view"].format(id=r["id"])))
                    new += 1
                    known[key] = {"id": key, "src": src["name"], "url": src["view"].format(id=r["id"]), "year": r["year"], "half": r["half"],
                                  "kind": r["kind"], "job": r["job"], "qs": qs}
                    if not first:  # 처음 본 날. 기업조사 뒤에 새로 들어온 문항을 가릴 때 쓴다
                        known[key]["seen"] = today.isoformat()
        except Exception as e:
            print("FAIL", cid, str(e)[:100])
            refused = isinstance(e, urllib.error.HTTPError) and e.code in (403, 429)
            if not refused:
                # 이 회사는 며칠 뒤에 다시 본다. 적어 두지 않으면 매번 맨 앞에서 같은 회사에 막힌다
                tried[cid] = today.isoformat()
                streak += 1
            save()
            if refused or streak >= STOP_AFTER:
                sys.exit(1)
            continue
        streak = 0
        tried.pop(cid, None)
        items = sorted(known.values(), key=lambda x: (x["year"], x["half"] == "하반기", x["id"]), reverse=True)
        data["companies"][cid] = {"name": name, "checked": today.isoformat(), "items": items}
        print(cid, name, "목록", found, "저장", len(items), "문항 있음", sum(1 for x in items if x["qs"]), flush=True)
        save()
    save()


if __name__ == "__main__":
    main()
