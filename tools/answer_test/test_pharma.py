"""제약 쪽 자료를 고르는 기준(collector/side.py, recalls.py)의 시험. 사이트에 접속하지 않는다.

  python tools/answer_test/test_pharma.py
"""
import json
import os
import sys
import unittest
from pathlib import Path

os.environ["SITE_SIDE"] = "pharma"
REPO = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO / "collector"))
import news as N  # noqa: E402
import recalls as R  # noqa: E402
import side as S  # noqa: E402

YES = ["제약회사 품질보증(QA) 신입사원 모집", "[가나제약] DI팀장 채용", "데이터 무결성 담당자", "Data Integrity 담당 신입", "품질보증팀 신입/경력 채용", "[바이넥스] QA 담당자 채용", "QA/QC 신입 및 경력 채용", "GMP 문서관리 담당자 채용", "[제약] 밸리데이션 담당자 채용",
       "원료의약품 QA 사원 모집", "Quality Assurance(QA) Specialist", "의료기기 품질보증(QA) 담당자", "의료기기 RA/QA 신입 채용", "RA/QA팀 신입 채용", "품질보증팀(QA/QC) 채용", "체외진단 의료기기 QA 담당자"]
NO = ["품질관리(QC) 신입 채용", "DI water 설비 담당", "MIDI 담당", "제약 QC 시험원 모집", "소프트웨어 QA 엔지니어", "게임 QA 테스터", "의료기기 인허가(RA) 담당자", "[가나/RA/QA팀] 의료기기 RA/QA팀 RA담당자(경력) 채용", "의료기기 (주)가나 품질보증팀(QC) 정규직 채용", "의료기기 RA 및 QA 컨설턴트", "의료기기 영업", "건강기능식품 QA 채용", "화장품 품질보증 담당", "임상시험 QA 담당자",
      "GMP 시설 설비 엔지니어", "GMP 컨설턴트 채용", "앱 서비스 QA", "비임상 GLP QA 채용"]


class Title(unittest.TestCase):
    def test_yes(self):
        for t in YES:
            self.assertTrue(S.qa_title(t), t)

    def test_no(self):
        for t in NO:
            self.assertFalse(S.qa_title(t), t)

    def test_qc_seat(self):
        for t in ("신입/경력 사원 상시 모집 (품질보증부-품질관리)", "가나제약(주) 품질보증부 품질시험담당 인재 모집", "품질보증팀-QC 신입",
                  "[메디컬]품질경영본부 RA팀 채용", "품질보증센터 RA팀 (주임-대리급) 채용", "의료기기 품질경영부 QC팀 품질검사 정규직 모집"):
            self.assertFalse(S.qa_title(t), t)
            self.assertFalse(S.keep({"title": t, "job": "QA"}, False), t)
        for t in ("신입/경력 사원 상시 모집 (품질보증부-품질보증)", "품질보증부 QC/QA 채용", "품질보증팀-QC/QA 채용", "품질보증팀 공정품질 관리 담당자", "품질경영부 QA팀 경력사원", "품질보증본부 RA/QA팀 채용", "DI팀 경력사원 채용"):
            self.assertTrue(S.qa_title(t), t)

    def test_keep(self):
        self.assertFalse(S.keep({"title": "품질관리 신입", "job": "QC"}, False))
        self.assertTrue(S.keep({"title": "품질보증(QA) 신입", "job": "QA"}, True))
        self.assertFalse(S.keep({"title": "밸리데이션 담당자 채용", "job": "QA"}, True))    # 밸리데이션 대행 회사
        self.assertTrue(S.keep({"title": "밸리데이션 담당자 채용", "job": "QA"}, False))


class Company(unittest.TestCase):
    def test_topic(self):
        self.assertTrue(S.on_topic("가나제약", "완제 의약품 제조업", ""))
        self.assertTrue(S.on_topic("가나바이오", "", "항체의약품 위탁생산"))
        self.assertFalse(S.on_topic("가나엔지니어링", "엔지니어링 서비스업", "제약 공장 밸리데이션"))
        self.assertFalse(S.on_topic("가나약국", "의약품 소매업", ""))
        self.assertFalse(S.on_topic("가나화장품", "화장품 제조업", ""))
        self.assertTrue(S.on_topic("가나메디칼", "의료용 기기 제조업", ""))
        self.assertTrue(S.on_topic("가나진단", "의료용품 및 기타 의약 관련제품 제조업", "체외진단 키트"))
        self.assertTrue(S.on_topic("가나", "전기식 진단 및 요법 기기 제조업", ""))
        self.assertTrue(S.on_topic("가나임플란트", "", ""))
        self.assertFalse(S.on_topic("가나플랜트", "산업용 기계 제조업", "의약품 포장 기계"))


