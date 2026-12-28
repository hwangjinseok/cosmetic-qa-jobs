"""화장품 쪽과 제약 쪽 첨삭 탭이 서로 섞이지 않는지 본다(가짜 GitHub 로 도는 실제 worker.js).

먼저 시험 서버를 켠다: python tools/chat_test/serve.py 8791
python tools/chat_test/test_sides.py [8791]
"""
import json
import sys

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
BASE = "http://localhost:%s/" % (sys.argv[1] if len(sys.argv) > 1 else "8791")
BAD = []


def ok(name, cond, more=""):
    print(("  통과 " if cond else "  실패 ") + name, "" if cond else more)
    if not cond:
        BAD.append(name)


SEED = """() => {
  const doc = (id, name, kind) => { __t.writeJ('docs/' + id + '.json', { id, name, kind, at: '2026-12-20T00:00:00.000Z', updated: '2026-12-20T00:00:00.000Z', size: 10, versions: [], text: name + ' 내용' });
    __t.writeJ('files/' + id + '/v1.txt', { t: name }); };
  doc('docaaaa1', '이력서.txt', '이력서'); doc('docaaaa2', '경험 정리.txt', '경험 정리'); doc('docaaaa3', '코스맥스 자소서.txt', '자기소개서');
  __t.writeJ('settings.json', { guidelines: '화장품 지침', folders: [{ id: 'fold1', name: '코스맥스' }] });
  __t.writeJ('user/mem.json', { m1: { topic: '경험', text: '화장품 쪽 기억', at: '2026-12-20T00:00:00Z', u: '2026-12-20T00:00:00Z' } });
}"""


def paths(pg):
    return pg.evaluate("() => [...__t.files.keys()]")


def ask(pg, text):
    n = pg.evaluate("() => document.querySelectorAll('.msg.ai:not(.wait):not(.err)').length")
    pg.fill("#q", text)
    pg.press("#q", "Enter")
    pg.wait_for_function("(n) => !document.getElementById('live-st') && document.querySelectorAll('.msg.ai:not(.wait):not(.err)').length > n", arg=n, timeout=60000)
    pg.wait_for_timeout(500)


def run(b, side):
    print(side or "화장품")
    page = "pharma/chat.html" if side else "chat.html"
    ctx = b.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script("localStorage.setItem('__fast','1')")
    ctx.route("**/*", lambda r: r.continue_() if "localhost" in r.request.url else r.abort())
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(BASE + page, wait_until="load")
    pg.wait_for_function("() => !!window.__t")
    pg.evaluate(SEED)
    before = set(paths(pg))
    pg.fill("#lock-pw", "test1234")
    pg.click("#lock-go")
    pg.wait_for_selector("#cw:not([hidden])", timeout=20000)
    pg.wait_for_timeout(1800)
    new = sorted(set(paths(pg)) - before)
    if side:
        ok("처음 열 때 이력서와 경험 정리만 옮겨 옴", new == ["pharma/docs/docaaaa1.json", "pharma/docs/docaaaa2.json", "pharma/files/docaaaa1/v1.txt", "pharma/files/docaaaa2/v1.txt", "pharma/settings.json"], new)
        ok("옮겨 온 표시", bool(pg.evaluate("() => __t.readJ('pharma/settings.json').seeded")))
        ok("화장품 폴더가 보이지 않음", "코스맥스" not in pg.inner_text("#cw"))
    else:
        ok("아무것도 옮기지 않음", new == [], new)
        ok("화장품 폴더가 보임", "코스맥스" in pg.inner_text("#cw"))
    rootset = {p: pg.evaluate("(p) => __t.files.get(p).sha", p) for p in before}
    ask(pg, "지원동기 첨삭해 줘. 회사 자료도 봐 줘. 기억해 줘")
    ask(pg, "매일 아침 예약해 줘")
    pg.evaluate("() => __t.cron()")
    pg.wait_for_timeout(500)
    now = paths(pg)
    pre = "pharma/" if side else ""
    ok("대화가 제자리에 저장됨", any(p.startswith(pre + "convs/") for p in now) and any(p.startswith(pre + "meta/") for p in now))
    ok("기억과 예약이 제자리에 저장됨", pre + "user/mem.json" in now and pre + "user/sched.json" in now, now)
    if side:
        changed = [p for p in before if pg.evaluate("(p) => (__t.files.get(p) || {}).sha", p) != rootset[p]]
        ok("화장품 자료는 그대로", not changed and not [p for p in now if not p.startswith("pharma/") and p not in before], changed)
        ok("화장품 기억이 섞이지 않음", "화장품 쪽 기억" not in json.dumps(pg.evaluate("() => __t.readJ('pharma/user/mem.json')"), ensure_ascii=False))
    else:
        ok("제약 자리는 비어 있음", not [p for p in now if p.startswith("pharma/")])
    keys = pg.evaluate("() => Object.keys(localStorage).filter((k) => !/^__/.test(k))")
    print("   브라우저 기록:", keys)
    lives = pg.evaluate("() => [...__t.lives.keys()]")
    ok("답변 통로 이름이 나뉨", all(k.startswith("pharma:") == bool(side) for k in lives), lives)
    # 다시 들어와도 한 번 더 옮기지 않는다
    if side:
        n = pg.evaluate("() => __t.log.filter((x) => /git\\/trees/.test(x)).length")
        r = pg.evaluate("() => fetch('/pharma/seed', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('chat-token') || sessionStorage.getItem('chat-token') || '') }, body: '{}' }).then((r) => r.status)")
        ok("두 번 옮기지 않음", pg.evaluate("() => __t.log.filter((x) => /git\\/trees/.test(x)).length") == n, r)
    # 같은 비밀번호로 옆 화면도 열린다
    pg.goto(BASE + ("chat.html" if side else "pharma/chat.html"), wait_until="load")
    pg.wait_for_timeout(1500)
    print("   옆 화면 잠금 보임:", pg.is_visible("#lock-pw"))
    ok("오류 없음", not errs, errs)
    ctx.close()


with sync_playwright() as p:
    br = p.chromium.launch(channel="msedge", headless=True)
    for s in ("", "pharma"):
        run(br, s)
    br.close()
print("실패 %d건" % len(BAD), BAD)
sys.exit(1 if BAD else 0)
