// 자기소개서 첨삭 및 면접 준비 탭의 중간 서버.
// 비밀번호 확인, 비공개 저장소(대화, 서류, 지침) 읽고 쓰기, 답변 Actions 실행을 맡는다.
// 비밀값: GH_TOKEN(비공개 저장소 Contents 읽기쓰기 + 사이트 저장소 Actions 쓰기), CHAT_PASSWORD

const GH = "https://api.github.com";
const ID = /^[a-z0-9]{6,24}$/;
const SHA = /^[0-9a-f]{40}$/;
const STALE_MS = 8 * 60 * 1000;
const MODELS = ["fable", "opus", "sonnet", "haiku"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const KINDS = ["이력서", "경험 정리", "자기소개서", "기타"];

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = String(env.ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "*",
      "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Authorization,Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await route(req, env);
    } catch (e) {
      res = json({ error: e.expose ? e.message : "서버에서 문제가 생겼어요", code: e.code || "server" }, e.status || 500);
      if (!e.expose) console.log("error", e && e.message);
    }
    const h = new Headers(res.headers);
    for (const k in cors) h.set(k, cors[k]);
    h.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers: h });
  },
};

async function route(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = req.method;

  if (p === "/" && m === "GET") return json({ ok: true });
  if (p === "/login" && m === "POST") return login(req, env);

  await requireAuth(req, env);
  let g;

  if (p === "/state" && m === "GET") {
    const [convs, settings] = await Promise.all([listDir(env, "meta"), readJSON(env, "settings.json")]);
    convs.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    return json({ convs, settings: settings ? settings.data : {} });
  }
  if (p === "/settings" && m === "PUT") {
    const b = await body(req);
    const s = {
      guidelines: typeof b.guidelines === "string" && b.guidelines.trim() ? b.guidelines.slice(0, 20000) : null,
      model: MODELS.includes(b.model) ? b.model : "opus",
      effort: EFFORTS.includes(b.effort) ? b.effort : "high",
    };
    await update(env, "settings.json", () => s, "지침 수정");
    return json({ settings: s });
  }

  if (p === "/ask" && m === "POST") return ask(req, env);

  if ((g = p.match(/^\/conv\/([a-z0-9]+)$/))) {
    const id = checkId(g[1]);
    if (m === "GET") {
      const [meta, conv] = await Promise.all([readJSON(env, `meta/${id}.json`), readJSON(env, `convs/${id}.json`)]);
      if (!meta) throw fail(404, "대화를 찾지 못했어요");
      return json({ meta: meta.data, conv: conv ? conv.data : { id, messages: [] } });
    }
    if (m === "PATCH") {
      const b = await body(req);
      const title = String(b.title || "").trim().slice(0, 60);
      if (!title) throw fail(400, "제목을 입력해 주세요");
      const meta = await update(env, `meta/${id}.json`, (cur) => {
        if (!cur) throw fail(404, "대화를 찾지 못했어요");
        return { ...cur, title };
      }, "제목 수정");
      return json({ meta });
    }
    if (m === "DELETE") {
      await removeFile(env, `convs/${id}.json`, "대화 삭제");
      await removeFile(env, `meta/${id}.json`, "대화 삭제");
      return json({ ok: true });
    }
  }
  if ((g = p.match(/^\/conv\/([a-z0-9]+)\/retry$/)) && m === "POST") {
    const id = checkId(g[1]);
    const cur = await readJSON(env, `meta/${id}.json`);
    if (!cur) throw fail(404, "대화를 찾지 못했어요");
    const st = cur.data;
    if (st.status === "pending" && Date.now() - Date.parse(st.pendingSince || 0) < STALE_MS) throw fail(409, "아직 답을 쓰는 중이에요");
    const now = new Date().toISOString();
    const meta = await update(env, `meta/${id}.json`, (c) => ({ ...c, status: "pending", pendingSince: now, error: null }), "다시 질문");
    await dispatchOrFail(env, id);
    return json({ meta });
  }

  if (p === "/docs" && m === "GET") {
    const docs = await listDir(env, "docs");
    docs.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    return json({ docs });
  }
  if (p === "/docs" && m === "POST") return saveDoc(req, env, newId());
  if ((g = p.match(/^\/docs\/([a-z0-9]+)$/))) {
    const id = checkId(g[1]);
    if (m === "PUT") return saveDoc(req, env, id);
    if (m === "DELETE") {
      const cur = await readJSON(env, `docs/${id}.json`);
      if (cur && cur.data.file && cur.data.file.path) await removeFile(env, cur.data.file.path, "서류 원본 삭제");
      await removeFile(env, `docs/${id}.json`, "서류 삭제");
      return json({ ok: true });
    }
  }
  if ((g = p.match(/^\/docs\/([a-z0-9]+)\/history$/)) && m === "GET") {
    const id = checkId(g[1]);
    const list = await gh(env, `${dataRepo(env)}/commits?path=${encodeURIComponent(`docs/${id}.json`)}&per_page=50`);
    return json({ versions: (list || []).map((c) => ({ sha: c.sha, at: c.commit && c.commit.committer && c.commit.committer.date })) });
  }
  if ((g = p.match(/^\/docs\/([a-z0-9]+)\/at\/([0-9a-f]+)$/)) && m === "GET") {
    const id = checkId(g[1]);
    if (!SHA.test(g[2])) throw fail(400, "잘못된 버전이에요");
    const d = await readJSON(env, `docs/${id}.json`, g[2]);
    if (!d) throw fail(404, "그 버전을 찾지 못했어요");
    return json({ doc: d.data });
  }
  if ((g = p.match(/^\/docs\/([a-z0-9]+)\/file$/)) && m === "GET") {
    const id = checkId(g[1]);
    const d = await readJSON(env, `docs/${id}.json`);
    if (!d || !d.data.file) throw fail(404, "원본 파일이 없어요");
    const f = await readFile(env, d.data.file.path);
    if (!f) throw fail(404, "원본 파일이 없어요");
    return json({ name: d.data.file.name, type: d.data.file.type || "", b64: bytesToB64(f.bytes) });
  }

  throw fail(404, "없는 주소예요");
}

