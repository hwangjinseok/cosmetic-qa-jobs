// 자기소개서 첨삭 및 면접 준비 탭의 중간 서버.
// 비밀번호 확인, 비공개 저장소(대화, 서류, 지침) 읽고 쓰기, 답변 Actions 실행을 맡는다.
// 답을 쓰는 동안의 진행 상황과 글자는 Durable Object(Live)에 잠깐 담아 두고 화면이 1초마다 읽어 간다.
// 비밀값: GH_TOKEN(비공개 저장소 Contents 읽기쓰기 + 사이트 저장소 Actions 쓰기), CHAT_PASSWORD(처음 비밀번호)
// 사이트에서 비밀번호를 바꾸면 Durable Object(Store)에 저장하고, 그때부터는 CHAT_PASSWORD 대신 그것을 쓴다.
// 즐겨찾기, 캘린더, 답변 모음, 기억, 예약 같은 내 자료는 비공개 저장소 user/<이름>.json 에 둔다.
// 제약 품질 채용 화면은 주소 앞에 /pharma 를 붙여 부른다. 비밀번호는 같이 쓰고, 대화, 서류, 지침, 내 자료는 비공개 저장소의 pharma/ 아래에 따로 둔다.
// 5분마다 도는 예약(cron)이 예약 작업을 시작하고, 사용 한도에 걸렸던 예약 작업을 한도가 풀린 뒤 다시 시작한다.
import { DurableObject } from "cloudflare:workers";

const GH = "https://api.github.com";
const ID = /^[a-z0-9]{6,24}$/;
const SHA = /^[0-9a-f]{40}$/;
const STALE_MS = 32 * 60 * 1000;
const DEAD_MS = 150 * 1000; // 이 시간 동안 실행기 소식이 없으면 끊긴 것으로 본다
const MAX_QUEUE = 10;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_FOLDERS = 60;
const MAX_CONV = 500 * 1024; // 대화 파일이 이보다 크면 새 질문을 받지 않는다(읽고 쓰는 데 무료 플랜 CPU 한도를 넘는다)
const DIR = /^(uploads|files)\/[a-z0-9]{6,24}$/;
const FILE_PATH = /^(uploads|outputs|files)\/[a-z0-9]{6,24}\/[^\/]{1,200}$/;
const MODELS = ["fable", "opus", "sonnet", "haiku"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const KINDS = ["이력서", "경험 정리", "자기소개서", "기타"];
const SEED_KINDS = ["이력서", "경험 정리"];  // 제약 쪽을 처음 열 때 한 번 옮겨 오는 서류
// 내 자료 파일 이름과 항목 수 한도
const DATA = { fav: 3000, favco: 2000, cal: 5000, bank: 2000, mem: 500, iv: 3000, sched: 200, prefs: 100 };
const ITEM_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const MAX_ITEM = 40000;
const MAX_DATA = 1500000;
const SCHED_FOLDER = { id: "schedule", name: "예약" };
const TASKS = ["review", "check", "follow", "match", "fit"];
const FORMS = ["hwpx", "docx", "site", "new"];  // 이력서 양식(new: 양식 없이 Word로 새로 만들기)
const UNITS = ["공백 포함", "공백 제외", "바이트"];
const KST = 9 * 3600 * 1000;

// 제약 쪽 요청이면 비공개 저장소의 모든 경로 앞에 pharma/ 를 붙인다. 코드 안에서 쓰는 경로(meta/, convs/ …)는 양쪽이 같다
function sideOf(env, side) {
  return side ? { ...env, SIDE: side } : env;
}

function at(env, path) {
  return (env.SIDE ? env.SIDE + "/" : "") + path;
}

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
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAll(env));
  },
};

