"""chat/chatlib.py, chat/charcount.py 단위 시험.  python tools/answer_test/test_chatlib.py"""
import os
import sys
import json
import unittest
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "chat"))
import charcount  # noqa: E402
import aicheck  # noqa: E402
import skills  # noqa: E402
import polish  # noqa: E402
import chatlib as L  # noqa: E402

KST = L.KST
UTC = timezone.utc


def kst(y, mo, d, h=0, mi=0):
    return datetime(y, mo, d, h, mi, tzinfo=KST)


class Count(unittest.TestCase):
    def test_units(self):
        t = "품질 QA\n좋아요!"
        self.assertEqual(charcount.count(t, "공백 포함"), 10)
        self.assertEqual(charcount.count(t, "공백 제외"), 8)
        # 품질(4) + 공백(1) + QA(2) + 줄바꿈(2) + 좋아요(6) + !(1)
        self.assertEqual(charcount.count(t, "바이트"), 16)

    def test_crlf_and_js_spaces(self):
        self.assertEqual(charcount.count("가\r\n나", "공백 포함"), 3)
        self.assertEqual(charcount.count("가\r\n나", "바이트"), 6)
        self.assertEqual(charcount.count("가　나 다﻿", "공백 제외"), 3)

    def test_describe(self):
        self.assertIn("맞음", charcount.describe("가" * 95, 100, "공백 포함"))
        self.assertIn("넘음", charcount.describe("가" * 101, 100))
        self.assertIn("90% 미만", charcount.describe("가" * 10, 100, "바이트"))

    def test_cli(self):
        import subprocess
        p = os.path.join(HERE, "..", "..", "chat", "charcount.py")
        r = subprocess.run([sys.executable, p, "-", "--unit", "바이트", "--limit", "10"], input="가나다 ab".encode("utf-8"), capture_output=True)
        out = r.stdout.decode("utf-8")
        self.assertIn("바이트 9", out)
        self.assertIn("제한 바이트 10바이트", out)


class Limit(unittest.TestCase):
    now = kst(2026, 12, 17, 10, 30).astimezone(UTC)  # 목요일

    def test_epoch(self):
        hit, at = L.limit_info(["Claude AI usage limit reached|%d" % int(self.now.timestamp() + 7200)], now=self.now)
        self.assertTrue(hit)
        self.assertEqual(L.parse_iso(at), self.now + timedelta(hours=2))

    def test_epoch_ms(self):
        d = L.parse_reset("limit reached|%d" % int((self.now.timestamp() + 60) * 1000), self.now)
        self.assertEqual(d, self.now + timedelta(seconds=60))

    def test_pm_with_zone(self):
        hit, at = L.limit_info(["You've hit your limit · resets 3pm (Asia/Seoul)"], now=self.now)
        self.assertTrue(hit)
        self.assertEqual(L.parse_iso(at), kst(2026, 12, 17, 15))

    def test_past_time_rolls_to_tomorrow(self):
        d = L.parse_reset("5-hour limit reached ∙ resets 9am", self.now)
        self.assertEqual(d, kst(2026, 12, 18, 9))

    def test_utc_zone(self):
        d = L.parse_reset("Your limit will reset at 2am (UTC).", self.now)  # 지금은 UTC 01:30
        self.assertEqual(d, datetime(2026, 12, 17, 2, 0, tzinfo=UTC))
        d = L.parse_reset("Your limit will reset at 1am (UTC).", self.now)
        self.assertEqual(d, datetime(2026, 12, 18, 1, 0, tzinfo=UTC))

    def test_minutes_and_24h(self):
        self.assertEqual(L.parse_reset("resets 3:30pm", self.now), kst(2026, 12, 17, 15, 30))
        self.assertEqual(L.parse_reset("limit resets at 23:15", self.now), kst(2026, 12, 17, 23, 15))

    def test_weekday_and_date(self):
        self.assertEqual(L.parse_reset("Weekly limit reached ∙ resets Thu 11am", self.now), kst(2026, 12, 17, 11))  # 오늘(목) 10:30
        self.assertEqual(L.parse_reset("Weekly limit reached ∙ resets Thu 10am", self.now), kst(2026, 12, 24, 10))
        self.assertEqual(L.parse_reset("Weekly limit reached ∙ resets Mon 9am", self.now), kst(2026, 12, 21, 9))
        self.assertEqual(L.parse_reset("Opus weekly limit reached ∙ resets Dec 20, 10am", self.now), kst(2026, 12, 20, 10))
        self.assertEqual(L.parse_reset("resets Jan 2 at 1:05am (Asia/Seoul)", self.now), kst(2027, 1, 2, 1, 5))

    def test_relative(self):
        self.assertEqual(L.parse_reset("limit reached, resets in 2h 30m", self.now), self.now + timedelta(hours=2, minutes=30))

    def test_unknown_time(self):
        hit, at = L.limit_info(["Claude usage limit reached."], now=self.now)
        self.assertTrue(hit)
        self.assertIsNone(at)
        self.assertIsNone(L.parse_reset("resets 18", self.now))

    def test_event_reset_and_sanity(self):
        hit, at = L.limit_info(["API Error"], resets=[self.now.timestamp() + 600], rejected=True, now=self.now)
        self.assertTrue(hit)
        self.assertEqual(L.parse_iso(at), self.now + timedelta(seconds=600))
        hit, at = L.limit_info(["usage limit reached|100"], now=self.now)  # 말이 안 되는 시각은 버린다
        self.assertTrue(hit)
        self.assertIsNone(at)

    def test_not_limit(self):
        self.assertEqual(L.limit_info(["Prompt is too long", "auth failed"], now=self.now), (False, None))
        self.assertFalse(L.is_limit_text("글자 수 제한 500자"))


