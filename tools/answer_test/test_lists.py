"""회사 목록 다시 받기(collector/kcia.py, gmp.py, gmp_fetch.py)의 판단 부분 시험. 사이트에 접속하지 않는다.

  python tools/answer_test/test_lists.py
"""
import os
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO / "collector"))
import gmp  # noqa: E402
import gmp_fetch as G  # noqa: E402
import kcia  # noqa: E402

OLD = [["1", "가나(주)", "경기도 화성시 가길 1", "2011.07.18.", "전 공정"],
       ["2", "(주)다라", "충북 음성군 나길 2(시험실) 충북 음성군 나길 3", "2012.01.06.", "전 공정자진취하(2018.7.19.)"]]
OLD += [[str(i), "회사%d(주)" % i, "경기도 화성시 다길 %d" % i, "2020.01.%02d." % (i % 28 + 1), "전 공정"] for i in range(3, 121)]


class GmpFetch(unittest.TestCase):
    def test_latest_seq(self):
        page = '''<li><a href="./view.do?seq=33282&srchFr=&page=1">화장품 GMP 적합업소 현황</a></li>
                  <li><a href="./view.do?seq=33283&amp;page=1"><strong>화장품 GMP
                  적합업소 현황</strong></a></li>
                  <li><a href="./view.do?seq=40000">화장품 GMP 해설서 개정</a></li>
                  <li><a href="./down.do?brd_id=plc0198&seq=99999&data_tp=A&file_seq=1">다운받기</a></li>'''
        self.assertEqual(G.latest_seq(page), 33283)
        self.assertEqual(G.latest_seq("<html>점검 중</html>"), 0)

    def test_file_links(self):
        page = '''<a href="./down.do?brd_id=plc0198&amp;seq=33283&amp;data_tp=A&amp;file_seq=1">다운받기</a>
                  <a href="./down.do?brd_id=plc0198&seq=33283&data_tp=A&file_seq=2">다운받기</a>
                  <a href="./down.do?brd_id=plc0198&seq=33283&data_tp=A&file_seq=2">미리보기</a>
                  <a href="./down.do?brd_id=plc0198&seq=11111&data_tp=A&file_seq=1">다른 글</a>
                  <a href="https://evil.example/brd/m_647/down.do?seq=33283">남의 주소</a>'''
        self.assertEqual(G.file_links(page, 33283), [G.BOARD + "down.do?brd_id=plc0198&seq=33283&data_tp=A&file_seq=1",
                                                     G.BOARD + "down.do?brd_id=plc0198&seq=33283&data_tp=A&file_seq=2"])

    def test_join(self):
        self.assertEqual(G.join(["충북 음성군 대금로 17-12", "(시험실) 충북 음성군 대금로", "17-9 1층,  2층"]), "충북 음성군 대금로 17-12(시험실) 충북 음성군 대금로 17-9 1층, 2층")
        self.assertEqual(G.join(["전 공정", "", "자진취하(2024.7.19.)"]), "전 공정 자진취하(2024.7.19.)")
        self.assertEqual(G.join([]), "")

    def test_check(self):
        new = [list(r) for r in OLD] + [["121", "(주)새회사", "경기도 화성시 새길 1", "2026.11.02.", "전 공정"]]
        self.assertEqual(G.check(new, OLD), "")
        self.assertEqual(G.check(OLD, OLD), "")
        self.assertTrue(G.check(OLD[:100], OLD))                                   # 행이 줄었음
        self.assertTrue(G.check(OLD[:50] + OLD[51:] + new[-1:], OLD))               # 번호가 빠짐
        self.assertTrue(G.check([r[:3] + ["2026년 11월"] + r[4:] if r[0] == "7" else r for r in new], OLD))
        self.assertTrue(G.check([r[:1] + [""] + r[2:] if r[0] == "7" else r for r in new], OLD))
        self.assertTrue(G.check(new + [[str(i), "가", "나", "2027.01.01.", "전 공정"] for i in range(122, 200)], OLD))
        self.assertTrue(G.check([], []))

    def test_merge(self):
        new = [list(r) for r in OLD]
        new[0][2] = "경기도 화성시  가길 1"                                 # 띄어쓰기만 다름: 지난 것 그대로
        new[1][4] = "전 공정 자진취하(2018.7.19.)"
        new[5][4] = "전 공정 자진취하(2026.10.01.)"                         # 내용이 바뀜
        new.append(["121", "(주)새회사", "경기도 화성시 새길 1", "2026.11.02.", "전 공정"])
        out, added, changed = G.merge(new, OLD)
        self.assertEqual((added, changed), (1, 1))
        self.assertEqual(out[0], OLD[0])
        self.assertEqual(out[1], OLD[1])
        self.assertEqual(out[5][4], "전 공정 자진취하(2026.10.01.)")
        self.assertEqual(out[-1][1], "(주)새회사")
        self.assertEqual(G.merge(OLD, OLD), (OLD, 0, 0))