async function route(req, env) {
  const url = new URL(req.url);
  let p = url.pathname.replace(/\/+$/, "") || "/";
  if (/^\/pharma(\/|$)/.test(p)) {
    env = sideOf(env, "pharma");
    p = p.slice(7) || "/";
  }
  const m = req.method;

  if (p === "/" && m === "GET") return json({ ok: true });
  if (p === "/login" && m === "POST") return login(req, env);
  // 비밀번호를 잊었을 때 처음 비밀번호(CHAT_PASSWORD)로 되돌린다. GitHub Actions(비밀번호 되돌리기)가 부른다.
  if (p === "/admin/reset-password" && m === "POST") {
    if (!env.GH_TOKEN || !safeEqual(req.headers.get("X-Admin-Key") || "", await hmacHex(String(env.GH_TOKEN), "admin-reset-v1"))) throw fail(401, "열쇠가 맞지 않아요", "auth");
    await store(env).clearAuth();
    return json({ ok: true });
  }
  // 식약처 「화장품 GMP 적합업소 현황」 게시판을 대신 받아 준다. 식약처가 GitHub 서버의 접속을 받지 않아서, 회사 목록 실행(lists.yml)이 여기를 거친다.
  // 받는 주소는 그 게시판의 목록, 글, 글에 붙은 파일 세 가지뿐이고, GitHub Actions 만 아는 열쇠가 있어야 한다.
  if (p === "/relay/gmp" && m === "GET") {
    if (!env.GH_TOKEN || !safeEqual(req.headers.get("X-Relay-Key") || "", await hmacHex(String(env.GH_TOKEN), "gmp-relay-v1"))) throw fail(401, "열쇠가 맞지 않아요", "auth");
    return gmpRelay(url.searchParams);
  }
  let g;

  // 답변 실행기(GitHub Actions)가 부르는 주소. 대화 번호로 만든 열쇠로 확인한다.
  if ((g = p.match(/^\/live\/([a-z0-9]+)(\/next)?$/)) && m === "POST") {
    const id = checkId(g[1]);
    if (!env.GH_TOKEN || !safeEqual(req.headers.get("X-Live-Key") || "", await liveKey(env, id))) throw fail(401, "열쇠가 맞지 않아요", "auth");
    if (g[2]) return json({ started: !!(await next(env, id)) });
    return json(await live(env, id).push(await body(req)));
  }

  await requireAuth(req, env);

  if (p === "/password" && m === "POST") return changePassword(req, env);
  if (p === "/data" && m === "GET") return dataAll(env);
  if ((g = p.match(/^\/data\/([a-z]+)$/))) {
    const name = g[1];
    if (!DATA[name]) throw fail(404, "없는 자료예요");
    if (m === "GET") return dataOne(env, name);
    if (m === "PATCH") return dataPatch(req, env, name);
  }

  if (p === "/state" && m === "GET") {
    const [convs, settings] = await Promise.all([listDir(env, "meta"), readJSON(env, "settings.json")]);
    convs.sort(byUpdated);
    const s = settings ? settings.data : {};
    return json({ convs, settings: s, folders: Array.isArray(s.folders) ? s.folders : [] });
  }
  // 위와 같은 내용을 GitHub 응답 그대로 넘긴다(대화가 많아져도 무료 플랜 CPU 한도에 걸리지 않게). 화면이 풀어서 목록을 만든다.
  // 예전 화면은 계속 /state 를 쓴다.
  if (p === "/state2" && m === "GET") {
    return passGql(env, "query($o:String!,$r:String!,$a:String!,$b:String!){repository(owner:$o,name:$r){meta:object(expression:$a){... on Tree{entries{name object{... on Blob{text isTruncated}}}}} settings:object(expression:$b){... on Blob{text isTruncated}}}}", { a: "HEAD:" + at(env, "meta"), b: "HEAD:" + at(env, "settings.json") });
  }
  if (p === "/settings" && m === "PUT") {
    const b = await body(req);
    const s = {
      guidelines: typeof b.guidelines === "string" && b.guidelines.trim() ? clip(b.guidelines, 20000) : null,
      model: MODELS.includes(b.model) ? b.model : "opus",
      effort: EFFORTS.includes(b.effort) ? b.effort : "xhigh",
    };
    // 폴더 목록도 같은 파일에 있으니 그대로 둔다
    const saved = await update(env, "settings.json", (cur) => ({ ...s, folders: cur && Array.isArray(cur.folders) ? cur.folders : [], ...(cur && cur.seeded ? { seeded: cur.seeded } : {}) }), "지침 수정");
    return json({ settings: saved });
  }
  // 대화를 묶는 폴더 목록(이름과 순서). 어느 대화가 어느 폴더인지는 대화마다 따로 적는다.
  if (p === "/folders" && m === "PUT") {
    const b = await body(req);
    const seen = new Set();
    const folders = [];
    for (const f of Array.isArray(b.folders) ? b.folders : []) {
      const id = String((f && f.id) || "");
      const name = clip(String((f && f.name) || "").replace(/\s+/g, " ").trim(), 30);
      if (!ID.test(id) || !name || seen.has(id)) continue;
      seen.add(id);
      const guide = typeof f.guide === "string" ? clip(f.guide.replace(/\r\n/g, "\n").trim(), 4000) : "";
      const parent = typeof f.parent === "string" && ID.test(f.parent) && f.parent !== id ? f.parent : "";
      const o = { id, name };
      if (parent) o.parent = parent;
      if (guide) o.guide = guide;
      folders.push(o);
      if (folders.length >= MAX_FOLDERS) break;
    }
    // known: 이 화면이 알고 있던 폴더 번호들. 거기에 없는데 서버에 있는 폴더는 그 사이 다른 기기나 예약이 만든 것이라 지우지 않고 뒤에 붙인다.
    // (known 을 보내지 않는 예전 화면은 전처럼 보낸 목록으로 바꾼다)
    const known = Array.isArray(b.known) ? new Set(b.known.map(String)) : null;
    const saved = await update(env, "settings.json", (cur) => {
      const c = cur || {};
      const extra = known ? (Array.isArray(c.folders) ? c.folders : []).filter((f) => f && ID.test(String(f.id || "")) && !known.has(f.id) && !seen.has(f.id)) : [];
      const list = folders.concat(extra).slice(0, MAX_FOLDERS).map((f) => ({ ...f }));
      // 폴더 안에는 폴더를 한 단계만 둔다. 상위 폴더가 없거나 그 자신이 하위 폴더면 맨 위로 올린다.
      const top = new Set(list.filter((f) => !f.parent).map((f) => f.id));
      for (const f of list) if (f.parent && !top.has(f.parent)) delete f.parent;
      return { ...c, folders: list };
    }, "폴더 수정");
    return json({ folders: saved.folders });
  }

  if (p === "/seed" && m === "POST") return json(await seed(env));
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
      // 실행기가 끝내 소식을 주지 않은 질문은 실패로 적어 둔다(목록과 다른 기기에도 그렇게 보이게)
      if (meta.data.status === "pending" && !isPending(meta.data) && !(c.queue || []).length) {
        const fixed = await update(env, `meta/${id}.json`, (m) => (m && m.status === "pending" && !isPending(m) ? { ...m, status: "error", error: "답을 받지 못했어요" } : undefined), "응답 없음").catch(() => null);
        if (fixed) meta.data = fixed;
      }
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
        const title = clip(String(b.title || "").trim(), 60);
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
      const dirs = await freeFileDirs(env, id);
      const found = await existing(env, [`convs/${id}.json`, `meta/${id}.json`], dirs.flatMap((x) => [`uploads/${x}`, `outputs/${x}`]));
      await deletePaths(env, found, "대화 삭제");
      return json({ ok: true });
    }
  }
  if ((g = p.match(/^\/conv\/([a-z0-9]+)\/(retry|edit|stop|next|fork)$/)) && m === "POST") {
    const id = checkId(g[1]);
    if (g[2] === "fork") return fork(req, env, id);
    if (g[2] === "retry") return retry(req, env, id);
    if (g[2] === "edit") return edit(req, env, id);
    if (g[2] === "stop") return stop(env, id);
    const started = await next(env, id);
    return json(started || { started: false });
  }
  if ((g = p.match(/^\/conv\/([a-z0-9]+)\/queue\/([a-z0-9]+)\/now$/)) && m === "POST") return sendNow(env, checkId(g[1]), checkId(g[2]));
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
  // 위와 같은 읽기. 읽은 자리(m, n)를 본문으로 받아 주소가 늘 같다(주소가 바뀌면 브라우저가 읽을 때마다 사전 확인 요청을 한 번씩 더 보낸다).
  // POST /live/<번호> 는 답변 실행기가 쓰는 주소라 /read 를 붙였다.
  if ((g = p.match(/^\/live\/([a-z0-9]+)\/read$/)) && m === "POST") {
    const id = checkId(g[1]);
    const b = await bodyOpt(req);
    return json(await live(env, id).read(String(b.run || ""), Number(b.m) || 0, Number(b.n) || 0));
  }

  if (p === "/docs" && m === "GET") {
    const docs = await listDir(env, "docs");
    docs.sort(byUpdated);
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
    const list = await gh(env, `${dataRepo(env)}/commits?path=${encodeURIComponent(at(env, `docs/${id}.json`))}&per_page=50`);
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
  const st = store(env);
  await notLocked(st);
  const b = await body(req);
  const auth = await st.auth();
  if (!(await passwordOk(env, auth, String(b.password || "")))) {
    await st.failed();
    throw fail(401, "비밀번호가 맞지 않아요", "wrong");
  }
  await st.passed();
  return json({ token: await sessionToken(env, auth) });
}

function store(env) {
  return env.STORE.get(env.STORE.idFromName("main"));
}

// 여러 번 틀리면 잠시 막는다(5번 1분, 10번 15분, 20번 1시간)
async function notLocked(st) {
  const until = await st.locked();
  if (until) {
    const min = Math.max(1, Math.ceil((until - Date.now()) / 60000));
    throw fail(429, `비밀번호를 여러 번 틀렸어요. ${min}분 뒤에 다시 입력해 주세요`, "locked");
  }
}

async function passwordOk(env, auth, pw) {
  if (auth && auth.salt && auth.hash) return safeEqual(await hmacHex(String(env.GH_TOKEN), "pw-v2:" + auth.salt + ":" + pw), auth.hash);
  return safeEqual(await sha256(pw), await sha256(String(env.CHAT_PASSWORD)));
}

// 비밀번호가 바뀌면 열쇠도 바뀌어서, 다른 기기는 새 비밀번호를 한 번 다시 넣어야 한다
async function sessionToken(env, auth) {
  if (auth && auth.hash) return hmacHex(String(env.GH_TOKEN), "session-v2:" + auth.hash);
  return hmacHex(String(env.GH_TOKEN), "session-v1:" + String(env.CHAT_PASSWORD));
}

async function requireAuth(req, env) {
  if (!env.CHAT_PASSWORD || !env.GH_TOKEN) throw fail(503, "아직 연결 설정이 끝나지 않았어요", "setup");
  const h = req.headers.get("Authorization") || "";
  const t = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!t || !safeEqual(t, await sessionToken(env, await store(env).auth()))) throw fail(401, "비밀번호를 다시 입력해 주세요", "auth");
}

