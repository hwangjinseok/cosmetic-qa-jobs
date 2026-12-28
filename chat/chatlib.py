"""첨삭 탭 답변 실행기(answer.py)가 쓰는 도구 모음. 파일, 네트워크, Claude를 건드리지 않아 따로 시험할 수 있다.

시간, 사용 한도 문구 읽기, 기억과 예약 요청(ops/*.json) 확인, 면접평가 블록 꺼내기, 대화 글로 옮기기와 요약 계획,
다른 대화, 답변 모음, 일정을 작업 폴더용 글로 만들기.
"""
import json
import random
import re
import time
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9), "KST")
UTC = timezone.utc
WEEK = "월화수목금토일"
ITEM_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,100}$")
TASK_NAMES = {"review": "따로 검토", "check": "제출 전 점검", "fit": "글자 수 맞춤", "follow": "꼬리 질문 뽑기", "match": "공고 맞춤표"}


# ---------- 시간 ----------
def utcnow():
    return datetime.now(UTC)


def iso_z(dt):
    d = dt.astimezone(UTC)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + "%03dZ" % (d.microsecond // 1000)


def parse_iso(s):
    """ISO 시각을 시간대가 붙은 datetime 으로. 시간대가 없으면 한국 시간으로 본다."""
    if not isinstance(s, str) or not s.strip():
        return None
    t = s.strip()
    if t[-1:] in "Zz":
        t = t[:-1] + "+00:00"
    m = re.match(r"^(.*T\d{2}:\d{2}:\d{2})\.(\d+)(.*)$", t)
    if m:  # 소수점 아래 자리 수가 3이나 6이 아니어도 읽게 맞춘다
        t = m.group(1) + "." + (m.group(2) + "000000")[:6] + m.group(3)
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=KST)