// ---------- 비밀번호 ----------
async function login(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  for (const [lim, key] of [[env.LOGIN_IP, ip], [env.LOGIN_ALL, "all"]]) {
    if (lim && typeof lim.limit === "function") {
      const r = await lim.limit({ key });
      if (!r.success) throw fail(429, "잠시 뒤에 다시 입력해 주세요", "limit");
    }
  }
  if (!env.CHAT_PASSWORD || !env.GH_TOKEN) throw fail(503, "아직 연결 설정이 끝나지 않았어요", "setup");
  const b = await body(req);
  const ok = safeEqual(await sha256(String(b.password || "")), await sha256(String(env.CHAT_PASSWORD)));
  if (!ok) throw fail(401, "비밀번호가 맞지 않아요", "wrong");
  return json({ token: await sessionToken(env) });
}

async function sessionToken(env) {
  return hmacHex(String(env.GH_TOKEN), "session-v1:" + String(env.CHAT_PASSWORD));
}

async function requireAuth(req, env) {
  if (!env.CHAT_PASSWORD || !env.GH_TOKEN) throw fail(503, "아직 연결 설정이 끝나지 않았어요", "setup");
  const h = req.headers.get("Authorization") || "";
  const t = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!t || !safeEqual(t, await sessionToken(env))) throw fail(401, "비밀번호를 다시 입력해 주세요", "auth");
}

