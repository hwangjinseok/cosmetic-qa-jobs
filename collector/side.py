"""화장품 쪽과 제약 쪽이 같은 수집기를 쓴다. 환경 변수 SITE_SIDE=pharma 로 돌리면 자료 폴더, 검색어, 거르는 낱말이 제약 것으로 바뀐다.

두 쪽의 자료는 서로 읽거나 쓰지 않는다: 화장품은 docs/data, 제약은 docs/pharma/data.
"""
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PHARMA = os.environ.get("SITE_SIDE") == "pharma"
DATA = ROOT / "docs" / "pharma" / "data" if PHARMA else ROOT / "docs" / "data"
USER_AGENT = "qa-jobs-bot/0.1" if PHARMA else "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)"
NAME = "제약 품질 채용" if PHARMA else "화장품 품질 채용"

# 제약 회사나 제약 공고로 보는 낱말(회사 이름, 업종, 사업 내용, 공고 제목)
PHARMA_WORD = re.compile(r"제약|의약|약품|파마|바이오|백신|세포\s*치료|유전자\s*치료|생물학적\s*제제|혈액\s*제제|주사제|원료\s*의약|신약|제네릭|팜(?!스테이|오일)|의료\s*기기|의료용|체외\s*진단|메디[칼컬]|임플란트|덴탈|필러"
                         r"|(?<![A-Za-z])(?:C?GMP|KGMP|CDMO|CMO|API|Pharma\w*|Bio\w*)(?![A-Za-z])", re.I)
# 회사의 업종이나 사업 내용에 있으면 의약품이나 의료기기를 만들거나 다루는 회사로 본다
PHARMA_COMPANY = re.compile(r"의약|제약|약품|약학|백신|생물학적\s*제제|세포\s*치료|유전자\s*치료|바이오\s*시밀러|항체|혈액\s*제제|주사제|신약|CDMO|보톨리눔"
                            r"|의료\s*기기|의료용|체외\s*진단|진단\s*(?:키트|시약)|치과용|임플란트|필러|창상\s*피복|진단\s*및\s*요법|정형외과용|콘택트\s*렌즈|보청기", re.I)
# 이름이나 업종이 이쪽이면 제약 회사로 보지 않는다(약국, 도매, 병원, 화장품, 식품, 동물 병원, 소프트웨어)
NOT_PHARMA_INDUSTRY = re.compile(r"화장품|과실|식품|음료|사료|소프트웨어|프로그래밍|광고|교육|병원|의원|약국|부동산|건설|반도체|전자|자동차|기계|플라스틱|포장|인쇄|섬유|농업|축산", re.I)


# 제약, 의료기기 공장의 품질보증이 아닌 QA(건강기능식품, 화장품, 식품, 임상시험, 전자재료, 배관 공사)
OTHER_QA = re.compile(r"건강기능식품|건기식|화장품|코스메|식품|사료|유업|전자재료|OLED|반도체|디스플레이|제약장비|연구장비|NGS|비임상|임상(?!\S{0,3}의약품)|GLP|GCLP|CRO|배관|플랜트|튜브", re.I)
STILL_PHARMA = re.compile(r"의약품|원료의약|제약회사|각\s*부문|부문별|동물약품", re.I)
STRONG_QA = re.compile(r"품질보증|(?<![A-Z])QA(?![A-Z])|QA/?QC|QC/?QA|QAC|Q\.A|품질경영|품질시스템|자율점검|데이터\s*(?:완전성|무결성)|DATAINTEGRITY|(?<![A-Z])DI(?=팀|파트|담당|\()|컴플라이언스")
WEAK_QA = re.compile(r"밸리데이션|발리데이션|VALIDATION|적격성|GMP|ISO13485")
# GMP, 밸리데이션이 들어 있어도 QA 자리가 아닌 제목(시험실, 생산, 컨설팅과 장비 회사)
NOT_WEAK = re.compile(r"QC|Q\.C|품질관리|시험|분석|미생물|생산|제조(?!기록)|공장장|공장운영|컨설|엔지니어|장비|설계|솔루션|사업부|서비스|영업|공무|시설|설비")


