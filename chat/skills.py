"""첨삭 탭 스킬 네 가지: 사실 지킴이, 소재 겹침 확인(자동), 꼬리 질문 뽑기, 공고 맞춤표(점검 메뉴).

사실 지킴이는 코드로 숫자만 견준다. 나머지는 Claude에게 줄 자료와 지시문이다.
"""
import re

import polish

NATURAL = """억지로 맞추지 않기
- 첨삭, 면접, 이력서, 점검 모두에 늘 지킨다. 읽는 사람이 자연스럽게 느끼는 것이 공고 키워드, 회사 정보, 팁, 글자 수를 채우는 것보다 먼저다.
- 경험과 요구가 이어지지 않으면 이어 붙이지 않고 없다고 한다. 비슷하지 않은 경험을 비슷하다고 쓰지 않는다.
- 개수를 채우려고 늘리지 않는다. 짚을 것이 하나면 하나만, 없으면 없다고 쓴다. 글자 수 제한은 넘기지 않되, 채우려고 빈말을 넣지 않는다."""

OVERLAP_RULE = """소재 겹침
- "같은 회사에 이미 쓴 답"이 있으면 이번 글이 같은 경험을 또 쓰는지 본다. 겹칠 때만 답 끝에 어느 문항과 무엇이 겹치는지 한 줄로 알린다. 겹치지 않으면 말하지 않는다.
- 그 경험이 이 문항에 가장 맞으면 그대로 두고, 다르게 보여 줄 부분만 알려 준다. 소재를 바꾸려고 덜 맞는 경험을 끌어오지 않는다."""

FOLLOW = """# 이번 부탁: 꼬리 질문 뽑기
아래 글을 읽은 면접관이 실제로 더 물을 문장만 고른다.
- 문장을 짧게 인용하고, 나올 질문과 왜 묻는지를 한 줄씩 쓴다. 서류와 대화에 답할 거리가 있으면 무엇으로 답하면 되는지 알려 주고, 없으면 지원자가 떠올려야 할 것을 적는다.
- 개수를 정하지 않는다. 물을 곳이 없는 문장을 억지로 고르지 않는다.
- 답변을 대신 지어내지 않고, 고친 전체 글도 쓰지 않는다."""

MATCH = """# 이번 부탁: 공고 맞춤표
이 대화에 붙은 공고의 업무, 자격, 우대를 지원자의 경험과 짝짓는다.
- 표의 열은 "공고가 요구하는 것 | 내 경험 | 맞음, 약함, 없음 | 글에 드러났는지"다. 근거가 없으면 "없음"으로 두고 비슷하지 않은 경험을 갖다 붙이지 않는다.
- 표 아래에는 글에 자연스럽게 넣을 수 있는 것만 적는다. 넣으면 어색한 것은 넣지 말라고 한다.
- 점수와 합격 가능성은 쓰지 않는다. 공고 본문도 키워드도 없으면 표를 만들지 말고 본문을 붙여 달라고 한다."""

# 영어 뒤의 숫자(ISO 13485, ICH Q10, CFR 211)는 규격 이름이라 경험이 아니다
NUMBER = re.compile(r"(?<![A-Za-z0-9.,])(?<![A-Za-z] )(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|퍼센트|건|회|번|명|개월|개|년|주|일|시간|분|점|배|종|곳|만|억)?")


# 앞으로 할 일의 때(입사 3년 안에, 1년 차)는 지난 사실이 아니라서 보지 않는다
PLAN = re.compile(r"\s*(?:안에|안으로|이내|뒤|후|차)")
WORDS = dict(zip("한 두 세 네 다섯 여섯 일곱 여덟 아홉 열".split(), range(1, 11)))
WORD_NUM = re.compile(r"(%s)\s*(?:명|번|건|개|달|시간|주|가지|곳|차례|사람|해|배)" % "|".join(WORDS))


def _norm(n):
    return n.replace(",", "")


def missing_numbers(answer, sources):
    """제출할 글에 있는데 서류, 기억, 대화, 자료 어디에도 없는 숫자 ["12건", ...]"""
    known = {_norm(n) for s in sources for n in re.findall(r"\d+(?:,\d{3})*(?:\.\d+)?", str(s or ""))}
    known |= {str(WORDS[w]) for s in sources for w in WORD_NUM.findall(str(s or ""))}
    out = []
    for _, _, body in polish.blocks(answer):
        for m in NUMBER.finditer(body):
            n, unit = _norm(m.group(1)), m.group(2) or ""
            if n in known or (len(n) < 2 and not unit) or (unit in ("년", "개월", "주", "일") and PLAN.match(body, m.end())):
                continue
            if n + unit not in out:
                out.append(n + unit)
    return out


def number_note(answer, sources):
    """답 끝에 붙일 한 줄. 걸린 숫자가 없으면 빈 글"""
    nums = missing_numbers(answer, sources)
    if not nums:
        return ""
    return "\n\n확인할 숫자: %s%s. 내 서류와 대화에서 찾지 못했어요. 맞는 숫자인지 확인해 주세요." % (", ".join(nums[:6]), " 등" if len(nums) > 6 else "")


def same_company(bank, company, question="", skip="", cap=6000):
    """같은 회사의 다른 문항에 저장해 둔 답. skip: 지금 보고 있는 글"""
    key = re.sub(r"\s|\(주\)|㈜|주식회사", "", str(company or ""))
    rows, size = [], 0
    for v in (bank or {}).values():
        if not key or not isinstance(v, dict) or re.sub(r"\s|\(주\)|㈜|주식회사", "", str(v.get("company") or "")) != key:
            continue
        q, text = str(v.get("question") or "문항 없음").strip(), str(v.get("text") or "").strip()
        if not text or text == str(skip or "").strip() or (question and q == question.strip()) or size + len(text) > cap:
            continue
        rows.append("### %s\n%s" % (q, text))
        size += len(text)
    return "\n\n".join(rows)
