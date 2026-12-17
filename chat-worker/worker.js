// 자기소개서 첨삭 및 면접 준비 탭의 중간 서버.
// 비밀번호 확인, 비공개 저장소(대화, 서류, 지침) 읽고 쓰기, 답변 Actions 실행을 맡는다.
// 답을 쓰는 동안의 진행 상황과 글자는 Durable Object(Live)에 잠깐 담아 두고 화면이 1초마다 읽어 간다.
// 비밀값: GH_TOKEN(비공개 저장소 Contents 읽기쓰기 + 사이트 저장소 Actions 쓰기), CHAT_PASSWORD
import { DurableObject } from "cloudflare:workers";

const GH = "https://api.github.com";
const ID = /^[a-z0-9]{6,24}$/;
const SHA = /^[0-9a-f]{40}$/;
const STALE_MS = 32 * 60 * 1000;
const DEAD_MS = 150 * 1000; // 이 시간 동안 실행기 소식이 없으면 끊긴 것으로 본다
const MAX_QUEUE = 10;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_FOLDERS = 40;
const DIR = /^(uploads|files)\/[a-z0-9]{6,24}$/;
const FILE_PATH = /^(uploads|outputs|files)\/[a-z0-9]{6,24}\/[^\/]{1,200}$/;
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
      "Access-Control-Allow-Headers": "Authorization,Content-Type,X-Name",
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
  let g;

  // 답변 실행기(GitHub Actions)가 부르는 주소. 대화 번호로 만든 열쇠로 확인한다.
  if ((g = p.match(/^\/live\/([a-z0-9]+)(\/next)?$/)) && m === "POST") {
    const id = checkId(g[1]);
    if (!env.GH_TOKEN || !safeEqual(req.headers.get("X-Live-Key") || "", await liveKey(env, id))) throw fail(401, "열쇠가 맞지 않아요", "auth");
    if (g[2]) return json({ started: !!(await next(env, id)) });
    return json(await live(env, id).push(await body(req)));
  }

  await requireAuth(req, env);

  if (p === "/state" && m === "GET") {
    const [convs, settings] = await Promise.all([listDir(env, "meta"), readJSON(env, "settings.json")]);
    convs.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    const s = settings ? settings.data : {};
    return json({ convs, settings: s, folders: Array.isArray(s.folders) ? s.folders : [] });
  }
  if (p === "/settings" && m === "PUT") {
    const b = await body(req);
    const s = {
      guidelines: typeof b.guidelines === "string" && b.guidelines.trim() ? b.guidelines.slice(0, 20000) : null,
      model: MODELS.includes(b.model) ? b.model : "opus",
      effort: EFFORTS.includes(b.effort) ? b.effort : "xhigh",
    };
    // 폴더 목록도 같은 파일에 있으니 그대로 둔다
    const saved = await update(env, "settings.json", (cur) => ({ ...s, folders: cur && Array.isArray(cur.folders) ? cur.folders : [] }), "지침 수정");
    return json({ settings: saved });
  }
  // 대화를 묶는 폴더 목록(이름과 순서). 어느 대화가 어느 폴더인지는 대화마다 따로 적는다.
  if (p === "/folders" && m === "PUT") {
    const b = await body(req);
    const seen = new Set();
    const folders = [];
    for (const f of Array.isArray(b.folders) ? b.folders : []) {
      const id = String((f && f.id) || "");
      const name = String((f && f.name) || "").replace(/\s+/g, " ").trim().slice(0, 30);
      if (!ID.test(id) || !name || seen.has(id)) continue;
      seen.add(id);
      folders.push({ id, name });
      if (folders.length >= MAX_FOLDERS) break;
    }
    await update(env, "settings.json", (cur) => ({ ...(cur || {}), folders }), "폴더 수정");
    return json({ folders });
  }

  if (p === "/ask" && m === "POST") return ask(req, env);
  if ((g = p.match(/^\/upload\/(uploads|files)\/([a-z0-9]+)$/)) && m === "POST") return upload(req, env, `${g[1]}/${checkId(g[2])}`);
  if (p === "/file" && m === "POST") return download(env, String((await body(req)).path || ""));
  if (p === "/dump" && m === "GET") return dump(env);

  if ((g = p.match(/^\/conv\/([a-z0-9]+)$/))) {
    const id = checkId(g[1]);
    if (m === "GET") {
      const [meta, conv] = await Promise.all([readJSON(env, `meta/${id}.json`), readJSON(env, `convs/${id}.json`)]);
      if (!meta) throw fail(404, "대화를 찾지 못했어요");
      const c = conv ? conv.data : { id, messages: [] };
      // 답은 끝났는데 대기 중인 질문이 남아 있으면 이어서 시작한다
      if (!isPending(meta.data) && meta.data.status !== "error" && (c.queue || []).length) {
        const started = await next(env, id).catch(() => null);
        if (started) return json(started);
      }
      return json({ meta: meta.data, conv: c });
    }
    if (m === "PATCH") {
      const b = await body(req);
      const patch = {};
      if (b.title !== undefined) {
        const title = String(b.title || "").trim().slice(0, 60);
        if (!title) throw fail(400, "제목을 입력해 주세요");
        patch.title = title;
      }
      if (b.folder !== undefined) {  // 빈 값이면 폴더에서 뺀다
        const folder = String(b.folder || "");
        if (folder && !ID.test(folder)) throw fail(400, "폴더가 잘못됐어요");
        patch.folder = folder;
      }
      if (!Object.keys(patch).length) throw fail(400, "바꿀 내용이 없어요");
      const meta = await update(env, `meta/${id}.json`, (cur) => {
        if (!cur) throw fail(404, "대화를 찾지 못했어요");
        return { ...cur, ...patch };
      }, "대화 정보 수정");
      return json({ meta });
    }
    if (m === "DELETE") {
      const found = await existing(env, [`convs/${id}.json`, `meta/${id}.json`], [`uploads/${id}`, `outputs/${id}`]);
      await deletePaths(env, found, "대화 삭제");
      return json({ ok: true });
    }
  }
  if ((g = p.match(/^\/conv\/([a-z0-9]+)\/(retry|edit|stop|next)$/)) && m === "POST") {
    const id = checkId(g[1]);
    if (g[2] === "retry") return retry(req, env, id);
    if (g[2] === "edit") return edit(req, env, id);
    if (g[2] === "stop") return stop(env, id);
    const started = await next(env, id);
    return json(started || { started: false });
  }
  if ((g = p.match(/^\/conv\/([a-z0-9]+)\/queue\/([a-z0-9]+)$/)) && m === "DELETE") {
    const id = checkId(g[1]);
    const qid = checkId(g[2]);
    // 그 사이에 이미 시작된 질문이면 removed 가 false 다
    let removed = false;
    let conv = await update(env, `convs/${id}.json`, (c) => {
      if (!c) throw fail(404, "대화를 찾지 못했어요");
      removed = (c.queue || []).some((x) => x.id === qid);
      return removed ? { ...c, queue: c.queue.filter((x) => x.id !== qid) } : undefined;
    }, "대기 질문 취소");
    if (!conv) {
      const c = await readJSON(env, `convs/${id}.json`);
      conv = c ? c.data : { id, messages: [] };
    }
    return json({ conv, removed });
  }
  if ((g = p.match(/^\/live\/([a-z0-9]+)$/)) && m === "GET") {
    const id = checkId(g[1]);
    return json(await live(env, id).read(String(url.searchParams.get("run") || ""), Number(url.searchParams.get("m")) || 0, Number(url.searchParams.get("n")) || 0));
  }

  if (p === "/docs" && m === "GET") {
    const docs = await listDir(env, "docs");
    docs.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    return json({ docs });
  }
  if ((g = p.match(/^\/docs\/([a-z0-9]+)$/))) {
    const id = checkId(g[1]);
    if (m === "PUT") return saveDoc(req, env, id);
    if (m === "DELETE") {
      const found = await existing(env, [`docs/${id}.json`], [`files/${id}`]);
      await deletePaths(env, found, "서류 삭제");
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
function isPending(meta) {
  return !!meta && meta.status === "pending" && Date.now() - Date.parse(meta.pendingSince || 0) < STALE_MS;
}

function pick(list, v, d) {
  return list.includes(v) ? v : d;
}

function attachments(list, id) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_FILES).map((f) => {
    const path = String((f && f.path) || "");
    if (!FILE_PATH.test(path) || !path.startsWith(`uploads/${id}/`) || path.includes("..")) throw fail(400, "첨부 파일 경로가 잘못됐어요");
    return { name: String(f.name || path.split("/").pop()).slice(0, 200), path, size: Number(f.size) || 0, type: String(f.type || "").slice(0, 100) };
  });
}

