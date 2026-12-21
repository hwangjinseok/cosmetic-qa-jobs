"""기업조사 월간 보강(chat/research.py)을 gate → plan → run → store 끝까지 돌려 보는 시험. 진짜 Claude와 GitHub 없이 돈다.

  python tools/answer_test/e2e_research.py [시험 폴더]

- 시험 폴더에 chat/, collector/ 를 복사하고 docs/data 는 회사 여섯 곳짜리로 만든다(조사 글은 실제 파일).
- CLAUDE_BIN 으로 가짜 claude(fake_research.py)를 쓴다. 회사마다 무엇을 할지는 FAKE_MODES 로 정한다.
- store 단계는 실제처럼 python -I 로 돌린다.
"""
import json
import locale
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
T = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="research_e2e_")).resolve()
DATA, PRIV, STATE, WORK, LOG, MODES = T / "docs" / "data", T / "private", T / "state", T / "claude-work", T / "fake_log.jsonl", T / "modes.json"
NAMES = {"cosmax": "코스맥스", "cnc": "씨앤씨인터내셔널", "apr": "에이피알", "kolmar": "한국콜마", "aekyung": "애경산업", "clio": "클리오"}
TOOLS = "Read,Edit,Write,Grep,Glob,WebSearch,WebFetch"
FAILS, ALL_OUT = [], []


def rmtree(path):
    def fix(func, p, _):
        os.chmod(p, stat.S_IWRITE | stat.S_IREAD)
        func(p)
    if os.path.lexists(path):
        shutil.rmtree(path, onerror=fix)