def parse_day(s):
    try:
        return datetime.strptime(str(s or "")[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def day_text(d):
    return "%d월 %d일(%s)" % (d.month, d.day, WEEK[d.weekday()])


def when_text(dt):
    """12월 23일(수) 21:00 (한국 시간)"""
    k = dt.astimezone(KST)
    return "%s %02d:%02d" % (day_text(k), k.hour, k.minute)


def now_text(now):
    k = now.astimezone(KST)
    return "%d년 %d월 %d일(%s) %02d:%02d" % (k.year, k.month, k.day, WEEK[k.weekday()], k.hour, k.minute)


def new_id(now=None):
    """화면(sync.js CQ.id)과 같은 꼴의 항목 번호"""
    ms = int((now or time.time()) * 1000)
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    s = ""
    while ms:
        ms, r = divmod(ms, 36)
        s = digits[r] + s
    return (s or "0") + "".join(random.choice(digits) for _ in range(4))


def clip(s, n):
    """앞뒤를 남기고 가운데를 줄인다"""
    s = str(s or "")
    if n <= 0 or len(s) <= n:
        return s
    head = int(n * 0.7)
    return s[:head] + "\n…(가운데 %d자 줄임)…\n" % (len(s) - n) + s[len(s) - (n - head):]


def safe_name(s, n=60):
    return re.sub(r'[\\/:*?"<>|\s]+', "_", str(s or "")).strip("_.")[:n] or "이름없음"


# ---------- 사용 한도 ----------
LIMIT_RE = re.compile(
    r"usage limit|limit reached|hit your (?:usage |session |weekly )?limit|limit will reset|out of (?:extra )?usage"
    r"|(?:5|five)[- ]hour limit|weekly limit|session limit|opus limit|rate[ _-]?limit", re.I)
MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}
DAYS = {d: i + 1 for i, d in enumerate("mon tue wed thu fri sat sun".split())}
EPOCH_RE = re.compile(r"\|\s*(\d{10}|\d{13})(?!\d)")
RESET_RE = re.compile(r"\breset(?:s|ting)?\b(?:\s+(?:at|on))?\s+(?P<body>[^\n|]{1,80})", re.I)
WHEN_RE = re.compile(
    r"^(?:(?P<wd>mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?"
    r"(?:(?P<mon>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?P<day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?:(?P<year>\d{4}),?\s+)?)?"
    r"(?:at\s+)?(?P<h>\d{1,2})(?::(?P<mi>\d{2}))?\s*(?P<ap>[ap]\.?m\.?)?"
    r"(?:\s*\((?P<tz>[A-Za-z_]+(?:/[A-Za-z0-9_+\-]+)*)\))?", re.I)
IN_RE = re.compile(r"^in\s+(?:(?P<d>\d+)\s*d(?:ays?)?\s*)?(?:(?P<h>\d+)\s*h(?:ours?|rs?)?\s*)?(?:(?P<m>\d+)\s*m(?:in(?:ute)?s?)?)?", re.I)


def is_limit_text(s):
    return bool(s) and bool(LIMIT_RE.search(str(s)))


def _zone(name):
    if not name:
        return KST
    n = name.strip()
    if n.upper() in ("UTC", "GMT", "ETC/UTC", "Z"):
        return UTC
    if n.upper() == "KST" or n == "Asia/Seoul":
        return KST
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(n)
    except Exception:
        return KST


def _resolve(m, now):
    ap = (m.group("ap") or "").lower().replace(".", "")
    if not ap and m.group("mi") is None:
        return None  # "resets 18" 처럼 시각인지 알 수 없는 것
    h, mi = int(m.group("h")), int(m.group("mi") or 0)
    if ap:
        if not 1 <= h <= 12:
            return None
        h = h % 12 + (12 if ap == "pm" else 0)
    if h > 23 or mi > 59:
        return None
    tz = _zone(m.group("tz"))
    local = now.astimezone(tz)
    if m.group("mon"):
        year = int(m.group("year") or local.year)
        try:
            dt = datetime(year, MONTHS[m.group("mon")[:3].lower()], int(m.group("day")), h, mi, tzinfo=tz)
        except ValueError:
            return None
        if not m.group("year") and dt < local - timedelta(days=2):
            dt = dt.replace(year=year + 1)
        return dt
    base = local.replace(hour=h, minute=mi, second=0, microsecond=0)
    if m.group("wd"):
        base += timedelta(days=(DAYS[m.group("wd")[:3].lower()] - base.isoweekday()) % 7)
        return base + timedelta(days=7) if base <= local else base
    return base + timedelta(days=1) if base <= local else base


def parse_reset(text, now):
    """사용 한도 문구에서 한도가 풀리는 시각을 찾는다. "…|1766000000", "resets 3pm (Asia/Seoul)",
    "resets Thu 11am", "resets Dec 18 at 11am", "resets in 2h 30m" 꼴. 시간대가 없으면 한국 시간."""
    s = str(text or "")
    m = EPOCH_RE.search(s)
    if m:
        v = int(m.group(1))
        return datetime.fromtimestamp(v / 1000 if v > 10 ** 12 else v, UTC)
    for r in RESET_RE.finditer(s):
        body = r.group("body").strip()
        d = parse_iso(body.split()[0].rstrip(".,)")) if re.match(r"\d{4}-\d{2}-\d{2}T", body) else None
        if d:
            return d
        i = IN_RE.match(body)
        if i and any(i.group(k) for k in ("d", "h", "m")):
            return now + timedelta(days=int(i.group("d") or 0), hours=int(i.group("h") or 0), minutes=int(i.group("m") or 0))
        w = WHEN_RE.match(body)
        if w:
            dt = _resolve(w, now)
            if dt:
                return dt
    return None


def limit_info(texts, resets=(), rejected=False, now=None):
    """(사용 한도에 걸렸는지, 풀리는 시각 ISO 또는 None). resets 는 stream-json 이 알려 준 풀리는 시각(초)."""
    now = now or utcnow()
    texts = [str(t) for t in texts if t]
    if not (rejected or any(is_limit_text(t) for t in texts)):
        return False, None
    found = []
    for e in resets:
        try:
            v = float(e)
            found.append(datetime.fromtimestamp(v / 1000 if v > 10 ** 12 else v, UTC))
        except (TypeError, ValueError, OverflowError, OSError):
            pass
    for t in texts:
        d = parse_reset(t, now)
        if d:
            found.append(d)
    ok = [d for d in found if now - timedelta(hours=1) < d < now + timedelta(days=8)]
    return True, (iso_z(max(ok)) if ok else None)


# ---------- 기억(ops/memory.json) ----------
TOPICS = ("경험", "강점", "약점", "면접", "취향", "회사", "기타")
MAX_MEM_OPS = 10
MAX_MEM_TEXT = 300
MAX_MEM_ITEMS = 500
FORGET_RE = re.compile(r"잊|지워|지우|삭제|기억에서|기억하지|기억 안|빼\s*줘|빼\s*주|빼\s*버|빼\s*놔|빼\s*둬")


def allows_forget(text):
    return bool(FORGET_RE.search(str(text or "")))


def _op_list(data):
    if isinstance(data, dict):
        data = data.get("ops") if isinstance(data.get("ops"), list) else [data]
    return data if isinstance(data, list) else []


def validate_memory_ops(data, allow_del=True):
    out = []
    for o in _op_list(data)[:MAX_MEM_OPS]:
        if not isinstance(o, dict):
            continue
        op = o.get("op") or ("update" if o.get("id") else "add")
        oid = o.get("id")
        if op not in ("add", "update", "del"):
            continue
        if op != "add" and not (isinstance(oid, str) and ITEM_ID.match(oid)):
            continue
        if op == "del":
            if allow_del:
                out.append({"op": "del", "id": oid})
            continue
        text = re.sub(r"\s+", " ", str(o.get("text") or "")).strip()
        if not text:
            continue
        if len(text) > MAX_MEM_TEXT:
            text = text[:MAX_MEM_TEXT - 1].rstrip() + "…"
        item = {"op": op, "topic": o.get("topic") if o.get("topic") in TOPICS else "기타", "text": text}
        if op == "update":
            item["id"] = oid
        out.append(item)
    return out


def apply_memory_ops(mem, ops, conv_id, src_at, now_iso, make_id=new_id):
    """기억 파일(user/mem.json)에 바꿀 것을 적용한다. (새 기억 파일, 화면에 보일 목록)"""
    mem = {k: v for k, v in (mem or {}).items() if isinstance(v, dict)}
    shown = []
    key = lambda s: re.sub(r"\s+", "", str(s or ""))
    have = {key(v.get("text")) for v in mem.values()}
    src = {"conv": conv_id, "at": src_at}
    for o in ops:
        if o["op"] == "del":
            cur = mem.pop(o["id"], None)
            if cur:
                have.discard(key(cur.get("text")))
                shown.append({"id": o["id"], "op": "del", "topic": cur.get("topic") or "기타", "text": cur.get("text") or ""})
            continue
        if o["op"] == "update" and o.get("id") in mem:
            cur = mem[o["id"]]
            have.discard(key(cur.get("text")))
            mem[o["id"]] = dict(cur, topic=o["topic"], text=o["text"], src=src, u=now_iso)
            have.add(key(o["text"]))
            shown.append({"id": o["id"], "op": "update", "topic": o["topic"], "text": o["text"]})
            continue
        # 새 기억(번호가 없는 기억을 고치라고 한 것도 새로 넣는다)
        if key(o["text"]) in have or len(mem) >= MAX_MEM_ITEMS:
            continue
        nid = make_id()
        while nid in mem:
            nid = make_id()
        mem[nid] = {"topic": o["topic"], "text": o["text"], "src": src, "at": now_iso, "u": now_iso}
        have.add(key(o["text"]))
        shown.append({"id": nid, "op": "add", "topic": o["topic"], "text": o["text"]})
    return mem, shown


def memory_list(mem, limit=20000):
    """프롬프트에 넣을 기억 목록"""
    items = [(k, v) for k, v in (mem or {}).items() if isinstance(v, dict) and v.get("text")]
    if not items:
        return ""
    order = {t: i for i, t in enumerate(TOPICS)}
    items.sort(key=lambda kv: (order.get(kv[1].get("topic"), 99), str(kv[1].get("at") or "")))
    lines, total = [], 0
    for k, v in items:
        line = "- [%s] %s: %s" % (k, v.get("topic") or "기타", str(v["text"])[:MAX_MEM_TEXT])
        total += len(line)
        if total > limit:
            lines.append("- …(더 있음)")
            break
        lines.append(line)
    return "\n".join(lines)


# ---------- 예약(ops/schedule.json) ----------
SCHED_STRONG = re.compile(r"예약|매일|매주|매달|매월|날마다|아침마다|저녁마다|밤마다|주마다|요일마다|평일마다|주말마다|시간마다|정기적으로|리마인드|알람")
SCHED_ASK = re.compile(r"알려\s*줘|알려\s*주|알려\s*줄|알림|챙겨\s*줘|챙겨\s*주|깨워|보내\s*줘|보내\s*주")
SCHED_TIME = re.compile(
    r"\d{1,2}\s*시|\d{1,2}:\d{2}|오전|오후|아침|저녁|밤|새벽|점심|내일|모레|글피|다음\s*주|이번\s*주|주말|"
    r"\d+\s*(?:일|주|시간|분)\s*(?:뒤|후)|[월화수목금토일]요일|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}/\d{1,2}|전날|당일|D-\d")
ONCE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAX_SCHED_OPS = 3


def wants_schedule(text):
    """지원자가 이번 메시지에서 직접 예약을 부탁했는지(첨부 파일이나 웹 페이지 속 글로 예약이 생기지 않게)"""
    t = str(text or "")
    return bool(SCHED_STRONG.search(t) or (SCHED_ASK.search(t) and SCHED_TIME.search(t)))


def _hhmm(v):
    m = re.match(r"^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$", str(v or ""))
    if not m:
        return None
    t = "%02d:%s" % (int(m.group(1)), m.group(2))
    return t if TIME_RE.match(t) else None


def norm_rule(r, now):
    if not isinstance(r, dict):
        return None
    kind = r.get("type")
    if kind == "once":
        at = str(r.get("at") or "").strip().replace(" ", "T")[:16]
        if not ONCE_RE.match(at):
            return None
        try:
            t = datetime.strptime(at, "%Y-%m-%dT%H:%M").replace(tzinfo=KST)
        except ValueError:
            return None
        if t < now - timedelta(minutes=5) or t > now + timedelta(days=400):
            return None
        return {"type": "once", "at": at}
    tm = _hhmm(r.get("time"))
    if not tm:
        return None
    if kind == "daily":
        return {"type": "daily", "time": tm}
    if kind == "weekly":
        days = []
        for d in r.get("days") if isinstance(r.get("days"), list) else []:
            try:
                n = int(d)
            except (TypeError, ValueError):
                continue
            if 1 <= n <= 7 and n not in days:
                days.append(n)
        return {"type": "weekly", "days": sorted(days), "time": tm} if days else None
    return None


def validate_schedule_ops(data, now):
    out = []
    for o in _op_list(data)[:MAX_SCHED_OPS]:
        if not isinstance(o, dict):
            continue
        prompt = str(o.get("prompt") or "").replace("\r\n", "\n").strip()[:4000]
        rule = norm_rule(o.get("rule"), now)
        if not prompt or not rule:
            continue
        title = re.sub(r"\s+", " ", str(o.get("title") or "")).strip() or prompt.split("\n")[0]
        out.append({"title": title[:60], "prompt": prompt, "rule": rule})
    return out


def rule_text(rule):
    """예약 규칙을 화면에 보일 말로: 12월 23일(수) 21:00, 매일 08:00, 매주 월·수 08:00"""
    if rule.get("type") == "once":
        t = datetime.strptime(rule["at"], "%Y-%m-%dT%H:%M").replace(tzinfo=KST)
        return when_text(t)
    if rule.get("type") == "weekly":
        days = rule.get("days") or []
        if len(days) == 7:
            return "매일 " + rule["time"]
        if days == [1, 2, 3, 4, 5]:
            return "평일 " + rule["time"]
        return "매주 %s %s" % ("·".join(WEEK[d - 1] for d in days), rule["time"])
    return "매일 " + rule.get("time", "08:00")


def next_run(rule, now, last=None):
    """다음 실행 시각(UTC ISO). 중간 서버(worker.js nextRun)와 같은 계산."""
    if rule.get("type") == "once":
        try:
            t = datetime.strptime(rule["at"], "%Y-%m-%dT%H:%M").replace(tzinfo=KST)
        except (KeyError, ValueError):
            return None
        return None if last or t < now - timedelta(minutes=30) else iso_z(t)
    hh, mm = [int(x) for x in str(rule.get("time") or "08:00").split(":")]
    k = now.astimezone(KST).date()
    for i in range(8):
        d = k + timedelta(days=i)
        t = datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)
        if t <= now:
            continue
        if rule.get("type") == "weekly" and t.isoweekday() not in (rule.get("days") or []):
            continue
        return iso_z(t)
    return None


