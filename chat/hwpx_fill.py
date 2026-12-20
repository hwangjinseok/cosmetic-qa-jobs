"""한글 파일(.hwpx)의 문단을 번호로 보고, 번호를 골라 글을 채운다. 표 모양과 서식은 건드리지 않는다.

  python3 tools/hwpx.py list 양식.hwpx              문단 번호, 표 위치, 글을 한 줄씩 출력
  python3 tools/hwpx.py fill 양식.hwpx 값.json 결과.hwpx   값.json 은 {"문단 번호": "넣을 글"}

채우는 방법: 그 문단의 첫 글자 묶음에 글을 넣고 나머지 글자는 지운다. 글자 모양은 그 문단에 있던 것을 그대로 쓴다.
줄 나눔 정보(linesegarray)는 지워서 한글이 열 때 다시 계산하게 한다. 글 안의 줄바꿈은 문단 안 줄바꿈으로 넣는다.
XML 을 다시 쓰지 않고 바뀐 문단의 글자만 갈아 끼우므로 나머지 내용은 원본과 한 글자도 다르지 않다.
"""
import json
import re
import sys
import zipfile
from xml.sax.saxutils import escape

SECTION = re.compile(r"Contents/section(\d+)\.xml$")
TOKEN = re.compile(r"<(/?)hp:(p|tbl|tc)\b[^>]*?(/?)>|<hp:cellAddr\b[^>]*>")
RUN = re.compile(r"<hp:run\b[^>]*?/>|<hp:run\b[^>]*>.*?</hp:run>", re.S)
TEXT = re.compile(r"<hp:t\b[^>]*?/>|<hp:t\b[^>]*>(.*?)</hp:t>", re.S)
LINESEG = re.compile(r"<hp:linesegarray\b[^>]*?/>|<hp:linesegarray\b[^>]*>.*?</hp:linesegarray>", re.S)
ATTR = re.compile(r'(\w+)="(\d+)"')


def sections(z):
    names = [n for n in z.namelist() if SECTION.match(n)]
    return sorted(names, key=lambda n: int(SECTION.match(n).group(1)))