async function ask(req, env) {
  const b = await body(req);
  const text = String(b.text || "").replace(/\r\n/g, "\n").trim();
  if (text.length > 60000) throw fail(400, "한 번에 6만 자까지 보낼 수 있어요");
  const model = pick(MODELS, b.model, "opus");
  const effort = pick(EFFORTS, b.effort, "xhigh");
  const now = new Date().toISOString();
  const id = b.id ? checkId(String(b.id)) : newId();
  const attached = attachments(b.files, id);
  if (!text && !attached.length) throw fail(400, "내용을 입력해 주세요");
  const cur0 = b.id ? await readJSON(env, `meta/${id}.json`) : null;
  if (b.id && !cur0 && !b.isNew) throw fail(404, "대화를 찾지 못했어요");
  const msg = { role: "user", text, at: now, model, effort };
  if (attached.length) msg.files = attached;
  const folder = typeof b.folder === "string" && ID.test(b.folder) ? b.folder : "";  // 새 대화를 폴더 안에서 시작할 때

  // 앞 질문의 답을 쓰는 중이면 대기열에 넣는다. 답이 끝나면 이어서 시작한다.
  if (cur0 && isPending(cur0.data)) {
    const item = { ...msg, id: newId() };
    delete item.role;
    const conv = await update(env, `convs/${id}.json`, (c) => {
      const cc = c || { id, created: now, messages: [] };
      if ((cc.queue || []).length >= MAX_QUEUE) throw fail(400, `대기 중인 질문은 ${MAX_QUEUE}개까지예요`);
      return { ...cc, queue: (cc.queue || []).concat(item) };
    }, "대기 질문");
    // 그 사이에 답이 끝났으면 바로 시작한다
    const started = await next(env, id).catch(() => null);
    if (started) return json({ id, ...started });
    const meta = await readJSON(env, `meta/${id}.json`);
    return json({ id, meta: meta ? meta.data : cur0.data, conv, queued: true });
  }

  const run = newId();
  const conv = await update(env, `convs/${id}.json`, (c) => {
    const cc = c || { id, created: now, messages: [] };
    cc.messages.push(msg);
    return cc;
  }, "질문");
  const meta = await update(env, `meta/${id}.json`, (cur) => ({
    ...(cur || { id, title: makeTitle(text || attached.map((f) => f.name).join(", ")), created: now, ...(folder ? { folder } : {}) }),
    updated: now,
    status: "pending",
    pendingSince: now,
    run,
    error: null,
    count: ((cur && cur.count) || 0) + 1,
  }), "질문");
  await dispatchOrFail(env, id);
  return json({ id, meta, conv });
}