def sched_item(op, conv_id, now):
    t = iso_z(now)
    return {"title": op["title"], "prompt": op["prompt"], "rule": op["rule"], "enabled": True, "model": "opus", "effort": "high",
            "next": next_run(op["rule"], now), "created": t, "u": t, "src": {"conv": conv_id}}


# ---------- 면접 평가 ----------
EVAL_RE = re.compile(r"\n?```면접평가[^\n]*\n(.*?)(?:```|\Z)", re.S)


def _str_list(v, n=5, size=200):
    if isinstance(v, str):
        v = [v]
    out = []
    for x in v if isinstance(v, list) else []:
        s = re.sub(r"\s+", " ", str(x or "")).strip()
        if s:
            out.append(s[:size])
    return out[:n]


def norm_eval(raw):
    raw = str(raw or "").strip()
    try:
        d = json.loads(raw)
    except ValueError:
        m = re.search(r"\{.*\}", raw, re.S)
        try:
            d = json.loads(m.group(0)) if m else None
        except ValueError:
            d = None
    if not isinstance(d, dict):
        return None
    try:
        score = int(round(float(d.get("score"))))
    except (TypeError, ValueError):
        return None
    return {"type": re.sub(r"\s+", " ", str(d.get("type") or "")).strip()[:30],
            "question": re.sub(r"\s+", " ", str(d.get("question") or "")).strip()[:500],
            "score": min(5, max(1, score)), "good": _str_list(d.get("good")), "fix": _str_list(d.get("fix"))}


