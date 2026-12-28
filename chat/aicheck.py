"""글에서 AI가 쓴 티가 나는 표현을 코드로 찾는다. 찾기만 하고 고치지 않는다.

항목은 im-not-ai(github.com/epoko77-ai/im-not-ai, MIT)와 humanizer(github.com/blader/humanizer, MIT)의 분류를 참고해
한국어 자기소개서와 면접 답변에 맞게 다시 골랐다. 사람도 쓰는 표현이라 대부분 되풀이될 때만 잡는다.

작업 폴더에는 tools/ai_check.py 로 들어가 Claude가 쓴다.
  python3 tools/ai_check.py 파일 [--unit "공백 포함"|"공백 제외"|"바이트"] [--limit 500]
  파일 대신 - 를 주면 표준 입력을 본다. 글자 수도 같이 센다. ===== 줄로 나누면 글마다 따로 본다.
"""
import re
import sys

# (이름, 정규식, 몇 번부터, 고치는 법)
PATTERNS = [
    ("번역투 '~를 통해'", r"[을를] 통해|[을를] 통하여", 2, "'~로', '~해서', '~하면서'로 풀거나 한 일을 바로 쓴다"),
    ("번역투 '~에 대해'", r"에 대해|에 대하여|에 대한", 3, "'X에 대해 논의'는 'X를 논의'처럼 목적어로 바로 잇는다"),
    ("번역투 '~에 있어'", r"(?:함|하는 데|업무|관리|품질|직무|측면|분야)에 있어", 1, "'~에서', '~할 때'로 바꾼다"),
    ("번역투 '~를 바탕으로'", r"바탕으로|기반으로|토대로", 2, "'~로', '~를 보고'로 바꾸거나 무엇을 어떻게 썼는지 쓴다"),
    ("번역투 '~를 가지고 있다'", r"[을를] 가지고 있|[을를] 지니고 있", 1, "'경쟁력을 가지고 있다'는 '경쟁력이 있다'로"),
    ("이중 피동", r"되어[지진졌질집]|보여[진졌질집]|쓰여[지진졌질집]|잊혀[지진졌질집]|불려[지진졌질집]", 1, "'되어진다'는 '된다'로"),
    ("번역투 '~에 의해'", r"에 의해|에 의하여", 2, "한 사람이나 부서를 주어로 쓴다"),
    ("겹친 조사", r"에서의 |에로의 |으로의 |으로부터의 |에의 ", 2, "풀어서 동사로 쓴다"),
    ("'~할 수 있었습니다' 되풀이", r"수 있었(?:습니다|다|고|으며)", 2, "'줄일 수 있었습니다'는 '줄였습니다'로. 한 일이면 한 일로 쓴다"),
    ("'~할 수 있다' 되풀이", r"수 있(?:습니다|다|는|도록|게)", 4, "꼭 필요한 곳만 남긴다. 추측을 단정으로 바꾸지는 않는다"),
    ("'A가 아니라 B' 되풀이", r"(?:이|가|은|는|것이) 아니라|(?:이|가|것이) 아닌 ", 2, "하나만 남기고 나머지는 B만 바로 쓴다"),
    ("'단순히 A를 넘어 B'", r"단순(?:히|한)[^.!?\n]{0,30}(?:넘어|아니라|아닌|그치지)", 1, "앞부분을 빼고 B만 쓴다"),
    ("'중요한 것은 ~이다'", r"(?:중요한|필요한|핵심적인) (?:것은|점은|건)|(?:핵심|관건|본질)은 ", 2, "주어와 서술어로 바로 쓴다"),
    ("'~라는 점이다'", r"(?:다는|라는) (?:점입니다|점이다|것입니다|것이다|뜻입니다|뜻이다)|점에 있(?:습니다|다)", 2, "'~다'로 바로 끝낸다"),
    ("정리하는 말", r"결론적으로|요약하자면|정리하자면|종합하면|이를 통해|이러한 경험|이 같은 경험|이런 경험을 (?:통해|바탕)", 1, "빼거나 앞 문장에서 이어지는 구체적인 일로 바꾼다"),
    ("배웠다는 말로 닫기", r"(?:중요성|소중함|필요성|가치)[을를] (?:깨달|느꼈|느낄|배웠|배울|체감|실감|알게)|(?:값진|소중한|뜻깊은|의미 있는) 경험", 1, "그 뒤로 무엇을 다르게 했는지 쓴다"),
    ("뜻만 큰 말", r"시사하는 바|주목할 만|끊임없(?:이|는)|밑거름|초석|발판(?:으로| 삼아)|한 단계 (?:더 )?(?:성장|도약)|한층 더|시너지|남다른|매 순간", 1, "빼거나 숫자, 물건, 한 일로 바꾼다"),
    ("뻔한 포부", r"(?:발전|성장|성공|도약)에 기여|(?:꼭 |반드시 )?(?:필요한|기여하는|신뢰받는|믿음직한|핵심) 인재|최선을 다하|역량을 (?:발휘|펼치|함양|강화|쌓|키우|키워)|함께 성장", 1, "입사해서 맡을 일과 처음 할 일로 바꾼다"),
    ("회사 홍보 문구", r"(?:업계|글로벌|세계|국내)[^.!?\n]{0,12}(?:선도하는|선도 기업|이끄는|리딩)|혁신적인|차별화된|최고의 품질", 1, "그 회사만의 사실로 바꾸거나 뺀다"),
    ("회사 칭찬으로 여는 말", r"(?:비전|가치|철학|인재상|행보|미션|이념)(?:과|와|에|이|은|는)? ?(?:[가-힣]+ )?(?:공감|매료|감명|이끌려|이끌렸|깊은 인상|부합)", 1, "그 회사만의 사실 하나와 내가 한 일을 잇는다"),
    ("태도를 낱말로만 말하기", r"(?:책임감|꼼꼼함|성실함|열정|끈기|도전 ?정신)(?:과 [가-힣]+|와 [가-힣]+)?(?:을|를|으로|로)? ?(?:가지고|갖고|갖춘|갖추고|바탕|무기로|발휘)", 1, "그 태도가 보이는 일 하나로 바꾼다"),
    ("자신에게 이름 붙이기", r"(?:하는|있는|되는|갖춘|아는) (?:지원자|인재|신입사원|일원|구성원)(?:입니다|이 되|가 되|으로|로서)", 1, "입사해서 맡을 일로 바꾼다"),
    ("이야기를 잇는 상투어", r"이 과정에서|이를 계기로|이 일을 계기로|이 경험은|이를 바탕", 2, "빼거나 언제, 무엇을 했는지로 잇는다"),
    ("'~라고 생각합니다' 되풀이", r"고 (?:생각합니다|생각했습니다|믿습니다)", 3, "판단한 까닭을 쓰거나 바로 말한다"),
    ("기호", r"[→⇒▶►※✔✓]", 1, "글로 풀어 쓴다"),
    ("줄표", r"[—–]|(?<=\s)-(?=\s)", 1, "쉼표나 마침표로 나눈다"),
    ("이모지", "[\U0001F300-\U0001FAFF\u2600-\u27BF]", 1, "뺀다"),
    ("가운뎃점 나열", r"[가-힣A-Za-z]·[가-힣A-Za-z]", 3, "쉼표나 '와'로 잇는다"),
]
PATTERNS = [(n, re.compile(p), k, h) for n, p, k, h in PATTERNS]
CONN = re.compile(r"^(또한|따라서|그러므로|이에|이처럼|더불어|나아가|아울러|특히|즉|결국|무엇보다|이후|그 결과|이를)[ ,]")
TAIL_COMMA = re.compile(r"[가-힣](?:고|며|지만|면서|아서|어서|여서|해서|는데),")
QUOTE = re.compile(r"['‘][^'’\n]{1,20}['’]")
NOT_ITEM = re.compile(r"(?:고|며|서|면|만|데|니|게|도록|다|로|때|후|뒤|은|는|을|를|이|가|에|에서)$")