// 대기열 맨 앞 질문을 대화로 옮기고 답변 실행을 시작한다. 시작했으면 { meta, conv }, 아니면 null.
async function next(env, id) {
  const c0 = await readJSON(env, `convs/${id}.json`);
  if (!c0 || !(c0.data.queue || []).length) return null;
  const now = new Date().toISOString();
  const run = newId();
  // 먼저 상태를 "답 쓰는 중"으로 바꿔 자리를 잡는다(동시에 두 번 시작되지 않게)
  const claimed = await update(env, `meta/${id}.json`, (m) => {
    if (!m || isPending(m)) return undefined;
    return { ...m, status: "pending", pendingSince: now, run, error: null, updated: now };
  }, "대기 질문 시작");
  if (!claimed) return null;
  let moved = false;
  const conv = await update(env, `convs/${id}.json`, (c) => {
    const q = (c && c.queue) || [];
    if (!c || !q.length) return undefined;
    const { id: _qid, ...item } = q[0];
    moved = true;
    return { ...c, messages: c.messages.concat({ role: "user", ...item, at: now }), queue: q.slice(1) };
  }, "대기 질문 시작");
  if (!moved) {
    await update(env, `meta/${id}.json`, (m) => (m && m.run === run ? { ...m, status: "idle" } : undefined), "대기 질문 없음");
    return null;
  }
  const meta = await update(env, `meta/${id}.json`, (m) => ({ ...m, count: (m.count || 0) + 1 }), "대기 질문 시작");
  await dispatchOrFail(env, id);
  return { meta, conv };
}