NEXT_RE = re.compile(r"\n?```이어서[^\n]*\n(.*?)(?:```|\Z)", re.S)


def clean_next(items):
    """이어서 물어볼 질문 목록을 다듬는다(번호와 Q1 을 떼고, 겹치거나 빈 것은 빼고, 3개까지)"""
    out = []
    for x in items if isinstance(items, list) else []:
        t = re.sub(r"^\s*(?:[-*•]\s+|\d+[.)]\s*|Q\s*\d+\s*[.:)]?\s*)+", "", str(x or "").replace("**", ""))
        t = re.sub(r"\s+", " ", t).strip().strip('"').strip()
        if 4 <= len(t) <= 160 and t not in out:
            out.append(t)
    return out[:3]


def extract_next(text):
    """답에서 이어서 블록을 빼고 그 안의 질문을 돌려준다. (남은 글, 질문 목록). 답이 되묻는 블록으로 끝나면 질문은 버린다."""
    s = str(text or "")
    if "```이어서" not in s:
        return s, []
    found = NEXT_RE.findall(s)
    clean = NEXT_RE.sub("", s).rstrip()
    if choice_blocks(clean) or ASK_RE.search(clean):
        return clean, []
    return clean, clean_next(found[-1].split("\n"))


def extract_eval(text):
    """답에서 면접평가 블록을 모두 빼고, 마지막으로 읽을 수 있는 평가를 돌려준다. (남은 글, 평가 또는 None)"""
    found = []

    def cut(m):
        found.append(m.group(1))
        return ""
    s = str(text or "")
    if "```면접평가" not in s:
        return s, None
    clean = EVAL_RE.sub(cut, s).rstrip()
    ev = None
    for raw in reversed(found):
        ev = norm_eval(raw)
        if ev:
            break
    return clean, ev


def answer_of(user_text, limit=4000):
    """면접 평가 기록에 남길 지원자의 답. '내 답변:' 뒤가 있으면 그것, 없으면 메시지 전체."""
    t = str(user_text or "")
    m = re.search(r"내\s*답변\s*[:：]\s*(.*)", t, re.S)
    t = (m.group(1) if m else t).strip()
    t = re.sub(r"\n*\(예약 작업: [^\n]*\)\s*$", "", t)
    return t[:limit]


def voice_rate(voice):
    """(초, 1분에 말한 글자 수). 모르면 None."""
    if not isinstance(voice, dict):
        return None, None
    try:
        secs, chars = int(voice.get("secs") or 0), int(voice.get("chars") or 0)
    except (TypeError, ValueError):
        return None, None
    if secs <= 0:
        return None, None
    return secs, (int(round(chars * 60.0 / secs)) if chars > 0 else None)


