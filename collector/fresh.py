"""기업조사 뒤에 새로 잡힌 자료를 회사별로 모아 docs/data/fresh.json 에 적는다. Claude 를 쓰지 않는다.

기업조사 글(docs/data/company/<번호>.html)은 조사한 날의 내용이다. 그 뒤에 수집기가 모은
  - 회사 소식(company_news.json: 업계지, DART 공시)
  - 회수와 판매중지 공표(recalls.json)
  - 새 품질 공고(postings.json, 접수 중인 것만)
  - 새 자기소개서 문항(essays.json, 처음 본 날 seen 이 있는 것만)
가운데 그 회사 것을 모은다. 회사 화면 맨 위의 새 자료 알림, 회사 카드 표시, 첨삭 탭의 회사 자료,
월간 보강(chat/research.py)의 대상 고르기가 모두 이 파일을 읽는다.

기준 날짜는 조사한 날(research.json)이다. 월간 보강이 그 회사를 살펴본 뒤로는 살펴본 날(research_upd.json 의 d)이 기준이고,
살펴본 날에 이미 본 자료(u)는 뺀다.

    python collector/fresh.py

    {"at": "...", "companies": {"회사 번호": [{"k": "news", "c": "분류", "d": "2026-12-21", "t": "제목", "u": "주소", "s": "출처"}, ...]}}
    k: news(소식), recall(회수 공표), post(품질 공고), essay(자소서 문항). 회사 번호는 사이트가 쓰는 번호(같은 회사로 합쳐진 번호는 합친 쪽).
"""
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import side
import store

DATA = side.DATA
OUT = DATA / "fresh.json"
KST = timezone(timedelta(hours=9))
LISTS = ["companies.json", "companies_auto.json", "companies_gmp.json", "companies_kcia.json"]
RECALL_URL = "https://www.consumer.go.kr/user/ftc/consumer/recallInfo/627/selectRecallInfoInternalDetail.do?searchCondition1=0206&recallSn="
if side.PHARMA:
    RECALL_URL = "https://www.consumer.go.kr/user/ftc/consumer/recallInfo/624/selectRecallInfoInternalDetail.do?searchCondition1=0204&recallSn="