def plain(xml):
    """글자 묶음 안의 글. 줄바꿈과 탭은 글자로 바꾸고 나머지 표시는 뺀다."""
    out = []
    for m in TEXT.finditer(xml):
        t = m.group(1) or ""
        t = re.sub(r"<hp:lineBreak\b[^>]*/?>", "\n", t)
        t = re.sub(r"<hp:tab\b[^>]*/?>", "\t", t)
        t = re.sub(r"<[^>]+>", "", t)
        out.append(t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'").replace("&amp;", "&"))
    return "".join(out)


def paragraphs(xml):
    """다른 문단을 품지 않은 문단(표의 칸 안 문단, 보통 문단)을 차례대로 찾는다.
    돌려주는 값: [{start, end, single, table, row, col}]. 표를 품은 바깥 문단은 채울 수 없어서 뺀다."""
    out, pstack, tables, cells = [], [], [], []
    count = 0
    for m in TOKEN.finditer(xml):
        tag = m.group(0)
        if tag.startswith("<hp:cellAddr"):
            if cells:
                a = dict(ATTR.findall(tag))
                cells[-1]["row"], cells[-1]["col"] = int(a.get("rowAddr", -1)), int(a.get("colAddr", -1))
            continue
        close, name, single = m.group(1) == "/", m.group(2), m.group(3) == "/"
        if name == "tbl":
            if close:
                if tables:
                    tables.pop()
            elif not single:
                count += 1
                tables.append(count)
        elif name == "tc":
            if close:
                if cells:
                    cells.pop()
            elif not single:
                cells.append({"table": tables[-1] if tables else 0, "row": -1, "col": -1})
        elif close:
            if not pstack:
                continue
            p = pstack.pop()
            p["end"] = m.end()
            if not p["nested"]:
                out.append(p)
        else:
            if pstack:
                pstack[-1]["nested"] = True
            p = {"start": m.start(), "end": m.end(), "single": single, "nested": False, "cell": cells[-1] if cells else None}
            if single:
                out.append(p)
            else:
                pstack.append(p)
    out.sort(key=lambda p: p["start"])
    return out


def fill_one(xml, text):
    """문단 하나의 XML 에 글을 넣어 돌려준다."""
    body = escape(text).replace("\r\n", "\n").replace("\n", "<hp:lineBreak/>")
    new = "<hp:t>%s</hp:t>" % body
    if xml.endswith("/>") and "</hp:p>" not in xml:  # <hp:p .../>
        return xml[:-2] + '><hp:run charPrIDRef="0">' + new + "</hp:run></hp:p>"
    xml = LINESEG.sub("", xml)
    state = {"done": False}

    def run(m):
        r = m.group(0)
        if state["done"]:
            return TEXT.sub("<hp:t/>", r)
        state["done"] = True
        if r.endswith("/>") and "</hp:run>" not in r:
            return r[:-2] + ">" + new + "</hp:run>"
        if TEXT.search(r):
            first = {"x": True}

            def t(mm):
                if first["x"]:
                    first["x"] = False
                    return new
                return "<hp:t/>"
            return TEXT.sub(t, r)
        return r[:-len("</hp:run>")] + new + "</hp:run>"

    out = RUN.sub(run, xml)
    if not state["done"]:  # 글자 묶음이 하나도 없는 문단
        head = re.match(r"<hp:p\b[^>]*>", out)
        out = out[:head.end()] + '<hp:run charPrIDRef="0">' + new + "</hp:run>" + out[head.end():]
    return out


def load(path):
    with zipfile.ZipFile(path) as z:
        if not any(SECTION.match(n) for n in z.namelist()):
            raise SystemExit("hwpx 파일이 아니에요(본문 구역이 없음)")
        return [(n, z.read(n).decode("utf-8")) for n in sections(z)]


def listing(path):
    n = 0
    for _, xml in load(path):
        for p in paragraphs(xml):
            n += 1
            c = p["cell"]
            where = "표%d 행%d 열%d" % (c["table"], c["row"] + 1, c["col"] + 1) if c else "-"
            text = plain(xml[p["start"]:p["end"]]).replace("\n", " / ").replace("\t", " ")
            print("%d\t%s\t%s" % (n, where, text))


def fill(path, values, out):
    want = {int(k): str(v) for k, v in values.items()}
    done, n, changed = set(), 0, {}
    for name, xml in load(path):
        ps = paragraphs(xml)
        parts, pos = [], 0
        for p in ps:
            n += 1
            if n in want:
                parts.append(xml[pos:p["start"]])
                parts.append(fill_one(xml[p["start"]:p["end"]], want[n]))
                pos = p["end"]
                done.add(n)
        if pos:
            parts.append(xml[pos:])
            changed[name] = "".join(parts).encode("utf-8")
    missing = sorted(set(want) - done)
    if missing:
        raise SystemExit("없는 문단 번호: %s" % ", ".join(map(str, missing)))
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(out, "w") as zout:
        for info in zin.infolist():  # 차례와 압축 방식을 그대로 둔다(mimetype 은 맨 앞, 압축 없이)
            data = changed.get(info.filename)
            zout.writestr(info, zin.read(info.filename) if data is None else data, compress_type=info.compress_type)
    print("채운 문단 %d개 → %s" % (len(done), out))


def main(argv):
    if len(argv) == 3 and argv[1] == "list":
        listing(argv[2])
    elif len(argv) == 5 and argv[1] == "fill":
        with open(argv[3], encoding="utf-8") as f:
            values = json.load(f)
        if not isinstance(values, dict) or not values:
            raise SystemExit('값.json 은 {"문단 번호": "넣을 글"} 모양이어야 해요')
        fill(argv[2], values, argv[4])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv)