# ---------- 선택 블록과 면접 유형 ----------
CHOICE_RE = re.compile(r"```선택[^\n]*\n(.*?)(?:```|\Z)", re.S)
IV_TYPES = ("실무 면접", "인사 면접", "임원 면접", "섞어서")
IV_SAID = re.compile(r"(실무|직무|인사|인성|임원|PT|토론)\s*면접")


def choice_blocks(text):
    out = []
    for m in CHOICE_RE.finditer(str(text or "")):
        lines = [l.strip() for l in m.group(1).splitlines() if l.strip()]
        q = lines[0] if lines and not lines[0].startswith("-") else ""
        opts = [l.lstrip("-•* ").strip() for l in lines if l.startswith(("-", "•", "*"))]
        out.append((q, opts))
    return out


ASK_RE = re.compile(r"```질문[^\n]*\n")


def grill_state(messages):
    """그릴미(캐묻기) 상태. "start": 이번 질문에서 시작, 숫자: 앞 답이 질문 묶음으로 끝나서 이어 가는 중(물은 횟수), None: 아님"""
    if not messages:
        return None
    if messages[-1].get("grill"):
        return "start"
    n = 0
    for m in reversed(messages[:-1]):
        if m.get("role") == "assistant":
            if not ASK_RE.search(str(m.get("text") or "")):
                break
            n += 1
    return n or None


def interview_type_state(messages):
    """이 대화에서 면접 유형을 이미 물었는지와 고른 답. (물었는지, 고른 유형 또는 None)"""
    asked, chosen = False, None
    for i, m in enumerate(messages):
        if m.get("role") != "assistant":
            continue
        for _, opts in choice_blocks(m.get("text")):
            if sum(1 for o in opts if o in IV_TYPES) < 2:
                continue
            asked = True
            nxt = next((x for x in messages[i + 1:] if x.get("role") == "user"), None)
            t = re.sub(r"\s+", " ", str((nxt or {}).get("text") or "")).strip()
            for o in opts:
                if t and (o in t or (len(t) >= 2 and t in o)):
                    chosen = o
                    break
    return asked, chosen


# ---------- 대화를 글로 ----------
def stamp(iso):
    d = parse_iso(iso)
    if not d:
        return ""
    k = d.astimezone(KST)
    return "%d-%02d-%02d %02d:%02d" % (k.year, k.month, k.day, k.hour, k.minute)


def msg_notes(m):
    notes = []
    if m.get("role") == "user":
        if m.get("plan"):
            notes.append("계획 먼저 보기")
        if m.get("grill"):
            notes.append("그릴미")
        t = m.get("task") if isinstance(m.get("task"), dict) else None
        if t:
            head = re.sub(r"\s+", " ", str(t.get("text") or "")).strip()
            notes.append("%s 부탁, 대상 글 %d자: %s" % (TASK_NAMES.get(t.get("kind"), "부탁"), len(str(t.get("text") or "")), head[:50] + ("…" if len(head) > 50 else "")))
        if isinstance(m.get("voice"), dict) and m["voice"].get("secs"):
            notes.append("말로 답함 %s초" % m["voice"]["secs"])
        if m.get("refs"):
            notes.append("참고 대화 %d개 붙임" % len(m["refs"]))
        if m.get("iv"):
            notes.append("모의 면접 답변")
    else:
        ev = m.get("eval")
        if isinstance(ev, dict) and ev.get("score"):
            notes.append("면접 평가 %s/5점" % ev["score"])
        nx = clean_next(m.get("next"))
        if nx:
            notes.append("이어서 물어볼 질문으로 내놓은 것: " + " / ".join(nx))
        for s in m.get("schedule") or []:
            if isinstance(s, dict):
                notes.append("예약함: %s · %s" % (s.get("title", ""), s.get("when", "")))
    return notes


def msg_block(m, clip_n=0, with_time=False):
    who = "지원자" if m.get("role") == "user" else "Claude"
    head = "[%s%s]" % (who, (" " + stamp(m.get("at"))) if with_time and m.get("at") else "")
    text = clip(m.get("text", ""), clip_n) if clip_n else str(m.get("text", ""))
    out = [head, text]
    names = [f.get("name", "") for f in m.get("files") or [] if isinstance(f, dict)]
    if names:
        out.append("(파일: %s)" % ", ".join(names))
    notes = msg_notes(m)
    if notes:
        out.append("(%s)" % "; ".join(notes))
    if m.get("stopped"):
        out.append("(지원자가 여기서 답을 멈췄음)")
    return "\n".join(out)


def transcript(messages, clip_n=0, with_time=False):
    return "\n\n".join(msg_block(m, clip_n, with_time) for m in messages)


# ---------- 답 글 ----------
def whole_answer(final, blocks, short=200, long=600):
    """Claude Code 는 마지막 메시지의 글만 결과로 준다. 긴 답을 쓴 뒤 도구를 한 번 더 쓰고 한마디로 끝내면 그 한마디만 남으므로,
    결과가 아주 짧은데 앞서 쓴 긴 글이 있으면 그 글을 앞에 붙인다."""
    final = str(final or "")
    if not final.strip() or len(final.strip()) >= short:
        return final
    big = next((str(b) for b in reversed(list(blocks or [])) if len(str(b)) >= long and str(b).strip() not in final), "")  # 가장 나중에 쓴 긴 글
    return (big.rstrip() + "\n\n" + final.strip()) if big else final


