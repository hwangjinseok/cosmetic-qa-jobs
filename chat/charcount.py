"""자기소개서 글자 수 세기. 화면(chat.js)과 같은 방식으로 센다.

공백 포함: 줄바꿈 앞의 \\r 만 빼고 모든 글자(줄바꿈도 1자)
공백 제외: 띄어쓰기, 탭, 줄바꿈 같은 공백 글자를 뺀 글자
바이트:   채용 사이트 방식. 한글과 그 밖의 ASCII가 아닌 글자 2, ASCII(띄어쓰기 포함) 1, 줄바꿈 2

작업 폴더에는 tools/count.py 로 들어가 Claude가 쓴다.
  python3 tools/count.py 파일 [--unit "공백 포함"|"공백 제외"|"바이트"] [--limit 500]
  파일 대신 - 를 주면 표준 입력을 센다.
"""
import sys

UNITS = ("공백 포함", "공백 제외", "바이트")
# 자바스크립트 정규식 \s 와 같은 글자들
SPACE = set("\t\n\v\f\r       　﻿") | {chr(c) for c in range(0x2000, 0x200B)}


def clean(text):
    return str(text or "").replace("\r", "")


def count(text, unit="공백 포함"):
    t = clean(text)
    if unit == "공백 제외":
        return sum(1 for c in t if c not in SPACE)
    if unit == "바이트":
        return sum(2 if c == "\n" else 1 if ord(c) < 128 else 2 for c in t)
    return len(t)


def counts(text):
    return {u: count(text, u) for u in UNITS}


def suffix(unit):
    return "바이트" if unit == "바이트" else "자"


def describe(text, limit=None, unit=None):
    """'공백 포함 512자 · 공백 제외 401자 · 바이트 930' 꼴. 제한이 있으면 제한과 비교한 말을 붙인다."""
    c = counts(text)
    line = "공백 포함 %d자 · 공백 제외 %d자 · 바이트 %d" % (c["공백 포함"], c["공백 제외"], c["바이트"])
    if limit:
        u = unit if unit in UNITS else "공백 포함"
        n = c[u]
        lo = -(-int(limit) * 9 // 10)
        state = "넘음" if n > limit else "90% 미만" if n < lo else "맞음"
        line += " (제한 %s %d%s, 지금 %d%s, %s)" % (u, limit, suffix(u), n, suffix(u), state)
    return line


def main(argv):
    unit, limit, path = None, None, None
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--unit" and i + 1 < len(argv):
            unit = argv[i + 1]
            i += 2
            continue
        if a == "--limit" and i + 1 < len(argv):
            try:
                limit = int(argv[i + 1])
            except ValueError:
                pass
            i += 2
            continue
        path = a
        i += 1
    if not path or path == "-":
        text = sys.stdin.buffer.read().decode("utf-8", "replace")
    else:
        with open(path, "rb") as f:
            text = f.read().decode("utf-8-sig", "replace")
    text = clean(text).strip("\n")  # 화면처럼 앞뒤 빈 줄은 세지 않는다
    if unit and unit not in UNITS:
        print("단위는 %s 중 하나" % ", ".join(UNITS))
        return 1
    out = describe(text, limit, unit)
    sys.stdout.buffer.write((out + "\n").encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