// 실패했거나 끊긴 질문을 다시 보낸다. regen 이면 마지막 답을 지우고 다시 받는다.
async function retry(req, env, id) {
  const b = await bodyOpt(req);
  const cur = await readJSON(env, `meta/${id}.json`);
  if (!cur) throw fail(404, "대화를 찾지 못했어요");
  if (isPending(cur.data) && (await live(env, id).alive(cur.data.run || "", Date.parse(cur.data.pendingSince || 0)))) throw fail(409, "아직 답을 쓰는 중이에요");
  const now = new Date().toISOString();
  const run = newId();
  const conv = await update(env, `convs/${id}.json`, (c) => {
    if (!c) throw fail(404, "대화를 찾지 못했어요");
    const msgs = c.messages.slice();
    if (b.regen) while (msgs.length && msgs[msgs.length - 1].role !== "user") msgs.pop();
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== "user") throw fail(400, "다시 받을 질문이 없어요");
    msgs[msgs.length - 1] = { ...last, model: pick(MODELS, b.model, last.model), effort: pick(EFFORTS, b.effort, last.effort) };
    return { ...c, messages: msgs };
  }, "다시 질문");
  const meta = await update(env, `meta/${id}.json`, (c) => ({ ...c, status: "pending", pendingSince: now, run, error: null, updated: now }), "다시 질문");
  await dispatchOrFail(env, id);
  return json({ meta, conv });
}

// 보낸 질문을 고쳐서 다시 묻는다. 그 질문 뒤의 대화는 지운다.
async function edit(req, env, id) {
  const b = await body(req);
  const text = String(b.text || "").replace(/\r\n/g, "\n").trim();
  if (text.length > 60000) throw fail(400, "한 번에 6만 자까지 보낼 수 있어요");
  const cur = await readJSON(env, `meta/${id}.json`);
  if (!cur) throw fail(404, "대화를 찾지 못했어요");
  const now = new Date().toISOString();
  const run = newId();
  const conv = await update(env, `convs/${id}.json`, (c) => {
    const i = c ? c.messages.findIndex((x) => x.role === "user" && x.at === b.at) : -1;
    if (i < 0) throw fail(404, "고칠 질문을 찾지 못했어요");
    const old = c.messages[i];
    if (!text && !(old.files || []).length) throw fail(400, "내용을 입력해 주세요");
    const msgs = c.messages.slice(0, i);
    msgs.push({ ...old, text, at: now, model: pick(MODELS, b.model, old.model), effort: pick(EFFORTS, b.effort, old.effort), edited: true });
    return { ...c, messages: msgs };
  }, "질문 수정");
  // 쓰고 있던 답은 멈춘다(실행 번호가 달라져 저장되지 않는다)
  if (isPending(cur.data) && cur.data.run) await live(env, id).stop(cur.data.run).catch(() => {});
  const meta = await update(env, `meta/${id}.json`, (c) => ({ ...c, status: "pending", pendingSince: now, run, error: null, updated: now }), "질문 수정");
  await dispatchOrFail(env, id);
  return json({ meta, conv });
}

// 답 쓰기를 멈춘다. 실행기가 신호를 보고 쓰던 데까지 저장한다. 실행기가 없으면 여기서 끝낸다.
async function stop(env, id) {
  const cur = await readJSON(env, `meta/${id}.json`);
  if (!cur) throw fail(404, "대화를 찾지 못했어요");
  const st = cur.data;
  if (!isPending(st)) return json({ meta: st, stopping: false });
  const run = st.run || "";
  await live(env, id).stop(run);
  if (await live(env, id).alive(run, Date.parse(st.pendingSince || 0))) return json({ meta: st, stopping: true });
  const meta = await update(env, `meta/${id}.json`, (m) => (m && m.run === st.run && m.status === "pending" ? { ...m, status: "idle", error: null } : undefined), "멈춤");
  const started = await next(env, id).catch(() => null);
  return json(started || { meta: meta || st, stopping: false });
}

function live(env, id) {
  return env.LIVE.get(env.LIVE.idFromName(id));
}