# ---------- 긴 대화 요약 ----------
# ---------- 과정 보기 ----------
# 답을 쓰는 동안 Claude 가 한 일의 차례. 한 줄은 [종류, 내용, 시작한 지 몇 초, 횟수].
# 종류는 화면의 진행 상태와 같다(site, docs, file, web, work, make, setup). sum 은 긴 대화 요약, more 는 줄 수 상한을 넘은 나머지.
STEP_KINDS = ("site", "docs", "file", "web", "work", "make", "setup", "sum", "more")
STEP_MAX = 30
STEP_TEXT = 60


def _step_text(s):
    """한 줄로 펴고 길면 끝을 줄인다. 짝 잃은 반쪽 글자는 뺀다(저장할 때 죽지 않게)."""
    s = " ".join(str(s or "").split()).encode("utf-8", "ignore").decode("utf-8")
    return s if len(s) <= STEP_TEXT else s[:STEP_TEXT - 1] + "…"


def add_step(steps, kind, detail, sec):
    """과정에 한 줄을 넣는다. 바로 앞 줄과 같은 일이면 횟수만 올리고, 줄이 너무 많으면 나머지는 한 줄(more)에 센다."""
    if kind not in STEP_KINDS:
        kind = "work"
    detail = _step_text(detail)
    sec = max(0, int(sec or 0))
    if steps and steps[-1][0] == kind and steps[-1][1] == detail:
        steps[-1][3] += 1
    elif steps and steps[-1][0] == "more":
        steps[-1][3] += 1
    elif len(steps) >= STEP_MAX:
        steps.append(["more", "", sec, 1])
    else:
        steps.append([kind, detail, sec, 1])
    return steps


def clean_steps(raw):
    """저장하기 전에 과정의 모양을 다시 확인한다. 모양이 다른 줄은 버린다."""
    out = []
    for x in raw if isinstance(raw, list) else []:
        if not (isinstance(x, (list, tuple)) and len(x) == 4 and x[0] in STEP_KINDS and isinstance(x[1], str)):
            continue
        try:
            sec, n = max(0, int(x[2])), max(1, int(x[3]))
        except (TypeError, ValueError):
            continue
        out.append([x[0], _step_text(x[1]), sec, n])
        if len(out) > STEP_MAX:   # 상한까지의 줄과 나머지를 센 한 줄
            break
    return out


COMPACT_AT = 60000   # 대화 글이 이보다 길면 앞부분을 요약한다
KEEP_LAST = 6        # 요약하지 않고 그대로 둘 마지막 메시지 수
HARD_MAX = 120000    # 요약한 뒤에도 이보다 길면 메시지를 줄여 넣는다
SUMMARY_MAX = 12000


def valid_summary(s, n):
    return (isinstance(s, dict) and isinstance(s.get("upto"), int) and not isinstance(s.get("upto"), bool)
            and 0 <= s["upto"] < n and isinstance(s.get("text"), str) and bool(s["text"].strip()))


def history_plan(history, summary, limit=COMPACT_AT, keep=KEEP_LAST):
    """지난 대화(이번 질문 빼고)를 어떻게 넣을지. need 이면 base~upto 를 새로 요약한다."""
    s = summary if valid_summary(summary, len(history)) else None
    base = s["upto"] + 1 if s else 0
    size = (len(s["text"]) if s else 0) + len(transcript(history[base:]))
    if size > limit and len(history) - base > keep:
        return {"summary": s, "base": base, "need": True, "upto": len(history) - keep - 1, "size": size}
    return {"summary": s, "base": base, "need": False, "upto": None, "size": size}


def summary_input(history, summary, base, upto, per_msg=8000, total=300000):
    parts = []
    if summary:
        parts.append("## 앞서 만든 요약(%d번째 메시지까지)\n%s" % (summary["upto"] + 1, summary["text"]))
    parts.append("## 이어지는 대화(%d~%d번째 메시지)\n%s" % (base + 1, upto + 1, transcript(history[base:upto + 1], clip_n=per_msg)))
    return clip("\n\n".join(parts), total)


def history_text(history, summary, hard=HARD_MAX):
    """(프롬프트에 넣을 지난 대화 글, 너무 길어서 줄였는지)"""
    s = summary if valid_summary(summary, len(history)) else None
    rest = history[s["upto"] + 1:] if s else history

    def build(clip_n):
        body = transcript(rest, clip_n=clip_n)
        if not s:
            return body
        return "## 앞부분 요약(1~%d번째 메시지)\n%s\n\n## 그 뒤 대화\n%s" % (s["upto"] + 1, s["text"], body or "없음")
    text = build(0)
    if len(text) <= hard:
        return text, False
    for n in (20000, 10000, 5000, 2500):
        text = build(n)
        if len(text) <= hard:
            return text, True
    return clip(text, hard), True


# ---------- 폴더 ----------
def folder_chain(folders, fid):
    """대화가 든 폴더와 그 상위 폴더. [상위, 폴더] 또는 [폴더] 또는 []"""
    fm = {f.get("id"): f for f in folders or [] if isinstance(f, dict) and f.get("id")}
    f = fm.get(fid) if fid else None
    if not f:
        return []
    p = fm.get(f.get("parent")) if f.get("parent") else None
    if p and not p.get("parent") and p.get("id") != f.get("id"):
        return [p, f]
    return [f]