// ---------- 질문 ----------
async function ask(req, env) {
  const b = await body(req);
  const text = String(b.text || "").replace(/\r\n/g, "\n").trim();
  if (!text) throw fail(400, "내용을 입력해 주세요");
  if (text.length > 60000) throw fail(400, "한 번에 6만 자까지 보낼 수 있어요");
  const model = MODELS.includes(b.model) ? b.model : "opus";
  const effort = EFFORTS.includes(b.effort) ? b.effort : "high";
  const now = new Date().toISOString();
  let id = b.id ? checkId(String(b.id)) : "";
  if (id) {
    const cur = await readJSON(env, `meta/${id}.json`);
    if (!cur) throw fail(404, "대화를 찾지 못했어요");
    if (cur.data.status === "pending" && Date.now() - Date.parse(cur.data.pendingSince || 0) < STALE_MS) throw fail(409, "아직 답을 쓰는 중이에요");
  } else {
    id = newId();
  }
  await update(env, `convs/${id}.json`, (cur) => {
    const c = cur || { id, created: now, messages: [] };
    c.messages.push({ role: "user", text, at: now, model, effort });
    return c;
  }, "질문");
  const meta = await update(env, `meta/${id}.json`, (cur) => ({
    ...(cur || { id, title: makeTitle(text), created: now }),
    updated: now,
    status: "pending",
    pendingSince: now,
    error: null,
    count: ((cur && cur.count) || 0) + 1,
  }), "질문");
  await dispatchOrFail(env, id);
  return json({ id, meta });
}

async function dispatchOrFail(env, id) {
  try {
    await gh(env, `/repos/${env.OWNER}/${env.SITE_REPO}/actions/workflows/${env.WORKFLOW}/dispatches`, {
      method: "POST",
      body: { ref: "main", inputs: { conv: id } },
    });
  } catch (e) {
    await update(env, `meta/${id}.json`, (c) => ({ ...(c || { id }), status: "error", error: "답변 실행을 시작하지 못했어요" }), "실행 실패").catch(() => {});
    throw fail(502, "답변 실행을 시작하지 못했어요", "dispatch");
  }
}

function makeTitle(text) {
  const line = text.split("\n").map((s) => s.trim()).find(Boolean) || "새 질문";
  return line.length > 40 ? line.slice(0, 40) + "…" : line;
}