class Memory(unittest.TestCase):
    def test_validate(self):
        raw = [{"op": "add", "topic": "경험", "text": "  실험 기록\n양식을 고쳤다 "}, {"op": "add", "topic": "모름", "text": "x"},
               {"op": "add", "text": "가" * 400}, {"op": "update", "id": "a/b", "text": "x"}, {"op": "del", "id": "m2"},
               {"op": "nope", "text": "x"}, "문자열", {"op": "add", "text": ""}] + [{"text": "n%d" % i} for i in range(10)]
        ops = L.validate_memory_ops(raw, allow_del=True)
        self.assertEqual(ops[0], {"op": "add", "topic": "경험", "text": "실험 기록 양식을 고쳤다"})
        self.assertEqual(ops[1]["topic"], "기타")
        self.assertEqual(len(ops[2]["text"]), 300)
        self.assertIn({"op": "del", "id": "m2"}, ops)
        self.assertLessEqual(len(ops), 10)
        self.assertNotIn("del", [o["op"] for o in L.validate_memory_ops(raw, allow_del=False)])
        self.assertEqual(L.validate_memory_ops({"ops": [{"text": "a"}]}), [{"op": "add", "topic": "기타", "text": "a"}])
        self.assertEqual(L.validate_memory_ops("x"), [])
        self.assertEqual(L.validate_memory_ops(None), [])

    def test_apply(self):
        mem = {"m1": {"topic": "경험", "text": "원료 입고 기록", "at": "a"}, "m2": {"topic": "취향", "text": "짧은 답 선호", "at": "a"}}
        ids = iter(["n1", "n2", "n3"])
        ops = [{"op": "add", "topic": "강점", "text": "꼼꼼함"}, {"op": "add", "topic": "경험", "text": "원료  입고 기록"},
               {"op": "update", "id": "m1", "topic": "경험", "text": "원료 입고와 COA 확인"}, {"op": "del", "id": "m2"},
               {"op": "del", "id": "없음"}, {"op": "update", "id": "zz", "topic": "기타", "text": "새로 들어감"}]
        new, shown = L.apply_memory_ops(mem, ops, "conv1", "T", "T", make_id=lambda: next(ids))
        self.assertEqual(new["n1"], {"topic": "강점", "text": "꼼꼼함", "src": {"conv": "conv1", "at": "T"}, "at": "T", "u": "T"})
        self.assertEqual(new["m1"]["text"], "원료 입고와 COA 확인")
        self.assertEqual(new["m1"]["at"], "a")
        self.assertNotIn("m2", new)
        self.assertEqual([s["op"] for s in shown], ["add", "update", "del", "add"])
        self.assertEqual(shown[2]["text"], "짧은 답 선호")
        self.assertEqual(new["n2"]["text"], "새로 들어감")
        self.assertEqual(mem["m1"]["text"], "원료 입고 기록")  # 원본은 그대로

    def test_forget_and_list(self):
        self.assertTrue(L.allows_forget("그건 잊어 줘"))
        self.assertTrue(L.allows_forget("기억에서 빼 줘"))
        self.assertFalse(L.allows_forget("첨삭해 줘"))
        text = L.memory_list({"b": {"topic": "취향", "text": "짧게"}, "a": {"topic": "경험", "text": "실험"}, "x": "bad"})
        self.assertEqual(text.splitlines(), ["- [a] 경험: 실험", "- [b] 취향: 짧게"])