async function changePassword(req, env) {
  const st = store(env);
  await notLocked(st);
  const b = await body(req);
  const cur = String(b.current || "");
  const next = String(b.next || "");
  const auth = await st.auth();
  if (!(await passwordOk(env, auth, cur))) {
    await st.failed();
    throw fail(401, "지금 비밀번호가 맞지 않아요", "wrong");
  }
  if (!/^[0-9]+$/.test(next)) throw fail(400, "숫자만 쓸 수 있어요");  // 잠금 화면이 숫자 자판이라 글자가 섞이면 휴대폰에서 못 넣는다
  if (next.length < 4 || next.length > 64) throw fail(400, "새 비밀번호는 4~64자로 넣어 주세요");
  if (next === cur) throw fail(400, "지금과 다른 비밀번호를 넣어 주세요");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const nauth = { salt, hash: await hmacHex(String(env.GH_TOKEN), "pw-v2:" + salt + ":" + next), at: new Date().toISOString() };
  await st.setAuth(nauth);
  return json({ token: await sessionToken(env, nauth) });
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
    return { name: clip(f.name || path.split("/").pop(), 200), path, size: Number(f.size) || 0, type: clip(f.type || "", 100) };
  });
}

// 질문에 붙는 부가 정보. 화면이 보내고 answer.py 가 읽는다.
//  refs: 참고할 다른 대화 번호들, plan: 계획 먼저 보기, grill: 그릴미(캐묻기), task: 첨삭본 아래 단추(따로 검토, 제출 전 점검, 꼬리 질문 뽑기, 공고 맞춤표, 글자 수 맞춤),
//  voice: 마이크로 답한 시간과 글자 수, iv: 모의 면접 정보, sched: 예약 작업(서버만 붙인다),
//  post: 대화에 붙인 공고(회사, 제목, 링크, 마감), resume: 이력서 양식(base: 공고 없는 공통 이력서, docs: 바탕으로 고른 서류)
function extras(b) {
  const x = {};
  if (Array.isArray(b.refs)) {
    const r = [...new Set(b.refs.map(String).filter((s) => ID.test(s)))].slice(0, 5);
    if (r.length) x.refs = r;
  }
  if (b.grill === true) x.grill = true;
  else if (b.plan === true) x.plan = true;
  const t = b.task;
  if (t && typeof t === "object" && TASKS.includes(t.kind)) {
    const task = { kind: t.kind, text: clip(t.text || "", 20000) };
    if (t.question) task.question = clip(t.question, 1000);
    if (t.company) task.company = clip(t.company, 60);
    const lim = Math.round(Number(t.limit));
    if (lim >= 10 && lim <= 20000) task.limit = lim;
    if (UNITS.includes(t.unit)) task.unit = t.unit;
    if (task.text.trim()) x.task = task;
  }
  const v = b.voice;
  if (v && typeof v === "object") x.voice = { secs: clampNum(v.secs, 0, 7200), chars: clampNum(v.chars, 0, 100000) };
  const iv = b.iv;
  if (iv && typeof iv === "object") {
    x.iv = {};
    for (const k of ["type", "question", "source"]) if (iv[k]) x.iv[k] = clip(iv[k], k === "question" ? 500 : 30);
  }
  const p = b.post;
  if (p && typeof p === "object" && typeof p.company === "string" && p.company.trim()) {
    const post = {};
    for (const [k, n] of [["id", 80], ["company", 60], ["cid", 80], ["title", 200], ["url", 500], ["deadline", 10], ["dtext", 40], ["job", 20], ["career", 40]]) {
      if (typeof p[k] === "string" && p[k].trim()) post[k] = clip(p[k].trim(), n);
    }
    if (post.url && !/^https?:\/\//.test(post.url)) delete post.url;
    x.post = post;
  }
  if (b.resume && typeof b.resume === "object" && FORMS.includes(b.resume.form)) {
    x.resume = b.resume.base === true ? { form: b.resume.form, base: true } : { form: b.resume.form };
    // docs: 바탕으로 고른 서류 번호. 모두 골랐으면 화면이 보내지 않고, 하나도 고르지 않았으면 빈 목록
    if (Array.isArray(b.resume.docs)) x.resume.docs = [...new Set(b.resume.docs.map(String).filter((s) => ID.test(s)))].slice(0, 60);
  }
  return x;
}

function clampNum(n, lo, hi) {
  n = Math.round(Number(n) || 0);
  return Math.min(hi, Math.max(lo, n));
}

async function ask(req, env) {
  return json(await startAsk(env, await body(req)));
}

// 질문을 넣고 답변 실행을 시작한다(화면의 질문과 예약 작업이 같이 쓴다)
async function startAsk(env, b, sched) {
  const text = String(b.text || "").replace(LONE, "").replace(/\r\n/g, "\n").trim();
  if (text.length > 60000) throw fail(400, "한 번에 6만 자까지 보낼 수 있어요");
  const model = pick(MODELS, b.model, "opus");
  const effort = pick(EFFORTS, b.effort, "xhigh");
  const now = new Date().toISOString();
  const id = b.id ? checkId(String(b.id)) : newId();
  const attached = sched ? [] : attachments(b.files, id);
  if (!text && !attached.length) throw fail(400, "내용을 입력해 주세요");
  const cur0 = b.id ? await readJSON(env, `meta/${id}.json`) : null;
  if (b.id && !cur0 && !b.isNew) throw fail(404, "대화를 찾지 못했어요");
  const msg = { role: "user", text, at: now, model, effort, ...extras(b) };
  if (attached.length) msg.files = attached;
  if (sched) msg.sched = sched;
  const folder = typeof b.folder === "string" && ID.test(b.folder) ? b.folder : "";  // 새 대화를 폴더 안에서 시작할 때

  // 대화 파일이 너무 커졌으면 새 질문은 받지 않는다(다시 시도, 고치기, 멈추기는 그대로 된다)
  const tooLong = (e) => { throw e && e.code === "big" ? fail(413, "대화가 너무 길어졌어요. 새 탭에서 이어 가 주세요", "long") : e; };

  // 앞 질문의 답을 쓰는 중이면 대기열에 넣는다. 답이 끝나면 이어서 시작한다.
  if (cur0 && isPending(cur0.data)) {
    const item = { ...msg, id: newId() };
    delete item.role;
    const conv = await update(env, `convs/${id}.json`, (c) => {
      const cc = c || { id, created: now, messages: [] };
      if ((cc.queue || []).length >= MAX_QUEUE) throw fail(400, `대기 중인 질문은 ${MAX_QUEUE}개까지예요`);
      return { ...cc, queue: (cc.queue || []).concat(item) };
    }, "대기 질문", MAX_CONV).catch(tooLong);
    // 그 사이에 답이 끝났으면 바로 시작한다
    const started = await next(env, id).catch(() => null);
    if (started) return { id, ...started };
    const meta = await readJSON(env, `meta/${id}.json`);
    return { id, meta: meta ? meta.data : cur0.data, conv, queued: true };
  }

  const run = newId();
  const conv = await update(env, `convs/${id}.json`, (c) => {
    const cc = c || { id, created: now, messages: [] };
    cc.messages.push(msg);
    return cc;
  }, "질문", MAX_CONV).catch(tooLong);
  const meta = await update(env, `meta/${id}.json`, (cur) => ({
    ...(cur || { id, title: sched ? clip("예약 · " + sched.title, 60) : makeTitle(text || attached.map((f) => f.name).join(", ")), created: now, ...(folder ? { folder } : {}) }),
    updated: now,
    status: "pending",
    pendingSince: now,
    run,
    error: null,
    limit: null,
    retry_at: null,
    count: ((cur && cur.count) || 0) + 1,
    ...(sched ? { sched: sched.id } : {}),
  }), "질문");
  await dispatchOrFail(env, id);
  return { id, meta, conv };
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
    return { ...m, status: "pending", pendingSince: now, run, error: null, limit: null, retry_at: null, updated: now };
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

// 실패했거나 끊긴 질문을 다시 보낸다. regen 이면 마지막 답을 다시 받는다.
// 앞의 답은 지우지 않고 그 질문의 prev 에 옮겨 둔다(최근 PREV_MAX 개). 화면의 '이전 답'에서 볼 수 있다.
const PREV_MAX = 3;
async function retry(req, env, id) {
  return json(await retryCore(env, id, await bodyOpt(req)));
}

async function retryCore(env, id, b) {
  const cur = await readJSON(env, `meta/${id}.json`);
  if (!cur) throw fail(404, "대화를 찾지 못했어요");
  if (isPending(cur.data) && (await live(env, id).alive(cur.data.run || "", Date.parse(cur.data.pendingSince || 0)))) throw fail(409, "아직 답을 쓰는 중이에요");
  const now = new Date().toISOString();
  const run = newId();
  const conv = await update(env, `convs/${id}.json`, (c) => {
    if (!c) throw fail(404, "대화를 찾지 못했어요");
    const msgs = c.messages.slice();
    const olds = [];
    if (b.regen) while (msgs.length && msgs[msgs.length - 1].role !== "user") olds.unshift(msgs.pop());
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== "user") throw fail(400, "다시 받을 질문이 없어요");
    const kept = olds.filter((m) => m && String(m.text || "").trim())
      .map((m) => ({ text: m.text, at: m.at, model: m.model, effort: m.effort, files: m.files, stopped: m.stopped }));
    const prev = [...(Array.isArray(last.prev) ? last.prev : []), ...kept].slice(-PREV_MAX);
    msgs[msgs.length - 1] = { ...last, model: pick(MODELS, b.model, last.model), effort: pick(EFFORTS, b.effort, last.effort), ...(prev.length ? { prev } : {}) };
    return { ...c, messages: msgs };
  }, "다시 질문");
  const meta = await update(env, `meta/${id}.json`, (c) => ({ ...c, status: "pending", pendingSince: now, run, error: null, limit: null, retry_at: null, updated: now }), "다시 질문");
  await dispatchOrFail(env, id);
  return { meta, conv };
}

// 대화를 이 지점에서 갈라 새 대화로 만든다(at 의 메시지까지 복사). 첨부 파일은 원래 대화의 것을 그대로 가리킨다.
async function fork(req, env, id) {
  const b = await body(req);
  const [meta0, conv0] = await Promise.all([readJSON(env, `meta/${id}.json`), readJSON(env, `convs/${id}.json`)]);
  if (!meta0 || !conv0) throw fail(404, "대화를 찾지 못했어요");
  const msgs = conv0.data.messages || [];
  const i = b.at ? msgs.findIndex((x) => x.at === b.at) : msgs.length - 1;
  if (i < 0) throw fail(404, "가를 지점을 찾지 못했어요");
  const nid = newId();
  const now = new Date().toISOString();
  const conv = { id: nid, created: now, messages: msgs.slice(0, i + 1), forked: { from: id, at: msgs[i].at } };
  const sum = conv0.data.summary;
  if (sum && typeof sum.upto === "number" && sum.upto <= i) conv.summary = sum;
  const title = clip("갈래 · " + String(meta0.data.title || "새 질문"), 60);
  const meta = { id: nid, title, created: now, updated: now, status: "idle", count: conv.messages.filter((x) => x.role === "user").length, forked: id };
  if (meta0.data.folder) meta.folder = meta0.data.folder;
  // 복사한 메시지의 첨부 파일이 들어 있는 대화 번호들. 그 대화를 지울 때 이 갈래가 쓰는 파일까지 지우지 않게 적어 둔다
  const from = new Set();
  for (const x of conv.messages) {
    const lists = [x && x.files].concat(Array.isArray(x && x.prev) ? x.prev.map((a) => a && a.files) : []);
    for (const list of lists) for (const fl of Array.isArray(list) ? list : []) {
      const hit = /^(?:uploads|outputs)\/([a-z0-9]{6,24})\//.exec(String((fl && fl.path) || ""));
      if (hit) from.add(hit[1]);
    }
  }
  if (from.size) meta.files_from = [...from].slice(0, 20);
  await writeFile(env, `convs/${nid}.json`, new TextEncoder().encode(JSON.stringify(conv, null, 1) + "\n"), null, "대화 가르기");
  await writeFile(env, `meta/${nid}.json`, new TextEncoder().encode(JSON.stringify(meta, null, 1) + "\n"), null, "대화 가르기");
  return json({ id: nid, meta, conv });
}

// 보낸 질문을 고쳐서 다시 묻는다. 그 질문 뒤의 대화는 지운다.
async function edit(req, env, id) {
  const b = await body(req);
  const text = String(b.text || "").replace(LONE, "").replace(/\r\n/g, "\n").trim();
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
    const { prev, ...rest } = old;  // 질문이 바뀌면 예전 질문의 이전 답은 두지 않는다
    msgs.push({ ...rest, text, at: now, model: pick(MODELS, b.model, old.model), effort: pick(EFFORTS, b.effort, old.effort), edited: true });
    const out = { ...c, messages: msgs };
    // 지워진 대화를 줄인 요약은 같이 지운다(남겨 두면 대화가 다시 길어졌을 때 엉뚱한 요약이 쓰인다)
    if (out.summary && !(typeof out.summary.upto === "number" && out.summary.upto < i)) delete out.summary;
    return out;
  }, "질문 수정");
  // 쓰고 있던 답은 멈춘다(실행 번호가 달라져 저장되지 않는다)
  if (isPending(cur.data) && cur.data.run) await live(env, id).stop(cur.data.run).catch(() => {});
  const meta = await update(env, `meta/${id}.json`, (c) => ({ ...c, status: "pending", pendingSince: now, run, error: null, limit: null, retry_at: null, updated: now }), "질문 수정");
  await dispatchOrFail(env, id);
  return json({ meta, conv });
}

