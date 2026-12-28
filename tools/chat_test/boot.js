/* 로컬 시험용. 실제 worker.js 를 이 페이지 안에서 돌리고, GitHub 와 답변 실행기(Actions + Claude)만 흉내 낸다. */
(function () {
  "use strict";
  const realFetch = window.fetch.bind(window);
  const enc = new TextEncoder(), dec = new TextDecoder();
  globalThis.__DO = class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } };
  globalThis.FixedLengthStream = class extends TransformStream { constructor() { super(); } };

  // ---------- 가짜 GitHub ----------
  const files = new Map();   // path -> { sha, bytes }
  const commits = [];        // { sha, date, path, bytes }
  const trees = new Map(), commitTree = new Map();
  let seq = 0, headSha = "c0";
  const sha = () => (++seq).toString(16).padStart(40, "0");
  const b64e = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const b64d = (b) => Uint8Array.from(atob(String(b).replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const J = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
  function put(path, bytes) { const s = sha(); files.set(path, { sha: s, bytes }); commits.unshift({ sha: s, date: new Date().toISOString(), path, bytes }); return s; }
  function readJ(path) { const f = files.get(path); return f ? JSON.parse(dec.decode(f.bytes)) : null; }
  function writeJ(path, data) { put(path, enc.encode(JSON.stringify(data, null, 1) + "\n")); }
  // trunc 에 넣은 경로는 GraphQL 로 읽을 때 잘려 온 것처럼 준다(큰 파일 시험용)
  const trunc = new Set();
  const blob = (path, f) => (trunc.has(path) ? { text: dec.decode(f.bytes).slice(0, 40), isTruncated: true } : { text: dec.decode(f.bytes), isTruncated: false });
  function dirEntries(dir, withText) {
    const pre = dir + "/", out = [];
    for (const [path, f] of files) {
      if (!path.startsWith(pre) || path.slice(pre.length).includes("/")) continue;
      const name = path.slice(pre.length);
      out.push(withText ? { name, object: blob(path, f) } : { name, type: "blob" });
    }
    return out;
  }
  const log = [];
  const SIDE = document.documentElement.dataset.side || "";   // 제약 쪽 화면(/pharma/chat.html)이면 "pharma"

  async function github(url, init) {
    init = init || {};
    const u = new URL(url), m = init.method || "GET", p = decodeURIComponent(u.pathname);
    const headers = new Headers(init.headers || {});
    let body = null;
    if (init.body != null) body = typeof init.body === "string" ? init.body : await new Response(init.body).text();
    log.push(m + " " + p);
    let g;
    if (p === "/graphql") {
      const b = JSON.parse(body), q = b.query, v = b.variables || {};
      if (q.includes("meta:object")) {  // /state2: 대화 목록과 설정을 한 번에
        const md = v.a.replace(/^HEAD:/, ""), sp = v.b.replace(/^HEAD:/, ""), es = dirEntries(md, true), sf = files.get(sp);
        return J({ data: { repository: { meta: es.length ? { entries: es } : null, settings: sf ? blob(sp, sf) : null } } });
      }
      if (v.e && files.has(v.e.replace(/^HEAD:/, ""))) return J({ data: { repository: { object: blob(v.e.replace(/^HEAD:/, ""), files.get(v.e.replace(/^HEAD:/, ""))) } } });
      if (v.e && /\.json$/.test(v.e)) return J({ data: { repository: { object: null } } });
      if (v.e) { const es = dirEntries(v.e.replace(/^HEAD:/, ""), true); return J({ data: { repository: { object: es.length ? { entries: es } : null } } }); }
      const repo = {}, re = /(\w+): object\(expression: "HEAD:([^"]+)"\) \{ \.\.\. on (Blob|Tree) \{ (entries \{ name type oid)?/g;
      let mm;
      while ((mm = re.exec(q))) {
        if (mm[3] === "Blob") repo[mm[1]] = files.has(mm[2]) ? { oid: files.get(mm[2]).sha } : null;
        else { const es = dirEntries(mm[2], false).map((e) => (mm[4] ? { ...e, oid: files.get(mm[2] + "/" + e.name).sha } : e)); repo[mm[1]] = es.length ? { entries: es } : null; }
      }
      return J({ data: { repository: repo } });
    }
    if (p === "/repos/o/site/actions/workflows/answer.yml/dispatches") { const i = JSON.parse(body).inputs; dispatch(i.conv, i.side || ""); return new Response(null, { status: 204 }); }
    if ((g = p.match(/^\/repos\/o\/r\/contents\/(.+)$/))) {
      const path = g[1];
      if (m === "GET") {
        const ref = u.searchParams.get("ref");
        let f = files.get(path);
        if (ref) { const c = commits.find((x) => x.sha === ref && x.path === path); f = c ? { sha: c.sha, bytes: c.bytes } : null; }
        if (!f) return J({ message: "Not Found" }, 404);
        if ((headers.get("Accept") || "").includes("raw")) return new Response(f.bytes, { status: 200 });
        return J({ sha: f.sha, size: f.bytes.length, content: b64e(f.bytes) });
      }
      if (m === "PUT") {
        const b = JSON.parse(body), cur = files.get(path);
        if (cur && !b.sha) return J({ message: "sha missing" }, 422);
        if ((cur && b.sha !== cur.sha) || (!cur && b.sha)) return J({ message: "conflict" }, 409);
        return J({ content: { sha: put(path, b64d(b.content)) } }, cur ? 200 : 201);
      }
    }
    if (p === "/repos/o/r/commits") { const path = u.searchParams.get("path"); return J(commits.filter((c) => c.path === path).map((c) => ({ sha: c.sha, commit: { committer: { date: c.date } } }))); }
    if (p === "/repos/o/r/git/ref/heads/main") return J({ object: { sha: headSha } });
    if (/^\/repos\/o\/r\/git\/commits\/.+/.test(p) && m === "GET") return J({ tree: { sha: "base" } });
    if (p === "/repos/o/r/git/trees" && m === "POST") { const s = "tree" + (++seq); trees.set(s, JSON.parse(body).tree); return J({ sha: s }); }
    if (p === "/repos/o/r/git/commits" && m === "POST") { const s = "commit" + (++seq); commitTree.set(s, JSON.parse(body).tree); return J({ sha: s }); }
    if (p === "/repos/o/r/git/refs/heads/main" && m === "PATCH") { const b = JSON.parse(body); for (const t of trees.get(commitTree.get(b.sha)) || []) { const src = t.sha && [...files.values()].find((f) => f.sha === t.sha); if (src) files.set(t.path, { sha: src.sha, bytes: src.bytes }); else files.delete(t.path); } headSha = b.sha; return J({}); }
    return J({ message: "가짜 GitHub: 모르는 요청 " + m + " " + p }, 500);
  }

  // ---------- 실제 worker.js ----------
  const env = { GH_TOKEN: "fake-gh-token", CHAT_PASSWORD: "test1234", OWNER: "o", DATA_REPO: "r", SITE_REPO: "site", WORKFLOW: "answer.yml", ORIGINS: location.origin };
  const lives = new Map();
  const storeMap = new Map();
  const workerP = import("/__w/worker.js").then((mod) => {
    const sobj = new mod.Store({ storage: { get: async (k) => storeMap.get(k), put: async (k, v) => { storeMap.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => storeMap.delete(k) } }, env);
    env.STORE = { idFromName: (n) => n, get: () => sobj };
    env.LIVE = {
      idFromName: (n) => n,
      get: (id) => {
        if (!lives.has(id)) {
          const st = new Map();
          lives.set(id, new mod.Live({ storage: { get: async (k) => st.get(k), put: async (k, v) => { st.set(k, JSON.parse(JSON.stringify(v))); } } }, env));
        }
        return lives.get(id);
      },
    };
    return mod.default;
  });
  // 사이트 자료(/data/*.json)는 그대로 두고, 서버의 /data 와 /data/<이름> 만 가짜 서버로 보낸다
  const API = /^(\/pharma)?\/((login|password|admin|state|state2|settings|folders|ask|upload|file|dump|conv|live|docs|seed)(\/|$)|data(\/[a-z]+)?$)/;
  async function callWorker(url, init) {
    const worker = await workerP;
    init = init || {};
    const headers = new Headers(init.headers || {});
    headers.set("Origin", location.origin);
    const text = init.body == null ? null : String(init.body);
    if (text != null) headers.set("Content-Length", String(enc.encode(text).length));
    const req = {
      method: init.method || "GET", url: String(url), headers, body: text == null ? null : new Blob([text]).stream(),
      json: async () => { if (text == null) throw new Error("본문 없음"); return JSON.parse(text); },
      text: async () => text || "",
    };
    return worker.fetch(req, env);
  }
  window.fetch = function (input, init) {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    if (u.hostname === "api.github.com") return github(u.href, init);
    if (u.origin === location.origin && API.test(u.pathname)) return callWorker(u.href, init);
    return realFetch(input, init);
  };

  // ---------- 가짜 답변 실행기 ----------
  // localStorage "__fast" 가 있으면 기다리는 시간을 줄인다(자동 점검용)
  const SPEED = localStorage.getItem("__fast") ? 0.2 : 1;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SPEED));
  async function hmac(key, msg) {
    const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg))), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function runnerCall(conv, path, data, side) {
    const r = await callWorker(location.origin + (side ? "/" + side : "") + "/live/" + conv + path, { method: "POST", headers: { "Content-Type": "application/json", "X-Live-Key": await hmac(env.GH_TOKEN, "live-v1:" + conv) }, body: JSON.stringify(data) });
    return r.json();
  }
  // 시험용 낱말: "선택"(되묻기 블록), "그릴미"(질문 묶음), "기억", "예약", "평가"(모의 면접 평가), "길게"(새 탭 권유와 요약),
  // "마크다운"(넓은 표, 코드, 인용, 링크, 겹친 목록, 첨삭본 여럿, 면접평가 원본). 없으면 기본 답 그대로.
  function answerFor(q) {
    if (/선택/.test(q)) return "어떤 면접을 준비할지 먼저 알려 주세요.\n\n```선택\n어떤 면접을 준비할까요?\n- 실무 면접\n- 인사 면접\n- 임원 면접\n- 섞어서\n```\n";
    if (/그만 묻고/.test(q)) return "### 정한 것\n\n- 지원동기는 원료 입고 기록을 맡은 일로 쓴다\n\n### 아직 빈 곳\n\n- 고친 뒤 누락이 몇 건으로 줄었는지\n\n```선택\n이대로 쓸까요?\n- 이대로 써 줘\n- 고칠 게 있어\n```\n";
    if (/그릴미|캐물|\(건너뜀\)/.test(q)) return "원료 입고 기록을 맡은 일이 품질보증 업무와 가장 가까워요. 세 가지만 더 알면 쓸 수 있어요.\n\n```질문\n1. 지원동기를 어느 경험으로 쓸까요?\n추천: 원료 입고 기록을 맡은 일. 품질보증 업무와 바로 이어져요\n- 안정성 시험 보조\n- " + (SIDE ? "정제 압출 조건 실습" : "화장품 동아리 제형 실험") + "\n2. 기록이 빠지는 걸 처음 어떻게 알았나요?\n3. 양식을 고친 뒤 누락이 얼마나 줄었고, 어떻게 확인했나요?\n```\n";
    if (/마크다운/.test(q)) return richAnswer();
    let extra = "";
    if (/평가/.test(q)) extra += "\n### 면접 답변 평가\n\n결론을 먼저 말한 점이 좋아요. 수치가 하나 있으면 더 설득력 있어요.\n";
    return baseAnswer(q) + extra;
  }
  function baseAnswer(q) {
    return "## 먼저 평가\n\n제시한 방향은 **직무 연결이 분명한 점**이 좋아요. 다만 수치가 없어서 근거가 약해 보여요.\n\n" +
      "- 좋은 점: 경험과 QA 업무의 연결\n- 아쉬운 점: 결과를 보여 주는 숫자 없음\n  - 예: 검사 건수, 부적합률\n\n" +
      "| 항목 | 지금 | 고친 뒤 |\n|---|---|---|\n| 첫 문장 | 포부 | 경험의 결론 |\n| 분량 | 480자 | 690자 |\n\n" +
      "```첨삭본 ① 제시한 방향\n품질은 마지막 검사에서 만들어지지 않는다고 생각합니다. 학부 실험실에서 원료 입고 기록을 맡았을 때, 기록 누락이 반복되는 구간을 찾아 양식을 고쳤고 누락이 줄었습니다. 이 경험을 귀사의 공정 품질 관리에 쓰겠습니다.\n```\n\n" +
      "### 더 나은 방향\n\n1. 결론을 먼저 쓴다\n2. 행동을 구체적으로 쓴다\n" + (localStorage.getItem("__demo") ? "" : "\n받은 질문: " + q.slice(0, 60) + "\n");
  }
  function richAnswer() {
    const long = "아주길게이어지는띄어쓰기없는낱말".repeat(12);
    return "# 큰 제목\n\n본문에 `코드`와 **굵게**, [식약처](https://www.mfds.go.kr) 링크, 맨 주소 https://example.com/a/b?c=1 가 있어요.\n" +
      "줄을 바꾼 둘째 줄이에요.\n\n" +
      "> 인용한 글이에요.\n> 인용 둘째 줄.\n\n" +
      "1. 첫째\n   - 겹친 항목 가\n   - 겹친 항목 나\n2. 둘째\n\n목록 사이에 낀 설명 문단이에요. *기울임*과 ~~지운 글~~, `코드 안의 *별표*`, 곱셈 3 * 4 * 5 는 그대로예요.\n\n3. 셋째\n4. 넷째\n\n---\n\n" +
      "| 회사 | 공정 | 시험 | 기준 | 담당 | 주기 | 기록 | 비고 |\n|---|---|---|---|---|---|---|---|\n" +
      "| 코스맥스 | 충진 | 점도 | 3,000~5,000cP | QC | 로트마다 | 시험성적서 | 고객사 기준이 더 엄격하면 그 기준을 따름 |\n" +
      "| 한국콜마 | 포장 | 외관 | 이물 없음 | QA | 매일 | 점검표 | " + long + " |\n\n" +
      "```python\nprint('한 줄이 아주 긴 코드입니다 ' * 20)  # " + "가".repeat(80) + "\n```\n\n" +
      "```첨삭본 ① 제시한 방향\n저는 기록이 품질을 만든다고 믿습니다.\n\n둘째 문단입니다.\n```\n\n" +
      "```답변 ② 더 나은 방향\n" + long + "\n```\n\n" +
      "```면접평가\n{\"score\": 4}\n```\n\n끝 문단이에요.\n";
  }
  const chain = new Map();
  function dispatch(conv, side) {
    const k = side + ":" + conv, p = (chain.get(k) || Promise.resolve()).then(() => runOnce(conv, side)).catch((e) => console.error("가짜 실행기", e));
    chain.set(k, p);
  }
  async function runOnce(conv, side) {
    await sleep(1500);
    const pre = side ? side + "/" : "", metaP = pre + "meta/" + conv + ".json", convP = pre + "convs/" + conv + ".json";
    const meta = readJ(metaP), c = readJ(convP);
    if (!meta || !c || !c.messages.length || c.messages[c.messages.length - 1].role !== "user") return;
    const last = c.messages[c.messages.length - 1], run = meta.run || "", t0 = Date.now();
    let stop = false;
    const st = { run, st: "start", detail: "", m: 0, text: "", stats: {}, done: false };
    const send = async () => { if ((await runnerCall(conv, "", st, side)).stop) stop = true; };
    await send();
    const steps = [["think", "", 2500]];
    if (/평가|첨삭/.test(last.text)) steps.push(["docs", "이력서.md", 900]);
    if (/자료|회사/.test(last.text)) steps.push(["site", SIDE ? "유한양행.txt" : "코스맥스.txt", 1300]);
    if (/웹|검색/.test(last.text)) steps.push(["web", SIDE ? "제약 QA 신입 채용" : "화장품 QA 신입 채용", 1300]);
    for (const [code, detail, ms] of steps) { if (stop) break; st.st = code; st.detail = detail; await send(); await sleep(ms); }
    const full = answerFor((last.grill ? "그릴미 " : "") + (last.text || "(파일만 보냄)"));
    if (!stop) {
      st.st = "write"; st.detail = ""; st.m = 1;
      let sent = 0;
      for (let i = 0; i < full.length && !stop; i += 8) {
        st.text = full.slice(0, i + 8);
        if (Date.now() - sent > 1000) { await send(); sent = Date.now(); }
        await sleep(70);
      }
    }
    const failed = /실패/.test(last.text) && !stop;
    const limited = /한도/.test(last.text) && !stop;
    st.done = true; st.st = stop ? "stop" : "save";
    if (!stop && !failed) st.text = full;
    await send();
    await sleep(1200);
    // 저장(answer.py store 흉내)
    const m2 = readJ(metaP), c2 = readJ(convP);
    if (!m2 || !c2) return;
    const l2 = c2.messages[c2.messages.length - 1];
    if ((m2.run || "") !== run || !l2 || l2.role !== "user" || l2.at !== last.at) { console.log("가짜 실행기: 질문이 바뀌어 저장하지 않음"); return; }
    const now = new Date().toISOString();
    if (failed) { writeJ(metaP, { ...m2, status: "error", error: "답을 쓰지 못했어요 (시험용 실패)", updated: now }); return; }
    if (limited) { writeJ(metaP, { ...m2, status: "error", error: "Claude 사용 한도에 걸렸어요", limit: true, retry_at: new Date(Date.now() + 60000).toISOString(), updated: now }); return; }
    if (st.text.trim()) {
      const msg = { role: "assistant", text: st.text, at: now, model: "claude-opus-5-5", effort: last.effort,
        stats: { secs: Math.round((Date.now() - t0) / 1000), think: 2, site: steps.some((s) => s[0] === "site") ? 1 : 0, web: steps.some((s) => s[0] === "web") ? 1 : 0, turns: 1 } };
      // answer.py 처럼 도구를 쓴 차례를 답에 남긴다(과정 보기)
      const did = steps.filter((s) => s[0] !== "think").map((s, i) => [s[0], s[1], 3 + i * 2, 1]);
      if (did.length) msg.steps = did;
      if (stop) msg.stopped = true;
      if (!stop && !/```(선택|질문)/.test(full)) msg.next = ["남은 누락 2건도 같이 쓰면 오히려 더 믿음이 갈까?", "양식을 바꿔서가 아니라 다들 익숙해져서 줄었다고 하면 뭐라고 하지?", "하루에 수백 로트를 만드는 공장이면 이 방법은 어디서 막힐까?"];
      const q = last.text || "";
      if (!stop && /기억/.test(q)) {  // answer.py 처럼 기억을 user/mem.json 에 넣고 답에 표시
        const mem = readJ(pre + "user/mem.json") || {}, id = "m" + Date.now().toString(36);
        mem[id] = { topic: "경험", text: "학부연구생 6개월, 시험법 조건 검토와 실험노트 관리", src: { conv, at: now }, at: now, u: now };
        const old = /잊어/.test(q) && Object.keys(mem).find((k) => k !== id);
        msg.memory = [{ id, op: "add", topic: "경험", text: mem[id].text }];
        if (old) { msg.memory.push({ id: old, op: "del", topic: mem[old].topic || "기타", text: mem[old].text || "" }); delete mem[old]; }
        writeJ(pre + "user/mem.json", mem);
      }
      if (!stop && /예약/.test(q)) {
        const sc = readJ(pre + "user/sched.json") || {}, id = "s" + Date.now().toString(36);
        sc[id] = { title: "아침 공고 정리", prompt: "새 공고를 정리해 줘", rule: { type: "daily", time: "08:00" }, enabled: true, model: "opus", effort: "high", created: now, u: now, src: { conv } };
        writeJ(pre + "user/sched.json", sc);
        msg.schedule = [{ id, title: "아침 공고 정리", when: "매일 08:00" }];
      }
      if (!stop && /평가/.test(q)) {
        const secs = (last.voice && last.voice.secs) || 72, chars = (last.voice && last.voice.chars) || 330;
        msg.eval = { type: (last.iv && last.iv.type) || "실무 면접", question: (last.iv && last.iv.question) || "OOS가 나오면 어떻게 하나요?", score: 4, secs, cpm: Math.round(chars / secs * 60),
          good: ["결론을 먼저 말했어요", "절차를 순서대로 설명했어요"], fix: ["재시험 기준을 한 문장 더 넣어 보세요"] };
        const iv = readJ(pre + "user/iv.json") || {};
        iv["v" + Date.now().toString(36)] = { at: now, type: msg.eval.type, question: msg.eval.question, answer: q.slice(0, 300), secs, cpm: msg.eval.cpm, score: 4, good: msg.eval.good, fix: msg.eval.fix, conv, u: now };
        writeJ(pre + "user/iv.json", iv);
      }
      if (!stop && /길게/.test(q)) {
        msg.suggest_new = true;
        c2.summary = { upto: Math.max(0, c2.messages.length - 2), text: "앞 대화 요약(시험용)", at: now };
      }
      if (/파일/.test(last.text) && !stop) {
        const path = "outputs/" + conv + "/" + c2.messages.length + "-결과.txt";
        const bytes = enc.encode("시험용 결과 파일입니다.\n");
        put(pre + path, bytes);
        msg.files = [{ name: "결과.txt", path, size: bytes.length }];
      }
      c2.messages.push(msg);
      writeJ(convP, c2);
    }
    writeJ(metaP, { ...readJ(metaP), status: "idle", error: null, updated: now });
    await runnerCall(conv, "/next", {}, side);
  }

  // 5분마다 도는 예약(cron)을 지금 한 번 돌린다
  async function cron() {
    const worker = await workerP;
    let job = Promise.resolve();
    await worker.scheduled({}, env, { waitUntil: (p) => { job = p; } });
    await job;
  }
  window.__t = { files, readJ, writeJ, lives, log, env, cron, storeMap, trunc };
})();