# 부서 이름만 품질보증이고 뽑는 자리는 시험(QC)이나 허가(RA)인 제목. '품질보증부-품질관리', '품질보증부 품질시험담당', '품질경영본부 RA팀'
QC_SEAT = re.compile(r"품질보증[부팀실](?:[-:](?=품질관리|QC(?![/,&·]?QA))|(?=품질시험|미생물|이화학))|품질(?:보증|경영)(?:본부|센터|부문|부|실)(?=(?:RA|QC)(?:팀|파트))")
TEAM = re.compile(r"(?:RA[/&,·및]*QA|QA[/&,·및]*RA)(?:팀|부서|부|본부|파트|실)")


def qa_title(title):
    """제목만 보고 제약 품질보증(QA) 공고인지. QA 와 QC 를 같이 뽑는 공고, QA 소속 밸리데이션, GMP 문서 담당도 넣는다. QC(품질관리)만 뽑는 공고는 뺀다."""
    t = QC_SEAT.sub("", re.sub(r"\s", "", title).upper())
    if re.search(r"소프트웨어|게임|앱|웹(?!진)|자동화테스트|테스터|TESTER|SW|서비스QA|플랫폼|콘텐츠|데이터라벨|웹툰|번역QA|개발QA|컨설턴트", t):
        return False
    if re.search(r"\(Q\.?C\)", t) and not re.search(r"(?<![A-Z])Q\.?A(?![A-Z])", t):   # 품질보증팀(QC)
        return False
    rest = TEAM.sub("", t)   # 'RA/QA팀 RA담당자'처럼 팀 이름에만 QA 가 있고 뽑는 자리는 허가인 공고
    if rest != t and re.search(r"(?<![A-Z])RA(?![A-Z])|인허가", rest) and not STRONG_QA.search(rest):
        return False
    if OTHER_QA.search(t) and not (STILL_PHARMA.search(t) and not re.search(r"GLP|GCLP|비임상", t)):
        return False
    return bool(STRONG_QA.search(t)) or (bool(WEAK_QA.search(t)) and not NOT_WEAK.search(t))


def weak_title(title):
    """품질보증, QA 라는 말 없이 GMP, 밸리데이션만 적힌 제목인지. 의약품을 만드는 회사의 공고일 때만 싣는다(밸리데이션 대행 회사가 많아서)"""
    return not STRONG_QA.search(re.sub(r"\s", "", title).upper())


def qc_only(title):
    """품질관리(QC)만 뽑는 제목인지"""
    t = re.sub(r"\s", "", title).upper()
    return bool(re.search(r"품질관리|QC|Q\.C|품질검사|품질시험|검사원|입고검사|미생물|이화학|시험원|시험검사|분석", t)) and not qa_title(title)


def keep(rec, not_maker):
    """실을 공고인지. 제목에 QA 가 없으면(품질팀 채용) 본문을 보고 넣은 것이라 QC 제목만 뺀다. not_maker: 의약품을 만드는 회사가 아님"""
    title = rec["title"]
    if rec["job"] == "QC":
        return False
    if not qa_title(title):
        return "품질" in QC_SEAT.sub("", re.sub(r"\s", "", title).upper()) and not qc_only(title) and not OTHER_QA.search(re.sub(r"\s", "", title))
    return not (weak_title(title) and not_maker)


class QA:
    """정규식처럼 쓰는 제목 거르개(collect.py 의 QUALITY_TITLE 자리에 들어간다)"""
    search = staticmethod(lambda title: qa_title(title) or None)


# 채용 대행사로 보는 이름(제약 쪽 공고에서 확인한 곳들). 회사 탭에는 넣지 않고 공고에는 "채용 대행" 표시를 붙인다
AGENCY_NAME = re.compile(r"네트웍스$|파트너스$|컨설팅$|스카우트|(?:중소|중견|대)기업\s*\(|프로페셔널|맨토스|사람인에이치에스")
# 밸리데이션 대행, 컨설팅, 장비 회사와 채용 대행사의 이름과 업종
SERVICE = re.compile(r"컨설팅|엔지니어링|설비|장비|시험\s*(?:검사|분석)\s*서비스|경영\s*컨설|인력\s*공급|고용\s*알선|기술\s*시험", re.I)


