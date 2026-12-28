"""상장된 제약, 바이오, 원료의약품, 의료기기 회사 목록을 한국거래소 상장법인목록에서 받아 docs/pharma/data/companies_kcia.json 에 저장한다.

제약 쪽(SITE_SIDE=pharma)에서만 쓴다. 화장품 쪽의 협회 회원사 목록과 같은 자리에 같은 꼴로 넣어 사이트 코드를 같이 쓴다.
- 한국거래소 KIND 가 누구나 받게 열어 둔 목록 파일 하나만 받는다. 한 달에 한 번(--force 로 바로).
- 업종이 의약품 제조업, 기초 의약물질 제조업, 의료용 기기 제조업, 의료용품 제조업인 회사만. 동물용 의약품, 유전자 분석처럼 사람 의약품이나 의료기기를 만들지 않는 회사는 뺀다.
"""
import argparse
import hashlib
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path

import side
import store

URL = "https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13"
KST = timezone(timedelta(hours=9))
OUT = side.DATA / "companies_kcia.json"
MAKERS = Path(__file__).with_name("makers_pharma.json")
EVERY_DAYS = 28
INDUSTRY = re.compile(r"^(?:의약품 제조업|기초 의약물질 제조업)$")
DEVICE = re.compile(r"^(?:의료용 기기 제조업|의료용품 및 기타 의약 관련제품 제조업)$")
# 업종은 의료용품으로 적혀 있지만 사람 의약품을 만드는 회사
ALSO = {"알리코제약", "이수앱지스", "파마리서치", "HLB제약", "앱클론"}
# 업종은 의약품으로 적혀 있지만 의료기기(필러, 골이식재, 인체조직, 창상피복재)가 주된 회사
DEVICE_NAME = {"셀루메드", "엘앤씨바이오", "티앤알바이오팹", "케어젠", "바이오플러스"}
# 업종은 의약품이지만 사람 의약품을 만들지 않는 곳(동물약품, 진단, 시약, 효소, 건강기능식품, 지주사, 다른 사업)
OLD_GOODS = {"JW신약", "원텍", "디오", "HLB파나진", "인터로조", "HLB"}   # 상장 전 옛 사업의 제품이 적혀 있는 회사
NOT = {"텔콘RF제약", "킵스파마", "국전", "오리엔트바이오", "애드바이오텍", "우진비앤지", "코미팜", "중앙백신", "대성미생물", "셀레믹스", "제놀루션",
       "엔케이젠바이오텍코리아", "HLB제넥스", "콜마비앤에이치", "쎌바이오텍", "바이오에프디엔씨", "엑셀세라퓨틱스", "네이처셀",
       "HLB생명과학", "한컴라이프케어", "시너지이노베이션", "큐라켐", "옵티팜", "엑세스바이오", "큐리옥스바이오시스템즈", "마이크로디지탈", "엠비디", "아스타",
       "아미노로직스", "테라젠이텍스", "종근당홀딩스", "일동홀딩스", "대웅", "휴온스글로벌", "JW홀딩스", "코오롱티슈진", "인트론바이오",
       "지놈앤컴퍼니", "올리패스", "쿼드메디슨", "선바이오", "에이프로젠"}
# 국내에 제조소가 없거나 상장폐지, 회생, 업종 변경으로 품질 자리가 없는 것을 확인한 곳. 여기서 빼도 QA 공고가 나오면 공고로는 잡힌다
NO_PLANT = {"롤링스톤", "진시스템", "셀레스트라", "오건에코텍", "풍전약품", "유틸렉스", "샤페론", "진원생명과학", "오름테라퓨틱"}
SIDO = {"서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천", "광주광역시": "광주", "대전광역시": "대전", "울산광역시": "울산",
        "세종특별자치시": "세종", "경기도": "경기", "강원특별자치도": "강원", "충청북도": "충북", "충청남도": "충남", "전북특별자치도": "전북", "전라남도": "전남",
        "전남광주통합특별시": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주"}


def cell(html):
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def parse(text):
    rows = [[cell(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", r, re.S)] for r in re.findall(r"<tr[^>]*>(.*?)</tr>", text, re.S)]
    if not rows or "회사명" not in rows[0]:
        raise RuntimeError("목록 파일의 꼴이 바뀜")
    return [dict(zip(rows[0], r)) for r in rows[1:] if len(r) == len(rows[0])]


def unlisted(have, today):
    """상장하지 않은 제약사(다국적 제약사의 한국 회사 포함). 회사 이름과 업종을 직접 확인해 makers_pharma.json 에 적어 둔 곳"""
    try:
        rows = json.loads(MAKERS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [{"id": "u-" + hashlib.md5(m["name"].encode()).hexdigest()[:10], "name": m["name"], "group": "", "type": m.get("type", ""), "business": m.get("business", ""),
             "site": m.get("site", ""), "hiring": "", "process": "", "career_url": "", "homepage": m.get("homepage", ""), "kcia": "", "kcia_base": today.isoformat()}
            for m in rows if m["name"] not in have]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    if not side.PHARMA:
        sys.exit("제약 쪽에서만 쓴다(SITE_SIDE=pharma)")
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else []
    today = datetime.now(KST).date()
    if old and not args.force and old[0].get("kcia_base", "") > (today - timedelta(days=EVERY_DAYS)).isoformat():
        print("이번 달에 이미 받음")
        return
    req = urllib.request.Request(URL, headers={"User-Agent": side.USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as r:
        rows = parse(r.read().decode("euc-kr", "replace"))
    out = []
    for r in rows:
        name = r["회사명"]
        if name in NOT | NO_PLANT or not (INDUSTRY.match(r["업종"]) or DEVICE.match(r["업종"])):
            continue
        home = r.get("홈페이지", "")
        what = "" if name in OLD_GOODS else r.get("주요제품", "")
        out.append({"id": "l-" + hashlib.md5(r["종목코드"].encode()).hexdigest()[:10], "name": name, "group": "", "type": "의료기기" if name in DEVICE_NAME or (DEVICE.match(r["업종"]) and name not in ALSO) else "",
                    "business": what if len(what) <= 60 else what[:58].rstrip(" ,(") + "…", "site": SIDO.get(r.get("지역", ""), ""), "hiring": "", "process": "", "career_url": "",
                    "homepage": home if re.match(r"https?://[^/\s]+\.[^/\s]+", home) else "",
                    "kcia": {"유가": "유가증권시장", "유가증권시장": "유가증권시장"}.get(r["시장구분"], r["시장구분"]) + ", " + r["상장일"][:4] + "년 상장", "kcia_base": today.isoformat()})
    before = sum(1 for c in old if c.get("id", "").startswith("l-"))   # 비상장사는 뒤에서 더하므로 상장사끼리만 견준다
    if len(out) < 60 or len(out) < before * 0.7:   # 파일 꼴이 바뀌어 적게 읽힌 것이면 지난 목록을 둔다
        sys.exit("회사 수가 너무 적음 %d" % len(out))
    out += unlisted({c["name"] for c in out}, today)
    out.sort(key=lambda c: c["name"])
    store.write_text(OUT, json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print("상장사와 확인한 비상장사", len(out))


if __name__ == "__main__":
    main()
