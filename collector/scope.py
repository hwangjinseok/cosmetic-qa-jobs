"""화장품이 주업이 아닌 회사를 골라 docs/data/scope.json 에 적는다.

- 남기는 회사: 화장품 브랜드사, ODM, OEM 제조사, 화장품 원료사, 화장품 용기, 포장재 회사, 화장품 유통사.
- 빼는 회사: 제약, 바이오, 의료기기, 건강기능식품, 식품, 생활용품, 일반 화학, 유통 대기업, 시험기관, 연구기관, 컨설팅, IT.
  화장품 브랜드가 있거나 대한화장품협회 회원사여도 주업이 위에 해당하면 뺀다.
- 사이트(app.js)와 자기소개서 수집(essays.py)은 여기 적힌 회사를 회사 목록, 공고, 자기소개서에서 모두 뺀다.
- 제약 쪽(SITE_SIDE=pharma)은 거꾸로 의약품 회사만 남긴다. 기준과 예외는 side.on_topic, 직접 조사한 회사(companies.json)는 늘 남긴다.
- 직접 확인한 회사는 DROP, KEEP 에 적는다. 나머지는 회사 이름, 사람인 업종과 사업 내용, 공고 제목으로 판단한다.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import side
import store

DATA = side.DATA
KST = timezone(timedelta(hours=9))

# 직접 확인해서 빼는 회사
DROP = {
    # 제약, 바이오, 의료기기
    "hkinnon", "dongkook", "hugel", "pharmaresearch", "caregen", "pharmicell",
    "k-8572a93aca", "g-2fa7dfbc03", "k-5abfb3403c", "k-e17f98e1e4", "k-bafaf1da66", "k-59f57ec13b", "k-c5ac6a33ac",
    "k-c2b8a89221", "g-1048e4c8be", "g-9714dbba75", "s-3ccf36adf4", "s-436f88c96e",
    "k-aafce62efa", "k-a2c2d7d700", "k-e31256c39d", "k-c0e74ae507", "k-d951ef6b28",
    "k-4839c71c5c", "k-86307b6431", "k-d314536250", "k-1f31769418", "k-7fab4265a6", "k-cf4728103c", "g-4465d89322",
    "k-cd1a7d07b5", "k-ac46b6bbc3", "k-d7abd42c80", "k-95ead11a86", "k-be3e5a3ef5", "g-94c581956e", "k-521d42f1a8",
    "g-016efd1b7f", "g-086fdaae3b", "j-986bc090fd", "s-babbffcad4", "s-e057a4fa0a", "g-adaa5cdce2", "g-2618f8066e",
    "k-72b9fc56ab", "k-94dbdc0b1e",
    # 건강기능식품, 식품
    "k-d33efc4159", "k-b154fa1ccf", "k-294e121f86", "k-54e230b1f5", "k-c334e221ab", "g-4ec8475cfb", "g-0d6586b3ee",
    "irisbright", "k-90084ca136", "g-ca1548f8b9",
    # 생활용품, 일반 화학, 포장
    "g-70c9b3e7d3", "k-86614e0f54", "k-80bf06d8ff", "k-f82a321945", "k-0501b63987", "g-95da72ff79", "j-8ee1352193",
    "s-12569a15ff", "s-443a15a723", "k-c1ea0c8d78", "k-da17b58c4a", "k-3d1647ca82", "k-e9c7b5e14e", "k-f74a3934ca",
    "k-2bd4b4e509", "k-d7040065c9", "k-547fe6e5e8", "k-3114e20b87", "k-22215c830c", "k-63fc3e1026", "k-395c212d1f",
    "k-d23b1a88e2", "g-c6363c7f7c", "g-c8cf0d66f7", "g-1b3292f5bb", "k-251c6e0200", "k-bf3065b770", "dongwonsystems",
    # 유통 대기업, 다른 업종
    "k-49db8ac755", "k-448ed7485f", "iicombined", "k-bf294aceb4", "k-2377fa21ac",
    # 시험기관, 연구기관, 컨설팅, IT
    "g-455ed925b8", "k-6f57aaf491", "k-1a50f96f80", "k-1d2cf44351", "k-165f24bec8", "g-75b2bdacfc", "k-030ece2ca9",
    "k-7872508579", "k-0bd174d492", "k-f2893133a3", "k-6c9e7a2bea", "w-dbeca8e3e0", "k-de449e67b6", "k-f8a1c27494",
    "k-aadf946ddc", "k-3d62e671be", "k-bf8b8c2838", "k-129ace295f", "k-9ac006aaab", "k-ecea55c49d",
    # 기업조사에서 주업이 화장품이 아닌 것으로 확인(2026-12-17): 씨디알아이(뷰티 IT, 인허가 SaaS), 더마라인(의료기기, 리프팅실과 필러)
    "s-9146addf31", "s-76007fbd6e",
    "s-2e32a43198",
    "g-2f7a668ec8",
    "s-fbd0cb9409",
    "s-1aba09b4c0",
    "s-62525b9cf2",
    "j-05a459bf46",
    "j-5313e1b27a",
    "j-1c303d28f3",
    "j-cde3fad4e3",
    "j-b28a337429",
    "s-60ae662540",
    "s-b24cd3dd27",
    "k-e97786fb33",
    "k-36e4b9fe39",
    "g-5d7a6fe5cc",
    "k-330a3a1da1",
    "g-908139ec68",
    "k-106ddf6a59",
    "k-034cd17ec1",
    "g-291f4ffe9a",
    "k-f11019078f",
    "k-4140f1cc05",
}

# 업종은 걸리지만 화장품을 만들거나 화장품 품질 인력을 뽑는 것을 직접 확인한 회사
KEEP = {
    "daebongls", "hyundaibioland", "s-4f2e717245", "s-62525b9cf2",
    "s-a1b5296600", "s-2e2fbdae04", "s-4fd20da332", "s-1aba09b4c0",
    "s-a9b736df90", "s-603d1f3c7c",
}

COSMETIC_INDUSTRY = re.compile(r"화장품|화장용품")
NAME_DROP = re.compile(r"제약|약품")
INDUSTRY_DROP = re.compile(
    r"의약품|의약용|의약 관련|생물학적 제제|의료용 기기|의학 및 약학|제약|건강기능식품|가공식품|음료|차류|대형 마트|백화점|"
    r"안경|살균|살충|농업용|산업용 가스|기초 무기|비철금속|합성수지|합성고무|소프트웨어|자료 처리|컴퓨터시스템|통관|컨설팅|"
    r"전문 서비스|연구개발업|시험, 검사|검사 및 분석|통신|게임|전기기기|전자부품|의류|섬유|문구|도장|피막|접착")
COSMETIC_POST = re.compile(r"화장품|코스메틱|cosmetic", re.I)


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def clean(n):
    n = re.sub(r"\(구[ ,].*$", "", n or "")
    return re.sub(r"\(주\)|㈜|주식회사|\(유\)|유한회사", "", n).strip()


def norm(n):
    return re.sub(r"[\s.·\-]", "", clean(n)).lower()


def not_pharma(c, info, titles, keep_names):
    if norm(c["name"]) in keep_names:
        return False
    i = info.get(c["id"]) or {}
    if clean(c["name"]) not in side.DROP and not i.get("industry") and any(side.POST_TOPIC.search(t) for t in titles.get(c["id"], [])):
        return False
    return not side.on_topic(clean(c["name"]), i.get("industry") or "", i.get("business") or c.get("business") or "")


def is_dropped(c, info, titles, keep_names):
    cid = c["id"]
    if cid in DROP:
        return True
    if cid in KEEP or norm(c["name"]) in keep_names:
        return False
    i = info.get(cid) or {}
    industry = i.get("industry") or ""
    business = i.get("business") or c.get("business") or ""
    if COSMETIC_INDUSTRY.search(industry):
        return False
    first = re.split(r"[,/(]", business)[0]
    cosmetic_post = any(COSMETIC_POST.search(t) for t in titles.get(cid, []))
    if NAME_DROP.search(c["name"]):
        return True
    return bool(INDUSTRY_DROP.search(industry)) and "화장품" not in first and not cosmetic_post


def main():
    info = load("company_info.json", {})
    titles = {}
    for p in load("postings.json", []):
        titles.setdefault(p.get("company_id"), []).append(p.get("title") or "")
    lists = [load(f, []) for f in ("companies.json", "companies_auto.json", "companies_gmp.json", "companies_kcia.json")]
    # 같은 회사가 여러 목록에 다른 id 로 있으므로 남기기로 한 회사는 이름으로도 남긴다
    keep_names = {norm(c["name"]) for cs in lists for c in cs if c["id"] in KEEP}
    if side.PHARMA:   # 직접 조사한 회사와, 업종을 확인해 만든 상장사와 제조사 목록(소프트웨어 업종으로 적힌 의료기기 회사가 있어서)
        keep_names |= {norm(n) for c in lists[0] for n in [c["name"]] + (c.get("aliases") or [])} | {norm(c["name"]) for c in lists[3]}
    test = not_pharma if side.PHARMA else is_dropped
    drop = {}
    for cs in lists:
        for c in cs:
            if c.get("agency"):
                continue
            if test(c, info, titles, keep_names):
                drop[c["id"]] = clean(c["name"])
    out = {"checked": datetime.now(KST).date().isoformat(), "drop": dict(sorted(drop.items()))}
    store.write_text(DATA / "scope.json", json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print("%s 주업이 아닌 회사" % ("의약품" if side.PHARMA else "화장품"), len(drop))


if __name__ == "__main__":
    main()
