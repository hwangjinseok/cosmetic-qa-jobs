"""기업조사 월간 보강(chat/research.py)과 새 자료 모으기(collector/fresh.py)의 판단 부분 시험.

  python tools/answer_test/test_research.py
"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO / "chat"))
sys.path.insert(0, str(REPO / "collector"))
import fresh as F  # noqa: E402
import research as R  # noqa: E402

DAY = "2027-01-07"
OLD = """<div class="blk">
<h2>1. 회사 개요</h2>
<table>
  <tr><td class="k">구분</td><td>화장품 ODM, R&amp;D 중심</td></tr>
</table>
</div>

<div class="blk">
<h2>2. 최근 이슈</h2>
<ul>
  <li>2026년 2월 신공장 착공</li>
  <li>2026년 1월 ERP 구축 완료</li>
</ul>
</div>

<div class="blk">
<h2>3. 준비 포인트</h2>
<div class="pts">
  <div class="pt"><p class="pt-src">2026년 공고</p><p class="pt-t">QA, QC 한 직무</p><p class="pt-d">출하승인까지</p></div>
</div>
<h3>나올 만한 질문</h3>
<div class="iqs">
  <div class="iq"><p class="iq-q">기준일탈 처리 순서는</p><dl>
    <dt>질문 의도</dt><dd>순서를 아는지</dd>
    <dt>꼬리 질문</dt><dd>재시험은요?<br>출하를 재촉하면요?</dd></dl></div>