class Schedule(unittest.TestCase):
    now = kst(2026, 12, 17, 10, 30).astimezone(UTC)

    def test_gate(self):
        for t in ["예약해 줘", "매일 아침 8시에 소식 알려 줘", "내일 오전 9시에 알려 줘", "아침마다 정리", "매주 월요일 브리핑"]:
            self.assertTrue(L.wants_schedule(t), t)
        for t in ["이 자소서 첨삭해 줘", "알려 줘", "내일 면접인데 떨려", "", None]:
            self.assertFalse(L.wants_schedule(t), t)

    def test_validate(self):
        raw = [{"title": "  전날 준비 ", "prompt": "면접 준비", "rule": {"type": "once", "at": "2026-12-22 21:00"}},
               {"prompt": "주간\n소식", "rule": {"type": "weekly", "days": [3, 1, 9, "2", 1], "time": "8:00"}},
               {"prompt": "지난 시각", "rule": {"type": "once", "at": "2026-12-01T09:00"}},
               {"prompt": "", "rule": {"type": "daily", "time": "08:00"}},
               {"prompt": "시각 오류", "rule": {"type": "daily", "time": "25:00"}}]
        ops = L.validate_schedule_ops(raw, self.now)
        self.assertEqual(ops[0], {"title": "전날 준비", "prompt": "면접 준비", "rule": {"type": "once", "at": "2026-12-22T21:00"}})
        self.assertEqual(ops[1], {"title": "주간", "prompt": "주간\n소식", "rule": {"type": "weekly", "days": [1, 2, 3], "time": "08:00"}})
        self.assertEqual(len(ops), 2)

    def test_rule_text_and_next(self):
        self.assertEqual(L.rule_text({"type": "once", "at": "2026-12-23T21:00"}), "12월 23일(수) 21:00")
        self.assertEqual(L.rule_text({"type": "daily", "time": "08:00"}), "매일 08:00")
        self.assertEqual(L.rule_text({"type": "weekly", "days": [1, 3], "time": "07:30"}), "매주 월·수 07:30")
        self.assertEqual(L.rule_text({"type": "weekly", "days": [1, 2, 3, 4, 5], "time": "07:30"}), "평일 07:30")
        self.assertEqual(L.next_run({"type": "daily", "time": "08:00"}, self.now), "2026-12-17T23:00:00.000Z")  # 18일 08시 KST
        self.assertEqual(L.next_run({"type": "daily", "time": "11:00"}, self.now), "2026-12-17T02:00:00.000Z")
        self.assertEqual(L.next_run({"type": "weekly", "days": [1], "time": "08:00"}, self.now), "2026-12-20T23:00:00.000Z")
        self.assertEqual(L.next_run({"type": "once", "at": "2026-12-23T21:00"}, self.now), "2026-12-23T12:00:00.000Z")
        self.assertIsNone(L.next_run({"type": "once", "at": "2026-12-23T21:00"}, self.now, last="x"))
        it = L.sched_item({"title": "t", "prompt": "p", "rule": {"type": "daily", "time": "08:00"}}, "c1", self.now)
        self.assertEqual((it["model"], it["effort"], it["enabled"], it["src"]), ("opus", "high", True, {"conv": "c1"}))


class Eval(unittest.TestCase):
    def test_extract(self):
        text = "평가 내용\n\n```면접평가\n{\"type\":\"인사 면접\",\"question\":\"지원 동기\",\"score\":4.6,\"good\":[\"결론 먼저\",\"\"],\"fix\":\"수치\"}\n```\n"
        clean, ev = L.extract_eval(text)
        self.assertEqual(clean, "평가 내용")
        self.assertEqual(ev, {"type": "인사 면접", "question": "지원 동기", "score": 5, "good": ["결론 먼저"], "fix": ["수치"]})

    def test_bad_and_unclosed(self):
        clean, ev = L.extract_eval("답\n```면접평가\n이건 JSON 아님\n```")
        self.assertEqual((clean, ev), ("답", None))
        clean, ev = L.extract_eval("답\n```면접평가\n{\"score\": 0, \"type\": \"x\"")
        self.assertEqual(clean, "답")
        clean, ev = L.extract_eval("답\n```면접평가\n{\"score\": 0}\n```")
        self.assertEqual(ev["score"], 1)
        self.assertEqual(L.extract_eval("그냥 답"), ("그냥 답", None))

    def test_answer_and_rate(self):
        self.assertEqual(L.answer_of("면접 답변 평가해 줘\n\n질문: 왜?\n내 답변: 저는 품질을…"), "저는 품질을…")
        self.assertEqual(L.answer_of("저는 꼼꼼합니다"), "저는 꼼꼼합니다")
        self.assertEqual(L.voice_rate({"secs": 90, "chars": 450}), (90, 300))
        self.assertEqual(L.voice_rate({"secs": 0, "chars": 10}), (None, None))
        self.assertEqual(L.voice_rate(None), (None, None))


