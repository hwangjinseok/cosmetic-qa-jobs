"""화장품 품질 공고 수집기.

docs/data/companies.json 에 등록된 회사의 사람인 공고를 확인해
docs/data/postings.json 과 docs/data/status.json 을 갱신한다.

사용:
    python collector/collect.py              전체 수집
    python collector/collect.py --limit 3    앞의 3개 회사만(시험용)
    python collector/collect.py --no-discovery   새 회사 찾기 생략
"""
import argparse
from html import unescape
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

import side
import store
import work24

ROOT = side.ROOT
DATA = side.DATA
KST = timezone(timedelta(hours=9))

# 수집기 이름을 밝히고 접속한다. 일반 브라우저로 위장하지 않는다.
USER_AGENT = side.USER_AGENT
SEARCH_URL = "https://www.saramin.co.kr/zf_user/search/recruit?searchword={kw}&recruitPageCount=40"
VIEW_URL = "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx={idx}"
COMPANY_URL = "https://www.saramin.co.kr/zf_user/company-info/view?csn={csn}"
DETAIL_URL = "https://www.saramin.co.kr/zf_user/jobs/view?rec_idx={idx}"   # 마감 시간이 적힌 공고 상세
CLOSING = re.compile(r"<dt[^>]*>\s*마감일\s*</dt>\s*<dd>\s*(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})")
MAX_NEW_COMPANIES = 10   # 한 번에 새로 확인하는 회사 수 상한
AGENCY = re.compile(r"헤드헌팅|인재|파견|아웃소싱|인력|서치펌|채용대행")
# 회사 이름, 사람인 업종, 사업 내용으로 채용 대행사를 가린다
AGENCY_NAME = re.compile(r"맨파워|에이치알|(?<![A-Za-z])HR(?![A-Za-z])|(?<!리)[서써]치|헤드헌|커리어")
AGENCY_INDUSTRY = re.compile(r"고용 알선|인사관리|경영 컨설팅업")
AGENCY_BUSINESS = re.compile(r"헤드헌팅|채용대행|인사컨설팅")
# 회사 탭에 넣을 화장품 회사인지 볼 때 쓰는 낱말(화장비누는 화장품이다)
COSMETIC_COMPANY = re.compile(r"화장품|코스메틱|뷰티|cosmetic|비누", re.I)
DELAY_SEC = 2.5
BUDGET_SEC = (14 if side.PHARMA else 8) * 60    # 회사별 검색에 쓰는 시간 상한. 넘으면 남은 회사는 다음 실행으로 넘긴다(제약은 3시간에 한 번 돌아 더 길게)
# 실행 하나에 쓰는 시간 상한. 워크플로가 이 단계를 25분(제약 40분)에 끊는데, 끊기면 이번 결과가 통째로 버려진다.
# 그래서 이 시간이 지나면 남은 검색과 확인은 다음 실행으로 넘기고 지금까지의 결과부터 저장한다
TOTAL_SEC = (30 if side.PHARMA else 18) * 60
KEEP_CLOSED_DAYS = 365   # 마감한 지 이만큼 지난 공고는 목록에서 지운다
CAREERS_STALE_HOURS = 12   # careers.py(3시간에 한 번)가 이만큼 못 돌았으면 실패로 알린다

RETRY_WAIT = 6        # 접속이 끊기거나 늦으면 이만큼 쉬고 한 번만 더 받아 본다
RETRY_MAX = 5         # 지난번에 실패한 회사를 한 번에 몇 곳까지 먼저 다시 확인할지
RETRY_TRIES = 3       # 같은 회사를 연속 몇 번까지 먼저 다시 확인할지. 넘으면 제 차례를 기다린다

JK_SEARCH_URL = "https://www.jobkorea.co.kr/Search/?stext={kw}&tabType=recruit&Page_No={page}"
JK_VIEW_URL = "https://www.jobkorea.co.kr/Recruit/GI_Read/{idx}"
JK_PAGES = 2          # 검색어마다 읽는 쪽수(한 쪽에 20건)
# 검색 화면 본문에 함께 실려 오는 공고 자료에서 등록일과 접수 마감일을 읽는다
JK_ITEM = re.compile(r'\{\\"id\\":\\"(\d+)\\",\\"legacyJobNo\\"[^{}]*?\\"createdAt\\":\\"(\d{4}-\d{2}-\d{2})[^{}]*?'
                     r'\\"applicationPeriod\\":\{\\"start\\":\\"[^"\\]*\\",\\"end\\":\\"(\d{4}-\d{2}-\d{2})')
JK_VALID = re.compile(r'"validThrough":\s*"(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})')
JK_EDU = re.compile(r'"educationRequirements":\s*"([^"]*)"')
JK_EMP = re.compile(r'"employmentType":\s*"([^"]*)"')
JK_EMP_KO = {"FULL_TIME": "정규직", "CONTRACTOR": "계약직", "TEMPORARY": "계약직", "INTERN": "인턴", "PART_TIME": "파트타임"}

# 공고 상세에서 읽는 급여와 본문. 본문은 저장하지 않고, 아래 낱말이 나오는지만 남긴다
JK_BODY_URL = "https://www.jobkorea.co.kr/Recruit/GI_Read_Comt_Ifrm?Gno={idx}"
SR_SALARY = re.compile(r"<dt>\s*급여\s*</dt>\s*<dd>(.*?)</dd>", re.S)
JK_SALARY = re.compile(r'<meta name="description" content="[^"]*?급여\s*:\s*([^"]*?)\s*,\s*마감일')
SR_BODY = re.compile(r'<div class="user_content.*?(?=<div class="jv_cont jv_(?!detail))', re.S)
DETAIL_VER = 3   # 아래 낱말 목록을 바꾸면 올린다. 올리면 공고 상세를 한 번씩 다시 읽는다
TAGS = [
    ("CGMP·GMP", r"GMP|우수화장품"),
    ("ISO 22716", r"ISO\s*-?\s*22716"),
    ("ISO 9001", r"ISO\s*-?\s*9001"),
    ("맞춤형화장품조제관리사", r"조제\s*관리사"),
    ("화학분석기사·기능사", r"화학\s*분석\s*(기사|기능사|산업기사)|화학분석"),
    ("품질경영기사", r"품질\s*경영\s*(산업)?\s*기사"),
    ("책임판매관리자", r"책임\s*판매\s*관리자"),
    ("관련 전공", r"전공|학과"),
    ("실사·심사 대응", r"실사|심사\s*대응|감사\s*대응|Audit|오딧"),
    ("문서 관리(SOP·기준서)", r"SOP|기준서|표준서|문서\s*관리|문서\s*작성|제조기록"),
    ("일탈·CAPA", r"일탈|CAPA|시정\s*(및|·|/)?\s*예방"),
    ("변경관리", r"변경\s*관리"),
    ("밸리데이션", r"밸리데이션|validation|적격성"),
    ("클레임·고객 불만", r"클레임|불만|VOC|컴플레인"),
    ("협력사·외주 관리", r"협력\s*(사|업체)|외주|수탁"),
    ("원료·자재 입고검사", r"입고\s*검사|수입\s*검사|원료\s*검사|자재\s*검사|부자재"),
    ("공정·출하 검사", r"공정\s*검사|출하\s*(검사|승인)|완제품\s*검사"),
    ("안정성시험", r"안정성"),
    ("미생물 시험", r"미생물"),
    ("이화학·기기분석", r"이화학|기기\s*분석|HPLC|(?<![A-Za-z])GC(?![A-Za-z])|ICP|UV"),
    ("기능성화장품", r"기능성"),
    ("해외 인허가", r"CPNP|MoCRA|FDA|NMPA|위생허가|인허가|해외\s*인증"),
    ("표시·광고 검토", r"표시\s*[·/ㆍ]?\s*광고|표시\s*사항|라벨"),
    ("영어", r"영어|TOEIC|토익|OPIc|오픽|외국어|어학"),
    ("중국어", r"중국어|HSK"),
    ("엑셀·MS Office", r"엑셀|Excel|MS\s*-?\s*Office|오피스|파워포인트|(?<![A-Za-z])OA(?![A-Za-z])"),
    ("ERP·SAP", r"ERP|SAP|MES"),
    ("운전면허", r"운전"),
    ("인근 거주", r"인근\s*거주|거주자"),
]
TAGS = [(label, re.compile(rx, re.I)) for label, rx in TAGS]
# 본문을 담당업무, 자격요건, 우대사항 단락으로 나눌 때 찾는 소제목
SECTIONS = re.compile(
    r"(?P<work>담당\s*업무|주요\s*업무|업무\s*내용|수행\s*업무|직무\s*내용|모집\s*분야|모집\s*부문)"
    r"|(?P<must>자격\s*요건|지원\s*자격|자격\s*조건|자격\s*사항|필수\s*(?:요건|사항|조건)|응시\s*자격)"
    r"|(?P<plus>우대\s*(?:사항|조건|요건))"
    r"|(?P<etc>근무\s*조건|근무\s*환경|근무\s*형태|복리\s*후생|전형\s*절차|전형\s*방법|접수\s*기간|접수\s*방법|지원\s*방법|제출\s*서류|유의\s*사항|기타\s*사항)")

