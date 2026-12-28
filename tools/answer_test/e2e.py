"""answer.py run → store 를 끝까지 돌려 보는 시험. 진짜 Claude와 GitHub 없이 돈다.

  python tools/answer_test/e2e.py [시험 폴더]

- 시험 폴더에 chat/, docs/ 를 복사하고, 로컬 bare 저장소(origin.git)를 비공개 저장소 대신 쓴다.
- CLAUDE_BIN 으로 가짜 claude(fake_claude.py)를 쓴다. 가짜는 받은 프롬프트를 FAKE_LOG 에 적는다.
- 화면 중간 서버 대신 작은 HTTP 서버가 /live 요청을 받는다.
- store 단계는 실제처럼 python -I 로, 비공개 저장소를 새로 받아서 돌린다.
"""
import json
import locale
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
FAKE = HERE / "fake_claude.py"
KST = timezone(timedelta(hours=9))
T = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="answer_e2e_")).resolve()
ORIGIN, SEED, PRIV, WORK, SOLO, LOG = T / "origin.git", T / "seed", T / "private", T / "work", T / "work-solo", T / "fake_log.jsonl"
GENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t", GIT_TERMINAL_PROMPT="0")
TOOLS = "Read,Grep,Glob,Write,Edit,Bash,WebSearch,WebFetch"
SECRET_MARKS = ["SECOND_DOC", "MAIN_MARK", "HIST_MARK", "OTHER_MARK", "DOC_MARK", "GUIDE_MARK", "PARENT_MARK", "CHILD_MARK", "REVIEW_TEXT_MARK", "EARLY_MARK",
                "SCHED_MARK", "FORK_MARK", "SUMMARY_REF_MARK", "가짜 요약 본문", "천천히 쓰는 답", "학부 3학년", "아모레퍼시픽의 품질"]
ALL_OUTPUT = []
FAILS = []


def rmtree(path):
    def fix(func, p, _):
        os.chmod(p, stat.S_IWRITE | stat.S_IREAD)
        func(p)
    if os.path.lexists(path):
        shutil.rmtree(path, onerror=fix)


def dec(b):
    """python -I 는 PYTHONIOENCODING 을 무시해서 윈도에서는 출력이 cp949 로 온다"""
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode(locale.getpreferredencoding(False), "replace")


def g(*args, cwd=None):
    r = subprocess.run(["git"] + list(args), cwd=cwd, capture_output=True, text=True, env=GENV)
    if r.returncode:
        raise RuntimeError("git %s: %s" % (" ".join(args), r.stderr))
    return r.stdout


def put(rel, data):
    p = SEED / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, bytes):
        p.write_bytes(data)
    else:
        p.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def get(rel, default=None):
    p = SEED / rel
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def push(msg="시험"):
    g("add", "-A", cwd=SEED)
    if g("status", "--porcelain", cwd=SEED).strip():
        g("commit", "-q", "-m", msg, cwd=SEED)
        g("push", "-q", "origin", "main", cwd=SEED)


def pull():
    g("pull", "-q", "--rebase", "origin", "main", cwd=SEED)


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


NOW = datetime.now(timezone.utc)
TODAY = NOW.astimezone(KST).date()


def day(n):
    return (TODAY + timedelta(days=n)).isoformat()


def at(i):
    return iso(NOW - timedelta(minutes=100 - i))


# ---------- 화면 중간 서버 흉내 ----------
class Live:
    posts = []
    stop_after = None  # 이 글자 수를 넘으면 멈춤 신호

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            Live.posts.append((self.path, self.headers.get("X-Live-Key"), body))
            stop = Live.stop_after is not None and len(body.get("text") or "") > Live.stop_after
            data = json.dumps({"started": False} if self.path.endswith("/next") else {"stop": stop}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *a):
            pass


def start_live():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Live.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return "http://127.0.0.1:%d" % srv.server_address[1]