async function liveKey(env, id) {
  return hmacHex(String(env.GH_TOKEN), "live-v1:" + id);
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
  if (b.file && b.file.path) {
    const path = String(b.file.path);
    if (!FILE_PATH.test(path) || !path.startsWith(`files/${id}/`) || path.includes("..")) throw fail(400, "원본 파일 경로가 잘못됐어요");
    file = { name: String(b.file.name || path.split("/").pop()).slice(0, 200), path, type: String(b.file.type || "").slice(0, 100), size: Number(b.file.size) || 0 };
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

// ---------- 파일 ----------
// 브라우저가 base64로 보낸 본문을 풀지 않고 그대로 GitHub 요청 본문 사이에 끼워 흘려보낸다(무료 플랜 CPU 한도 때문).
// 파일 이름은 주소에 싣지 않고 X-Name 머리말(주소 인코딩)로 받는다.
async function upload(req, env, dir) {
  if (!DIR.test(dir)) throw fail(400, "잘못된 위치예요");
  let raw = "file";
  try {
    raw = decodeURIComponent(req.headers.get("X-Name") || "") || "file";
  } catch (_) {}
  const name = raw.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "_").replace(/^\.+/, "_").slice(-150) || "file";
  const len = Number(req.headers.get("Content-Length") || 0);
  if (!len || !req.body) throw fail(411, "파일 크기를 알 수 없어요");
  if (len > Math.ceil(MAX_FILE / 3) * 4 + 8) throw fail(413, "파일은 20MB까지 올릴 수 있어요");
  const path = `${dir}/${Date.now().toString(36)}-${name}`;
  const enc = new TextEncoder();
  const pre = enc.encode('{"message":"파일 올림","content":"');
  const post = enc.encode('"}');
  const stream = new FixedLengthStream(pre.length + len + post.length);
  const sent = fetch(GH + `${dataRepo(env)}/contents/${encPath(path)}`, {
    method: "PUT",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "cosmetic-qa-chat", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: stream.readable,
  });
  const w = stream.writable.getWriter();
  await w.write(pre);
  w.releaseLock();
  await req.body.pipeTo(stream.writable, { preventClose: true });
  const w2 = stream.writable.getWriter();
  await w2.write(post);
  await w2.close();
  const r = await sent;
  if (!r.ok) {
    console.log("upload", r.status, (await r.text()).slice(0, 200));
    throw fail(502, "파일을 저장하지 못했어요", "upload");
  }
  return json({ path, name: raw.slice(0, 200), size: Math.floor((len * 3) / 4) });
}

async function download(env, path) {
  if (!FILE_PATH.test(path) || path.includes("..")) throw fail(400, "잘못된 파일이에요");
  const r = await fetch(GH + `${dataRepo(env)}/contents/${encPath(path)}`, {
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github.raw+json", "User-Agent": "cosmetic-qa-chat", "X-GitHub-Api-Version": "2022-11-28" },
    cache: "no-store",
  });
  if (!r.ok) throw fail(404, "파일을 찾지 못했어요");
  return new Response(r.body, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
}

// 대화 검색용. 모든 대화 파일을 GitHub에서 한 번에 받아 풀지 않고 그대로 넘긴다(무료 플랜 CPU 한도 때문).
async function dump(env) {
  const r = await fetch(GH + "/graphql", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, "User-Agent": "cosmetic-qa-chat", "Content-Type": "application/json" },
    body: JSON.stringify({
      query: "query($o:String!,$r:String!){repository(owner:$o,name:$r){object(expression:\"HEAD:convs\"){... on Tree{entries{name object{... on Blob{text isTruncated}}}}}}}",
      variables: { o: env.OWNER, r: env.DATA_REPO },
    }),
    cache: "no-store",
  });
  if (!r.ok) throw fail(502, "대화를 불러오지 못했어요");
  return new Response(r.body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

// 있는 파일만 골라 경로 목록으로 돌려준다(GraphQL 한 번)
async function existing(env, files, dirs) {
  const parts = [];
  files.forEach((f, i) => parts.push(`f${i}: object(expression: ${JSON.stringify("HEAD:" + f)}) { ... on Blob { oid } }`));
  dirs.forEach((d, i) => parts.push(`d${i}: object(expression: ${JSON.stringify("HEAD:" + d)}) { ... on Tree { entries { name type } } }`));
  const d = await gql(env, `query($o:String!,$r:String!){repository(owner:$o,name:$r){${parts.join(" ")}}}`);
  const repo = (d && d.repository) || {};
  const out = [];
  files.forEach((f, i) => { if (repo["f" + i]) out.push(f); });
  dirs.forEach((dir, i) => {
    const t = repo["d" + i];
    for (const e of (t && t.entries) || []) if (e.type === "blob") out.push(`${dir}/${e.name}`);
  });
  return out;
}

// 여러 파일을 커밋 하나로 지운다(Git Data API)
async function deletePaths(env, paths, message) {
  if (!paths.length) return;
  for (let i = 0; i < 3; i++) {
    const ref = await gh(env, `${dataRepo(env)}/git/ref/heads/main`);
    const head = ref.object.sha;
    const commit = await gh(env, `${dataRepo(env)}/git/commits/${head}`);
    const tree = await gh(env, `${dataRepo(env)}/git/trees`, {
      method: "POST",
      body: { base_tree: commit.tree.sha, tree: paths.map((p) => ({ path: p, mode: "100644", type: "blob", sha: null })) },
    });
    const next = await gh(env, `${dataRepo(env)}/git/commits`, { method: "POST", body: { message, tree: tree.sha, parents: [head] } });
    try {
      await gh(env, `${dataRepo(env)}/git/refs/heads/main`, { method: "PATCH", body: { sha: next.sha } });
      return;
    } catch (e) {
      if (e.gh === 422 && i < 2) continue;
      throw e;
    }
  }
}

async function gql(env, query, variables) {
  const r = await fetch(GH + "/graphql", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, "User-Agent": "cosmetic-qa-chat", "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: Object.assign({ o: env.OWNER, r: env.DATA_REPO }, variables || {}) }),
    cache: "no-store",
  });
  if (!r.ok) throw new Error("GitHub GraphQL " + r.status);
  const d = await r.json();
  if (d.errors && !d.data) throw new Error("GitHub GraphQL " + JSON.stringify(d.errors).slice(0, 200));
  return d.data;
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
    if (next === undefined) return undefined;
    try {
      await writeFile(env, path, new TextEncoder().encode(JSON.stringify(next, null, 1) + "\n"), cur && cur.sha, message);
      return next;
    } catch (e) {
      if ((e.gh === 409 || e.gh === 422) && i < 3) continue;
      throw e;
    }
  }
}