// 답 쓰기를 멈춘다. 실행기가 신호를 보고 쓰던 데까지 저장한다. 실행기가 없으면 여기서 끝낸다.
// only 를 주면 그 실행일 때만 멈춘다.
async function stop(env, id, only) {
  const cur = await readJSON(env, `meta/${id}.json`);
  if (!cur) throw fail(404, "대화를 찾지 못했어요");
  const st = cur.data;
  if (st.status !== "pending" || (only !== undefined && (st.run || "") !== only)) return json({ meta: st, stopping: false });
  const run = st.run || "";
  await live(env, id).stop(run);
  if (isPending(st) && (await live(env, id).alive(run, Date.parse(st.pendingSince || 0)))) return json({ meta: st, stopping: true });
  const meta = await update(env, `meta/${id}.json`, (m) => (m && m.run === st.run && m.status === "pending" ? { ...m, status: "idle", error: null } : undefined), "멈춤");
  const started = await next(env, id).catch(() => null);
  return json(started || { meta: meta || st, stopping: false });
}

// 대기 질문 지금 보내기: 맨 앞으로 옮기고 쓰던 답을 멈춘다. 실행기가 쓰던 데까지 저장한 뒤 이 질문부터 시작한다.
// 그 사이에 이미 시작된 질문이면 found 가 false 다. 처음 본 실행만 멈춘다(방금 시작한 이 질문을 멈추지 않게).
async function sendNow(env, id, qid) {
  const m0 = await readJSON(env, `meta/${id}.json`);
  if (!m0) throw fail(404, "대화를 찾지 못했어요");
  let found = false;
  let conv = await update(env, `convs/${id}.json`, (c) => {
    const q = (c && c.queue) || [];
    const it = q.find((x) => x.id === qid);
    found = !!it;
    return it && q[0] !== it ? { ...c, queue: [it, ...q.filter((x) => x !== it)] } : undefined;
  }, "대기 질문 지금 보내기");
  if (!conv) conv = ((await readJSON(env, `convs/${id}.json`)) || { data: { id, messages: [] } }).data;
  if (!found) return json({ found, conv, meta: m0.data, stopping: false });
  const r = isPending(m0.data) ? await (await stop(env, id, m0.data.run || "")).json() : {};
  if (r.stopping || r.conv) return json({ found, conv, ...r });
  const started = await next(env, id).catch(() => null);
  if (started) return json({ found, ...started, stopping: false });
  const [c1, m1] = await Promise.all([readJSON(env, `convs/${id}.json`), readJSON(env, `meta/${id}.json`)]);
  return json({ found, conv: c1 ? c1.data : conv, meta: m1 ? m1.data : m0.data, stopping: false });
}

