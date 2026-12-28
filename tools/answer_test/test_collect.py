"""공고 마감 시각(collector/careers.py)과 자소서 문항 자르기(collector/essays.py)의 판단 부분 시험. 사이트에 접속하지 않는다.

  python tools/answer_test/test_collect.py
"""
import json
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO / "collector"))
import careers as C  # noqa: E402
import collect as K  # noqa: E402
import essays as E  # noqa: E402


def lk(content):
    data = {"props": {"pageProps": {"__APOLLO_STATE__": {"CoverLetter:1": {"id": "1", "content": content}}}}}
    return E.lk_questions('<script id="__NEXT_DATA__" type="application/json">%s</script>' % json.dumps(data, ensure_ascii=False))


class Deadline(unittest.TestCase):
    def test_midnight_is_the_day_before(self):
        self.assertEqual(C.last_minute("2026-12-27", "00:00"), ("2026-12-26", "23:59"))
        self.assertEqual(C.last_minute("2027-01-01", "00:00"), ("2026-12-31", "23:59"))

    def test_other_times_stay(self):
        for x in (("2026-12-27", "23:59"), ("2026-12-27", "00:50"), ("2026-12-27", None), (None, None)):
            self.assertEqual(C.last_minute(*x), x)

    def test_record(self):
        rec = C.record({"key": "t"}, ({"id": "a", "name": "가나"}, False), "1", "품질 신입", "https://example.com", deadline="2026-12-27", clock="00:00")
        self.assertEqual((rec["deadline"], rec["deadline_time"], rec["deadline_time_for"]), ("2026-12-26", "23:59", "2026-12-26"))


class Question(unittest.TestCase):
    def test_limits_with_comma(self):
        q = "지원 동기와 입사 뒤 목표를 구체적으로 기술해 주십시오."
        for tail, n in ((" (최대 1,000자)", 1000), (" (최소 500자, 최대 1,000자)", 1000), (" (1,500자)", 1500), (" (최대 2,000자 이내)", 2000), (" (700자 이내)", 700), (" (~500자)", 500), (" 1,000자 이내", 1000)):
            self.assertEqual(lk("1. " + q + tail), [[q, n]], tail)

    def test_no_limit(self):
        self.assertEqual(lk("1. 본인의 강점(경험, 기술 등)을 기술해 주십시오."), [["본인의 강점(경험, 기술 등)을 기술해 주십시오.", 0]])

    def test_old_cut_rows(self):
        self.assertEqual(E.tidy("동기를 말씀해 주세요. (최대 1,", 0), ("동기를 말씀해 주세요.", 1000))
        self.assertEqual(E.tidy("동기를 말씀해 주세요. (1,", 500), ("동기를 말씀해 주세요.", 1500))
        self.assertEqual(E.tidy("동기를 말씀해 주세요. (최소 500자,", 700), ("동기를 말씀해 주세요.", 700))
        self.assertEqual(E.tidy("동기를 말씀해 주세요. (필수입력사항 최대", 600), ("동기를 말씀해 주세요.", 600))
        self.assertEqual(E.tidy("장단점을 쓰십시오 (약점은 극복 방안도 쓰십시오.", 1000), ("장단점을 쓰십시오 (약점은 극복 방안도 쓰십시오.)", 1000))

    def test_bare_numbers(self):
        for q, n, want in (("설명해주세요. (800)", 0, ("설명해주세요.", 800)), ("기술하시오. (필수입력사항 최대 600 최소 100)", 0, ("기술하시오.", 600)),
                           ("지원하는 이유 (300~", 500, ("지원하는 이유", 500)), ("성장과정 (최소 100자,", 700, ("성장과정", 700)), ("근거 제시 (최소 1,000자,)", 7000, ("근거 제시", 7000)),
                           ("한독에 지원한 동기는 무엇인가?(287)", 0, ("한독에 지원한 동기는 무엇인가?", 0)), ("지원 동기 (2023)", 0, ("지원 동기 (2023)", 0)),
                           ("계획을 작성하시오. 1237/2000", 0, ("계획을 작성하시오.", 2000)), ("사건을 기술하시기 바랍니다. (1500자 이내)(※작품 속 인물도 가능)", 0, ("사건을 기술하시기 바랍니다. (※작품 속 인물도 가능)", 1500)),
                           ("성장과정을 기재해 주세요", 15000, ("성장과정을 기재해 주세요", 0)),
                           ("목표를 2024/2025 기준으로 기술", 0, ("목표를 2024/2025 기준으로 기술", 0))):
            self.assertEqual(E.tidy(q, n), want, q)

    def test_heal_drops_titles(self):
        rows = {"a": {"items": [{"qs": [["[기술로 업무 효율화를 달성하다.]", 0], ["[신입 1] 동기를 기술해 주십시오.", 700]]}]}}
        self.assertTrue(E.heal(rows))
        self.assertEqual(rows["a"]["items"][0]["qs"], [["[신입 1] 동기를 기술해 주십시오.", 700]])
        self.assertFalse(E.heal(rows))
        self.assertEqual(lk("[기술로 업무 효율화를 달성하다.]"), [])

    def test_twice_is_same(self):
        for q in ("동기를 말씀해 주세요.", "1) 이유 2) 어려움 (경험 기반) 3) 목표", "강점(경험)을 쓰세요"):
            self.assertEqual(E.tidy(*E.tidy(q, 500)), (q, 500))

    def test_saved_rows_are_whole(self):
        d = json.loads((REPO / "docs" / "data" / "essays.json").read_text(encoding="utf-8"))
        bad = [q for c in d["companies"].values() for x in c["items"] for q in x["qs"] if list(E.tidy(*q)) != q]
        self.assertEqual(bad, [])


