"""사이트 사용법 캡처: 페이지마다 화면을 찍고 번호 표시를 붙인 뒤 docs/help/*.webp 와 help.json 을 만든다.

먼저 시험 서버를 켠다: python tools/chat_test/serve.py 8791 (사이트 전체와, 가짜 GitHub 로 도는 첨삭 탭)
python tools/help_shots.py [키 ...]   키(start, postings, chat-1 등)를 주면 그것만 다시 찍는다(help.json 은 전체를 다시 쓴다)
                                      키를 none 으로 주면 아무것도 찍지 않고 help.json 글만 다시 쓴다
제약 쪽: SITE_SIDE=pharma 를 주면 /pharma/ 화면을 찍어 docs/pharma/help 에 쓴다. 글은 아래 PAGES 에서 PH_TEXT, PH_STEP 으로 바꾼다
필요: pip install playwright pillow, 브라우저는 설치된 Edge 를 쓴다.
첨삭 탭, 캘린더, 연습 기록은 가짜 서버(boot.js, 시험용 비밀번호 test1234)에서 예시 자료를 만들어 찍는다.
진짜 서버(*.workers.dev)와 raw.githubusercontent.com 으로 가는 요청은 모두 막는다.
"""
import io
import json
import os
import re
import sys
import tempfile
import time

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