// ---------- 서류 ----------
async function saveDoc(req, env, id) {
  const b = await body(req);
  const title = String(b.title || "").trim().slice(0, 80);
  const text = String(b.text || "").replace(/\r\n/g, "\n");
  if (!title) throw fail(400, "제목을 입력해 주세요");
  if (text.length > 200000) throw fail(400, "내용이 너무 길어요");
  const kind = KINDS.includes(b.kind) ? b.kind : "기타";
  const now = new Date().toISOString();
  let file = null;
  if (b.file && b.file.b64) {
    const name = String(b.file.name || "file").replace(/[\\/:*?"<>|#%]/g, "_").slice(-80);
    const bytes = b64ToBytes(String(b.file.b64));
    if (bytes.length > 8 * 1024 * 1024) throw fail(400, "원본 파일은 8MB까지 올릴 수 있어요");
    const path = `files/${id}/${name}`;
    const old = await gh(env, `${dataRepo(env)}/contents/${encPath(path)}`, { allow404: true });
    await writeFile(env, path, bytes, old && old.sha, "서류 원본");
    file = { name, path, type: String(b.file.type || "").slice(0, 100) };
  }
  const doc = await update(env, `docs/${id}.json`, (cur) => {
    const prevFile = cur && cur.file;
    return {
      id,
      title,
      kind,
      text,
      created: (cur && cur.created) || now,
      updated: now,
      file: file || (b.keepFile === false ? null : prevFile || null),
    };
  }, "서류 저장");
  return json({ doc });
}

// ---------- GitHub ----------
function dataRepo(env) {
  return `/repos/${env.OWNER}/${env.DATA_REPO}`;
}

async function gh(env, path, opt = {}) {
  const headers = {
    Authorization: "Bearer " + env.GH_TOKEN,
    Accept: "application/vnd.github+json",
    "User-Agent": "cosmetic-qa-chat",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (opt.body) headers["Content-Type"] = "application/json";
  const r = await fetch(GH + path, { method: opt.method || "GET", headers, body: opt.body ? JSON.stringify(opt.body) : undefined, cache: "no-store" });
  if (r.status === 404 && opt.allow404) return null;
  if (!r.ok) {
    const t = await r.text();
    const e = new Error("GitHub " + r.status + " " + t.slice(0, 300));
    e.gh = r.status;
    e.status = 502;
    throw e;
  }
  if (r.status === 204) return null;
  const ct = r.headers.get("Content-Type") || "";
  return ct.includes("json") ? r.json() : r.text();
}

async function readFile(env, path, ref) {
  const d = await gh(env, `${dataRepo(env)}/contents/${encPath(path)}${ref ? "?ref=" + ref : ""}`, { allow404: true });
  if (!d || Array.isArray(d)) return null;
  let b64 = d.content;
  if (!b64) {
    const blob = await gh(env, `${dataRepo(env)}/git/blobs/${d.sha}`);
    b64 = blob.content;
  }
  return { sha: d.sha, bytes: b64ToBytes(b64) };
}

async function readJSON(env, path, ref) {
  const f = await readFile(env, path, ref);
  if (!f) return null;
  return { sha: f.sha, data: JSON.parse(new TextDecoder().decode(f.bytes)) };
}

async function writeFile(env, path, bytes, sha, message) {
  const b = { message, content: bytesToB64(bytes) };
  if (sha) b.sha = sha;
  const d = await gh(env, `${dataRepo(env)}/contents/${encPath(path)}`, { method: "PUT", body: b });
  return d && d.content && d.content.sha;
}

async function update(env, path, fn, message) {
  for (let i = 0; i < 4; i++) {
    const cur = await readJSON(env, path);
    const next = fn(cur ? cur.data : null);
    try {
      await writeFile(env, path, new TextEncoder().encode(JSON.stringify(next, null, 1) + "\n"), cur && cur.sha, message);
      return next;
    } catch (e) {
      if ((e.gh === 409 || e.gh === 422) && i < 3) continue;
      throw e;
    }
  }
}

async function removeFile(env, path, message) {
  for (let i = 0; i < 3; i++) {
    const d = await gh(env, `${dataRepo(env)}/contents/${encPath(path)}`, { allow404: true });
    if (!d || Array.isArray(d)) return;
    try {
      await gh(env, `${dataRepo(env)}/contents/${encPath(path)}`, { method: "DELETE", body: { message, sha: d.sha } });
      return;
    } catch (e) {
      if ((e.gh === 409 || e.gh === 422) && i < 2) continue;
      throw e;
    }
  }
}

// 폴더 안 JSON 파일들을 한 번에 읽는다(GraphQL)
async function listDir(env, dir) {
  const q = "query($o:String!,$r:String!,$e:String!){repository(owner:$o,name:$r){object(expression:$e){... on Tree{entries{name object{... on Blob{text}}}}}}}";
  const r = await fetch(GH + "/graphql", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, "User-Agent": "cosmetic-qa-chat", "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, variables: { o: env.OWNER, r: env.DATA_REPO, e: "HEAD:" + dir } }),
    cache: "no-store",
  });
  if (!r.ok) throw new Error("GitHub GraphQL " + r.status);
  const d = await r.json();
  if (d.errors && !d.data) throw new Error("GitHub GraphQL " + JSON.stringify(d.errors).slice(0, 200));
  const obj = d.data && d.data.repository && d.data.repository.object;
  const out = [];
  for (const e of (obj && obj.entries) || []) {
    if (!e.name.endsWith(".json") || !e.object || typeof e.object.text !== "string") continue;
    try {
      out.push(JSON.parse(e.object.text));
    } catch (_) {}
  }
  return out;
}

// ---------- 도구 ----------
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

function fail(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  e.code = code || "bad";
  return e;
}

async function body(req) {
  try {
    return await req.json();
  } catch (_) {
    throw fail(400, "잘못된 요청이에요");
  }
}

function checkId(id) {
  if (!ID.test(id)) throw fail(400, "잘못된 주소예요");
  return id;
}

function newId() {
  const r = crypto.getRandomValues(new Uint8Array(4));
  return Date.now().toString(36) + Array.from(r, (x) => (x % 36).toString(36)).join("");
}

function encPath(p) {
  return p.split("/").map(encodeURIComponent).join("/");
}

function bytesToB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBytes(b64) {
  const s = atob(String(b64).replace(/\s+/g, ""));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return hex(d);
}

async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}

function hex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  a = String(a);
  b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
