"""사이트 사용법 캡처: 페이지마다 화면을 찍고 번호 표시를 붙인 뒤 docs/help/*.webp 와 help.json 을 만든다.

먼저 시험 서버를 켠다: python tools/chat_test/serve.py 8791 (사이트 전체와, 가짜 GitHub 로 도는 첨삭 탭)
python tools/help_shots.py [키 ...]   키(start, postings, chat-1 등)를 주면 그것만 다시 찍는다(help.json 은 전체를 다시 쓴다)
필요: pip install playwright pillow, 브라우저는 설치된 Edge 를 쓴다. 첨삭 탭은 가짜 서버에서 예시 대화를 만들어 찍는다(시험용 비밀번호 test1234).
"""
import io
import json
import os
import sys
import time

from PIL import Image
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8791/"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "docs", "help")
DSF = 1.5
W = 1280

MARK_JS = r"""(items) => {
  const old = document.getElementById('__marks'); if (old) old.remove();
  const L = document.createElement('div'); L.id = '__marks';
  L.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  const vw = innerWidth, vh = innerHeight, out = [], S = 30;
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh; };
  items.forEach((m, i) => {
    const sels = Array.isArray(m.sel) ? m.sel : [m.sel];
    let els = [];
    sels.forEach((s) => {
      let list = [...document.querySelectorAll(s)].filter(vis);
      if (m.has) list = list.filter((e) => e.textContent.includes(m.has));
      list = m.all ? list : list.slice(m.nth || 0, (m.nth || 0) + 1);
      els = els.concat(list);
    });
    if (!els.length) { out.push({ n: i + 1, miss: m.sel }); return; }
    (m.each ? els.map((e) => [e]) : [els]).forEach((grp) => {
    let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
    grp.forEach((e) => { const r = e.getBoundingClientRect(); x1 = Math.min(x1, r.left); y1 = Math.min(y1, r.top); x2 = Math.max(x2, r.right); y2 = Math.max(y2, r.bottom); });
    const p = m.pad == null ? 5 : m.pad;
    x1 = Math.max(3, x1 - p); y1 = Math.max(3, y1 - p); x2 = Math.min(vw - 3, x2 + p); y2 = Math.min(vh - 3, y2 + p);
    const b = document.createElement('div');
    b.style.cssText = `position:absolute;left:${x1}px;top:${y1}px;width:${x2 - x1}px;height:${y2 - y1}px;border:3px solid #ff5a36;border-radius:12px;box-shadow:0 0 0 2px rgba(255,255,255,.9)`;
    L.appendChild(b);
    const at = m.at || 'tl'; let bx, by;
    if (at === 'tl') { bx = x1 - S / 2; by = y1 - S / 2; }
    else if (at === 'tr') { bx = x2 - S / 2; by = y1 - S / 2; }
    else if (at === 'bl') { bx = x1 - S / 2; by = y2 - S / 2; }
    else if (at === 'br') { bx = x2 - S / 2; by = y2 - S / 2; }
    else if (at === 'l') { bx = x1 - S - 6; by = (y1 + y2) / 2 - S / 2; }
    else if (at === 'r') { bx = x2 + 6; by = (y1 + y2) / 2 - S / 2; }
    else if (at === 'b') { bx = (x1 + x2) / 2 - S / 2; by = y2 + 4; }
    else if (at === 't') { bx = (x1 + x2) / 2 - S / 2; by = y1 - S - 4; }
    else if (at === 'in') { bx = x1 + 8; by = y1 + 8; }
    bx = Math.max(3, Math.min(vw - S - 3, bx)); by = Math.max(3, Math.min(vh - S - 3, by));
    const n = document.createElement('div');
    n.textContent = i + 1;
    n.style.cssText = `position:absolute;left:${bx}px;top:${by}px;width:${S}px;height:${S}px;border-radius:50%;background:#ff5a36;color:#fff;font:800 17px/30px "Pretendard Variable",system-ui,sans-serif;text-align:center;letter-spacing:0;box-shadow:0 0 0 3px #fff,0 2px 8px rgba(0,0,0,.35)`;
    L.appendChild(n);
    out.push({ n: i + 1, box: [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)] });
    });
  });
  document.body.appendChild(L);
  return out;
}"""


def wait(pg, sel, ms=15000):
    pg.wait_for_selector(sel, state="attached", timeout=ms)
    pg.wait_for_timeout(500)


