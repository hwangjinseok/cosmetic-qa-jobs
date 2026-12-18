"""대한화장품협회 「회원사 소개」 목록을 회사 목록으로 바꾼다.

회원사 이름, 회원 구분(정회원, 준회원), 주소, 홈페이지 주소를 읽어
docs/data/companies_kcia.json 에 넣는다. 회원사가 바뀌면 다시 돌리면 된다.

  python collector/kcia.py
"""
import hashlib
import html
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import store

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "companies_kcia.json"
KST = timezone(timedelta(hours=9))

USER_AGENT = "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)"
LIST_URL = "https://kcia.or.kr/home/inst/inst_company_list.php?page={page}"
MAX_PAGES = 80
DELAY_SEC = 1.0
MIN_ROWS = 100   # 읽은 회원사가 이보다 적으면 목록 화면이 바뀐 것으로 본다

SIDO = {"서울특별시": "서울", "서울시": "서울", "부산광역시": "부산", "부산시": "부산", "대구광역시": "대구", "대구시": "대구",
        "인천광역시": "인천", "인천시": "인천", "광주광역시": "광주", "광주시": "광주", "대전광역시": "대전", "대전시": "대전",
        "울산광역시": "울산", "울산시": "울산", "세종특별자치시": "세종", "세종시": "세종", "경기도": "경기", "강원도": "강원",
        "강원특별자치도": "강원", "충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전북특별자치도": "전북",
        "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주", "제주도": "제주"}

ITEM = re.compile(r'<li class="list_box">(.*?)</li>', re.S)
SKIP = {"대한화장품협회"}


def clean(name):
    name = re.sub(r"\(구[ ,].*$", "", name)
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사|\(재\)", "", name).strip()


def norm(name):
    return re.sub(r"\s", "", clean(name)).lower()


def short(addr):
    parts = addr.replace(",", " ").split()
    if not parts:
        return ""
    sido = SIDO.get(parts[0], parts[0])
    return sido if sido == "세종" or len(parts) < 2 else sido + " " + parts[1]


def text(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def field(block, label):
    m = re.search(r'<span class="label">\s*' + label + r'\s*</span>\s*<span>(.*?)</span>', block, re.S)
    return text(m.group(1)) if m else ""


def parse(page_html):
    out = []
    for block in ITEM.findall(page_html):   # 위쪽 "신규 회원사" 묶음도 회원사이므로 함께 읽고, 겹치는 것은 아래에서 걸러 낸다
        name = re.search(r'<span class="company_title">(.*?)</span>', block, re.S)
        if not name:
            continue
        href = re.search(r'<a\s+href="([^"]*)"[^>]*class="btn_company"', block)
        home = html.unescape(href.group(1)).strip() if href else ""
        kind = re.search(r'<span class="type">(.*?)</span>', block, re.S)
        out.append({
            "name": text(name.group(1)),
            "member": text(kind.group(1)) if kind else "",
            "address": field(block, "주소"),
            "homepage": home if re.match(r"https?://[^/\s]+\.[^/\s]+", home) else "",
        })
    return out


def main():
    rows, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        req = urllib.request.Request(LIST_URL.format(page=page), headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=20) as r:
            items = parse(r.read().decode("utf-8", "replace"))
        fresh = 0
        for i in items:
            if norm(i["name"]) in seen or clean(i["name"]) in SKIP:
                continue
            seen.add(norm(i["name"]))
            rows.append(i)
            fresh += 1
        if not fresh:
            break
        time.sleep(DELAY_SEC)
    today = datetime.now(KST).date().isoformat()
    out = [{
        "id": "k-" + hashlib.md5(norm(r["name"]).encode("utf-8")).hexdigest()[:10],
        "name": clean(r["name"]), "group": "", "type": "", "business": "",
        "site": short(r["address"]), "hiring": "", "process": "", "career_url": "",
        "homepage": r["homepage"], "kcia": r["member"], "kcia_base": today,
    } for r in rows]
    out.sort(key=lambda c: c["name"])
    # 목록을 제대로 읽지 못했으면(화면 구성이 바뀜, 접속이 끊김) 있던 파일을 덮어쓰지 않는다
    try:
        had = len(json.loads(OUT.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        had = 0
    if len(out) < max(MIN_ROWS, had // 2):
        print(f"읽은 회원사가 {len(out)}곳뿐이라(지난 목록 {had}곳) 그대로 둠")
        sys.exit(1)
    store.write_text(OUT, "[\n" + ",\n".join("  " + json.dumps(c, ensure_ascii=False) for c in out) + "\n]\n")
    print(f"회원사 {len(out)}곳, 홈페이지 주소 {sum(1 for c in out if c['homepage'])}곳")


if __name__ == "__main__":
    main()
