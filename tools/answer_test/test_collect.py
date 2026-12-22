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

    def test_twice_is_same(self):
        for q in ("동기를 말씀해 주세요.", "1) 이유 2) 어려움 (경험 기반) 3) 목표", "강점(경험)을 쓰세요"):
            self.assertEqual(E.tidy(*E.tidy(q, 500)), (q, 500))

    def test_saved_rows_are_whole(self):
        d = json.loads((REPO / "docs" / "data" / "essays.json").read_text(encoding="utf-8"))
        bad = [q for c in d["companies"].values() for x in c["items"] for q in x["qs"] if list(E.tidy(*q)) != q]
        self.assertEqual(bad, [])


if __name__ == "__main__":
    unittest.main()