PER_COMPANY = 20
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load(name, default):
    try:
        v = json.loads((DATA / name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default
    return v if isinstance(v, type(default)) else default


def clean_name(n):
    """사이트(app.js cleanName), 첨삭 실행기(answer.py clean_name)와 같게 (주), 주식회사, (구 ...) 를 뗀다."""
    n = re.sub(r"\(구[ ,].*$", "", n or "")
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사", "", n).strip()


def norm_name(n):
    return re.sub(r"[\s.·\-]", "", clean_name(n)).lower()


def company_list():
    """사이트 회사 탭(app.js getCompanies), 첨삭 실행기(answer.py company_list)와 같은 방식으로 네 목록을 합친다.
    돌려주는 값: ({회사 번호: 회사}, {합쳐진 번호: 합친 회사 번호})"""
    drop = load("scope.json", {}).get("drop") or {}
    drop_names = {norm_name(v) for v in drop.values() if v}
    seen, out, alias = {}, {}, {}
    for i, fname in enumerate(LISTS):
        for c in load(fname, []):
            if not isinstance(c, dict) or not c.get("id") or not c.get("name"):
                continue
            if c["id"] in drop or norm_name(c["name"]) in drop_names:
                continue
            if fname == "companies_auto.json" and (c.get("agency") or c.get("not_cosmetic")):
                continue
            if i == 0:
                for n in [c["name"]] + list(c.get("aliases") or []):
                    if n:
                        seen[norm_name(n)] = c["id"]
                out[c["id"]] = c
                continue
            k = norm_name(c["name"])
            if k in seen:
                alias[c["id"]] = seen[k]
                continue
            seen[k] = c["id"]
            out[c["id"]] = c
    return out, alias


def research_ids(research, alias):
    """{사이트가 쓰는 회사 번호: 조사 글 번호}. 제 번호의 글이 있으면 그것, 없으면 합쳐진 번호의 글."""
    out = {}
    for rid in sorted(research):
        main = alias.get(rid, rid)
        if rid == main or main not in out:
            out[main] = rid
    return out


def is_new(day, url, base, upd):
    """조사한 날(또는 살펴본 날) 뒤의 자료인가. 살펴본 날 당일 것은 그때 본 주소가 아니면 새 자료다."""
    if not isinstance(day, str) or not DAY.match(day[:10]):
        return False
    day = day[:10]
    if upd and DAY.match(str(upd.get("d") or "")):
        if day != upd["d"]:
            return day > upd["d"]
        return bool(url) and url not in (upd.get("u") or [])
    return day > base


def build(today=None):
    today = today or datetime.now(KST).strftime("%Y-%m-%d")
    research = load("research.json", {})
    upds = load("research_upd.json", {})
    companies, alias = company_list()
    rids = research_ids(research, alias)

    def main_of(cid):
        return alias.get(cid, cid)

    out = {}

    def add(cid, item):
        rid = rids.get(cid)
        if not rid or not DAY.match(str(research.get(rid) or "")):
            return
        upd = upds.get(rid) if isinstance(upds.get(rid), dict) else None
        if is_new(item["d"], item.get("u"), research[rid], upd):
            item["d"] = item["d"][:10]
            out.setdefault(cid, []).append(item)

    for x in load("company_news.json", {}).get("items") or []:
        if isinstance(x, dict) and x.get("id") and x.get("t"):
            add(main_of(x["id"]), {"k": "news", "c": x.get("c") or "", "d": x.get("d") or "", "t": x["t"], "u": x.get("u") or "", "s": x.get("s") or ""})

    names = {}
    for cid, c in companies.items():
        if cid in rids:
            for n in [c["name"]] + list(c.get("aliases") or []):
                if n:
                    names.setdefault(norm_name(n), cid)
    for x in load("recalls.json", {}).get("items") or []:
        if not isinstance(x, dict) or not x.get("product"):
            continue
        cid = names.get(norm_name(x.get("company"))) or names.get(norm_name(x.get("maker")))
        if cid:
            add(cid, {"k": "recall", "c": x.get("kind") or "", "d": x.get("start") or "", "t": x["product"] + (" (%s)" % x["reason"] if x.get("reason") else ""),
                      "u": RECALL_URL + str(x.get("sn") or ""), "s": "소비자24"})

    for p in load("postings.json", []):
        if not isinstance(p, dict) or p.get("status") != "open" or p.get("dup") or not p.get("company_id") or not p.get("title"):
            continue
        if p.get("deadline") and str(p["deadline"]) < today:
            continue
        add(main_of(p["company_id"]), {"k": "post", "c": p.get("job") or "", "d": p.get("first_seen") or "", "t": p["title"], "u": p.get("url") or "", "s": p.get("source") or ""})

    for cid, c in (load("essays.json", {}).get("companies") or {}).items():
        for x in (c.get("items") or []) if isinstance(c, dict) else []:
            if not isinstance(x, dict) or not x.get("seen") or not x.get("qs"):
                continue
            head = " ".join(str(v) for v in [x.get("year"), x.get("half"), x.get("kind"), x.get("job")] if v)
            add(main_of(cid), {"k": "essay", "c": "", "d": x["seen"], "t": "%s 문항 %d개" % (head, len(x["qs"])), "u": x.get("url") or "", "s": x.get("src") or ""})

    for cid in out:
        out[cid].sort(key=lambda x: (x["d"], x["k"] == "news"), reverse=True)
        del out[cid][PER_COMPANY:]
    return {"at": datetime.now(KST).strftime("%Y-%m-%dT%H:%M:%S+09:00"), "companies": dict(sorted(out.items()))}


def main():
    data = build()
    try:
        old = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        old = None
    n = sum(len(v) for v in data["companies"].values())
    # 내용이 그대로면 파일을 다시 쓰지 않는다(시각만 바뀐 커밋이 30분마다 생기지 않게)
    if isinstance(old, dict) and old.get("companies") == data["companies"]:
        print("새 자료: 회사 %d곳, %d건 (그대로)" % (len(data["companies"]), n), flush=True)
        return
    store.write_text(OUT, json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print("새 자료: 회사 %d곳, %d건" % (len(data["companies"]), n), flush=True)


if __name__ == "__main__":
    sys.exit(main())