PH = os.environ.get("SITE_SIDE") == "pharma"   # 제약 품질 채용 쪽 사용법
BASE = os.environ.get("HELP_BASE", "http://localhost:8791/") + ("pharma/" if PH else "")   # 다른 포트로 시험할 때 HELP_BASE 로 바꾼다
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get("HELP_OUT") or os.path.join(REPO, "docs", *(["pharma"] if PH else []), "help")   # 시험 삼아 찍을 때는 HELP_OUT 에 다른 폴더
DSF = 1.5
W = 1280
PW = "test1234"   # 로컬 시험 서버(boot.js)의 시험용 비밀번호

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
    if (m.within) { const w = document.querySelector(m.within).getBoundingClientRect(); x1 = Math.max(x1, w.left + 3); y1 = Math.max(y1, w.top + 3); x2 = Math.min(x2, w.right - 3); y2 = Math.min(y2, w.bottom - 3); }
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
    out.push({ n: i + 1, box: [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)], num: [Math.round(bx), Math.round(by), Math.round(bx + S), Math.round(by + S)] });
    });
  });
  document.body.appendChild(L);
  return out;
}"""

# 말로 입력(음성 인식)을 흉내 낸다. window.__say 의 글을 낱말 하나씩 받아 적는다.
FAKE_SPEECH = r"""(() => {
  class R {
    constructor() { this.lang = 'ko-KR'; this.continuous = true; this.interimResults = true; }
    start() {
      const me = this, words = String(window.__say || '').split(/\s+/).filter(Boolean);
      let i = 0;
      setTimeout(() => { if (me.onstart) me.onstart(); }, 30);
      me._t = setInterval(() => {
        if (!words.length) { clearInterval(me._t); return; }
        i++;
        const r = [{ transcript: words.slice(0, i).join(' ') }];
        r.isFinal = i >= words.length;
        if (me.onresult) me.onresult({ results: [r] });
        if (r.isFinal) clearInterval(me._t);
      }, 60);
    }
    stop() { clearInterval(this._t); setTimeout(() => { if (this.onend) this.onend(); }, 30); }
    abort() { clearInterval(this._t); }
  }
  window.SpeechRecognition = R;
  window.webkitSpeechRecognition = R;
})();"""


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
            if "box" in r:   # 표시 상자와 번호가 잘리지 않게 넓힌다
                box = [min(box[0], r["box"][0] - 18, r["num"][0] - 6), min(box[1], r["box"][1] - 18, r["num"][1] - 6),
                       max(box[2], r["box"][2] + 18, r["num"][2] + 6), max(box[3], r["box"][3] + 18, r["num"][3] + 6)]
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
CO, CO_ID = ("유한양행", "yuhan") if PH else ("코스맥스", "")   # 첨삭 탭 예시 대화에 나오는 회사


def go(pg, url, sel):
    pg.goto(BASE + url, wait_until="networkidle")
    wait(pg, sel)


def scroll_to(pg, sel, off=70):
    pg.evaluate("([s, o]) => { const e = document.querySelector(s); if (e) { e.scrollIntoView({ block: 'start' }); scrollBy(0, -o); } }", [sel, off])
    pg.wait_for_timeout(300)


# 이 브라우저에 남은 내 자료(즐겨찾기, 열쇠, 받아 둔 자료, 첨삭 탭 기록)를 지운다
def reset_local(pg):
    pg.evaluate("""() => {
      Object.keys(localStorage).forEach((k) => { if (/^(ph:)?(cq\\.|cqj\\.fav|cqj\\.cal|chat-)/.test(k)) localStorage.removeItem(k); });
      ['', 'ph:'].forEach((p) => localStorage.setItem(p + 'cq.migrated', '1'));
      sessionStorage.clear();
    }""")


def prep_start(pg):
    go(pg, "index.html", ".posts li")


def prep_fw_menu(pg):
    go(pg, "index.html", ".posts li")
    pg.click(".fw-btn")
    wait(pg, ".fw-menu")


def prep_postings(pg):
    go(pg, "index.html", ".posts li")
    if not PH:
        pg.click('[data-job="QA"]')
    pg.click("#f-more")
    pg.wait_for_timeout(300)
    pg.click('[data-toggle="dorm"]')   # 조건을 하나 골라야 '초기화'가 나온다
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


def prep_todo(pg):
    """맨 위 '오늘 할 일'. 예시 자료(별, 면접, 관심 회사, 시험)를 넣고 찍는다"""
    go(pg, "index.html", ".posts li")
    reset_local(pg)
    pg.evaluate(SEED_FAV, False)
    pg.evaluate(SEED_TODO)
    go(pg, "index.html", "#todo .td-row")
    pg.evaluate("() => scrollTo(0, 0)")


def prep_companies(pg):
    go(pg, "companies.html", ".cards .card")


def company_id(pg):
    go(pg, "companies.html", ".cards .card")
    return pg.evaluate("""() => {
      const cards = [...document.querySelectorAll('.cards .card')];
      const c = cards.find((x) => /기업조사/.test(x.textContent) && (/CGMP/.test(x.textContent) || document.documentElement.dataset.side) && x.querySelector('.open'))
        || cards.find((x) => /기업조사/.test(x.textContent) && x.querySelector('.open')) || cards[0];
      return new URL(c.querySelector('.card-link').href).search;
    }""")


def show_posts(pg):
    """회사 상세는 기업조사부터 보인다. 공고 묶음을 찍을 때는 목차에서 공고를 누른다."""
    if pg.locator('.co-side a[data-g="posts"]').count():
        pg.click('.co-side a[data-g="posts"]')
        pg.wait_for_timeout(300)
        pg.evaluate("() => scrollTo(0, 0)")


def open_company(pg):
    go(pg, "company.html?id=" + ("boryung" if PH else "goodai"), "#company > *")
    if not pg.is_visible("#company .facts"):
        go(pg, "company.html" + company_id(pg), "#company header")


def prep_company(pg):
    open_company(pg)
    show_posts(pg)


def data_json(name, default):
    try:
        return json.load(open(os.path.join(REPO, "docs", *(["pharma"] if PH else []), "data", name), encoding="utf-8"))
    except (OSError, ValueError):
        return default


def hand(cid):
    """직접 넣은 회사 번호(이름이 잘 알려진 회사)인가"""
    return not re.match(r"[a-z]-[0-9a-f]{10}$", cid)


def show_research(pg, cid):
    go(pg, "company.html?id=" + cid, "#company > *")
    if not pg.locator('.co-side a[data-g="research"]').count():
        return False
    pg.click('.co-side a[data-g="research"]')
    wait(pg, "#research-body .rcard")
    pg.evaluate("() => { document.getElementById('g-research').scrollIntoView({ block: 'start' }); scrollBy(0, -70); }")
    pg.wait_for_timeout(400)
    return True


def prep_company3(pg):
    """기업조사: 새 소식 칸이 있는 회사를 실제 자료에서 골라 찍는다. 없으면 늘 찍던 회사로."""
    fresh = data_json("fresh.json", {}).get("companies") or {}
    for cid in sorted(fresh, key=lambda k: (not hand(k), len(fresh[k]) > 3, k))[:5]:
        if show_research(pg, cid) and pg.locator("#g-research .fresh").count():
            return
    open_company(pg)
    pg.click('.co-side a[data-g="research"]')
    wait(pg, "#research-body .rcard")
    pg.evaluate("() => { document.getElementById('g-research').scrollIntoView({ block: 'start' }); scrollBy(0, -70); }")
    pg.wait_for_timeout(400)


def prep_company4(pg):
    """기업조사 보강: 고친 내용이 붙은 회사 가운데, 고친 줄 표시가 첫 화면에 보이는 곳을 고른다."""
    upd = data_json("research_upd.json", {})
    cands = sorted((k for k, v in upd.items() if isinstance(v, dict) and v.get("e") and v.get("n") and hand(k)), key=lambda k: (-len(upd[k]["n"]), k))
    for cid in cands[:8]:
        if not show_research(pg, cid):
            continue
        if pg.evaluate("() => [...document.querySelectorAll('#research-body .u-new')].some((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 20; })"):
            return


def prep_company2(pg):
    open_company(pg)
    show_posts(pg)
    pg.evaluate("""() => { const h = [...document.querySelectorAll('#company h2')].find((x) => /올라온 달/.test(x.textContent)); if (h) { h.scrollIntoView({ block: 'start' }); scrollBy(0, -90); } }""")
    pg.wait_for_timeout(300)


# 준비 탭은 주소 #절 로 한 절씩 연다. 같은 페이지 안의 # 이동이 되지 않게 빈 페이지를 거쳐 새로 연다
def open_guide(pg, sec="law"):
    pg.goto("about:blank")
    go(pg, "guide.html#" + sec, "[data-toc]")


def prep_guide(pg):
    open_guide(pg, "law")


# 휴대폰 폭: 위 '목차' 단추를 눌러 목차 판을 연 화면
def prep_guide_phone(pg):
    pg.set_viewport_size({"width": 390, "height": 760})
    open_guide(pg, "law")
    pg.click("#ptoc-btn")
    pg.wait_for_selector("#pside", state="visible")
    pg.wait_for_timeout(300)


# 연습 카드: 정해 둔 질문을 띄우고, 말하기로 받아 적은 뒤 멈춘 화면
IV_Q = "제조기록서를 검토하다가 서명이 빠진 칸을 발견하면 어떻게 하겠습니까?" if PH else "완제품 시험에서 부적합(기준일탈)이 나오면 어떻게 하겠습니까?"
SAY = ("먼저 해당 제조단위를 보류하고 품질책임자에게 보고하겠습니다. 다음으로 시험 과정에 실수가 없었는지 기기와 시약, 계산을 확인하겠습니다. "
       "실수가 없다면 제조 기록과 원료까지 살펴 원인을 찾고, 다시 생기지 않도록 절차를 고치겠습니다.")
if PH:
    SAY = ("먼저 그 제조번호의 출하 검토를 멈추고, 빠진 칸이 어떤 작업인지 확인하겠습니다. 다음으로 작업자와 확인자에게 실제로 한 일인지 설비 기록과 함께 묻겠습니다. "
           "한 일이 맞으면 절차에 따라 날짜와 사유를 적어 보완하고, 근거가 없으면 일탈로 올려 품질 영향을 평가하겠습니다.")


def open_drill(pg):
    open_guide(pg, "law")
    pg.evaluate("() => { Math.random = () => 0.0001; }")   # 카드를 섞지 않고 늘 같은 순서로
    pg.evaluate("() => { location.hash = 'drill'; }")      # 목차의 면접 연습 > 연습 카드
    wait(pg, "#d-card .drill-q")
    pg.add_style_tag(content=".pside { visibility: hidden; }")   # 연습 캡처 가장자리에 왼쪽 목차가 걸리지 않게


def prep_drill(pg):
    open_drill(pg)
    if not pg.is_visible('[data-drill="ask"].on'):
        pg.click('[data-drill="ask"]')
        wait(pg, "#d-card .drill-q")
    pg.evaluate("""(q) => {
      for (let i = 0; i < 300; i++) {
        const c = document.querySelector('#d-card .drill-q');
        if (!c || c.textContent.trim() === q) return;
        document.querySelector('#d-card [data-act="skip"]').click();
      }
    }""", IV_Q)
    # 말하기: 받아 적는 동안 시계를 앞으로 돌려 실제로 말한 것처럼 시간과 빠르기를 만든다
    pg.evaluate("""(t) => { window.__say = t; const real = Date.now.bind(Date); window.__off = 0; Date.now = () => real() + window.__off; }""", SAY)
    pg.click('#d-card [data-act="mic"]')
    pg.wait_for_function("(n) => (document.getElementById('d-ans').value || '').length >= n", arg=len(SAY) - 2, timeout=15000)
    pg.evaluate("() => { window.__off += 21000; }")
    pg.click('#d-card [data-act="mic"]')
    pg.wait_for_function("() => /자\\/분/.test((document.getElementById('d-time') || {}).textContent || '')", timeout=8000)
    pg.wait_for_timeout(300)
    scroll_to(pg, "#drill", 200)


def unlock_drill_rec(pg):
    pg.click('[data-dview="rec"]')
    pg.wait_for_selector("#d-rec:not([hidden])")
    pg.wait_for_timeout(400)
    if pg.is_visible("#d-lock-pw"):
        pg.fill("#d-lock-pw", PW)
        pg.click("#d-lock button[type=submit]")
    pg.wait_for_function("() => !document.getElementById('d-lock')", timeout=20000)


def prep_drill_rec(pg):
    go(pg, "index.html", ".posts li")
    reset_local(pg)
    open_drill(pg)
    unlock_drill_rec(pg)
    pg.evaluate("""([q, say]) => {
      const now = Date.now(), at = (d) => new Date(now - d * 86400000).toISOString();
      const recs = {
        v1: { at: at(0.05), type: '실무 면접', question: q, answer: say, secs: 23, cpm: 287, score: 4, conv: 'demo1',
              good: ['결론을 먼저 말했어요', '보류, 보고, 조사 순서가 분명해요'], fix: ['재시험을 언제 하는지 한 문장 더 넣어 보세요'] },
        v2: { at: at(1), type: '인사 면접', question: '왜 QC가 아니라 QA인가요?', answer: '시험 결과를 내는 일보다 기준과 절차를 지키게 하는 일에 더 끌렸습니다.', secs: 41, cpm: 372, score: 3,
              good: ['실험 경험을 예로 들었어요'], fix: ['조금 빨라요. 문장 사이에 쉬어 가세요', 'QA 업무 이름을 하나 넣어 보세요'] },
        v3: { at: at(2), type: '실무 면접', question: '제조기록서를 검토할 때 무엇을 봅니까?', answer: '원료 칭량 값과 공정 조건, 서명 누락을 봅니다.', secs: 35, cpm: 228, score: 2,
              good: ['확인 항목을 말했어요'], fix: ['느리게 들려요. 핵심부터 짧게 말해 보세요', '정정 방법도 덧붙여 보세요'] },
        v4: { at: at(3), type: '인사 면접', question: '다른 부서와 의견이 부딪힌 적이 있나요?', answer: '조별 실험에서 일정과 반복 측정 횟수를 두고 의견이 갈렸습니다.', secs: 58, cpm: 301, score: 4,
              good: ['상황과 행동이 구체적이에요'], fix: ['결과를 숫자로 말해 보세요'] },
        v5: { at: at(4), type: '임원 면접', question: '입사 후 어떤 QA가 되고 싶습니까?', answer: '기록으로 신뢰를 주는 QA가 되고 싶습니다.', secs: 30, cpm: 310, score: 5,
              good: ['짧고 분명해요'], fix: [] },
      };
      Object.keys(recs).forEach((id) => { const r = recs[id]; r.u = r.at; CQ.set('iv', id, r); });
    }""", [IV_Q, SAY])
    wait(pg, "#d-rec .iv-stats")
    scroll_to(pg, "#drill", 200)


def prep_essay(pg):
    pg.goto("about:blank")
    go(pg, "essay.html#questions", "#essays .es-co")


def prep_essay_tips(pg):
    pg.goto("about:blank")
    go(pg, "essay.html?c=" + (CO_ID or "cosmax") + "#tip", "#essays .es-co")
    wait(pg, "#tips .es-kinds")
    kind = "완제의약품" if PH else "ODM"
    if not pg.is_visible('#tips [data-kind="%s"].on' % kind):
        pg.click('#tips [data-kind="%s"]' % kind)
        pg.wait_for_timeout(300)
    pg.evaluate("() => { const d = document.querySelector('#tips details[data-tk=\"motive\"]'); if (d) d.open = true; }")
    pg.wait_for_timeout(200)
    scroll_to(pg, '[data-toc="tip"]', 150)


def prep_keywords(pg):
    go(pg, "keywords.html", "#keywords .bar")


def prep_exams(pg):
    go(pg, "exams.html", "#exams .exam")


def prep_conews(pg):
    go(pg, "conews.html", "#news > *")


def prep_news(pg):
    go(pg, "news.html", "#news > *")


# ---------------------------------------------------------------- 즐겨찾기(내 자료 CQ 에 예시를 넣는다)
SEED_FAV = """async (cal) => {
  const ps = await (await fetch('data/postings.json')).json();
  const cs = await (await fetch('data/companies.json')).json();
  const day = (n) => new Date(Date.now() + 9 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  const seen = {}, pick = [];
  ps.filter((p) => p.status === 'open' && p.company_id && p.sido && p.deadline && p.deadline >= day(6))
    .sort((a, b) => (a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0))
    .forEach((p) => { if (pick.length < 4 && !seen[p.company_id]) { seen[p.company_id] = 1; pick.push(p); } });
  const snap = (p) => ({ id: p.id, company: p.company, company_id: p.company_id, title: p.title, url: p.url, job: p.job, source: p.source, deadline: p.deadline || '', first_seen: p.first_seen, status: p.status });
  const now = new Date().toISOString();
  const [a, b, c, d] = pick;
  CQ.set('fav', a.id, { at: now, state: '면접', snap: snap(a), convs: [{ id: 'demo1', t: '면접 연습', at: now }], memo: '인적성 결과 메일 확인',
    dates: [{ id: 'd1', kind: '면접', date: day(4), time: '14:00', memo: '본사 2층, 신분증' }, { id: 'd2', kind: '필기', date: day(2), time: '10:00' }] });
  CQ.set('fav', b.id, { at: now, state: '지원함', snap: snap(b), dates: [{ id: 'd3', kind: '서류 발표', date: day(7) }] });
  CQ.set('fav', c.id, { at: now, snap: snap(c), memo: '자소서 2번 문항 다시 보기' });
  if (d) CQ.set('fav', d.id, { at: now, state: '서류 합격', snap: snap(d) });
  cs.slice(0, 3).forEach((x) => CQ.set('favco', x.id, { at: now }));
  if (cal) {
    CQ.set('cal', 'e1', { title: '포트폴리오 제출', date: day(6), time: '18:00', imp: 'high' });
    CQ.set('cal', 'e2', { title: '토익 공부 주간', date: day(9), end: day(12), imp: 'mid' });
    CQ.set('cal', 'e3', { title: '면접 스터디', date: day(4), time: '10:00', imp: 'mid', memo: '1분 자기소개 연습' });
    CQ.set('cal', 'e4', { title: '도서관 책 반납', date: day(4), imp: 'low' });
    CQ.set('sched', 's1', { title: '아침 공고 정리', prompt: '새 공고를 정리해 줘', rule: { type: 'daily', time: '08:00' }, enabled: true, created: now });
  }
  return day(4);
}"""
# 오늘 할 일에 줄마다 하나씩 보이게: 곧 마감인 관심 공고와 새 소식이 있는 관심 회사
SEED_TODO = """async () => {
  const ps = await (await fetch('data/postings.json')).json(), fr = await (await fetch('data/fresh.json')).json(), rs = await (await fetch('data/research.json')).json();
  const day = (n) => new Date(Date.now() + 9 * 3600000 + n * 86400000).toISOString().slice(0, 10), now = new Date().toISOString();
  const p = ps.find((x) => x.status === 'open' && !x.dup && x.company_id && x.deadline >= day(1) && x.deadline <= day(3));
  if (p) CQ.set('fav', p.id, { at: now, snap: { id: p.id, company: p.company, company_id: p.company_id, title: p.title, url: p.url, job: p.job, source: p.source, deadline: p.deadline, first_seen: p.first_seen, status: p.status } });
  Object.keys(CQ.get('favco')).forEach((k) => CQ.set('favco', k, null));
  const today = ps.filter((x) => x.status === 'open' && !x.dup && x.company_id && String(x.first_seen).slice(0, 10) === day(0)).sort((a, b) => !!b.entry - !!a.entry)[0] || {};
  const c = Object.keys(fr.companies).find((k) => rs[k] && fr.companies[k].some((x) => x.k === 'news')) || today.company_id;
  if (c) CQ.set('favco', c, { at: now });
}"""
IV_DAY = {"d": ""}


def open_saved(pg, page="saved.html"):
    go(pg, "index.html", ".posts li")
    reset_local(pg)
    pg.goto(BASE + page, wait_until="networkidle")
    pg.wait_for_selector("#saved > *", state="attached", timeout=15000)


def prep_saved(pg):
    open_saved(pg)
    pg.evaluate(SEED_FAV, False)
    wait(pg, "#saved .post-note")
    pg.evaluate("() => scrollTo(0, 0)")


def prep_saved_cmp(pg):
    open_saved(pg)
    pg.evaluate(SEED_FAV, False)
    pg.click('[data-view="cmp"]')
    wait(pg, "table.cmp")


def cal_login(pg):
    open_saved(pg, "calendar.html")
    wait(pg, ".my-lock input[type=password]")
    pg.fill(".my-lock input[type=password]", PW)
    pg.click(".my-lock button[type=submit]")
    pg.wait_for_selector(".my .cal", timeout=20000)
    IV_DAY["d"] = pg.evaluate(SEED_FAV, True)
    if not pg.is_visible('[data-cmode="month"].on'):
        pg.click('[data-cmode="month"]')
    wait(pg, ".mg")
    try:   # 날씨(open-meteo)
        pg.wait_for_function("() => document.querySelectorAll('.mc .wx').length >= 5", timeout=15000)
    except Exception:
        print("  날씨를 받지 못함")
    pg.wait_for_timeout(500)


def prep_cal_month(pg):
    cal_login(pg)
    pg.evaluate("() => scrollTo(0, 0)")


def prep_cal_day(pg):
    cal_login(pg)
    pg.click('.mc[data-cday="%s"]' % IV_DAY["d"])
    wait(pg, ".dv")
    try:
        pg.wait_for_selector(".dv-wx", timeout=10000)
    except Exception:
        print("  면접 지역 날씨를 받지 못함")
    pg.click("[data-cnew]")
    wait(pg, ".ev-form")
    pg.fill(".ev-title", "자소서 최종 점검")
    pg.fill('[data-cf="time"]', "20:00")
    pg.click('.ev-imp label:has(input[value=high])')
    scroll_to(pg, ".cal", 150)


def prep_status(pg):
    go(pg, "status.html", "#status table")


# ---------------------------------------------------------------- 첨삭 탭(가짜 서버)
DRAFT = ("저는 품질은 마지막 검사에서 정해진다고 생각하지 않습니다. 학부 실험실에서 원료 입고 기록을 맡았는데 기록이 자주 빠졌고, "
         "그래서 양식을 고쳤더니 누락이 줄었습니다. 이 경험을 살려 귀사의 품질 관리에 보탬이 되고 싶습니다.")
MORE_Q = ("사진은 제 지원동기 초안이에요. 학부연구생 경험은 기억해 두고, 매일 아침 8시에 새 공고 정리를 예약해 줘. "
          "대화가 길게 이어지니 앞부분은 정리해 두고 이어 가 줘.")


def demo_image():
    """첨삭 탭에 올릴 예시 사진(지원동기 초안을 찍은 것처럼 보이는 그림)"""
    path = os.path.join(tempfile.gettempdir(), "지원동기_초안.png")
    im = Image.new("RGB", (900, 1200), (250, 248, 242))
    d = ImageDraw.Draw(im)
    try:
        big = ImageFont.truetype("C:/Windows/Fonts/malgunbd.ttf", 54)
        small = ImageFont.truetype("C:/Windows/Fonts/malgun.ttf", 34)
    except Exception:
        big = small = ImageFont.load_default()
    d.rectangle([40, 40, 860, 1160], outline=(220, 214, 200), width=4)
    d.text((90, 100), "지원동기 초안", fill=(40, 40, 40), font=big)
    lines = ["품질은 마지막 검사에서 정해진다고", "생각하지 않습니다. 학부 실험실에서", "원료 입고 기록을 맡았는데 기록이",
             "자주 빠졌고, 양식을 고쳤더니", "누락이 줄었습니다.", "", "이 경험을 살려 귀사의 품질 관리에", "보탬이 되고 싶습니다."]
    y = 230
    for t in lines:
        d.text((90, y), t, fill=(70, 70, 70), font=small)
        d.line([90, y + 52, 810, y + 52], fill=(200, 210, 225), width=2)
        y += 74
    im.save(path)
    return path


def chat_login(pg):
    pg.goto(BASE + "chat.html", wait_until="networkidle")
    pg.wait_for_timeout(800)
    if pg.is_visible("#lock-pw"):
        pg.fill("#lock-pw", PW)
        pg.click("#lock-go")
    wait(pg, "#cw:not([hidden])")
    pg.evaluate("() => localStorage.setItem('__demo', '1')")


def answers(pg):
    return pg.evaluate("() => document.querySelectorAll('.msg.ai:not(.wait):not(.err)').length")


def wait_answer(pg, before):
    pg.wait_for_function("(n) => !document.getElementById('live-st') && document.querySelectorAll('.msg.ai:not(.wait):not(.err)').length > n && !/보내는 중/.test(document.getElementById('msgs').innerText)", arg=before, timeout=60000)
    pg.wait_for_timeout(600)


def chat_ask(pg, text, wait_done=True):
    before = answers(pg)
    pg.fill("#q", text)
    pg.press("#q", "Enter")
    if wait_done:
        wait_answer(pg, before)


def prompt_click(pg, sel, answer):
    pg.once("dialog", lambda d: d.accept(answer))
    pg.locator(sel).first.click()
    pg.wait_for_timeout(800)


FOLD_JS = """([name, act]) => {
  const f = [...document.querySelectorAll('.cw-fold')].find((x) => (x.querySelector(':scope > .cw-fh .t') || {}).textContent === name);
  if (!f) throw new Error('폴더 없음 ' + name);
  f.querySelector(':scope > .cw-fh [data-act="' + act + '"]').click();
}"""


def fclick(pg, name, act):
    """폴더 머리의 단추(f-add: 이 폴더에 새 질문, f-menu: ⋯)를 누른다"""
    pg.evaluate(FOLD_JS, [name, act])
    pg.wait_for_timeout(400)


def fmenu(pg, name, want):
    """폴더 ⋯ 메뉴(단추 옆 작은 메뉴)를 열거나(want=True) 닫는다"""
    opened = pg.evaluate("(n) => { const m = document.querySelector('.cq-menu'); return !!m && (m.getAttribute('aria-label') || '') === n + ' 폴더 관리'; }", name)
    if want and not opened:
        pg.keyboard.press("Escape")
        pg.evaluate(FOLD_JS, [name, "f-menu"])
    elif not want and pg.evaluate("() => !!document.querySelector('.cq-menu')"):
        pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)


def fmenu_pick(pg, name, label, answer=None):
    """폴더 ⋯ 메뉴를 열고 항목을 누른다(answer 를 주면 뜨는 입력 창에 넣는다)"""
    fmenu(pg, name, True)
    if answer is not None:
        pg.once("dialog", lambda d: d.accept(answer))
    pg.locator(".cq-menu .cq-mi", has_text=label).first.click()
    pg.wait_for_timeout(800)


def chat_seed(pg):
    if "chat.html" in pg.url and pg.evaluate("() => !!window.__seeded"):
        return
    go(pg, "index.html", ".posts li")
    reset_local(pg)
    chat_login(pg)
    prompt_click(pg, '[data-act="f-new"]', CO + " QA")
    prompt_click(pg, '[data-act="f-new"]', "모의 면접")
    # 폴더 안 폴더와 폴더 지침
    fmenu_pick(pg, CO + " QA", "하위 폴더 만들기", "1차 면접")
    fmenu_pick(pg, CO + " QA", "폴더 지침")
    wait(pg, "#fg-t")
    pg.fill("#fg-t", "완제의약품 회사예요. 품목 수가 많은 공장이라는 점을 생각해서 봐 줘." if PH else "ODM 회사예요. 고객사 기준과 출하 일정을 함께 생각해서 봐 줘.")
    pg.click('#fg-f button[type="submit"]')
    pg.wait_for_timeout(800)
    # 폴더 안에서 새 질문
    fclick(pg, CO + " QA", "f-add")
    chat_ask(pg, CO + " 품질보증 지원동기 첨삭해 줘. 700자 제한이고, 실험 기록 경험을 살리고 싶어.\n\n" + DRAFT)
    fclick(pg, "1차 면접", "f-add")
    chat_ask(pg, "OOS와 일탈의 차이를 면접에서 1분 안에 말하는 법")
    pg.click("#new")
    pg.wait_for_timeout(400)
    chat_ask(pg, ("제약 QA" if PH else "화장품 QC") + " 신입 면접에서 나올 질문 10개 뽑아 줘")
    # 모의 면접: 준비 탭 연습에서 'Claude에게 평가받기'를 누른 것처럼 들어온다
    before = answers(pg)
    pg.evaluate("""(o) => { sessionStorage.setItem((document.documentElement.dataset.side ? 'ph:' : '') + 'cq.iv', JSON.stringify(o)); location.hash = '#iv'; }""",
                {"type": "실무 면접", "question": IV_Q, "answer": SAY, "secs": 23, "chars": len(SAY.replace(" ", "")), "source": "drill"})
    pg.wait_for_function("() => /면접 답변 평가해 줘/.test(document.getElementById('msgs').innerText)", timeout=20000)
    wait_answer(pg, 0)
    pg.set_input_files("#q-file", demo_image())
    pg.wait_for_timeout(500)
    chat_ask(pg, MORE_Q)
    chat_ask(pg, "다음엔 어떤 면접을 연습할지 선택하게 해 줘")
    pg.evaluate("() => { window.__seeded = 1; }")


def prep_chat_lock(pg):
    go(pg, "index.html", ".posts li")
    reset_local(pg)
    pg.goto(BASE + "chat.html", wait_until="networkidle")
    wait(pg, "#lock-pw")


def open_conv(pg, has):
    pg.keyboard.press("Escape")
    pg.evaluate("() => { if (location.hash) location.hash = ''; }")   # 같은 대화를 눌러도 새로 열리게(계획 먼저 같은 표시를 비운다)
    pg.wait_for_timeout(400)
    pg.locator(".cw-item", has_text=has).first.click()
    wait(pg, ".msg.ai")
    pg.wait_for_timeout(600)


def msgs_scroll(pg, where):
    pg.evaluate("(w) => { const m = document.getElementById('msgs'); m.scrollTop = w === 'top' ? 0 : w === 'bottom' ? m.scrollHeight : w; }", where)
    pg.wait_for_timeout(300)


def prep_chat(pg):
    chat_seed(pg)
    open_conv(pg, "지원동기")
    pg.fill("#q", "")
    msgs_scroll(pg, "top")
    fmenu(pg, CO + " QA", True)
    pg.hover("#msgs .msg.me .bub")   # 질문 아래 줄은 마우스를 올려야 보인다
    pg.wait_for_timeout(300)


def prep_chat_block(pg):
    chat_seed(pg)
    fmenu(pg, CO + " QA", False)
    open_conv(pg, "지원동기")
    pg.evaluate("() => { const b = document.querySelector('#msgs .blk'); const m = document.getElementById('msgs'); m.scrollTop += b.getBoundingClientRect().top - m.getBoundingClientRect().top - 60; }")
    pg.wait_for_timeout(300)
    pg.click('#msgs [data-act="chk-menu"]')
    wait(pg, ".cq-menu")


def prep_chat_diff(pg):
    chat_seed(pg)
    fmenu(pg, CO + " QA", False)
    open_conv(pg, "지원동기")
    pg.click('#msgs [data-act="diff"]')
    wait(pg, ".df")
    pg.locator(".df .df-tg").first.click()
    pg.wait_for_timeout(300)
    pg.evaluate("() => { const b = document.querySelector('#msgs .blk'); const m = document.getElementById('msgs'); m.scrollTop += b.getBoundingClientRect().top - m.getBoundingClientRect().top - 12; }")
    pg.wait_for_timeout(300)


def prep_chat_plus(pg):
    chat_seed(pg)
    fmenu(pg, CO + " QA", False)
    open_conv(pg, "지원동기")
    if pg.locator("#msgs .df").count():   # 앞 화면에서 연 비교는 닫는다
        pg.click('#msgs [data-act="diff"]')
    msgs_scroll(pg, "bottom")
    pg.click("#q-plus")
    wait(pg, ".cq-menu")
    pg.locator(".cq-menu .cq-mi", has_text="답하는 방식").click()
    pg.wait_for_timeout(200)
    pg.locator(".cq-menu .cq-mi", has_text="계획 먼저").click()
    pg.wait_for_timeout(300)
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(200)
    pg.click("#q-plus")
    wait(pg, ".cq-menu")


def prep_chat_grill(pg):
    chat_seed(pg)
    pg.keyboard.press("Escape")
    pg.click("#new")
    pg.wait_for_timeout(400)
    pg.click("#q-plus")
    wait(pg, ".cq-menu")
    pg.locator(".cq-menu .cq-mi", has_text="답하는 방식").click()
    pg.wait_for_timeout(200)
    pg.locator(".cq-menu .cq-mi", has_text="그릴미").click()
    pg.keyboard.press("Escape")
    chat_ask(pg, CO + " 지원동기에 쓸 소재를 찾고 싶어")
    pg.locator('#msgs [data-act="gq-o"]', has_text="추천대로").click()
    pg.locator("#msgs .gq-t").nth(1).fill("첫 주에 로트 번호 칸이 비어 있는 기록을 11건 찾았어")
    pg.evaluate("() => document.activeElement.blur()")
    msgs_scroll(pg, "bottom")
    pg.wait_for_timeout(400)


def prep_chat_next(pg):
    chat_seed(pg)
    open_conv(pg, "지원동기")
    msgs_scroll(pg, "bottom")


def prep_chat_live(pg):
    chat_seed(pg)
    fmenu(pg, CO + " QA", False)
    open_conv(pg, "지원동기")
    pg.evaluate("() => localStorage.setItem((document.documentElement.dataset.side ? 'ph:' : '') + 'chat-model', 'opus')")
    chat_ask(pg, "지원동기 첫 문장을 세 가지 버전으로 다시 써 줘", wait_done=False)
    pg.wait_for_function("() => /답을 쓰는 중/.test((document.getElementById('live-st') || {}).textContent || '')", timeout=30000)
    chat_ask(pg, "두 번째 버전으로 700자 전체를 다시 써 줘", wait_done=False)
    pg.wait_for_function("() => /기다리는 중/.test(document.getElementById('msgs').innerText)", timeout=20000)
    pg.wait_for_timeout(1200)
    # 글자가 계속 써지는 칸의 높이를 고정해, 표시를 붙이는 사이에 화면이 밀리지 않게 한다
    pg.evaluate("() => { const b = document.getElementById('live-body'); if (b) { b.style.height = b.offsetHeight + 'px'; b.style.overflow = 'hidden'; } }")
    msgs_scroll(pg, "bottom")


def open_iv_conv(pg):
    chat_seed(pg)
    fmenu(pg, CO + " QA", False)
    open_conv(pg, "면접 답변 평가")
    pg.evaluate("() => { const t = document.querySelector('#msgs .thumb'); if (t) t.scrollIntoView({ block: 'center' }); }")
    pg.wait_for_function("() => [...document.querySelectorAll('#msgs .thumb img')].every((i) => i.complete && i.naturalWidth > 0)", timeout=15000)
    # 긴 첨삭 본문은 첫 두 줄만 남긴다(평가 카드, 기억, 예약 같은 표시를 한 화면에 보이게)
    pg.evaluate("() => document.querySelectorAll('#msgs .msg.ai .ai-body').forEach((b) => { if (b.querySelector('.pick')) return; [...b.children].slice(2).forEach((x) => { x.style.display = 'none'; }); })")
    pg.wait_for_timeout(300)


def prep_chat_iv(pg):
    open_iv_conv(pg)
    msgs_scroll(pg, "top")
    pg.hover("#msgs .msg.ai .evc")   # 답 아래 줄은 마우스를 올려야 보인다
    pg.wait_for_timeout(300)


def prep_chat_more(pg):
    open_iv_conv(pg)
    pg.evaluate("() => { const t = document.querySelector('#msgs .thumb'); const m = document.getElementById('msgs'); m.scrollTop += t.getBoundingClientRect().top - m.getBoundingClientRect().top - 60; }")
    pg.wait_for_timeout(300)


def prep_chat_docs(pg):
    chat_seed(pg)
    pg.click("#go-docs")
    pg.wait_for_timeout(1000)
    pg.locator("#main a.btn", has_text="서류 추가").first.click()
    wait(pg, "#de-title")
    pg.fill("#de-title", "이력서")
    pg.fill("#de-text", "학력: OO대학교 화학과 졸업 예정\n전공 실험: 분석화학, 기기분석(HPLC, UV-Vis), 미생물학 실험\n자격: 화학분석기사 필기 합격, 토익 850\n경험: 학부연구생 6개월, 시험법 조건 검토와 실험노트 관리\n교육: %s GMP 기초 교육 이수" % ("의약품" if PH else "화장품"))
    pg.evaluate("() => scrollTo(0, 0)")
    pg.wait_for_timeout(400)


def prep_chat_settings(pg):
    chat_seed(pg)
    pg.click("#go-settings")
    wait(pg, "#st-g")
    pg.wait_for_timeout(600)
    pg.evaluate("() => { const c = document.querySelector('#main .cv-scroll'); c.scrollTop = c.scrollHeight; }")   # 아래 비밀번호 바꾸기까지 보이게
    pg.mouse.move(5, 5)
    pg.wait_for_timeout(300)


# ---------------------------------------------------------------- 내용
NAV = ".gnav-in > a"
PAGES = [
    dict(key="start", tab="처음", title="처음이야?",
         lead="화장품 품질(QA, QC) 채용 공고와 회사 정보를 한곳에 모아 둔 사이트야. 맨 위 메뉴로 페이지를 옮겨 다녀.",
         shots=[dict(img="start.webp", prep=prep_start, vh=330, caption="맨 위 메뉴", marks=[
             M(NAV + '[href="index.html"]:not(.brand)', "공고", "지금 접수 중인 화장품 QA, QC 공고가 다 모여 있어.", at="b", pad=2),
             M(NAV + '[href="companies.html"]', "회사", "국내 화장품 회사 목록이랑 회사별 정보, 기업조사를 볼 수 있어.", at="b", pad=2),
             M(NAV + '[href="guide.html"]', "준비", "용어와 면접 질문(말하기 연습), 자기소개서 문항과 작성 팁, 공고 우대사항, 자격시험 일정이 있어.", at="b", pad=2),
             M(NAV + '[href="conews.html"]', "소식", "회사 소식(실적, 공장, 인증, 회수, 인사)이랑 식약처 소식을 볼 수 있어.", at="b", pad=2),
             M(NAV + '[href="calendar.html"]', "캘린더", "별을 눌러 둔 공고의 마감이랑 면접, 개인 일정, 예약을 달력으로 한눈에 봐. 날씨랑 공휴일도 나와.", at="b", pad=2),
             M(NAV + '[href="saved.html"]', "지원 현황", "별을 눌러 둔 공고가 관심, 지원함, 서류 합격, 면접, 결과 순서로 모여. 다음 일정도 같이 보여. 옆 숫자는 모아 둔 개수야.", at="b", pad=2),
             M(NAV + '[href="chat.html"]', "첨삭.이력서.면접 (클로드)", "자기소개서 첨삭, 이력서 만들기, 면접 준비를 하는 페이지야. 비밀번호를 아는 사람만 쓰는 Claude 공간이야.", at="b", pad=2),
             M(".snow-btn", "눈", "누르면 '눈 내리기'와 '함박눈 영상 보기'를 골라. 동탄에 눈이 오는 날에는 기기마다 그날 처음 들어올 때 눈이 30초쯤 내려.", at="b", pad=3),
             M(".fw-btn", "폭죽", "누르면 '폭죽 터트리기'와 '폭죽 영상 보기'를 골라.", at="b", pad=3),
             M(".help-btn", "사용법", "지금 보고 있는 페이지의 사용법을 열어. 창 위쪽에서 다른 페이지 사용법도 골라 볼 수 있어.", at="b", pad=3),
             M(".theme", "다크 모드", "스위치를 켜면 화면이 어두워져. 고른 값은 이 기기에 저장돼.", at="b", pad=2),
         ]),
             dict(img="start-fw.webp", prep=prep_fw_menu, vh=330, clip=".fw-menu, .fw-btn", pad=40, caption="폭죽 단추를 누르면", marks=[
                 M(".fw-menu button", "폭죽 터트리기", "화면 위로 불꽃이 3초쯤 터지고 사라져. 여러 번 누르면 더 많이 터져.", has="터트리기", at="l", pad=3),
                 M(".fw-menu button", "폭죽 영상 보기", "불꽃놀이 영상 창이 열려. 1시간 불꽃놀이와 서울세계불꽃축제 공식 영상(2026 한국팀, 영국팀, 미국팀, 2024 하이라이트) 중에 골라 보고, 닫으면 영상도 멈춰.", has="영상 보기", at="l", pad=3),
             ])],
         tips=["별을 눌러 둔 공고와 회사, 캘린더 일정, 면접 평가 기록은 첨삭 탭 비밀번호를 **한 번 넣은 기기끼리 똑같이** 보여. 넣기 전에는 이 기기에만 있어.",
               "고른 필터, 연습 카드 표시(준비됨, 미흡), 다크 모드는 이 기기에만 저장돼.",
               "공고 제목을 누르면 원래 공고(사람인, 잡코리아, 회사 채용 사이트)가 새 창으로 열려. 지원은 그쪽에서 해.",
               "휴대폰처럼 좁은 화면에서는 로고 옆 '지금 페이지 이름 ▾'을 누르면 메뉴가 모두 펼쳐져. 공고를 언제 어디서 모았는지는 페이지 맨 아래 '수집 현황'에서 봐."]),

    dict(key="postings", tab="공고", title="공고",
         lead="접수 중인 화장품 품질 공고 가운데 QA 신입 공고부터 보여 줘. 마감이 가까운 순서고 새 공고는 맨 위에 와.",
         shots=[
             dict(img="postings-1.webp", prep=prep_postings, vh=820, caption="찾기와 걸러 보기", marks=[
                 M("#f-q", "검색", "회사 이름이나 공고 제목 일부를 치면 바로 걸러져."),
                 M("#stats", "요약 숫자", "오늘 마감, 3일 안에 마감, 새 공고가 지금 고른 직무와 경력 안에서 몇 건인지 보여 줘. 누르면 그 공고만 봐. 맨 오른쪽 칸은 전체 공고와 QA 신입을 한 번에 오가."),
                 M(['[data-job="all"]', '[data-job="QA"]', '[data-job="QC"]'], "직무", "전체, QA(품질보증), QC(품질관리) 중에 골라. 처음에는 QA와 신입이 켜져 있어. '전체'를 누르면 신입, 경력도 같이 풀려. 둘 다 뽑는 공고는 양쪽에 다 나와."),
                 M(['[data-toggle="entry"]', '[data-toggle="exp"]'], "신입, 경력", "둘 중 하나만 골라져. 한 번 더 누르면 풀려."),
                 M("#f-more", "필터", "누르면 아래 칸이 열리고 닫혀. 고른 조건 개수가 숫자로 붙어."),
                 M("#fpanel .fbox", "필터 칸", "회사 규모, 업종, 지역, 기업조사가 있는 회사, 고용형태, 급여가 적힌 공고, 마감 포함, 기숙사, 통근버스, 식사를 골라."),
                 M("[data-reset]", "초기화", "조건을 하나라도 바꾸면 생겨. 누르면 처음 상태로 돌아가.", at="tr"),
                 M("#f-sort", "정렬", "마감 임박순이나 최근 등록순으로 바꿔.", at="tr"),
             ]),
             dict(img="postings-2.webp", prep=prep_cards, vh=760, clip=".posts li:not([style*='none'])", caption="공고 한 건 보는 법", marks=[
                 M("[data-hm=card] .post-co a", "회사 이름", "누르면 그 회사 상세 페이지로 가. 회사 정보가 있는 회사만 눌러져.", at="l"),
                 M("[data-hm=card] .post-new", "새 공고, 내용 변경", "2일 안에 올라온 공고는 '새 공고', 2일 안에 내용이 바뀐 공고는 '내용 변경'이 붙어. 앞의 점은 지난 방문 뒤에 올라온 공고야.", at="tr"),
                 M("[data-hm=card] .post-title", "공고 제목", "누르면 원래 공고가 새 창으로 열려.", at="l"),
                 M("[data-hm=card] .post-meta", "조건", "직무(QA, QC), 경력, 지역, 고용형태, 학력, 급여(적힌 공고만), 기숙사, 통근버스, 교대근무 같은 조건과 출처야.", at="l"),
                 M("[data-hm=card] .post-side", "마감", "D-몇으로 남은 날을 보여 줘. 오늘 마감은 빨강, 3일 안은 주황이야. '채용 시 마감'은 마감일 없이 사람을 뽑으면 닫는 공고야.", at="tl"),
                 M("[data-hm=card] .go-prep", "지원 준비", "내 서류와 맞춰 보기, 이력서, 자기소개서, 면접 중에 고르면 이 공고가 붙은 채로 첨삭 탭이 열려. 질문을 보내면 대화가 그 회사 폴더에 모이고, 공고는 지원 현황에 관심으로 들어가. 하던 대화가 있으면 메뉴 맨 위에 보여서 바로 이어 갈 수 있어.", at="t"),
                 M("[data-hm=card] .fav", "별(관심 공고)", "누르면 지원 현황 페이지에 모여. 한 번 더 누르면 빠져.", at="tr"),
             ]),
             dict(img="postings-3.webp", prep=prep_todo, vh=900, clip="#todo", caption="오늘 할 일", marks=[
                 M('#todo [data-todo="new"]', "새 공고", "새로 올라온 QA 신입 공고 수야. 누르면 그 공고만 남아.", at="l", pad=0),
                 M('#todo a[href*="calendar.html"]', "일정, 시험", "7일 안에 있는 면접, 필기, 서류 발표와 캘린더에 넣은 시험이야. 누르면 캘린더의 그 날짜가 열려.", all=True, at="l", pad=0),
                 M('#todo a[href*="saved.html"]', "관심 마감", "별을 눌러 둔 공고 중에 3일 안에 마감하는 공고야. 누르면 지원 현황의 그 공고로 바로 가.", all=True, at="l", pad=0),
                 M('#todo a[href*="company.html"]', "관심 회사", "관심 회사에 새 공고나 새 소식이 나오면 알려 줘. 누르면 그 회사의 공고나 새 소식이 열려.", all=True, at="l", pad=0),
             ]),
         ],
         tips=["'오늘 할 일'은 여섯 줄까지 보여 주고, 더 있으면 '더 보기'를 눌러 그 자리에서 펼쳐. 해당하는 것이 없으면 안 보여.",
               "한 번에 20건씩 보여 주고 '더 보기'로 더 불러와. QA를 고르면 아래에 QC와 품질 공고가 '비슷한 공고'로 따로 나와.",
               "채용 대행사가 올린 공고에는 '채용 대행'이 붙어. 실제로 일할 회사는 공고 본문에서 확인해.",
               "고른 필터는 이 기기에 기억돼서 다음에 들어와도 그대로야. 검색어는 기억하지 않아.",
               "'재공고'는 같은 제목으로 전에도 올라왔던 공고, '묶음 공고'는 여러 직무를 함께 뽑으면서 품질 직무가 들어 있는 공고야.",
               "교대근무가 있는 공고가 있으면 필터 칸에 '교대근무 제외'가 생겨."]),

    dict(key="companies", tab="회사", title="회사",
         lead="국내 화장품 회사를 규모, 업종, 지역으로 나눠 보여 줘. 공고가 없는 회사도 들어 있어.",
         shots=[dict(img="companies.webp", prep=prep_companies, vh=860, caption="회사 찾기", marks=[
             M("#f-q", "검색", "회사 이름, 하는 일, 업종, 주소로 찾아."),
             M("#f-group .chip", "규모", "전체, 대기업, 중견기업, 중소기업, 규모 미확인으로 나눠. 숫자는 회사 수야.", all=True),
             M(["#f-kind", "#f-sido", "#f-size"], "업종, 지역, 사원 수", "브랜드사, 제조·ODM, 용기, 원료, 유통과 시도, 사원 수(50명 미만, 50~299명, 300명 이상)로 걸러. 사원 수를 고르면 사원 수를 모르는 회사는 빠져.", at="t"),
             M('[data-toggle="cgmp"]', "CGMP 적합업소", "식약처 화장품 GMP 적합 판정을 받은 제조소가 있는 회사만 봐.", at="t"),
             M(['[data-toggle="research"]', '[data-toggle="open"]'], "기업조사 있음, 접수 중 공고 있음", "기업조사를 해 둔 회사나 지금 품질 공고가 열려 있는 회사만 봐.", at="b"),
             M(".cards .card:first-child", "회사 카드", "로고(없으면 이름 첫 글자), 회사 이름, 업종과 규모, 하는 일, 위치와 설립 연도와 사원 수, 품질 근무지와 품질 채용 방식, 접수 중 공고 수, 표시(CGMP, 기업조사, 새 소식 수), 홈페이지가 있어. 이름을 누르면 상세 페이지로 가."),
             M(".cards .card:first-child .fav", "별(관심 회사)", "회사를 관심 회사에 넣어. 지원 현황 페이지에서 회사끼리 표로 비교할 수 있어.", at="tr"),
         ])],
         tips=["기업조사가 있는 회사, 품질 채용 정보가 있는 회사가 위쪽에 와. 한 번에 60곳씩 보여 주고 '더 보기'로 더 불러와.",
               "고른 조건은 이 기기에 기억되고, 하나라도 바꾸면 '초기화'가 생겨.",
               "회사 이름 옆 그림은 그 회사 홈페이지에 걸린 아이콘이야. 홈페이지가 없거나 아이콘을 못 받은 회사는 이름 첫 글자가 나와.",
               "휴대폰에서는 '필터'를 누르면 업종, 지역, CGMP 같은 조건이 펼쳐져. 고른 조건 수가 단추에 붙어."]),

    dict(key="company", tab="회사 상세", title="회사 상세",
         lead="회사 하나의 기업조사, 공고와 채용 시기, 자소서 문항, 회사 정보와 소식을 목차로 나눠 보여 줘.",
         shots=[
             dict(img="company-1.webp", prep=prep_company, vh=860, caption="윗부분", marks=[
                 M("#company .cta", "바로가기 단추", "채용 사이트, 홈페이지, 사람인 기업정보는 새 창으로 열려. '지원 준비'를 누르면 이 회사가 붙은 채로 첨삭 탭에서 자기소개서, 면접, 회사 질문을 시작해. '관심 회사'로 회사를 모아 둬."),
                 M("#company .facts", "요약", "품질 직무가 일하는 곳(또는 제조소), 품질 채용 방식, 전형 순서야."),
                 M(".co-side", "목차", "기업조사, 공고, 자소서 문항, 회사 정보 중 하나를 골라 봐. 기업조사가 있는 회사는 기업조사부터 보여. 넓은 화면은 왼쪽, 휴대폰은 위쪽에 붙어 있어. 공고 옆 숫자는 접수 중인 공고 수야.", at="l"),
                 M("#company .co-sec .posts", "접수 중인 품질 공고", "이 회사의 지금 공고야.", at="tl"),
             ]),
             dict(img="company-2.webp", prep=prep_company2, vh=860, caption="채용 시기", marks=[
                 M("#company .months", "품질 공고가 올라온 달", "이 사이트가 모은 공고가 몇 월에 올라왔는지 세어 둔 거야. 숫자가 있는 달이 채용이 열렸던 달이야."),
                 M("#company .season-kv", "공고 요약", "모은 공고 수, 최근 등록일, 평균 접수 기간이야.", at="tl"),
                 M("#company .seasons", "신입·인턴 채용 시기", "합격 자기소개서를 기준으로 연도별 상반기, 하반기 채용과 품질 직무 이름을 보여 줘."),
             ]),
             dict(img="company-3.webp", prep=prep_company3, vh=860, caption="기업조사", marks=[
                 M(".co-side a[data-g=research]", "기업조사", "기업조사를 해 둔 회사에만 목차에 있어. 조사한 날짜가 제목 아래에 붙어.", at="l"),
                 M("#g-research .fresh", "새 소식", "조사한 뒤에 새로 잡힌 소식, 회수 공표, 품질 공고, 자소서 문항이 여기 모여. 제목을 누르면 원문으로 가. 새로 잡힌 게 없으면 이 칸은 안 보여."),
                 M("#research-body .rcard:first-child", "조사 카드", "회사 개요, 생산과 품질 체계, 품질 직무와 채용, 전형, 최근 이슈, 준비 포인트가 카드로 나뉘어 있어. 지원 동기와 면접 준비에 그대로 쓸 수 있게 정리했어."),
             ]),
             dict(img="company-4.webp", prep=prep_company4, vh=860, caption="기업조사 보강", marks=[
                 M("#g-research .upd-n", "보강한 날과 내용", "조사한 뒤에 중요한 소식이 나와서 글을 고친 회사야. 고친 날과 고친 내용이 붙어 있고, 내용을 누르면 근거가 된 기사나 공시로 가."),
                 M("#research-body .u-new", "보강 표시", "그때 새로 넣거나 고친 줄이야. '보강'이 붙은 줄만 봐도 뭐가 달라졌는지 알 수 있어.", at="tl"),
             ]),
         ],
         tips=["기업조사 글은 매달 첫 목요일에 그동안 나온 소식을 보고 중요한 것만 골라서 고쳐. 그 사이에 나온 건 '새 소식' 칸에 먼저 떠.",
               "'공고' 칸 아래쪽 '지난 공고'는 접혀 있어. 누르면 펼쳐지고, 같은 제목으로 여러 번 올라온 공고는 '같은 공고 N건'으로 묶여.",
               "'회사 정보' 칸에는 사람인 회사 정보, CGMP 적합업소, 최근 6개월 소식, 회수와 판매중지 공표가 있어. 회사마다 있는 칸만 보여.",
               "회수와 판매중지 공표에 '공표된 회수가 없어요'가 나오면 소비자24에 이 회사 회수 공표가 없는 거야."]),

    dict(key="guide", tab="용어와 면접", title="준비: 용어와 면접",
         lead="화장품 QA, QC 면접에 나오는 용어, 기준, 면접 질문, 실제 회수 사례를 정리해 둔 곳이야. 카드로 한 장씩 말하며 연습하고 Claude에게 평가받을 수 있어.",
         shots=[
             dict(img="guide-1.webp", prep=prep_guide, vh=980 if PH else 820, caption="읽기", marks=[
                 M(".pside-in > .pside-pg", "준비 안의 탭", "용어와 면접, 자기소개서, 우대사항, 시험 일정으로 옮겨 가.", all=True, at="tr"),
                 M(".pside-grp.open", "목차", "용어, 기준, 면접 질문, 면접 연습, 회수 사례로 묶여 있어. 누른 부분만 오른쪽에 보이고, 묶음 이름을 누르면 접고 펼쳐.", at="r"),
                 M('.pside-grp[data-grp="drill"] .pside-gh', "면접 연습", "면접 질문과 용어를 카드로 한 장씩 연습하는 '연습 카드'와, Claude에게 평가받은 답이 모이는 '기록'이 있어.", at="r"),
                 M("#f-q", "검색", "모든 묶음에서 그 글자가 들어간 항목만 모아 보여 줘. 지우면 보던 곳으로 돌아와."),
                 M('section.guide:not([hidden]) .terms > div:first-child', "항목", "굵은 글씨가 용어, 아래가 뜻과 현업에서 쓰는 장면이야."),
             ]),
             dict(img="guide-4.webp", prep=prep_guide_phone, vh=760, caption="휴대폰: 목차", marks=[
                 M("#ptoc-btn", "목차 단추", "지금 보는 곳이 적혀 있어. 누르면 목차가 펼쳐지고, 하나를 고르면 닫혀.", at="tr"),
                 M(".pside-in > .pside-pg", "준비 안의 탭", "용어와 면접, 자기소개서, 우대사항, 시험 일정으로 옮겨 가.", all=True, at="tr"),
                 M('.pside-grp[data-grp="term"] ul', "묶음", "용어, 기준, 면접 질문, 면접 연습, 회수 사례가 차례로 이어져. 아래로 밀면 나머지가 나와.", at="tr"),
             ]),
             dict(img="guide-2.webp", prep=prep_drill, vh=1020, clip="#drill", pad=4, caption="연습: 말로 답하기", marks=[
                 M(['[data-drill="ask"]', '[data-drill="term"]'], "면접 질문, 용어", "어떤 카드로 연습할지 골라. 용어는 '뜻 보고 맞히기'로 거꾸로도 할 수 있어.", at="l"),
                 M('[data-dview="rec"]', "기록", "Claude에게 평가받은 답이 모여. 아래 '기록' 화면이야.", at="r"),
                 M(["#d-scope", '[data-dopt="weak"]'], "범위, 미흡만", "연습할 묶음을 고르거나, '미흡'으로 표시한 카드만 다시 봐.", at="r"),
                 M("#d-prog", "진행", "준비됨, 미흡, 남은 카드 수야. '기록 지우기'로 처음부터 다시 해.", at="l"),
                 M("#d-ans", "내 답변", "답을 직접 적거나 말하기로 받아 적어. 적은 답은 이 기기에 남아."),
                 M('#d-card [data-act="mic"]', "말하기", "누르고 말하면 내 답변 칸에 글로 적혀. 다 말하면 '멈추기'를 눌러. 처음에는 마이크를 써도 되는지 물어.", at="l"),
                 M("#d-time", "시간, 말 빠르기", "카드를 연 뒤 걸린 시간이야. 말하기를 쓰면 말한 시간과 1분에 몇 자를 말했는지(자/분) 보여 줘. 250~350자/분이 듣기 편한 빠르기야.", at="t"),
                 M('#d-card [data-act="eval"]', "Claude에게 평가받기", "답이 있으면 생겨. 누르면 첨삭 탭 '모의 면접' 폴더에 새 대화가 열리고, Claude가 점수와 잘한 점, 고칠 점을 알려 줘.", at="t"),
                 M('[data-act="show"]', "답변 포인트", "누르면 질문 의도와 답변 포인트가 펼쳐져. 용어 카드에서는 '뜻 보기'야."),
                 M(['[data-act="weak"]', '[data-act="ok"]', '[data-act="skip"]'], "미흡, 준비됨, 건너뛰기", "내 답을 스스로 표시하고 다음 카드로 넘어가."),
             ]),
             dict(img="guide-3.webp", prep=prep_drill_rec, vh=1060, clip="#drill", pad=4, caption="연습: 기록", marks=[
                 M('[data-dview="rec"]', "기록", "다시 누르면 연습 카드로 돌아와. 처음에는 첨삭 탭 비밀번호를 한 번 넣어.", at="r"),
                 M("#d-rec .iv-stats", "평균 점수", "평가받은 횟수와 전체 평균, 실무, 인사, 임원 면접별 평균 점수야.", at="l"),
                 M("#d-rec .iv-low", "점수 낮은 질문", "질문마다 가장 최근 점수로 낮은 세 개를 골라 줘. '다시 연습'을 누르면 그 질문 카드가 맨 앞에 나와.", at="l"),
                 M("#d-rec .iv-list > .iv-item:first-child", "평가 한 건", "날짜, 면접 유형, 별점, 질문, 걸린 시간, 말 빠르기, 잘한 점과 고칠 점이야.", at="l"),
                 M("#d-rec .iv-list > .iv-item:first-child .iv-acts > *", "내 답변, 대화 보기, 다시 연습", "그때 한 답을 펼쳐 보거나, 평가받은 첨삭 탭 대화로 가거나, 그 질문을 다시 연습해.", all=True, at="r"),
             ]),
         ],
         tips=["용어 맨 앞 '꼭 볼 용어 30개'는 QA 공고 본문 키워드와 면접 질문에 많이 나온 것부터 고른 거야. 외운 건 '외움'을 눌러 두고 '안 외운 것만'으로 남은 것만 봐. 표시는 이 기기에 저장돼.",
               "맨 아래 '이전', '다음'으로 앞뒤 부분을 차례로 넘겨 볼 수 있어. 주소 끝(#law 같은)을 저장해 두면 그 부분이 바로 열려.",
               "카드 표시(준비됨, 미흡)와 적어 둔 답은 이 기기에만 저장돼. 평가 기록은 비밀번호를 넣은 모든 기기에서 같아.",
               "말하기는 크롬, 엣지, 삼성 인터넷, 사파리에서 돼. 시끄러운 곳에서는 잘못 받아 적을 수 있으니 내 답변 칸에서 고쳐.",
               "아래 '회수 사례'에는 소비자24 회수 공표를 사유별로 묶어 근거 조항, 기준, QA가 확인할 지점을 붙여 뒀어."]),

    dict(key="essay", tab="자기소개서", title="준비: 자기소개서",
         lead="합격 자기소개서에 나온 회사별 문항과 문항 유형별 작성 팁을 모아 둔 곳이야.",
         shots=[
             dict(img="essay-1.webp", prep=prep_essay, vh=860, caption="문항 찾기", marks=[
                 M(".pside-sub", "목차", "회사별 문항, 유형별 작성 팁, 글자 수별 구성, QA 소재, 문항 유형 중 누른 것만 오른쪽에 보여. 맨 뒤 '문항 유형'은 유형별 비율 막대이고, 막대를 누르면 그 유형 문항으로 와.", at="tr"),
                 M("#f-q", "검색", "회사 이름, 직무, 문항 글자로 찾아. 다른 부분을 보다가 쳐도 회사별 문항으로 옮겨 가."),
                 M("#f-co", "회사", "한 회사의 문항만 봐. 숫자는 문항 수야. 고르면 작성 팁도 그 회사 유형에 맞춰져.", at="tl"),
                 M("[data-qa]", "품질 직무", "품질 직무 지원자가 받은 문항만 남겨.", at="t"),
                 M("#f-type", "문항 유형", "직무 역량, 지원 동기처럼 한 유형 문항만 봐. 숫자는 그 유형 문항 수야.", at="t"),
                 M("#essays .es-co:first-child", "회사별 문항", "회사 이름을 누르면 회사 상세로 가. 문항마다 연도, 글자 수, 유형, 직무가 붙고, 펼치면 그 회사에 맞춘 작성 포인트(현업자 관점, 지원자 관점)와 소재 찾기, 감점 포인트가 나와."),
                 M("#essays .es-co:first-child .es-go", "이 문항으로 쓰기", "누르면 회사 이름, 문항, 글자 수가 입력칸에 채워진 채로 첨삭 탭이 열려.", at="l"),
             ]),
             dict(img="essay-2.webp", prep=prep_essay_tips, vh=1000, clip='[data-toc="tip"] h2, #tips .es-kinds, #tips details[open]', pad=10, caption="문항 유형별 작성 팁", marks=[
                 M("#f-co", "회사", "회사를 고르면 아래 회사 유형이 저절로 골라져.", at="tl"),
                 M("#tips .es-kinds", "회사 유형", "공통, 브랜드사, ODM, 원료, 용기 중에 골라. 회사를 골라 정해졌으면 옆에 회사 이름이 붙어."),
                 M("#tips details[open] > summary", "문항 유형", "지원 동기, 직무 역량처럼 유형마다 접혀 있어. 누르면 펼쳐지고 닫혀.", pad=0),
                 M("#tips details[open] .es-ask", "이 문항에서 보는 것", "회사가 이 문항으로 알고 싶은 것이야.", pad=3, at="l"),
                 M("#tips details[open] .es-pair:not(.hd) .pro", "현업자 관점", "현업 품질 담당자가 이 문항을 어떻게 읽는지야. 회사 유형마다 달라져.", all=True),
                 M("#tips details[open] .es-pair:not(.hd) .me", "지원자 관점", "그래서 내 글에 무엇을 쓰면 되는지야. 같은 줄의 현업자 관점과 짝이야.", all=True, at="tr"),
                 M("#tips details[open] .es-cols", "소재 찾기, 감점 포인트, 면접 꼬리 질문", "쓸 경험을 찾는 법, 점수를 깎는 표현, 이 글을 보고 면접에서 이어서 물을 만한 질문이야."),
             ]),
         ],
         tips=["작성 팁은 참고용이야. 내 경험과 맞지 않는 포인트를 억지로 넣지 않아도 돼.",
               "글자 수별 구성과 화장품 QA 지원자가 쓸 소재는 목차에서 바로 열어."]),

    dict(key="keywords", tab="우대사항", title="준비: 우대사항",
         lead="공고 본문에 어떤 자격과 우대 조건이 자주 나오는지 비율로 보여 줘.",
         shots=[dict(img="keywords.webp", prep=prep_keywords, vh=860, caption="자주 나오는 조건", marks=[
             M(['[data-job="all"]', '[data-job="QA"]', '[data-job="QC"]'], "직무", "QA나 QC 공고만 세어."),
             M(['[data-sec=""]', '[data-sec="must"]', '[data-sec="plus"]', '[data-sec="work"]'], "어디서 셀지", "본문 전체, 자격요건, 우대사항, 담당업무 중 어느 칸에서 셀지 골라."),
             M(['[data-toggle="entry"]', '[data-toggle="closed"]'], "신입 가능, 마감 포함", "신입이 지원할 수 있는 공고만 세거나, 마감된 공고까지 넣어서 세.", at="tr"),
             M("#keywords .bars li:nth-child(-n+4)", "비율 막대", "공고 중 몇 %에 나오는지야. 막대를 누르면 아래에 그 조건이 나온 공고 목록이 열려.", all=True),
         ])],
         tips=["목록 맨 아래에는 급여가 적힌 공고만 따로 모아 둬."]),

    dict(key="exams", tab="시험 일정", title="준비: 시험 일정",
         lead="토익, 맞춤형화장품조제관리사, 화학분석기사와 품질경영기사의 접수와 시험 날짜를 모아 둔 곳이야.",
         shots=[dict(img="exams.webp", prep=prep_exams, vh=860, caption="다가오는 일정", marks=[
             M("#stats", "가까운 일정", "시험마다 가장 가까운 접수나 시험이 언제인지 D-day로 보여 줘."),
             M("#exams .exam:first-child .exam-head", "시험 이름과 공식 사이트", "오른쪽 주소를 누르면 접수하는 공식 사이트가 열려."),
             M("#exams .exam:first-child .tbl", "회차 표", "접수 기간, 시험일, 발표일이야. 지금 접수 중인 회차에는 '접수 중'이 붙고, 시험마다 가장 가까운 날짜 하나에 D-day가 붙어(3일 안이면 빨간색)."),
             M("#exams .exam:first-child .ex-cal", "캘린더에 넣기", "'+ 캘린더'를 누르면 그 회차의 접수와 시험, 발표 날짜가 캘린더와 '오늘 할 일'에 나와. 한 번 더 누르면 빠져.", all=True, at="t"),
         ])],
         tips=["날짜는 시행 기관 발표 기준이야. 접수 전에 공식 사이트에서 한 번 더 확인해.",
               "끝난 회차가 생기면 '지난 회차 포함' 단추가 나와. 누르면 끝난 회차도 표에 보여.",
               "휴대폰에서는 표 대신 회차마다 카드로 보여."]),

    dict(key="conews", tab="회사 소식", title="소식: 회사 소식",
         lead="업계 신문과 DART 공시에서 화장품 회사 소식을 모아 분류해 둔 곳이야.",
         shots=[dict(img="conews.webp", prep=prep_conews, vh=860, caption="소식 보기", marks=[
             M(".ptabs", "회사 소식, 식약처 소식", "두 가지 소식 사이를 옮겨 가."),
             M("#f-q", "검색", "회사 이름이나 제목으로 찾아."),
             M('.subnav [data-cat]', "분류", "실적, 공장과 투자, CGMP와 인증, 회수와 처분, 대표와 임원 인사, 채용으로 걸러.", all=True),
             M("#f-co", "회사", "한 회사 소식만 봐.", at="tr"),
             M("#news > *:first-child", "소식 목록", "회사, 제목, 분류, 출처, 날짜야. 최근 글에는 '새 글'이 붙어. 제목을 누르면 원래 기사나 공시가 새 창으로 열려."),
         ])],
         tips=["한 번에 60건씩 보여 주고, 맨 아래 '더 보기'로 더 불러와.",
               "면접 전에 지원 회사를 골라 최근 소식을 훑어보면 회사 질문 준비에 좋아."]),

    dict(key="news", tab="식약처 소식", title="소식: 식약처 소식",
         lead="식약처 누리집의 화장품 관련 보도자료, 고시 개정, 입법예고, 공지를 모아 둔 곳이야.",
         shots=[dict(img="news.webp", prep=prep_news, vh=820, caption="식약처 소식 보기", marks=[
             M(".ptabs", "회사 소식, 식약처 소식", "두 가지 소식 사이를 옮겨 가."),
             M("#f-q", "검색", "제목이나 담당 부서로 찾아."),
             M('.subnav [data-kind]', "분류", "보도자료, 고시 제정과 개정, 입법예고와 행정예고, 공지로 걸러.", all=True),
             M("#news > *:first-child", "소식 목록", "제목, 분류, 담당 부서, 날짜야. 최근 글에는 '새 글'이 붙어. 제목을 누르면 식약처 원문이 열려."),
         ])],
         tips=["고시 개정과 입법예고는 면접에서 '최근 화장품 규제 변화' 질문을 준비할 때 써."]),

    dict(key="calendar", tab="캘린더", title="캘린더",
         lead="별을 눌러 둔 공고의 마감과 면접, 서류 발표 같은 일정, 개인 일정, Claude 예약을 한 달력에서 봐. 날씨와 공휴일도 같이 나와.",
         shots=[
             dict(img="calendar-1.webp", prep=prep_cal_month, vh=1200, clip="header .wrap, .my", pad=10, caption="달력", marks=[
                 M(".my-next", "다가오는 일정", "가까운 일정 세 개를 D-day로 보여 줘. 공고 일정, 아직 지원하지 않은 관심 공고의 마감, 시험, 중요한 개인 일정이 들어가. 마감이 많아도 가장 가까운 면접은 늘 보여. 누르면 그날로 가."),
                 M(".cal-seg", "연, 월, 일", "보기를 바꿔. 연에는 중요 일정만, 월에는 중요와 보통 일정, 일에는 모든 일정이 보여."),
                 M([".cal-nav [data-cstep]", ".cal-t", "[data-ctoday]"], "앞뒤로", "‹ ›로 앞뒤 달(연, 날)로 가고 '오늘'로 돌아와.", all=True, at="l"),
                 M(".cal-set", "날씨 위치", "날씨를 볼 동네야. 처음에는 동탄이고, 누르면 지역을 찾아 바꿔.", at="tr"),
                 M(".mc.today .wx", "날씨", "앞으로 보름쯤의 날씨와 최고, 최저 기온이야.", at="t"),
                 M(".mc-hol", "공휴일", "공휴일은 빨간 날로 이름이 붙어.", at="b"),
                 M(".mc .ci.c-iv", "일정 표시", "마감, 면접, 서류 발표와 필기, 시험, 개인 일정, ⏰ 예약이 색으로 나뉘어. 날짜를 누르면 그날 일정을 자세히 봐(아래 화면).", at="l"),
             ]),
             dict(img="calendar-2.webp", prep=prep_cal_day, vh=1140, clip=".cal", pad=10, caption="그날 일정", marks=[
                 M(".dv-head", "그날 날씨, + 일정", "날씨 위치의 그날 날씨와 비 올 확률이야. '+ 일정'으로 개인 일정을 더해."),
                 M(".ev-form .ev-title, .ev-form .ev-row", "일정 칸", "제목, 날짜, 끝 날짜(여러 날 일정), 시간, 메모를 적고 저장해.", all=True),
                 M(".ev-imp", "중요도", "중요, 보통, 낮음 중에 골라. 중요도에 따라 연, 월 보기에 보이는지가 정해져.", at="l"),
                 M(".dv-it.c-lo", "개인 일정", "중요도(중요, 보통, 낮음), 제목, 메모가 보여. 메모가 없으면 '+ 메모'를 눌러 적어. '지우기'는 한 번 더 눌러야 지워져.", at="l"),
                 M(".dv-it.c-sc", "⏰ 예약", "첨삭 탭에서 만든 예약도 그날에 보여. 누르면 예약 화면으로 가.", at="l"),
                 M(".dv-it.c-iv .dv-t", "면접 일정", "지원 현황의 공고에 넣은 면접이야. 회사 이름을 누르면 회사 상세로 가고, 메모는 공고 카드와 같이 바뀌어.", at="tr"),
                 M(".dv-it.c-iv .dv-wx", "회사 지역 날씨", "면접 날에는 회사가 있는 지역의 날씨를 보여 줘.", at="b"),
                 M(".dv-it.c-iv .dv-prep", "⏰ 전날 준비 예약", "누르면 면접 전날 밤 9시에 Claude가 회사 최근 소식, 예상 질문, 답변 방향을 정리하도록 예약해. 결과는 첨삭 탭에서 봐.", at="r"),
             ]),
         ],
         tips=["처음에는 첨삭 탭 비밀번호를 한 번 넣어야 보여. 넣은 기기끼리 일정이 똑같이 보여.",
               "공고 일정(면접, 서류 발표, 필기)은 지원 현황의 공고 카드에서 '+ 일정'으로 넣고, 토익 같은 시험은 시험 일정 페이지에서 '+ 캘린더'로 넣어.",
               "날씨는 앞으로 보름쯤까지만 나와."]),

    dict(key="saved", tab="지원 현황", title="지원 현황",
         lead="별을 눌러 둔 공고가 면접, 서류 합격, 지원함, 관심, 결과 묶음으로 모이는 곳이야. 일정과 메모를 적어 두면 맨 위 '캘린더'에도 나와.",
         shots=[
             dict(img="saved-1.webp", prep=prep_saved, vh=900, caption="공고 관리", marks=[
                 M("#stats", "요약 숫자", "지금까지 지원한 공고, 서류를 통과한 공고, 면접까지 간 공고, 최종 합격한 공고 수야. 지금 면접 단계인 공고는 지원과 서류 통과에도 들어가서 아래 단계 숫자보다 클 수 있어."),
                 M('[data-view]', "단계", "전체, 관심, 지원함, 서류 합격, 면접, 결과, 관심 회사, 회사 비교 중에 골라 봐. 옆 숫자는 그 단계의 공고 수야.", all=True),
                 M("#unlock", "잠금 풀기", "첨삭 탭 비밀번호를 한 번 넣으면 지원 현황과 일정이 휴대폰, 컴퓨터 어디서나 똑같이 보이고 캘린더도 열려. 넣고 나면 이 단추는 사라져.", at="l"),
                 M("#saved .posts li:first-child select.state", "단계 고르기", "관심, 지원함, 서류 합격, 면접, 최종 합격, 불합격 중에 골라. 고르면 그 단계 묶음으로 옮겨 가. '면접'을 고르면 면접 날짜 칸이 바로 열려. '최종 합격'을 고르면 축하 불꽃이 터져.", at="l"),
                 M("#saved .posts li:first-child .pd-add", "+ 일정", "서류 발표, 필기, 면접 같은 날짜를 여러 개 넣어. 넣은 날짜는 캘린더에 나와.", at="t"),
                 M("#saved .posts li:first-child input.memo", "메모", "공고에 남길 짧은 메모야. 없으면 '+ 메모'를 눌러 적고, 치는 대로 저장돼.", at="t"),
                 M("#saved .posts li:first-child .post-when", "다음 일정", "가장 가까운 일정과 남은 날이야. 일정이 없으면 관심 공고는 마감일, 나머지는 지금 단계가 보여.", at="t"),
                 M("#saved .posts li:first-child .go-prep", "지원 준비", "내 서류와 맞춰 보기, 이력서, 자기소개서, 면접 중에 고르면 이 공고가 붙은 채로 첨삭 탭이 열려.", at="tr"),
                 M("#saved .posts li:first-child .pn-conv", "이어서 하기", "이 공고로 하던 첨삭 대화가 있으면 보여. 누르면 가장 최근 대화가 열려.", at="t"),
                 M("#saved .posts li:first-child .pds .pd", "일정 줄", "'면접 12.21(월) 14:00 메모'처럼 한 줄로 보여. 누르면 종류, 날짜, 시간, 메모를 고치고 '완료'로 닫아. 남은 날은 D-day로 붙고, 고칠 때 ×로 지워.", at="l"),
                 M("#saved .posts li:first-child .fav", "별", "한 번 더 누르면 지원 현황에서 빠져.", at="tr"),
             ]),
             dict(img="saved-2.webp", prep=prep_saved_cmp, vh=760, caption="회사 비교", marks=[
                 M("table.cmp", "회사 비교 표", "관심 회사를 규모, 사업, 위치, 설립, 사원 수, 매출, 평균 연봉, CGMP, 접수 중 공고로 나란히 비교해. 회사 이름을 누르면 상세 페이지로 가."),
             ]),
         ],
         tips=["비밀번호를 넣기 전에 모은 관심 공고도 잠금을 풀면 그대로 옮겨져.",
               "공고가 사이트 목록에서 사라져도 지원 현황에는 남아. 지원하지 않은 채 마감된 공고는 '마감된 관심 공고'로 접혀.",
               "다가오는 일정과 달력은 맨 위 '캘린더'에서 봐."]),

    dict(key="chat", tab="첨삭(클로드)", title="자기소개서 첨삭 및 면접 준비 (클로드)",
         lead="Claude에게 자기소개서 첨삭, 면접 준비, 취업 질문을 하는 곳이야. 대화와 서류는 비공개 저장소에 저장돼. 아래 화면은 예시 대화야.",
         shots=[
             dict(img="chat-0.webp", prep=prep_chat_lock, vh=560, caption="들어가기", marks=[
                 M("#lock-pw", "비밀번호", "처음 한 번 넣고 '들어가기'를 누르면 이 기기에서는 다음부터 바로 열려. 캘린더, 지원 현황 맞추기, 연습 기록도 같은 비밀번호로 열려."),
             ]),
             dict(img="chat-1.webp", prep=prep_chat, vh=920, caption="대화 화면", marks=[
                 M("#new", "새 질문", "새 대화를 열어."),
                 M("#find", "대화 검색", "띄어 쓴 낱말이 제목이나 내용에 모두 들어 있는 대화를 찾아. 찾은 자리가 목록에 같이 보여."),
                 M(".cw-fold.top", "폴더", "'+ 새 폴더'로 만들어. 폴더에 마우스를 올리면 +와 ⋯가 보여(휴대폰은 늘 보여). +는 그 폴더에 새 질문이야. 폴더 안에 폴더를 한 단계 더 만들 수 있고, 대화나 폴더를 끌어다 넣어.", all=True, at="tr"),
                 M(".cq-menu", "폴더 관리(⋯)", "이름 바꾸기, 폴더 지침, 하위 폴더 만들기, 폴더 삭제야. 폴더 지침은 그 폴더 대화에만 붙는 부탁이고, 있으면 폴더 이름 옆에 '지침'이 붙어.", at="r"),
                 M(".cw-tools", "내 자료", "내 서류(이력서, 자소서와 회사별로 모은 답변 모음), 예약(정한 시각에 Claude가 할 일), 지침·설정(답하는 방식, Claude가 기억한 내 경험, 비밀번호), 이력서 만들기(공통 이력서나 공고에 맞춘 이력서)야.", at="tr"),
                 M("#h-folder", "폴더 고르기", "이 대화를 넣을 폴더를 골라. 휴대폰에서는 오른쪽 ⋯의 '폴더 옮기기'에서 옮겨.", at="t"),
                 M("#h-more", "대화 관리(⋯)", "제목 바꾸기, 갈래 만들기(지금까지의 대화를 복사해 다른 방향으로 이어 가기), 내보내기(PDF, Word, 텍스트), 삭제야.", at="tr"),
                 M(".msg.me .msg-meta", "내 질문 아래", "질문에 마우스를 올리면(휴대폰은 질문을 누르면) 글자 수, 복사, 고치기, 자주 쓰는 부탁에 추가가 보여. 고치기를 누르면 질문을 고쳐 그 자리부터 다시 물어.", at="l"),
                 M(".cw-foot", "사용량 안내", "Claude 사용량은 매주 목요일 오전 11시에 다시 채워져.", at="t"),
             ]),
             dict(img="chat-2.webp", prep=prep_chat_block, vh=920, clip="#msgs .msg.ai .blk, .cq-menu", pad=12, caption="첨삭본 상자", marks=[
                 M("#msgs .blk-h", "첨삭본", "고쳐 쓴 글은 상자로 따로 나오고 글자 수가 붙어."),
                 M('#msgs [data-act="copy-blk"]', "복사", "상자 글만 복사해.", at="bl"),
                 M('#msgs [data-act="diff"]', "비교", "원래 글과 견줘서 바뀐 곳을 보여 줘(아래 화면).", at="b"),
                 M(".cq-menu", "점검", "'점검'을 누르면 열려. 따로 검토는 누가 썼는지 모르는 사람이 처음 읽듯 이 글만 같은 기준으로 다시 평가해. 제출 전 점검은 다른 회사 이름, 맞춤법, 글자 수, 문항에 다 답했는지 확인해. 꼬리 질문 뽑기는 면접관이 이 글을 보고 더 물어볼 만한 곳만 골라 줘. 공고 맞춤표는 공고가 바라는 것과 네 경험을 짝지어 보여 주고, 없는 건 없다고 알려 줘. 글자 수 맞춤은 글자 수와 세는 방법(공백 포함, 공백 제외, 바이트)을 넣으면 그 제한에 맞춰 고쳐 줘.", at="r"),
                 M('#msgs [data-act="save-menu"]', "저장", "내 서류, 답변 모음(회사와 문항을 붙여 모아 두기. 회사를 비우면 공통에 들어가고, Claude 피드백도 같이 담겨서 답변을 누르면 나와), 내보내기(텍스트, Word) 중에 골라.", at="tr"),
             ]),
             dict(img="chat-3.webp", prep=prep_chat_diff, vh=920, clip="#msgs .blk", pad=12, caption="비교", marks=[
                 M("#msgs .df-bar", "바뀐 곳", "바뀐 곳 수와 합친 글의 글자 수야. '모두 받기', '모두 원래대로'로 한꺼번에 정해."),
                 M("#msgs .df-h:not(.off)", "지운 곳, 넣은 곳", "'비교'를 누르면 원래 글과 견줘 보여 줘. 빨간 줄은 지운 글, 파란 글은 넣은 글이야. 옆 '원래대로'를 누르면 그곳만 원래 글로 돌아가.", at="t"),
                 M("#msgs .df-h.off", "받기", "원래 글로 돌린 곳이야. '받기'를 누르면 고친 글로 다시 바꿔.", at="l"),
                 M("#msgs .df .blk-a", "합친 글 복사, 저장", "고른 대로 합친 글을 복사하거나 내 서류, 답변 모음에 저장해.", at="l"),
             ]),
             dict(img="chat-4.webp", prep=prep_chat_plus, vh=920, clip=".cv-form, .cq-menu", pad=12, caption="입력칸과 + 메뉴", marks=[
                 M("#q-plus", "+", "누르면 메뉴가 열려.", at="l"),
                 M(".cq-menu .cq-mi", "파일 첨부", "PDF, Word, 엑셀, 한글, 사진 등을 한 번에 10개, 하나에 20MB까지 붙여. 입력칸에 끌어다 놓거나 붙여 넣어도 돼.", has="파일 첨부", at="r"),
                 M(".cq-menu .cq-mi", "대화 불러오기", "다른 대화를 5개까지 골라 같이 보내. 앞에서 한 이야기를 이어서 물을 때 좋아.", has="대화 불러오기", at="r"),
                 M(".cq-menu .cq-mi", "답하는 방식", "'계획 먼저 보기'를 켜면 Claude가 바로 쓰지 않고 계획부터 보여 주고, '그릴미로 캐묻기'를 켜면 먼저 캐물어. 켜져 있으면 입력칸 위에 표시가 붙어.", has="답하는 방식", at="r"),
                 M(".cq-menu .cq-mi", "점검", "따로 검토(처음 보는 눈으로 다시 읽기), 제출 전 점검, 꼬리 질문 뽑기, 공고 맞춤표, 글자 수 맞춤이 들어 있어.", has="점검", at="r"),
                 M(".cq-menu .cq-mi", "자주 쓰는 부탁", "모의 면접 5문항, 공고 분석, 직접 넣은 부탁이 들어 있어. 누르면 입력칸에 그 글이 채워져. 내 질문 아래 '자주 쓰는 부탁에 추가'로 늘려.", has="자주 쓰는 부탁", at="r"),
                 M(".cq-menu .cq-mi.ed", "편집", "기능을 켜고 끄고, 부탁을 넣고 지우고 차례를 바꿔.", at="r"),
                 M("#q-pick", "모델, 사고 강도", "누르면 Opus, Fable 같은 모델과 생각을 얼마나 깊게 할지 한 번에 골라. 사고 강도는 처음에 '자동'이야. 첨삭, 이력서처럼 글을 만드는 일은 지침·설정에서 정한 강도로, 그 밖의 질문은 '높음'까지만 써서 답이 빨리 와. 휴대폰에서는 + 메뉴 맨 위 '모델'에서 골라.", at="b"),
                 M("#q-mic", "말로 입력", "누르고 말하면 입력칸에 글로 적혀. 다시 누르면 멈춰.", at="b"),
                 M("#q-go", "보내기", "누르거나 Enter를 쳐. Shift+Enter는 줄바꿈이야.", at="tr"),
             ]),
             dict(img="chat-10.webp", prep=prep_chat_grill, vh=1060, clip="#msgs .gq", pad=26, caption="그릴미로 캐묻기", marks=[
                 M("#msgs .gq-r", "추천", "방향을 고르는 질문에는 Claude가 추천하는 답이 붙어. 너만 아는 일을 묻는 질문에는 추천이 없어.", at="r"),
                 M("#msgs .gq .pick-o", "보기", "누르면 아래 칸에 채워져. 한 번 더 누르면 지워져.", at="r"),
                 M("#msgs .gq-t", "답 칸", "편하게 적어. 다 안 적어도 되고, 빈칸은 건너뛴 걸로 보내져. 쓰다가 새로 고침해도 남아 있어.", at="tr"),
                 M('#msgs [data-act="gq-rec"]', "빈칸은 추천대로", "추천이 있는 빈칸만 추천 답으로 채워.", at="b"),
                 M('#msgs [data-act="gq-stop"]', "그만 묻고 정리", "그만 묻고, 지금까지 나온 이야기를 정리해 줘.", at="b"),
                 M('#msgs [data-act="gq-go"]', "답 보내기", "적은 답을 한 번에 보내. 더 물을 게 있으면 다음 질문이 와.", at="tr"),
             ]),
             dict(img="chat-11.webp", prep=prep_chat_next, vh=920, clip="#msgs div.nq", pad=26, caption="이어서 물어보기", marks=[
                 M("#msgs div.nq .nq-b", "Q1, Q2, Q3", "방금 답을 읽고 더 깊이 들어가거나 다른 쪽으로 넓혀 볼 질문이야. 누르면 그대로 물어봐. 지난 답의 질문은 접혀 있으니 '이어서 물어보기'를 눌러 펼쳐.", all=True, at="r"),
             ]),
             dict(img="chat-5.webp", prep=prep_chat_live, vh=920, caption="답을 쓰는 동안", marks=[
                 M(".live-st", "진행 상황", "생각하는 중, 자료 찾는 중, 답을 쓰는 중과 걸린 시간이 나오고 글자가 실시간으로 써져. 기다리는 동안 다른 창을 봐도 돼. 답이 오면 탭 제목 앞에 '답이 왔어요'가 붙어."),
                 M("#q-stop", "멈추기", "보내기 옆의 '멈추기'를 누르면 지금까지 쓴 데까지 남기고 멈춰.", at="tr"),
                 M(".msg.me", "기다리는 질문", "답을 쓰는 중에 보낸 질문은 줄을 서 있다가 앞 답이 끝나면 바로 시작해. '지금 바로 질문하기'를 누르면 쓰던 답을 멈추고 이 질문부터 답해. 멈춘 답은 쓴 데까지 남아 있어. '고치기', '취소'도 돼.", has="두 번째 버전", pad=8),
             ]),
             dict(img="chat-6.webp", prep=prep_chat_iv, vh=1500, clip="#msgs .msg.me[data-i=\"0\"], #msgs .evc, #msgs .sumline", pad=12, caption="모의 면접 평가와 답 아래", marks=[
                 M("#msgs .msg.me .msg-meta .tag", "모의 면접, 말로 입력", "준비 > 용어와 면접 연습에서 'Claude에게 평가받기'를 누르면 이 표시가 붙은 질문이 저절로 보내져.", all=True, at="l"),
                 M("#msgs .evc", "면접 평가", "점수, 말한 시간, 말 빠르기, 잘한 점, 고칠 점이 카드로 나와. 준비 탭 연습의 '기록'에 모여.", at="tl"),
                 M("#msgs .msg.ai .msg-meta", "답 아래", "답에 마우스를 올리면(휴대폰은 답을 누르면) 모델, 사고 강도, 걸린 시간, 전체 복사, 여기서 갈래(이 답까지를 새 대화로 복사해 다른 방향으로 이어 가기)가 보여. 마지막 답에는 늘 보이고 다시 받기도 있어. 다시 받아도 앞의 답은 안 지워지고 '이전 답'에 남아 있어. 답 안의 상자는 그 상자만 복사하는 단추가 따로 있어. Claude가 자료를 보거나 웹에서 찾은 답에는 '과정 보기'가 있어서, 무엇을 어떤 차례로 봤는지 볼 수 있어.", nth=0, at="r"),
                 M("#msgs .sumline", "여기까지 요약됨", "대화가 길어지면 앞부분을 요약해 두고 이어 가. 이 줄 위쪽이 요약된 부분이야.", at="t"),
             ]),
             dict(img="chat-7.webp", prep=prep_chat_more, vh=1500, clip="#msgs .thumb, #msgs .pick", pad=12, caption="사진, 기억, 예약, 선택 단추", marks=[
                 M("#msgs .thumb", "사진", "올린 사진은 작은 그림으로 보여. 누르면 크게 열리고 휠, +/−, 두 손가락으로 확대해. ← →로 다른 사진을 봐.", at="tl"),
                 M("#msgs .mx-c.mem", "🧠 기억함", "Claude가 기억해 둔 내용이야. 다음 대화에서도 참고해. '지우기'로 바로 빼고, 왼쪽 아래 지침·설정의 '기억' 탭에서 모아 봐.", at="b"),
                 M('#msgs a.mx-c[href="#sched"]', "⏰ 예약함", "Claude에게 부탁해 만든 예약이야. 누르면 예약 화면으로 가.", at="b"),
                 M('#msgs [data-act="cont-new"]', "새 탭에서 이어 가기", "대화가 아주 길어지면 생겨. 새 대화를 열고 지금 대화를 붙여서 이어 가.", at="b"),
                 M("#msgs .pick", "선택 단추", "Claude가 되물을 때 나와. 단추를 누르면 그 답으로 바로 이어 가.", at="tl"),
             ]),
             dict(img="chat-8.webp", prep=prep_chat_docs, vh=920, caption="내 서류 추가하기('내 서류'를 누르고 '서류 추가')", marks=[
                 M("#de-title", "제목", "이력서, 자기소개서처럼 알아보기 쉬운 이름을 적어."),
                 M("#de-kind", "종류", "서류 종류를 골라.", at="tr"),
                 M("#de-file", "파일 올리기", "PDF, Word, 한글 같은 파일을 고르면 글자를 뽑아 내용 칸에 넣어 줘. 글자를 못 뽑는 파일(한글, PPT 등)은 원본으로 저장되고 Claude가 필요할 때 열어 봐.", at="tr"),
                 M("#de-text", "내용", "서류 내용이야. 고쳐서 저장하면 이전 버전도 남아서 되돌릴 수 있어."),
                 M("#de-save", "저장", "저장한 서류는 질문할 때마다 Claude에게 같이 보내져. 고치면 다음 질문부터 반영돼.", at="tr"),
             ]),
             dict(img="chat-9.webp", prep=prep_chat_settings, vh=1100, clip="#main", pad=0, caption="지침·설정", marks=[
                 M(".cv-tabs", "지침·설정, 기억", "'기억' 탭에는 Claude가 기억한 내 경험이 주제별로 모여 있어. 고치거나 지우고, 직접 넣을 수도 있어.", at="r"),
                 M("#st-g", "지침", "Claude가 답할 때 지킬 규칙이야. 저장하면 다음 질문부터 바로 적용돼.", within="#main .cv-scroll"),
                 M(["#st-m", "#st-e"], "기본 모델, 사고 강도", "새 질문을 열 때 쓰는 모델과, 사고 강도가 '자동'일 때 첨삭과 이력서에 쓰는 강도야.", at="tl"),
                 M("#st-save", "저장", "'기본 지침으로'를 누르면 칸이 처음 지침으로 바뀌고, 저장을 눌러야 적용돼.", at="tr"),
                 M("#pw-box > summary", "비밀번호 바꾸기", "누르면 펼쳐져. 현재 비밀번호와 새 비밀번호를 넣어. 새 비밀번호는 숫자만 돼. 바꾸면 다른 기기에서는 새 비밀번호를 한 번 다시 넣어야 해.", at="r"),
             ]),
         ],
         tips=["공고나 회사를 붙인 대화는 위쪽 줄에 회사 이름과 지원 단계가 보여. 회사 이름을 누르면 기업조사로, 단계를 누르면 지원 현황의 그 공고로 가.",
               "답을 쓰는 동안 다른 대화로 옮겨 가거나 창을 닫아도 답은 계속 써져. 여러 대화를 동시에 물어볼 수 있고, 끝나면 목록에 '새 답'이 붙어.",
               "첨삭본이랑 면접 답변은 AI가 쓴 느낌이 나는 문장이 남으면 그 문장만 한 번 더 다듬어서 나와. 늘 켜져 있으니까 따로 누를 건 없어.",
               "첨삭본에 네 서류나 대화에 없던 숫자가 들어가면 답 끝에 알려 줘. 같은 회사 다른 문항에 이미 쓴 경험이랑 겹칠 때도 알려 주니까, 그대로 둘지 바꿀지만 정하면 돼.",
               "Claude가 만든 파일(Word, 엑셀, PDF 등)은 답 아래에서 내려받아.",
               "사용량은 Claude 구독과 함께 써. 한도에 걸리면 다시 쓸 수 있는 시각이 나오고, 그 뒤에 '다시 시도'를 눌러.",
               "공고 카드의 '지원 준비', 연습의 'Claude에게 평가받기'를 누르면 이 화면으로 와서 그 공고나 답변이 붙은 채로 시작해. 공고가 붙은 대화는 머리 아래에 회사, 공고, 마감이 보여.",
               "왼쪽 아래 '이력서 만들기'로 이력서를 만들어. 맞출 공고(공고 없이, 또는 지원 현황에 담은 공고), 바탕으로 쓸 서류(내 서류에 넣은 이력서, 자기소개서가 종류별 목록으로 나와. 처음엔 다 꺼져 있으니 쓸 것을 눌러서 골라), 양식 세 가지만 고르면 돼. 양식이 없으면 Word 파일로 받아. 넣을 항목은 '바꾸기'를 눌러서 빼거나 더할 수 있어. 회사 양식이 있으면 한글(hwpx)이나 Word 파일을 올려서 채워. 먼저 경험 정리(공고에 맞출 때는 공고 요구와 내 경험을 짝지은 표)를 보여 주고, 확인한 뒤에 만들어."]),

    dict(key="status", tab="수집 현황", title="수집 현황",
         lead="공고를 어디서 언제 모았는지, 잘 됐는지 보여 주는 페이지야. 페이지 맨 아래 '수집 현황'을 누르면 와.",
         shots=[dict(img="status.webp", prep=prep_status, vh=760, caption="수집 결과", marks=[
             M("#status .stats", "요약", "마지막 확인 시각, 접수 중, 마감, 이번에 새로 찾은 공고 수, 실패한 곳 수야."),
             M("#status .tbl", "출처별 결과", "사이트마다 확인 시각, 정상과 실패, 찾은 품질 공고 수, 실패 이유야."),
         ])],
         tips=["한두 곳 실패는 자주 있어. 상대 사이트가 잠깐 막히거나 느린 경우가 대부분이고, 다음 확인 때 다시 모아."]),
]


# 제약 쪽 글: (단추 이름, 화면) 이 달라지는 칸은 PH_STEP, 낱말만 다른 곳은 PH_TEXT 로 바꾼다. None 이면 그 칸을 뺀다
PH_STEP = {
    ("company-3.webp", "새 소식"): None if not data_json("fresh.json", {}).get("companies") else "",
    ("start.webp", "공고"): "지금 접수 중인 제약 QA 공고가 다 모여 있어.",
    ("start.webp", "회사"): "제약, 의료기기 회사 목록이랑 회사별 정보, 기업조사를 볼 수 있어.",
    ("postings-1.webp", "직무"): None,
    ("postings-1.webp", "요약 숫자"): "오늘 마감, 3일 안에 마감, 새 공고가 지금 고른 경력 안에서 몇 건인지 보여 줘. 누르면 그 공고만 봐. 맨 오른쪽 칸은 전체 공고와 신입을 한 번에 오가.",
    ("postings-1.webp", "신입, 경력"): "둘 중 하나만 골라져. 한 번 더 누르면 풀려. 처음에는 신입이 켜져 있어.",
    ("postings-2.webp", "조건"): "직무, 경력, 지역, 고용형태, 학력, 급여(적힌 공고만), 기숙사, 통근버스, 교대근무 같은 조건과 출처야.",
    ("companies.webp", "업종, 지역, 사원 수"): "완제의약품, 바이오의약품, 원료의약품, 위탁생산, 수입·유통, 의료기기와 시도, 사원 수(50명 미만, 50~299명, 300명 이상)로 걸러. 사원 수를 고르면 사원 수를 모르는 회사는 빠져.",
    ("companies.webp", "CGMP 적합업소"): None,
    ("companies.webp", "회사 카드"): "로고(없으면 이름 첫 글자), 회사 이름, 업종과 규모, 하는 일, 위치와 설립 연도와 사원 수, QA 근무지와 채용 방식, 접수 중 공고 수, 표시(기업조사, 새 소식 수), 홈페이지가 있어. 이름을 누르면 상세 페이지로 가.",
    ("essay-2.webp", "회사 유형"): "공통, 완제의약품, 바이오의약품, 원료의약품, 위탁생산, 수입·유통, 의료기기 중에 골라. 회사를 골라 정해졌으면 옆에 회사 이름이 붙어.",
    ("essay-1.webp", "품질 직무"): "품질 직무 지원자가 받은 문항만 남겨.",
    ("keywords.webp", "직무"): None,
    ("conews.webp", "분류"): "실적, 공장과 투자, GMP와 인증, 허가와 신약, 회수와 처분, 대표와 임원 인사, 채용으로 걸러.",
}
PH_TEXT = [
    ("화장품 품질(QA, QC) 채용 공고", "제약 품질보증(QA) 채용 공고"),
    ("접수 중인 화장품 품질 공고 가운데 QA 신입 공고부터", "접수 중인 제약 QA 공고 가운데 신입 공고부터"),
    ("새로 올라온 QA 신입 공고 수야", "새로 올라온 신입 공고 수야"),
    ("한 번에 20건씩 보여 주고 '더 보기'로 더 불러와. QA를 고르면 아래에 QC와 품질 공고가 '비슷한 공고'로 따로 나와.", "한 번에 20건씩 보여 주고 '더 보기'로 더 불러와. QA와 QC를 같이 뽑는 공고도 들어 있어."),
    ("국내 화장품 회사를 규모", "제약, 의료기기 회사를 규모"),
    ("업종, 지역, CGMP 같은 조건", "업종, 지역 같은 조건"),
    ("사람인 회사 정보, CGMP 적합업소, 최근 6개월", "사람인 회사 정보, 최근 6개월"),
    ("매달 첫 목요일에", "매달 둘째 목요일에"),
    ("화장품 QA, QC 면접에 나오는", "제약 QA 면접에 나오는"),
    ("화장품 QA 지원자가", "제약 QA 지원자가"),
    ("토익, 맞춤형화장품조제관리사, 화학분석기사와 품질경영기사의", "토익, 화학분석기사, 품질경영기사, 바이오화학제품제조기사의"),
    ("업계 신문과 DART 공시에서 화장품 회사 소식을", "제약 신문과 DART 공시에서 제약, 의료기기 회사 소식을"),
    ("식약처 누리집의 화장품 관련", "식약처 누리집의 의약품 관련"),
    ("최근 화장품 규제 변화", "최근 의약품 규제 변화"),
    ("사원 수, 매출, 평균 연봉, CGMP, 접수 중 공고로", "사원 수, 매출, 평균 연봉, 접수 중 공고로"),
]
# 두 쪽에 다 붙는 안내(맨 위 단추)
SIDE_TIP = "맨 위 큰 단추 두 개로 '화장품 품질 채용'과 '제약 품질 채용'을 오가. 공고, 회사, 준비 자료, 지원 현황, 캘린더, 첨삭 대화가 모두 따로고 비밀번호만 같아."


def pharma_text(t):
    for a, b in PH_TEXT:
        t = t.replace(a, b)
    return t


def pharma_pages():
    for P in PAGES:
        if not data_json("research_upd.json", {}):   # 월간 보강을 한 번도 안 했으면 보강 그림은 뺀다
            P["shots"] = [s for s in P["shots"] if s["img"] != "company-4.webp"]
        P["lead"] = pharma_text(P.get("lead", ""))
        P["tips"] = [pharma_text(t) for t in P.get("tips", [])]
        for s in P["shots"]:
            keep = []
            for m in s["marks"]:
                key = (s["img"], m["step"][0])
                if key in PH_STEP and PH_STEP[key] is None:
                    continue
                m["step"][1] = PH_STEP.get(key) or pharma_text(m["step"][1])
                keep.append(m)
            s["marks"] = keep
        left = [t for t in [P["lead"]] + P["tips"] + [m["step"][1] for s in P["shots"] for m in s["marks"]] if t != SIDE_TIP and re.search(r"화장품|CGMP|브랜드사|ODM", t)]
        for t in left:
            print("  화장품 글이 남음", P["key"], t[:80])


next(P for P in PAGES if P["key"] == "start")["tips"].insert(0, SIDE_TIP)


# saved.html, calendar.html, guide.html 에도 가짜 서버(boot.js)를 끼운다(serve.py 가 chat.html 에 하듯이)
def inject_boot(route):
    r = route.fetch()
    body = r.text()
    if "/__t/boot.js" not in body:
        body = re.sub(r'(<script src="(?:\.\./)?sync\.js)', r'<script src="/__t/boot.js"></script>\n\1', body, count=1)
    route.fulfill(status=200, body=body, headers={"content-type": "text/html; charset=utf-8", "cache-control": "no-store"})


def main():
    only = set(sys.argv[1:])
    if PH:
        pharma_pages()
    os.makedirs(OUT, exist_ok=True)
    old = {}
    hp = os.path.join(OUT, "help.json")
    if os.path.exists(hp):
        old = json.load(open(hp, encoding="utf-8")).get("pages", {})
    pages = {}
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", headless=True)
        ctx = b.new_context(viewport={"width": W, "height": 860}, device_scale_factor=DSF, color_scheme="light", locale="ko-KR", timezone_id="Asia/Seoul")
        # 진짜 서버로는 아무것도 보내지 않는다
        ctx.route(lambda u: "workers.dev" in u or "raw.githubusercontent.com" in u, lambda r: r.abort())
        # 동탄 눈 확인 요청에는 눈이 안 온다고 답한다(찍는 화면에 눈이 내리지 않게). 캘린더 날씨 요청은 그대로 둔다
        ctx.route(lambda u: "open-meteo.com" in u and "snowfall_sum" in u,
                  lambda r: r.fulfill(status=200, content_type="application/json", body='{"current":{"snowfall":0,"weather_code":0},"daily":{"snowfall_sum":[0]}}'))
        ctx.route("**/saved.html*", inject_boot)
        ctx.route("**/guide.html*", inject_boot)
        ctx.route("**/calendar.html*", inject_boot)
        ctx.add_init_script("""try { localStorage.setItem('theme', 'light');
          Object.keys(localStorage).forEach((k) => { if (/^(ph:)?(cqj\\.f\\.|cqj\\.visit$)/.test(k)) localStorage.removeItem(k); }); } catch (e) {}
          document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = 'html { scroll-behavior: auto !important; } .toast { display: none !important; }'; document.head.appendChild(st); });""")
        ctx.add_init_script(FAKE_SPEECH)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: print("  페이지 오류", e))
        for P in PAGES:
            shots = []
            for s in P["shots"]:
                if only and P["key"] not in only and s["img"].split(".")[0] not in only:
                    prev = [x for x in old.get(P["key"], {}).get("shots", []) if x["img"] == s["img"]]
                    if prev:
                        shots.append(dict(prev[0], steps=[m["step"] for m in s["marks"]], caption=s.get("caption", "")))
                    else:
                        print("  아직 찍지 않은 캡처(빠짐)", s["img"])
                    continue
                print(P["key"], s["img"])
                pg.set_viewport_size({"width": W, "height": s.get("vh", 860)})
                s["prep"](pg)
                w, h = shoot(pg, s["img"], s["marks"], clip=s.get("clip"), pad=s.get("pad", 14))
                if s["prep"] is prep_todo:
                    reset_local(pg)   # 예시로 넣은 별이 다음 캡처의 메뉴 숫자에 남지 않게
                shots.append({"img": s["img"], "w": w, "h": h, "caption": s.get("caption", ""), "steps": [m["step"] for m in s["marks"]]})
            pages[P["key"]] = {"tab": P["tab"], "title": P["title"], "lead": P.get("lead", ""), "shots": shots, "tips": P.get("tips", [])}
        b.close()
    data = {"v": time.strftime("%Y%m%d%H%M"), "order": [P["key"] for P in PAGES], "pages": pages}
    json.dump(data, open(hp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("help.json", os.path.getsize(hp) // 1024, "KB")
    used = {s["img"] for P in PAGES for s in P["shots"]}
    for f in sorted(os.listdir(OUT)):
        if f.endswith(".webp") and f not in used:
            print("  쓰지 않는 캡처", f)


if __name__ == "__main__":
    main()