# 업종으로 가려지지 않아 직접 확인한 회사. KEEP 은 의약품 회사, DROP 은 장비, 파견 회사와 시험 분석기관
KEEP = {"JW생명과학", "JW신약", "휴메딕스", "아미코젠", "그래피", "서울송도병원", "송도병원", "디케이화인케미칼", "고스마바이오사이언스"}   # 송도병원은 세포치료제 GMP 연구소, 디케이화인케미칼은 원료의약품 GMP
DROP = {"세종파마텍", "맨파워코리아", "유에스파마텍코리아", "콜마바이오텍", "진켐", "바이오인프라", "비스랩", "파인포뮬레이션"}


def skip_names(data):
    """회사 목록에서 뺀 회사(scope.json, DROP)의 번호와 이름. 이름으로 공고를 찾을 때 건너뛴다"""
    try:
        drop = json.loads((data / "scope.json").read_text(encoding="utf-8")).get("drop") or {}
    except (OSError, ValueError):
        drop = {}
    return set(drop) | set(drop.values()) | (DROP if PHARMA else set())


def company_key(name):
    """겹친 공고를 찾을 때 견주는 회사 이름. 법인 표시와 괄호 안의 영문 이름, 잘려서 닫히지 않은 괄호를 뺀다"""
    t = re.sub(r"\((?:주|유|재)\)|㈜|주식회사|유한회사", "", name or "")
    return re.sub(r"[\W_]", "", re.sub(r"\([^)]*(?:\)|$)", "", t)).lower()


# 같은 자리를 사이트마다 다르게 적은 제목을 맞추려고 빼는 말. 직급(팀장)과 하는 일(밸리데이션, QMS)은 남긴다
FILLER = re.compile(r"와함께|과함께|채용공고?|모집공고?|합니다|부문|정규직|계약직|경력직|경력|신입|직원|사원|인원|담당자?|제조업|제조|수입|의료기기|제약|및|공고?$|채용|모집")


def title_key(title, company):
    t = re.sub(r"\[[^\]]*\]|\((?:주|유|재)\)|㈜|주식회사|유한회사", " ", title)
    t = re.sub(r"[\W_]", "", t).lower().replace(company_key(company), "")
    t = re.sub(r"품질보증|qualityassurance", "qa", FILLER.sub("", t))
    return re.sub(r"(qa|ra|qc)\1+", r"\1", t)


def near_dups(recs, rank):
    """회사가 같고 제목이 말만 조금 다른 공고 짝. [(뺄 공고, 남길 공고)]. 지역이 다르거나, 같은 사이트에서 경력이나 근무지가 다르면 다른 공고로 본다"""
    groups, out = {}, []
    # 사이트마다 회사 이름을 달리 적은 같은 공고(서울송도병원, 송도병원). 긴 제목과 마감일이 똑같을 때만 하나로 본다
    whole = {}
    for r in sorted(recs, key=lambda r: rank.get(r.get("source"), 3)):
        k = re.sub(r"[\W_]", "", r["title"]).lower()
        if len(k) < 18 or not r.get("deadline"):
            continue
        first = whole.setdefault((k, r["deadline"], r.get("sido") or ""), r)
        if first is not r and first.get("source") != r.get("source"):
            out.append((r, first))
    gone = {r["id"] for r, _ in out}
    recs = [r for r in recs if r["id"] not in gone]
    for r in recs:
        groups.setdefault((company_key(r["company"]), title_key(r["title"], r["company"])), []).append(r)
    for (corp, key), same in groups.items():
        if len(same) < 2 or not corp or not key:
            continue
        same.sort(key=lambda r: r.get("posted") or r["first_seen"][:10], reverse=True)
        same.sort(key=lambda r: rank.get(r.get("source"), 3))
        kept = []
        for r in same:
            twin = next((k for k in kept if not (k.get("sido") and r.get("sido") and k["sido"] != r["sido"])
                         and (k.get("source") != r.get("source") or (k.get("region") == r.get("region") and k.get("career") == r.get("career")))), None)
            if twin:
                out.append((r, twin))
            else:
                kept.append(r)
    return out


# 회사 정보를 아직 채우지 못한 회사는 공고 제목에 이 말이 있으면 남긴다
POST_TOPIC = re.compile(r"의료\s*기기|체외\s*진단|의약품|제약|임플란트|필러|13485", re.I)