class Choice(unittest.TestCase):
    def test_interview_type(self):
        q = "```선택\n어떤 면접을 준비할까요?\n- 실무 면접\n- 인사 면접\n- 임원 면접\n- 섞어서\n```"
        msgs = [{"role": "user", "text": "모의 면접 해 줘"}, {"role": "assistant", "text": "좋아요.\n" + q}, {"role": "user", "text": "인사 면접"}]
        self.assertEqual(L.interview_type_state(msgs), (True, "인사 면접"))
        self.assertEqual(L.interview_type_state(msgs[:2]), (True, None))
        self.assertEqual(L.interview_type_state(msgs[:1]), (False, None))
        other = [{"role": "assistant", "text": "```선택\n어느 쪽?\n- 경험\n- 역량\n```"}, {"role": "user", "text": "경험"}]
        self.assertEqual(L.interview_type_state(other), (False, None))
        self.assertEqual(L.choice_blocks(q)[0][0], "어떤 면접을 준비할까요?")


class Grill(unittest.TestCase):
    ASK = "좋아요\n```질문\n1. 무엇을 했나요?\n```"

    def test_state(self):
        u, a = (lambda t, **k: dict({"role": "user", "text": t}, **k)), (lambda t: {"role": "assistant", "text": t})
        self.assertIsNone(L.grill_state([]))
        self.assertIsNone(L.grill_state([u("첨삭해 줘")]))
        self.assertEqual(L.grill_state([u("소재 찾기", grill=True)]), "start")
        self.assertEqual(L.grill_state([u("소재", grill=True), a(self.ASK), u("답")]), 1)
        self.assertEqual(L.grill_state([u("소재"), a(self.ASK), u("답"), a(self.ASK), u("답2")]), 2)
        self.assertIsNone(L.grill_state([u("소재", grill=True), a(self.ASK), u("답"), a("정리했어요"), u("이대로 써 줘")]))


class Next(unittest.TestCase):
    def test_extract(self):
        t, q = L.extract_next("본문이에요.\n\n```이어서\n1. 남은 2건은 왜 안 없어졌을까?\n2) **Q2.** 익숙해져서 줄었다고 하면?\n- Q3: 공장에서는 어디서 막힐까?\n4. 넷째 질문은 버린다\n```\n")
        self.assertEqual(t, "본문이에요.")
        self.assertEqual(q, ["남은 2건은 왜 안 없어졌을까?", "익숙해져서 줄었다고 하면?", "공장에서는 어디서 막힐까?"])
        self.assertEqual(L.extract_next("본문")[1], [])
        self.assertEqual(L.extract_next("본문\n```이어서\n1. 쓰다 만 질문")[0], "본문")

    def test_skip_when_asking(self):
        t, q = L.extract_next("본문\n```선택\n고를까요?\n- 가\n- 나\n```\n```이어서\n1. 이건 버린다 정말로\n```")
        self.assertEqual(q, [])
        self.assertNotIn("이어서", t)

    def test_note(self):
        self.assertIn("내놓은 것: 가나다라 / 마바사아", " ".join(L.msg_notes({"role": "assistant", "text": "x", "next": ["가나다라", "마바사아"]})))


class Skills(unittest.TestCase):
    def nums(self, body, *src):
        return skills.missing_numbers("설명 77건\n```첨삭본 1\n%s\n```\n" % body, src)

    def test_numbers(self):
        self.assertEqual(self.nums("기록 1,200건을 6개월 정리해 15% 줄였습니다.", "6개월", "1200건"), ["15%"])
        self.assertEqual(self.nums("3명과 두 달 일했습니다.", "세 명"), [])
        self.assertEqual(self.nums("ISO 13485와 ICH Q10, PIC/S를 공부했습니다."), [])
        self.assertEqual(self.nums("입사 3년 안에 심사원 자격을 따고 1년 차에는 문서를 익히겠습니다."), [])
        self.assertEqual(self.nums("2.5%를 1.2%로 낮췄습니다.", "2.5%"), ["1.2%"])
        self.assertEqual(skills.number_note("블록 없는 답 99건", []), "")
        self.assertEqual(skills.number_note("```첨삭본\n기록 6건\n```", ["여섯 번"]), "")

    def test_same_company(self):
        bank = {"a": {"company": "(주)가나제약", "question": "지원동기", "text": "답 A"}, "b": {"company": "가나제약", "question": "협업", "text": "답 B"},
                "c": {"company": "다라", "question": "협업", "text": "답 C"}, "d": {"company": "가나제약", "text": ""}, "e": None}
        self.assertEqual(skills.same_company(bank, "가나제약", "지원동기"), "### 협업\n답 B")
        self.assertEqual(skills.same_company(bank, "가나제약", "", "답 A"), "### 협업\n답 B")
        self.assertEqual((skills.same_company(bank, ""), skills.same_company(None, "가나제약")), ("", ""))