# 근무 조건. 본문과 함께, 공고 상세의 근무형태·근무일시·복리후생 칸에서도 찾는다
COND = [
    ("기숙사", r"기숙사|사택|숙소\s*(제공|지원|운영)|숙식\s*제공"),
    ("통근버스", r"통근\s*버스|셔틀\s*버스|통근\s*차량|출퇴근\s*(버스|차량)"),
    ("교대근무", r"[2-4]\s*교대|교대\s*(근무|제)|주\s*[/·ㆍ]?\s*야\s*간?\s*(2?\s*교대|근무)"),
    ("식사·식대", r"구내\s*식당|사내\s*식당|[조중석]식\s*(제공|지원)|식사\s*(제공|지원)|식대|식비"),
    ("정규직 전환", r"정규직\s*전환|전환\s*(가능|검토)|전환형"),
]
COND = [(label, re.compile(rx)) for label, rx in COND]
PROBATION = re.compile(r"수습\s*(?:기간)?\s*:?\s*\(?\s*(\d{1,2})\s*개월|수습")
SR_SUMMARY = re.compile(r'<div class="jv_cont jv_summary.*?(?=최저임금|<div class="jv_cont )', re.S)
SR_BENEFIT = re.compile(r'<div class="jv_cont jv_benefit.*?(?=근무지위치|<div class="jv_cont )', re.S)
JK_GUIDE = re.compile(r"모집요강.*?(?=접수기간|기업\s*정보|$)", re.S)

COMPANY_KEYWORDS = ["{name} 품질", "{name} QA"]
DISCOVERY_KEYWORDS = ["화장품 품질보증", "화장품 QA", "화장품 품질관리", "화장품 QC"]
DISCOVERY_PAGES = 3   # 사람인 검색어마다 읽는 쪽수(한 쪽에 40건)
W24_KEYWORDS = ["화장품 품질", "화장품 QC", "화장품 QA"]   # 고용24 검색어
CLOSED_MARK = re.compile(r"채용정보는\s*마감\s*되었습니다|마감되었습니다")   # 사람인, 잡코리아 공고 상세에 뜨는 마감 안내
LIVE_AFTER_HOURS = 20   # 검색에서 이만큼 안 보인 공고는 상세 화면에서 접수 중인지 확인한다
W24_AGENCY = re.compile(r"파트너스|컨설팅|스카우트|핸즈인핸즈|채용대행")   # 고용24에 다른 회사 공고를 대신 올리는 곳
# 제목에 직무가 적힌 공고는 묶음 공고로 보지 않는다
NAMED = re.compile(r"영업|마케팅|디자인|연구|개발|생산|제조|물류|구매|자재|회계|재무|인사|총무|상담|판매|매장|기획|홍보|법무|포장|설비|공무|매니저|담당자|엔지니어|R&D|(?<![A-Za-z])(?:MD|CS|SCM|IT)(?![A-Za-z])")
W24_BY_NAME = True   # 제목에 업종이 없어도 회사 이름이 회사 목록에 있으면 받는지

QUALITY_TITLE = re.compile(r"품질|QA|QC|Q\.A|Q\.C|검사원|완제품검사|GMP|이화학|미생물\s*(?:시험|검사|분석)|시험검사|밸리데이션", re.I)
# 여러 직무를 한 공고로 묶어 올린 제목. 제목에 품질이 없어도 본문의 모집 직무에 품질이 있으면 받는다
UMBRELLA = re.compile(r"수시|공개\s*채용|공채|신입\s*사원|경력\s*사원|신입.{0,8}경력|각\s*부문|전\s*부문|부문별|직무별|인재\s*(?:모집|채용)|사원\s*(?:모집|채용)")
# 모집 직무로 적힌 품질만 본다. "서비스 품질 관리", "일정·원가·품질 관리"처럼 다른 직무의 업무로 적힌 것은 뺀다
ROLE = re.compile(r"(?<!서비스\s)품질\s*(?:보증|경영|검사|팀|본부|부문|파트|담당)"
                  r"|(?<!서비스\s)품질\s*관리\s*(?:팀|부(?!서)|파트|담당|직|사원|원(?!가)|자(?!료)|책임|\(|Q[AC]|[:：]|신입|경력|모집|채용|[0-9○Oo]\s*명)"
                  r"|(?<![A-Za-z])Q[AC](?![A-Za-z])")
UMBRELLA_MAX = 12 if side.PHARMA else 4   # 한 번에 본문을 열어 보는 묶음 공고 수 상한(제약은 몇 시간에 한 번 돌아 더 많이 연다)
COSMETIC = re.compile(r"화장품|코스메틱|뷰티|cosmetic", re.I)
if side.PHARMA:   # 제약 쪽: 검색어, 받는 제목, 본문에서 찾는 낱말을 제약 QA 것으로 바꾼다
    TAGS = [(label, re.compile(rx, re.I)) for label, rx in side.TAGS]
    COMPANY_KEYWORDS, DISCOVERY_KEYWORDS, W24_KEYWORDS = side.COMPANY_KEYWORDS, side.DISCOVERY_KEYWORDS, side.W24_KEYWORDS
    QUALITY_TITLE, ROLE, COSMETIC = side.QA, side.ROLE, side.PHARMA_WORD

EXTRACT_JS = """els => els.map(e => ({
  title: (e.querySelector('.job_tit a')?.innerText || '').trim(),
  corp: (e.querySelector('.corp_name a')?.innerText || '').trim(),
  corp_href: e.querySelector('.corp_name a')?.getAttribute('href') || '',
  date: (e.querySelector('.job_date .date')?.innerText || '').trim(),
  cond: [...e.querySelectorAll('.job_condition > span')].map(s => s.innerText.trim()),
  sector: (e.querySelector('.job_sector')?.innerText || '').trim(),
  idx: e.getAttribute('value') || ''
}))"""


JK_EXTRACT_JS = r"""els => els.map(e => {
  const t = e.querySelector('a[data-sentry-component="Title"]');
  const title = (t?.innerText || '').trim();
  const href = t?.getAttribute('href') || '';
  const chips = [...e.querySelectorAll('[data-sentry-component="GrayChip"]')].map(c => c.innerText.trim());
  const corp = [...e.querySelectorAll('a[href*="GI_Read"]')].map(a => a.innerText.trim()).filter(x => x && x !== title)[0] || '';
  return {idx: (href.match(/GI_Read\/(\d+)/) || [])[1] || '', title, corp, region: chips[0] || '', sector: chips[1] || '', text: e.innerText || ''};
})"""


COMPANY_JS = r"""() => {
  const items = [...document.querySelectorAll('.company_summary_item')].map(e => (e.textContent || '').replace(/\s+/g, ' ').trim());
  const dl = {};
  document.querySelectorAll('dl dt').forEach(dt => {
    const dd = dt.nextElementSibling;
    if (dd) dl[dt.textContent.trim()] = (dd.textContent || '').replace(/\s+/g, ' ').trim();
  });
  return {form: items.find(t => t.includes('기업형태')) || '', industry: dl['업종'] || '', address: dl['주소'] || ''};
}"""


def csn_of(item):
    m = re.search(r"csn=([^&]+)", item.get("corp_href", ""))
    return urllib.parse.unquote(m.group(1)) if m else ""


def auto_id(csn):
    return "s-" + hashlib.md5(csn.encode()).hexdigest()[:10]


def group_of(form):
    # 사람인의 "1000대기업"은 매출 순위 표시라 기업 규모가 아니다. "1000대기업, 중소기업"은 중소기업
    form = form.replace("1000대기업", "")
    if "대기업" in form:
        return "대기업"
    if "중견기업" in form:
        return "중견기업"
    if re.search(r"중소기업|스타트업|벤처", form):
        return "중소기업"
    return "기타"


def fetch_company(page, csn, name):
    resp = page.goto(COMPANY_URL.format(csn=urllib.parse.quote(csn)), wait_until="domcontentloaded", timeout=30000)
    if resp is None or resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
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


def on_topic(name, industry, business):
    """회사 탭에 넣을 회사인지. 화장품 쪽은 화장품, 제약 쪽은 의약품을 만들거나 다루는 회사"""
    if side.PHARMA:
        return side.on_topic(name, industry, business)
    return bool(COSMETIC_COMPANY.search(" ".join([name, industry, business])))


def other_companies(lists, known, skip=()):
    """직접 조사하지 않은 회사 가운데 이름으로 찾아볼 곳. 식약처, 협회 목록과 공고에서 들어온 회사이고 이름이 같으면 한 번만 넣는다"""
    out, seen = [], set(known)
    for c in lists:
        k = norm(c["name"])
        if len(k) < 2 or k in seen or c.get("agency") or c.get("not_cosmetic") or c["id"] in skip or c["name"] in skip:
            continue
        seen.add(k)
        out.append(c)
    return out


def same_firm(item, name, want, info, lookup):
    """이름으로 찾은 공고가 정말 그 회사 것인지. 사람인 회사 번호가 같거나, 다르면 그 번호의 회사가 같은 업종일 때만 받는다"""
    if norm(item["corp"]) != norm(name):
        return False
    csn = csn_of(item)
    if not csn:
        return False
    if csn == want:
        return True
    i = info.get(auto_id(csn))
    if not i:
        i = lookup(csn) or {}
    return on_topic("", i.get("industry", ""), i.get("business", ""))


def on_topic_title(titles):
    return bool((re.compile(r"제약|의약|GMP|세포|백신|바이오\s*의약|의료\s*기기|체외\s*진단|13485", re.I) if side.PHARMA else COSMETIC_COMPANY).search(titles))


