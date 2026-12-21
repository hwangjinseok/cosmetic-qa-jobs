"""식약처 「화장품 GMP 적합업소 현황」 게시물의 PDF 를 받아 원본 표(collector/sources/gmp_YYYYMMDD.json)로 바꾼다.

식약처 게시판(정책정보 > 화장품 > 제조품질관리기준)에 새 현황 글이 올라왔을 때만 받는다.
받은 표는 지난 원본과 견줘서, 띄어쓰기만 다른 행은 지난 것을 그대로 두고 새 행과 바뀐 행만 넣는다.
표를 제대로 읽지 못했으면(행이 줄었음, 번호가 이어지지 않음, 날짜 모양이 다름) 아무것도 쓰지 않고 실패로 끝낸다.

  python collector/gmp_fetch.py            새 글이 있으면 받아서 원본 표와 companies_gmp.json 을 만든다
  python collector/gmp_fetch.py 파일.pdf   받아 둔 PDF 로 원본 표만 만들어 본다(시험용, 쓰지 않고 결과만 알린다)

PDF 는 PyMuPDF(pip install pymupdf)로 읽는다.
"""
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import gmp
import store

ROOT = Path(__file__).resolve().parent.parent
SOURCES = Path(__file__).resolve().parent / "sources"
STATE = SOURCES / "gmp_state.json"   # {"seq": 받은 글 번호, "base": 기준일}

USER_AGENT = "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)"
BOARD = "https://www.mfds.go.kr/brd/m_647/"
TITLE = "화장품 GMP 적합업소 현황"
HEAD = ["No.", "제조업소명", "소재지", "일자", "비고"]
MAX_PDF = 20 * 1024 * 1024
DAY = re.compile(r"\d{4}\.\d{1,2}\.\d{1,2}\.?")


VIA = []   # 이번에 어떻게 받았는지(direct 바로, relay 첨삭 서버를 거쳐). lists_run.json 에 남긴다


def note(key, value):
    """실행 설정에 넘길 값(lists.yml 이 lists_run.json 에 옮겨 적는다)"""
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write("%s=%s\n" % (key, re.sub(r"[^0-9A-Za-z가-힣 .,:()_-]", " ", str(value))[:80]))


def read(req, limit, timeout):
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise ValueError("받은 것이 너무 큼")
    return data


def relay_base():
    """첨삭 서버 주소(docs/data/chat_api.json). 그 서버의 /relay/gmp 가 식약처 게시판을 대신 받아 준다."""
    try:
        url = str(json.loads((ROOT / "docs" / "data" / "chat_api.json").read_text(encoding="utf-8"))["url"]).rstrip("/")
    except (OSError, ValueError, KeyError):
        return ""
    return url if re.fullmatch(r"https://[a-z0-9.-]+\.workers\.dev", url) else ""