class Polish(unittest.TestCase):
    OLD = "원료 입고 기록을 맡은 첫 주에 빈 칸을 11건 찾았습니다. COA 번호를 앞장으로 옮겼습니다. 이러한 경험을 바탕으로 발전에 기여하겠습니다."
    NEW = "원료 입고 기록을 맡은 첫 주에 빈 칸을 11건 찾았습니다. COA 번호를 앞장으로 옮겼습니다. 입사하면 입고 기록의 빈칸부터 확인하겠습니다."

    def answer(self, *bodies):
        return "평가\n\n" + "\n\n".join("```첨삭본 %d\n%s\n```" % (i + 1, b) for i, b in enumerate(bodies)) + "\n\n끝말"

    def test_jobs(self):
        t = self.answer(self.OLD, self.NEW)
        self.assertEqual([j[2].strip() for j in polish.jobs(t)], [self.OLD])
        self.assertEqual(polish.jobs("이러한 경험을 바탕으로 발전에 기여하겠습니다. 블록 밖의 설명은 보지 않는다. 끝."), [])
        self.assertEqual(polish.jobs("```첨삭본\n" + self.OLD), [])   # 닫히지 않은 글
        one = self.OLD.replace("이러한 경험을 바탕으로 발전에 기여하겠습니다", "발전에 기여하겠습니다")
        self.assertEqual((len(polish.jobs(self.answer(one))), len(polish.jobs(self.answer(one), True))), (1, 0))   # 검사를 이미 돌렸고 하나만 남은 것

    def test_good(self):
        g = lambda new, lim=None: polish.good(self.OLD, new, lim, "공백 포함")
        self.assertTrue(g(self.NEW))
        self.assertTrue(g(self.NEW, 80))
        self.assertFalse(g(self.NEW.replace("11건", "12건")))
        self.assertFalse(g(self.NEW.replace("COA", "성적서")))
        self.assertFalse(g(self.OLD))
        self.assertFalse(g(self.NEW + " 길게 덧붙인 문장이 하나 더 있습니다."))
        self.assertFalse(g("빈 칸 11건, COA."))
        self.assertFalse(g(self.NEW, len(self.NEW) - 5) and len(self.OLD) <= len(self.NEW) - 5)

    def test_apply(self):
        t = self.answer(self.OLD, self.NEW, self.OLD)
        todo = polish.jobs(t)
        self.assertEqual(polish.apply(t, todo, self.NEW + "\n=====\n" + self.NEW, None, "공백 포함"), (self.answer(self.NEW, self.NEW, self.NEW), 2))
        self.assertEqual(polish.apply(t, todo, self.NEW, None, "공백 포함"), (t, 0))
        self.assertEqual(polish.apply(t, todo, "", None, "공백 포함"), (t, 0))
        self.assertIn("걸린 표현", polish.request(todo, 500, "공백 포함"))