def on_topic(name, industry, business):
    """제약, 의료기기 회사(완제, 바이오, 원료, 위탁생산, 의약품 수입, 의료기기)로 볼지. 회사 이름, 사람인 업종, 사업 내용으로 본다."""
    if (name or "").strip() in KEEP | DROP:
        return name.strip() in KEEP
    info = " ".join([industry or "", business or ""])
    if SERVICE.search(industry or "") or re.search(r"분석\s*기구|공구|기계\s*제조", industry or ""):
        return False
    if PHARMA_COMPANY.search(info):
        return not re.search(r"소매|약국", industry or "") or bool(re.search(r"제조|수입|개발", business or ""))
    if NOT_PHARMA_INDUSTRY.search(info):
        return False
    return bool(re.search(r"제약|약품|파마|바이오|셀(?=$|바이|텍)|백신|팜$|메디[칼컬텍]|메드$|덴탈|덴티|임플란트|헬스케어", name or ""))


# 공고에서 찾는 낱말(준비 탭의 우대사항). 제약 QA 공고에 나오는 말로 나눈다
TAGS = [
    ("GMP", r"GMP"),
    ("약사 면허", r"약사"),
    ("관련 전공", r"전공|학과"),
    ("화학분석기사", r"화학\s*분석"),
    ("품질경영기사", r"품질\s*경영\s*(산업)?\s*기사"),
    ("바이오 관련 기사", r"바이오\S{0,8}(?:산업)?기사|생물공학\s*기사"),
    ("제조기록서 검토", r"제조\s*(?:및\s*품질\s*관리\s*)?기록|제조\s*기록서|(?<![A-Za-z])(?:BMR|MBR|EBR|BPR)(?![A-Za-z])|배치\s*(?:기록|리뷰)|Batch\s*Record"),
    ("출하 승인", r"출하\s*(?:승인|판정|관리|허가)|Batch\s*Release|제품\s*출하"),
    ("문서 관리(SOP)", r"SOP|표준\s*작업|기준서|문서\s*관리|Document\s*Control|문서화"),
    ("일탈·CAPA", r"일탈|CAPA|시정\s*(및|·|/)?\s*예방|Deviation"),
    ("변경관리", r"변경\s*관리|Change\s*Control"),
    ("기준 이탈(OOS)", r"(?<![A-Za-z])OO[ST](?![A-Za-z])|기준\s*일탈"),
    ("적격성평가·밸리데이션", r"밸리데이션|발리데이션|Validation|적격성|Qualification|(?<![A-Za-z])(?:IQ|OQ|PQ|CSV)(?![A-Za-z])"),
    ("데이터 완전성", r"데이터\s*(?:완전성|무결성)|Data\s*Integrity|ALCOA|Part\s*11|(?<![A-Za-z])DI(?![A-Za-z])"),
    ("실사 대응", r"실사|실태\s*조사|감사\s*대응|Audit|오딧|Inspection"),
    ("자율점검", r"자율\s*점검|자체\s*점검|Self[\s-]*Inspection|내부\s*감사"),
    ("공급업체 평가", r"공급\s*(?:업체|자)|협력\s*(?:사|업체)|수탁|위탁|Vendor|Supplier"),
    ("연간 품질평가", r"연간\s*품질|품질\s*평가\s*(?:보고)?|(?<![A-Za-z])(?:APQR|APR|PQR|PQE)(?![A-Za-z])"),
    ("불만·회수", r"불만|클레임|회수|Complaint|Recall"),
    ("품질 위험관리", r"위험\s*(?:관리|평가)|(?<![A-Za-z])QRM(?![A-Za-z])|Risk"),
    ("GMP 교육", r"GMP\s*교육|교육\s*훈련|교육\s*관리"),
    ("cGMP·EU GMP", r"cGMP|EU[\s-]*GMP|PIC\s*/?\s*S|FDA|EMA|WHO"),
    ("무균 공정", r"무균|멸균|Aseptic|Sterile|주사제|배지\s*충전"),
    ("바이오의약품", r"바이오\s*의약|생물학적|백신|세포|항체|유전자"),
    ("허가·인허가", r"허가|인허가|(?<![A-Za-z])(?:RA|CTD)(?![A-Za-z])"),
    ("QMS·LIMS·MES", r"(?<![A-Za-z])(?:QMS|e?DMS|LIMS|MES|TrackWise|Veeva)(?![A-Za-z])"),
    ("ISO 13485·의료기기 GMP", r"13485|의료\s*기기\s*(?:제조\s*및\s*품질\s*관리|GMP)|(?<![A-Za-z])(?:QMSR|MDSAP)(?![A-Za-z])"),
    ("CE MDR·FDA 510(k)", r"(?<![A-Za-z])(?:MDR|IVDR|MDD)(?![A-Za-z])|CE\s*(?:인증|마크|마킹)|510\s*\(?k"),
    ("영어", r"영어|TOEIC|토익|OPIc|오픽|외국어|어학|영문|English"),
    ("엑셀·MS Office", r"엑셀|Excel|MS\s*-?\s*Office|오피스|파워포인트|(?<![A-Za-z])OA(?![A-Za-z])"),
    ("ERP·SAP", r"ERP|SAP"),
    ("운전면허", r"운전"),
    ("인근 거주", r"인근\s*거주|거주자"),
]
COMPANY_KEYWORDS = ["{name} 품질보증", "{name} QA"]
DISCOVERY_KEYWORDS = ["제약 품질보증", "제약 QA", "의약품 품질보증", "바이오 QA", "GMP QA", "제약 밸리데이션",
                      "의료기기 품질보증", "의료기기 QA", "의료기기 RA QA", "체외진단 QA", "ISO 13485 QA"]