def maybe_bundle(title, names):
    """본문을 열어 봐야 품질 직무가 있는지 알 수 있는 제목인지"""
    if UMBRELLA.search(title) and bare_title(title, names):
        return True
    # 제약은 QA 만 받는다. '품질팀 신입 채용'처럼 QA 인지 QC 인지 안 적힌 제목은 본문을 보고 정한다
    return side.PHARMA and "품질" in title and not side.qc_only(title)


def mark_companies(auto, info, postings, listed=()):
    """공고에서 자동으로 들어온 회사에 채용 대행사(agency), 화장품 회사가 아닌 회사(not_cosmetic) 표시를 한다.

    화장품 회사로 보는 근거: 식약처, 협회 목록에 있거나, 회사 이름, 사람인 업종과 사업 내용 중 한 곳에 화장품이 나온다.
    표시된 회사는 회사 탭에 나오지 않는다. 기업정보가 뒤에 채워져 근거가 생기면 다시 나온다.
    돌려주는 값: 공고 제목에도 화장품이 없는 not_cosmetic 회사의 id. 이 회사들의 공고는 공고 목록에도 넣지 않는다.
    """
    def loose(name):   # 남방에프.씨 와 남방에프씨 처럼 점만 다른 이름을 같은 회사로 본다
        return re.sub(r"[.·\-]", "", norm(name))
    listed = {loose(n) for n in listed}
    titles = {}
    for p in postings:
        titles.setdefault(p.get("company_id"), []).append(p.get("title", ""))
    off_topic = set()
    for c in auto:
        i = info.get(c["id"], {})
        industry = c.get("business", "") + " " + i.get("industry", "")
        business = i.get("business", "")
        c["agency"] = bool(AGENCY_NAME.search(c["name"]) or (side.PHARMA and side.AGENCY_NAME.search(c["name"])) or AGENCY.search(industry) or AGENCY_INDUSTRY.search(industry)
                           or AGENCY_BUSINESS.search(business))
        c["not_cosmetic"] = (not c["agency"] and loose(c["name"]) not in listed and not on_topic(c["name"], industry, business))
        if c["not_cosmetic"] and not on_topic_title(" ".join(titles.get(c["id"], []))):
            off_topic.add(c["id"])
    return off_topic


def classify(title):
    """제목에 적힌 말 그대로 나눈다. 품질보증, QA 는 QA. 품질관리, QC, 검사는 QC. 둘 다 적혀 있으면 QA/QC."""
    t = re.sub(r"\s", "", title).upper()
    both = bool(re.search(r"QAC|QA/C", t))
    qa = both or bool(re.search(r"품질보증|QA|Q\.A|밸리데이션", t))
    qc = both or bool(re.search(r"품질관리|QC|Q\.C|품질검사|검사원|입고검사|완제품검사|미생물|이화학|시험검사", t))
    if qa and qc:
        return "QA/QC"
    if side.PHARMA:   # 제약 쪽에는 QA 공고만 들어온다. QC 만 뽑는 제목이면 QC 로 적어 뒤에서 뺀다
        return "QC" if side.qc_only(title) else "QA"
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
    # 연도가 없으므로 오늘에서 60일 전 ~ 305일 뒤 사이에 드는 해로 읽는다.
    # 1월 1일에 본 "12/31" 은 어제이고, 12월에 본 "02/29" 는 다음 해(윤년)다
    for year in (today.year - 1, today.year, today.year + 1):
        try:
            d = date(year, month, day)
        except ValueError:
            continue
        if today - timedelta(days=60) <= d <= today + timedelta(days=305):
            return d
    return None


def parse_posted(sector):
    m = re.search(r"(?:등록일|수정일)\s*(\d{2})/(\d{2})/(\d{2})", sector)
    if not m:
        return None
    return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}"


def to_record(item, company, today):
    cond = item["cond"] + ["", "", "", ""]
    region, career, education, employment = cond[0], cond[1], cond[2], cond[3]
    # "오늘마감", "내일마감" 은 그 화면을 읽은 날을 기준으로 읽는다(자정을 넘겨 도는 실행에서 하루 앞당겨지지 않게)
    deadline = parse_deadline(item["date"], item.get("read_on") or today)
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


def fetch(page, url):
    """화면 하나를 받는다. 접속이 끊기거나 늦으면 잠깐 쉬고 한 번만 더 받아 본다.
    접근을 거절하는 응답(403, 429)은 다시 두드리지 않는다."""
    for attempt in (1, 2):
        try:
            resp = page.goto(url, wait_until="domcontentloaded", timeout=30000)
            if resp is not None and resp.status in (403, 429):
                return resp
            if resp is None or resp.status != 200:
                raise RuntimeError(f"HTTP {resp.status if resp else '응답 없음'}")
            return resp
        except Exception:
            if attempt == 2:
                raise
            time.sleep(RETRY_WAIT)


def jk_search(page, keyword, pageno):
    resp = fetch(page, JK_SEARCH_URL.format(kw=urllib.parse.quote(keyword), page=pageno))
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    dates = {m.group(1): (m.group(2), m.group(3)) for m in JK_ITEM.finditer(page.content())}
    out = []
    for i in page.eval_on_selector_all('[data-sentry-component="CardJob"]', JK_EXTRACT_JS):
        if not i["idx"] or not i["title"]:
            continue
        i["posted"], i["end"] = dates.get(i["idx"], (None, None))
        out.append(i)
    # 화면은 받았는데 공고가 한 건도 없으면 화면 구성이 바뀌었거나 막힌 것이다. '공고가 없다'로 받아들이지 않는다
    if pageno == 1 and not out:
        raise RuntimeError("검색 결과에서 공고를 한 건도 읽지 못함")
    if out and not any(i["posted"] or i["end"] for i in out):
        raise RuntimeError("검색 결과에서 등록일과 마감일을 읽지 못함")
    return out


def jk_record(item, owner):
    """owner: (회사 id, 표시 이름, 직접 넣은 회사인지) 또는 None"""
    career = ""
    for line in item["text"].split("\n"):
        line = line.strip().split("•")[0].strip()
        if re.match(r"신입|경력", line) and "지원 가능" not in line and len(line) <= 14:
            career = line
    end = item["end"] if item["end"] and item["end"] < "2060" else None   # 상시채용은 먼 날짜로 적혀 있다
    if side.PHARMA:   # 긴 이름이 괄호 안에서 잘려 온 것
        item["corp"] = re.sub(r"\s*\([^)]*$", "", item["corp"]) or item["corp"]
    region = item["region"]
    return {
        "id": "jobkorea-" + item["idx"],
        "source": "잡코리아",
        "company_id": owner[0] if owner else None,
        "company": owner[1] if owner else re.sub(r"\(주\)|㈜|주식회사|(?<=[가-힣)㈜])[A-Z]{2,6}\s*그룹\s*$", "", item["corp"]).strip(),
        "registered": bool(owner and owner[2]),
        "title": item["title"],
        "job": classify(item["title"]),
        "entry": ("신입" in career) or ("경력무관" in career),
        "career": career,
        "education": "",
        "employment": "",
        "region": region,
        "sido": region.split(" ")[0] if region else "",
        "deadline": end,
        "deadline_text": "" if end else "상시채용",
        "posted": item["posted"],
        "url": JK_VIEW_URL.format(idx=item["idx"]),
    }


def company_key(rec):
    """회사 이름 표기가 출처마다 조금씩 다른 것을 맞춘다: 괄호 안 영문 이름, 가운뎃점·마침표."""
    return re.sub(r"[\W_]", "", norm(re.sub(r"\(.*?\)|（.*?）", "", rec["company"]))).lower()


# 같은 공고를 [회사 이름], [브랜드], [팀] 머리말만 달리해 올린 것도 같은 공고로 본다.
# 머리말에 직무가 적힌 경우([QA], [QC], [1공장])는 직무가 다르면 다른 공고다
TAG = re.compile(r"\[[^\]]*\]")
TAG_ROLE = re.compile(r"Q[AC]|RA|미생물|이화학|포장재|원료|완제품|반제품|연구|생산|제조|영업|마케팅|물류|구매|\d+\s*공장", re.I)


def dup_key(title):
    bare = re.sub(r"[\W_]", "", TAG.sub(" ", title)).lower()
    return bare or re.sub(r"[\W_]", "", title).lower()


def tag_roles(title):
    return {m.upper().replace(" ", "") for tag in TAG.findall(title) for m in TAG_ROLE.findall(tag)}


def same_tags(a, b):
    x, y = tag_roles(a["title"]), tag_roles(b["title"])
    return not x or not y or x == y


def same_company(a, b):
    if a.get("company_id") and a.get("company_id") == b.get("company_id"):
        return True
    x, y = company_key(a), company_key(b)
    if not x or not y:
        return False
    if x == y:
        return True
    # 잡코리아는 긴 회사 이름을 잘라서 보여 준다. 짧은 쪽이 잡코리아 공고일 때만 앞부분이 같으면 같은 회사로 본다
    # (코스맥스와 코스맥스네오처럼 이름이 이어지는 다른 회사를 한 회사로 보지 않게)
    cut, full, short = (x, y, a) if len(x) < len(y) else (y, x, b)
    return short.get("source") == "잡코리아" and len(cut) >= 4 and full.startswith(cut)