class NearDup(unittest.TestCase):
    def pair(self, a, b, **kw):
        base = {"first_seen": "2026-12-28", "region": "경기 성남시", "sido": "경기", "career": "경력"}
        x = dict(base, id="saramin-1", source="사람인", company=a[0], title=a[1])
        y = dict(base, id="jobkorea-2", source="잡코리아", company=b[0], title=b[1], **kw)
        return len(S.near_dups([x, y], {"사람인": 0, "잡코리아": 1}))

    def test_same(self):
        self.assertEqual(self.pair(("가나메닥스", "(주)가나메닥스와 함께 의료기기 QA 채용공고"), ("가나메닥스", "(주)가나메닥스 의료기기QA 채용공고")), 1)
        self.assertEqual(self.pair(("가나옵틱스(유)", "가나옵틱스(유) 의료기기 QA/RA Manager 계약직 채용 공고"), ("가나옵틱스", "[외국계 의료기기/계약직] QA/RA Manager 채용")), 1)
        self.assertEqual(self.pair(("가나", "의료기기 품질보증"), ("가나", "의료기기 품질보증 (QA)")), 1)

    def test_same_posting_other_name(self):
        t = "[서울가나병원 세포연구소] GMP제조 / QC / QA 연구원 채용"
        self.assertEqual(self.pair(("서울가나병원", t), ("가나병원", t)), 0)   # 마감일을 모르면 그대로 둔다
        a = {"id": "saramin-1", "source": "사람인", "company": "서울가나병원", "title": t, "deadline": "2027-01-09", "first_seen": "2026-12-28", "sido": "서울"}
        b = dict(a, id="jobkorea-2", source="잡코리아", company="가나병원")
        self.assertEqual([(x["id"], y["id"]) for x, y in S.near_dups([b, a], {"사람인": 0, "잡코리아": 1})], [("jobkorea-2", "saramin-1")])
        self.assertEqual(S.near_dups([dict(b, deadline="2027-02-01"), a], {"사람인": 0, "잡코리아": 1}), [])

    def test_other(self):
        self.assertEqual(self.pair(("가나", "밸리데이션 담당 (QA)"), ("가나", "의료기기 QMS 담당 (QA)")), 0)
        self.assertEqual(self.pair(("가나", "오송 QA팀 채용"), ("가나", "제주본사 QA팀 채용")), 0)
        self.assertEqual(self.pair(("가나", "QA 채용"), ("다라", "QA 채용")), 0)


class Recall(unittest.TestCase):
    def test_herbal(self):
        self.assertFalse(R.herbal({"name": "가나정10mg", "company": "가나제약(주)", "reason": "안정성 시험 부적합(용출)"}))


class News(unittest.TestCase):
    """식약처 글은 의약품 글만. 부서 이름에 든 낱말로 맞추지 않는다"""
    def test_title(self):
        w = N.TITLE
        self.assertTrue(S.news_title("의약품 제조 및 품질관리에 관한 규정 일부개정고시", w))
        self.assertFalse(S.news_title("식품의약품안전처, 설 성수식품 위생점검", w))
        self.assertTrue(S.news_title("의료기기 제조 및 품질관리 기준 일부개정고시", w))
        self.assertFalse(S.news_title("화장품 안전기준 등에 관한 규정 개정고시", w))


class Listed(unittest.TestCase):
    """상장사 목록: 품질 자리가 없는 회사는 빼고, 적게 읽힌 날은 지난 목록을 그대로 둔다"""
    def run_main(self, rows, old):
        import io, tempfile
        from contextlib import redirect_stdout
        from unittest import mock
        import listed as L
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "kcia.json"
            out.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
            resp = mock.MagicMock()
            resp.__enter__.return_value.read.return_value = b""
            code = 0
            with mock.patch.object(L, "OUT", out), mock.patch.object(L.urllib.request, "urlopen", return_value=resp), \
                    mock.patch.object(L, "parse", return_value=rows), mock.patch.object(sys, "argv", ["listed.py", "--force"]), redirect_stdout(io.StringIO()):
                try:
                    L.main()
                except SystemExit as e:
                    code = e.code
            return code, json.loads(out.read_text(encoding="utf-8"))

    @staticmethod
    def rows(n, extra=()):
        return [{"회사명": x, "업종": "의약품 제조업", "종목코드": "%06d" % i, "시장구분": "코스닥", "상장일": "2020-01-02", "지역": "경기도", "주요제품": "정제"}
                for i, x in enumerate(["가나%d제약" % k for k in range(n)] + list(extra))]

    def test_no_plant(self):
        code, got = self.run_main(self.rows(80, ("롤링스톤", "셀레스트라")), [])
        names = {c["name"] for c in got}
        self.assertFalse(code)
        self.assertIn("가나1제약", names)
        self.assertFalse(names & {"롤링스톤", "셀레스트라"})

    def test_guard(self):
        old = [{"id": "l-%d" % i, "name": "옛%d" % i} for i in range(200)]
        code, got = self.run_main(self.rows(90), old)
        self.assertIn("너무 적음", str(code))
        self.assertEqual(got, old)

    def test_guard_ignores_unlisted(self):
        old = [{"id": "l-%d" % i, "name": "옛%d" % i} for i in range(100)] + [{"id": "u-%d" % i, "name": "비상장%d" % i} for i in range(150)]
        code, got = self.run_main(self.rows(90), old)
        self.assertFalse(code)


class Data(unittest.TestCase):
    def test_folder(self):
        self.assertEqual(S.DATA, REPO / "docs" / "pharma" / "data")


if __name__ == "__main__":
    unittest.main()