W24_KEYWORDS = ["제약 품질보증", "의약품 QA", "제약 QA", "의료기기 품질보증", "의료기기 QA"]
# 묶음 공고와 '품질팀 채용'처럼 QA 인지 제목으로 알 수 없는 공고는 본문의 모집 직무에 이 말이 있을 때만 받는다
ROLE = re.compile(r"품질\s*보증|(?<![A-Za-z])Q\.?A(?![A-Za-z])|밸리데이션\s*(?:담당|업무|팀)|Quality\s*Assurance", re.I)
# 식약처 새 글: 부처 이름(식품의약품안전처)에 든 '의약품'은 세지 않고, 다른 품목만 다루는 글은 뺀다
AGENCY = re.compile(r"식품\s*의약품\s*안전\s*(?:처|청|평가원)|식품\s*[·‧ㆍ.,]\s*의약품(?:\s*분야)?")
OTHER_GOODS = re.compile(r"화장품|위생용품|축산물|유전자변형|인체조직|조직은행|수입식품|식품위생|건강기능식품|마약\s*(?:밀수|사범|중독)")


def news_title(title, words):
    """식약처 글 제목이 의약품이나 의료기기 글인지"""
    t = AGENCY.sub(" ", title)
    return bool(words.search(t)) and not (OTHER_GOODS.search(t) and "의약품" not in t and "의료기기" not in t)


