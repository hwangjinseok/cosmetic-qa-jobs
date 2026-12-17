"""자기소개서 첨삭 및 면접 준비 탭의 답을 쓴다. GitHub Actions(answer.yml)에서 돈다.

비공개 저장소(private/)의 대화와 서류를 읽고, 질문에 나온 회사의 사이트 자료를 붙여
Claude Code(구독 토큰)로 답을 쓴 뒤 다시 비공개 저장소에 저장한다.
공개 저장소에서 돌기 때문에 대화, 서류, 답의 내용은 로그에 찍지 않는다.
"""
import html
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "docs"
DATA = SITE / "data"
PRIV = ROOT / "private"
WORK = ROOT / "work"

MODELS = {"fable", "opus", "sonnet", "haiku"}
EFFORTS = {"low", "medium", "high", "xhigh", "max"}
FALLBACK = {"fable": "opus", "opus": "sonnet", "sonnet": "haiku"}
NO_EFFORT = {"haiku"}

BASE_PROMPT = """너는 화장품 QA(품질보증), QC 직무 신입 지원자 한 사람의 취업 준비를 돕는다.
질문은 이 사람이 만든 채용 정보 사이트의 "자기소개서 첨삭 및 면접 준비" 탭에서 온다.
자기소개서 첨삭, 면접 예상 질문과 답변 연습, 회사와 직무, 용어 질문 등 무엇이든 답한다.

자료
- 메시지의 "참고 자료"에 지원자가 저장한 서류와, 대화에 나온 회사의 사이트 자료(회사 정보, 기업조사, 기출 자기소개서 문항, 문항별 작성 팁)가 들어 있다.
- 더 필요하면 작업 폴더의 파일을 Read, Grep, Glob으로 찾는다.
  site/company/ 회사별 기업조사(파일 이름이 회사 이름)
  site/guide.txt 용어와 면접 질문, site/essay.txt 자기소개서 작성 팁, site/keywords.txt 우대사항
  site/data/ 원본 데이터: essays.json 기출 문항, essay_tips.json 작성 팁, companies.json, company_info.json, postings.json 채용 공고
  docs/ 지원자가 저장한 서류 전체
- 자료에 없는 최신 정보(최근 소식, 지금 열린 공고 등)가 꼭 필요할 때만 WebSearch를 쓰고, 쓴 경우 출처를 적는다.

출력 형식
- 한국어 마크다운. 제목은 ##, ### 만 쓴다.
- 자기소개서 첨삭본처럼 그대로 제출하거나 말할 글 전체는 반드시 아래처럼 코드 블록에 넣는다. 화면에서 글자 수, 복사, 서류 저장 버튼이 붙는다.
  ```첨삭본 ① 제시한 방향
  (본문)
  ```
  첨삭본은 "첨삭본"으로, 면접 답변 예시는 "답변"으로 블록 첫 줄을 시작한다. 블록 본문에는 마크다운 기호를 쓰지 않는다.
- 글자 수 제한이 있으면 첨삭본은 제한의 90~100%로 맞춘다. 기준이 따로 없으면 공백 포함 글자 수로 본다.
- 이 탭은 답을 한 번에 보여 준다. 되묻기만 하고 끝내지 말고, 할 수 있는 만큼 답한 뒤 필요한 것을 묻는다.
"""


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def load(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def save(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def html_text(s):
    s = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", s, flags=re.S | re.I)
    s = re.sub(r"</(p|li|h[1-6]|tr|div|section|dt|dd|table|ul|ol)>", "\n", s, flags=re.I)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"</t[dh]>", " | ", s, flags=re.I)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    s = re.sub(r"[ \t]+", " ", s)
    return re.sub(r"\n\s*\n+", "\n", s).strip()


def safe_name(s):
    return re.sub(r'[\\/:*?"<>|\s]+', "_", s).strip("_")[:60] or "문서"


# ---------- 회사 찾기 ----------
def company_index():
    names = {}  # 이름 -> id
    curated = load(DATA / "companies.json", []) or []
    for c in curated:
        for n in [c.get("name")] + list(c.get("aliases") or []):
            if n and len(n) >= 2:
                names.setdefault(n, c["id"])
    essays = (load(DATA / "essays.json", {}) or {}).get("companies", {})
    for cid, v in essays.items():
        n = v.get("name")
        if n and len(n) >= 3:
            names.setdefault(n, cid)
    for c in load(DATA / "companies_auto.json", []) or []:
        n = c.get("name")
        if n and len(n) >= 3 and not c.get("not_cosmetic"):
            names.setdefault(n, c["id"])
    return names


def find_companies(texts, limit=3):
    names = company_index()
    hits = {}
    for i, t in enumerate(texts):  # 뒤쪽(최근) 글일수록 앞에 둔다
        for n, cid in names.items():
            if n in t:
                pos = t.rfind(n)
                score = (i, len(n), pos)
                if cid not in hits or score > hits[cid]:
                    hits[cid] = score
    ordered = sorted(hits, key=lambda c: hits[c], reverse=True)
    return ordered[:limit]


def company_context(cid):
    curated = {c["id"]: c for c in load(DATA / "companies.json", []) or []}
    auto = {c["id"]: c for c in load(DATA / "companies_auto.json", []) or []}
    info = (load(DATA / "company_info.json", {}) or {}).get(cid) or {}
    essays = (load(DATA / "essays.json", {}) or {}).get("companies", {}).get(cid) or {}
    tips = (load(DATA / "essay_tips.json", {}) or {}).get("companies", {}).get(cid) or []
    base = curated.get(cid) or auto.get(cid) or {}
    name = base.get("name") or essays.get("name") or info.get("name") or cid
    out = ["### " + name]
    rows = []
    for k, label in [("group", "규모"), ("type", "구분"), ("business", "사업"), ("site", "사업장"), ("hiring", "채용 시기"), ("process", "전형")]:
        if base.get(k):
            rows.append("- %s: %s" % (label, base[k]))
    for k, label in [("industry", "업종"), ("employees", "직원 수"), ("revenue", "매출"), ("founded", "설립"), ("desc", "소개")]:
        if info.get(k):
            rows.append("- %s: %s" % (label, info[k]))
    pay = info.get("pay") or {}
    if pay.get("avg"):
        rows.append("- 평균 연봉(%s년, 만원): %s" % (pay.get("year", ""), pay["avg"]))
    if rows:
        out.append("회사 정보\n" + "\n".join(rows))
    page = DATA / "company" / (cid + ".html")
    if page.exists():
        out.append("기업조사\n" + html_text(page.read_text(encoding="utf-8"))[:12000])
    items = sorted(essays.get("items") or [], key=lambda x: (x.get("year") or 0, x.get("half") or ""), reverse=True)[:12]
    if items:
        lines = []
        for it in items:
            head = " ".join(str(x) for x in [it.get("year"), it.get("half"), it.get("kind"), it.get("job")] if x)
            qs = "; ".join("%s(%s자)" % (q[0], q[1]) if len(q) > 1 and q[1] else q[0] for q in it.get("qs") or [])
            lines.append("- %s: %s" % (head, qs))
        out.append("기출 자기소개서 문항(최근순)\n" + "\n".join(lines))
    if tips:
        lines = []
        for t in tips:
            q = (t.get("qs") or [""])[0]
            part = ["- 문항: " + q]
            if t.get("key"):
                part.append("  핵심: " + t["key"])
            for k, label in [("write", "쓸 것"), ("find", "찾을 경험"), ("bad", "피할 것")]:
                if t.get(k):
                    part.append("  %s: %s" % (label, " / ".join(t[k])))
            lines.append("\n".join(part))
        out.append("문항별 작성 팁\n" + "\n".join(lines))
    return "\n\n".join(out)


# ---------- 작업 폴더 ----------
def build_work(docs):
    if WORK.exists():
        shutil.rmtree(WORK)
    (WORK / "site" / "company").mkdir(parents=True)
    (WORK / "site" / "data").mkdir(parents=True)
    (WORK / "docs").mkdir(parents=True)
    for name in ["guide", "essay", "keywords"]:
        p = SITE / (name + ".html")
        if p.exists():
            (WORK / "site" / (name + ".txt")).write_text(html_text(p.read_text(encoding="utf-8")), encoding="utf-8")
    names = {}
    for c in (load(DATA / "companies.json", []) or []) + (load(DATA / "companies_auto.json", []) or []):
        names.setdefault(c["id"], c.get("name"))
    for p in (DATA / "company").glob("*.html"):
        n = safe_name(names.get(p.stem) or p.stem)
        (WORK / "site" / "company" / (n + ".txt")).write_text(html_text(p.read_text(encoding="utf-8")), encoding="utf-8")
    for n in ["essays.json", "essay_tips.json", "companies.json", "company_info.json", "postings.json", "companies_auto.json"]:
        if (DATA / n).exists():
            shutil.copy(DATA / n, WORK / "site" / "data" / n)
    used = set()
    paths = {}
    for d in docs:
        n = safe_name("%s_%s" % (d.get("kind", "기타"), d.get("title", "문서")))
        while n in used:
            n += "_"
        used.add(n)
        (WORK / "docs" / (n + ".md")).write_text("# %s (%s)\n\n%s\n" % (d.get("title", ""), d.get("kind", ""), d.get("text", "")), encoding="utf-8")
        paths[d.get("id")] = "docs/%s.md" % n
    return paths


def docs_context(docs, paths):
    if not docs:
        return "저장된 서류 없음"
    inline, listed = [], []
    total = 0
    for d in sorted(docs, key=lambda x: x.get("updated", ""), reverse=True):
        text = d.get("text", "")
        if d.get("kind") in ("이력서", "경험 정리") and total + len(text) < 40000:
            inline.append("### %s (%s)\n%s" % (d.get("title", ""), d.get("kind", ""), text))
            total += len(text)
        else:
            listed.append("- %s (%s, %s자): %s" % (d.get("title", ""), d.get("kind", ""), len(text), paths.get(d.get("id"), "")))
    out = inline
    if listed:
        out.append("그 밖의 서류(필요하면 Read로 읽기)\n" + "\n".join(listed))
    return "\n\n".join(out)


def transcript(messages):
    out = []
    for m in messages:
        who = "지원자" if m.get("role") == "user" else "Claude"
        out.append("[%s]\n%s" % (who, m.get("text", "")))
    return "\n\n".join(out)


# ---------- Claude ----------
def run_claude(system, prompt, model, effort):
    exe = os.environ.get("CLAUDE_BIN") or shutil.which("claude")  # CLAUDE_BIN: 로컬 시험용
    if not exe:
        return None, "Claude Code를 설치하지 못했어요"
    cmd = ([sys.executable] if exe.endswith(".py") else []) + [exe, "-p", "--model", model, "--output-format", "json", "--system-prompt", system,
           "--tools", "Read,Grep,Glob,WebSearch", "--allowedTools", "Read,Grep,Glob,WebSearch"]
    if model not in NO_EFFORT:
        cmd += ["--effort", effort]
    if model in FALLBACK:
        cmd += ["--fallback-model", FALLBACK[model]]
    try:
        r = subprocess.run(cmd, input=prompt, capture_output=True, text=True, encoding="utf-8", cwd=WORK, timeout=780)
    except subprocess.TimeoutExpired:
        return None, "답을 쓰는 데 시간이 너무 오래 걸렸어요"
    out = None
    try:
        out = json.loads(r.stdout)
    except ValueError:
        pass
    if out and not out.get("is_error") and out.get("result"):
        used = list((out.get("modelUsage") or {}).keys())
        return {"text": out["result"], "model": used[0] if used else model}, None
    msg = ""
    if out and out.get("result"):
        msg = str(out["result"])
    elif r.stderr:
        msg = r.stderr.strip().splitlines()[-1] if r.stderr.strip() else ""
    low = msg.lower()
    if "limit" in low or "usage" in low:
        return None, "Claude 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요"
    if "auth" in low or "token" in low or "login" in low or "401" in low:
        return None, "Claude 연결이 끊겼어요. 토큰을 다시 넣어야 해요"
    return None, "답을 쓰지 못했어요" + (" (" + msg[:200] + ")" if msg else "")


# ---------- 저장 ----------
def git(*args, check=True):
    return subprocess.run(["git", "-C", str(PRIV)] + list(args), capture_output=True, text=True, check=check)


def store(conv_id, answer, error):
    for i in range(5):
        git("pull", "-q", "--rebase", check=False)
        conv = load(PRIV / "convs" / (conv_id + ".json"))
        meta = load(PRIV / "meta" / (conv_id + ".json"))
        if conv is None or meta is None:
            return  # 그사이 지워짐
        t = now()
        if answer:
            conv["messages"].append({"role": "assistant", "text": answer["text"], "at": t, "model": answer["model"]})
            meta.update({"status": "idle", "error": None, "updated": t})
        else:
            meta.update({"status": "error", "error": error, "updated": t})
        save(PRIV / "convs" / (conv_id + ".json"), conv)
        save(PRIV / "meta" / (conv_id + ".json"), meta)
        git("add", "-A")
        git("commit", "-q", "-m", "답변" if answer else "답변 실패", check=False)
        if git("push", "-q", check=False).returncode == 0:
            return
        time.sleep(2 + i * 2)
    print("저장 실패")
    sys.exit(1)


def main():
    conv_id = os.environ.get("CONV", "")
    if not re.fullmatch(r"[a-z0-9]{6,24}", conv_id):
        print("잘못된 대화 번호")
        sys.exit(1)
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    conv = load(PRIV / "convs" / (conv_id + ".json"))
    meta = load(PRIV / "meta" / (conv_id + ".json"))
    if not conv or not meta or not conv.get("messages"):
        print("대화 없음")
        return
    msgs = conv["messages"]
    if msgs[-1].get("role") != "user":
        print("이미 답함")
        if meta.get("status") == "pending":
            store(conv_id, None, "이미 답한 질문이에요")
        return
    last = msgs[-1]
    settings = load(PRIV / "settings.json", {}) or {}
    model = last.get("model") if last.get("model") in MODELS else settings.get("model") if settings.get("model") in MODELS else "opus"
    effort = last.get("effort") if last.get("effort") in EFFORTS else settings.get("effort") if settings.get("effort") in EFFORTS else "high"
    guide = settings.get("guidelines") or (DATA / "chat_guidelines.md").read_text(encoding="utf-8")

    docs = [d for d in (load(p) for p in sorted((PRIV / "docs").glob("*.json"))) if d] if (PRIV / "docs").exists() else []
    paths = build_work(docs)
    user_texts = [m.get("text", "") for m in msgs if m.get("role") == "user"]
    cids = find_companies(user_texts[:1] + user_texts[-3:])
    comp = "\n\n".join(company_context(c) for c in cids) if cids else "대화에 나온 회사 없음(필요하면 site/ 폴더에서 찾기)"

    prompt = "\n\n".join([
        "# 참고 자료",
        "## 지원자가 저장한 서류\n" + docs_context(docs, paths),
        "## 대화에 나온 회사의 사이트 자료\n" + comp,
        "# 지금까지 대화\n" + (transcript(msgs[:-1]) if len(msgs) > 1 else "없음(첫 질문)"),
        "# 이번 질문\n" + last.get("text", ""),
    ])
    system = BASE_PROMPT + "\n\n# 지침(지원자가 정한 것. 위 형식과 부딪치면 지침이 우선)\n" + guide
    answer, error = run_claude(system, prompt, model, effort)
    print("답변 완료" if answer else "답변 실패")
    store(conv_id, answer, error)


if __name__ == "__main__":
    main()
