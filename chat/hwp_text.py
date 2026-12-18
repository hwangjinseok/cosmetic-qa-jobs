"""한글 파일(.hwp, .hwpx)에서 글자만 뽑아 출력한다.

    python3 tools/hwp_text.py 파일.hwp

.hwp(HWP 5)는 olefile로 본문 구역을 풀어 문단 글자를 읽고, .hwpx는 압축 안 XML에서 글자를 읽는다.
배포용이나 암호가 걸린 문서는 읽을 수 없다.
"""
import re
import struct
import sys
import zipfile
import zlib
from xml.etree import ElementTree


def own_text(p):
    """문단 자신의 글자만(표나 글상자 안 문단은 따로 나온다). 줄바꿈, 탭 뒤에 이어지는 글자도 잇는다."""
    out = []
    for run in p:
        if not run.tag.endswith("}run"):
            continue
        for t in run:
            if not t.tag.endswith("}t"):
                continue
            out.append(t.text or "")
            for c in t:
                out.append("\n" if c.tag.endswith("}lineBreak") else "\t" if c.tag.endswith("}tab") else " " if c.tag.endswith(("}nbSpace", "}fwSpace")) else "")
                out.append(c.tail or "")
    return "".join(out)


def hwpx_text(path):
    out = []
    with zipfile.ZipFile(path) as z:
        names = sorted((n for n in z.namelist() if re.match(r"Contents/section\d+\.xml$", n)), key=lambda n: int(re.search(r"\d+", n).group()))
        for n in names:
            root = ElementTree.fromstring(z.read(n))
            for p in root.iter():
                if p.tag.endswith("}p"):
                    out.append(own_text(p))
    return "\n".join(out)


def para_text(data):
    # HWPTAG_PARA_TEXT 안의 제어 문자를 걸러 낸다. 8칸짜리 확장 제어 문자는 건너뛴다.
    chars = []
    i = 0
    n = len(data) // 2
    while i < n:
        c = struct.unpack_from("<H", data, i * 2)[0]
        if c in (0, 10, 13):
            if c in (10, 13):
                chars.append("\n")
            i += 1
        elif c < 32:
            if c in (9,):
                chars.append("\t")
                i += 8
            elif c in (1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23):
                i += 8
            else:
                if c in (30, 31):
                    chars.append(" ")
                i += 1
        else:
            chars.append(chr(c))
            i += 1
    return "".join(chars)


def hwp_text(path):
    import olefile

    f = olefile.OleFileIO(path)
    header = f.openstream("FileHeader").read()
    props = struct.unpack_from("<I", header, 36)[0]
    if props & 0x2:
        raise SystemExit("암호가 걸린 문서라 읽을 수 없어요")
    if props & 0x4:
        raise SystemExit("배포용 문서라 읽을 수 없어요")
    compressed = bool(props & 0x1)
    sections = sorted(
        (d for d in f.listdir() if len(d) == 2 and d[0] == "BodyText" and d[1].startswith("Section")),
        key=lambda d: int(d[1][7:] or 0),
    )
    out = []
    for d in sections:
        data = f.openstream(d).read()
        if compressed:
            data = zlib.decompress(data, -15)
        i = 0
        while i + 4 <= len(data):
            h = struct.unpack_from("<I", data, i)[0]
            tag, size = h & 0x3FF, (h >> 20) & 0xFFF
            i += 4
            if size == 0xFFF:
                size = struct.unpack_from("<I", data, i)[0]
                i += 4
            if tag == 67:  # HWPTAG_PARA_TEXT
                out.append(para_text(data[i:i + size]).rstrip("\n"))
            i += size
    return "\n".join(out)


def main():
    if len(sys.argv) < 2:
        raise SystemExit("사용법: python3 hwp_text.py 파일.hwp")
    path = sys.argv[1]
    if zipfile.is_zipfile(path):
        text = hwpx_text(path)
    else:
        text = hwp_text(path)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    sys.stdout.write(text.strip() + "\n")


if __name__ == "__main__":
    main()