class AiCheck(unittest.TestCase):
    def test_more(self):
        for t, k in (("귀사의 비전에 공감하여 지원했습니다.", "회사 칭찬"), ("책임감을 가지고 임했습니다.", "태도를"), ("꼼꼼함과 성실함을 바탕으로 일했습니다.", "태도를"), ("신뢰를 주는 품질을 아는 지원자입니다.", "자신에게"), ("누락 11건 → 2건", "기호")):
            self.assertIn(k, " ".join(self.names(t)), t)
        for t in ("비전 검사 장비를 다뤘습니다.", "GMP 문서를 쓰는 부서에서 일했습니다.", "열정보다 기록이 먼저라고 배웠습니다."):
            self.assertEqual(self.names(t), [], t)

    def names(self, t):
        return [f["name"] for f in aicheck.check(t)]

    def test_hits(self):
        t = ("저는 품질의 중요성을 깨달았습니다. 학부 활동을 통해 꼼꼼함을 기를 수 있었습니다. 또한 동아리 활동을 통해 협업을 배울 수 있었습니다. "
             "이러한 경험을 바탕으로 품질 향상에 기여하는 인재가 되겠습니다. 단순히 검사하는 사람을 넘어 품질을 설계하겠습니다.")
        got = " ".join(self.names(t))
        for k in ["통해", "수 있었습니다", "배웠다는 말로", "정리하는 말", "뻔한 포부", "단순히"]:
            self.assertIn(k, got)

    def test_plain(self):
        t = ("원료 입고 기록을 맡은 첫 주에 로트 번호가 빈 칸을 11건 찾았습니다. 적는 칸이 뒷장에 있어서 다들 건너뛰고 있었습니다. 칸을 앞장 맨 위로 옮기고, 비어 있으면 "
             "시료를 넘기지 않기로 조원들과 정했습니다. 다음 달에는 2건으로 줄었습니다. 점도 3.5 기준처럼 수치가 걸린 항목부터 확인하겠습니다.")
        self.assertEqual(self.names(t), [])
        self.assertEqual(aicheck.describe(aicheck.check("")), "걸린 곳 없음")

    def test_rhythm(self):
        t = "원료를 확인했습니다. 시료를 나누어 여러 병에 보관했습니다. 기록했습니다. 다음 날 조교에게 결과를 들고 가서 보고했습니다."
        self.assertTrue(any("같은 문장 끝" in n for n in self.names(t)))
        self.assertTrue(any("같은 첫말" in n for n in self.names("저는 갑니다. 저는 긴 문장을 씁니다. 저는 봤어요.")))


class History(unittest.TestCase):
    def msgs(self, n, size):
        return [{"role": "user" if i % 2 == 0 else "assistant", "text": ("M%d " % i) + "가" * size, "at": "2026-12-17T01:00:00.000Z"} for i in range(n)]

    def test_plan(self):
        h = self.msgs(20, 4000)  # 약 8만 자
        p = L.history_plan(h, None)
        self.assertTrue(p["need"])
        self.assertEqual((p["base"], p["upto"]), (0, 13))
        s = {"upto": 13, "text": "요약", "at": "x"}
        p2 = L.history_plan(h, s)
        self.assertFalse(p2["need"])
        self.assertEqual(p2["base"], 14)
        text, clipped = L.history_text(h, s)
        self.assertIn("요약", text)
        self.assertNotIn("M13 ", text)
        self.assertIn("M14 ", text)
        self.assertFalse(clipped)
        self.assertFalse(L.history_plan(self.msgs(4, 100), None)["need"])
        self.assertFalse(L.valid_summary({"upto": 20, "text": "x"}, 20))
        self.assertFalse(L.valid_summary({"upto": True, "text": "x"}, 20))

    def test_incremental_summary_input(self):
        h = self.msgs(30, 4000)
        s = {"upto": 9, "text": "앞 요약", "at": "x"}
        p = L.history_plan(h, s)
        self.assertTrue(p["need"])
        inp = L.summary_input(h, p["summary"], p["base"], p["upto"])
        self.assertIn("앞 요약", inp)
        self.assertIn("M10 ", inp)
        self.assertNotIn("M9 ", inp)
        self.assertNotIn("M%d " % (p["upto"] + 1), inp)

    def test_hard_clip(self):
        h = self.msgs(6, 30000)
        text, clipped = L.history_text(h, None)
        self.assertTrue(clipped)
        self.assertLessEqual(len(text), L.HARD_MAX)

    def test_notes_in_transcript(self):
        m = [{"role": "user", "text": "따로 검토해 줘", "task": {"kind": "review", "text": "품질은 기록입니다"}, "voice": {"secs": 30}},
             {"role": "assistant", "text": "좋아요", "eval": {"score": 3}, "schedule": [{"title": "t", "when": "매일 08:00"}], "files": [{"name": "a.docx"}]}]
        t = L.transcript(m)
        self.assertIn("따로 검토 부탁, 대상 글 9자: 품질은 기록입니다", t)
        self.assertIn("면접 평가 3/5점", t)
        self.assertIn("예약함: t · 매일 08:00", t)
        self.assertIn("(파일: a.docx)", t)