# 묶음 공고 후보: 제목에서 회사 이름과 "2026년 하반기 신입 및 경력사원 채용" 같은 말을 빼면 남는 것이 없는 공고.
# 직무나 부서가 적힌 공고("RA 인허가 경력사원 모집")는 그 직무만 뽑는 공고다
FILLER = re.compile(r"\d+|년도?|월|차|분기|상반기|하반기|신입|경력|인턴|사원|직원|인재|수시|상시|공개|공채|대졸|채용|모집|영입|각|전|부문별?|직무별?|분야별?"
                    r"|및|무관|정규직|계약직|전환형|체험형|연계형|그룹|대규모|[\W_]")


def bare_title(title, names=()):
    t = title
    for n in sorted((n for n in names if n), key=len, reverse=True):
        t = re.sub(re.escape(n), "", t, flags=re.I)
        t = re.sub(re.escape(re.sub(r"\(주\)|㈜|주식회사", "", n).strip()) or "$^", "", t, flags=re.I)
    return len(FILLER.sub("", t)) <= 1


def same_job_key(rec):
    return norm(rec["company"]) + "|" + re.sub(r"[\W_]", "", rec["title"]).lower()


def title_key(title):
    """재공고를 가릴 때 쓰는 제목. 연도, 월, 차수와 기호를 뺀다."""
    t = re.sub(r"\d+\s*(?:년|월|차|분기|기)|20\d\d", "", title)
    return re.sub(r"[\W_]", "", t).lower()


def search(page, keyword, pageno=1):
    url = SEARCH_URL.format(kw=urllib.parse.quote(keyword)) + (f"&recruitPage={pageno}" if pageno > 1 else "")
    resp = fetch(page, url)
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    title = page.title()
    if "사람인" not in title:
        raise RuntimeError(f"예상과 다른 페이지: {title[:40]}")
    items = page.eval_on_selector_all(".item_recruit", EXTRACT_JS)
    day = datetime.now(KST).date()
    items = [i for i in items if i["idx"] and i["title"] and i["corp"]]
    for i in items:
        i["read_on"] = day   # 이 화면을 읽은 날
    return items


def plain(html):
    """HTML 에서 글자만 남긴다."""
    t = re.sub(r"<(script|style)\b.*?</\1>", " ", html, flags=re.S | re.I)
    t = unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t.replace("\xa0", " ")).strip()


def clean_pay(text):
    """급여 칸에 딸려 오는 최저임금 안내 같은 글자를 떼어 낸다."""
    text = re.split(r"\s*(근무형태\s*)?상세\s*보기|\s*최저임금", text)[0]
    return re.sub(r"\s+(?=만?원)", "", text).strip()


def read_body(rec, text, around=""):
    """본문에 나오는 낱말을 표시해 둔다. 본문이 그림뿐이라 글자가 거의 없으면 tags 를 비워 둔다(None).
    around 는 본문 밖의 근무형태·근무일시·복리후생 칸 글자로, 근무 조건을 찾을 때만 함께 본다."""
    text = re.sub(r"상세내용을 입력하세요", " ", text)
    both = around + " " + text
    rec["cond"] = [label for label, rx in COND if rx.search(both)]
    m = PROBATION.search(around) or PROBATION.search(text)
    if m:
        rec["cond"].append("수습 " + str(int(m.group(1))) + "개월" if m.group(1) and 0 < int(m.group(1)) <= 12 else "수습기간")
    rec["tags"] = [label for label, rx in TAGS if rx.search(text)] if len(text) >= 80 else None
    # 소제목이 있는 공고는 단락별로도 남긴다. 소제목이 없으면 그 단락 값은 None
    parts = {"work": "", "must": "", "plus": ""}
    marks = [(m.start(), m.end(), m.lastgroup) for m in SECTIONS.finditer(text)] if rec["tags"] is not None else []
    for i, (a, b, name) in enumerate(marks):
        seg = text[b: marks[i + 1][0] if i + 1 < len(marks) else len(text)]
        if name == "must" and i + 1 < len(marks) and marks[i + 1][2] == "plus" and len(seg.strip(" 및/·,ㆍ&")) < 4:
            name = "both"   # "자격요건 및 우대사항" 처럼 한 제목으로 묶인 경우
            seg = text[marks[i + 1][1]: marks[i + 2][0] if i + 2 < len(marks) else len(text)]
        for key in (("must", "plus") if name == "both" else (name,)):
            if key in parts:
                parts[key] += " " + seg
    for key, seg in parts.items():
        rec["tags_" + key] = [label for label, rx in TAGS if rx.search(seg)] if len(seg.strip()) >= 10 else None
    rec["detail_v"] = DETAIL_VER


def closing_time(page, rec):
    """공고 상세에 적힌 마감 일시를 (날짜, 시각) 으로 돌려준다. 적혀 있지 않으면 (None, None).
    같은 화면에 있는 급여와 본문 낱말도 rec 에 채운다."""
    idx = rec["id"].split("-")[1]
    if rec["source"] == "잡코리아":
        resp = fetch(page, JK_VIEW_URL.format(idx=idx))
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        html = page.content()
        edu, emp = JK_EDU.search(html), JK_EMP.search(html)
        if edu and not rec.get("education"):
            rec["education"] = edu.group(1)
        if emp and not rec.get("employment"):
            rec["employment"] = JK_EMP_KO.get(emp.group(1), "")
        pay = JK_SALARY.search(html)
        rec["salary"] = clean_pay(unescape(pay.group(1))) if pay else ""
        m = JK_VALID.search(html)
        when = (m.group(1), m.group(2)) if m else (None, None)
        guide = JK_GUIDE.search(plain(html))
        time.sleep(DELAY_SEC)
        resp = fetch(page, JK_BODY_URL.format(idx=idx))   # 본문은 따로 받는 화면에 있다
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        read_body(rec, plain(page.content()), guide.group(0) if guide else "")
        return when
    resp = fetch(page, DETAIL_URL.format(idx=idx))
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    html = page.content()
    pay = SR_SALARY.search(html)
    rec["salary"] = clean_pay(plain(pay.group(1))) if pay else ""
    body = SR_BODY.search(html)
    read_body(rec, plain(body.group(0)) if body else "",
              " ".join(plain(x.group(0)) for x in (SR_SUMMARY.search(html), SR_BENEFIT.search(html)) if x))
    m = CLOSING.search(html)
    if not m:
        return None, None
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}", f"{m.group(4)}:{m.group(5)}"


def open_page(browser):
    """공고와 기업정보는 본문 문서에 다 들어 있으므로 문서만 받는다.
    그림, 글꼴, 광고와 통계 스크립트는 받지 않아 사람인 쪽 부담도 줄인다."""
    ctx = browser.new_context(locale="ko-KR", user_agent=USER_AGENT, java_script_enabled=False)
    ctx.route("**/*", lambda r: r.continue_() if r.request.resource_type == "document" else r.abort())
    return ctx.new_page()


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
    store.write_text(DATA / name, json.dumps(obj, ensure_ascii=False, indent=1) + "\n")


SITE_URL = "https://hwangjinseok.github.io/cosmetic-qa-jobs/" + ("pharma/" if side.PHARMA else "")


def write_feed(postings):
    """새 공고 RSS(docs/data/feed.xml). 접수 중인 공고를 새로 찾은 순서로 50건 싣는다."""
    from email.utils import format_datetime
    from xml.sax.saxutils import escape
    rows = sorted((r for r in postings if r["status"] == "open"), key=lambda r: r["first_seen"], reverse=True)[:50]
    items = []
    for r in rows:
        end = (r["deadline"][5:].replace("-", ".") + " 마감") if r.get("deadline") else (r.get("deadline_text") or "")
        desc = " · ".join(x for x in [r.get("job"), r.get("career"), r.get("region"), r.get("employment"), end, r.get("source")] if x)
        items.append("<item><title>%s</title><link>%s</link><guid isPermaLink=\"false\">%s</guid><pubDate>%s</pubDate><description>%s</description></item>" % (
            escape(r["company"] + " | " + r["title"]), escape(r["url"]), escape(r["id"]),
            format_datetime(datetime.fromisoformat(r["first_seen"])), escape(desc)))
    built = format_datetime(datetime.now(KST))
    head = ('<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0"><channel><title>%s 새 공고</title>'
            "<link>%s</link><description>%s</description><language>ko</language><lastBuildDate>%s</lastBuildDate>" % (side.NAME, SITE_URL, "제약 QA 공고" if side.PHARMA else "화장품 QA, QC 공고", built))
    lines = list(head) + items + ["</channel></rss>", ""]
    store.write_text(DATA / "feed.xml", chr(10).join(lines))


WATCHED = ["title", "deadline", "career", "education", "employment", "region"]


def last_alive(rec):
    """검색에서 마지막으로 본 때와 공고 상세에서 접수 중임을 확인한 때 가운데 나중 것."""
    return datetime.fromisoformat(max(rec["last_seen"], rec.get("alive_at") or ""))


