"""대한민국 공휴일을 docs/data/holidays.json 에 넣는다. 꼴: {"2026-01-01": "신정", ...}, 올해와 내년.

구글 캘린더의 공개 「대한민국의 휴일」 ICS 를 받는다. 이 ICS 는 일정마다 설명(DESCRIPTION) 첫 줄에
'공휴일' 또는 '기념일'을 적어 두므로, '공휴일'인 날만 남긴다(대체공휴일, 임시공휴일, 선거일 포함. 식목일 같은 기념일은 뺀다).
'쉬는 날 ○○'은 대체공휴일이라 '대체공휴일'로, '새해첫날'은 '신정'으로 적는다. 같은 날 공휴일이 둘이면 '·'로 잇는다.
설날·추석 앞뒤 날이 빠져 있으면 '설날 연휴', '추석 연휴'로 채운다(관공서의 공휴일에 관한 규정: 전날, 당일, 다음 날).

하루 한 번(한국 시간 새벽 6시대 수집 때)만 받는다. 파일에 올해나 내년 공휴일이 없으면 바로 받는다. --force 로도 바로 받는다.
받지 못했거나 내용이 이상하면(공휴일 표시가 없거나 한 해 공휴일이 너무 적으면) 파일을 그대로 둔다.

  python collector/holidays.py [--force]
"""
import argparse
import json
import re
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import store

OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "holidays.json"
KST = timezone(timedelta(hours=9))
USER_AGENT = "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)"
ICS = "https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics"
RUN_HOUR = 6
MIN_PER_YEAR = 10   # 한 해 공휴일이 이보다 적으면 ICS 가 이상한 것으로 본다
RENAME = {"새해첫날": "신정"}


def events(text):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n[ \t]", "", text)   # 접힌 줄을 편다
    for block in re.findall(r"BEGIN:VEVENT\n(.*?)\nEND:VEVENT", text, re.S):
        f = {}
        for line in block.split("\n"):
            key, sep, value = line.partition(":")
            if sep:
                f[key.split(";")[0].upper()] = value
        yield f


def unescape(v):
    return v.replace("\\n", "\n").replace("\\N", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\")


def name_of(summary):
    s = re.sub(r"\s+", " ", unescape(summary)).strip()
    if s.startswith("쉬는 날"):
        return "대체공휴일"
    return RENAME.get(s, s)


def day(v):
    v = v.strip()[:8]
    return date(int(v[:4]), int(v[4:6]), int(v[6:8])) if re.fullmatch(r"\d{8}", v) else None


def build(text, years):
    names, marked = {}, 0
    for f in events(text):
        kind = unescape(f.get("DESCRIPTION", "")).strip().split("\n")[0].strip()
        if kind in ("공휴일", "기념일"):
            marked += 1
        if kind != "공휴일":
            continue
        d0 = day(f.get("DTSTART", ""))
        if not d0:
            continue
        d1 = day(f.get("DTEND", "")) or d0 + timedelta(days=1)
        d = d0
        while d < d1 and (d - d0).days < 10:
            if d.year in years:
                names.setdefault(d.isoformat(), set()).add(name_of(f.get("SUMMARY", "")))
            d += timedelta(days=1)
    # 설날과 추석은 전날, 당일, 다음 날이 공휴일이다. ICS 가 토요일인 연휴를 빠뜨리는 때가 있어 채운다
    for k, v in list(names.items()):
        for main in ("설날", "추석"):
            if main in v:
                for n in (-1, 1):
                    d = date.fromisoformat(k) + timedelta(days=n)
                    if d.year in years and d.isoformat() not in names:
                        names[d.isoformat()] = {main + " 연휴"}
    return {k: "·".join(sorted(v)) for k, v in sorted(names.items())}, marked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    now = datetime.now(KST)
    years = (now.year, now.year + 1)
    try:
        old = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        old = {}
    have = all(any(k.startswith("%d-" % y) for k in old) for y in years)
    if have and now.hour != RUN_HOUR and not args.force:
        print("공휴일: 받을 때가 아님")
        return
    try:
        req = urllib.request.Request(ICS, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode("utf-8", "replace")
    except Exception as e:
        print("공휴일: 받지 못함", str(e)[:80])
        return
    out, marked = build(text, years)
    if not marked:
        print("공휴일: ICS 에 공휴일 표시가 없어 그대로 둠")
        return
    short = [y for y in years if sum(k.startswith("%d-" % y) for k in out) < MIN_PER_YEAR]
    if short:
        print("공휴일: 너무 적어서 그대로 둠", short)
        return
    body = json.dumps(out, ensure_ascii=False, indent=1) + "\n"
    if OUT.exists() and OUT.read_text(encoding="utf-8") == body:
        print("공휴일: 바뀐 것 없음", len(out))
        return
    store.write_text(OUT, body)
    print("공휴일:", len(out), "일")


if __name__ == "__main__":
    main()