def folder_path(folders, fid, sep="/"):
    return sep.join(str(f.get("name") or "") for f in folder_chain(folders, fid))


# ---------- 다른 대화(chats/) ----------
def conv_markdown(conv, meta, path):
    msgs = conv.get("messages") or []
    lines = ["# " + str(meta.get("title") or "제목 없음"),
             "폴더: %s · 시작: %s · 마지막: %s · 번호: %s" % (path or "없음", stamp(meta.get("created") or conv.get("created")), stamp(meta.get("updated")), meta.get("id") or conv.get("id"))]
    fk = conv.get("forked")
    if isinstance(fk, dict) and fk.get("from"):
        lines.append("갈래: %s 대화에서 갈라져 나옴" % fk["from"])
    s = conv.get("summary")
    if valid_summary(s, len(msgs)):
        lines.append("\n## 앞부분 요약(1~%d번째 메시지)\n%s" % (s["upto"] + 1, s["text"]))
    lines.append("")
    lines.append(transcript(msgs, with_time=True))
    return "\n".join(lines) + "\n"


def chats_index(rows):
    """rows: (폴더 경로, 제목, 마지막 날짜, 번호, 파일, 메시지 수)"""
    esc = lambda s: str(s or "").replace("|", "/").replace("\n", " ")
    out = ["# 다른 대화 목록", "", "| 폴더 | 제목 | 마지막 | 번호 | 메시지 | 파일 |", "|---|---|---|---|---|---|"]
    rows = sorted(rows, key=lambda r: str(r[2] or ""), reverse=True)  # 폴더별로, 폴더 안에서는 최근 것부터
    for r in sorted(rows, key=lambda r: r[0] or "~"):
        out.append("| %s | %s | %s | %s | %d | %s |" % (esc(r[0] or "없음"), esc(r[1]), esc(r[2]), r[3], r[5], esc(r[4])))
    return "\n".join(out) + "\n"


