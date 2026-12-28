"""토익 정기시험 일정을 docs/data/exams.json 의 토익 항목에 채운다.

exam.toeic.co.kr 의 시험일정 표(회차, 시험일시, 성적발표일시, 정기접수, 특별추가)를 읽는다.
새 연도 일정이 올라오면 저절로 이어진다. 맞춤형화장품조제관리사와 기사 일정은 공식 페이지가 그림, PDF 라 손으로 넣은 것을 그대로 둔다.

제약 쪽(docs/pharma/data/exams.json)의 토익 항목에도 같은 회차를 채운다.
하루 한 번(한국 시간 새벽 6시대 수집 때)만 받는다. --force 로 바로 받는다.
받지 못했거나 표가 이상하면(회차가 너무 적거나 날짜가 비면) 파일을 그대로 둔다.
성적 발표가 반년 넘게 지난 회차는 지운다.

  python collector/exams.py [--force]
"""
import argparse
import json
import os
import re
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "exams.json"
PHARMA_OUT = OUT.parent.parent / "pharma" / "data" / "exams.json"
KST = timezone(timedelta(hours=9))
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
URL = "https://exam.toeic.co.kr/receipt/examSchList.php"
RUN_HOUR = 6
MIN_ROUNDS = 3     # 표에서 읽은 회차가 이보다 적으면 페이지가 바뀐 것으로 본다
KEEP_DAYS = 180    # 성적 발표 뒤 이만큼 지난 회차는 지운다
DAY = re.compile(r"(20\d\d)\.(\d{1,2})\.(\d{1,2})")


def iso(m):
    try:
        return date(int(m[0]), int(m[1]), int(m[2])).isoformat()
    except ValueError:
        return None


def days(text):
    return [d for d in (iso(m) for m in DAY.findall(text)) if d]


def plain(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)).strip()


def parse(html):
    """표의 줄마다 {"round", "date", "apply_start", "apply_end", "extra_start", "extra_end", "result"}"""
    out = []
    for row in re.findall(r"<tr\b.*?</tr>", html, re.S | re.I):
        cells = [plain(c) for c in re.findall(r"<td\b.*?</td>", row, re.S | re.I)]
        if len(cells) < 4:
            continue
        no = re.search(r"제\s*(\d+)\s*회", cells[0])
        exam, result = days(cells[1]), days(cells[2])
        if not no or not exam:
            continue
        reg = days(cells[3].split("특별추가")[0])
        extra = days(cells[3].split("특별추가")[1]) if "특별추가" in cells[3] else []
        if len(reg) < 2 or reg[0] > reg[1] or reg[1] > exam[0]:
            continue
        r = {"round": "제%s회" % no.group(1), "date": exam[0], "apply_start": reg[0], "apply_end": reg[1]}
        if len(extra) >= 2 and extra[0] <= extra[1] <= exam[0]:
            r["extra_start"], r["extra_end"] = extra[0], extra[1]
        if result and result[0] >= exam[0]:
            r["result"] = result[0]
        out.append(r)
    return out


def merge(old, new, today):
    """읽은 회차로 덮어쓰고, 표에서 빠진 예전 회차는 그대로 둔다. 오래 지난 회차는 지운다"""
    by = {r.get("round"): r for r in old if r.get("round") and r.get("date")}
    for r in new:
        by[r["round"]] = r
    cut = (today - timedelta(days=KEEP_DAYS)).isoformat()
    rows = [r for r in by.values() if (r.get("result") or r["date"]) >= cut]
    return sorted(rows, key=lambda r: (r["date"], r["round"]))


def save(data, out=None):
    out = out or OUT
    tmp = out.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, out)


def share(toeic, checked):
    """제약 쪽 시험 일정의 토익 회차를 화장품 쪽과 똑같이 맞춘다"""
    try:
        data = json.loads(PHARMA_OUT.read_text(encoding="utf-8"))
        mine = next(x for x in data["exams"] if x.get("short") == "토익")
    except (OSError, ValueError, KeyError, StopIteration, TypeError):
        return
    if mine.get("rounds") != toeic.get("rounds"):
        mine["rounds"], data["checked"] = toeic["rounds"], checked
        save(data, PHARMA_OUT)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    now = datetime.now(KST)
    if now.hour != RUN_HOUR and not args.force:
        print("시험 일정: 받을 때가 아님")
        return
    try:
        data = json.loads(OUT.read_text(encoding="utf-8"))
        toeic = next(x for x in data["exams"] if x.get("short") == "토익")
    except (OSError, ValueError, KeyError, StopIteration, TypeError):
        print("시험 일정: exams.json 에 토익 항목이 없어 그대로 둠")
        return
    try:
        req = urllib.request.Request(URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=30) as r:
            html = r.read().decode("utf-8", "replace")
    except Exception as e:
        print("시험 일정: 받지 못함", str(e)[:80])
        return
    new = parse(html)
    if len(new) < MIN_ROUNDS:
        print("시험 일정: 표에서 읽은 회차가 너무 적어 그대로 둠", len(new))
        return
    rounds = merge(toeic.get("rounds") or [], new, now.date())
    if rounds == toeic.get("rounds"):
        share(toeic, data.get("checked"))
        print("시험 일정: 바뀐 것 없음", len(rounds))
        return
    toeic["rounds"] = rounds
    data["checked"] = now.date().isoformat()
    save(data)
    share(toeic, data["checked"])
    print("시험 일정: 토익", len(rounds), "회차")


if __name__ == "__main__":
    main()