# ---------- 준비 ----------
def setup():
    rmtree(T)
    T.mkdir(parents=True)
    shutil.copytree(REPO / "chat", T / "chat", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(REPO / "docs", T / "docs", ignore=shutil.ignore_patterns("fonts", "help", "*.png", "*.mp4"))
    g("init", "-q", "--bare", "-b", "main", str(ORIGIN))
    g("clone", "-q", str(ORIGIN), str(SEED))
    g("checkout", "-q", "-b", "main", cwd=SEED)
    put("settings.json", {"guidelines": "GUIDE_MARK 전역 지침", "model": "opus", "effort": "xhigh", "folders": [
        {"id": "fparent01", "name": "회사 준비", "guide": "PARENT_MARK 상위 폴더 지침"},
        {"id": "fchild001", "name": "코스맥스", "parent": "fparent01", "guide": "CHILD_MARK 하위 폴더 지침"},
        {"id": "fplain001", "name": "일상"}, {"id": "schedule", "name": "예약"}]})
    conv("cother0001", [{"role": "user", "text": "OTHER_MARK 지난번 면접 연습", "at": at(1)}, {"role": "assistant", "text": "답", "at": at(2)}],
         {"folder": "fchild001", "title": "지난 면접 연습"}, push_now=False)
    conv("cother0002", [{"role": "user", "text": "PLAIN 저녁 뭐 먹지", "at": at(1)}, {"role": "assistant", "text": "비빔밥", "at": at(2)}],
         {"folder": "fplain001", "title": "저녁"}, push_now=False)
    conv("cother0003", [{"role": "user" if i % 2 == 0 else "assistant", "text": ("REF_TAIL %d" % i), "at": at(i)} for i in range(4)],
         {"title": "요약 있는 대화"}, extra={"summary": {"upto": 1, "text": "SUMMARY_REF_MARK 요약", "at": at(3)}}, push_now=False)
    conv("cfork00001", [{"role": "user", "text": "FORK_MARK 첨부 봐 줘", "at": at(1), "files": [{"name": "원본.txt", "path": "uploads/cother0001/k1-원본.txt", "size": 3}]},
                        {"role": "assistant", "text": "봤어요", "at": at(2), "files": [{"name": "결과.docx", "path": "outputs/cother0001/2-결과.docx", "size": 3}]}],
         {"folder": "fchild001", "title": "갈래 · 지난 면접 연습", "forked": "cother0001"}, extra={"forked": {"from": "cother0001", "at": at(2)}}, push_now=False)
    put("uploads/cother0001/k1-원본.txt", "원본".encode("utf-8"))
    put("outputs/cother0001/2-결과.docx", b"PK\x03\x04docx")
    put("uploads/cmain00001/k2-첨부.txt", "첨부 내용".encode("utf-8"))
    put("docs/doc000001.json", {"id": "doc000001", "title": "이력서", "kind": "이력서", "text": "DOC_MARK 이력서 본문", "updated": at(0)})
    put("user/mem.json", {"m1": {"topic": "경험", "text": "학부 실험실에서 원료 입고 기록을 맡았다", "at": at(0), "u": at(0)},
                          "m2": {"topic": "취향", "text": "짧은 답을 좋아한다", "at": at(0), "u": at(0)}})
    put("user/bank.json", {"b1": {"company": "코스맥스", "question": "지원 동기", "text": "BANK 본문", "chars": 7, "at": at(0), "u": at(0)}})
    put("user/fav.json", {"career-x": {"at": at(0), "u": at(0), "snap": {"company": "코스맥스", "title": "품질보증 신입", "deadline": day(5)}, "state": "서류 합격",
                                       "dates": [{"id": "d0", "kind": "면접", "date": day(3), "time": "14:00", "memo": "1차"}]}})
    put("user/cal.json", {"_settings": {"weather": {"name": "동탄", "lat": 37.2, "lon": 127.07}}, "e1": {"title": "토익 시험", "date": day(10), "imp": "high", "u": at(0)}})
    put("user/sched.json", {"s1": {"title": "아침 소식", "prompt": "업계 소식", "rule": {"type": "daily", "time": "08:00"}, "enabled": True, "model": "opus", "effort": "high"}})
    push("처음")


def conv_data(cid, messages, meta=None, extra=None, run="r" + "x" * 7):
    c = {"id": cid, "created": at(0), "messages": messages}
    c.update(extra or {})
    m = {"id": cid, "title": "시험", "created": at(0), "updated": at(0), "status": "pending", "pendingSince": at(0), "run": run, "count": 1}
    m.update(meta or {})
    return c, m


def conv(cid, messages, meta=None, extra=None, push_now=True):
    c, m = conv_data(cid, messages, meta, extra)
    put("convs/%s.json" % cid, c)
    put("meta/%s.json" % cid, m)
    if push_now:
        push("대화 " + cid)


def make_private(cid=None, c=None, m=None):
    """run 단계용 비공개 저장소: 원본의 파일만 복사하고(이 PC에서는 clone 이 아주 느리다) 이번 대화를 얹는다."""
    rmtree(PRIV)
    shutil.copytree(SEED, PRIV, ignore=shutil.ignore_patterns(".git"))
    if cid:
        for rel, data in (("convs/%s.json" % cid, c), ("meta/%s.json" % cid, m)):
            (PRIV / rel).parent.mkdir(parents=True, exist_ok=True)
            (PRIV / rel).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def run_step(cid, live_url=None, py_flags=(), mode="run"):
    env = dict(os.environ, CONV=cid, CLAUDE_BIN=str(FAKE), WORK_DIR=str(WORK), SOLO_DIR=str(SOLO), FAKE_LOG=str(LOG), PYTHONIOENCODING="utf-8",
               GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
    env.pop("CLAUDE_USER", None)
    if live_url:
        env.update(LIVE_URL=live_url, LIVE_KEY="test-key")
    else:
        env.update(LIVE_URL="http://127.0.0.1:9", LIVE_KEY="")
    r = subprocess.run([sys.executable] + list(py_flags) + [str(T / "chat" / "answer.py"), mode], env=env, capture_output=True, cwd=T)
    out = dec(r.stdout) + dec(r.stderr)
    ALL_OUTPUT.append((cid, mode, out))
    return r.returncode, out


def case(cid, messages, meta=None, extra=None, live=None, store=False):
    """run 을 돌린다. store 이면 대화를 원본 저장소에 올리고 store 까지 돌린다. 결과를 모아 돌려준다."""
    rmtree(T / "outbox")
    for p in (T / "result.json", LOG):
        if p.exists():
            p.unlink()
    Live.posts = []
    if store:
        pull()
        conv(cid, messages, meta, extra)
        make_private()
    else:
        make_private(cid, *conv_data(cid, messages, meta, extra))
    code, out = run_step(cid, live)
    assert code == 0, out
    res = {"run_out": out, "priv_gone": not PRIV.exists(), "result": json.loads((T / "result.json").read_text(encoding="utf-8")),
           "calls": [json.loads(l) for l in LOG.read_text(encoding="utf-8").splitlines()] if LOG.exists() else [], "posts": list(Live.posts)}
    if store:
        rmtree(PRIV)
        g("clone", "-q", "--depth", "1", str(ORIGIN), str(PRIV))
        code, out = run_step(cid, live, py_flags=("-I",), mode="store")
        res["store_out"] = out
        res["posts"] = list(Live.posts)
        assert code == 0, out
        pull()
        res["conv"] = get("convs/%s.json" % cid)
        res["meta"] = get("meta/%s.json" % cid)
        res["msg"] = res["conv"]["messages"][-1]
    return res


def check(name, cond, info=""):
    if not cond:
        FAILS.append("%s %s" % (name, info))
        print("  실패:", name, str(info)[:300])


# ---------- 경우들 ----------
def t_main(live):
    q = ("MAIN_MARK 제 답은 이렇습니다. 학부 3학년 때 실험 기록 양식을 고쳤습니다 [[MEM]] [[SCHED]] 매일 아침 8시에 업계 소식 알려 줘 [[EVAL]] [[FILE]]")
    msgs = [{"role": "user", "text": "HIST_MARK 첫 질문\n문항: 지원 동기를 기술하시오(500자)", "at": at(1)},
            {"role": "assistant", "text": "좋아요\n```선택\n어떤 면접을 준비할까요?\n- 실무 면접\n- 인사 면접\n- 임원 면접\n- 섞어서\n```", "at": at(2)},
            {"role": "user", "text": "인사 면접", "at": at(3)},
            {"role": "assistant", "text": "질문 1: 지원 동기를 말해 보세요", "at": at(4)},
            {"role": "user", "text": q, "at": at(5), "model": "opus", "effort": "high", "refs": ["cother0003", "cmain00001", "nonexist01"],
             "files": [{"name": "첨부.txt", "path": "uploads/cmain00001/k2-첨부.txt", "size": 5}], "voice": {"secs": 60, "chars": 270},
             "iv": {"type": "직무", "source": "drill"}}]
    sched_before = len(get("user/sched.json"))
    r = case("cmain00001", msgs, {"folder": "fchild001"}, live=live, store=True)
    check("main: private 지움", r["priv_gone"])
    check("main: Claude 한 번", len(r["calls"]) == 1, len(r["calls"]))
    c = r["calls"][0]
    check("main: 모델/생각/도구", (c["model"], c["effort"], c["tools"], c["allowed"], c["fallback"]) == ("opus", "high", TOOLS, TOOLS, "sonnet"), c)
    check("main: 작업 폴더", Path(c["cwd"]).resolve() == WORK.resolve(), c["cwd"])
    check("main: 시간대", c["tz"] == "Asia/Seoul")
    check("main: 비밀 환경 변수 안 넘김", not c["env_live"] and not c["env_conv"])
    s, p = c["system"], c["prompt"]
    check("main: 지침 순서", 0 < s.find("GUIDE_MARK") < s.find("PARENT_MARK") < s.find("CHILD_MARK"))
    check("main: 상위 폴더 지침 이름", "상위 폴더 「회사 준비」" in s and "폴더 「코스맥스」의 지침" in s)
    for k in ["# 지금\n", "[m1] 경험: 학부 실험실", "SUMMARY_REF_MARK", "REF_TAIL 3", "HIST_MARK", "면접 유형: 인사 면접", "말로 답함: 60초, 1분에 270자(공백 제외)",
              "모의 면접 답변이다(유형: 직무, 출처: 면접 연습)", "files/첨부.txt", "다른 대화 4개", "답변 모음 1개", "DOC_MARK", "## 참고 대화"]:
        check("main: 프롬프트에 " + k, k in p)
    for k in ["OTHER_MARK", "예약 부탁이 없어서", "계획 먼저", "예약 작업으로 돌고"]:
        check("main: 프롬프트에 없어야 함 " + k, k not in p)
    check("main: 참고 대화에 자기 자신 없음", p.count("### ") >= 1 and "번호 cmain00001" not in p)
    # 작업 폴더
    idx = (WORK / "chats" / "목록.md").read_text(encoding="utf-8")
    check("main: chats 목록 폴더 경로", "| 회사 준비/코스맥스 | 지난 면접 연습 |" in idx, idx)
    check("main: chats 에 이번 대화 없음", "cmain00001" not in idx)
    sub = list((WORK / "chats" / "회사_준비" / "코스맥스").glob("*cother0001.md"))
    check("main: 하위 폴더 경로로 저장", len(sub) == 1 and "OTHER_MARK" in sub[0].read_text(encoding="utf-8"))
    check("main: 폴더 없는 대화", len(list((WORK / "chats" / "폴더_없음").glob("*cother0003.md"))) == 1)
    check("main: 답변 모음", (WORK / "bank" / "001_코스맥스.md").exists() and "지원 동기" in (WORK / "bank" / "목록.md").read_text(encoding="utf-8"))
    cal = (WORK / "calendar.md").read_text(encoding="utf-8")
    check("main: 일정", "면접 · 코스맥스 · 품질보증 신입 · 메모: 1차 · D-3" in cal and "토익 시험 (중요)" in cal and "아침 소식 · 매일 08:00" in cal, cal)
    check("main: 글자 수 도구", (WORK / "tools" / "count.py").exists() and (WORK / "ops").is_dir())
    check("main: 첨부 파일 복사", (WORK / "files" / "첨부.txt").read_text(encoding="utf-8") == "첨부 내용")
    # 저장된 답
    m = r["msg"]
    check("main: 답 저장", m["role"] == "assistant" and "첨삭본" in m["text"])
    check("main: 면접평가 블록 지움", "면접평가" not in m["text"] and "score" not in m["text"])
    check("main: eval", m.get("eval") == {"type": "직무", "question": "지원 동기를 말해 보세요", "score": 4, "secs": 60, "cpm": 270,
                                          "good": ["결론부터 말함"], "fix": ["수치가 없음"]}, m.get("eval"))
    mem_shown = m.get("memory") or []
    check("main: 기억 화면", [(x["op"], x["topic"]) for x in mem_shown] == [("add", "경험"), ("add", "기타"), ("add", "강점"), ("update", "경험"), ("add", "기타"), ("add", "기타")], mem_shown)
    check("main: 기억 300자", any(len(x["text"]) == 300 for x in mem_shown))
    mem = get("user/mem.json")
    check("main: m2 는 남음(잊어 없음)", "m2" in mem)
    check("main: m1 고침", mem["m1"]["text"].endswith("COA 확인을 맡았다") and mem["m1"]["at"] == at(0) and mem["m1"]["src"]["conv"] == "cmain00001")
    new = [v for k, v in mem.items() if k not in ("m1", "m2")]
    check("main: 새 기억 5개", len(new) == 5 and all(v["src"] == {"conv": "cmain00001", "at": m["at"]} and v["at"] == m["at"] == v["u"] for v in new), new)
    check("main: 같은 기억 안 넣음", sum(1 for v in mem.values() if v["text"] == "학부 실험실에서 원료 입고 기록을 맡았다") == 0)
    sch = m.get("schedule") or []
    tomorrow = TODAY + timedelta(days=1)
    want_when = "%d월 %d일(%s) 21:00" % (tomorrow.month, tomorrow.day, "월화수목금토일"[tomorrow.weekday()])
    check("main: 예약 화면", [(x["title"], x["when"]) for x in sch] == [("면접 전날 준비", want_when), ("아침 소식", "매주 월·수 08:00")], sch)
    sj = get("user/sched.json")
    check("main: 예약 파일", len(sj) == sched_before + 2)
    for x in sch:
        it = sj.get(x["id"]) or {}
        check("main: 예약 항목 " + x["title"], it.get("enabled") is True and it.get("model") == "opus" and it.get("effort") == "high" and it.get("next")
              and it.get("src") == {"conv": "cmain00001"} and it.get("created") == it.get("u"), it)
    iv = get("user/iv.json") or {}
    check("main: 모의 면접 기록", len(iv) == 1 and list(iv.values())[0]["answer"].startswith("MAIN_MARK") and list(iv.values())[0]["conv"] == "cmain00001"
          and list(iv.values())[0]["score"] == 4, iv)
    check("main: 결과 파일", m.get("files") == [{"name": "결과.txt", "path": "outputs/cmain00001/5-결과.txt", "size": len("시험용 결과 파일\n".encode("utf-8"))}], m.get("files"))
    check("main: 결과 파일 올라감", (SEED / "outputs/cmain00001/5-결과.txt").exists())
    check("main: meta", (r["meta"]["status"], r["meta"]["error"], r["meta"].get("limit"), r["meta"].get("retry_at")) == ("idle", None, None, None), r["meta"])
    check("main: suggest_new 없음", "suggest_new" not in m)
    check("main: stats", m["stats"]["file"] >= 1 and m["model"] == "claude-opus-test")
    st = m.get("steps") or []
    check("main: 과정 보기", len(st) >= 3 and all(len(x) == 4 and isinstance(x[1], str) and x[2] >= 0 and x[3] >= 1 for x in st)
          and ["file", "지난 대화"] in [x[:2] for x in st] and ["work", "기억 정리"] in [x[:2] for x in st] and ["make", "결과.txt"] in [x[:2] for x in st], st)
    # 화면 전송
    lp = [b for path, key, b in r["posts"] if path == "/live/cmain00001"]
    check("main: 화면 열쇠", all(key == "test-key" for _, key, _ in r["posts"]))
    check("main: 화면 마지막", lp and lp[-1]["done"] and lp[-1]["st"] == "save" and "면접평가" not in lp[-1]["text"] and lp[-1]["text"] == m["text"], lp[-1] if lp else None)
    check("main: 다음 질문 요청", any(path == "/live/cmain00001/next" for path, _, _ in r["posts"]))


def t_gate_forget():
    r = case("cgate00001", [{"role": "user", "text": "m2 기억은 잊어 줘. 그리고 이거 봐 줘 [[MEM]] [[SCHED]]", "at": at(1)}], store=True)
    p = r["calls"][0]["prompt"]
    s = r["calls"][0]["system"]
    check("gate: 안내", "예약 부탁이 없어서" in p)
    check("gate: 폴더 지침 없음", "PARENT_MARK" not in s and "CHILD_MARK" not in s and "GUIDE_MARK" in s)
    m = r["msg"]
    check("gate: 예약 안 됨", "schedule" not in m and "(예약은 만들지 못했어요" in m["text"], m["text"][-80:])
    check("gate: 잊어 → m2 뺌", any(x["op"] == "del" and x["id"] == "m2" and x["text"] == "짧은 답을 좋아한다" for x in m.get("memory") or []), m.get("memory"))
    check("gate: m2 없음", "m2" not in get("user/mem.json"))


def t_limits():
    now = time.time()
    for i, mark in enumerate(["[[LIMIT1]]", "[[LIMIT2]]", "[[LIMIT3]]", "[[LIMIT4]]"], 1):
        cid = "climit%04d" % i
        r = case(cid, [{"role": "user", "text": "질문 " + mark, "at": at(1)}], store=(i == 1))
        mt = r["meta"] if i == 1 else dict(r["result"], status="error" if not r["result"].get("answer") else "?")
        check("limit%d: meta" % i, (mt["status"], mt["error"], mt.get("limit")) == ("error", "Claude 사용 한도에 걸렸어요", True), mt)
        if i == 1:
            check("limit%d: 답 없음" % i, r["msg"]["role"] == "user")
        ra = mt.get("retry_at")
        try:
            t = datetime.strptime(ra, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()
        except (TypeError, ValueError):
            t = None
        want = {1: now + 3 * 3600, 3: now + 2 * 3600, 4: now + 3600}.get(i)
        if i == 2:
            k = datetime.now(KST)
            w = k.replace(hour=15, minute=0, second=0, microsecond=0)
            if w <= k:
                w += timedelta(days=1)
            want = w.timestamp()
        check("limit%d: retry_at" % i, t is not None and abs(t - want) < 180, ra)
    r = case("cfail00001", [{"role": "user", "text": "질문 [[FAIL]]", "at": at(1)}])
    rs = r["result"]
    check("fail: 결과", rs["answer"] is None and rs["error"].startswith("답을 쓰지 못했어요") and not rs.get("limit"), rs)
    # 로그인 만료는 따로 알리고, '토큰'이라는 낱말만 든 다른 오류를 로그인 문제로 잘못 알리지 않는다
    rs = case("cauth00001", [{"role": "user", "text": "질문 [[AUTH]]", "at": at(1)}])["result"]
    check("auth: 결과", rs["answer"] is None and rs["error"] == "Claude 연결이 끊겼어요. 토큰을 다시 넣어야 해요", rs)
    rs = case("ctokens001", [{"role": "user", "text": "질문 [[TOKENS]]", "at": at(1)}])["result"]
    check("tokens: 결과", rs["answer"] is None and rs["error"].startswith("답을 쓰지 못했어요"), rs)


def t_long_tail():
    # 글이 너무 길다는 오류가 나면 자료와 지난 대화를 줄여서 한 번 더 부른다
    hist = []
    for i in range(8):
        hist.append({"role": "user" if i % 2 == 0 else "assistant", "text": ("지난 대화 %d번 " % i) * 900, "at": at(i + 1)})
    r = case("clong00001", hist + [{"role": "user", "text": "질문 [[TOOLONG]]", "at": at(20)}])
    rs, calls = r["result"], [c for c in r["calls"] if "요약한다" not in c["system"]]
    check("long: 다시 불러 답함", rs.get("answer") and not rs.get("error") and len(calls) == 2, (rs.get("error"), len(calls)))
    check("long: 줄여 넣음", len(calls) == 2 and len(calls[1]["prompt"]) < len(calls[0]["prompt"]) and "줄여 넣었다" in calls[1]["prompt"], [len(c["prompt"]) for c in calls])
    check("long: 새 탭 권함", rs.get("suggest_new") is True, rs.get("suggest_new"))
    # 긴 답을 쓴 뒤 도구를 쓰고 한마디로 끝내도 긴 답이 남는다
    rs = case("ctail00001", [{"role": "user", "text": "질문 [[TAIL]]", "at": at(1)}])["result"]
    text = (rs.get("answer") or {}).get("text") or ""
    check("tail: 긴 답이 남음", "앞서 쓴 긴 답의 문장입니다." in text and text.rstrip().endswith("글자 수를 확인했어요."), text[:80])


def t_review():
    msgs = [{"role": "user", "text": "HIST_REVIEW 처음 글\n문항: 지원 동기를 기술하시오(500자)", "at": at(1)},
            {"role": "assistant", "text": "```첨삭본 ①\n품질은 기록입니다.\n```", "at": at(2)},
            {"role": "user", "text": "따로 검토해 줘", "at": at(3), "task": {"kind": "review", "text": "FIRST_ROUND 글"}},
            {"role": "assistant", "text": "### 검토 REV1_MARK\n이것만 고치면 돼요", "at": at(4)},
            {"role": "user", "text": "따로 검토해 줘", "at": at(5), "task": {"kind": "review", "text": "REVIEW_TEXT_MARK 품질은 기록에서 시작합니다.", "company": "코스맥스"}}]
    r = case("creview001", msgs, {"folder": "fchild001"})
    check("review: 한 번", len(r["calls"]) == 1)
    c = r["calls"][0]
    check("review: 빈 폴더에서", Path(c["cwd"]).resolve() == SOLO.resolve(), c["cwd"])
    check("review: 도구 없음", c["tools"] == "" and c["allowed"] is None, (c["tools"], c["allowed"]))
    check("review: 검토자 프롬프트", "검토자다" in c["system"] and "GUIDE_MARK" not in c["system"] and "CHILD_MARK" not in c["system"])
    p = c["prompt"]
    for k in ["# 문항\n지원 동기를 기술하시오(500자)", "코스맥스", "REVIEW_TEXT_MARK", "지난 검토 1회차", "FIRST_ROUND", "REV1_MARK", "(2회차)", "제한: 공백 포함 500자 (짐작한 값)",
              "공백 포함 %d자" % len("REVIEW_TEXT_MARK 품질은 기록에서 시작합니다.")]:
        check("review: 프롬프트에 " + k, k in p)
    check("review: AI 티 후보", "# 코드로 찾은 AI 티 후보\n걸린 곳 없음" in p)
    for k in ["HIST_REVIEW", "[m1]", "OTHER_MARK", "DOC_MARK", "지금까지 대화", "Claude가", "지원자"]:
        check("review: 프롬프트에 없어야 함 " + k, k not in p)
    check("review: 답", "제출해도 돼요" in r["result"]["answer"]["text"] and r["result"].get("kind") == "review")
    check("review: 빈 폴더 정리", not SOLO.exists())


def t_check_fit():
    text = "저는 아모레퍼시픽의 품질 철학에 공감하여 코스맥스에 지원했습니다."
    r = case("ccheck0001", [{"role": "user", "text": "제출 전 점검해 줘", "at": at(1), "task": {"kind": "check", "text": text, "company": "코스맥스", "limit": 500, "unit": "공백 포함"}}])
    p = r["calls"][0]["prompt"]
    for k in ["# 이번 부탁: 제출 전 점검", "다른 회사 이름 후보: 아모레퍼시픽", "제한: 공백 포함 500자", "공백 포함 %d자" % len(text), "## 점검할 글\n" + text, "지원하는 회사: 코스맥스"]:
        check("check: 프롬프트에 " + k, k in p, p[-900:])
    check("check: AI 티 후보", "코드로 찾은 AI 티 후보: 걸린 표현 1가지" in p and "회사 칭찬으로 여는 말" in p)
    check("check: 예약 안내 없음", "예약 부탁이 없어서" not in p)
    r = case("cfit000001", [{"role": "user", "text": "바이트 120으로 맞춰 줘", "at": at(1), "task": {"kind": "fit", "text": "가나다 " * 50, "limit": 120, "unit": "바이트"}}])
    p = r["calls"][0]["prompt"]
    for k in ["# 이번 부탁: 글자 수 맞춤", "목표: 바이트 108~120바이트", "--unit \"바이트\" --limit 120", "바이트 350"]:
        check("fit: 프롬프트에 " + k, k in p, p[-600:])


def t_resume_docs():
    """이력서 만들기에서 바탕 서류를 고르면 그 서류만 Claude에게 간다."""
    put("docs/doc000002.json", {"id": "doc000002", "title": "경험 정리", "kind": "경험 정리", "text": "SECOND_DOC 경험 정리 본문", "updated": at(0)})
    q = {"role": "user", "text": "이력서 생성\n양식: 양식 없음(Word로 새로 만들기)", "at": at(1)}
    p = case("cresume001", [dict(q, resume={"form": "new", "base": True, "docs": ["doc000002"]})])["calls"][0]["prompt"]
    check("이력서: 고른 서류만", "SECOND_DOC" in p and "DOC_MARK" not in p, p[:900])
    check("이력서: 고른 수 알림", "고른 서류 1개만 넣었다(내 서류는 모두 2개)" in p)
    check("이력서: 작업 폴더에도 고른 서류만", sorted(x.name for x in (WORK / "docs").glob("*.md")) == ["경험_정리_경험_정리.md"], [x.name for x in (WORK / "docs").glob("*.md")])
    check("이력서: 공통 이력서 안내", "## 공통 이력서 만들기" in p)
    p = case("cresume002", [dict(q, resume={"form": "new", "base": True})])["calls"][0]["prompt"]
    check("이력서: 고르지 않으면 전부", "SECOND_DOC" in p and "DOC_MARK" in p and "고른 서류" not in p)
    p = case("cresume003", [dict(q, resume={"form": "new", "base": True, "docs": ["gone000001"]})])["calls"][0]["prompt"]
    check("이력서: 고른 서류가 지워졌으면 전부", "SECOND_DOC" in p and "DOC_MARK" in p and "고른 서류" not in p)
    p = case("cresume004", [dict(q, resume={"form": "new", "base": True, "docs": []})])["calls"][0]["prompt"]
    check("이력서: 하나도 안 고르면 서류 없음", "SECOND_DOC" not in p and "DOC_MARK" not in p and "바탕으로 쓸 서류를 고르지 않았다(내 서류는 모두 2개)" in p, p[:900])
    check("이력서: 안 고르면 작업 폴더에도 서류 없음", not list((WORK / "docs").glob("*.md")), [x.name for x in (WORK / "docs").glob("*.md")])
    (SEED / "docs" / "doc000002.json").unlink()


def t_compact():
    msgs = [{"role": "user" if i % 2 == 0 else "assistant", "text": ("EARLY_MARK " if i == 0 else "M%d " % i) + "가" * 4000, "at": at(i)} for i in range(20)]
    msgs.append({"role": "user", "text": "COMPACT_Q", "at": at(21)})
    r = case("ccompact01", msgs, store=True)
    check("compact: 두 번", len(r["calls"]) == 2, len(r["calls"]))
    s, m = r["calls"][0], r["calls"][1]
    check("compact: 요약 호출", (s["model"], s["effort"], s["tools"]) == ("sonnet", "low", "") and Path(s["cwd"]).resolve() == SOLO.resolve() and "EARLY_MARK" in s["prompt"], s["model"])
    check("compact: 요약은 마지막 6개 빼고", "M14 " not in s["prompt"] and "M13 " in s["prompt"])
    check("compact: 본 호출", "가짜 요약 본문" in m["prompt"] and "앞부분 요약(1~14번째 메시지)" in m["prompt"] and "EARLY_MARK" not in m["prompt"] and "M14 " in m["prompt"])
    sm = r["conv"].get("summary") or {}
    check("compact: 저장", sm.get("upto") == 13 and sm.get("text", "").startswith("가짜 요약 본문") and sm.get("at"), sm)
    check("compact: 새 탭 권유 없음", "suggest_new" not in r["msg"])
    # 다음 질문은 저장된 요약을 쓴다
    msgs2 = r["conv"]["messages"] + [{"role": "user", "text": "COMPACT_Q2", "at": iso(datetime.now(timezone.utc))}]
    r2 = case("ccompact01", msgs2, extra={"summary": sm})
    check("compact2: 요약 다시 안 함", len(r2["calls"]) == 1 and "가짜 요약 본문" in r2["calls"][0]["prompt"] and "EARLY_MARK" not in r2["calls"][0]["prompt"])
    check("compact2: 새 요약 없음", r2["result"]["summary"] is None)
    # 너무 길면 새 탭 권유
    big = [{"role": "user" if i % 2 == 0 else "assistant", "text": "B%d " % i + "나" * 25000, "at": at(i)} for i in range(8)]
    big.append({"role": "user", "text": "BIG_Q", "at": at(9)})
    r3 = case("cbig000001", big)
    check("big: 새 탭 권유", r3["result"].get("suggest_new") is True and len(r3["calls"]) == 2, (r3["result"].get("suggest_new"), len(r3["calls"])))
    check("big: 프롬프트 줄임", len(r3["calls"][1]["prompt"]) < 200000, len(r3["calls"][1]["prompt"]))


def t_fork_sched_plan():
    c = get("convs/cfork00001.json")
    msgs = c["messages"] + [{"role": "user", "text": "다시 봐 줘", "at": at(5)}]
    r = case("cfork00001", msgs, {"folder": "fchild001", "forked": "cother0001"}, extra={"forked": c["forked"]})
    check("fork: 원래 대화 파일", (WORK / "files" / "원본.txt").exists() and (WORK / "files" / "결과.docx").exists())
    check("fork: 파일 목록", "1번째 메시지(지원자 첨부): files/원본.txt" in r["calls"][0]["prompt"] and "2번째 메시지(Claude가 만든 파일): files/결과.docx" in r["calls"][0]["prompt"])
    check("fork: 대화 목록에 원래 대화", "cother0001" in (WORK / "chats" / "목록.md").read_text(encoding="utf-8"))
    r = case("csched0001", [{"role": "user", "text": "SCHED_MARK 업계 소식 정리 [[MEM]] [[SCHED]] [[CHOICE]] 매일\n\n(예약 작업: 아침 소식)", "at": at(1),
                             "sched": {"id": "s1", "title": "아침 소식"}, "model": "opus", "effort": "high"}], {"folder": "schedule", "sched": "s1"})
    p = r["calls"][0]["prompt"]
    check("sched: 안내", "예약 작업으로 돌고 있다(제목: 아침 소식)" in p and "예약 부탁이 없어서" not in p)
    check("sched: 기억과 예약 안 함", "memory_ops" not in r["result"] and "schedule_ops" not in r["result"])
    check("sched: 안내 문구 안 붙음", "예약은 만들지 못했어요" not in r["result"]["answer"]["text"])
    r = case("cplan00001", [{"role": "user", "text": "자소서 써 줘", "at": at(1), "plan": True}])
    check("plan: 안내", "계획 먼저: 글 전체는 아직 쓰지 않는다" in r["calls"][0]["prompt"])
    r = case("cgrill0001", [{"role": "user", "text": "지원동기 소재 찾기", "at": at(1), "grill": True}])
    c = r["calls"][0]
    check("grill: 시작 안내", "그릴미: 바로 쓰지 말고" in c["prompt"] and "캐묻기(그릴미)" in c["system"])
    check("grill: 안 쓸 때는 규칙 없음", "캐묻기(그릴미)" not in case("cnogrill01", [{"role": "user", "text": "첨삭해 줘", "at": at(1)}])["calls"][0]["system"])
    check("style: 규칙과 도구", "AI가 쓴 티 빼기" in c["system"] and (WORK / "tools" / "ai_check.py").exists())
    r = case("cpolish001", [{"role": "user", "text": "지원동기 첨삭 [[AITELL]]", "at": at(1)}])
    a = r["result"]["answer"]
    check("polish: 티가 남으면 한 번 더 부름", len(r["calls"]) == 2 and r["calls"][1]["system"].startswith("너는 한국어 문장을 다듬는다") and r["calls"][1]["effort"] in ("low", None), len(r["calls"]))
    check("polish: 도구 없이 빈 폴더에서", not r["calls"][1]["tools"] and "참고 자료" not in r["calls"][1]["prompt"])
    check("polish: 걸린 문장만 바뀜", "입고 기록의 빈칸부터" in a["text"] and "기여하는 인재" not in a["text"] and "11건" in a["text"] and "마지막 문장은 직접" in a["text"] and a["text"].count("```") == 2, a["text"])
    check("polish: 과정 보기", any(s[1] == "문장 다듬기" for s in a["steps"]))
    r = case("cpolish002", [{"role": "user", "text": "지원동기 첨삭 [[AITELLBAD]]", "at": at(1)}])
    check("polish: 숫자가 바뀌면 버림", len(r["calls"]) == 2 and "기여하는 인재" in r["result"]["answer"]["text"] and "40건" not in r["result"]["answer"]["text"])
    r = case("cskill0001", [{"role": "user", "text": "꼬리 질문 뽑아 줘", "at": at(1), "task": {"kind": "follow", "text": "입고 기록을 고쳤습니다.", "company": "코스맥스", "question": "협업"}}])
    p = r["calls"][0]["prompt"]
    for k in ["# 이번 부탁: 꼬리 질문 뽑기", "- 지원하는 회사: 코스맥스", "- 문항: 협업", "## 볼 글\n입고 기록을 고쳤습니다.", "## 같은 회사에 이미 쓴 답(답변 모음)\n### 지원 동기\nBANK 본문"]:
        check("skill: 꼬리 질문 " + k, k in p, p[-900:])
    r = case("cskill0002", [{"role": "user", "text": "공고 맞춤표", "at": at(1), "task": {"kind": "match", "text": "입고 기록을 고쳤습니다."}}])
    p = r["calls"][0]["prompt"]
    check("skill: 맞춤표", "# 이번 부탁: 공고 맞춤표" in p and "이 대화에 붙은 공고 없음" in p and "이미 쓴 답" not in p, p[-900:])
    r = case("cskill0003", [{"role": "user", "text": "첨삭 [[NUM]]", "at": at(1)}])
    check("skill: 근거 없는 숫자 알림", r["result"]["answer"]["text"].count("확인할 숫자: 47%.") == 1, r["result"]["answer"]["text"])
    r = case("cskill0004", [{"role": "user", "text": "첨삭 [[NUM]] 누락이 47% 줄었어", "at": at(1)}])
    check("skill: 대화에 있으면 안 알림", "확인할 숫자" not in r["result"]["answer"]["text"], r["result"]["answer"]["text"])
    check("polish: 깨끗하면 안 부름", len(case("cpolish003", [{"role": "user", "text": "첨삭해 줘", "at": at(1)}])["calls"]) == 1)
    check("polish: 지침보다 앞섬", "지침과 상관없이 늘 지킨다" in c["system"])
    r = case("cgrill0002", [{"role": "user", "text": "소재", "at": at(1), "grill": True}, {"role": "assistant", "text": "```질문\n1. 무엇을 했나요?\n```", "at": at(2)},
                            {"role": "user", "text": "1. 무엇을 했나요?\n입고 기록", "at": at(3)}])
    check("grill: 이어 가기", "그릴미를 이어 가는 중(지금까지 1차례 물음)" in r["calls"][0]["prompt"])
    r = case("cnext00001", [{"role": "user", "text": "첨삭 [[EVAL]] [[NEXT]]", "at": at(1)}], store=True)
    check("next: 저장", r["msg"].get("next") == ["첫 번째로 이어 물을 질문?", "두 번째로 이어 물을 질문?", "세 번째로 이어 물을 질문?"], r["msg"].get("next"))
    check("next: 글에서 뺌", "이어서" not in r["msg"]["text"] and "면접평가" not in r["msg"]["text"] and "첨삭본" in r["msg"]["text"], r["msg"]["text"][-200:])
    check("next: 결과 글에도 없음", "이어서" not in r["result"]["answer"]["text"] and len(r["result"]["next"]) == 3, r["result"].get("next"))
    r = case("cbigops001", [{"role": "user", "text": "기억해 [[BIGOPS]]", "at": at(1)}])
    check("bigops: 무시", "memory_ops" not in r["result"])


def t_stop(live):
    Live.stop_after = 60
    try:
        r = case("cstop00001", [{"role": "user", "text": "[[SLOW]] 천천히", "at": at(1)}], live=live)
    finally:
        Live.stop_after = None
    rs = r["result"]
    a = rs.get("answer") or {}
    check("stop: 멈춤", rs.get("stopped") is True and 0 < len(a.get("text", "")) < len("천천히 쓰는 답입니다. " * 40), (rs.get("stopped"), len(a.get("text", ""))))
    lp = [b for path, _, b in r["posts"] if path == "/live/cstop00001"]
    check("stop: 화면 마지막 멈춤", lp and lp[-1]["done"] and lp[-1]["st"] == "stop")


def t_conflict():
    """store 가 올리는 순간 다른 쪽이 먼저 올려도, 다시 받아 한 번만 적용한다."""
    pull()
    conv("cconf00001", [{"role": "user", "text": "CONFLICT [[MEM]] [[SCHED]] 예약해 줘", "at": at(1)}])
    make_private()
    for p in (T / "result.json", LOG):
        if p.exists():
            p.unlink()
    code, out = run_step("cconf00001")
    check("conflict: run", code == 0, out)
    rmtree(PRIV)
    g("clone", "-q", "--depth", "1", str(ORIGIN), str(PRIV))
    driver = T / "conflict_driver.py"
    driver.write_text("""
import importlib.util, json, subprocess, sys, os
spec = importlib.util.spec_from_file_location("answer", r"%s")
a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)
orig, state = a.git, {"n": 0}
def git(*args, check=True):
    if args and args[0] == "push" and state["n"] == 0:
        state["n"] += 1
        seed = r"%s"
        env = dict(os.environ, GIT_AUTHOR_NAME="o", GIT_AUTHOR_EMAIL="o@o", GIT_COMMITTER_NAME="o", GIT_COMMITTER_EMAIL="o@o")
        subprocess.run(["git", "pull", "-q", "--rebase", "origin", "main"], cwd=seed, check=True, env=env)
        p = os.path.join(seed, "user", "mem.json")
        d = json.load(open(p, encoding="utf-8")); d["mOther"] = {"topic": "기타", "text": "다른 기기에서 넣은 기억"}
        open(p, "w", encoding="utf-8").write(json.dumps(d, ensure_ascii=False))
        subprocess.run(["git", "commit", "-qam", "다른 기기"], cwd=seed, check=True, env=env)
        subprocess.run(["git", "push", "-q", "origin", "main"], cwd=seed, check=True, env=env)
    return orig(*args, check=check)
a.git = git
a.store("cconf00001")
print("push 횟수", state["n"])
""" % (T / "chat" / "answer.py", SEED), encoding="utf-8")
    env = dict(os.environ, CONV="cconf00001", PYTHONIOENCODING="utf-8", LIVE_URL="http://127.0.0.1:9", LIVE_KEY="")
    p = subprocess.run([sys.executable, "-I", str(driver)], env=env, capture_output=True, cwd=T)
    out = dec(p.stdout) + dec(p.stderr)
    ALL_OUTPUT.append(("cconf00001", "store", out))
    check("conflict: 끝남", p.returncode == 0 and "저장 완료" in out, out)
    pull()
    mem = get("user/mem.json")
    c = get("convs/cconf00001.json")
    check("conflict: 다른 기기 기억 남음", "mOther" in mem)
    check("conflict: 새 기억 한 번만", sum(1 for v in mem.values() if v.get("text", "").startswith("학부 3학년 때 미생물")) == 1)
    check("conflict: 답 한 번만", [m["role"] for m in c["messages"]] == ["user", "assistant"])
    ids = [x["id"] for x in c["messages"][-1].get("memory") or []]
    check("conflict: 화면 기억 번호가 파일과 같음", ids and all(i in mem or i == "m2" for i in ids), ids)
    sch = c["messages"][-1].get("schedule") or []
    check("conflict: 예약 번호가 파일과 같음", sch and all(x["id"] in get("user/sched.json") for x in sch), sch)


def t_skip_crash():
    r = case("cskip00001", [{"role": "user", "text": "질문", "at": at(1)}, {"role": "assistant", "text": "이미 답", "at": at(2)}])
    check("skip: 결과", r["result"] == {"skip": True} and len(r["calls"]) == 0)
    # run 단계가 결과 없이 죽은 경우
    pull()
    conv("ccrash0001", [{"role": "user", "text": "질문", "at": at(1)}])
    (T / "result.json").unlink(missing_ok=True)
    rmtree(PRIV)
    g("clone", "-q", "--depth", "1", str(ORIGIN), str(PRIV))
    code, out = run_step("ccrash0001", mode="store", py_flags=("-I",))
    pull()
    mt = get("meta/ccrash0001.json")
    check("crash: 오류 저장", code == 0 and mt["status"] == "error" and "문제가 생겼어요" in mt["error"], (code, out, mt))


def main():
    print("시험 폴더:", T)
    setup()
    live = start_live()
    tests = [("기본", lambda: t_main(live)), ("예약 문지기와 잊기", t_gate_forget), ("사용 한도", t_limits), ("긴 글과 끝말", t_long_tail), ("따로 검토", t_review), ("점검과 글자 수", t_check_fit),
             ("긴 대화 요약", t_compact), ("갈래와 예약 실행", t_fork_sched_plan), ("멈춤", lambda: t_stop(live)), ("동시 저장", t_conflict), ("건너뛰기와 죽음", t_skip_crash), ("이력서 바탕 서류", t_resume_docs)]
    only = [x for x in os.environ.get("E2E_ONLY", "").split(",") if x]
    for name, fn in tests:
        if only and name not in only:
            continue
        n0 = len(FAILS)
        t0 = time.time()
        try:
            fn()
        except Exception:
            FAILS.append(name + " 예외")
            traceback.print_exc()
        print("%s %s (%.1f초)" % ("통과" if len(FAILS) == n0 else "실패", name, time.time() - t0))
    # 로그(공개되는 Actions 로그 자리)에 대화 내용이 없는지
    leaks = [(cid, mode, mk) for cid, mode, out in ALL_OUTPUT for mk in SECRET_MARKS if mk in out]
    check("로그에 내용 없음", not leaks, leaks)
    print("로그 예:", ALL_OUTPUT[0][2].strip().replace("\n", " / ")[:300])
    print("모두 통과" if not FAILS else "실패 %d건" % len(FAILS))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