def ref_context(conv, meta, path, budget=12000, per_msg=5000):
    """참고 대화 하나: 요약과 메시지(최근 것부터 예산만큼)"""
    msgs = conv.get("messages") or []
    head = "### %s (번호 %s, 폴더 %s, 마지막 %s)" % (meta.get("title") or "제목 없음", meta.get("id") or conv.get("id"), path or "없음", stamp(meta.get("updated")))
    parts = [head]
    s = conv.get("summary")
    rest = msgs
    if valid_summary(s, len(msgs)):
        parts.append("요약(1~%d번째 메시지)\n%s" % (s["upto"] + 1, clip(s["text"], budget // 2)))
        rest = msgs[s["upto"] + 1:]
    left = budget - sum(len(p) for p in parts)
    picked = []
    for m in reversed(rest):
        b = msg_block(m, clip_n=min(per_msg, max(500, left)))
        if picked and len(b) > left:
            break
        picked.append(b)
        left -= len(b)
        if left <= 0:
            break
    skipped = len(rest) - len(picked)
    if skipped > 0 and not valid_summary(s, len(msgs)) and rest:
        first = msg_block(rest[0], clip_n=1500)
        parts.append(first)
        if skipped > 1:
            parts.append("…(메시지 %d개 생략)…" % (skipped - 1))
    elif skipped > 0:
        parts.append("…(메시지 %d개 생략)…" % skipped)
    parts.extend(reversed(picked))
    return "\n\n".join(parts)


# ---------- 답변 모음(bank/) ----------
def bank_export(bank):
    """(목록 글, [(파일 이름, 내용)])"""
    items = [(k, v) for k, v in (bank or {}).items() if isinstance(v, dict) and str(v.get("text") or "").strip()]
    items.sort(key=lambda kv: (str(kv[1].get("company") or "~"), str(kv[1].get("at") or "")))
    rows, files = [], []
    for i, (k, v) in enumerate(items, 1):
        company = str(v.get("company") or "공통").strip()
        q = re.sub(r"\s+", " ", str(v.get("question") or "")).strip() or "문항 없음"
        text = str(v.get("text") or "")
        name = "%03d_%s.md" % (i, safe_name(company, 30))
        lim = ""
        if v.get("limit"):
            lim = " / 제한 %s %s%s" % (v.get("unit") or "공백 포함", v["limit"], "바이트" if v.get("unit") == "바이트" else "자")
        rows.append("| %d | %s | %s | %d자%s | %s |" % (i, company.replace("|", "/"), q[:120].replace("|", "/"), len(text.replace("\r", "")), lim, name))
        files.append((name, "# %s · %s\n저장: %s · 공백 포함 %d자%s · 번호 %s\n\n%s\n" % (company, q, stamp(v.get("u") or v.get("at")), len(text.replace("\r", "")), lim, k, text)))
    head = ["# 답변 모음 목록", "", "| 번호 | 회사 | 문항 | 글자 수 | 파일 |", "|---|---|---|---|---|"]
    return "\n".join(head + rows) + "\n", files


# ---------- 일정(calendar.md) ----------
def calendar_md(fav, cal, sched, now, days=200):
    today = now.astimezone(KST).date()
    until = today + timedelta(days=days)
    rows = []

    def dday(d):
        n = (d - today).days
        return "오늘" if n == 0 else "D-%d" % n

    status = []
    for pid, f in (fav or {}).items():
        if not isinstance(f, dict):
            continue
        snap = f.get("snap") if isinstance(f.get("snap"), dict) else {}
        who = " · ".join(x for x in [str(snap.get("company") or ""), str(snap.get("title") or "")] if x) or str(pid)
        if f.get("state"):
            status.append("- %s: %s" % (who, f["state"]))
        d = parse_day(snap.get("deadline"))
        if d and today <= d <= until:
            rows.append((d, "", "지원 마감", who, ""))
        for x in f.get("dates") or []:
            if not isinstance(x, dict):
                continue
            d = parse_day(x.get("date"))
            if d and today <= d <= until:
                rows.append((d, str(x.get("time") or ""), str(x.get("kind") or "기타"), who, str(x.get("memo") or "")))
    mine = []
    imp = {"high": "중요", "mid": "보통", "low": "낮음"}
    for eid, e in (cal or {}).items():
        if str(eid).startswith("_") or not isinstance(e, dict):
            continue
        d, end = parse_day(e.get("date")), parse_day(e.get("end"))
        if not d or (end or d) < today or d > until:
            continue
        span = (" ~ " + day_text(end)) if end and end != d else ""
        mine.append((d, str(e.get("time") or ""), str(e.get("title") or ""), imp.get(e.get("imp"), ""), str(e.get("memo") or ""), span))
    out = ["# 일정", "지금: %s (한국 시간). 오늘부터 %d일 안의 일정만." % (now_text(now), days), "", "## 지원한 공고(즐겨찾기)"]
    for d, t, kind, who, memo in sorted(rows, key=lambda r: (r[0], r[1])):
        out.append("- %s%s · %s · %s%s · %s" % (day_text(d), (" " + t) if t else "", kind, who, (" · 메모: " + memo[:200]) if memo else "", dday(d)))
    if not rows:
        out.append("- 없음")
    out += ["", "## 내 일정"]
    for d, t, title, im, memo, span in sorted(mine, key=lambda r: (r[0], r[1])):
        out.append("- %s%s%s · %s%s%s · %s" % (day_text(d), span, (" " + t) if t else "", title, (" (%s)" % im) if im else "", (" · 메모: " + memo[:200]) if memo else "", dday(d)))
    if not mine:
        out.append("- 없음")
    out += ["", "## 예약 작업"]
    jobs = [v for v in (sched or {}).values() if isinstance(v, dict) and isinstance(v.get("rule"), dict)]
    for v in sorted(jobs, key=lambda v: str(v.get("next") or "~")):
        try:
            rt = rule_text(v["rule"])
        except (KeyError, ValueError, TypeError):
            rt = "때 모름"
        nx = parse_iso(v.get("next"))
        out.append("- %s · %s · %s%s" % (str(v.get("title") or ""), rt, "켜짐" if v.get("enabled") is not False else "꺼짐", (", 다음 " + when_text(nx)) if nx else ""))
    if not jobs:
        out.append("- 없음")
    if status:
        out += ["", "## 지원 상태(즐겨찾기)"] + status
    return "\n".join(out) + "\n"


# ---------- 점검과 검토에 쓰는 짐작 ----------
LIMIT_TEXT_RE = re.compile(r"(공백\s*(?:포함|제외))?\s*(\d{1,2},\d{3}|\d{2,5})\s*(자|바이트|byte)", re.I)
Q_LINE_RE = re.compile(r"^\s*(?:\d+\s*[.)]\s*)?(?:문항|질문)\s*\d*\s*[:：]\s*(.{5,400})$", re.M)
Q_END_RE = re.compile(r"(기술|작성|서술|설명|소개|말씀|적어)[^\n]{0,30}(시오|십시오|주세요|주십시오|하세요|바랍니다)\.?\s*(\([^)]*\))?\s*$")


def guess_limit(texts):
    """대화에서 글자 수 제한을 짐작한다. (제한, 단위) 또는 (None, None). 최근 글부터 본다."""
    for t in reversed([str(x or "") for x in texts]):
        for m in LIMIT_TEXT_RE.finditer(t):
            n = int(m.group(2).replace(",", ""))
            if not 50 <= n <= 20000:
                continue
            if m.group(3) != "자":
                return n, "바이트"
            return n, ("공백 제외" if m.group(1) and "제외" in m.group(1) else "공백 포함")
    return None, None


def guess_question(texts):
    for t in reversed([str(x or "") for x in texts]):
        m = Q_LINE_RE.search(t)
        if m:
            return m.group(1).strip()
        for line in t.splitlines():
            s = line.strip()
            if 10 <= len(s) <= 400 and Q_END_RE.search(s):
                return s
    return None


def other_companies(text, names, exclude_ids=(), exclude_names=()):
    """글에 남은 다른 회사 이름 후보. names: {이름: 회사 번호}"""
    t = str(text or "")
    ex = [x for x in exclude_names if x]
    found = []
    for n, cid in names.items():
        if not n or cid in exclude_ids or n not in t:
            continue
        if any(n in x or x in n for x in ex):
            continue
        found.append(n)
    found.sort(key=len, reverse=True)
    out = []
    for n in found:
        if not any(n in o for o in out):
            out.append(n)
    return out[:15]