def sentences(text):
    """문장 목록. 3.5% 같은 소수점에서는 끊지 않는다."""
    out = []
    for line in str(text or "").replace("\r", "").split("\n"):
        for s in re.split(r"(?<=[.!?])\s+", line):
            s = s.strip()
            if len(s) > 1:
                out.append(s)
    return out


def clip(s, n=46):
    s = re.sub(r"\s+", " ", s).strip()
    return s if len(s) <= n else s[:n] + "…"


def ending(s):
    """문장 끝 네 글자. '확인했습니다'와 '기록했습니다'는 같은 끝으로 본다."""
    t = re.sub(r"[^가-힣]+$", "", s)
    return t[-4:] if len(t) >= 4 else t


def runs(keys):
    """같은 값이 이어진 구간 (시작, 길이, 값)"""
    i = 0
    while i < len(keys):
        j = i
        while j < len(keys) and keys[j] == keys[i]:
            j += 1
        yield i, j - i, keys[i]
        i = j


def triads(s):
    """'A, B, C'처럼 짧은 것 셋을 묶은 나열 개수. '하고,' 같은 이음말은 나열로 보지 않는다."""
    parts = [p.strip() for p in s.split(",")]
    if len(parts) != 3:
        return 0
    a, b = parts[0].split()[-1] if parts[0].split() else "", parts[1]
    return 1 if a and b and len(b) <= 14 and len(b.split()) <= 3 and not NOT_ITEM.search(a) and not NOT_ITEM.search(b) else 0