class Export(unittest.TestCase):
    folders = [{"id": "p1", "name": "회사"}, {"id": "c1", "name": "코스맥스", "parent": "p1"}, {"id": "c2", "name": "이상", "parent": "c1"}]

    def test_folders(self):
        self.assertEqual(L.folder_path(self.folders, "c1"), "회사/코스맥스")
        self.assertEqual(L.folder_path(self.folders, "p1"), "회사")
        self.assertEqual(L.folder_path(self.folders, "c2"), "이상")  # 두 단계는 안 됨
        self.assertEqual(L.folder_chain(self.folders, "없음"), [])
        self.assertEqual(L.folder_chain(self.folders, ""), [])

    def test_conv_and_ref(self):
        conv = {"id": "a1", "messages": [{"role": "user", "text": "Q%d " % i + "가" * 3000, "at": "2026-12-01T00:00:00Z"} for i in range(10)],
                "summary": {"upto": 3, "text": "앞 요약", "at": "x"}, "forked": {"from": "zz"}}
        meta = {"id": "a1", "title": "지난 대화", "updated": "2026-12-02T00:00:00Z", "created": "2026-12-01T00:00:00Z"}
        md = L.conv_markdown(conv, meta, "회사/코스맥스")
        self.assertIn("# 지난 대화", md)
        self.assertIn("폴더: 회사/코스맥스", md)
        self.assertIn("갈래: zz", md)
        self.assertIn("[지원자 2026-12-01 09:00]", md)
        r = L.ref_context(conv, meta, "회사", budget=8000)
        self.assertIn("앞 요약", r)
        self.assertIn("Q9 ", r)
        self.assertNotIn("Q4 ", r)
        self.assertLess(len(r), 12000)
        idx = L.chats_index([("회사", "a|b", "2026-12-01 00:00", "x1", "chats/x.md", 3), ("", "c", "2026-12-03 00:00", "x2", "chats/y.md", 1)])
        self.assertIn("| 회사 | a/b |", idx)
        self.assertIn("| 없음 | c |", idx)

    def test_bank(self):
        idx, files = L.bank_export({"b1": {"company": "코스맥스", "question": "지원 동기", "text": "글 본문", "limit": 500, "unit": "공백 포함", "at": "1"},
                                    "b2": {"company": "", "question": "", "text": ""}})
        self.assertEqual(len(files), 1)
        self.assertIn("001_코스맥스.md", idx)
        self.assertIn("제한 공백 포함 500자", files[0][1])

    def test_calendar(self):
        now = kst(2026, 12, 17, 10).astimezone(UTC)
        fav = {"p1": {"snap": {"company": "코스맥스", "title": "QA 신입", "deadline": "2026-12-20"}, "state": "서류 합격",
                      "dates": [{"id": "d0", "kind": "면접", "date": "2026-12-19", "time": "14:00", "memo": "1차"}, {"kind": "필기", "date": "2026-12-01"}]}}
        cal = {"_settings": {}, "e1": {"title": "토익", "date": "2026-12-27", "imp": "high"}, "e2": {"title": "지난 일", "date": "2026-12-01"}}
        sched = {"s1": {"title": "아침 소식", "rule": {"type": "daily", "time": "08:00"}, "enabled": True, "next": "2026-12-17T23:00:00.000Z"}}
        md = L.calendar_md(fav, cal, sched, now)
        self.assertIn("12월 19일(토) 14:00 · 면접 · 코스맥스 · QA 신입 · 메모: 1차 · D-2", md)
        self.assertIn("12월 20일(일) · 지원 마감", md)
        self.assertIn("토익 (중요)", md)
        self.assertNotIn("지난 일", md)
        self.assertNotIn("필기", md)
        self.assertIn("아침 소식 · 매일 08:00 · 켜짐, 다음 12월 18일(금) 08:00", md)
        self.assertIn("코스맥스 · QA 신입: 서류 합격", md)


class Guess(unittest.TestCase):
    def test_limit(self):
        self.assertEqual(L.guess_limit(["공백 제외 700자로 써 줘"]), (700, "공백 제외"))
        self.assertEqual(L.guess_limit(["1,000바이트 이내"]), (1000, "바이트"))
        self.assertEqual(L.guess_limit(["500자", "첨삭해 줘"]), (500, "공백 포함"))
        self.assertEqual(L.guess_limit(["안녕"]), (None, None))

    def test_question(self):
        self.assertEqual(L.guess_question(["문항: 지원 동기와 입사 후 포부를 기술하시오(700자)\n\n글…"]), "지원 동기와 입사 후 포부를 기술하시오(700자)")
        self.assertEqual(L.guess_question(["본인의 강점을 구체적인 경험과 함께 작성해 주세요. (500자)"]), "본인의 강점을 구체적인 경험과 함께 작성해 주세요. (500자)")
        self.assertIsNone(L.guess_question(["첨삭해 줘"]))

    def test_other_companies(self):
        names = {"코스맥스": "cosmax", "코스맥스비티아이": "cosmax", "아모레퍼시픽": "amore", "아모레": "amore", "LG생활건강": "lg"}
        self.assertEqual(L.other_companies("아모레퍼시픽에 입사해 코스맥스처럼", names, {"cosmax"}, ["코스맥스"]), ["아모레퍼시픽"])
        self.assertEqual(L.other_companies("코스맥스에서", names, {"cosmax"}, ["코스맥스"]), [])