class GmpRelay(unittest.TestCase):
    """식약처에서 바로 받지 못하면 첨삭 서버를 거쳐 받는다(GitHub 서버에서는 식약처 접속이 안 된다)"""

    def setUp(self):
        self.calls = []
        self.old = (G.read, G.relay_base, os.environ.get("GMP_RELAY_KEY"))

        def fake(req, limit, timeout):
            self.calls.append((req.full_url, req.get_header("X-relay-key"), timeout))
            if "mfds.go.kr" in req.full_url:
                raise OSError("timed out")
            return b"ok"
        G.read, G.relay_base = fake, lambda: "https://x.y.workers.dev"
        os.environ["GMP_RELAY_KEY"] = "k1"

    def tearDown(self):
        G.read, G.relay_base = self.old[0], self.old[1]
        os.environ.pop("GMP_RELAY_KEY", None)
        if self.old[2]:
            os.environ["GMP_RELAY_KEY"] = self.old[2]

    def test_fallback(self):
        self.assertEqual(G.get(G.BOARD + "list.do", "p=list"), b"ok")
        self.assertEqual(self.calls, [(G.BOARD + "list.do", None, 15), ("https://x.y.workers.dev/relay/gmp?p=list", "k1", 60)])
        with self.assertRaises(OSError):          # 넘길 값이 없으면 거치지 않는다
            G.get(G.BOARD + "other.do", "")
        del os.environ["GMP_RELAY_KEY"]
        with self.assertRaises(OSError):          # 열쇠가 없으면 거치지 않는다
            G.get(G.BOARD + "list.do", "p=list")

    def test_direct_first(self):
        G.read = lambda req, limit, timeout: b"direct"
        self.assertEqual(G.get(G.BOARD + "list.do", "p=list"), b"direct")

    def test_relay_base(self):
        base = self.old[1]()
        self.assertTrue(base == "" or (base.startswith("https://") and base.endswith(".workers.dev")))


class GmpKeep(unittest.TestCase):
    def test_keep_gone(self):
        before = [{"id": "g-1", "name": "가나", "gmp": True, "cgmp": [{"address": "x"}], "cgmp_base": "2026-06-30"},
                  {"id": "g-2", "name": "다라", "gmp": True, "cgmp": [{"address": "y"}], "cgmp_base": "2026-06-30"},
                  {"id": "g-3", "name": "마바", "gmp": True, "cgmp": [{"address": "z"}], "cgmp_base": "2026-06-30"},
                  {"id": "g-4", "name": "사아", "gmp": False}]
        rows = [["1", "가나(주)", "주소", "2011.07.18.", "전 공정"], ["2", "(주)다라", "주소", "2012.01.06.", "전 공정 자진취하(2026.10.01.)"],
                ["3", "마바(주)", "주소", "2013.01.06.", "폐업(2026.09.01.)"]]
        kept = gmp.keep_gone({"가나": {}}, before, rows)
        self.assertEqual(kept, [{"id": "g-2", "name": "다라", "gmp": False}, {"id": "g-4", "name": "사아", "gmp": False}])   # 자진취하는 남기고, 폐업은 뺀다
        self.assertEqual(before[1]["cgmp"], [{"address": "y"}])   # 받은 것은 건드리지 않는다


class Kcia(unittest.TestCase):
    def row(self, i, **kw):
        return dict({"id": "k-%d" % i, "name": "회사%d" % i, "group": "", "type": "", "business": "", "site": "서울 강남구", "hiring": "", "process": "",
                     "career_url": "", "homepage": "https://c%d.example" % i, "kcia": "정회원", "kcia_base": "2026-12-06"}, **kw)

    def test_merge(self):
        before = [self.row(1), self.row(2), self.row(3), self.row(4, kcia="")]
        out = [self.row(1, kcia_base="2027-01-02"), self.row(2, kcia_base="2027-01-02", homepage="https://new.example"), self.row(5, kcia_base="2027-01-02")]
        got, new, left = kcia.merge(out, before, "2027-01-02")
        by = {c["id"]: c for c in got}
        self.assertEqual((new, left), (1, 1))
        self.assertEqual(by["k-1"], before[0])                                  # 그대로인 곳은 날짜도 그대로
        self.assertEqual((by["k-2"]["homepage"], by["k-2"]["kcia_base"]), ("https://new.example", "2027-01-02"))
        self.assertEqual((by["k-3"]["kcia"], by["k-3"]["name"]), ("", "회사3"))   # 빠진 곳은 남기고 회원 표시만 뗀다
        self.assertEqual(by["k-4"]["kcia"], "")                                 # 전에 빠진 곳은 다시 세지 않는다
        self.assertEqual(by["k-5"]["kcia_base"], "2027-01-02")
        self.assertEqual([c["name"] for c in got], sorted(c["name"] for c in got))
        same, new, left = kcia.merge([dict(c) for c in before[:3]], before[:3], "2027-01-02")
        self.assertEqual((same, new, left), (before[:3], 0, 0))

    def test_parse(self):
        page = '''<li class="list_box"><span class="type">정회원</span><span class="company_title">(주)가나화장품</span>
                  <span class="label">주소</span><span>서울특별시 강남구 테헤란로 1</span><a href="https://gana.example" target="_blank" class="btn_company">홈페이지</a></li>
                  <li class="list_box"><span class="type">준회원</span><span class="company_title">다라코스</span><span class="label">주소</span><span>경기도 화성시 가길 2</span>
                  <a href="javascript:;" class="btn_company">홈페이지</a></li>'''
        got = kcia.parse(page)
        self.assertEqual([(r["name"], r["member"], r["homepage"]) for r in got], [("(주)가나화장품", "정회원", "https://gana.example"), ("다라코스", "준회원", "")])
        self.assertEqual(kcia.short(got[0]["address"]), "서울 강남구")


if __name__ == "__main__":
    unittest.main(verbosity=1)