def check(text):
    """[{"name", "n", "where": [...], "fix"}]"""
    text = str(text or "").replace("\r", "")
    ss = sentences(text)
    found = []

    def add(name, n, where, fix):
        found.append({"name": name, "n": n, "where": [clip(w) for w in where[:3]], "fix": fix})

    for name, rx, least, fix in PATTERNS:
        hit = [(s, len(rx.findall(s))) for s in ss]
        n = sum(c for _, c in hit)
        if n >= least:
            add(name, n, [s for s, c in hit if c], fix)

    if all(any(s.startswith(w) or (" " + w) in s for s in ss) for w in ("첫째", "둘째", "셋째")):
        add("첫째, 둘째, 셋째", 3, [s for s in ss if re.search(r"(첫째|둘째|셋째)", s)], "순서가 뜻이 없으면 이어지는 글로 푼다")
    tri = [s for s in ss if triads(s)]
    if len(tri) >= 3:
        add("셋씩 묶은 나열", len(tri), tri, "꼭 필요한 것만 남긴다. 개수를 셋에 맞추지 않는다")
    for i, n, k in runs([ending(s) for s in ss]):
        if k and n >= 4:
            add("같은 문장 끝 '%s' %d번 연달아" % (k, n), n, ss[i:i + n], "두 문장을 잇거나 명사, 현재형으로 끝을 바꾼다")
    for i, n, k in runs([s.split()[0] for s in ss]):
        if n >= 3:
            add("같은 첫말 '%s' %d번 연달아" % (k, n), n, ss[i:i + n], "주어를 빼거나 문장을 잇는다")
    conn = [s for s in ss if CONN.match(s)]
    if len(conn) >= 3:
        add("문장 첫머리 이음말", len(conn), conn, "없어도 뜻이 통하면 뺀다")
    tc = TAIL_COMMA.findall(text)
    if len(tc) >= 3 and len(tc) * 1000 >= 4 * len(text):
        add("이음말 뒤 쉼표", len(tc), [s for s in ss if TAIL_COMMA.search(s)], "'~하고,'의 쉼표는 반쯤 뺀다")
    q = QUOTE.findall(text)
    if len(q) >= 4:
        add("따옴표 강조", len(q), [s for s in ss if QUOTE.search(s)], "실제로 한 말만 따옴표로 남긴다")
    if len(ss) >= 6:
        ln = [len(s) for s in ss]
        avg = sum(ln) / len(ln)
        dev = (sum((x - avg) ** 2 for x in ln) / len(ln)) ** 0.5
        if dev < avg * 0.18:
            add("문장 길이가 모두 비슷함(평균 %d자)" % round(avg), len(ss), [], "짧은 문장과 긴 문장을 섞는다. 내용은 더하지 않는다")
    return found


def describe(found):
    if not found:
        return "걸린 곳 없음"
    out = ["걸린 표현 %d가지. 후보일 뿐이라 뜻에 꼭 필요하면 남긴다." % len(found)]
    for f in found:
        out.append("- %s (%d번): %s" % (f["name"], f["n"], f["fix"]))
        out += ["    · " + w for w in f["where"]]
    return "\n".join(out)


def main(argv):
    try:
        import count as cc  # 작업 폴더에서는 tools/count.py
    except ImportError:
        import charcount as cc
    unit, limit, path, i = None, None, "-", 0
    while i < len(argv):
        if argv[i] in ("--unit", "--limit") and i + 1 < len(argv):
            if argv[i] == "--unit":
                unit = argv[i + 1]
            elif argv[i + 1].isdigit():
                limit = int(argv[i + 1])
            i += 2
            continue
        path = argv[i]
        i += 1
    if path == "-":
        text = sys.stdin.buffer.read().decode("utf-8", "replace")
    else:
        with open(path, "rb") as f:
            text = f.read().decode("utf-8-sig", "replace")
    parts = [p.strip("\n") for p in re.split(r"(?m)^=====+[ \t]*$", text.replace("\r", ""))]
    parts = [p for p in parts if p.strip()] or [""]
    out = []
    for k, p in enumerate(parts):
        if len(parts) > 1:
            out.append("[%d번째 글]" % (k + 1))
        out += [cc.describe(p, limit, unit), describe(check(p))]
    sys.stdout.buffer.write(("\n".join(out) + "\n").encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