def put(path, v):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(v, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def get(path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def check(name, cond, extra=""):
    print(("  통과 " if cond else "  실패 ") + name + ((" | " + str(extra)) if extra != "" and not cond else ""))
    if not cond:
        FAILS.append(name)


def dec(b):
    """python -I 는 PYTHONIOENCODING 을 무시해서 윈도에서는 출력이 cp949 로 온다"""
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode(locale.getpreferredencoding(False), "replace")


def call(mode, day, event="schedule", modes=None, force="", isolated=False):
    put(MODES, {NAMES[k]: v for k, v in (modes or {}).items()})
    env = dict(os.environ, RESEARCH_DIR=str(STATE), WORK_DIR=str(WORK), RESEARCH_TODAY=day, RESEARCH_EVENT=event, RESEARCH_NO_FETCH="1",
               CLAUDE_BIN=str(HERE / "fake_research.py"), FAKE_MODES=str(MODES), FAKE_LOG=str(LOG), FORCE_IDS=force, PYTHONIOENCODING="utf-8",
               GITHUB_OUTPUT=str(T / "gh_output.txt"), T="github-token-should-not-leak")
    env.pop("CLAUDE_USER", None)
    if mode != "store":
        env.pop("T", None)
    r = subprocess.run([sys.executable] + (["-I"] if isolated else []) + [str(T / "chat" / "research.py"), mode], cwd=T, env=env, capture_output=True)
    out = dec(r.stdout) + dec(r.stderr)
    ALL_OUT.append(out)
    if r.returncode:
        print("    [%s 실패 %d] %s" % (mode, r.returncode, out[-800:]))
    return r.returncode, out


def gate(day, event="schedule"):
    (T / "gh_output.txt").write_text("", encoding="utf-8")
    call("gate", day, event)
    return (T / "gh_output.txt").read_text(encoding="utf-8").strip()


def setup():
    rmtree(T)
    for d in ("chat", "collector"):
        shutil.copytree(REPO / d, T / d, ignore=shutil.ignore_patterns("__pycache__", "sources"))
    (DATA / "company").mkdir(parents=True)
    for cid in NAMES:
        shutil.copy(REPO / "docs" / "data" / "company" / (cid + ".html"), DATA / "company" / (cid + ".html"))
        assert "최근 이슈</h2>" in (DATA / "company" / (cid + ".html")).read_text(encoding="utf-8"), cid
    put(DATA / "companies.json", [{"id": k, "name": v} for k, v in NAMES.items()])
    put(DATA / "research.json", {k: "2026-12-17" for k in NAMES})
    put(DATA / "research_upd.json", {})
    put(DATA / "company_news.json", {"items": [
        {"id": "cosmax", "co": "코스맥스", "c": "실적", "t": "코스맥스 4분기 실적", "u": "https://news.example/cosmax1", "d": "2027-01-05", "s": "코스모닝"},
        {"id": "cosmax", "co": "코스맥스", "c": "공장과 투자", "t": "코스맥스 평택 증축 준공", "u": "https://news.example/cosmax2", "d": "2027-01-07", "s": "장업신문"},
        {"id": "aekyung", "co": "애경산업", "c": "실적", "t": "애경산업 4분기 실적", "u": "https://news.example/aekyung1", "d": "2027-01-04", "s": "코스모닝"},
        {"id": "apr", "co": "에이피알", "c": "공장과 투자", "t": "에이피알 합병 완료", "u": "https://news.example/apr1", "d": "2027-01-04", "s": "코스모닝"},
        {"id": "cnc", "co": "씨앤씨인터내셔널", "c": "공장과 투자", "t": "씨앤씨 청주 공장", "u": "https://news.example/cnc1", "d": "2027-01-06", "s": "DART 공시"}]})
    put(DATA / "recalls.json", {"items": [{"company": "한국콜마(주)", "maker": "", "product": "시험크림", "reason": "미생물 한도 초과", "kind": "회수", "start": "2027-01-02", "sn": "X1"}]})
    put(DATA / "postings.json", [{"id": "p1", "company_id": "clio", "title": "클리오 품질관리 신입", "job": "QC", "status": "open", "first_seen": "2027-01-03T09:00:00+09:00",
                                  "url": "https://job.example/p1", "source": "사람인"}])
    put(DATA / "essays.json", {"companies": {}})
    put(PRIV / "user" / "favco.json", {"kolmar": {"at": "2026-12-01T00:00:00Z"}, "nope": {"at": "x"}})
    put(PRIV / "user" / "fav.json", {"p1": {"at": "x", "snap": {"company_id": "clio", "company": "클리오", "title": "클리오 품질관리 신입"}}})
    if LOG.exists():
        LOG.unlink()


def logs():
    return [json.loads(x) for x in LOG.read_text(encoding="utf-8").splitlines()] if LOG.exists() else []


def html(cid):
    return (DATA / "company" / (cid + ".html")).read_bytes().decode("utf-8")


def main():
    setup()
    orig = {k: html(k) for k in NAMES}

    print("1. 첫 목요일(2027-01-07)")
    check("수요일에는 돌지 않음", gate("2027-01-06") == "go=false")
    check("첫 목요일에는 돈다", gate("2027-01-07") == "go=true")
    code, out = call("plan", "2027-01-07")
    check("대상 고르기 끝", code == 0 and "대상 6곳(이번에 6곳)" in out, out)
    plan = get(STATE / "plan.json", {})
    check("차례: 관심 회사이면서 새 자료가 있는 곳, 새 자료가 많은 곳, 관심 회사만",
          [r["id"] for r in plan.get("rows", [])] == ["kolmar", "cosmax", "aekyung", "apr", "cnc", "clio"], [r["id"] for r in plan.get("rows", [])])
    check("웹에서도 찾아볼 곳은 관심 회사", [r["id"] for r in plan.get("rows", []) if r["web"]] == ["kolmar", "clio"])
    rmtree(PRIV)   # 실제로도 대상을 고른 뒤 비공개 저장소를 지운다
    code, out = call("run", "2027-01-07", modes={"kolmar": "edit", "cosmax": "same", "aekyung": "bad", "apr": "link", "cnc": "limit", "clio": "edit"})
    check("보강 끝", code == 0, out)
    check("한도에 걸려 멈춤", "사용 한도에 걸려 멈춤" in out and "살펴본 곳 2(고침 1, 그대로 1), 버림 2" in out, out)
    lg = logs()
    check("Claude 를 다섯 번 부름(한도 뒤에는 부르지 않음)", [x["mode"] for x in lg] == ["edit", "same", "bad", "link", "limit"], [x["mode"] for x in lg])
    check("도구에 Bash 없음", all(x["tools"] == TOOLS for x in lg))
    check("작업 폴더에는 조사 글과 새 자료만", all(x["files"] == ["articles", "new.md", "research.html"] for x in lg), [x["files"] for x in lg])
    check("작업 폴더는 따로 둔 곳", all(Path(x["cwd"]).parent == WORK for x in lg))
    check("토큰이 Claude 쪽으로 가지 않음", all(not x["env_token"] for x in lg))
    check("관심 회사만 웹 검색을 시킴", "WebSearch 로도" in lg[0]["prompt"] and "WebSearch 로도" not in lg[1]["prompt"])
    check("새 자료 목록에 회수 공표와 소식", "회수 공표" in lg[0]["new"] and "시험크림" in lg[0]["new"] and "코스맥스 평택 증축 준공" in lg[1]["new"])
    check("안내문에 오늘 날짜 표시", 'data-u="2027-01-07"' in lg[0]["system"] and "{today}" not in lg[0]["system"])
    check("끝난 뒤 작업 폴더 지움", not WORK.exists())
    check("저장 전에는 조사 글 그대로", all(html(k) == orig[k] for k in NAMES))
    code, out = call("store", "2027-01-07", isolated=True)
    check("저장 끝", code == 0 and "살펴본 곳 2, 고친 글 1, 남은 곳 4" in out, out)
    k = html("kolmar")
    check("고친 글 반영, 넣은 줄에 날짜 표시", '<li data-u="2027-01-07">2027년 1월 시험으로 넣은 줄</li>' in k and len(k) > len(orig["kolmar"]))
    check("줄바꿈 방식 그대로", ("\r\n" in k) == ("\r\n" in orig["kolmar"]) and "\r\r" not in k)
    check("나머지 줄은 그대로", k.replace('  <li data-u="2027-01-07">2027년 1월 시험으로 넣은 줄</li>' + ("\r\n" if "\r\n" in k else "\n"), "") == orig["kolmar"])
    check("버린 글, 그대로인 글, 못 한 글은 안 바뀜", all(html(c) == orig[c] for c in ("cosmax", "aekyung", "apr", "cnc", "clio")))
    upd = get(DATA / "research_upd.json", {})
    check("보강 기록: 고친 곳", upd.get("kolmar") == {"e": "2027-01-07", "n": [{"t": "시험 줄 추가", "u": "https://example.com/a1"}, {"t": "주소 없는 메모"}], "d": "2027-01-07", "u": []}, upd.get("kolmar"))
    check("보강 기록: 그대로인 곳은 살펴본 날과 그날 본 자료만", upd.get("cosmax") == {"d": "2027-01-07", "u": ["https://news.example/cosmax2"]}, upd.get("cosmax"))
    check("보강 기록: 버린 곳과 못 한 곳은 없음", sorted(upd) == ["cosmax", "kolmar"], sorted(upd))
    fr = get(DATA / "fresh.json", {}).get("companies", {})
    check("살펴본 곳은 새 자료 목록에서 빠짐", sorted(fr) == ["aekyung", "apr", "clio", "cnc"], sorted(fr))
    run = get(DATA / "research_run.json", {})
    check("실행 기록", {k: run.get(k) for k in ("month", "targets", "checked", "changed", "failed", "left", "limit")} ==
          {"month": "2027-01", "targets": 6, "checked": 2, "changed": 1, "failed": 2, "left": 4, "limit": True}, run)
    check("같은 날 다시 불려도 돌지 않음", gate("2027-01-07") == "go=false")

    print("2. 다음 목요일(2027-01-14)에 이어서")
    check("남은 곳이 있어 돈다", gate("2027-01-14") == "go=true")
    put(PRIV / "user" / "favco.json", {"kolmar": {"at": "x"}, "clio": {"at": "x"}})
    code, out = call("plan", "2027-01-14")
    plan = get(STATE / "plan.json", {})
    check("남은 네 곳만 대상(살펴본 곳은 빠짐)", [r["id"] for r in plan.get("rows", [])] == ["aekyung", "apr", "cnc", "clio"], [r["id"] for r in plan.get("rows", [])])
    rmtree(PRIV)
    call("run", "2027-01-14", modes={"aekyung": "edit", "apr": "same", "cnc": "noblock", "clio": "edit"})
    code, out = call("store", "2027-01-14", isolated=True)
    check("저장 끝", code == 0 and "살펴본 곳 3, 고친 글 2, 남은 곳 1" in out, out)
    check("보강 블록이 없는 답은 버림", html("cnc") == orig["cnc"])
    check("웹으로 찾은 관심 회사 글 반영", 'data-u="2027-01-14"' in html("clio") and 'data-u="2027-01-14"' in html("aekyung"))
    check("지난주에 고친 글은 그대로", html("kolmar") == k)
    run = get(DATA / "research_run.json", {})
    check("실행 기록", (run.get("month"), run.get("left"), run.get("limit"), run.get("failed")) == ("2027-01", 1, False, 1), run)
    check("남은 곳이 있어 그다음 목요일에도 돈다", gate("2027-01-21") == "go=true")
    check("다음 달 첫 목요일에 돈다", gate("2027-02-04") == "go=true")

    print("3. 따로 돌리기(research_now.txt)")
    before = get(DATA / "research_run.json", {})
    code, out = call("plan", "2027-01-20", event="push", force="cosmax nope ../etc")
    plan = get(STATE / "plan.json", {})
    check("적은 회사만 대상", [(r["id"], r["web"]) for r in plan.get("rows", [])] == [("cosmax", True)] and plan.get("forced") is True, plan.get("rows"))
    call("run", "2027-01-20", event="push", modes={"cosmax": "edit"})
    code, out = call("store", "2027-01-20", event="push", isolated=True)
    run = get(DATA / "research_run.json", {})
    check("글 반영", 'data-u="2027-01-20"' in html("cosmax"))
    check("이번 달 실행 기록은 그대로, 따로 돌린 기록만 추가", {x: run.get(x) for x in before} == before and run.get("forced", {}).get("changed") == 1, run)
    check("주기 판단은 그대로", gate("2027-01-21") == "go=true")

    put(PRIV / "user" / "favco.json", {"kolmar": {"at": "x"}, "clio": {"at": "x"}})
    code, out = call("plan", "2027-01-20", event="push", force="all")
    plan = get(STATE / "plan.json", {})
    check("all 이라고 적으면 달마다 도는 것과 같은 대상", plan.get("forced") is False and [r["id"] for r in plan.get("rows", [])] == ["cnc"], [r["id"] for r in plan.get("rows", [])])
    rmtree(PRIV)

    print("4. 로그")
    text = "\n".join(ALL_OUT)
    leaked = [w for w in list(NAMES) + list(NAMES.values()) + ["시험크림", "news.example", "github-token-should-not-leak"] if w in text]
    check("로그에 회사 번호, 이름, 자료 내용, 토큰이 없음", not leaked, leaked)
    check("고친 조사 글이 모두 검사를 통과", all(run_check(c, orig[c]) == "" for c in NAMES))


def run_check(cid, old):
    sys.path.insert(0, str(REPO / "chat"))
    import research as R
    return R.check_html(html(cid), old, "2027-01-20")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        FAILS.append("예외")
    print("모두 통과" if not FAILS else "실패 %d: %s" % (len(FAILS), ", ".join(FAILS)))
    print("시험 폴더:", T)
    sys.exit(1 if FAILS else 0)