</div>
</div>
"""


def add(line, after="<ul>\n"):
    return OLD.replace(after, after + line + "\n", 1)


class CheckHtml(unittest.TestCase):
    def ok(self, new):
        self.assertEqual(R.check_html(new, OLD, DAY), "")

    def bad(self, new, why=None):
        got = R.check_html(new, OLD, DAY)
        self.assertTrue(got, "통과하면 안 되는 글이 통과함")
        if why:
            self.assertEqual(got, why)

    def test_same_and_simple_edit(self):
        self.ok(OLD)
        self.ok(add('  <li data-u="2027-01-07">2027년 1월 코스닥 상장예비심사 통과</li>'))
        self.ok(OLD.replace("<li>2026년 2월 신공장 착공</li>", '<li data-u="2027-01-07">2026년 2월 신공장 착공, 2027년 3월 준공 목표</li>'))

    def test_new_section_and_cards(self):
        new = OLD.replace("<h2>3. 준비 포인트</h2>", '<h2>3. 품질 관련 이슈</h2>\n<ul>\n  <li data-u="2027-01-07">2027년 1월 CGMP 적합 판정</li>\n</ul>\n</div>\n\n<div class="blk">\n<h2>4. 준비 포인트</h2>')
        self.ok(new)
        self.ok(OLD.replace('<div class="pts">\n', '<div class="pts">\n  <div class="pt" data-u="2027-01-07"><p class="pt-src">2027년 1월 공시</p><p class="pt-t">대표 변경</p><p class="pt-d">각자대표 체제</p></div>\n'))

    def test_tags_and_attributes(self):
        self.bad(add("  <li>2027년 1월 <a href=\"https://example.com\">기사</a></li>"), "허용하지 않는 태그")
        self.bad(add("  <li>2027년 1월 인수<script>alert(1)</script></li>"), "허용하지 않는 태그")
        self.bad(add("  <li>2027년 1월 <b>인수</b></li>"), "허용하지 않는 태그")
        self.bad(add('  <li onclick="x()">2027년 1월 인수</li>'), "허용하지 않는 속성")
        self.bad(add('  <li style="color:red">2027년 1월 인수</li>'), "허용하지 않는 속성")
        self.bad(add('  <li class="evil">2027년 1월 인수</li>'), "class")
        self.bad(add('  <li data-u="2027-02-01">2027년 1월 인수</li>'), "data-u")
        self.bad(add('  <li data-u="어제">2027년 1월 인수</li>'), "data-u")
        self.bad(add("  <LI>2027년 1월 인수</LI>"), "허용하지 않는 태그")
        self.bad(add("  <li>2027년 1월 인수 < 합병</li>"), "태그 모양")
        self.bad(add("  <li>2027년 1월 인수 > 합병</li>"), "꺾쇠")
        self.bad(add("  <li>2027년 1월 R&D 센터 준공</li>"), "& 표기")
        self.bad(add("  <li>2027년 1월 인수"), "태그 짝")
        self.bad(add("  <li>2027년 1월 인수</li></ul>"), "태그 짝")
        self.bad(add('  <li>2027년 1월 인수<img src="x"></li>'))

    def test_structure(self):
        self.bad(OLD.replace("<h2>2. 최근 이슈</h2>", "<h2>2. 요즘 소식</h2>"), "절 제목")
        self.bad(OLD.replace("<h2>3. 준비 포인트</h2>", "<h2>3. 준비 포인트</h2>\n<h2>4. 새 절</h2>"), "절 제목")
        self.bad(OLD.replace("<h2>3. 준비 포인트</h2>", "<h2>3. 준비 포인트</h2>\n<h2>4. 최근 이슈</h2>"), "절 제목")
        card = '<div class="pt"><p class="pt-src">2026년 공고</p><p class="pt-t">QA, QC 한 직무</p><p class="pt-d">출하승인까지</p></div>'
        self.bad(OLD.replace(card, "<p>2026년 공고</p><p>QA, QC 한 직무</p><p>출하승인까지, 미생물 한도시험과 완제품 검사 포함</p>"), "지워진 내용")   # 카드를 글로 바꿈
        table = "<table>\n  <tr><td class=\"k\">구분</td><td>화장품 ODM, R&amp;D 중심</td></tr>\n</table>\n"
        self.bad(OLD.replace(table, "<p>구분은 화장품 ODM, R&amp;D 중심. 표를 없애고 글로 바꾼 것</p>\n"), "지워진 내용")
        self.bad(OLD.replace(table, ""))
        self.bad(OLD[:len(OLD) // 3])
        self.bad("")
        self.bad(OLD + "<p>가</p>" * 5000, "너무 김")

    def test_banned_words(self):
        for w in ["확인하지 못함", "기사에 따르면 인수", "출처는 코스모닝", "https://example.com 참고", "인수 → 합병", "※ 참고"]:
            self.bad(add("  <li>2027년 1월 %s</li>" % w), "금지 문구")

    def test_crlf(self):
        old = OLD.replace("\n", "\r\n")
        new = add('  <li data-u="2027-01-07">2027년 1월 상장</li>').replace("\n", "\r\n")
        self.assertEqual(R.check_html(new, old, DAY), "")


class MarkNew(unittest.TestCase):
    def test_marks_added_and_changed_lines(self):
        new = add("  <li>2027년 1월 상장예비심사 통과</li>")
        new = new.replace("<li>2026년 1월 ERP 구축 완료</li>", '<li data-u="2026-01-01">2026년 1월 ERP 구축 완료, MES 연동</li>')
        new = new.replace('<div class="pts">\n', '<div class="pts">\n  <div class="pt"><p class="pt-src">2027년 1월</p><p class="pt-t">상장</p><p class="pt-d">공모 절차</p></div>\n')
        new = new.replace('<tr><td class="k">구분</td><td>화장품 ODM, R&amp;D 중심</td></tr>', '<tr><td class="k">구분</td><td>화장품 ODM, 코스닥</td></tr>')
        out = R.mark_new(new, OLD, DAY)
        self.assertIn('<li data-u="2027-01-07">2027년 1월 상장예비심사 통과</li>', out)
        self.assertIn('<li data-u="2027-01-07">2026년 1월 ERP 구축 완료, MES 연동</li>', out)
        self.assertIn('<div class="pt" data-u="2027-01-07"><p class="pt-src">2027년 1월</p>', out)
        self.assertIn('<tr data-u="2027-01-07"><td class="k">구분</td>', out)
        self.assertIn("  <li>2026년 2월 신공장 착공</li>", out)          # 손대지 않은 줄
        self.assertEqual(out.count("data-u="), 4)
        self.assertEqual(R.check_html(out, OLD, DAY), "")
        self.assertEqual(R.mark_new(OLD, OLD, DAY), OLD)

    def test_keeps_line_endings(self):
        old = OLD.replace("\n", "\r\n")
        new = add("  <li>2027년 1월 상장</li>").replace("\n", "\r\n")
        out = R.mark_new(new, old, DAY)
        self.assertEqual(out.count("\r\n"), new.count("\r\n"))
        self.assertNotIn("\r\r", out)
        self.assertIn('<li data-u="2027-01-07">2027년 1월 상장</li>', out)


class Notes(unittest.TestCase):
    def test_reads_last_block(self):
        text = '먼저 쓴 것\n```보강\n{"changed": false, "notes": []}\n```\n고쳤어요.\n```보강\n{"changed": true, "notes": [{"t": "대표이사  변경", "u": "https://dart.fss.or.kr/x?a=1"}, {"t": "주소 없음"}]}\n```'
        changed, notes = R.read_notes(text)
        self.assertTrue(changed)
        self.assertEqual(notes, [{"t": "대표이사 변경", "u": "https://dart.fss.or.kr/x?a=1"}, {"t": "주소 없음"}])

    def test_filters_bad_notes(self):
        text = '```보강\n' + json.dumps({"changed": True, "notes": [{"t": "<b>굵게</b>", "u": "https://a.com/1"}, {"t": "스크립트", "u": "javascript:alert(1)"}, {"t": "가" * 80, "u": 'https://a.com/"x'},
                                                                 "문자열", {"t": ""}, {"t": "같은 것"}, {"t": "같은 것"}] + [{"t": "메모 %d" % i} for i in range(20)]}, ensure_ascii=False) + "\n```"
        changed, notes = R.read_notes(text)
        self.assertEqual(notes[0], {"t": "스크립트"})
        self.assertEqual(notes[1], {"t": "가" * 40})
        self.assertEqual(notes[2], {"t": "같은 것"})
        self.assertEqual(len(notes), 8)
        self.assertTrue(all("<" not in n["t"] for n in notes))

    def test_missing_or_broken(self):
        self.assertIsNone(R.read_notes("블록이 없는 답"))
        self.assertIsNone(R.read_notes("```보강\n{깨진 것\n```"))
        self.assertIsNone(R.read_notes("```보강\n[1, 2]\n```"))
        self.assertEqual(R.read_notes('```보강\n{"changed": false}\n```'), (False, []))


class Targets(unittest.TestCase):
    RIDS = {"a": "a", "b": "b", "c": "c", "d": "d-old", "e": "e"}
    FRESH = {"a": [{"k": "news"}], "b": [{"k": "post"}], "c": [{"k": "recall"}, {"k": "news"}], "x": [{"k": "news"}]}

    def test_news_and_recall_trigger_posts_do_not(self):
        got = R.targets(DAY, self.FRESH, self.RIDS, {}, set())
        self.assertEqual([t["id"] for t in got], ["c", "a"])           # 자료가 많은 곳부터. b 는 공고뿐, x 는 조사 글이 없음
        self.assertTrue(all(not t["web"] for t in got))

    def test_favorites(self):
        upds = {"e": {"d": "2027-01-01"}, "d-old": {"d": "2026-12-01"}}
        got = R.targets(DAY, self.FRESH, self.RIDS, upds, {"a", "b", "d", "e", "zzz"})
        self.assertEqual([(t["id"], t["rid"], t["web"]) for t in got], [("a", "a", True), ("c", "c", False), ("b", "b", True), ("d", "d-old", True)])
        # e 는 엿새 전에 살펴봐서 건너뛴다. 새 자료가 생기면 다시 대상이 된다
        got = R.targets(DAY, dict(self.FRESH, e=[{"k": "news"}]), self.RIDS, upds, {"e"})
        self.assertIn("e", [t["id"] for t in got])

    def test_forced(self):
        got = R.targets(DAY, self.FRESH, self.RIDS, {}, {"a"}, ["d-old", "b", "nope", "b"])
        self.assertEqual([(t["id"], t["rid"], t["web"]) for t in got], [("d", "d-old", True), ("b", "b", True)])


class Due(unittest.TestCase):
    def test_schedule(self):
        d = R.due
        self.assertTrue(d("schedule", "2027-01-07", {}))                                   # 첫 목요일
        self.assertTrue(d("schedule", "2027-01-07", {"month": "2026-12", "left": 0}))
        self.assertFalse(d("schedule", "2027-01-07", {"month": "2027-01", "left": 0, "at": "2027-01-07T13:40:00+09:00"}))   # 2시간 뒤 한 번 더 불렸을 때
        self.assertFalse(d("schedule", "2027-01-07", {"month": "2027-01", "left": 3, "at": "2027-01-07T13:40:00+09:00"}))   # 같은 날에는 이어 하지 않는다
        self.assertTrue(d("schedule", "2027-01-14", {"month": "2027-01", "left": 3, "at": "2027-01-07T13:40:00+09:00"}))    # 남은 곳은 다음 목요일
        self.assertFalse(d("schedule", "2027-01-14", {"month": "2027-01", "left": 0, "at": "2027-01-07T13:40:00+09:00"}))
        self.assertFalse(d("schedule", "2027-01-14", {}))                                  # 둘째 목요일에 처음 돌지는 않는다
        self.assertFalse(d("schedule", "2027-01-14", {"month": "2026-12", "left": 4}))
        self.assertFalse(d("schedule", "2027-01-06", {}))                                  # 수요일
        self.assertTrue(d("schedule", "2027-02-04", {"month": "2027-01", "left": 0}))
        self.assertFalse(d("schedule", "2027-01-07", {"month": "2027-01", "left": 3, "day": "2027-01-07"}))    # 살펴본 날은 day 에 적는다
        self.assertTrue(d("schedule", "2027-01-14", {"month": "2027-01", "left": 3, "day": "2027-01-07"}))

    def test_manual(self):
        self.assertTrue(R.due("push", "2027-01-20", {"month": "2027-01", "left": 0}))
        self.assertTrue(R.due("workflow_dispatch", "2027-01-20", {}))


class Fresh(unittest.TestCase):
    def test_is_new(self):
        n = F.is_new
        self.assertTrue(n("2026-12-18", "u", "2026-12-17", None))
        self.assertFalse(n("2026-12-17", "u", "2026-12-17", None))
        self.assertFalse(n("", "u", "2026-12-17", None))
        self.assertFalse(n(None, "u", "2026-12-17", None))
        upd = {"d": "2026-12-21", "u": ["seen"]}
        self.assertFalse(n("2026-12-20", "u", "2026-12-17", upd))
        self.assertFalse(n("2026-12-21", "seen", "2026-12-17", upd))
        self.assertTrue(n("2026-12-21", "later", "2026-12-17", upd))        # 살펴본 날 뒤늦게 들어온 것
        self.assertTrue(n("2026-12-22T09:00:00+09:00", "u", "2026-12-17", upd))
        self.assertTrue(n("2026-12-18", "u", "2026-12-17", {"d": "깨짐"}))

    def test_build(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)

            def put(name, v):
                (d / name).write_text(json.dumps(v, ensure_ascii=False), encoding="utf-8")
            put("companies.json", [{"id": "main", "name": "가나화장품", "aliases": ["가나코스"]}, {"id": "solo", "name": "다라"}])
            put("companies_auto.json", [{"id": "s-1", "name": "(주)가나화장품"}, {"id": "s-2", "name": "마바"}])
            put("research.json", {"s-1": "2026-12-17", "solo": "2026-12-17", "s-2": "2026-12-17"})
            put("research_upd.json", {"solo": {"d": "2026-12-21", "u": ["https://n/seen"]}})
            put("company_news.json", {"items": [
                {"id": "s-1", "co": "가나화장품", "c": "실적", "t": "새 소식", "u": "https://n/1", "d": "2026-12-19", "s": "코스모닝"},
                {"id": "main", "co": "가나화장품", "c": "실적", "t": "옛 소식", "u": "https://n/0", "d": "2026-12-10", "s": "코스모닝"},
                {"id": "solo", "co": "다라", "c": "채용", "t": "이미 본 것", "u": "https://n/seen", "d": "2026-12-21", "s": "장업신문"},
                {"id": "solo", "co": "다라", "c": "채용", "t": "같은 날 나중 것", "u": "https://n/late", "d": "2026-12-21", "s": "장업신문"},
                {"id": "none", "co": "없는 회사", "c": "실적", "t": "조사 글 없는 회사", "u": "https://n/9", "d": "2026-12-20", "s": "CMN"}]})
            put("recalls.json", {"items": [{"company": "가나코스(주)", "maker": "", "product": "시험크림", "reason": "미생물 한도 초과", "kind": "회수", "start": "2026-12-20", "sn": "S1"},
                                           {"company": "다른 회사", "maker": "주식회사 마바", "product": "시험로션", "reason": "", "kind": "회수", "start": "2026-12-18", "sn": "S2"}]})
            put("postings.json", [{"id": "p1", "company_id": "s-2", "title": "품질관리 신입", "job": "QC", "status": "open", "first_seen": "2026-12-19T10:00:00+09:00", "url": "https://p/1", "source": "사람인"},
                                  {"id": "p2", "company_id": "s-2", "title": "마감된 공고", "job": "QC", "status": "closed", "first_seen": "2026-12-19T10:00:00+09:00", "url": "https://p/2"},
                                  {"id": "p3", "company_id": "s-2", "title": "마감일 지난 공고", "job": "QC", "status": "open", "deadline": "2026-12-20", "first_seen": "2026-12-19T10:00:00+09:00", "url": "https://p/3"},
                                  {"id": "p4", "company_id": "s-2", "title": "겹치는 공고", "job": "QC", "status": "open", "dup": "p1", "first_seen": "2026-12-19T10:00:00+09:00", "url": "https://p/4"}])
            put("essays.json", {"companies": {"solo": {"name": "다라", "items": [
                {"id": "lk-1", "src": "링커리어", "url": "https://e/1", "year": 2026, "half": "하반기", "kind": "신입", "job": "품질관리", "qs": [["지원동기", 500], ["강점", 500]], "seen": "2026-12-22"},
                {"id": "lk-2", "src": "링커리어", "url": "https://e/2", "year": 2025, "half": "하반기", "kind": "신입", "job": "품질관리", "qs": [["지원동기", 500]]}]}}})
            old, F.DATA = F.DATA, d
            try:
                got = F.build("2026-12-22")["companies"]
            finally:
                F.DATA = old
        self.assertEqual(sorted(got), ["main", "s-2", "solo"])
        self.assertEqual([(x["k"], x["t"]) for x in got["main"]], [("recall", "시험크림 (미생물 한도 초과)"), ("news", "새 소식")])   # 합쳐진 번호의 조사 글, 다른 이름으로 온 회수
        self.assertTrue(got["main"][0]["u"].endswith("recallSn=S1"))
        self.assertEqual([(x["k"], x["t"]) for x in got["s-2"]], [("post", "품질관리 신입"), ("recall", "시험로션")])
        self.assertEqual([(x["k"], x["t"]) for x in got["solo"]], [("essay", "2026 하반기 신입 품질관리 문항 2개"), ("news", "같은 날 나중 것")])
        self.assertEqual(got["s-2"][0]["d"], "2026-12-19")

    def test_same_list_as_answer(self):
        """사이트 회사 번호를 고르는 방식이 첨삭 실행기와 같아야 한다(실제 자료로)."""
        import answer as A
        out_a, alias_a = A.company_list()
        out_f, alias_f = F.company_list()
        self.assertEqual(alias_a, alias_f)
        self.assertEqual(sorted(out_a), sorted(out_f))


class ChatContext(unittest.TestCase):
    """첨삭 탭이 Claude 에게 주는 회사 자료에 조사한 날, 보강한 날, 새 소식이 들어가는지"""

    def setUp(self):
        import answer as A
        self.A, self.tmp = A, tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)

        def put(name, v):
            (d / name).write_text(json.dumps(v, ensure_ascii=False), encoding="utf-8")
        put("companies.json", [{"id": "main", "name": "가나화장품"}, {"id": "plain", "name": "다라"}])
        put("companies_auto.json", [{"id": "s-1", "name": "(주)가나화장품"}])
        put("research.json", {"s-1": "2026-12-17", "plain": "2026-12-17"})
        put("research_upd.json", {"s-1": {"d": "2027-01-07", "e": "2027-01-07", "n": [{"t": "대표 변경"}]}, "plain": {"d": "2027-01-07"}})
        put("fresh.json", {"at": "x", "companies": {"main": [
            {"k": "news", "c": "실적", "d": "2027-01-09", "t": "가나화장품 4분기 실적", "u": "https://n.example/1", "s": "코스모닝"},
            {"k": "recall", "d": "2027-01-08", "t": "시험크림 (미생물 한도 초과)", "u": "https://r.example/1", "s": "식약처"},
            {"k": "post", "d": "2027-01-08", "t": "품질관리 신입"}, {"k": "essay", "d": "2027-01-08", "t": ""}, "깨진 줄"]}})
        (d / "company").mkdir()
        for rid in ("s-1", "plain"):
            (d / "company" / (rid + ".html")).write_text(OLD, encoding="utf-8")
        self.old, A.DATA = A.DATA, d

    def tearDown(self):
        self.A.DATA = self.old
        self.tmp.cleanup()

    def test_dates_and_fresh(self):
        A = self.A
        text = A.company_context("main")
        self.assertIn("기업조사 (2026-12-17 조사, 2027-01-07 보강)\n", text)
        self.assertIn(A.FRESH_HEAD + "\n- 2027-01-09 [실적] 가나화장품 4분기 실적 (코스모닝) https://n.example/1\n- 2027-01-08 [회수 공표] 시험크림 (미생물 한도 초과) (식약처) https://r.example/1\n"
                      "- 2027-01-08 [품질 공고] 품질관리 신입", text)
        self.assertEqual(len(A.fresh_lines("main")), 3)              # 제목 없는 줄과 깨진 줄은 뺀다
        self.assertEqual(A.fresh_lines("s-1"), A.fresh_lines("main"))   # 합쳐진 번호로 물어도 같다
        self.assertEqual(len(A.fresh_lines("main", limit=1)), 1)
        text = A.company_context("plain")
        self.assertIn("기업조사 (2026-12-17 조사)\n", text)          # 살펴보기만 한 곳은 보강한 날이 없다
        self.assertNotIn(A.FRESH_HEAD, text)
        self.assertEqual(A.research_dates(Path("x/s-1.html")), ("2026-12-17", "2027-01-07"))
        self.assertEqual(A.research_dates(Path("x/none.html")), ("", ""))


if __name__ == "__main__":
    unittest.main(verbosity=1)
