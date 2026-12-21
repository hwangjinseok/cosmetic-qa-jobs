"""식약처 「화장품 GMP 적합업소 현황」 표를 회사 목록으로 바꾼다.

원본 표는 collector/sources/gmp_YYYYMMDD.json 에 행 단위로 들어 있다
(No., 제조업소명, 소재지, 일자, 비고). 식약처가 새 현황을 올리면 gmp_fetch.py 가
그 파일을 새로 만들고 이 스크립트를 돌린다(매달 한 번, lists.yml).

  python collector/gmp.py
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import store

ROOT = Path(__file__).resolve().parent.parent
SOURCES = Path(__file__).resolve().parent / "sources"
OUT = ROOT / "docs" / "data" / "companies_gmp.json"

GONE = re.compile(r"폐업|취소|자진취하")
SIDO = {"서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천", "광주광역시": "광주",
        "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종", "경기도": "경기", "강원도": "강원",
        "강원특별자치도": "강원", "충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전북특별자치도": "전북",
        "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주"}


def clean(name):
    name = re.sub(r"\(구[ ,].*$", "", name)   # "네오팜(구 잇츠한불)" 같은 옛 상호 표기는 뗀다
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사", "", name).strip()


def norm(name):
    return re.sub(r"\s", "", clean(name)).lower()


def scope(note):
    note = note.replace("․", "·")
    if "벌크" in note:
        return "일부 공정(벌크 제조)"
    if "충전" in note:
        return "일부 공정(충전, 포장)"
    return "전 공정"


def short(addr):
    parts = addr.split()
    if not parts:
        return ""
    sido = SIDO.get(parts[0], parts[0])
    return sido if sido == "세종" or len(parts) < 2 else sido + " " + parts[1]


def keep_gone(out, before, rows):
    """지난 목록에는 있고 이번 적합업소에는 없는 회사 가운데 남길 곳(CGMP 표시는 뗀다). 폐업한 곳은 남기지 않는다."""
    closed = {norm(name) for no, name, addr, day, note in rows if "폐업" in note}
    kept = []
    for c in before:
        if norm(c["name"]) in out or norm(c["name"]) in closed:
            continue
        c = dict(c, gmp=False)
        c.pop("cgmp", None)
        c.pop("cgmp_base", None)
        kept.append(c)
    return kept


def main():
    src = sorted(SOURCES.glob("gmp_2*.json"))[-1]
    rows = json.loads(src.read_text(encoding="utf-8"))[1:]
    base = re.search(r"gmp_(\d{4})(\d{2})(\d{2})", src.name)
    out = {}
    for no, name, addr, day, note in rows:
        if GONE.search(note):
            continue
        key = norm(name)
        c = out.setdefault(key, {
            "id": "g-" + hashlib.md5(key.encode("utf-8")).hexdigest()[:10],
            "name": clean(name), "group": "", "type": "제조", "business": "화장품 제조",
            "site": "", "hiring": "", "process": "", "career_url": "", "gmp": True, "cgmp": [],
        })
        c["cgmp"].append({"address": addr, "date": day.rstrip(".").replace(".", "-"), "scope": scope(note)})
    # 지난 목록에 있던 회사가 적합판정 취소, 자진취하로 빠지면 회사는 남기고 CGMP 표시만 뗀다(기업조사 글과 공고가 그 번호에 달려 있다). 폐업한 곳은 뺀다
    try:
        before = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        before = []
    kept = keep_gone(out, before, rows)
    if len(out) + len(kept) < len(before) * 9 // 10:   # 회사가 한꺼번에 많이 빠지면 원본 표가 잘못된 것으로 본다
        print(f"{src.name}: 회사가 {len(before)}곳에서 {len(out) + len(kept)}곳으로 줄어 그대로 둠")
        sys.exit(1)
    items = list(out.values())
    for c in items:
        seen = []
        for s in c["cgmp"]:
            if short(s["address"]) not in seen:
                seen.append(short(s["address"]))
        c["site"] = ", ".join(seen)
        c["cgmp_base"] = "-".join(base.groups()) if base else ""
    items += kept
    items.sort(key=lambda c: c["name"])
    store.write_text(OUT, "[\n" + ",\n".join("  " + json.dumps(c, ensure_ascii=False) for c in items) + "\n]\n")
    print(f"{src.name}: {len(rows)}행 가운데 유효 {sum(len(c.get('cgmp', [])) for c in items)}행, 회사 {len(items)}곳" + (f"(적합업소에서 빠진 곳 {len(kept)})" if kept else ""))


if __name__ == "__main__":
    main()