class Whole(unittest.TestCase):
    def test_whole_answer(self):
        big = "긴 답 " * 300
        self.assertEqual(L.whole_answer("확인했어요.", [big, "확인했어요."]), big.rstrip() + "\n\n확인했어요.")
        self.assertEqual(L.whole_answer("확인했어요.", ["짧은 글", "확인했어요."]), "확인했어요.")       # 앞 글이 짧으면 그대로
        final = "마지막 답 " * 100
        self.assertEqual(L.whole_answer(final, [big, final]), final)                                # 마지막 답이 길면 그대로(초안이 겹쳐 붙지 않게)
        self.assertEqual(L.whole_answer("짧은 답", []), "짧은 답")
        self.assertEqual(L.whole_answer("", [big]), "")                                             # 빈 결과에는 붙이지 않는다(오류 처리로 간다)


class Misc(unittest.TestCase):
    def test_time(self):
        self.assertEqual(L.iso_z(kst(2026, 12, 17, 9)), "2026-12-17T00:00:00.000Z")
        self.assertEqual(L.parse_iso("2026-12-17T00:00:00.5Z"), datetime(2026, 12, 17, 0, 0, 0, 500000, tzinfo=UTC))
        self.assertEqual(L.parse_iso("2026-12-17T09:00"), kst(2026, 12, 17, 9))
        self.assertIsNone(L.parse_iso("엉터리"))
        self.assertEqual(L.now_text(kst(2026, 12, 17, 15, 5)), "2026년 12월 17일(목) 15:05")
        self.assertRegex(L.new_id(), r"^[a-z0-9]{12,}$")
        self.assertTrue(L.ITEM_ID.match(L.new_id()))

    def test_clip(self):
        s = "가" * 100
        c = L.clip(s, 50)
        self.assertTrue(c.startswith("가" * 35) and c.endswith("가" * 15))
        self.assertIn("50자 줄임", c)
        self.assertEqual(L.clip("짧음", 50), "짧음")


class Steps(unittest.TestCase):
    def test_add_step(self):
        st = []
        L.add_step(st, "web", "코스맥스  품질관리\n신입", 3.9)
        L.add_step(st, "web", "코스맥스 품질관리 신입", 5)
        L.add_step(st, "file", "이력서.docx", 9)
        L.add_step(st, "이상한 종류", "", 10)
        self.assertEqual(st, [["web", "코스맥스 품질관리 신입", 3, 2], ["file", "이력서.docx", 9, 1], ["work", "", 10, 1]])

    def test_long_and_many(self):
        st = []
        L.add_step(st, "web", "가" * 200 + "\ud83d", 1)   # 길고, 끝에 짝 잃은 반쪽 글자
        self.assertEqual(len(st[0][1]), L.STEP_TEXT)
        self.assertTrue(st[0][1].endswith("…"))
        json.dumps(st, ensure_ascii=False).encode("utf-8")
        L.add_step(st, "web", "\ud83d", 1)
        self.assertEqual(st[1][1], "")
        st = []
        for i in range(L.STEP_MAX + 25):
            L.add_step(st, "file", "f%d" % i, i)
        self.assertEqual(len(st), L.STEP_MAX + 1)
        self.assertEqual(st[-1], ["more", "", L.STEP_MAX, 25])

    def test_clean_steps(self):
        raw = [["web", "q", 3, 2], ["bad", "x", 1, 1], ["file", 5, 1, 1], ["file", "a", "x", 1], "글", ["site", "s", -4, 0], ["sum", "", 0, 1, 9]]
        self.assertEqual(L.clean_steps(raw), [["web", "q", 3, 2], ["site", "s", 0, 1]])
        self.assertEqual(L.clean_steps(None), [])
        self.assertEqual(L.clean_steps({"a": 1}), [])
        many = [["file", "f%d" % i, i, 1] for i in range(200)]
        self.assertEqual(len(L.clean_steps(many)), L.STEP_MAX + 1)


if __name__ == "__main__":
    unittest.main(verbosity=1)