function live(env, id) {
  return env.LIVE.get(env.LIVE.idFromName((env.SIDE ? env.SIDE + ":" : "") + id));
}

async function liveKey(env, id) {
  return hmacHex(String(env.GH_TOKEN), "live-v1:" + id);
}

async function dispatchOrFail(env, id) {
  try {
    await gh(env, `/repos/${env.OWNER}/${env.SITE_REPO}/actions/workflows/${env.WORKFLOW}/dispatches`, {
      method: "POST",
      body: { ref: "main", inputs: env.SIDE ? { conv: id, side: env.SIDE } : { conv: id } },
    });
  } catch (e) {
    await update(env, `meta/${id}.json`, (c) => ({ ...(c || { id }), status: "error", error: "답변 실행을 시작하지 못했어요" }), "실행 실패").catch(() => {});
    const err = fail(502, "답변 실행을 시작하지 못했어요", "dispatch");
    err.conv = id;
    throw err;
  }
}

function makeTitle(text) {
  const line = text.split("\n").map((s) => s.trim()).find(Boolean) || "새 질문";
  return line.length > 40 ? clip(line, 40) + "…" : clip(line, 40);
}

// ---------- 서류 ----------
async function saveDoc(req, env, id) {
  const b = await body(req);
  const title = clip(String(b.title || "").trim(), 80);
  const text = String(b.text || "").replace(LONE, "").replace(/\r\n/g, "\n");
  if (!title) throw fail(400, "제목을 입력해 주세요");
  if (text.length > 200000) throw fail(400, "내용이 너무 길어요");
  const kind = KINDS.includes(b.kind) ? b.kind : "기타";
  const now = new Date().toISOString();
  let file = null;
  if (b.file && b.file.path) {
    const path = String(b.file.path);
    if (!FILE_PATH.test(path) || !path.startsWith(`files/${id}/`) || path.includes("..")) throw fail(400, "원본 파일 경로가 잘못됐어요");
    file = { name: clip(b.file.name || path.split("/").pop(), 200), path, type: clip(b.file.type || "", 100), size: Number(b.file.size) || 0 };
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

// 제약 쪽을 처음 열 때 한 번, 화장품 쪽의 이력서와 경험 정리 서류를 그대로 옮겨 온다. 그 뒤로는 양쪽이 따로다.
// 파일을 풀지 않고 이미 저장소에 있는 것(blob)을 새 자리에서 가리키게만 하므로 서류가 커도 커밋 하나로 끝난다.
async function seed(env) {
  if (!env.SIDE) throw fail(404, "없는 주소예요");
  const st = await readJSON(env, "settings.json");
  if (st && st.data && st.data.seeded) return { seeded: st.data.seeded, copied: 0 };
  const root = { ...env, SIDE: "" };
  const [src, own] = await Promise.all([listDir(root, "docs"), listDir(env, "docs")]);
  const have = new Set(own.map((d) => d.id));
  const docs = src.filter((d) => d && ID.test(String(d.id || "")) && SEED_KINDS.includes(d.kind) && !have.has(d.id)).slice(0, 60);
  if (docs.length) {
    const q = docs.map((d, i) => `f${i}: object(expression: ${JSON.stringify("HEAD:docs/" + d.id + ".json")}) { ... on Blob { oid } } d${i}: object(expression: ${JSON.stringify("HEAD:files/" + d.id)}) { ... on Tree { entries { name type oid } } }`).join(" ");
    const got = await gql(env, `query($o:String!,$r:String!){repository(owner:$o,name:$r){${q}}}`);
    const repo = (got && got.repository) || {};
    const tree = [];
    docs.forEach((d, i) => {
      if (!repo["f" + i]) return;
      tree.push({ path: at(env, `docs/${d.id}.json`), mode: "100644", type: "blob", sha: repo["f" + i].oid });
      for (const e of (repo["d" + i] && repo["d" + i].entries) || []) if (e.type === "blob") tree.push({ path: at(env, `files/${d.id}/${e.name}`), mode: "100644", type: "blob", sha: e.oid });
    });
    if (tree.length) await commitTree(env, tree, "서류 옮겨 오기");
  }
  const at0 = new Date().toISOString();
  await update(env, "settings.json", (cur) => ({ ...(cur || {}), seeded: (cur && cur.seeded) || at0 }), "서류 옮겨 옴");
  return { seeded: at0, copied: docs.length };
}

// ---------- 내 자료(즐겨찾기, 캘린더, 답변 모음, 기억, 모의 면접 기록, 예약, 화면 설정) ----------
// 파일 하나는 { 항목 번호: 항목 } 꼴. 읽기는 GitHub 응답을 풀지 않고 그대로 넘긴다(무료 플랜 CPU 한도 때문). 화면이 풀어 쓴다.
async function dataAll(env) {
  return passGql(env, DIR_QUERY, { e: "HEAD:" + at(env, "user") });
}

// 자료 하나. 한꺼번에 받을 때(GraphQL) 파일이 커서 잘려 오면 화면이 이 길로 다시 받는다. 내용을 풀지 않고 { file: 내용 } 으로 감싸 넘긴다
async function dataOne(env, name) {
  const r = await fetch(`${GH}${dataRepo(env)}/contents/${at(env, "user")}/${name}.json`, {
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github.raw+json", "User-Agent": "cosmetic-qa-chat", "X-GitHub-Api-Version": "2022-11-28" },
    cache: "no-store",
  });
  if (r.status === 404) return json({ file: {} });
  if (!r.ok) throw fail(502, "자료를 불러오지 못했어요");
  return new Response('{"file":' + (await r.text()) + "}", { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

async function passGql(env, query, variables) {
  const r = await fetch(GH + "/graphql", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, "User-Agent": "cosmetic-qa-chat", "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: Object.assign({ o: env.OWNER, r: env.DATA_REPO }, variables) }),
    cache: "no-store",
  });
  if (!r.ok) throw fail(502, "자료를 불러오지 못했어요");
  return new Response(r.body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

// 바꿀 항목만 보낸다. set: 넣거나 바꾸기(null 이면 지우기), add: 없을 때만 넣기(다른 기기 자료를 옮겨 올 때), del: 지우기
async function dataPatch(req, env, name) {
  const b = await body(req);
  const ops = [];
  for (const [kind, src] of [["set", b.set], ["add", b.add]]) {
    if (!src || typeof src !== "object" || Array.isArray(src)) continue;
    for (const id of Object.keys(src)) {
      if (!ITEM_ID.test(id)) throw fail(400, "잘못된 항목 번호예요");
      const v = src[id];
      if (v !== null && (typeof v !== "object" || Array.isArray(v))) throw fail(400, "잘못된 항목이에요");
      if (v !== null && JSON.stringify(v).length > MAX_ITEM) throw fail(413, "항목이 너무 커요");
      ops.push([v === null ? "del" : kind, id, v]);
    }
  }
  for (const id of Array.isArray(b.del) ? b.del : []) {
    if (!ITEM_ID.test(String(id))) throw fail(400, "잘못된 항목 번호예요");
    ops.push(["del", String(id), null]);
  }
  if (!ops.length) throw fail(400, "바꿀 내용이 없어요");
  if (ops.length > 500) throw fail(400, "한 번에 너무 많이 바꿨어요");
  if (name === "sched") for (const op of ops) if (op[2]) op[2] = normSched(op[2], op[1]);
  let changed = 0;
  await update(env, `user/${name}.json`, (cur) => {
    changed = 0;
    const d = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
    const before = Object.keys(d).length;
    for (const [kind, id, v] of ops) {
      if (kind === "del") { if (id in d) { delete d[id]; changed++; } }
      else if (kind === "add") { if (!(id in d)) { d[id] = v; changed++; } }
      else { d[id] = v; changed++; }
    }
    if (!changed) return undefined;
    // 한도는 늘어날 때만 본다(이미 한도를 넘은 자료도 고치거나 지울 수는 있게)
    const after = Object.keys(d).length;
    if (after > DATA[name] && after > before) throw fail(400, "항목이 너무 많아요");
    if (ops.some((o) => o[0] !== "del") && JSON.stringify(d).length > MAX_DATA) throw fail(413, "자료가 너무 커요");
    return d;
  }, "내 자료: " + name);
  return json({ ok: true, changed });
}

// ---------- 예약 작업 ----------
// 항목: { title, prompt, rule, enabled, model, effort, next, last, conv_last, watch, created, u }
// rule: { type: "once", at: "2026-12-23T21:00" } | { type: "daily", time: "08:00" } | { type: "weekly", days: [1..7(월=1)], time: "08:00" }
// 시각은 모두 한국 시간. next 는 서버가 계산한 다음 실행 시각(UTC ISO).
function normSched(v, id) {
  const r = v.rule || {};
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time || "") ? r.time : "08:00";
  let rule;
  if (r.type === "once") {
    if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(r.at || "")) throw fail(400, "예약 시각이 잘못됐어요");
    rule = { type: "once", at: r.at };
  } else if (r.type === "weekly") {
    const days = [...new Set((Array.isArray(r.days) ? r.days : []).map(Number).filter((n) => n >= 1 && n <= 7))].sort();
    if (!days.length) throw fail(400, "요일을 골라 주세요");
    rule = { type: "weekly", days, time };
  } else rule = { type: "daily", time };
  const prompt = clip(String(v.prompt || "").trim(), 4000);
  if (!prompt) throw fail(400, "예약할 내용을 넣어 주세요");
  const out = {
    ...v,
    title: clip(String(v.title || prompt.split("\n")[0]).trim(), 60),
    prompt,
    rule,
    enabled: v.enabled !== false,
    model: pick(MODELS, v.model, "opus"),
    effort: pick(EFFORTS, v.effort, "high"),
  };
  out.next = out.enabled ? nextRun(rule, Date.now(), out.last) : null;
  return out;
}

// 다음 실행 시각(UTC ms). 한 번짜리가 이미 돌았거나 너무 지난 시각이면 null.
function nextRun(rule, from, last) {
  if (!rule) return null;
  if (rule.type === "once") {
    const t = Date.parse(rule.at + ":00+09:00");
    if (isNaN(t) || last || t < from - 30 * 60 * 1000) return null;
    return new Date(t).toISOString();
  }
  const [hh, mm] = String(rule.time || "08:00").split(":").map(Number);
  const k = new Date(from + KST); // 한국 시간 기준 날짜
  for (let i = 0; i < 8; i++) {
    const t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + i, hh, mm) - KST;
    if (t <= from) continue;
    const dow = new Date(t + KST).getUTCDay() || 7;
    if (rule.type === "weekly" && !rule.days.includes(dow)) continue;
    return new Date(t).toISOString();
  }
  return null;
}

// 한 번에 시작하는 예약은 4개까지, 잠깐의 오류로 시작하지 못하면 5분 뒤에 다시(모두 3번까지)
const SCHED_STARTS = 4;
const SCHED_TRIES = 3;
// 화장품 쪽과 제약 쪽 예약을 이어서 본다. GitHub 요청 한도를 같이 쓰므로, 한쪽이 다 쓰지 않게 5분마다 먼저 보는 쪽을 바꾼다
async function runAll(env) {
  const sides = Math.floor(Date.now() / 300000) % 2 ? ["", "pharma"] : ["pharma", ""];
  let used = 0;
  for (const side of sides) {
    try {
      used += (await runSchedules(sideOf(env, side), used)) || 1;
    } catch (e) {
      console.log("cron", e && e.message);
      used += 10;
    }
  }
}

async function runSchedules(env, before = 0) {
  if (!env.GH_TOKEN) return 0;
  const f = await readJSON(env, "user/sched.json");
  if (!f || !f.data) return 1;
  const now = Date.now();
  const patch = {};
  let started = 0;
  let folderOk = false;
  // GitHub 요청 수 어림. 무료 플랜은 한 번 실행에 50개까지라, 넘칠 것 같으면 남은 일은 5분 뒤 실행에 맡긴다.
  // 예약 하나 시작에 7개(자리 잡기 2, 질문 넣기 5), 처음 한 번 예약 폴더 확인에 1~2개, 실행 시작이 실패하면 2개 더.
  let used = 1;
  const room = (n) => before + used + n <= 44;
  for (const [id, it] of Object.entries(f.data)) {
    if (!it || typeof it !== "object") continue;
    const p = {};
    // 사용 한도에 걸렸던 예약 작업은 한도가 풀린 뒤 다시 시작한다
    if (it.watch && room(1)) {
      used++;
      const m = await readJSON(env, `meta/${it.watch}.json`).catch(() => null);
      const md = m && m.data;
      if (!md || (md.status !== "pending" && !(md.status === "error" && md.limit))) p.watch = null;
      else if (md.status === "error" && md.limit) {
        const at = Date.parse(md.retry_at || "") || Date.parse(md.updated || 0) + 60 * 60 * 1000;
        if (at <= now && room(7)) {
          used += 7;
          await retryCore(env, it.watch, {}).catch((e) => console.log("cron retry", e && e.message));
        }
      }
    }
    if (it.enabled !== false && it.rule) {
      const due = it.next ? Date.parse(it.next) : Date.parse(nextRun(it.rule, now - 6 * 60 * 1000, it.last) || "");
      if (!it.next && !isNaN(due) && due > now) p.next = new Date(due).toISOString();
      if (!isNaN(due) && due <= now && started < SCHED_STARTS && room(9)) {
        started++;
        used += folderOk ? 7 : 9;
        // 먼저 지난 실행 시각과 다음 시각을 적어 자리를 잡는다. 그 뒤에 무엇이 실패해도 5분마다 같은 질문이 또 시작되지 않는다
        const stamp = new Date(now).toISOString();
        let mine = false;
        try {
          mine = (await update(env, "user/sched.json", (cur) => {
            const c = cur && cur[id];
            if (!c || (c.next || null) !== (it.next || null) || (c.last || null) !== (it.last || null)) return undefined;
            const n = { ...c, last: stamp };
            const nx = nextRun(it.rule, now, stamp);
            if (nx) n.next = nx; else delete n.next;
            delete n.error;
            if (it.rule.type === "once") n.enabled = false;
            return { ...cur, [id]: n };
          }, "예약 작업 시작")) !== undefined;
        } catch (e) {
          console.log("cron claim", e && e.message);
        }
        if (mine) {
          try {
            if (!folderOk) { await ensureSchedFolder(env); folderOk = true; }
            const text = String(it.prompt || "") + "\n\n(예약 작업: " + String(it.title || "") + ")";
            const r = await startAsk(env, { text, model: it.model, effort: it.effort, folder: SCHED_FOLDER.id }, { id, title: clip(it.title || "", 60) });
            p.conv_last = r.id;
            p.watch = r.id;
            p.tries = null;
          } catch (e) {
            console.log("cron start", e && e.message);
            const tries = (Number(it.tries) || 0) + 1;
            if (e && e.code === "dispatch") {
              used += 2;
              // 질문은 대화에 들어갔고 실행만 시작하지 못했다. 그 대화를 열면 '다시 시도'가 보인다
              if (e.conv) p.conv_last = e.conv;
              p.error = "시작하지 못했어요";
              p.tries = null;
            } else if (tries < SCHED_TRIES) {
              // 잠깐의 오류일 수 있으니 자리를 되돌려 5분 뒤 실행에서 다시 해 본다
              p.redo = { next: new Date(due).toISOString(), last: it.last || null, tries };
            } else {
              p.error = "시작하지 못했어요";
              p.tries = null;
            }
          }
        }
      }
    }
    if (Object.keys(p).length) patch[id] = p;
  }
  if (!Object.keys(patch).length) return used;
  await update(env, "user/sched.json", (cur) => {
    if (!cur) return undefined;
    const d = { ...cur };
    for (const [id, p] of Object.entries(patch)) {
      if (!d[id]) continue;
      const n = { ...d[id] };
      const { redo, ...rest } = p;
      for (const [k, v] of Object.entries(rest)) { if (v === null) delete n[k]; else n[k] = v; }
      if (redo) {
        n.next = redo.next;
        if (redo.last) n.last = redo.last; else delete n.last;
        n.tries = redo.tries;
        if (n.rule && n.rule.type === "once") n.enabled = true;
      }
      d[id] = n;
    }
    return d;
  }, "예약 작업 실행");
  return used + 2;
}

async function ensureSchedFolder(env) {
  await update(env, "settings.json", (cur) => {
    const c = cur || {};
    const fs = Array.isArray(c.folders) ? c.folders : [];
    // 폴더가 이미 꽉 찼으면 만들지 않는다(예약 결과는 폴더 밖 대화로 보인다)
    if (fs.some((x) => x.id === SCHED_FOLDER.id) || fs.length >= MAX_FOLDERS) return undefined;
    return { ...c, folders: fs.concat(SCHED_FOLDER) };
  }, "예약 폴더");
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
  const name = fileName(raw);
  const len = Number(req.headers.get("Content-Length") || 0);
  if (!len || !req.body) throw fail(411, "파일 크기를 알 수 없어요");
  if (len > Math.ceil(MAX_FILE / 3) * 4 + 8) throw fail(413, "파일은 20MB까지 올릴 수 있어요");
  const path = `${dir}/${Date.now().toString(36)}-${name}`;
  const enc = new TextEncoder();
  const pre = enc.encode('{"message":"파일 올림","content":"');
  const post = enc.encode('"}');
  const stream = new FixedLengthStream(pre.length + len + post.length);
  const sent = fetch(GH + `${dataRepo(env)}/contents/${encPath(at(env, path))}`, {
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
  return json({ path, name: clip(raw, 200), size: Math.floor((len * 3) / 4) });
}

// 저장소에 넣을 파일 이름. 못 쓰는 글자는 _ 로 바꾸고, 길면 확장자는 남기고 앞 이름을 글자 단위로 줄인다.
// UTF-8 로 200바이트, 150자까지: 리눅스는 경로 한 마디가 255바이트를 넘으면 저장소를 내려받지 못한다(한글 이름은 한 자가 3바이트).
function fileName(raw) {
  const name = String(raw || "").replace(LONE, "").replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "_").replace(/^\.+/, "_") || "file";
  const enc = new TextEncoder();
  const size = (s) => enc.encode(s).length;
  if (name.length <= 150 && size(name) <= 200) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : "";
  const stem = Array.from(ext ? name.slice(0, dot) : name);
  let bytes = size(name), units = name.length;
  while (stem.length > 1 && (bytes > 200 || units > 150)) {
    const ch = stem.pop();
    bytes -= size(ch);
    units -= ch.length;
  }
  return stem.join("") + ext;
}

async function download(env, path) {
  if (!FILE_PATH.test(path) || path.includes("..")) throw fail(400, "잘못된 파일이에요");
  const r = await fetch(GH + `${dataRepo(env)}/contents/${encPath(at(env, path))}`, {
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
      query: DIR_QUERY,
      variables: { o: env.OWNER, r: env.DATA_REPO, e: "HEAD:" + at(env, "convs") },
    }),
    cache: "no-store",
  });
  if (!r.ok) throw fail(502, "대화를 불러오지 못했어요");
  return new Response(r.body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

// 있는 파일만 골라 경로 목록으로 돌려준다(GraphQL 한 번)
async function existing(env, files, dirs) {
  const parts = [];
  files.forEach((f, i) => parts.push(`f${i}: object(expression: ${JSON.stringify("HEAD:" + at(env, f))}) { ... on Blob { oid } }`));
  dirs.forEach((d, i) => parts.push(`d${i}: object(expression: ${JSON.stringify("HEAD:" + at(env, d))}) { ... on Tree { entries { name type } } }`));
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
  await commitTree(env, paths.map((p) => ({ path: at(env, p), mode: "100644", type: "blob", sha: null })), message);
}

// 파일 여러 개를 커밋 하나로 넣거나 지운다. path 는 저장소 맨 위부터 적은 것
async function commitTree(env, entries, message) {
  for (let i = 0; i < 3; i++) {
    const ref = await gh(env, `${dataRepo(env)}/git/ref/heads/main`);
    const head = ref.object.sha;
    const commit = await gh(env, `${dataRepo(env)}/git/commits/${head}`);
    const tree = await gh(env, `${dataRepo(env)}/git/trees`, {
      method: "POST",
      body: { base_tree: commit.tree.sha, tree: entries },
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

// max 를 주면 그보다 큰 파일은 풀기 전에 거절한다(code "big")
async function readFile(env, path, ref, max) {
  const d = await gh(env, `${dataRepo(env)}/contents/${encPath(at(env, path))}${ref ? "?ref=" + ref : ""}`, { allow404: true });
  if (!d || Array.isArray(d)) return null;
  if (max && (typeof d.size === "number" ? d.size : String(d.content || "").length * 0.75) > max) throw fail(413, "파일이 너무 커요", "big");
  let b64 = d.content;
  if (!b64) {
    const blob = await gh(env, `${dataRepo(env)}/git/blobs/${d.sha}`);
    b64 = blob.content;
  }
  return { sha: d.sha, bytes: b64ToBytes(b64) };
}

async function readJSON(env, path, ref, max) {
  const f = await readFile(env, path, ref, max);
  if (!f) return null;
  return { sha: f.sha, data: JSON.parse(new TextDecoder().decode(f.bytes)) };
}

async function writeFile(env, path, bytes, sha, message) {
  const b = { message, content: bytesToB64(bytes) };
  if (sha) b.sha = sha;
  const d = await gh(env, `${dataRepo(env)}/contents/${encPath(at(env, path))}`, { method: "PUT", body: b });
  return d && d.content && d.content.sha;
}

async function update(env, path, fn, message, max) {
  for (let i = 0; i < 4; i++) {
    const cur = await readJSON(env, path, null, max);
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

// 폴더 안 JSON 파일들을 한 번에 읽는다(GraphQL). 파일이 커서 잘려 온 것은 하나씩 다시 읽는다(한 번에 5개까지).
const DIR_QUERY = "query($o:String!,$r:String!,$e:String!){repository(owner:$o,name:$r){object(expression:$e){... on Tree{entries{name object{... on Blob{text isTruncated}}}}}}}";
async function listDir(env, dir) {
  const d = await gql(env, DIR_QUERY, { e: "HEAD:" + at(env, dir) });
  const obj = d && d.repository && d.repository.object;
  const out = [];
  const cut = [];
  for (const e of (obj && obj.entries) || []) {
    if (!e.name.endsWith(".json") || !e.object) continue;
    if (e.object.isTruncated) { cut.push(e.name); continue; }
    if (typeof e.object.text !== "string") continue;
    try {
      out.push(JSON.parse(e.object.text));
    } catch (_) {}
  }
  for (const name of cut.slice(0, 5)) {
    const f = await readJSON(env, `${dir}/${name}`).catch(() => null);
    if (f && f.data && typeof f.data === "object") out.push(f.data);
  }
  return out;
}

// 대화를 지울 때 같이 지워도 되는 첨부 폴더(대화 번호)들을 고른다.
// 갈래는 원래 대화의 첨부 파일을 그대로 가리키므로, 다른 대화가 가리키고 있는 폴더는 남긴다.
// 이 대화가 가리키던 폴더 가운데 주인 대화가 이미 지워졌고 더 가리키는 대화가 없는 것은 같이 지운다.
// 대화 정보 전체를 받아 풀지 않고 글자로만 찾는다(무료 플랜 CPU 한도 때문). 헷갈리면 남기는 쪽으로 판단한다.
async function freeFileDirs(env, id) {
  const r = await fetch(GH + "/graphql", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.GH_TOKEN, "User-Agent": "cosmetic-qa-chat", "Content-Type": "application/json" },
    body: JSON.stringify({ query: DIR_QUERY, variables: { o: env.OWNER, r: env.DATA_REPO, e: "HEAD:" + at(env, "meta") } }),
    cache: "no-store",
  });
  if (!r.ok) throw new Error("GitHub GraphQL " + r.status);
  const raw = await r.text();
  if (!raw.includes('"entries"')) throw new Error("GitHub GraphQL: 대화 목록 없음");
  // 응답 안에서 파일 내용은 따옴표가 \" 로 적혀 있다. 대화 번호는 그 대화의 id 와, 갈래의 forked, files_from 에만 나온다
  const tok = (x) => '\\"' + x + '\\"';
  const entry = (x) => new RegExp('"name"\\s*:\\s*"' + x + '\\.json"').exec(raw);
  const mine = entry(id);
  let rest = raw;
  if (mine) {
    const end = raw.indexOf('"name"', mine.index + 6);
    rest = raw.slice(0, mine.index) + (end < 0 ? "" : raw.slice(end));
  }
  const out = [];
  if (!rest.includes(tok(id))) out.push(id);
  const meta = await readJSON(env, `meta/${id}.json`).catch(() => null);
  const md = (meta && meta.data) || {};
  const from = [md.forked].concat(Array.isArray(md.files_from) ? md.files_from : []);
  for (const a of new Set(from)) {
    if (typeof a !== "string" || !ID.test(a) || a === id) continue;
    if (entry(a) || rest.includes(tok(a))) continue;
    out.push(a);
  }
  return out;
}

// ---------- 도구 ----------
// 글자 수 n 에서 자른다. 이모지 같은 글자가 반으로 잘려 짝 없는 반쪽 글자가 남으면, 저장한 JSON 을 답변 실행기(파이썬)가 다시 쓰지 못한다.
// 자르지 않을 때도 이미 반쪽으로 들어온 글자는 뺀다(화면에서 먼저 잘라 보낸 제목 등).
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
function clip(s, n) {
  s = String(s == null ? "" : s);
  return (s.length > n ? s.slice(0, n) : s).replace(LONE, "");
}

// 고친 시각이 늦은 것부터. ISO 시각은 글자 순서가 곧 시간 순서라 그냥 비교한다(localeCompare 는 목록이 길면 느리다)
function byUpdated(a, b) {
  const x = String((a && a.updated) || ""), y = String((b && b.updated) || "");
  return x < y ? 1 : x > y ? -1 : 0;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

// ---------- 식약처 GMP 게시판 대신 받기 ----------
const GMP_BOARD = "https://www.mfds.go.kr/brd/m_647/";

function gmpTarget(q) {
  const kind = q.get("p") || "list", seq = q.get("seq") || "", n = q.get("n") || "", b = q.get("b") || "";
  if (kind === "list") return GMP_BOARD + "list.do";
  if (kind === "view" && /^\d{1,9}$/.test(seq)) return GMP_BOARD + "view.do?seq=" + seq;
  if (kind === "file" && /^\d{1,9}$/.test(seq) && /^[1-9]$/.test(n) && /^[a-z]{2,5}\d{2,6}$/.test(b)) {
    return GMP_BOARD + "down.do?brd_id=" + b + "&seq=" + seq + "&data_tp=A&file_seq=" + n;
  }
  return "";
}

async function gmpRelay(q) {
  const target = gmpTarget(q);
  if (!target) throw fail(400, "받을 수 없는 주소예요");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  let r, buf;
  try {
    r = await fetch(target, {
      headers: { "User-Agent": "cosmetic-qa-jobs-bot/0.1 (+https://github.com/hwangjinseok/cosmetic-qa-jobs)", Referer: GMP_BOARD + "list.do" },
      redirect: "manual", signal: ctl.signal,
    });
    if (r.status !== 200) throw fail(502, "식약처 응답 " + r.status, "relay");
    buf = await r.arrayBuffer();
  } catch (e) {
    if (e.expose) throw e;
    throw fail(504, "식약처에 접속하지 못했어요", "relay");
  } finally {
    clearTimeout(timer);
  }
  if (buf.byteLength > 20 * 1024 * 1024) throw fail(502, "받은 것이 너무 커요", "relay");
  return new Response(buf, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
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

// ---------- 비밀번호 저장과 틀린 횟수 ----------
// 하나만 쓴다(이름 "main"). 사이트에서 바꾼 비밀번호의 해시와, 연속으로 틀린 횟수를 둔다.
export class Store extends DurableObject {
  async auth() {
    return (await this.ctx.storage.get("auth")) || null;
  }

  async setAuth(a) {
    await this.ctx.storage.put("auth", a);
    await this.ctx.storage.delete("fails");
    return true;
  }

  async clearAuth() {
    await this.ctx.storage.delete("auth");
    await this.ctx.storage.delete("fails");
    return true;
  }

  async locked() {
    const f = (await this.ctx.storage.get("fails")) || {};
    return f.until && f.until > Date.now() ? f.until : 0;
  }

  async failed() {
    const f = (await this.ctx.storage.get("fails")) || { n: 0 };
    f.n = (f.n || 0) + 1;
    const wait = f.n >= 20 ? 3600e3 : f.n >= 10 ? 900e3 : f.n >= 5 ? 60e3 : 0;
    f.until = wait ? Date.now() + wait : 0;
    await this.ctx.storage.put("fails", f);
    return f.until;
  }

  async passed() {
    await this.ctx.storage.delete("fails");
    return true;
  }
}