class OtherCompanies(unittest.TestCase):
    """직접 조사하지 않은 회사를 이름으로 찾을 때 고르는 회사와 받는 공고"""

    def test_pick(self):
        rows = [{"id": "g-1", "name": "원앤씨"}, {"id": "k-1", "name": "(주)원앤씨"}, {"id": "k-2", "name": "한국콜마"}, {"id": "s-1", "name": "사람인재", "agency": True},
                {"id": "s-2", "name": "다른곳", "not_cosmetic": True}, {"id": "k-3", "name": "뺀회사"}, {"id": "k-4", "name": "제이코스케어"}]
        got = K.other_companies(rows, {"한국콜마": 1}, {"k-3"})
        self.assertEqual([c["id"] for c in got], ["g-1", "k-4"])

    def test_same_firm(self):
        def item(corp, csn):
            return {"corp": corp, "corp_href": "/zf_user/company-info/view?csn=" + csn if csn else ""}
        seen = []

        def lookup(csn):
            seen.append(csn)
            return {"AAA": {"industry": "치약, 비누 및 기타 세제 제조업", "business": "화장품 제조"}, "BBB": {"industry": "도로 화물 운송업"}}.get(csn)
        self.assertTrue(K.same_firm(item("(주)원앤씨", "OWN"), "원앤씨", "OWN", {}, lookup))
        self.assertEqual(seen, [])                       # 번호가 같으면 다시 열어 보지 않는다
        self.assertTrue(K.same_firm(item("(주)원앤씨", "AAA"), "원앤씨", "OWN", {}, lookup))
        self.assertFalse(K.same_firm(item("원앤씨", "BBB"), "원앤씨", "OWN", {}, lookup))   # 이름만 같은 다른 업종
        self.assertFalse(K.same_firm(item("티비앤씨", "AAA"), "원앤씨", "OWN", {}, lookup))
        self.assertFalse(K.same_firm(item("원앤씨", ""), "원앤씨", "OWN", {}, lookup))
        self.assertTrue(K.same_firm(item("원앤씨", "CCC"), "원앤씨", "", {K.auto_id("CCC"): {"industry": "화장품 제조업"}}, lookup))
        self.assertNotIn("CCC", seen)


class EssayRekey(unittest.TestCase):
    """목록 번호로 모은 문항을 직접 조사한 회사 번호로 옮기기"""

    def test_move(self):
        def it(i, y):
            return {"id": i, "year": y, "half": "상반기", "qs": [["문항", 500]]}
        data = {"l-1": {"name": "(주)가나제약", "checked": "2026-12-01", "items": [it("jk-1", 2022), it("jk-2", 2021)]}, "gana": {"name": "가나", "checked": "2026-12-02", "items": [it("jk-2", 2021)]},
                "l-2": {"name": "다라약품", "checked": "2026-12-01", "items": [it("jk-3", 2023)]}, "l-3": {"name": "마바", "checked": "2026-12-01", "items": []}}
        n = E.rekey(data, [{"id": "gana", "name": "가나", "aliases": ["가나제약"]}, {"id": "dara", "name": "다라", "aliases": ["다라약품"]}])
        self.assertEqual(n, 2)
        self.assertEqual(sorted(data), ["dara", "gana", "l-3"])
        self.assertEqual([x["id"] for x in data["gana"]["items"]], ["jk-1", "jk-2"])
        self.assertEqual(data["dara"]["name"], "다라")


if __name__ == "__main__":
    unittest.main()