def title_in(rec, text):
    """상세 화면 글자에 이 공고의 제목이 들어 있는지. 로그인 화면이나 안내 화면을 공고 화면으로 잘못 보지 않으려고 본다."""
    key = re.sub(r"[\W_]", "", rec["title"]).lower()
    return bool(key) and key in re.sub(r"[\W_]", "", text).lower()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--batch", type=int, default=0, help="이번에 확인할 회사 수. 지난번에 멈춘 곳부터 이어서 돈다")
    ap.add_argument("--others", type=int, default=0, help="직접 조사하지 않은 회사 가운데 이번에 이름으로 찾아볼 수")
    ap.add_argument("--no-discovery", action="store_true")
    ap.add_argument("--discovery-only", action="store_true")
    ap.add_argument("--times", type=int, default=15, help="이번에 마감 시간을 확인할 공고 수 상한")
    ap.add_argument("--live", type=int, default=15, help="이번에 접수 중인지 확인할 공고 수 상한")
    ap.add_argument("--retry-only", action="store_true", help="지난번에 실패한 회사만 다시 확인")
    ap.add_argument("--no-jobkorea", action="store_true")
    args = ap.parse_args()

    now = datetime.now(KST)
    today = now.date()
    stamp = now.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    began = time.time()

    def late():
        return time.time() - began > TOTAL_SEC

    companies = load("companies.json", [])
    everyone = list(companies)
    try:
        prev_status = load("status.json", {})
    except ValueError:   # 깨진 파일이면 처음부터 다시 돈다. 잃는 것은 돌던 순서와 실패 횟수뿐이다
        prev_status = {}
    if not isinstance(prev_status, dict):
        prev_status = {}
    cursor = int(prev_status.get("cursor", 0)) % max(len(everyone), 1)
    prev_src = {s["company_id"]: s for s in prev_status.get("sources", []) if s.get("company_id")}

    def fails_of(cid):
        s = prev_src.get(cid, {})
        return s.get("fails", 0 if s.get("ok", True) else 1)

    # 지난번에 실패한 회사는 다음 실행에서 먼저 다시 확인한다. 연속 RETRY_TRIES 번까지만
    retry = [c for c in everyone if 0 < fails_of(c["id"]) < RETRY_TRIES]
    batch_ids = set()
    if args.batch:
        # 회사 목록을 한 묶음씩 돌아가며 확인한다. 한 바퀴 돌면 처음으로 돌아온다
        batch = [everyone[(cursor + i) % len(everyone)] for i in range(min(args.batch, len(everyone)))]
        batch_ids = {c["id"] for c in batch}
        companies = [c for c in retry if c["id"] not in batch_ids][:RETRY_MAX] + batch
    if args.retry_only:
        companies = retry
    if args.limit:
        companies = companies[: args.limit]
    if args.discovery_only:
        companies = []
    auto = load("companies_auto.json", [])
    auto_ids = {c["id"] for c in auto}
    pending = {}          # 새로 본 회사: id -> (csn, 이름)
    bundles = {}          # 묶음 공고 후보: 공고 id -> (검색 결과, 회사)
    bundle_seen = load("bundles.json", {})   # 본문을 열어 본 묶음 공고: 공고 id -> 품질 직무가 있는지
    if bundle_seen.get("_v") != 2:   # 판정 기준을 고쳤으므로 있다고 본 것은 다시 확인한다
        bundle_seen = {k: v for k, v in bundle_seen.items() if v is False}
        bundle_seen["_v"] = 2
    by_alias = {}
    for c in load("companies.json", []):
        for a in c["aliases"]:
            by_alias[norm(a)] = c

    # 잡코리아 공고의 회사 이름으로 회사를 찾는 표: 이름 -> (id, 표시 이름, 직접 넣은 회사인지)
    owners = {}
    for c in load("companies_kcia.json", []) + load("companies_gmp.json", []) + auto:
        if not c.get("agency"):
            owners[norm(c["name"])] = (c["id"], re.sub(r"\(주\)|㈜|주식회사", "", c["name"]).strip(), False)
    for a, c in by_alias.items():
        owners[a] = (c["id"], c["name"], True)

    info = load("company_info.json", {})   # enrich.py 가 채운 회사별 기업정보(사람인 회사 번호 포함)
    others = other_companies(load("companies_kcia.json", []) + load("companies_gmp.json", []) + auto, by_alias, side.skip_names(DATA))
    cursor_others, others_done = int(prev_status.get("cursor_others", 0)) % max(len(others), 1), 0
    old = {p["id"]: p for p in load("postings.json", [])}
    jk_ok = False
    w_ok = False
    found = {}            # id -> record
    checked_ok = set()    # 이번에 확인에 성공한 company_id
    discovery_ok = False
    sources = []
    down = set()          # 이번에 검색을 읽지 못한 곳
    sr_pages, sr_cards = 0, 0       # 이번에 받은 사람인 검색 화면 수와 거기서 읽은 공고 수
    first_pages, first_cards = 0, 0   # 그 가운데 새 회사 찾기 검색어의 첫 쪽
    sr_silent = False     # 사람인 검색 화면은 받았는데 공고를 한 건도 읽지 못했는지

    with sync_playwright() as p:
        browser = launch(p)
        page = open_page(browser)

        streak, blocked, started = 0, False, time.time()
        for c in companies:
            if time.time() - started > BUDGET_SEC:
                print("시간 상한에 걸려 남은 회사는 다음 실행으로 넘김", flush=True)
                break
            ok, count, err = True, 0, ""
            for tmpl in COMPANY_KEYWORDS:
                kw = tmpl.format(name=c["name"])
                try:
                    items = search(page, kw)
                    sr_pages += 1
                    sr_cards += len(items)
                    for item in items:
                        if (by_alias.get(norm(item["corp"])) or {}).get("id") != c["id"]:
                            continue
                        # 이름만 같은 다른 회사의 공고는 받지 않는다
                        want = info.get(c["id"], {}).get("csn")
                        if want and csn_of(item) and csn_of(item) != want:
                            continue
                        if not QUALITY_TITLE.search(item["title"]):
                            if maybe_bundle(item["title"], [c["name"]] + list(c.get("aliases") or [])):
                                bundles["saramin-" + item["idx"]] = (item, c)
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
            sources.append({"company_id": c["id"], "name": c["name"], "ok": ok, "found": count, "error": err, "at": stamp,
                            "fails": 0 if ok else fails_of(c["id"]) + 1})
            print(("OK  " if ok else "FAIL"), c["name"], count, err, flush=True)
            if streak >= 3:   # 사람인에 접속이 안 되는 상태면 더 두드리지 않는다
                blocked = True
                print("연속 실패로 수집 중단", flush=True)
                break

        # 직접 조사하지 않은 회사도 이름으로 조금씩 돌아가며 찾는다. 제목에 화장품(제약)이라는 말이 없는 공고는 검색어로는 안 잡힌다
        if args.others and others and not blocked:
            from enrich import Saramin   # 회사 정보 화면을 읽는 곳은 enrich.py 한 곳에 둔다

            def lookup(csn):
                time.sleep(DELAY_SEC)
                return Saramin(page).info(csn)

            ocount, oerr, streak = 0, "", 0
            for i in range(min(args.others, len(others))):
                if late() or time.time() - started > BUDGET_SEC:
                    break
                c = others[(cursor_others + i) % len(others)]
                try:
                    items = search(page, c["name"])
                    sr_pages += 1
                    sr_cards += len(items)
                    for item in items:
                        quality = QUALITY_TITLE.search(item["title"])
                        if not quality and not maybe_bundle(item["title"], [c["name"]]):
                            continue
                        if "saramin-" + item["idx"] in found or not same_firm(item, c["name"], info.get(c["id"], {}).get("csn"), info, lookup):
                            continue
                        if not quality:
                            bundles.setdefault("saramin-" + item["idx"], (item, None))
                            continue
                        rec = to_record(item, None, today)
                        if rec["company_id"] not in auto_ids:
                            pending[rec["company_id"]] = (csn_of(item), rec["company"])
                        found[rec["id"]] = rec
                        ocount += 1
                    streak = 0
                except Exception as e:
                    oerr, streak = str(e).splitlines()[0][:120], streak + 1
                    print("FAIL 회사 이름 검색", c["name"], oerr, flush=True)
                others_done = i + 1
                time.sleep(DELAY_SEC)
                if streak >= 3:
                    blocked = True
                    break
            sources.append({"company_id": None, "name": "그 밖의 회사 이름 검색", "ok": not blocked, "found": ocount, "error": oerr if blocked else "", "at": stamp})
            print(("FAIL" if blocked else "OK  "), "그 밖의 회사 이름 검색", others_done, "곳", ocount, flush=True)

        if blocked:
            down.add("사람인")
        if not args.no_discovery and not blocked:
            discovery_ok = True
            dcount, derr = 0, ""
            short = set()
            for kw, pageno in [(k, n) for k in DISCOVERY_KEYWORDS for n in range(1, DISCOVERY_PAGES + 1)]:
                if (kw, pageno - 1) in short:
                    continue   # 앞 쪽이 다 차지 않았으면 다음 쪽은 없다
                if late():
                    discovery_ok, derr = False, derr or "시간이 모자라 다 읽지 못함"
                    break
                try:
                    items = search(page, kw, pageno)
                    sr_pages += 1
                    sr_cards += len(items)
                    if pageno == 1:
                        first_pages += 1
                        first_cards += len(items)
                    if len(items) < 40:
                        short.add((kw, pageno))
                        short.update((kw, n) for n in range(pageno, DISCOVERY_PAGES + 1))
                    for item in items:
                        if not QUALITY_TITLE.search(item["title"]):
                            if side.PHARMA and COSMETIC.search(item["title"] + " " + item["sector"] + " " + item["corp"]) and maybe_bundle(item["title"], [item["corp"]]):
                                bundles.setdefault("saramin-" + item["idx"], (item, by_alias.get(norm(item["corp"]))))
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
                    derr = derr or str(e).splitlines()[0][:120]
                    print("FAIL 새 회사 찾기", kw, str(e).splitlines()[0][:120])
                time.sleep(DELAY_SEC)
            # 검색어마다 수십 건씩 나오는 검색이다. 첫 쪽들을 받았는데 공고가 한 건도 없으면 화면 구성이 바뀌었거나 막힌 것이므로
            # '공고가 없다'로 받아들이지 않고 실패로 적는다. 건수가 줄어든 것만으로는 실패로 보지 않는다
            if first_pages and not first_cards:
                discovery_ok, derr, sr_silent = False, "검색 결과에서 공고를 한 건도 읽지 못함", True
                print("FAIL 새 회사 찾기", derr, flush=True)
            if not discovery_ok:
                down.add("사람인")

            # 묶음 공고: 본문을 한 번만 열어 모집 직무에 품질이 있는지 본다
            opened = 0
            for pid, (item, c) in bundles.items():
                if pid in found:
                    continue
                if pid not in bundle_seen and opened < UMBRELLA_MAX and not late():
                    opened += 1
                    try:
                        resp = fetch(page, DETAIL_URL.format(idx=item["idx"]))
                        if resp.status == 200:
                            html = page.content()
                            body = SR_BODY.search(html)
                            text = plain(body.group(0)) if body else ""
                            # 본문이 그림뿐이면 알 수 없으므로 받지 않는다
                            bundle_seen[pid] = bool(ROLE.search(text))
                    except Exception as e:
                        print("FAIL 묶음 공고", pid, str(e).splitlines()[0][:100], flush=True)
                    time.sleep(DELAY_SEC)
                if bundle_seen.get(pid):
                    rec = to_record(item, c, today)
                    rec["bundle"] = bool(UMBRELLA.search(item["title"]) and bare_title(item["title"], [rec["company"]]))
                    if not c and rec["company_id"] and rec["company_id"] not in auto_ids:
                        pending[rec["company_id"]] = (csn_of(item), rec["company"])
                    found[pid] = rec
            sources.append({"company_id": None, "name": "사람인 검색(" + ", ".join(DISCOVERY_KEYWORDS) + ")", "ok": discovery_ok, "found": dcount, "error": derr, "at": stamp})
            print(("OK  " if discovery_ok else "FAIL"), "새 회사 찾기", dcount, flush=True)
        # 사람인 검색에서 공고를 한 건도 읽지 못한 실행에서는, 회사별 검색에 공고가 안 보인 것도 '내렸다'는 근거로 쓰지 않는다
        if sr_pages and not sr_cards:
            sr_silent = True
        if sr_silent:
            checked_ok.clear()
            print("사람인 검색에서 공고를 한 건도 읽지 못해, 이번에는 안 보인 공고를 마감으로 세지 않음", flush=True)

        # 잡코리아: 같은 검색어로 찾는다. 사람인에 이미 있는 같은 회사, 같은 제목의 공고는 넣지 않는다
        if not args.no_discovery and not args.no_jobkorea and not args.retry_only:
            jk_ok, jcount, jerr = True, 0, ""
            have = {same_job_key(r) for r in found.values()}
            have |= {same_job_key(r) for r in old.values() if r.get("source") == "사람인" and r["status"] == "open"}
            for kw in DISCOVERY_KEYWORDS:
                seen_ids = set()
                for pageno in range(1, JK_PAGES + 1):
                    if late():
                        jk_ok, jerr = False, "시간이 모자라 다 읽지 못함"
                        break
                    try:
                        items = jk_search(page, kw, pageno)
                    except Exception as e:
                        jk_ok, jerr = False, str(e).splitlines()[0][:120]
                        print("FAIL 잡코리아", kw, jerr, flush=True)
                        break
                    finally:
                        time.sleep(DELAY_SEC)
                    fresh = [i for i in items if i["idx"] not in seen_ids]
                    if not fresh:
                        break
                    seen_ids |= {i["idx"] for i in fresh}
                    for item in fresh:
                        if not QUALITY_TITLE.search(item["title"]):
                            continue
                        if not COSMETIC.search(item["title"] + " " + item["sector"] + " " + item["corp"]):
                            continue
                        if AGENCY.search(item["corp"]):
                            continue
                        if norm(item["corp"]) not in owners:
                            # 회사 탭에 없는 회사는 이름만 넣어 둔다. 기업정보는 enrich.py 가 뒤에 채운다
                            name = re.sub(r"\(주\)|㈜|주식회사|\(유\)", "", item["corp"]).strip()
                            cid = "j-" + hashlib.md5(norm(item["corp"]).encode("utf-8")).hexdigest()[:10]
                            if cid not in auto_ids:
                                auto.append({"id": cid, "name": name, "group": "", "type": "", "business": "", "site": " ".join(item["region"].split(" ")[:2]),
                                             "hiring": "", "process": "", "career_url": "", "saramin_url": "", "agency": False, "auto": True})
                                auto_ids.add(cid)
                            owners[norm(item["corp"])] = (cid, name, False)
                        rec = jk_record(item, owners.get(norm(item["corp"])))
                        if same_job_key(rec) in have or rec["id"] in found:
                            continue
                        found[rec["id"]] = rec
                        jcount += 1
                if not jk_ok:
                    break
            if not jk_ok:
                down.add("잡코리아")
            sources.append({"company_id": None, "name": "잡코리아 검색(" + ", ".join(DISCOVERY_KEYWORDS) + ")", "ok": jk_ok, "found": jcount, "error": jerr, "at": stamp})
            print(("OK  " if jk_ok else "FAIL"), "잡코리아", jcount, flush=True)

        # 고용24: 같은 검색어로 찾는다. 사람인·잡코리아에 이미 있는 같은 회사, 같은 제목의 공고는 넣지 않는다
        if not args.no_discovery and not args.retry_only:
            w_ok, wcount, werr = True, 0, ""
            have = {same_job_key(r) for r in found.values()}
            have |= {same_job_key(r) for r in old.values() if r.get("source") in ("사람인", "잡코리아") and r["status"] == "open"}
            for kw in W24_KEYWORDS:
                for pageno in range(1, work24.PAGES + 1):
                    if late():
                        w_ok, werr = False, "시간이 모자라 다 읽지 못함"
                        break
                    try:
                        items = work24.search(page, fetch, kw, pageno)
                    except Exception as e:
                        w_ok, werr = False, str(e).splitlines()[0][:120]
                        print("FAIL 고용24", kw, werr, flush=True)
                        break
                    finally:
                        time.sleep(DELAY_SEC)
                    for item in items:
                        if not QUALITY_TITLE.search(item["title"]):
                            continue
                        # 이 검색은 본문까지 넓게 걸리므로 제목이나 회사 이름으로 한 번 더 거른다
                        if not (COSMETIC.search(item["title"] + " " + item["corp"]) or (W24_BY_NAME and norm(item["corp"]) in owners)):
                            continue
                        if AGENCY.search(item["corp"]) or AGENCY_NAME.search(item["corp"]) or W24_AGENCY.search(item["corp"]):
                            continue
                        if norm(item["corp"]) not in owners:
                            name = re.sub(r"\(주\)|㈜|주식회사|\(유\)", "", item["corp"]).strip()
                            cid = "w-" + hashlib.md5(norm(item["corp"]).encode("utf-8")).hexdigest()[:10]
                            if cid not in auto_ids:
                                auto.append({"id": cid, "name": name, "group": "", "type": "", "business": "", "site": item["region"],
                                             "hiring": "", "process": "", "career_url": "", "saramin_url": "", "agency": False, "auto": True})
                                auto_ids.add(cid)
                            owners[norm(item["corp"])] = (cid, name, False)
                        rec = work24.record(item, owners.get(norm(item["corp"])), classify)
                        if same_job_key(rec) in have or rec["id"] in found:
                            continue
                        have.add(same_job_key(rec))
                        found[rec["id"]] = rec
                        wcount += 1
                    if len(items) < 40:
                        break
                if not w_ok:
                    break
            if not w_ok:
                down.add("고용24")
            sources.append({"company_id": None, "name": "고용24 검색(" + ", ".join(W24_KEYWORDS) + ")", "ok": w_ok, "found": wcount, "error": werr, "at": stamp})
            print(("OK  " if w_ok else "FAIL"), "고용24", wcount, flush=True)

        # 새로 본 회사의 기업 규모와 업종을 한 번만 확인해 둔다
        added, perr = 0, ""
        for cid, (csn, name) in list(pending.items())[:MAX_NEW_COMPANIES]:
            if late():
                perr = perr or "시간이 모자라 다 확인하지 못함"
                break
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
                    perr = perr or msg
                    print("FAIL 회사 정보", name, msg)
            time.sleep(DELAY_SEC)
        if pending:
            want = min(len(pending), MAX_NEW_COMPANIES)
            sources.append({"company_id": None, "name": "새 회사 정보 확인", "ok": added == want, "found": added, "error": "" if added == want else perr})
            print("새 회사", added, "/", len(pending))
        browser.close()

    # 자사 채용 사이트 공고(careers.py 가 읽어 둔 것). 사람인에 같은 회사, 같은 제목으로 이미 있는 것은 넣지 않는다
    careers = load("careers.json", {})
    have = {same_job_key(r) for r in found.values()}
    have |= {same_job_key(r) for r in old.values() if r.get("source") == "사람인" and r["status"] == "open"}
    for rec in careers.get("postings", []):
        if same_job_key(rec) not in have:
            found[rec["id"]] = dict(rec)
    for site in careers.get("sites", []):
        sources.append({"company_id": None, "name": "자사 채용 사이트 · " + site["name"], "ok": site["ok"], "found": site["found"],
                        "error": site["error"], "at": site["at"]})
    # careers.py 가 오래 돌지 못했으면 위 목록은 낡은 것이다. 조용히 넘어가지 않게 실패로 적는다
    if careers.get("at") and now - datetime.fromisoformat(careers["at"]) > timedelta(hours=CAREERS_STALE_HOURS):
        idle = int((now - datetime.fromisoformat(careers["at"])).total_seconds() // 3600)
        sources.append({"company_id": None, "name": "자사 채용 사이트 수집", "ok": False, "found": 0,
                        "error": "마지막으로 읽은 지 %d시간 지남" % idle, "at": careers["at"]})

    listed = {norm(c["name"]) for c in load("companies_kcia.json", []) + load("companies_gmp.json", [])} | set(by_alias)
    off_topic = mark_companies(auto, info, list(old.values()) + list(found.values()), listed)
    auto.sort(key=lambda c: c["name"])
    save("companies_auto.json", auto)
    if bundle_seen:
        save("bundles.json", bundle_seen)

    any_ok = bool(checked_ok) or discovery_ok or jk_ok or w_ok
    result = {}

    # 1. 이번에 보인 공고: 새로 넣거나 고친다
    for pid, rec in found.items():
        prev = old.get(pid)
        if prev is None:
            # 첫 수집 때는 이미 올라와 있던 공고이므로 등록일을 발견일로 쓴다
            first = stamp if old or not rec["posted"] else rec["posted"] + "T00:00:00+09:00"
            # 올라온 지 여러 날 된 공고를 뒤늦게 찾은 경우에는 새 공고로 표시하지 않는다
            if rec["posted"] and rec["posted"] < (today - timedelta(days=2)).isoformat():
                first = rec["posted"] + "T00:00:00+09:00"
            rec.update({"status": "open", "first_seen": first, "last_seen": stamp, "closed_at": None,
                        "changed_at": None, "changes": [], "miss": 0})
        else:
            changes = list(prev.get("changes", []))
            changed_at = prev.get("changed_at")
            for f in ("education", "employment"):   # 목록에 없어 상세에서 채운 값은 이어받는다
                if not rec.get(f) and prev.get(f):
                    rec[f] = prev[f]
            for f in WATCHED:
                if prev.get(f) != rec.get(f):
                    changes.append({"at": stamp, "field": f, "from": prev.get(f), "to": rec.get(f)})
                    changed_at = stamp
            if not rec["registered"] and prev.get("registered"):
                rec["company_id"], rec["company"], rec["registered"] = prev["company_id"], prev["company"], True
            if rec["deadline"] and prev.get("deadline_time_for") == rec["deadline"]:
                rec["deadline_time"], rec["deadline_time_for"] = prev.get("deadline_time"), prev["deadline_time_for"]
            # 상세에서 읽어 둔 값. 접수 확인에서 센 gone(화면이 없던 횟수)은 검색에 다시 보였으므로 이어받지 않는다
            for f in ("salary", "tags", "tags_work", "tags_must", "tags_plus", "cond", "detail_v", "bundle", "live_at", "alive_at"):
                if f in prev:
                    rec[f] = prev[f]
            rec.update({"status": "open", "first_seen": prev["first_seen"], "last_seen": stamp, "closed_at": None,
                        "changed_at": changed_at, "changes": changes[-10:], "miss": 0})
        result[pid] = rec

    # 2. 이번에 안 보인 공고: 확인에 성공한 출처의 것만 마감 여부를 판단한다
    for pid, prev in old.items():
        if pid in result or pid.startswith("manual-"):
            continue
        rec = dict(prev)
        if rec["status"] == "open":
            if pid.startswith("career-"):
                # 채용 사이트의 접수 중 목록에서 빠진 공고는 마감. 못 읽은 사이트의 공고는 careers.py 가 목록에 남겨 둔다
                if careers.get("at"):
                    rec["status"], rec["closed_at"] = "closed", stamp
            elif rec.get("source") in ("잡코리아", "고용24"):
                # 마감일이 없는 공고는 그 검색에 일주일 넘게 안 보이면 마감으로 본다.
                # 그 사이 공고 상세에서 접수 중임을 확인했으면 그때부터 센다
                last = last_alive(rec)
                if (jk_ok if rec["source"] == "잡코리아" else w_ok) and not rec.get("deadline") and now - last > timedelta(days=7):
                    rec["status"], rec["closed_at"] = "closed", stamp
            elif rec["registered"]:
                verified = rec["company_id"] in checked_ok
                if verified:
                    rec["miss"] = rec.get("miss", 0) + 1
                    if rec["miss"] >= 2:
                        rec["status"], rec["closed_at"] = "closed", stamp
            else:
                last = last_alive(rec)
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
        if rec.get("source") in ("사람인", "잡코리아", "고용24", "자사 채용 사이트") and not rec["id"].startswith("manual-"):
            rec["job"] = classify(rec["title"])

    if side.PHARMA:   # 제약 쪽은 QA 공고만 싣는다
        known = {c["id"] for c in auto if c.get("not_cosmetic") or c.get("agency")}
        result = {pid: rec for pid, rec in result.items() if pid.startswith("manual-") or rec.get("bundle") or side.keep(rec, rec.get("company_id") in known)}

    # 손으로 고친 값(overrides.json)을 덮어쓴다
    for pid, fields in load("overrides.json", {}).items():
        if pid in result:
            result[pid].update(fields)

    # 화장품과 무관한 회사의 공고는 넣지 않는다
    result = {pid: rec for pid, rec in result.items() if pid.startswith("manual-") or rec.get("company_id") not in off_topic}
    if side.PHARMA:   # 같은 회사가 사이트마다 다른 번호로 들어오기도 해 이름으로도 거른다(채용 대행사는 빼고)
        off_names = {norm(c["name"]) for c in auto if c["id"] in off_topic} | {norm(n) for n in side.DROP}
        off_names -= {norm(c["name"]) for c in auto if c.get("agency")}
        result = {pid: rec for pid, rec in result.items() if pid.startswith("manual-") or norm(rec["company"]) not in off_names}

    # 4. 마감일이 지난 공고는 마감
    for rec in result.values():
        if rec["status"] == "open" and rec.get("deadline") and rec["deadline"] < today.isoformat():
            rec["status"], rec["closed_at"] = "closed", rec["deadline"]

    # 같은 공고가 여러 곳에 올라온 것은 한 건만 남긴다. 사람인, 잡코리아, 고용24, 자사 채용 사이트 순으로, 같은 곳이면 나중에 올라온 것을 남긴다
    rank = {"사람인": 0, "잡코리아": 1, "고용24": 2}
    titles = {}
    for rec in result.values():
        if rec["status"] != "open" or rec["id"].startswith("manual-"):
            continue
        if rec.get("source") == "고용24" and W24_AGENCY.search(rec["company"]):
            rec["status"], rec["closed_at"] = "closed", stamp
            continue
        # 묶음 공고로 받았지만 품질 직무가 없는 것으로 확인된 공고
        if rec.get("bundle") and (not bare_title(rec["title"], [rec["company"]]) or bundle_seen.get(rec["id"]) is False):
            rec["status"], rec["closed_at"] = "closed", stamp
            continue
        rec.pop("dup", None)
        key = dup_key(rec["title"])
        if side.PHARMA:   # '종근당바이오 QA팀 채용'과 'QA팀 채용'처럼 회사 이름만 덧붙은 제목
            key = key.replace(re.sub(r"[\W_]", "", rec["company"]).lower(), "") or key
        titles.setdefault(key, []).append(rec)
    merged = 0
    for key, same in titles.items():
        if len(same) < 2:
            continue
        # 제약 쪽은 채용 대행사가 이름을 바꿔 올린 공고가 많다. 제목이 길고 똑같으면 회사 이름이 달라도 같은 공고로 본다
        long_same = side.PHARMA and len(key) >= 18
        same.sort(key=lambda r: r.get("posted") or r["first_seen"][:10], reverse=True)
        same.sort(key=lambda r: rank.get(r.get("source"), 3))
        kept = []
        for rec in same:
            # 같은 곳에 근무지만 달리해 나눠 올린 공고는 따로 둔다. 그래서 같은 곳의 공고와는 근무지까지 같을 때만 겹친 것으로 본다
            twins = [k for k in kept if (same_company(k, rec) or long_same) and same_tags(k, rec)
                     and (k.get("source") != rec.get("source") or k.get("region") == rec.get("region"))]
            if not twins:
                kept.append(rec)
                continue
            twin = next((k for k in twins if k.get("source") == rec.get("source")), twins[0])
            was = old.get(rec["id"], {})
            rec["status"], rec["closed_at"], rec["dup"] = "closed", was.get("closed_at") if was.get("dup") else stamp, twin["id"]
            merged += 1
    if side.PHARMA:   # 제목을 말만 조금 바꿔 여러 사이트에 올린 공고
        for rec, twin in side.near_dups([r for r in result.values() if r["status"] == "open" and not r["id"].startswith("manual-")], rank):
            was = old.get(rec["id"], {})
            rec["status"], rec["closed_at"], rec["dup"] = "closed", was.get("closed_at") if was.get("dup") else stamp, twin["id"]
            merged += 1
    if merged:
        print("겹친 공고", merged, flush=True)

    # 검색에서 사라진 공고가 아직 접수 중인지 상세 화면에서 확인한다. 회사가 일찍 마감한 공고는 마감일 전이라도 닫는다.
    # 직접 넣은 회사의 사람인 공고는 회사별 검색으로 이미 확인하므로 뺀다. 확인한 지 오래된 것부터
    quiet = [r for r in result.values() if r["status"] == "open" and r.get("source") in ("사람인", "잡코리아", "고용24")
             and not (r["source"] == "사람인" and r["registered"])
             and now - datetime.fromisoformat(r["last_seen"]) > timedelta(hours=LIVE_AFTER_HOURS)]
    # 이번에 검색을 읽지 못한 곳의 공고는 뺀다. 검색이 조용했던 것일 뿐일 수 있고, 그런 날 상세 화면도 믿기 어렵다
    quiet = [r for r in quiet if r["source"] not in down]
    quiet.sort(key=lambda r: r.get("live_at") or "")
    if quiet and args.live and not late():
        shut, done, fails, first_err = 0, 0, 0, ""
        refused = set()   # 접근을 거절했거나 연달아 응답이 없는 곳은 이번에는 더 두드리지 않는다
        streak = {}
        with sync_playwright() as p:
            browser = launch(p)
            page = open_page(browser)
            for rec in quiet[: args.live]:
                if late():
                    break
                if rec["source"] in refused:
                    continue
                rec["live_at"] = stamp   # 실패한 공고도 다음에는 뒤로 보내 다른 공고부터 확인한다
                try:
                    idx = rec["id"].split("-", 1)[1]
                    url = rec["url"] if rec["source"] == "고용24" else (JK_VIEW_URL if rec["source"] == "잡코리아" else DETAIL_URL).format(idx=idx)
                    resp = page.goto(url, wait_until="domcontentloaded", timeout=30000)
                    status = resp.status if resp is not None else 0
                    if status in (403, 429):
                        refused.add(rec["source"])
                    if status not in (200, 404, 410):
                        raise RuntimeError(f"HTTP {status or '응답 없음'}")
                    text = plain(page.content())
                    marked = status == 200 and rec["source"] != "고용24" and bool(CLOSED_MARK.search(text))
                    # 마감 안내가 뜨면 바로 닫는다. 화면이 없어졌거나(404) 고용24가 빈 화면을 주면 잠깐의 오류일 수 있으니 두 번 이어질 때 닫는다
                    gone = marked or status != 200 or (rec["source"] == "고용24" and len(text) < 200)
                    rec["gone"] = rec.get("gone", 0) + 1 if gone else 0
                    if not gone and title_in(rec, text):
                        rec["alive_at"] = stamp   # 접수 중인 공고 화면임을 확인한 때. 일주일 규칙이 이때부터 센다
                    done += 1
                    streak[rec["source"]] = 0
                    if marked or rec["gone"] >= 2:
                        rec["status"], rec["closed_at"] = "closed", stamp
                        shut += 1
                except Exception as e:
                    fails += 1
                    streak[rec["source"]] = streak.get(rec["source"], 0) + 1
                    if streak[rec["source"]] >= 2:
                        refused.add(rec["source"])
                    first_err = first_err or (rec["id"] + " " + str(e).splitlines()[0][:100])
                    print("FAIL 접수 확인", rec["id"], str(e).splitlines()[0][:100], flush=True)
                time.sleep(DELAY_SEC)
            browser.close()
        sources.append({"company_id": None, "name": "검색에서 사라진 공고 확인", "ok": done > 0 or fails == 0, "found": done, "error": first_err, "at": stamp})
        print("접수 확인", done, "/", len(quiet), "| 마감", shut, "| 실패", fails, flush=True)

    # 5. 공고 상세 화면에서 마감 시각, 급여, 본문 낱말을 한 번 확인해 둔다. 마감이 가까운 것부터
    need = [r for r in result.values() if r["status"] == "open" and r.get("source") in ("사람인", "잡코리아")
            and ((r.get("deadline") and r.get("deadline_time_for") != r["deadline"]) or r.get("detail_v") != DETAIL_VER)]
    need.sort(key=lambda r: r.get("deadline") or "9999")
    if need and args.times and not late() and (not blocked or any(r["source"] == "잡코리아" for r in need)):
        if blocked:
            need = [r for r in need if r["source"] == "잡코리아"]
        got = 0
        with sync_playwright() as p:
            browser = launch(p)
            page = open_page(browser)
            for rec in need[: args.times]:
                if late():
                    break
                try:
                    day, clock = closing_time(page, rec)
                    if rec.get("deadline"):
                        rec["deadline_time"] = clock if day == rec["deadline"] else None
                        rec["deadline_time_for"] = rec["deadline"]
                    got += 1
                except Exception as e:
                    print("FAIL 마감 시간", rec["id"], str(e).splitlines()[0][:100], flush=True)
                    if rec["source"] == "사람인":
                        break
                time.sleep(DELAY_SEC)
            browser.close()
        print("마감 시간", got, "/", len(need), flush=True)

    # 재공고: 같은 회사가 같은 곳에 같은 제목(연·월·차수는 빼고 본다)으로 전에도 올린 공고.
    # 앞 공고보다 7일 넘게 뒤에 올라온 것만 센다. 같은 때 근무지별로 나눠 올린 공고는 재공고가 아니다
    groups = {}
    for rec in result.values():
        if rec.get("company_id"):
            groups.setdefault((rec["company_id"], rec.get("source"), title_key(rec["title"])), []).append(rec)
    for recs in groups.values():
        recs.sort(key=lambda r: r["first_seen"])
        count, last = 0, None
        for rec in recs:
            seen = datetime.fromisoformat(rec["first_seen"])
            if last and seen - last > timedelta(days=7):
                count += 1
            last = seen
            rec.pop("repost", None)
            if count:
                rec["repost"] = count

    # 마감한 지 오래된 공고는 지운다(파일이 끝없이 커지지 않게). 마감한 날과 마지막으로 본 날 가운데 나중 것부터 센다.
    # 다른 공고와 겹쳐 닫아 둔 공고(dup)는 남긴 쪽이 접수 중인 동안에는 둔다(사이트가 즐겨찾기를 남긴 쪽으로 이어 준다)
    cut = (today - timedelta(days=KEEP_CLOSED_DAYS)).isoformat()

    def lives_on(rec):
        """겹쳐 닫아 둔 공고가 가리키는 쪽을 따라가면 접수 중인 공고가 나오는지(남긴 쪽이 또 다른 공고와 겹쳐 닫힌 경우까지 본다)."""
        seen = set()
        while rec.get("dup") and rec["id"] not in seen:
            seen.add(rec["id"])
            rec = result.get(rec["dup"])
            if rec is None:
                return False
            if rec["status"] == "open":
                return True
        return False

    def expired(rec):
        if rec["status"] == "open" or rec["id"].startswith("manual-"):
            return False
        if max((rec.get("closed_at") or "")[:10], rec["last_seen"][:10]) >= cut:
            return False
        return not lives_on(rec)

    drop = [pid for pid, rec in result.items() if expired(rec)]
    for pid in drop:
        del result[pid]
    if drop:
        print("오래된 마감 공고 정리", len(drop), flush=True)

    postings = sorted(result.values(), key=lambda r: r["id"])
    if any_ok or not old:
        save("postings.json", postings)
        write_feed(postings)

    # 이번에 확인하지 않은 회사는 지난 결과를 그대로 둔다
    seen_now = {s["company_id"]: s for s in sources if s.get("company_id")}
    seen_before = {s["company_id"]: s for s in prev_status.get("sources", []) if s.get("company_id")}
    merged = [seen_now.get(c["id"]) or seen_before.get(c["id"]) for c in everyone]
    sources = [s for s in merged if s] + [s for s in sources if not s.get("company_id")]
    if args.batch and not blocked and not sr_silent and not args.discovery_only and not args.retry_only:
        cursor = (cursor + sum(1 for i in seen_now if i in batch_ids)) % max(len(everyone), 1)
    failures = [s for s in sources if not s["ok"]]
    # 워크플로가 이 실행을 시작한 시각(collect.yml 의 gate 단계가 넘겨준다). 앞 단계 준비가 길었던 날에도 간격을 같게 재려고 쓴다
    ci_started = os.environ.get("CI_STARTED", "")
    ci_stamp = datetime.fromtimestamp(int(ci_started), KST).strftime("%Y-%m-%dT%H:%M:%S+09:00") if ci_started.isdigit() else stamp
    save("status.json", {
        "last_run": stamp,
        # GitHub 에서 돈 수집 시각. 워크플로가 다음 수집을 할지 정할 때 이것만 본다(다른 곳에서 돌린 수집은 세지 않는다)
        "ci_run": ci_stamp if os.environ.get("GITHUB_ACTIONS") else prev_status.get("ci_run"),
        "cursor": cursor,
        "cursor_others": (cursor_others + others_done) % max(len(others), 1),
        "checked_now": [s["name"] for s in seen_now.values()],
        "ok": any_ok,
        # 공고를 한 곳에서라도 받은 마지막 시각. 모든 곳이 며칠째 실패하면 사이트가 이것으로 '수집이 멈춤'을 알린다
        "ok_at": stamp if any_ok else prev_status.get("ok_at") or prev_status.get("last_run") or stamp,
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