// 폴더 안 JSON 파일들을 한 번에 읽는다(GraphQL)
async function listDir(env, dir) {
  const d = await gql(env, "query($o:String!,$r:String!,$e:String!){repository(owner:$o,name:$r){object(expression:$e){... on Tree{entries{name object{... on Blob{text}}}}}}}", { e: "HEAD:" + dir });
  const obj = d && d.repository && d.repository.object;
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

async function bodyOpt(req) {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? b : {};
  } catch (_) {
    return {};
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

// ---------- 답 쓰는 동안의 진행 상황 ----------
// 대화 하나에 하나씩. 실행기가 1~2초마다 지금 상태와 쓰고 있는 글을 넣고, 화면이 읽어 간다.
export class Live extends DurableObject {
  async load() {
    if (!this.s) this.s = (await this.ctx.storage.get("s")) || {};
    return this.s;
  }

  async push(d) {
    const s = await this.load();
    const run = String((d && d.run) || "");
    if (!run) return { stop: false };
    if (s.run !== run) this.s = { run, stopRun: s.stopRun, started: Date.now() };
    const n = this.s;
    n.st = String(d.st || "").slice(0, 20);
    n.detail = String(d.detail || "").slice(0, 120);
    n.m = Number(d.m) || 0;
    n.text = String(d.text || "").slice(0, 200000);
    n.stats = d.stats && typeof d.stats === "object" ? d.stats : null;
    n.done = !!d.done;
    n.at = Date.now();
    await this.ctx.storage.put("s", n);
    return { stop: n.stopRun === run };
  }

  async read(run, m, len) {
    const s = await this.load();
    if (!run || s.run !== run) return { wait: true, stopping: !!run && s.stopRun === run };
    const text = s.text || "";
    const same = m === s.m && len <= text.length;
    return { run, st: s.st, detail: s.detail, m: s.m, from: same ? len : 0, text: same ? text.slice(len) : text, done: !!s.done, stats: s.stats, started: s.started, at: s.at, now: Date.now(), stopping: s.stopRun === run };
  }

  async stop(run) {
    const s = await this.load();
    s.stopRun = String(run || "");
    await this.ctx.storage.put("s", s);
    return { ok: true };
  }

  // 실행기가 살아 있는지. 시작한 지 얼마 안 됐으면(아직 준비 중) 살아 있는 것으로 본다.
  async alive(run, since) {
    const s = await this.load();
    if (s.run === run && s.at && Date.now() - s.at < DEAD_MS) return true;
    return Date.now() - (since || 0) < DEAD_MS;
  }
}