def shoot(pg, name, marks, clip=None, pad=14):
    pg.evaluate("() => { const a = document.activeElement; if (a && a.blur) a.blur(); }")
    res = pg.evaluate(MARK_JS, [m["m"] for m in marks])
    miss = [r for r in res if "miss" in r]
    if miss:
        print("  표시 못 찾음", name, miss)
    kw = {"type": "png"}
    if clip:
        box = pg.evaluate("""(s) => { let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
          document.querySelectorAll(s).forEach((e) => { const r = e.getBoundingClientRect(); if (!r.width) return; x1 = Math.min(x1, r.left); y1 = Math.min(y1, r.top); x2 = Math.max(x2, r.right); y2 = Math.max(y2, r.bottom); });
          return [x1, y1, x2, y2]; }""", clip)
        vw, vh = pg.viewport_size["width"], pg.viewport_size["height"]
        for r in res:
            if "box" in r:
                box = [min(box[0], r["box"][0] - 18), min(box[1], r["box"][1] - 18), max(box[2], r["box"][2] + 18), max(box[3], r["box"][3] + 18)]
        x1, y1 = max(0, box[0] - pad), max(0, box[1] - pad)
        x2, y2 = min(vw, box[2] + pad), min(vh, box[3] + pad)
        kw["clip"] = {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1}
    png = pg.screenshot(**kw)
    pg.evaluate("() => { const L = document.getElementById('__marks'); if (L) L.remove(); }")
    im = Image.open(io.BytesIO(png)).convert("RGB")
    im.save(os.path.join(OUT, name), "WEBP", quality=82, method=6)
    w, h = round(im.width / DSF), round(im.height / DSF)
    print("  찍음", name, im.size, os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")
    return w, h


def M(sel, title, text="", **kw):
    m = {"sel": sel}
    m.update(kw)
    return {"m": m, "step": [title, text]}


# ---------------------------------------------------------------- 페이지별 준비
def go(pg, url, sel):
    pg.goto(BASE + url, wait_until="networkidle")
    wait(pg, sel)


def prep_start(pg):
    go(pg, "index.html", ".posts li")


def prep_fw_menu(pg):
    go(pg, "index.html", ".posts li")
    pg.click(".fw-btn")
    wait(pg, ".fw-menu")


def prep_postings(pg):
    go(pg, "index.html", ".posts li")
    pg.click('[data-job="QA"]')
    pg.click("#f-more")
    pg.wait_for_timeout(300)
    pg.evaluate("() => scrollTo(0, 0)")


def prep_cards(pg):
    go(pg, "index.html", ".posts li")
    # 회사 링크와 새 공고 표시가 있고 조건 칸이 넉넉한 카드를 고른다
    pg.evaluate("""() => {
      const li = [...document.querySelectorAll('.posts li')];
      const pick = li.find((x) => x.querySelector('.post-co a') && x.querySelector('.post-new') && x.querySelector('.cond'))
        || li.find((x) => x.querySelector('.post-co a') && x.querySelector('.post-new')) || li[0];
      pick.dataset.hm = 'card';
      const i = li.indexOf(pick);
      li.forEach((x, k) => { if (k < i - 1 || k > i + 1) x.style.display = 'none'; });
      pick.scrollIntoView({ block: 'center' });
    }""")
    pg.wait_for_timeout(300)


def prep_companies(pg):
    go(pg, "companies.html", ".cards .card")


def company_id(pg):
    go(pg, "companies.html", ".cards .card")
    return pg.evaluate("""() => {
      const cards = [...document.querySelectorAll('.cards .card')];
      const c = cards.find((x) => /기업조사/.test(x.textContent) && /CGMP/.test(x.textContent) && x.querySelector('.open'))
        || cards.find((x) => /기업조사/.test(x.textContent) && x.querySelector('.open')) || cards[0];
      return new URL(c.querySelector('.card-link').href).search;
    }""")


def open_company(pg):
    go(pg, "company.html?id=goodai", "#company > *")
    if not pg.is_visible("#company .facts"):
        go(pg, "company.html" + company_id(pg), "#company header")


def prep_company(pg):
    open_company(pg)


def prep_company3(pg):
    open_company(pg)
    wait(pg, "#research-body .rcard")
    pg.evaluate("() => { document.getElementById('research').scrollIntoView({ block: 'start' }); scrollBy(0, -70); }")
    pg.wait_for_timeout(400)


def prep_company2(pg):
    open_company(pg)
    pg.evaluate("""() => { const h = [...document.querySelectorAll('#company h2')].find((x) => /올라온 달/.test(x.textContent)); if (h) { h.scrollIntoView({ block: 'start' }); scrollBy(0, -90); } }""")
    pg.wait_for_timeout(300)


def prep_guide(pg):
    go(pg, "guide.html", "[data-group]")


def prep_drill(pg):
    go(pg, "guide.html", "[data-group]")
    pg.click('[data-part="drill"]')
    wait(pg, "#d-card .drill-q")
    pg.fill("#d-ans", "원료 입고부터 출하까지 기록이 남고, 기준을 벗어나면 원인을 찾아 다시 생기지 않게 하는 일이라고 생각합니다.")
    pg.wait_for_timeout(300)
    pg.evaluate("() => { document.getElementById('drill').scrollIntoView({ block: 'start' }); scrollBy(0, -86); }")
    pg.wait_for_timeout(300)


def prep_essay(pg):
    go(pg, "essay.html", "#essays .es-co")
    pg.evaluate("() => document.querySelectorAll('#types .bars li:nth-child(n+5)').forEach((x) => { x.style.display = 'none'; })")


def prep_keywords(pg):
    go(pg, "keywords.html", "#keywords .bar")


def prep_exams(pg):
    go(pg, "exams.html", "#exams .exam")


def prep_conews(pg):
    go(pg, "conews.html", "#news > *")


def prep_news(pg):
    go(pg, "news.html", "#news > *")


def seed_saved(pg):
    go(pg, "index.html", ".posts li")
    pg.evaluate("""async () => {
      const ps = await (await fetch('data/postings.json')).json();
      const open = ps.filter((p) => p.status === 'open' && p.company_id);
      const pick = [open[2], open[8], open[15], open[30]].filter(Boolean);
      const states = ['지원함', '', '면접', ''];
      const day = (n) => { const d = new Date(Date.now() + 9 * 3600000 + n * 86400000); return d.toISOString().slice(0, 10); };
      const fav = {};
      pick.forEach((p, i) => {
        fav[p.id] = { at: new Date().toISOString(), snap: { id: p.id, company: p.company, company_id: p.company_id, title: p.title, url: p.url, job: p.job, source: p.source, deadline: p.deadline || '', first_seen: p.first_seen, status: p.status } };
        if (states[i]) fav[p.id].state = states[i];
      });
      const ids = Object.keys(fav);
      fav[ids[0]].when = day(4); fav[ids[0]].memo = '자소서 제출, 인적성 준비';
      if (ids[2]) { fav[ids[2]].when = day(9); fav[ids[2]].memo = '1차 면접 오전 10시'; }
      localStorage.setItem('cqj.fav', JSON.stringify(fav));
      const cs = await (await fetch('data/companies.json')).json();
      const co = {}; cs.slice(0, 3).forEach((c) => { co[c.id] = { at: new Date().toISOString() }; });
      localStorage.setItem('cqj.favco', JSON.stringify(co));
    }""")


def prep_saved(pg):
    seed_saved(pg)
    go(pg, "saved.html", "#saved .posts li")


def prep_saved_cmp(pg):
    seed_saved(pg)
    go(pg, "saved.html", "#saved .posts li")
    pg.click('[data-view="cmp"]')
    wait(pg, "table.cmp")


def prep_status(pg):
    go(pg, "status.html", "#status table")


# ---------------------------------------------------------------- 첨삭 탭(가짜 서버)
CHAT_READY = {"done": False}
DRAFT = ("저는 품질은 마지막 검사보다 처음 기록에서 정해진다고 생각합니다. 학부 분석화학 실험에서 검량선이 맞지 않던 날, "
         "실험노트를 처음부터 다시 보며 표준용액 희석 기록이 빠진 구간을 찾았습니다.")


def chat_login(pg):
    pg.goto(BASE + "chat.html", wait_until="networkidle")
    pg.wait_for_timeout(800)
    if pg.is_visible("#lock-pw"):
        pg.fill("#lock-pw", "test1234")   # 로컬 시험 서버의 시험용 비밀번호
        pg.click("#lock-go")
    wait(pg, "#cw:not([hidden])")
    pg.evaluate("() => localStorage.setItem('__demo', '1')")


def chat_ask(pg, text, wait_done=True):
    pg.fill("#q", text)
    pg.press("#q", "Enter")
    if wait_done:
        pg.wait_for_function("() => !document.getElementById('live-st') && document.querySelectorAll('.msg.ai:not(.wait)').length > 0 && !/보내는 중/.test(document.getElementById('msgs').innerText)", timeout=60000)
        pg.wait_for_timeout(600)


def chat_seed(pg):
    if CHAT_READY["done"]:
        return
    chat_login(pg)
    pg.once("dialog", lambda d: d.accept("코스맥스 QA"))
    pg.click('[data-act="f-new"]')
    pg.wait_for_timeout(800)
    pg.once("dialog", lambda d: d.accept("면접 준비"))
    pg.click('[data-act="f-new"]')
    pg.wait_for_timeout(800)
    # 폴더 안에서 새 질문
    pg.locator(".cw-fold", has_text="코스맥스 QA").locator('[data-act="f-add"]').click()
    pg.wait_for_timeout(400)
    chat_ask(pg, "코스맥스 품질보증 지원동기 첨삭해 줘. 700자 제한이고, 실험 기록 경험을 살리고 싶어.\n\n" + DRAFT)
    pg.click("#new")
    pg.wait_for_timeout(400)
    chat_ask(pg, "화장품 QC 신입 면접에서 나올 질문 10개 뽑아 줘")
    pg.click("#new")
    pg.wait_for_timeout(400)
    chat_ask(pg, "OOS와 일탈의 차이를 면접에서 1분 안에 말하는 법")
    CHAT_READY["done"] = True


def prep_chat_lock(pg):
    pg.goto(BASE + "chat.html", wait_until="networkidle")
    wait(pg, "#lock-pw")


def open_first_folder_conv(pg):
    # 가짜 서버는 메모리에만 저장하므로 새로 고치지 않고 화면 안에서 옮겨 다닌다
    pg.locator(".cw-fold", has_text="코스맥스 QA").locator(".cw-item").first.click()
    wait(pg, ".msg.ai")
    pg.wait_for_timeout(600)


def prep_chat(pg):
    chat_seed(pg)
    open_first_folder_conv(pg)
    pg.fill("#q", "")
    pg.evaluate("() => { const m = document.getElementById('msgs'); m.scrollTop = 0; }")
    pg.wait_for_timeout(300)


def prep_chat_bottom(pg):
    chat_seed(pg)
    open_first_folder_conv(pg)
    pg.evaluate("() => { const m = document.getElementById('msgs'); m.scrollTop = m.scrollHeight; }")
    pg.wait_for_timeout(300)


def prep_chat_live(pg):
    chat_seed(pg)
    open_first_folder_conv(pg)
    pg.evaluate("() => { const s = document.getElementById('q-model'); s.value = 'opus'; }")
    chat_ask(pg, "지원동기 첫 문장을 세 가지 버전으로 다시 써 줘", wait_done=False)
    pg.wait_for_function("() => /답을 쓰는 중/.test((document.getElementById('live-st') || {}).textContent || '')", timeout=30000)
    chat_ask(pg, "두 번째 버전으로 700자 전체를 다시 써 줘", wait_done=False)
    pg.wait_for_function("() => /기다리는 중/.test(document.getElementById('msgs').innerText)", timeout=20000)
    pg.wait_for_timeout(1200)
    pg.evaluate("() => { const m = document.getElementById('msgs'); m.scrollTop = m.scrollHeight; }")
    pg.wait_for_timeout(300)


def prep_chat_docs(pg):
    chat_seed(pg)
    pg.click("#go-docs")
    pg.wait_for_timeout(1000)
    pg.locator("#main a.btn", has_text="서류 추가").click()
    wait(pg, "#de-title")
    pg.fill("#de-title", "이력서")
    pg.fill("#de-text", "학력: OO대학교 화학과 졸업 예정\n전공 실험: 분석화학, 기기분석(HPLC, UV-Vis), 미생물학 실험\n자격: 화학분석기사 필기 합격, 토익 850\n경험: 학부연구생 6개월, 시험법 조건 검토와 실험노트 관리\n교육: 화장품 GMP 기초 교육 이수")
    pg.evaluate("() => scrollTo(0, 0)")
    pg.wait_for_timeout(400)


def prep_chat_settings(pg):
    chat_seed(pg)
    pg.click("#go-settings")
    wait(pg, "#st-g")
    pg.wait_for_timeout(600)


# ---------------------------------------------------------------- 내용
NAV = ".gnav-in > a"
PAGES = [
    dict(key="start", tab="처음", title="처음 오셨나요",
         lead="화장품 품질(QA, QC) 채용 공고와 회사 정보를 한곳에 모아 둔 사이트예요. 맨 위 메뉴로 페이지를 옮겨 다녀요.",
         shots=[dict(img="start.webp", prep=prep_start, vh=330, caption="맨 위 메뉴", marks=[
             M(NAV + '[href="index.html"]:not(.brand)', "공고", "지금 접수 중인 화장품 QA, QC 공고를 모아 봐요.", at="b", pad=2),
             M(NAV + '[href="companies.html"]', "회사", "국내 화장품 회사 목록과 회사별 정보, 기업조사를 봐요.", at="b", pad=2),
             M(NAV + '[href="guide.html"]', "준비", "용어와 면접 질문, 자기소개서 문항, 공고 우대사항, 자격시험 일정이 있어요.", at="b", pad=2),
             M(NAV + '[href="conews.html"]', "소식", "회사 소식(실적, 공장, 인증, 회수, 인사)과 식약처 소식을 봐요.", at="b", pad=2),
             M(NAV + '[href="saved.html"]', "즐겨찾기", "별을 눌러 둔 공고와 회사가 모여요. 옆 숫자는 모아 둔 개수예요.", at="b", pad=2),
             M(NAV + '[href="chat.html"]', "자기소개서 첨삭 및 면접 준비 (클로드)", "비밀번호를 아는 사람만 쓰는 Claude 첨삭과 면접 준비 공간이에요.", at="b", pad=2),
             M(".gnav .checked", "마지막 확인", "공고를 마지막으로 모은 시각이에요. 누르면 어디서 몇 건을 찾았는지 보여 줘요.", at="b", pad=3),
             M(".fw-btn", "폭죽", "누르면 '폭죽 터트리기'와 '폭죽 영상 보기'를 골라요.", at="b", pad=3),
             M(".help-btn", "사용법", "지금 보고 있는 페이지의 사용법을 열어요. 창 위쪽에서 다른 페이지 사용법도 골라 볼 수 있어요.", at="b", pad=3),
             M(".theme", "다크 모드", "화면을 어둡게 바꿔요. 고른 값은 이 기기에 저장돼요.", at="b", pad=2),
         ]),
             dict(img="start-fw.webp", prep=prep_fw_menu, vh=330, clip=".fw-menu, .fw-btn", pad=40, caption="폭죽 단추를 누르면", marks=[
                 M('[data-fw="pop"]', "폭죽 터트리기", "화면 위로 불꽃이 3초쯤 터지고 사라져요. 여러 번 누르면 더 많이 터져요.", at="l", pad=3),
                 M('[data-fw="video"]', "폭죽 영상 보기", "불꽃놀이 영상 창이 열려요. 1시간 불꽃놀이와 서울세계불꽃축제 공식 영상(2026 한국팀, 영국팀, 미국팀, 2024 하이라이트) 중에 골라 보고, 닫으면 영상도 멈춰요.", at="l", pad=3),
             ])],
         tips=["즐겨찾기, 고른 필터, 메모, 연습 기록은 **이 기기의 이 브라우저에만** 저장돼요. 다른 기기에서는 따로이고, 브라우저 기록을 지우면 사라져요.",
               "공고 제목을 누르면 원래 공고(사람인, 잡코리아, 회사 채용 사이트)가 새 창으로 열려요. 지원은 그쪽에서 해요.",
               "휴대폰에서는 메뉴를 옆으로 밀면 나머지 메뉴가 보여요. 마지막 확인 시각은 넓은 화면에서만 보여요."]),

    dict(key="postings", tab="공고", title="공고",
         lead="접수 중인 화장품 QA, QC 공고를 마감이 가까운 순서로 보여 줘요.",
         shots=[
             dict(img="postings-1.webp", prep=prep_postings, vh=820, caption="찾기와 걸러 보기", marks=[
                 M("#f-q", "검색", "회사 이름이나 공고 제목 일부를 치면 바로 걸러져요."),
                 M("#stats", "요약 숫자", "오늘 마감, 3일 안에 마감, 새 공고, 신입 가능 공고가 몇 건인지 보여 줘요. 다시 들어오면 '지난 방문 뒤' 칸이 생기고, 누르면 그 사이 올라온 공고만 봐요."),
                 M(['[data-job="all"]', '[data-job="QA"]', '[data-job="QC"]'], "직무", "QA(품질보증)와 QC(품질관리) 중에 골라요. 둘 다 뽑는 공고는 양쪽에 다 나와요."),
                 M(['[data-toggle="entry"]', '[data-toggle="exp"]'], "신입, 경력", "둘 중 하나만 골라져요. 한 번 더 누르면 풀려요."),
                 M("#f-more", "필터", "누르면 아래 칸이 열리고 닫혀요. 고른 조건 개수가 숫자로 붙어요."),
                 M("#fpanel .fbox", "필터 칸", "회사 규모, 업종, 지역, 기업조사가 있는 회사, 고용형태, 급여가 적힌 공고, 마감 포함, 기숙사, 통근버스, 식사를 골라요."),
                 M("[data-reset]", "초기화", "조건을 하나라도 바꾸면 생겨요. 누르면 처음 상태로 돌아가요.", at="tr"),
                 M("#f-sort", "정렬", "마감 임박순이나 최근 등록순으로 바꿔요.", at="tr"),
             ]),
             dict(img="postings-2.webp", prep=prep_cards, vh=760, clip=".posts li:not([style*='none'])", caption="공고 한 건 보는 법", marks=[
                 M("[data-hm=card] .post-co a", "회사 이름", "누르면 그 회사 상세 페이지로 가요. 회사 정보가 있는 회사만 눌러져요.", at="l"),
                 M("[data-hm=card] .post-new", "새 공고, 내용 변경", "2일 안에 올라온 공고는 '새 공고', 2일 안에 내용이 바뀐 공고는 '내용 변경'이 붙어요. 앞의 점은 지난 방문 뒤에 올라온 공고예요.", at="tr"),
                 M("[data-hm=card] .post-title", "공고 제목", "누르면 원래 공고가 새 창으로 열려요.", at="l"),
                 M("[data-hm=card] .post-meta", "조건", "직무(QA, QC), 경력, 지역, 고용형태, 학력, 급여(적힌 공고만), 기숙사, 통근버스, 교대근무 같은 조건과 출처예요.", at="l"),
                 M("[data-hm=card] .post-side", "마감", "D-몇으로 남은 날을 보여 줘요. 오늘 마감은 빨강, 3일 안은 주황이에요. '채용 시 마감'은 마감일 없이 사람을 뽑으면 닫는 공고예요.", at="tl"),
                 M("[data-hm=card] .fav", "별(즐겨찾기)", "누르면 즐겨찾기 페이지에 모여요. 한 번 더 누르면 빠져요.", at="tr"),
             ]),
         ],
         tips=["고른 필터는 이 기기에 기억돼서 다음에 들어와도 그대로예요. 검색어는 기억하지 않아요.",
               "'재공고'는 같은 제목으로 전에도 올라왔던 공고, '묶음 공고'는 여러 직무를 함께 뽑으면서 품질 직무가 들어 있는 공고예요.",
               "교대근무가 있는 공고가 있으면 필터 칸에 '교대근무 제외'가 생겨요."]),

    dict(key="companies", tab="회사", title="회사",
         lead="국내 화장품 회사를 규모, 업종, 지역으로 나눠 보여 줘요. 공고가 없는 회사도 들어 있어요.",
         shots=[dict(img="companies.webp", prep=prep_companies, vh=860, caption="회사 찾기", marks=[
             M("#f-q", "검색", "회사 이름, 하는 일, 업종, 주소로 찾아요."),
             M("#f-group .chip", "규모", "전체, 대기업, 중견기업, 중소기업으로 나눠요. 숫자는 회사 수예요.", all=True),
             M(["#f-kind", "#f-sido"], "업종, 지역", "브랜드사, 제조·ODM, 용기, 원료, 유통과 시도로 걸러요.", at="t"),
             M('[data-toggle="cgmp"]', "CGMP 적합업소", "식약처 화장품 GMP 적합 판정을 받은 제조소가 있는 회사만 봐요.", at="t"),
             M(['[data-toggle="research"]', '[data-toggle="open"]'], "기업조사 있음, 접수 중 공고 있음", "기업조사를 해 둔 회사나 지금 품질 공고가 열려 있는 회사만 봐요.", at="b"),
             M(".cards .card:first-child", "회사 카드", "규모와 표시(CGMP, 기업조사), 회사 이름, 하는 일, 위치와 설립 연도, 품질 근무지와 품질 채용 방식, 접수 중 공고 수, 홈페이지가 있어요. 이름을 누르면 상세 페이지로 가요."),
             M(".cards .card:first-child .fav", "별(즐겨찾기)", "회사를 즐겨찾기에 넣어요. 즐겨찾기 페이지에서 회사끼리 표로 비교할 수 있어요.", at="tr"),
         ])],
         tips=["기업조사가 있는 회사, 품질 채용 정보가 있는 회사가 위쪽에 와요.",
               "고른 조건은 이 기기에 기억되고, 하나라도 바꾸면 '초기화'가 생겨요."]),

    dict(key="company", tab="회사 상세", title="회사 상세",
         lead="회사 하나의 공고, 채용 시기, 회사 정보, 소식, 기업조사, 자소서 문항을 한 페이지에 모아 둬요.",
         shots=[
             dict(img="company-1.webp", prep=prep_company, vh=860, caption="윗부분", marks=[
                 M("#company .cta", "바로가기 단추", "채용 사이트, 홈페이지, 사람인 기업정보는 새 창으로 열려요. 기업조사 보기와 자소서 문항은 이 페이지 아래로 내려가요. 즐겨찾기로 회사를 모아 둬요."),
                 M("#company .facts", "요약", "품질 직무가 일하는 곳(또는 제조소), 품질 채용 방식, 전형 순서예요."),
                 M("#company .section .posts", "접수 중인 품질 공고", "이 회사의 지금 공고예요. 아래에는 지난 공고도 남아 있어요.", at="tl"),
             ]),
             dict(img="company-2.webp", prep=prep_company2, vh=860, caption="채용 시기", marks=[
                 M("#company .months", "품질 공고가 올라온 달", "이 사이트가 모은 공고가 몇 월에 올라왔는지 세어 둔 거예요. 숫자가 있는 달이 채용이 열렸던 달이에요."),
                 M("#company .season-kv", "공고 요약", "모은 공고 수, 최근 등록일, 평균 접수 기간이에요.", at="tl"),
                 M("#company .seasons", "신입·인턴 채용 시기", "합격 자기소개서를 기준으로 연도별 상반기, 하반기 채용과 품질 직무 이름을 보여 줘요."),
             ]),
             dict(img="company-3.webp", prep=prep_company3, vh=860, caption="기업조사", marks=[
                 M("#research h2", "기업조사", "기업조사를 해 둔 회사에만 있어요. 조사한 날짜가 제목 아래에 붙어요."),
                 M("#research-body .rcard:first-child", "조사 카드", "회사 개요, 생산과 품질 체계, 품질 직무와 채용, 전형, 최근 이슈, 준비 포인트가 카드로 나뉘어 있어요. 지원 동기와 면접 준비에 그대로 쓸 수 있게 정리했어요."),
             ]),
         ],
         tips=["채용 시기 아래로 회사 정보(사람인), CGMP 적합업소, 최근 6개월 소식, 회수와 판매중지 공표, 기업조사, 자소서 문항이 차례로 나와요. 회사마다 있는 칸만 보여요.",
               "회수와 판매중지 공표에 '공표된 회수가 없습니다'가 나오면 소비자24에 이 회사 회수 공표가 없는 거예요."]),

    dict(key="guide", tab="용어와 면접", title="준비: 용어와 면접",
         lead="화장품 QA, QC 면접에 나오는 용어, 기준, 면접 질문, 실제 회수 사례를 정리해 둔 곳이에요.",
         shots=[
             dict(img="guide-1.webp", prep=prep_guide, vh=820, caption="읽기", marks=[
                 M(".ptabs", "준비 안의 탭", "용어와 면접, 자기소개서, 우대사항, 시험 일정으로 옮겨 가요."),
                 M("#f-q", "검색", "용어, 기준, 질문에 그 글자가 들어간 항목만 남겨요."),
                 M(".drill-on", "연습", "면접 질문과 용어를 카드로 한 장씩 연습해요.", at="tr"),
                 M('.subnav [data-part]', "분류", "전체, 용어, 기준, 면접 질문, 회수 사례 중 하나만 볼 수 있어요.", all=True),
                 M("[data-group]:not([hidden]) .terms > div:first-child", "항목", "굵은 글씨가 용어, 아래가 뜻과 현업에서 쓰는 장면이에요."),
             ]),
             dict(img="guide-2.webp", prep=prep_drill, vh=900, caption="연습", marks=[
                 M(['[data-drill="ask"]', '[data-drill="term"]'], "면접 질문, 용어", "어떤 카드로 연습할지 골라요. 용어는 '뜻 보고 맞히기'로 거꾸로도 할 수 있어요."),
                 M("#d-scope", "범위", "연습할 묶음을 골라요.", at="t"),
                 M('[data-dopt="weak"]', "미흡만", "'미흡'으로 표시한 카드만 다시 봐요.", at="t"),
                 M("#d-prog", "진행", "준비됨, 미흡, 남은 카드 수예요. '기록 지우기'로 처음부터 다시 할 수 있어요."),
                 M("#d-ans", "내 답변", "말할 답을 적어 봐요. 오른쪽 아래 시계로 걸린 시간을 재요. 적은 답은 이 기기에 남아요."),
                 M('[data-act="show"]', "답변 포인트", "누르면 질문 의도와 답변 포인트가 펼쳐져요. 용어 카드에서는 '뜻 보기'예요."),
                 M(['[data-act="weak"]', '[data-act="ok"]', '[data-act="skip"]'], "미흡, 준비됨, 건너뛰기", "내 답을 스스로 표시하고 다음 카드로 넘어가요."),
             ]),
         ],
         tips=["연습 기록은 이 기기에만 저장돼요.",
               "아래 '회수 사례'에는 소비자24 회수 공표를 사유별로 묶어 근거 조항, 기준, QA가 확인할 지점을 붙여 뒀어요."]),

    dict(key="essay", tab="자기소개서", title="준비: 자기소개서",
         lead="합격 자기소개서에 나온 회사별 문항과 문항 유형별 작성 팁을 모아 둔 곳이에요.",
         shots=[dict(img="essay.webp", prep=prep_essay, vh=860, caption="문항 찾기", marks=[
             M("#f-q", "검색", "회사 이름, 직무, 문항 글자로 찾아요."),
             M("#f-co", "회사", "한 회사의 문항만 봐요. 숫자는 문항 수예요.", at="tl"),
             M("[data-qa]", "품질 직무", "품질 직무 지원자가 받은 문항만 남겨요.", at="t"),
             M(['a.chip[href="#tip"]', 'a.chip[href="#source"]'], "작성 팁, QA 소재", "아래의 작성 팁과 QA 지원자가 쓸 소재로 바로 내려가요.", at="t"),
             M("#types .bars", "문항 유형", "직무 역량, 지원 동기처럼 문항을 유형으로 나눈 비율이에요(화면에서는 아래로 더 이어져요). 막대를 누르면 그 유형 문항만 보고, 한 번 더 누르면 풀려요."),
             M("#essays .es-co:first-child", "회사별 문항", "회사 이름을 누르면 회사 상세로 가요. 문항마다 연도, 글자 수, 유형, 직무와 작성 포인트가 붙어요."),
         ])],
         tips=["맨 아래에 문항 유형별 작성 팁, 글자 수별 구성, 화장품 QA 지원자가 쓸 소재가 있어요."]),

    dict(key="keywords", tab="우대사항", title="준비: 우대사항",
         lead="공고 본문에 어떤 자격과 우대 조건이 자주 나오는지 비율로 보여 줘요.",
         shots=[dict(img="keywords.webp", prep=prep_keywords, vh=860, caption="자주 나오는 조건", marks=[
             M(['[data-job="all"]', '[data-job="QA"]', '[data-job="QC"]'], "직무", "QA나 QC 공고만 세어요."),
             M(['[data-sec=""]', '[data-sec="must"]', '[data-sec="plus"]', '[data-sec="work"]'], "어디서 셀지", "본문 전체, 자격요건, 우대사항, 담당업무 중 어느 칸에서 셀지 골라요."),
             M(['[data-toggle="entry"]', '[data-toggle="closed"]'], "신입 가능, 마감 포함", "신입이 지원할 수 있는 공고만 세거나, 마감된 공고까지 넣어서 세요.", at="tr"),
             M("#keywords .bars li:nth-child(-n+4)", "비율 막대", "공고 중 몇 %에 나오는지예요. 막대를 누르면 아래에 그 조건이 나온 공고 목록이 열려요.", all=True),
         ])],
         tips=["목록 맨 아래에는 급여가 적힌 공고만 따로 모아 둬요."]),

    dict(key="exams", tab="시험 일정", title="준비: 시험 일정",
         lead="토익, 맞춤형화장품조제관리사, 화학분석기사와 품질경영기사의 접수와 시험 날짜를 모아 둔 곳이에요.",
         shots=[dict(img="exams.webp", prep=prep_exams, vh=860, caption="다가오는 일정", marks=[
             M("#stats", "가까운 일정", "시험마다 가장 가까운 접수나 시험이 언제인지 D-day로 보여 줘요."),
             M('[data-toggle="past"]', "지난 회차 포함", "이미 끝난 회차도 표에 보여 줘요.", at="tr"),
             M("#exams .exam:first-child .exam-head", "시험 이름과 공식 사이트", "오른쪽 주소를 누르면 접수하는 공식 사이트가 열려요."),
             M("#exams .exam:first-child .tbl", "회차 표", "접수 기간, 시험일, 발표일이에요. 지금 접수 중인 회차에는 '접수 중', 3일 안에 다가오는 날짜는 빨간 D-day가 붙어요."),
         ])],
         tips=["날짜는 시행 기관 발표 기준이에요. 접수 전에 공식 사이트에서 한 번 더 확인해요."]),

    dict(key="conews", tab="회사 소식", title="소식: 회사 소식",
         lead="업계 신문과 DART 공시에서 화장품 회사 소식을 모아 분류해 둔 곳이에요.",
         shots=[dict(img="conews.webp", prep=prep_conews, vh=860, caption="소식 보기", marks=[
             M(".ptabs", "회사 소식, 식약처 소식", "두 가지 소식 사이를 옮겨 가요."),
             M("#f-q", "검색", "회사 이름이나 제목으로 찾아요."),
             M('.subnav [data-cat]', "분류", "실적, 공장과 투자, CGMP와 인증, 회수와 처분, 대표와 임원 인사, 채용으로 걸러요.", all=True),
             M("#f-co", "회사", "한 회사 소식만 봐요.", at="tr"),
             M("#news > *:first-child", "소식 목록", "회사, 제목, 분류, 출처, 날짜예요. 최근 글에는 '새 글'이 붙어요. 제목을 누르면 원래 기사나 공시가 새 창으로 열려요."),
         ])],
         tips=["한 번에 60건씩 보여 주고, 맨 아래 '더 보기'로 더 불러와요.",
               "면접 전에 지원 회사를 골라 최근 소식을 훑어보면 회사 질문 준비에 좋아요."]),

    dict(key="news", tab="식약처 소식", title="소식: 식약처 소식",
         lead="식약처 누리집의 화장품 관련 보도자료, 고시 개정, 입법예고, 공지를 모아 둔 곳이에요.",
         shots=[dict(img="news.webp", prep=prep_news, vh=820, caption="식약처 소식 보기", marks=[
             M(".ptabs", "회사 소식, 식약처 소식", "두 가지 소식 사이를 옮겨 가요."),
             M("#f-q", "검색", "제목이나 담당 부서로 찾아요."),
             M('.subnav [data-kind]', "분류", "보도자료, 고시 제정과 개정, 입법예고와 행정예고, 공지로 걸러요.", all=True),
             M("#news > *:first-child", "소식 목록", "제목, 분류, 담당 부서, 날짜예요. 최근 글에는 '새 글'이 붙어요. 제목을 누르면 식약처 원문이 열려요."),
         ])],
         tips=["고시 개정과 입법예고는 면접에서 '최근 화장품 규제 변화' 질문을 준비할 때 써요."]),

    dict(key="saved", tab="즐겨찾기", title="즐겨찾기",
         lead="별을 눌러 둔 공고와 회사가 모이는 곳이에요. 지원 현황, 일정, 메모를 적어 두고 관리해요.",
         shots=[
             dict(img="saved-1.webp", prep=prep_saved, vh=860, caption="지원 관리", marks=[
                 M("#stats", "요약", "모은 공고 수, 아직 지원 안 한 공고 중 3일 안에 마감하는 공고, 지원한 공고 수, 가장 가까운 일정까지 남은 날이에요."),
                 M("[data-view]", "보기", "전체, 지원 전, 지원함, 마감, 회사, 회사 비교 중에 골라 봐요.", all=True),
                 M("#saved .posts li:first-child select.state", "지원 현황", "지원 전, 지원함, 서류 합격, 면접, 최종 합격, 불합격 중에 골라요. '최종 합격'을 고르면 축하 불꽃이 한 번 터져요.", at="l"),
                 M("#saved .posts li:first-child .when", "일정", "면접일 같은 날짜를 넣으면 위 요약의 '다음 일정'에 D-day로 떠요."),
                 M("#saved .posts li:first-child .memo", "메모", "짧은 메모를 남겨요. 치는 대로 저장돼요.", at="tr"),
                 M("#saved .posts li:first-child .fav", "별", "한 번 더 누르면 즐겨찾기에서 빠져요.", at="tr"),
             ]),
             dict(img="saved-2.webp", prep=prep_saved_cmp, vh=760, caption="회사 비교", marks=[
                 M("table.cmp", "회사 비교 표", "즐겨찾기한 회사를 규모, 유형, 사업, 위치, 설립, 사원 수, 매출, 평균 연봉, CGMP, 접수 중 공고로 나란히 비교해요. 회사 이름을 누르면 상세 페이지로 가요."),
             ]),
         ],
         tips=["즐겨찾기는 **이 기기의 이 브라우저에만** 저장돼요. 휴대폰과 컴퓨터는 따로 모여요.",
               "공고가 사이트 목록에서 사라져도 즐겨찾기에는 마감으로 남아요."]),

    dict(key="chat", tab="첨삭(클로드)", title="자기소개서 첨삭 및 면접 준비 (클로드)",
         lead="Claude에게 자기소개서 첨삭, 면접 준비, 취업 질문을 하는 곳이에요. 대화와 서류는 비공개 저장소에 저장돼요. 아래 화면은 예시 대화예요.",
         shots=[
             dict(img="chat-0.webp", prep=prep_chat_lock, vh=560, caption="들어가기", marks=[
                 M("#lock-pw", "비밀번호", "처음 한 번 넣고 '들어가기'를 누르면 이 기기에서는 다음부터 바로 열려요."),
             ]),
             dict(img="chat-1.webp", prep=prep_chat, vh=860, caption="대화 화면", marks=[
                 M("#new", "새 질문", "새 대화를 열어요."),
                 M("#find", "대화 검색", "지난 질문과 답 내용에서 찾아요."),
                 M(".cw-fold", "폴더", "'+ 새 폴더'로 만들어요. 폴더 옆 +는 그 폴더 안에 새 질문, ⋯는 이름 바꾸기와 지우기예요. 목록의 대화를 마우스로 끌어다 폴더에 넣을 수 있어요.", all=True),
                 M(".cw-tools", "내 서류, 지침", "내 서류에 이력서와 자소서를 넣어 두면 질문할 때마다 같이 보내져요. 지침은 Claude가 답하는 방식을 정해요.", at="tr"),
                 M(".cv-head", "대화 제목 줄", "폴더 고르기(휴대폰에서는 여기서 폴더를 옮겨요), 제목 바꾸기, 대화 삭제예요."),
                 M(".msg.me .msg-meta", "내 질문 아래", "글자 수, 복사, 고치기예요. 고치기를 누르면 질문을 고쳐 그 자리부터 다시 물어요.", at="tr"),
             ]),
             dict(img="chat-1b.webp", prep=prep_chat_bottom, vh=860, caption="답과 입력칸", marks=[
                 M(".msg.ai .blk", "첨삭본 상자", "첨삭본은 상자로 따로 나와요. 상자마다 복사와 '서류로 저장' 단추가 있어요.", nth=0),
                 M(".msg.ai .msg-meta", "답 아래", "모델, 사고 강도, 걸린 시간과 전체 복사, 다시 받기예요.", nth=0),
                 M("#drop", "입력칸", "Enter는 보내기, Shift+Enter는 줄바꿈이에요. 파일을 이 칸에 끌어다 놓아도 돼요."),
                 M(".cv-attach", "파일 첨부", "PDF, Word, 엑셀, PPT, 한글, 이미지 등 어떤 파일이든 한 번에 10개, 파일 하나 20MB까지 넣어요.", at="tl"),
                 M(["#q-model", "#q-effort"], "모델, 사고 강도", "Opus, Fable 같은 모델과 생각을 얼마나 깊게 할지 골라요. 기본값은 지침 화면에서 정해요.", at="tl"),
                 M("#q-go", "보내기", "누르거나 입력칸에서 Enter를 쳐요.", at="tr"),
             ]),
             dict(img="chat-2.webp", prep=prep_chat_live, vh=860, caption="답을 쓰는 동안", marks=[
                 M(".live-st", "진행 상황", "생각하는 중, 자료 찾는 중, 답을 쓰는 중과 걸린 시간이 나오고 글자가 실시간으로 써져요."),
                 M(["#stop", "#q-stop"], "멈추기", "진행 줄이나 보내기 옆의 '멈추기'를 누르면 지금까지 쓴 데까지 남기고 멈춰요.", all=True, each=True, at="tr"),
                 M(".msg.me", "기다리는 질문", "답을 쓰는 중에 보낸 질문은 줄을 서 있다가 앞 답이 끝나면 바로 시작해요. '고치기', '취소'로 바꿀 수 있어요.", has="두 번째 버전", pad=8),
             ]),
             dict(img="chat-3.webp", prep=prep_chat_docs, vh=860, caption="내 서류 추가하기('내 서류'를 누르고 '서류 추가')", marks=[
                 M("#de-title", "제목", "이력서, 자기소개서처럼 알아보기 쉬운 이름을 적어요."),
                 M("#de-kind", "종류", "서류 종류를 골라요.", at="tr"),
                 M("#de-file", "파일 올리기", "PDF, Word, 한글 같은 파일을 고르면 글자를 뽑아 내용 칸에 넣어 줘요. 글자를 못 뽑는 파일(한글, PPT 등)은 원본으로 저장되고 Claude가 필요할 때 열어 봐요.", at="tr"),
                 M("#de-text", "내용", "서류 내용이에요. 고쳐서 저장하면 이전 버전도 남아서 되돌릴 수 있어요."),
                 M("#de-save", "저장", "저장한 서류는 질문할 때마다 Claude에게 같이 보내져요. 고치면 다음 질문부터 반영돼요.", at="tr"),
             ]),
             dict(img="chat-4.webp", prep=prep_chat_settings, vh=860, caption="지침", marks=[
                 M("#st-g", "지침", "Claude가 답할 때 지킬 규칙이에요. 저장하면 다음 질문부터 바로 적용돼요."),
                 M(["#st-m", "#st-e"], "기본 모델, 사고 강도", "새 질문을 열 때 처음 골라져 있는 값이에요.", at="tl"),
                 M("#st-save", "저장", "'기본 지침으로'를 누르면 칸이 처음 지침으로 바뀌고, 저장을 눌러야 적용돼요.", at="tr"),
             ]),
         ],
         tips=["답을 쓰는 동안 다른 대화로 옮겨 가거나 창을 닫아도 답은 계속 써져요. 여러 대화를 동시에 물어볼 수 있고, 끝나면 목록에 '새 답'이 붙어요.",
               "Claude가 만든 파일(Word, 엑셀, PDF 등)은 답 아래에서 내려받아요.",
               "사용량은 Claude 구독과 함께 써요. 사고 강도를 높일수록 오래 걸려요."]),

    dict(key="status", tab="수집 현황", title="수집 현황",
         lead="공고를 어디서 언제 모았는지, 잘 됐는지 보여 주는 페이지예요. 맨 위 '마지막 확인'을 누르면 와요.",
         shots=[dict(img="status.webp", prep=prep_status, vh=760, caption="수집 결과", marks=[
             M("#status .stats", "요약", "마지막 확인 시각, 접수 중, 마감, 이번에 새로 찾은 공고 수, 실패한 곳 수예요."),
             M("#status .tbl", "출처별 결과", "사이트마다 확인 시각, 정상과 실패, 찾은 품질 공고 수, 실패 이유예요."),
         ])],
         tips=["한두 곳 실패는 자주 있어요. 상대 사이트가 잠깐 막히거나 느린 경우가 대부분이고, 다음 확인 때 다시 모아요."]),
]


def main():
    only = set(sys.argv[1:])
    os.makedirs(OUT, exist_ok=True)
    old = {}
    hp = os.path.join(OUT, "help.json")
    if os.path.exists(hp):
        old = json.load(open(hp, encoding="utf-8")).get("pages", {})
    pages = {}
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", headless=True)
        ctx = b.new_context(viewport={"width": W, "height": 860}, device_scale_factor=DSF, color_scheme="light", locale="ko-KR")
        ctx.add_init_script("""try { localStorage.setItem('theme', 'light');
          Object.keys(localStorage).forEach((k) => { if (k.indexOf('cqj.f.') === 0 || k === 'cqj.visit') localStorage.removeItem(k); }); } catch (e) {}
          document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = 'html { scroll-behavior: auto !important; }'; document.head.appendChild(st); });""")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: print("  페이지 오류", e))
        for P in PAGES:
            shots = []
            for s in P["shots"]:
                if only and P["key"] not in only and s["img"].split(".")[0] not in only:
                    prev = [x for x in old.get(P["key"], {}).get("shots", []) if x["img"] == s["img"]]
                    if prev:
                        shots.append(dict(prev[0], steps=[m["step"] for m in s["marks"]], caption=s.get("caption", "")))
                        continue
                print(P["key"], s["img"])
                pg.set_viewport_size({"width": W, "height": s.get("vh", 860)})
                s["prep"](pg)
                w, h = shoot(pg, s["img"], s["marks"], clip=s.get("clip"), pad=s.get("pad", 14))
                shots.append({"img": s["img"], "w": w, "h": h, "caption": s.get("caption", ""), "steps": [m["step"] for m in s["marks"]]})
            pages[P["key"]] = {"tab": P["tab"], "title": P["title"], "lead": P.get("lead", ""), "shots": shots, "tips": P.get("tips", [])}
        b.close()
    data = {"v": time.strftime("%Y%m%d%H%M"), "order": [P["key"] for P in PAGES], "pages": pages}
    json.dump(data, open(hp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("help.json", os.path.getsize(hp) // 1024, "KB")


if __name__ == "__main__":
    main()