def get(url, relay="", limit=4 * 1024 * 1024):
    """식약처에서 바로 받는다. 안 되면(식약처는 GitHub 서버의 접속을 받지 않는다) 첨삭 서버를 거쳐 받는다.
    relay 는 그 서버에 넘길 값(p=list, p=view&seq=번호, p=file&seq=번호&n=파일 차례&b=게시판 번호). 열쇠는 GMP_RELAY_KEY 로 받는다."""
    try:
        data = read(urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Referer": BOARD + "list.do"}), limit, 15)
        VIA.append("direct")
        return data
    except (OSError, ValueError):
        key, base = os.environ.get("GMP_RELAY_KEY") or "", relay_base()
        if not (key and base and relay):
            raise
    print("바로 받지 못해 첨삭 서버를 거쳐 받음", flush=True)
    req = urllib.request.Request(base + "/relay/gmp?" + relay, headers={"User-Agent": USER_AGENT, "X-Relay-Key": key})
    for i in range(3):
        try:
            data = read(req, limit, 60)
            VIA.append("relay")
            return data
        except urllib.error.HTTPError as e:
            if e.code != 404 or i == 2:   # 404: 서버가 아직 새 판으로 바뀌지 않은 때(같이 올린 직후). 잠시 뒤 다시 한다
                raise
            time.sleep(40)


def sq(s):
    return re.sub(r"\s+", "", s or "")


def latest_seq(list_html):
    """게시판 목록에서 제목이 「화장품 GMP 적합업소 현황」인 글 가운데 가장 새 글의 번호"""
    seqs = []
    for m in re.finditer(r'<a[^>]+href="[^"]*view\.do\?[^"]*?seq=(\d+)[^"]*"[^>]*>(.*?)</a>', list_html, re.S):
        if sq(html.unescape(re.sub(r"<[^>]+>", "", m.group(2)))).startswith(sq(TITLE)):
            seqs.append(int(m.group(1)))
    return max(seqs) if seqs else 0


def file_links(view_html, seq):
    """글에 붙은 파일을 받는 주소들(같은 글의 것만)"""
    out = []
    for m in re.finditer(r'href="([^"]*down\.do\?[^"]*)"', view_html):
        url = urllib.parse.urljoin(BOARD, html.unescape(m.group(1)))
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        if url.startswith(BOARD) and q.get("seq") == [str(seq)] and url not in out:
            out.append(url)
    return out


def join(lines):
    """칸 안에서 줄이 바뀐 글을 한 줄로. 괄호로 시작하는 줄은 앞말에 붙인다."""
    out = ""
    for line in lines:
        line = re.sub(r"\s+", " ", line).strip()
        if line:
            out += ("" if not out or line.startswith("(") else " ") + line
    return out


def cell_text(page, box):
    """칸 안의 낱말을 위치대로 줄을 맞춰 읽는다. 표 읽기가 한 칸을 두 행으로 쪼개는 때에도 글이 온전하다."""
    lines = []
    for w in sorted(page.get_text("words", clip=box), key=lambda w: ((w[1] + w[3]) / 2, w[0])):
        y = (w[1] + w[3]) / 2
        if lines and abs(lines[-1][0] - y) < 4:
            lines[-1][1].append(w)
        else:
            lines.append((y, [w]))
    return join(" ".join(w[4] for w in sorted(ws, key=lambda w: w[0])) for _, ws in lines)


def read_pdf(data):
    """(기준일 YYYYMMDD 또는 "", 행 목록). 행은 [No., 제조업소명, 소재지, 일자, 비고]"""
    import fitz
    doc = fitz.open(stream=data, filetype="pdf")
    rows, base = [], ""
    for page in doc:
        if not base:
            m = re.search(r"기준\s*[:：]\s*(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})", page.get_text())
            base = "%04d%02d%02d" % tuple(int(x) for x in m.groups()) if m else ""
        for tb in page.find_tables().tables:
            for row in tb.rows:
                if len(row.cells) != len(HEAD) or not all(row.cells):
                    continue
                # 칸의 위아래는 행 전체로 잡는다. 글꼴이 섞인 칸은 표 읽기가 위아래 둘로 쪼개서, 칸 상자만 쓰면 글자가 잘린다
                cells = [cell_text(page, (c[0], row.bbox[1], c[2], row.bbox[3])) for c in row.cells]
                if re.fullmatch(r"\d+", cells[0]):
                    rows.append(cells)
    return base, rows


def check(rows, old):
    """읽은 표가 믿을 만한지. 문제가 있으면 그 까닭, 없으면 빈 글"""
    if len(rows) < max(100, len(old)):
        return "행이 줄었음(%d행, 지난 표 %d행)" % (len(rows), len(old))
    if [r[0] for r in rows] != [str(i) for i in range(1, len(rows) + 1)]:
        return "번호가 1부터 이어지지 않음"
    for r in rows:
        if not r[1] or not r[2] or not DAY.fullmatch(r[3]):
            return "칸이 비었거나 날짜 모양이 다름(%s번)" % r[0]
    if len(rows) > len(old) + 60:
        return "새 행이 너무 많음(%d행)" % (len(rows) - len(old))
    return ""


def merge(rows, old):
    """띄어쓰기만 다른 행은 지난 표의 것을 그대로 둔다. (합친 행, 새 행 수, 바뀐 행 수)"""
    by_no = {r[0]: r for r in old}
    out, added, changed = [], 0, 0
    for r in rows:
        o = by_no.get(r[0])
        if o and [sq(c) for c in o] == [sq(c) for c in r]:
            out.append(o)
            continue
        out.append(r)
        added += not o
        changed += bool(o)
    return out, added, changed


def old_rows():
    files = sorted(SOURCES.glob("gmp_2*.json"))
    return json.loads(files[-1].read_text(encoding="utf-8"))[1:] if files else []


def load_state():
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def fail(why):
    """실패한 까닭을 알리고(실행 설정이 lists_run.json 에 옮겨 적는다) 1 을 돌려준다"""
    print("GMP 현황:", why, flush=True)
    note("why", why)
    return 1


def main():
    try:
        return run()
    except (OSError, ValueError) as e:   # 접속이 안 되거나(시간 초과, 거절) 받은 것이 이상할 때
        VIA.append("fail")
        return fail("접속 실패 %s %s" % (type(e).__name__, str(getattr(e, "reason", "") or e)[:50]))
    finally:
        note("via", " ".join(sorted(set(VIA))))


def run():
    if len(sys.argv) > 1:   # 받아 둔 PDF 로 읽기만 해 본다
        base, rows = read_pdf(Path(sys.argv[1]).read_bytes())
        old = old_rows()
        why = check(rows, old)
        merged, added, changed = merge(rows, old)
        print(f"기준일 {base or '없음'}, {len(rows)}행, 새 행 {added}, 바뀐 행 {changed}" + (f", 문제: {why}" if why else ""))
        return 1 if why else 0
    seq = latest_seq(get(BOARD + "list.do", "p=list").decode("utf-8", "replace"))
    if not seq:
        return fail("게시판 목록에서 현황 글을 찾지 못함")
    state = load_state()
    if seq == state.get("seq"):
        print("새 현황 없음")
        return 0
    view = get(BOARD + "view.do?seq=%d" % seq, "p=view&seq=%d" % seq).decode("utf-8", "replace")
    pdf = b""
    for url in file_links(view, seq)[:6]:
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        n, b = (q.get("file_seq") or [""])[0], (q.get("brd_id") or [""])[0]
        ok = re.fullmatch(r"[1-9]", n) and re.fullmatch(r"[a-z]{2,5}\d{2,6}", b)
        data = get(url, "p=file&seq=%d&n=%s&b=%s" % (seq, n, b) if ok else "", MAX_PDF)
        if data[:5] == b"%PDF-":
            pdf = data
            break
    if not pdf:
        return fail("글에 PDF 파일이 없음")
    base, rows = read_pdf(pdf)
    note("rows", len(rows))
    if not base:
        m = re.search(r"작성일[^0-9]{0,80}(\d{4})-(\d{2})-(\d{2})", view)
        base = "".join(m.groups()) if m else ""
    old = old_rows()
    why = check(rows, old) or ("" if base else "기준일을 찾지 못함")
    if why:
        return fail("표를 그대로 둠 " + why)
    merged, added, changed = merge(rows, old)
    if added or changed or not old:
        store.write_text(SOURCES / ("gmp_%s.json" % base), json.dumps([HEAD] + merged, ensure_ascii=False, indent=0) + "\n")
    print(f"기준일 {base}, {len(rows)}행, 새 행 {added}, 바뀐 행 {changed}")
    gmp.main()   # 회사 목록을 만들지 못하면 여기서 끝나고, 다음 달에 이 글을 다시 받는다
    store.write_text(STATE, json.dumps({"seq": seq, "base": "%s-%s-%s" % (base[:4], base[4:6], base[6:])}, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
