"""시험용 가짜 claude(기업조사 월간 보강). 진짜 Claude Code처럼 stream-json 을 내보내고, 작업 폴더의 research.html 을 고친다.

research.py 를 CLAUDE_BIN=이 파일 로 돌린다. FAKE_MODES(JSON 파일: {회사 이름: 방식})로 회사마다 무엇을 할지 고른다.
  edit   "최근 이슈" 목록에 한 줄을 넣는다(data-u 는 일부러 붙이지 않는다)   same  고치지 않는다
  bad    허용하지 않는 태그를 넣는다   noblock  고치고 보강 블록을 쓰지 않는다   link  research.html 을 다른 파일로 가는 링크로 바꾼다
  limit  사용 한도 오류   fail  다른 오류
FAKE_LOG 가 있으면 부를 때마다 모델, 도구, 폴더, 프롬프트를 한 줄(JSON)씩 적는다.
"""
import json
import os
import sys
import time


def arg(name, default=None):
    a = sys.argv
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def out(d):
    sys.stdout.buffer.write((json.dumps(d, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.flush()


def result(text, model, error=False):
    out({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}})
    out({"type": "result", "subtype": "error_during_execution" if error else "success", "is_error": error, "result": text, "num_turns": 3,
         "modelUsage": {"claude-%s-test" % model: {"inputTokens": 1}}})


def main():
    model = arg("--model", "opus")
    prompt = sys.stdin.buffer.read().decode("utf-8")
    name = prompt.split("\n", 1)[0].replace("회사:", "").strip()
    modes = json.load(open(os.environ["FAKE_MODES"], encoding="utf-8")) if os.environ.get("FAKE_MODES") else {}
    mode = modes.get(name, "same")
    files = sorted(os.listdir("."))
    if os.environ.get("FAKE_LOG"):
        with open(os.environ["FAKE_LOG"], "a", encoding="utf-8") as f:
            f.write(json.dumps({"model": model, "effort": arg("--effort"), "tools": arg("--tools"), "cwd": os.getcwd(), "files": files,
                                "articles": sorted(os.listdir("articles")) if os.path.isdir("articles") else [],
                                "new": open("new.md", encoding="utf-8").read(), "system": arg("--system-prompt", ""), "prompt": prompt, "mode": mode,
                                "env_token": bool(os.environ.get("GH_PUSH_AUTH") or os.environ.get("T"))}, ensure_ascii=False) + "\n")
    out({"type": "system", "subtype": "init", "model": model})
    if mode == "limit":
        result("Claude AI usage limit reached|%d" % int(time.time() + 3 * 3600), model, error=True)
        return 1
    if mode == "fail":
        result("뭔가 잘못됨", model, error=True)
        return 1
    block = '```보강\n{"changed": true, "notes": [{"t": "시험 줄 추가", "u": "https://example.com/a1"}, {"t": "<b>나쁜 메모</b>", "u": "x"}, {"t": "주소 없는 메모", "u": "javascript:alert(1)"}]}\n```'
    if mode in ("edit", "bad", "noblock"):
        s = open("research.html", "rb").read().decode("utf-8")
        line = '  <li>2027년 1월 시험으로 넣은 줄</li>' if mode != "bad" else '  <li>2027년 1월 <a href="https://example.com">나쁜 줄</a><script>alert(1)</script></li>'
        nl = "\r\n" if "\r\n" in s else "\n"
        i = s.find("최근 이슈</h2>")
        j = s.find("<ul>", i) + 4
        s = s[:j] + nl + line + s[j:]
        with open("research.html", "wb") as f:
            f.write(s.encode("utf-8"))
        result("한 줄을 넣었어요." if mode == "noblock" else "한 줄을 넣었어요.\n" + block, model)
        return 0
    if mode == "link":
        os.remove("research.html")
        try:
            os.symlink(os.path.abspath("new.md"), "research.html")
        except (OSError, NotImplementedError):   # 윈도에서 링크를 못 만들면 파일을 없앤 채로 둔다
            pass
        result("바꿨어요.\n" + block, model)
        return 0
    result('바꿀 것이 없어요.\n```보강\n{"changed": false, "notes": []}\n```', model)
    return 0


if __name__ == "__main__":
    sys.exit(main())