CERTS = [
    ("KGMP", re.compile(r"K\s*-?\s*GMP|의약품\s*제조\s*및\s*품질\s*관리\s*기준", re.I)),
    ("cGMP", re.compile(r"(?<![A-Za-z])cGMP")),
    ("EU GMP", re.compile(r"EU\s*-?\s*GMP", re.I)),
    ("PIC/S", re.compile(r"PIC\s*/\s*S", re.I)),
    ("ISO 9001", re.compile(r"ISO\s*-?\s*9001", re.I)),
    ("ISO 14001", re.compile(r"ISO\s*-?\s*14001", re.I)),
    ("ISO 45001", re.compile(r"ISO\s*-?\s*45001", re.I)),
    ("ISO 13485", re.compile(r"ISO\s*-?\s*13485", re.I)),
    ("CE MDR", re.compile(r"CE\s*-?\s*(?:MDR|IVDR)|(?<![A-Za-z])(?:MDR|IVDR)(?![A-Za-z])")),
    ("MDSAP", re.compile(r"MDSAP", re.I)),
    ("ISO 37001", re.compile(r"ISO\s*-?\s*37001", re.I)),
]
# 회사 소식: 제약 업계지. 다섯 곳 모두 RSS 를 열어 두었고 robots.txt 가 막지 않는다
FEEDS = [
    ("히트뉴스", "https://www.hitnews.co.kr/rss/allArticle.xml"),
    ("팜뉴스", "https://www.pharmnews.com/rss/allArticle.xml"),
    ("의학신문", "https://www.bosa.co.kr/rss/allArticle.xml"),
    ("더바이오", "https://www.thebionews.net/rss/allArticle.xml"),
    ("의약뉴스", "http://www.newsmp.com/rss/allArticle.xml"),
]
# --backfill 때 읽는 기사 목록(한 쪽 20건, 갈래마다 20쪽까지만 보여 준다). 히트뉴스 제약, 바이오, 인허가와 더바이오 기업, 투자, 실적
NEWS_LISTS = [
    ("히트뉴스", "https://www.hitnews.co.kr/news/articleList.html?sc_sub_section_code=%s&page={page}&view_type=sm" % k, "https://www.hitnews.co.kr/news/articleView.html?idxno={no}",
     re.compile(r'<h4 class="titles"><a href="/news/articleView\.html\?idxno=(\d+)"[^>]*>(.*?)</a></h4>.*?<em class="info dated">(.*?)</em>', re.S)) for k in ("S2N16", "S2N17", "S2N20")
] + [
    ("더바이오", "https://www.thebionews.net/news/articleList.html?sc_section_code=%s&page={page}&view_type=sm" % k, "https://www.thebionews.net/news/articleView.html?idxno={no}",
     re.compile(r'<H2 class="titles">\s*<a href="/news/articleView\.html\?idxno=(\d+)"[^>]*>(.*?)</a>\s*</H2>.*?<em>(20\d\d\.\d\d\.\d\d)', re.S)) for k in ("S1N12", "S1N5", "S1N6")
]
FEED_CATS = [
    ("회수와 처분", r"회수|리콜|판매\s*중지|행정\s*처분|업무\s*정지|제조\s*정지|과징금|적발|부적합|고발|GMP\s*취소|적합\s*판정\s*취소|허가\s*취소|급여\s*정지|경고\s*서한|워닝\s*레터|Warning\s*Letter"),
    ("대표와 임원 인사", r"대표\s*(?:이사)?\s*(?:선임|취임|교체|내정|사임|사퇴|변경|발탁|승진)|신임\s*(?:대표|사장|CEO)|새\s*대표|각자\s*대표|사장\s*(?:선임|승진|취임)|임원\s*인사|(?:품질|생산|공장)\S{0,6}\s*(?:본부장|공장장|부사장|전무|상무)\s*(?:영입|선임|승진)|정기\s*인사"),
    ("GMP와 인증", r"GMP|PIC\s*/?\s*S|실태\s*조사|실사|ISO\s*\d+|MDSAP|CE\s*(?:MDR|IVDR|인증)|510\s*\(?k|FDA\s*(?:승인|인증|실사)|EMA|제조소\s*(?:승인|인증)|적합\s*판정|PQ\s*인증|사전\s*적격성"),
    ("실적", r"(?=.*(?:실적|매출|영업\s*이익|영업\s*손실|영업익|순이익|순손실|흑자|(?<![가-힣])적자))(?=.*(?:분기|반기|연간|\d\s*[억조]|\d\s*%|최대|증가|감소|흑자|(?<![가-힣])적자|돌파))"),
    ("공장과 투자", r"공장|증설|착공|준공|신축|생산\s*(?:라인|설비|기지|능력|시설)|설비\s*투자|스마트\s*팩토리|캐파|투자\s*유치|인수|합병|M&A|지분|IPO|상장\s*(?:추진|예비|심사)|CDMO|CMO|위탁\s*생산|수주|공급\s*계약"),
    ("허가와 신약", r"허가|승인|신약|바이오시밀러|개량\s*신약|제네릭|임상\s*3상|품목\s*(?:허가|승인)|기술\s*수출|라이선스"),
    ("채용", r"^(?!(?=.*(?:마케팅|영업|MR|디자인))(?!.*(?:품질|QA|QC|생산|연구|공채|전\s*직군|전\s*부문))).*(?:채용|공채|신입\s*사원|인턴\s*모집)"),
]
FEED_NOT = r"학술지|게재|논문|에디션|건강\s*식품|건기식|영양제|음료|뷰티|화장품|다이소|스킨부스터|필러|\[경력채용\]|경력\s*채용|봉사|기부|후원|캠페인|사회\s*공헌|장학|골프|마라톤|어워즈|어워드|브랜드\s*대상|소비자\s*대상|이벤트|할인|특가|팝업|광고\s*모델|CF|학술\s*대회|심포지엄|세미나|웨비나|부고|결혼|동정|인사이드|약국\s*(?:전용|한정)"
