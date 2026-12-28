"""시험용 가짜 claude. 진짜 Claude Code처럼 stream-json 을 내보내고, 작업 폴더에 ops/, out/ 파일을 쓴다.

answer.py 를 CLAUDE_BIN=이 파일 로 돌린다. 이번 질문에 든 표시로 무엇을 할지 고른다.
  [[MEM]] ops/memory.json   [[SCHED]] ops/schedule.json   [[EVAL]] 면접평가 블록   [[FILE]] out/결과.txt
  [[CHOICE]] 선택 블록   [[SLOW]] 천천히 쓰기(멈춤 시험)   [[BIGOPS]] 너무 큰 ops 파일
  [[LIMIT1]] "…|epoch"   [[LIMIT2]] "resets 3pm (Asia/Seoul)"   [[LIMIT3]] rate_limit_event   [[LIMIT4]] 한도 문구가 답처럼 옴
  [[FAIL]] 오류   [[AUTH]] 로그인 만료   [[TOKENS]] 토큰이라는 낱말이 든 다른 오류
  [[TOOLONG]] 글이 너무 길다는 오류(줄여서 다시 부르면 답함)   [[TAIL]] 긴 답을 쓴 뒤 도구를 쓰고 한마디로 끝냄
FAKE_LOG 가 있으면 부를 때마다 모델, 도구, 폴더, 시스템 프롬프트, 프롬프트를 한 줄(JSON)씩 적는다.
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))


def arg(name, default=None):
    a = sys.argv
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def out(d):
    sys.stdout.buffer.write((json.dumps(d, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.flush()


def write(path, data):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False))


def tool(name, inp, n=[0]):
    n[0] += 1
    out({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "tu%d" % n[0], "name": name, "input": inp}]}, "parent_tool_use_id": None})


def stream_text(text, slow=False):
    out({"type": "stream_event", "event": {"type": "message_start"}})
    out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "text"}}})
    step = 20
    for i in range(0, len(text), step):
        out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": text[i:i + step]}}})
        if slow:
            time.sleep(0.15)
    out({"type": "stream_event", "event": {"type": "content_block_stop"}})
    out({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}})


def result(text, model, error=False):
    out({"type": "result", "subtype": "error_during_execution" if error else "success", "is_error": error, "result": text, "num_turns": 2,
         "modelUsage": {"claude-%s-test" % model: {"inputTokens": 1}}})


def main():
    model = arg("--model", "opus")
    system = arg("--system-prompt", "")
    tools = arg("--tools", None)
    prompt = sys.stdin.buffer.read().decode("utf-8")
    if os.environ.get("FAKE_LOG"):
        with open(os.environ["FAKE_LOG"], "a", encoding="utf-8") as f:
            f.write(json.dumps({"model": model, "effort": arg("--effort"), "tools": tools, "allowed": arg("--allowedTools"), "fallback": arg("--fallback-model"),
                                "cwd": os.getcwd(), "tz": os.environ.get("TZ"), "system": system, "prompt": prompt,
                                "env_live": bool(os.environ.get("LIVE_KEY")), "env_conv": bool(os.environ.get("CONV"))}, ensure_ascii=False) + "\n")
    out({"type": "system", "subtype": "init", "model": model, "tools": (tools or "").split(",")})
    q = prompt.rsplit("# 이번 질문\n", 1)[-1] if "# 이번 질문\n" in prompt else prompt
    now = datetime.now(KST)

    if system.startswith("너는 긴 대화의 앞부분을 요약한다"):
        stream_text("가짜 요약 본문: 지원자는 코스맥스 품질보증에 지원하려 한다.")
        result("가짜 요약 본문: 지원자는 코스맥스 품질보증에 지원하려 한다.", model)
        return 0
    if system.startswith("너는 한국어 문장을 다듬는다"):
        # 걸린 문장만 고친 글. "[[POLISHBAD]]" 가 들어 있으면 숫자를 바꿔 버린다(원래 글이 남아야 한다)
        body = prompt.split("## 본문\n", 1)[-1]
        new = body.replace(" 이러한 경험을 바탕으로 품질 향상에 기여하는 인재가 되겠습니다.", " 입사하면 입고 기록의 빈칸부터 확인하겠습니다.")
        result(new.replace("11건", "40건") if "POLISHBAD" in body else new, model)
        return 0
    if "검토자다" in system:
        text = "### 기준별 판단\n| 기준 | 판단 | 이유와 인용 |\n|---|---|---|\n| 문항 의도 | 좋음 | \"품질은\" |\n\n제출해도 돼요"
        stream_text(text)
        result(text, model)
        return 0

    if "[[LIMIT1]]" in q:
        msg = "Claude AI usage limit reached|%d" % int(time.time() + 3 * 3600)
        result(msg, model, error=True)
        return 1
    if "[[LIMIT2]]" in q:
        msg = "You've hit your limit · resets 3pm (Asia/Seoul)"
        out({"type": "assistant", "message": {"content": [{"type": "text", "text": msg}]}, "error": "rate_limit"})
        result(msg, model, error=True)
        return 1
    if "[[LIMIT3]]" in q:
        out({"type": "rate_limit_event", "rate_limit_info": {"status": "rejected", "resetsAt": int(time.time() + 2 * 3600), "rateLimitType": "five_hour"}})
        result("API Error: Rate limit reached", model, error=True)
        return 1
    if "[[LIMIT4]]" in q:
        result("Claude AI usage limit reached|%d" % int(time.time() + 3600), model)
        return 0
    if "[[FAIL]]" in q:
        result("뭔가 잘못됨", model, error=True)
        return 1
    if "[[AUTH]]" in q:
        result("Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again", model, error=True)
        return 1
    if "[[TOKENS]]" in q:
        result("API Error: 400 max_tokens must be at least 1", model, error=True)
        return 1
    if "[[TOOLONG]]" in q and "글이 길어 자료와 지난 대화를 줄여 넣었다" not in prompt:
        result("Prompt is too long", model, error=True)
        return 1
    if "[[TAIL]]" in q:
        long_text = "## 평가\n\n" + "앞서 쓴 긴 답의 문장입니다. " * 60
        stream_text(long_text)
        tool("Bash", {"command": "python3 tools/count.py x"})
        stream_text("글자 수를 확인했어요.")
        result("글자 수를 확인했어요.", model)
        return 0

    out({"type": "stream_event", "event": {"type": "message_start"}})
    out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "thinking"}}})
    out({"type": "stream_event", "event": {"type": "content_block_stop"}})
    tool("Read", {"file_path": os.path.join(os.getcwd(), "chats", "목록.md")})
    if "[[MEM]]" in q:
        ops = [{"op": "add", "topic": "경험", "text": "학부 3학년 때 미생물 실험 기록 양식을 고쳐 누락을 줄였다"},
               {"op": "add", "topic": "이상한주제", "text": "주제가 이상한 기억"},
               {"op": "add", "topic": "강점", "text": "가" * 400},
               {"op": "add", "topic": "경험", "text": "학부 실험실에서 원료 입고 기록을 맡았다"},  # 이미 있는 기억
               {"op": "update", "id": "m1", "topic": "경험", "text": "학부 실험실에서 원료 입고 기록과 COA 확인을 맡았다"},
               {"op": "del", "id": "m2"},
               {"op": "update", "id": "없는/번호", "topic": "경험", "text": "잘못된 번호"},
               "문자열"] + [{"op": "add", "topic": "기타", "text": "넘치는 기억 %d" % i} for i in range(10)]
        tool("Write", {"file_path": os.path.join(os.getcwd(), "ops", "memory.json")})
        write(os.path.join("ops", "memory.json"), ops)
    if "[[SCHED]]" in q:
        tomorrow = (now + timedelta(days=1)).strftime("%Y-%m-%d")
        ops = [{"title": "면접 전날 준비", "prompt": "코스맥스 면접 예상 질문 정리", "rule": {"type": "once", "at": tomorrow + "T21:00"}},
               {"title": "아침 소식", "prompt": "화장품 업계 소식 정리", "rule": {"type": "weekly", "days": [1, 3, 9], "time": "8:00"}},
               {"title": "지난 시각", "prompt": "이미 지난 시각", "rule": {"type": "once", "at": "2020-01-01T09:00"}},
               {"title": "", "prompt": "", "rule": {"type": "daily", "time": "08:00"}}]
        tool("Write", {"file_path": os.path.join(os.getcwd(), "ops", "schedule.json")})
        write(os.path.join("ops", "schedule.json"), ops)
    if "[[BIGOPS]]" in q:
        write(os.path.join("ops", "memory.json"), json.dumps([{"op": "add", "topic": "기타", "text": "큰 파일"}]) + " " * 70000)
    if "[[FILE]]" in q:
        tool("Write", {"file_path": os.path.join(os.getcwd(), "out", "결과.txt")})
        write(os.path.join("out", "결과.txt"), "시험용 결과 파일\n")
    text = "## 평가\n\n직무 연결이 분명해요. 다만 수치가 없어요.\n\n```첨삭본 ① 제시한 방향\n품질은 마지막 검사에서 만들어지지 않는다고 생각합니다.\n```\n"
    if "[[NUM]]" in q:   # 서류와 대화에 없는 숫자가 든 첨삭본
        text = "```첨삭본\n입고 기록 양식을 고쳐 빈 칸을 47% 줄였습니다. 담당자와 번호 적는 자리를 맞췄습니다.\n```\n"
    if "[[AITELL" in q:   # AI 티가 남은 첨삭본
        text = ("## 평가\n\n직무 연결이 분명해요.\n\n```첨삭본 ① 제시한 방향\n원료 입고 기록을 맡은 첫 주에 로트 번호가 빈 칸을 11건 찾았습니다. 칸을 앞장 맨 위로 옮기고, 비어 있으면 시료를 넘기지 않기로 했습니다. "
                "이러한 경험을 바탕으로 품질 향상에 기여하는 인재가 되겠습니다.%s\n```\n\n마지막 문장은 직접 정해 보세요.\n" % (" POLISHBAD" if "[[AITELLBAD]]" in q else ""))
    if "[[NEXT]]" in q:
        text += "\n```이어서\n1. 첫 번째로 이어 물을 질문?\n2. 두 번째로 이어 물을 질문?\n3. 세 번째로 이어 물을 질문?\n```\n"
    if "[[CHOICE]]" in q:
        text += "\n```선택\n어떤 면접을 준비할까요?\n- 실무 면접\n- 인사 면접\n- 임원 면접\n- 섞어서\n```\n"
    if "[[EVAL]]" in q:
        text += "\n```면접평가\n{\"type\":\"인사 면접\",\"question\":\"지원 동기를 말해 보세요\",\"score\":4.4,\"good\":[\"결론부터 말함\"],\"fix\":[\"수치가 없음\",\"\"]}\n```\n"
    if "[[SLOW]]" in q:
        text = "천천히 쓰는 답입니다. " * 40
    stream_text(text, slow="[[SLOW]]" in q)
    result(text, model)
    return 0


if __name__ == "__main__":
    sys.exit(main())
