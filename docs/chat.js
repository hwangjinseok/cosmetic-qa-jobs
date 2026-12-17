/* 자기소개서 첨삭 및 면접 준비 (클로드) 탭.
   중간 서버(chat-worker)를 거쳐 비공개 저장소의 대화, 서류, 지침을 읽고 쓴다.
   질문을 보내면 GitHub Actions에서 Claude Code가 답을 쓰고, 쓰는 동안의 진행 상황과 글자를 1초마다 받아 보여 준다. */
(function () {
  "use strict";

  var MODELS = [["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
  var EFFORTS = [["low", "낮음"], ["medium", "보통"], ["high", "높음"], ["xhigh", "매우 높음"], ["max", "최대"]];
  var KINDS = ["이력서", "경험 정리", "자기소개서", "기타"];
  var STATUS = {
    start: "준비하는 중", think: "생각하는 중", write: "답을 쓰는 중", site: "사이트 자료 보는 중", docs: "내 서류 보는 중",
    file: "파일 읽는 중", web: "웹에서 찾는 중", work: "파일 작업 중", make: "파일 만드는 중", setup: "문서 도구 준비하는 중",
    save: "저장하는 중", stop: "멈추는 중", error: "마무리하는 중"
  };
  var STALE_MS = 32 * 60 * 1000;
  var DEAD_MS = 150 * 1000;
  var MAX_FILE = 20 * 1024 * 1024;
  var MAX_FILES = 10;
  var TOUCH = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  var RAW = "https://raw.githubusercontent.com/hwangjinseok/cosmetic-qa-jobs/main/docs/data/chat_api.json";

  var $ = function (id) { return document.getElementById(id); };
  var main = $("main");
  var API = "";
  var token = store("chat-token") || "";
  var S = {
    convs: [], settings: {}, cur: "", conv: null, meta: null, docs: null, blocks: [], prefill: null, file: null, defGuide: null, outbox: [], sendChain: Promise.resolve(),
    att: [], live: null, shown: 0, editing: "", editText: "", stopping: false, find: "", hl: "", index: null, indexSig: "", indexing: null,
    unread: {}, liveT: 0, convT: 0, tickT: 0, typeT: 0, listT: 0, stopT: 0
  };
  try { S.unread = JSON.parse(store("chat-unread") || "{}") || {}; } catch (e) { S.unread = {}; }
  // 폴더: 목록, 접어 둔 폴더(이 기기), 새 질문을 넣을 폴더, 저장 중인지 세는 번호
  S.folders = []; S.newFolder = ""; S.fmenu = ""; S.fstamp = 0; S.fchain = Promise.resolve();
  try { S.closed = JSON.parse(store("chat-folders-closed") || "{}") || {}; } catch (e) { S.closed = {}; }

  // ---------- 도구 ----------
  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(n) { return n.toLocaleString("ko-KR"); }
  function counts(t) {
    var a = Array.from(String(t).replace(/\r/g, ""));
    var no = a.filter(function (c) { return !/\s/.test(c); }).length;
    return "공백 포함 " + num(a.length) + "자 · 제외 " + num(no) + "자";
  }
  function when(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    var t = new Date();
    var hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    if (d.toDateString() === t.toDateString()) return hm;
    return (d.getMonth() + 1) + "월 " + d.getDate() + "일" + (d.getFullYear() !== t.getFullYear() ? ", " + d.getFullYear() : "") + " " + hm;
  }
  function dur(s) {
    s = Math.max(0, Math.round(s));
    return s < 60 ? s + "초" : Math.floor(s / 60) + "분" + (s % 60 ? " " + (s % 60) + "초" : "");
  }
  function size(n) {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + "MB";
    if (n >= 1024) return Math.round(n / 1024) + "KB";
    return n + "B";
  }
  // claude-opus-5-5 처럼 실제로 답한 모델 번호가 오면 "Opus 5.5"로 보여 준다
  function modelName(m) {
    var s = String(m || "");
    var g = s.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
    if (g) return g[1].charAt(0).toUpperCase() + g[1].slice(1) + " " + g[2] + (g[3] ? "." + g[3] : "");
    for (var i = 0; i < MODELS.length; i++) if (s.indexOf(MODELS[i][0]) >= 0) return MODELS[i][1];
    return s;
  }
  function effortName(e) {
    for (var i = 0; i < EFFORTS.length; i++) if (EFFORTS[i][0] === e) return EFFORTS[i][1];
    return "";
  }
  function options(list, val) {
    return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === val ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
  }
  function newId() {
    var r = "";
    for (var i = 0; i < 4; i++) r += Math.floor(Math.random() * 36).toString(36);
    return Date.now().toString(36) + r;
  }
  function toast(msg) {
    var t = $("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove("on"); }, 2600);
  }
  function copy(text) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast("복사했어요"); } catch (e) { toast("복사하지 못했어요"); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast("복사했어요"); }, fallback);
    else fallback();
  }

  function authFail() {
    token = "";
    store("chat-token", null);
    showLock("비밀번호를 다시 입력해 주세요");
  }
  async function api(method, path, body) {
    var opt = { method: method, headers: {} };
    if (token) opt.headers.Authorization = "Bearer " + token;
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    var r;
    try { r = await fetch(API + path, opt); } catch (e) { throw Object.assign(new Error("서버에 연결하지 못했어요"), { code: "net" }); }
    var d = {};
    try { d = await r.json(); } catch (e) {}
    if (!r.ok) {
      var err = Object.assign(new Error(d.error || "문제가 생겼어요"), { code: d.code || "http", status: r.status });
      if (r.status === 401 && d.code === "auth") authFail();
      throw err;
    }
    return d;
  }

  // ---------- 파일 올리기와 내려받기 ----------
  function dataUrl(file) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(",")[1] || ""); };
      r.onerror = function () { no(new Error("파일을 읽지 못했어요")); };
      r.readAsDataURL(file);
    });
  }
  // dir: uploads/<대화 번호> 또는 files/<서류 번호>. 어떤 종류의 파일이든 올린다.
  async function upload(dir, file) {
    if (!file.size) throw new Error(file.name + ": 빈 파일은 올릴 수 없어요");
    if (file.size > MAX_FILE) throw new Error(file.name + ": 20MB까지 올릴 수 있어요");
    var b64 = await dataUrl(file);
    var r;
    try {
      r = await fetch(API + "/upload/" + dir, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "text/plain", "X-Name": encodeURIComponent(file.name) }, body: b64 });
    } catch (e) { throw new Error("파일을 올리지 못했어요. 연결을 확인해 주세요"); }
    var d = {};
    try { d = await r.json(); } catch (e) {}
    if (!r.ok) {
      if (r.status === 401 && d.code === "auth") authFail();
      throw new Error(d.error || "파일을 올리지 못했어요");
    }
    return { name: file.name, path: d.path, size: file.size, type: file.type || "" };
  }
  async function download(path, name) {
    toast("내려받는 중");
    try {
      var r = await fetch(API + "/file", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ path: path }) });
      if (!r.ok) throw new Error("파일을 찾지 못했어요");
      var a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = name || "file";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 8000);
    } catch (e) { toast(e.message || "내려받지 못했어요"); }
  }
  function fileChips(files) {
    if (!files || !files.length) return "";
    return '<div class="files">' + files.map(function (f) {
      return '<button type="button" class="fchip" data-act="dl" data-path="' + esc(f.path) + '" data-name="' + esc(f.name) + '" title="내려받기"><span>' + esc(f.name) + "</span><i>" + esc(size(f.size)) + "</i></button>";
    }).join("") + "</div>";
  }

  // ---------- 시작과 잠금 ----------
  async function findApi() {
    var urls = ["data/chat_api.json?t=" + Date.now(), RAW + "?t=" + Date.now()];
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetch(urls[i], { cache: "no-store" });
        if (!r.ok) continue;
        var d = await r.json();
        if (d && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$)/.test(d.url)) return d.url.replace(/\/+$/, "");
      } catch (e) {}
    }
    return "";
  }

  function showLock(msg) {
    stopPoll();
    clearInterval(S.listT);
    $("cw").hidden = true;
    $("lock").hidden = false;
    $("lock-msg").textContent = msg || "";
    setTimeout(function () { $("lock-pw").focus(); }, 0);
  }
  function showApp() {
    $("lock").hidden = true;
    $("cw").hidden = false;
    renderList();
    route();
    clearInterval(S.listT);
    S.listT = setInterval(refreshState, 8000);
  }

  $("lock-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pw = $("lock-pw").value;
    if (!pw) return;
    if (!API) { $("lock-msg").textContent = "연결 설정 전이에요"; return; }
    $("lock-go").disabled = true;
    $("lock-msg").textContent = "";
    try {
      var r = await api("POST", "/login", { password: pw });
      token = r.token;
      store("chat-token", token);
      await loadState();
      $("lock-pw").value = "";
      showApp();
    } catch (e) {
      $("lock-msg").textContent = e.message;
    } finally {
      $("lock-go").disabled = false;
    }
  });

  async function loadState() {
    var r = await api("GET", "/state");
    S.convs = r.convs || [];
    S.settings = r.settings || {};
    S.folders = r.folders || [];
  }

  // 다른 대화에서 쓰고 있는 답이 끝났는지 본다(여러 대화를 동시에 물어볼 수 있다)
  async function refreshState() {
    if ($("cw").hidden || document.hidden) return;
    if (!S.convs.some(function (c) { return c.status === "pending"; }) && Date.now() > (S.linger || 0)) return;
    var before = {}, old = {}, stamp = S.fstamp;
    S.convs.forEach(function (c) { before[c.id] = c.status; old[c.id] = c; });
    try {
      var r = await api("GET", "/state");
      S.convs = r.convs || [];
      // 받아 오는 사이에 폴더를 바꿨으면 화면 쪽 값을 믿는다
      if (stamp === S.fstamp) S.folders = r.folders || [];
      else S.convs.forEach(function (c) { if (old[c.id]) c.folder = old[c.id].folder; });
      S.convs.forEach(function (c) {
        // 답이 끝난 대화에 대기 질문이 있으면 곧 이어서 시작되므로 30초쯤 더 지켜본다
        if (before[c.id] === "pending" && c.status !== "pending") S.linger = Date.now() + 30000;
        if (before[c.id] === "pending" && c.status !== "pending" && c.id !== S.cur) {
          S.unread[c.id] = 1;
          store("chat-unread", JSON.stringify(S.unread));
          toast((c.status === "error" ? "답을 쓰지 못했어요: " : "답이 왔어요: ") + (c.title || "새 질문"));
        }
      });
      renderList();
    } catch (e) {}
  }

  async function init() {
    API = await findApi();
    if (!API) return showLock("연결 설정 전이에요");
    if (!token) return showLock();
    try {
      await loadState();
      showApp();
    } catch (e) {
      if (e.code !== "auth") showLock(e.message);
    }
  }

  // ---------- 목록과 검색 ----------
  function upsertMeta(m) {
    if (!m || !m.id) return;
    var i = S.convs.findIndex(function (c) { return c.id === m.id; });
    if (i >= 0) S.convs[i] = m; else S.convs.unshift(m);
    S.convs.sort(function (a, b) { return String(b.updated || "").localeCompare(String(a.updated || "")); });
  }
  function folderOf(c) {
    var f = c && c.folder && S.folders.find(function (x) { return x.id === c.folder; });
    return f || null;
  }
  function listItem(c, snip, showFolder) {
    var f = showFolder && folderOf(c);
    var pre = f ? esc(f.name) + " · " : "";
    var st = c.status === "pending" ? '<span class="s ing">' + pre + "답 쓰는 중</span>" : c.status === "error" ? '<span class="s bad">' + pre + "실패</span>" :
      '<span class="s">' + pre + (S.unread[c.id] ? '<b class="new">새 답</b> · ' : "") + esc(when(c.updated)) + "</span>";
    return '<a class="cw-item' + (c.id === S.cur ? " on" : "") + '" href="#c-' + esc(c.id) + '" data-id="' + esc(c.id) + '" draggable="true"><span class="t">' + esc(c.title || "새 질문") + "</span>" +
      (snip ? '<span class="sn">' + snip + "</span>" : "") + st + "</a>";
  }
  function folderBlock(f, list) {
    var open = !S.closed[f.id];
    var busy = list.some(function (c) { return c.status === "pending"; });
    var fresh = list.some(function (c) { return S.unread[c.id]; });
    var id = esc(f.id), name = esc(f.name);
    return '<div class="cw-fold' + (open ? " open" : "") + (S.newFolder === f.id && !S.cur && !location.hash ? " pick" : "") + '" data-fid="' + id + '">' +
      '<div class="cw-fh"><button type="button" class="cw-ft" data-act="f-toggle" data-fid="' + id + '" aria-expanded="' + open + '">' +
      '<i class="arr"></i><span class="t">' + name + '</span><span class="n">' + list.length + "</span>" +
      (!open && (busy || fresh) ? '<span class="st">' + (busy ? "답 쓰는 중" : "새 답") + "</span>" : "") + "</button>" +
      '<button type="button" class="cw-fb" data-act="f-add" data-fid="' + id + '" title="이 폴더에 새 질문" aria-label="' + name + ' 폴더에 새 질문">+</button>' +
      '<button type="button" class="cw-fb" data-act="f-menu" data-fid="' + id + '" title="폴더 관리" aria-label="' + name + ' 폴더 관리" aria-expanded="' + (S.fmenu === f.id) + '">⋯</button></div>' +
      (S.fmenu === f.id ? '<div class="cw-fa"><button type="button" class="link" data-act="f-rename" data-fid="' + id + '">이름 바꾸기</button>' +
        '<button type="button" class="link" data-act="f-del" data-fid="' + id + '">폴더 삭제</button></div>' : "") +
      (open ? '<div class="cw-fl">' + (list.length ? list.map(function (c) { return listItem(c, ""); }).join("") : '<p class="cw-empty">비어 있어요. 대화를 끌어다 놓거나 +를 눌러요</p>') + "</div>" : "") +
      "</div>";
  }
  function snippet(text, i, len) {
    var a = Math.max(0, i - 16);
    function plain(s) { return s.replace(/[#*`|]+|-{3,}/g, " ").replace(/\s+/g, " "); }  // 표, 제목 기호는 빼고 보여 준다
    return (a > 0 ? "…" : "") + esc(plain(text.slice(a, i))) + "<mark>" + esc(text.slice(i, i + len)) + "</mark>" + esc(plain(text.slice(i + len, i + len + 40)));
  }
  function renderList() {
    if (S.drag) { S.listDirty = true; return; }  // 끌고 있는 동안에는 목록을 다시 그리지 않는다
    var q = S.find.toLowerCase();
    var html;
    if (q) {
      var rows = [];
      S.convs.forEach(function (c) {
        var x = (S.index || []).find(function (e) { return e.id === c.id; });
        var i = x ? x.low.indexOf(q) : -1;
        if (i >= 0) rows.push(listItem(c, snippet(x.text, i, q.length), true));
        else if (String(c.title || "").toLowerCase().indexOf(q) >= 0) rows.push(listItem(c, "", true));
      });
      html = rows.length ? rows.join("") : '<p class="cw-none">' + (S.indexing ? "찾는 중" : "찾은 대화가 없어요") + "</p>";
    } else {
      var by = {}, loose = [];
      S.convs.forEach(function (c) {
        var f = folderOf(c);
        if (f) (by[f.id] = by[f.id] || []).push(c); else loose.push(c);
      });
      html = '<div class="cw-sec"><span>폴더</span><button type="button" class="link" data-act="f-new">+ 새 폴더</button></div>' +
        S.folders.map(function (f) { return folderBlock(f, by[f.id] || []); }).join("") +
        (S.folders.length ? '<div class="cw-sec"><span>폴더 밖 대화</span></div>' : "") +
        '<div class="cw-loose" data-fid="">' + loose.map(function (c) { return listItem(c, ""); }).join("") + "</div>";
    }
    $("list").innerHTML = html;
    var h = location.hash;
    $("go-docs").classList.toggle("on", h === "#docs" || h.indexOf("#doc-") === 0);
    $("go-settings").classList.toggle("on", h === "#settings");
  }
  // 대화 내용 검색: 모든 대화를 한 번 받아 두고 이 기기에서 찾는다
  function ensureIndex() {
    var sig = S.convs.map(function (c) { return c.id + (c.updated || ""); }).join("|");
    if (S.index && S.indexSig === sig) return Promise.resolve();
    if (S.indexing) return S.indexing;
    S.indexing = (async function () {
      try {
        var r = await api("GET", "/dump");
        var entries = ((((r.data || {}).repository || {}).object || {}).entries) || [];
        var out = [];
        entries.forEach(function (e) {
          var t = e.object && e.object.text;
          if (!t || e.object.isTruncated) return;
          try {
            var c = JSON.parse(t);
            var text = (c.messages || []).map(function (m) { return m.text || ""; }).join("\n");
            out.push({ id: c.id, text: text, low: text.toLowerCase() });
          } catch (x) {}
        });
        S.index = out;
        S.indexSig = sig;
      } catch (e) {} finally { S.indexing = null; }
    })();
    return S.indexing;
  }
  // ---------- 폴더 ----------
  function saveFolders(list) {
    S.folders = list;
    S.fstamp++;
    renderList();
    headState();
    S.fchain = S.fchain.then(async function () {
      try {
        var r = await api("PUT", "/folders", { folders: list });
        if (S.folders === list) S.folders = r.folders || [];
      } catch (e) {
        toast(e.message);
        try { S.folders = (await api("GET", "/state")).folders || []; } catch (x) {}
      }
      S.fstamp++;
      renderList();
      headState();
    });
    return S.fchain;
  }
  function newFolder() {
    var name = (window.prompt("새 폴더 이름", "") || "").replace(/\s+/g, " ").trim().slice(0, 30);
    if (!name) return "";
    if (S.folders.length >= 40) { toast("폴더는 40개까지 만들 수 있어요"); return ""; }
    var id = newId();
    saveFolders(S.folders.concat({ id: id, name: name }));
    return id;
  }
  // 대화를 폴더로 옮긴다(fid 가 빈 값이면 폴더 밖으로). 화면을 먼저 바꾸고 서버에 알린다.
  async function moveConv(id, fid) {
    var c = S.convs.find(function (x) { return x.id === id; });
    if (!c) return;
    var prev = c.folder || "";
    if (prev === (fid || "")) return;
    function set(v) { c.folder = v; if (S.meta && S.meta.id === id) S.meta.folder = v; }
    set(fid || "");
    if (fid) { delete S.closed[fid]; store("chat-folders-closed", JSON.stringify(S.closed)); }
    S.fstamp++;
    renderList();
    headState();
    try {
      await api("PATCH", "/conv/" + id, { folder: fid || "" });
    } catch (e) {
      set(prev);
      toast(e.message);
    }
    S.fstamp++;
    renderList();
    headState();
  }
  function folderOptions(cur) {
    return '<option value="">폴더 없음</option>' + S.folders.map(function (f) {
      return '<option value="' + esc(f.id) + '"' + (f.id === cur ? " selected" : "") + ">" + esc(f.name) + "</option>";
    }).join("") + '<option value="__new">+ 새 폴더</option>';
  }
  // 끌어다 놓기: 대화를 폴더 위에 놓으면 그 폴더로, 폴더 밖 대화 자리에 놓으면 폴더에서 뺀다
  (function () {
    var list = $("list");
    function zone(ev) { return ev.target && ev.target.closest ? ev.target.closest(".cw-fold, .cw-loose") : null; }
    function mark(z) {
      Array.prototype.forEach.call(list.querySelectorAll(".drop"), function (e) { if (e !== z) e.classList.remove("drop"); });
      if (z) z.classList.add("drop");
    }
    function end() {
      S.drag = "";
      mark(null);
      Array.prototype.forEach.call(list.querySelectorAll(".dragging"), function (e) { e.classList.remove("dragging"); });
      if (S.listDirty) { S.listDirty = false; renderList(); }
    }
    list.addEventListener("dragstart", function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest(".cw-item") : null;
      if (!a || S.find) return;
      S.drag = a.dataset.id;
      a.classList.add("dragging");
      ev.dataTransfer.effectAllowed = "move";
      try { ev.dataTransfer.setData("text/plain", a.querySelector(".t").textContent); } catch (e) {}
    });
    list.addEventListener("dragover", function (ev) {
      if (!S.drag) return;
      var z = zone(ev);
      mark(z);
      if (!z) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "move";
    });
    list.addEventListener("dragleave", function (ev) { if (S.drag && !list.contains(ev.relatedTarget)) mark(null); });
    list.addEventListener("drop", function (ev) {
      if (!S.drag) return;
      var z = zone(ev), id = S.drag;
      ev.preventDefault();
      end();
      if (z) moveConv(id, z.dataset.fid || "");
    });
    list.addEventListener("dragend", end);
  })();

  var findT = 0;
  $("find").addEventListener("input", function () {
    S.find = this.value.trim();
    renderList();
    clearTimeout(findT);
    if (S.find.length >= 2) findT = setTimeout(function () { ensureIndex().then(renderList); renderList(); }, 250);
  });
  $("list").addEventListener("click", function (ev) {
    if (ev.target.closest(".cw-item") && S.find) S.hl = S.find;
  });

  // ---------- 화면 전환 ----------
  function route() {
    stopPoll();
    document.body.classList.remove("side-open");
    var h = location.hash;
    var m;
    if ((m = h.match(/^#c-([a-z0-9]+)$/))) viewConv(m[1]);
    else if (h === "#docs") viewDocs();
    else if ((m = h.match(/^#doc-([a-z0-9]+)$/))) viewDoc(m[1]);
    else if (h === "#settings") viewSettings();
    else viewConv("");
    renderList();
  }
  window.addEventListener("hashchange", function () { if (!$("cw").hidden) route(); });

  function head(title, right) {
    return '<header class="cv-head"><button type="button" class="cv-menu" data-act="menu" aria-label="대화 목록">목록</button><h2 class="cv-title" id="cv-title">' + esc(title) + "</h2>" + (right || "") + "</header>";
  }

  // ---------- 대화 ----------
  function pending() { return !!S.meta && S.meta.status === "pending"; }
  // 답은 끝났는데 기다리는 질문이 남아 있는 상태(서버가 곧 이어서 시작한다)
  function queued() { return !!S.meta && S.meta.status !== "error" && !!S.conv && (S.conv.queue || []).length > 0; }
  function watchQueue() {
    clearTimeout(S.convT);
    S.qTry = (S.qTry || 0) + 1;
    S.convT = setTimeout(pollConv, Math.min(10000, 1500 + 500 * S.qTry));
  }

  function viewConv(id) {
    S.cur = id;
    S.conv = null;
    S.att = [];
    S.editing = "";
    S.stopping = false;
    S.live = null;
    S.meta = id ? S.convs.find(function (c) { return c.id === id; }) || null : null;
    if (id && S.unread[id]) { delete S.unread[id]; store("chat-unread", JSON.stringify(S.unread)); }
    if (id) {  // 열어 본 대화가 접힌 폴더 안에 있으면 펼친다
      S.newFolder = "";
      if (S.meta && S.meta.folder && S.closed[S.meta.folder]) { delete S.closed[S.meta.folder]; store("chat-folders-closed", JSON.stringify(S.closed)); }
    }
    var model = store("chat-model") || S.settings.model || "opus";
    var effort = store("chat-effort") || S.settings.effort || "xhigh";
    var right = '<select class="cv-folder" id="h-folder" aria-label="폴더"></select>' +
      '<button type="button" class="chip sm" data-act="rename" id="h-rename" hidden>제목 바꾸기</button><button type="button" class="chip sm" data-act="del" id="h-del" hidden>삭제</button>';
    main.innerHTML = '<div class="cv">' + head(S.meta ? S.meta.title : "새 질문", right) +
      '<div class="cv-msgs" id="msgs">' + (id ? '<p class="cv-wait">불러오는 중</p>' : "") + "</div>" +
      '<form class="cv-form" id="ask">' +
      '<div class="cv-in" id="drop"><div class="att" id="att"></div>' +
      '<textarea id="q" rows="3" placeholder="자기소개서나 질문을 입력하세요. 파일은 끌어다 놓아도 돼요" aria-label="질문"></textarea></div>' +
      '<div class="cv-bar"><label class="chip sm cv-attach">파일 첨부<input type="file" id="q-file" multiple aria-label="파일 첨부"></label>' +
      '<span class="cv-cnt" id="q-cnt"></span>' +
      '<select id="q-model" aria-label="모델">' + options(MODELS, model) + "</select>" +
      '<select id="q-effort" aria-label="사고 강도">' + options(EFFORTS, effort) + "</select>" +
      '<button type="button" class="chip sm cv-stop" data-act="stop" id="q-stop" hidden>멈추기</button>' +
      '<button class="btn" type="submit" id="q-go">보내기</button></div>' +
      '<p class="cv-hint" id="q-hint"></p></form></div>';
    var q = $("q");
    q.value = store(dkey()) || "";
    function cnt() { $("q-cnt").textContent = q.value ? counts(q.value) : ""; }
    cnt();
    q.addEventListener("input", function () { store(dkey(), q.value || null); cnt(); grow(q); });
    q.addEventListener("keydown", function (ev) {
      // Enter 보내기, Shift+Enter 줄바꿈. 한글 조합 중인 Enter는 건드리지 않는다. 휴대폰 자판에서는 Enter가 줄바꿈.
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
      if (TOUCH && !(ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      send();
    });
    q.addEventListener("paste", function (ev) {
      var fs = ev.clipboardData && ev.clipboardData.files;
      if (fs && fs.length) { ev.preventDefault(); addFiles(fs); }
    });
    $("q-file").addEventListener("change", function () { addFiles(this.files); this.value = ""; });
    var drop = $("ask");
    ["dragenter", "dragover"].forEach(function (n) {
      drop.addEventListener(n, function (ev) {
        if (!ev.dataTransfer || Array.prototype.indexOf.call(ev.dataTransfer.types || [], "Files") < 0) return;
        ev.preventDefault();
        $("drop").classList.add("drag");
      });
    });
    ["dragleave", "drop"].forEach(function (n) {
      drop.addEventListener(n, function (ev) {
        $("drop").classList.remove("drag");
        if (n === "drop" && ev.dataTransfer && ev.dataTransfer.files.length) { ev.preventDefault(); addFiles(ev.dataTransfer.files); }
      });
    });
    $("q-model").addEventListener("change", function () { store("chat-model", this.value); });
    $("q-effort").addEventListener("change", function () { store("chat-effort", this.value); });
    $("ask").addEventListener("submit", function (ev) { ev.preventDefault(); send(); });
    $("h-folder").addEventListener("change", function () {
      var v = this.value;
      if (v === "__new") { v = newFolder(); if (!v) { headState(); return; } }
      if (S.cur && S.meta) moveConv(S.cur, v);
      else {  // 아직 만들어지지 않은 새 대화
        S.newFolder = v;
        S.outbox.forEach(function (j) { if (j.id === S.cur && j.isNew) j.folder = v; });
        renderList();
        headState();
      }
    });
    grow(q);
    hint();
    headState();
    if (id) loadConv(id); else { renderMsgs(); q.focus(); }
  }

  function dkey() { return "chat-draft-" + (S.cur || "new"); }
  function headState() {
    var on = !!S.cur && !!S.meta;
    if ($("h-rename")) { $("h-rename").hidden = !on; $("h-del").hidden = !on; }
    if ($("cv-title") && S.meta) $("cv-title").textContent = S.meta.title || "새 질문";
    var hf = $("h-folder");
    if (hf) {
      var cur = S.meta ? S.meta.folder || "" : S.newFolder;
      if (!S.folders.some(function (f) { return f.id === cur; })) cur = "";
      hf.innerHTML = folderOptions(cur);
      hf.value = cur;
      hf.classList.toggle("set", !!cur);
    }
  }

  function hint() {
    var el = $("q-hint");
    if (!el) return;
    var key = TOUCH ? "" : "Enter 보내기 · Shift+Enter 줄바꿈";
    el.textContent = pending() ? "답을 쓰는 중에 보내면 기다렸다가 이어서 물어봐요" + (key ? " · " + key : "") : key;
    stopState();
  }
  function stopState() {
    var off = !pending() || S.stopping || !!(S.live && S.live.done);
    if ($("q-stop")) $("q-stop").hidden = off;
    if ($("stop")) $("stop").hidden = off;
  }

  function grow(t) {
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight + 2, Math.round(window.innerHeight * 0.45)) + "px";
  }

  // 보낼 때 올릴 파일들. { file } 은 아직 안 올린 것, { up } 은 이미 올라가 있는 것(대기 질문을 고칠 때).
  function addFiles(list) {
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (S.att.length >= MAX_FILES) { toast("파일은 한 번에 " + MAX_FILES + "개까지 붙일 수 있어요"); break; }
      if (!f.size) { toast(f.name + ": 빈 파일이에요"); continue; }
      if (f.size > MAX_FILE) { toast(f.name + ": 20MB까지 올릴 수 있어요"); continue; }
      S.att.push({ file: f });
    }
    renderAtt();
  }
  function renderAtt() {
    var el = $("att");
    if (!el) return;
    el.innerHTML = S.att.map(function (a, i) {
      var f = a.file || a.up;
      return '<span class="fchip"><span>' + esc(f.name) + "</span><i>" + esc(size(f.size)) + '</i><button type="button" class="x" data-act="att-x" data-i="' + i + '" aria-label="' + esc(f.name) + ' 빼기">×</button></span>';
    }).join("");
  }

  async function loadConv(id) {
    try {
      var r = await api("GET", "/conv/" + id);
      if (S.cur !== id) return;
      S.conv = r.conv;
      S.meta = r.meta;
      upsertMeta(r.meta);
      headState();
      renderMsgs(true);
      renderList();
      hint();
      if (S.hl) highlight();
      if (pending()) startPoll(); else if (queued()) watchQueue();
    } catch (e) {
      if (S.cur === id && $("msgs")) $("msgs").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }

  function highlight() {
    var q = S.hl.toLowerCase();
    S.hl = "";
    var msgs = (S.conv && S.conv.messages) || [];
    var i = msgs.findIndex(function (m) { return String(m.text || "").toLowerCase().indexOf(q) >= 0; });
    var el = i >= 0 && document.querySelector('.msg[data-i="' + i + '"]');
    if (!el) return;
    el.classList.add("hit");
    el.scrollIntoView({ block: "center" });
    setTimeout(function () { el.classList.remove("hit"); }, 2600);
  }

  function aiMeta(m, i, last) {
    var parts = [modelName(m.model)];
    if (effortName(m.effort)) parts.push(effortName(m.effort));
    var st = m.stats;
    if (st && st.secs) parts.push(dur(st.secs) + (st.think ? " (생각 " + dur(st.think) + ")" : ""));
    if (st) parts.push("사이트 자료 " + (st.site || 0) + "번" + (st.web ? " · 웹 " + st.web + "번" : ""));
    parts.push(when(m.at));
    return '<div class="msg-meta">' + (m.stopped ? '<span class="tag">멈춤</span>' : "") + "<span>" + esc(parts.filter(Boolean).join(" · ")) + "</span>" +
      '<button type="button" class="link" data-act="copy-all" data-i="' + i + '">전체 복사</button>' +
      (last && !pending() ? '<button type="button" class="link" data-act="regen">다시 받기</button>' : "") + "</div>";
  }

  function renderMsgs(scroll) {
    var box = $("msgs");
    if (!box) return;
    var stick = scroll === true || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    S.blocks = [];
    var msgs = (S.conv && S.conv.messages) || [];
    var lastAi = -1;
    msgs.forEach(function (m, i) { if (m.role !== "user") lastAi = i; });
    if (lastAi !== msgs.length - 1) lastAi = -1;
    var html = msgs.map(function (m, i) {
      if (m.role === "user") {
        if (S.editing && S.editing === m.at) {
          return '<div class="msg me editing" data-i="' + i + '">' + fileChips(m.files) + '<textarea class="edit-t" id="edit-t" aria-label="질문 고치기">' + esc(S.editText) + "</textarea>" +
            '<div class="msg-meta"><span>' + (i < msgs.length - 1 ? "이 질문 뒤의 대화는 지워지고 답을 다시 받아요" : "답을 다시 받아요") + "</span>" +
            '<button type="button" class="chip sm" data-act="edit-x">취소</button><button type="button" class="btn sm" data-act="edit-go">다시 묻기</button></div></div>';
        }
        return '<div class="msg me" data-i="' + i + '">' + fileChips(m.files) + (m.text ? '<div class="bub">' + esc(m.text) + "</div>" : "") +
          '<div class="msg-meta"><span>' + (m.text ? esc(counts(m.text)) + " · " : "") + esc(when(m.at)) + (m.edited ? " · 고침" : "") + "</span>" +
          '<button type="button" class="link" data-act="copy-all" data-i="' + i + '">복사</button>' +
          '<button type="button" class="link" data-act="edit" data-i="' + i + '">고치기</button></div></div>';
      }
      return '<div class="msg ai" data-i="' + i + '"><div class="ai-body">' + md(m.text) + "</div>" + fileChips(m.files) + aiMeta(m, i, i === lastAi) + "</div>";
    }).join("");
    var mt = S.meta || {};
    if (mt.status === "pending") {
      html += '<div class="msg ai wait" id="pending"><div class="live-st"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="live-st">준비하는 중</span>' +
        '<span class="d" id="live-d"></span><b class="el" id="elapsed"></b><span class="sp"></span>' +
        '<button type="button" class="chip sm" data-act="retry" id="stale-retry" hidden>다시 시도</button>' +
        '<button type="button" class="chip sm" data-act="stop" id="stop">멈추기</button></div>' +
        '<div class="ai-body live" id="live-body" hidden></div></div>';
    } else if (mt.status === "error") {
      html += '<div class="msg ai err"><div class="ai-body"><span>' + esc(mt.error || "답을 쓰지 못했어요") + '</span><button type="button" class="chip sm" data-act="retry">다시 시도</button></div></div>';
    }
    html += ((S.conv && S.conv.queue) || []).map(function (x) {
      return '<div class="msg me q">' + fileChips(x.files) + (x.text ? '<div class="bub">' + esc(x.text) + "</div>" : "") +
        '<div class="msg-meta"><span>기다리는 중</span><button type="button" class="link" data-act="q-edit" data-id="' + esc(x.id) + '">고치기</button>' +
        '<button type="button" class="link" data-act="q-x" data-id="' + esc(x.id) + '">취소</button></div></div>';
    }).join("");
    html += S.outbox.filter(function (j) { return j.id === S.cur; }).map(function (j) {
      var names = j.att.map(function (a) { return (a.file || a.up).name; });
      return '<div class="msg me q">' + (names.length ? '<div class="files">' + names.map(function (n) { return '<span class="fchip"><span>' + esc(n) + "</span></span>"; }).join("") + "</div>" : "") +
        (j.text ? '<div class="bub">' + esc(j.text) + "</div>" : "") + '<div class="msg-meta"><span>' + esc(j.note || "보내는 중") + "</span></div></div>";
    }).join("");
    box.innerHTML = html;
    var et = $("edit-t");
    if (et) {
      et.addEventListener("input", function () { S.editText = et.value; grow(et); });
      et.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") { S.editing = ""; renderMsgs(false); return; }
        if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.keyCode === 229 || TOUCH) return;
        ev.preventDefault();
        saveEdit();
      });
      grow(et);
    }
    paintLive(true);
    tick();
    if (stick) box.scrollTop = box.scrollHeight;
  }

  // 보내면 입력칸을 바로 비우고, 보낸 순서대로 하나씩 서버에 전한다(보내는 사이에 다음 질문을 쳐도 지워지지 않는다)
  function send() {
    var q = $("q");
    if (!q) return;
    var text = q.value.trim();
    var att = S.att.slice();
    if (!text && !att.length) return;
    var isNew = !S.cur;
    var job = { id: S.cur || newId(), text: text, att: att, model: $("q-model").value, effort: $("q-effort").value, note: "", isNew: isNew, folder: isNew ? S.newFolder : "" };
    store(dkey(), null);
    q.value = "";
    grow(q);
    $("q-cnt").textContent = "";
    S.att = [];
    renderAtt();
    if (isNew) {  // 새 대화는 번호를 여기서 정하고 화면은 그대로 둔다
      S.cur = job.id;
      S.conv = { id: job.id, messages: [] };
      S.meta = null;
      history.replaceState(null, "", "#c-" + job.id);
    }
    S.outbox.push(job);
    renderMsgs(true);
    S.sendChain = S.sendChain.then(function () { return deliver(job); });
  }

  async function deliver(job) {
    function note(t) { job.note = t; if (S.cur === job.id) renderMsgs(); }
    function done() { S.outbox = S.outbox.filter(function (j) { return j !== job; }); }
    try {
      var files = [];
      for (var i = 0; i < job.att.length; i++) {
        if (!job.att[i].up) {
          note("파일 올리는 중 " + (i + 1) + "/" + job.att.length);
          job.att[i] = { up: await upload("uploads/" + job.id, job.att[i].file) };
        }
        files.push(job.att[i].up);
      }
      if (job.att.length) note("보내는 중");
      var isNew = !S.convs.some(function (c) { return c.id === job.id; });
      var r = await api("POST", "/ask", { id: job.id, isNew: isNew, text: job.text, model: job.model, effort: job.effort, files: files, folder: isNew ? job.folder : undefined });
      done();
      upsertMeta(r.meta);
      renderList();
      if (S.cur !== job.id) return;
      var was = pending() ? S.meta.run : "";
      if (r.conv) S.conv = r.conv;
      S.meta = r.meta;
      if (!was || was !== r.meta.run) { S.live = null; S.stopping = false; }
      headState();
      renderMsgs(true);
      renderList();
      hint();
      if (pending() && (!S.liveT || was !== r.meta.run)) startPoll();
      // 보내는 사이에 폴더를 바꿨으면 맞춰 준다
      if (job.isNew && (S.newFolder || "") !== (r.meta.folder || "")) moveConv(job.id, S.newFolder);
    } catch (e) {
      done();
      toast(e.message);
      if (S.cur !== job.id) return;
      var q = $("q");
      if (q) {  // 못 보낸 글과 파일을 입력칸에 되돌린다
        q.value = job.text + (q.value ? "\n" + q.value : "");
        q.dispatchEvent(new Event("input"));
        S.att = job.att.concat(S.att).slice(0, MAX_FILES);
        renderAtt();
      }
      if (!S.meta && !S.outbox.some(function (j) { return j.id === job.id; })) {  // 만들어지지 못한 새 대화
        S.cur = "";
        S.conv = null;
        history.replaceState(null, "", location.pathname + location.search);
        if (q) q.dispatchEvent(new Event("input"));
      }
      renderMsgs();
    }
  }

  async function saveEdit() {
    var m = ((S.conv && S.conv.messages) || []).find(function (x) { return x.role === "user" && x.at === S.editing; });
    var text = S.editText.trim();
    if (!m) return;
    if (!text && !(m.files || []).length) { toast("내용을 입력해 주세요"); return; }
    try {
      var r = await api("POST", "/conv/" + S.cur + "/edit", { at: m.at, text: text, model: $("q-model").value, effort: $("q-effort").value });
      S.editing = "";
      apply(r, true);
    } catch (e) { toast(e.message); }
  }

  // 서버가 돌려준 대화 상태를 화면에 반영하고, 답을 쓰는 중이면 지켜보기 시작한다
  function apply(r, fresh) {
    if (r.conv) S.conv = r.conv;
    if (r.meta) { S.meta = r.meta; upsertMeta(r.meta); }
    if (fresh) { S.live = null; S.stopping = false; }
    renderMsgs(fresh ? true : undefined);
    renderList();
    hint();
    if (pending()) startPoll(); else { stopPoll(); if (queued()) watchQueue(); }
  }

  // ---------- 답 쓰는 중: 진행 상황과 글자 받기 ----------
  function startPoll() {
    stopPoll();
    S.qTry = 0;
    if (!S.live || S.live.run !== S.meta.run) { S.live = { run: S.meta.run || "", m: 0, text: "", st: "start", detail: "", done: false, beat: 0 }; S.shown = 0; }
    S.liveT = setTimeout(pollLive, 700);
    S.convT = setTimeout(pollConv, 5000);
    S.tickT = setInterval(tick, 1000);
    S.typeT = setInterval(type, 60);
  }
  function stopPoll() {
    clearTimeout(S.liveT); clearTimeout(S.convT); clearInterval(S.tickT); clearInterval(S.typeT); clearTimeout(S.stopT);
    S.liveT = S.convT = S.tickT = S.typeT = S.stopT = 0;
  }
  async function pollLive() {
    var id = S.cur, lv = S.live;
    if (!id || !lv || !pending()) return;
    var wait = 1100;
    try {
      var r = await api("GET", "/live/" + id + "?run=" + encodeURIComponent(lv.run) + "&m=" + lv.m + "&n=" + lv.text.length);
      if (S.cur !== id || S.live !== lv) return;
      if (!r.wait) {
        if (r.m !== lv.m) { lv.m = r.m; lv.text = r.text || ""; S.shown = 0; }
        else if (r.from === lv.text.length) lv.text += r.text || "";
        else { lv.text = r.text || ""; S.shown = Math.min(S.shown, lv.text.length); }
        lv.st = r.st || "start";
        lv.detail = r.detail || "";
        lv.beat = Date.now() - Math.max(0, (r.now || 0) - (r.at || 0));
        if (r.done && !lv.done) { lv.done = true; clearTimeout(S.convT); S.convT = setTimeout(pollConv, 600); }
        paintLive(S.shown >= lv.text.length);
        wait = lv.st === "write" ? 1000 : 1700;
      } else {
        wait = 1700;
      }
    } catch (e) {
      if (e.code === "auth") return;
      wait = 4000;
    }
    if (S.cur === id && S.live === lv && !lv.done) S.liveT = setTimeout(pollLive, wait);
  }
  async function pollConv() {
    var id = S.cur;
    if (!id) return;
    try {
      var r = await api("GET", "/conv/" + id);
      if (S.cur !== id) return;
      var was = S.meta || {};
      var queueChanged = JSON.stringify(r.conv.queue || []) !== JSON.stringify((S.conv && S.conv.queue) || []);
      var changed = pending() ? r.meta.status !== "pending" || r.meta.run !== was.run
        : r.meta.status !== was.status || r.meta.run !== was.run || r.meta.updated !== was.updated || queueChanged;
      if (changed) { apply(r, true); return; }
      S.meta = r.meta;
      upsertMeta(r.meta);
      if (queueChanged) { S.conv = r.conv; renderMsgs(); }
      if (pending()) S.convT = setTimeout(pollConv, S.live && S.live.done ? 1500 : 5000);
      else if (queued()) watchQueue();
    } catch (e) {
      if (e.code !== "auth") S.convT = setTimeout(pollConv, 8000);
    }
  }
  // 받은 글자를 조금씩 풀어서 보여 준다(1초마다 뭉텅이로 튀지 않게)
  function type() {
    var lv = S.live;
    if (!lv || S.shown >= lv.text.length) return;
    S.shown = Math.min(lv.text.length, S.shown + Math.max(2, Math.ceil((lv.text.length - S.shown) / 10)));
    paintLive(true);
  }
  function paintLive(textToo) {
    var lv = S.live, st = $("live-st");
    stopState();
    if (!st) return;
    var code = S.stopping ? "stop" : (lv && lv.st) || "start";
    st.textContent = STATUS[code] || STATUS.start;
    $("live-d").textContent = !S.stopping && lv && lv.detail ? lv.detail : "";
    if (!textToo) return;
    var body = $("live-body"), box = $("msgs");
    var text = lv ? lv.text.slice(0, S.shown) : "";
    var stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    body.hidden = !text;
    body.innerHTML = text ? md(text, true) : "";
    if (stick) box.scrollTop = box.scrollHeight;
  }
  function tick() {
    var el = $("elapsed");
    if (!el || !S.meta || !S.meta.pendingSince) return;
    var ms = Math.max(0, Date.now() - Date.parse(S.meta.pendingSince));
    var s = Math.floor(ms / 1000);
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    // 실행기 소식이 끊겼으면 다시 시도할 수 있게 한다
    var lv = S.live;
    var dead = ms > STALE_MS || (lv && lv.beat ? Date.now() - lv.beat > DEAD_MS : ms > DEAD_MS + 30000);
    var rb = $("stale-retry");
    if (rb) rb.hidden = !dead;
  }
  async function stopAnswer() {
    if (!pending() || S.stopping) return;
    S.stopping = true;
    paintLive();
    async function call() {
      if (!pending() || !S.stopping) return;
      try {
        var r = await api("POST", "/conv/" + S.cur + "/stop");
        if (!r.stopping) { apply(r, true); return; }
      } catch (e) {}
      S.stopT = setTimeout(call, 15000);
    }
    await call();
    clearTimeout(S.convT);
    if (pending()) S.convT = setTimeout(pollConv, 1500);
  }

  // ---------- 마크다운(제한된 형식만, 먼저 이스케이프) ----------
  function inline(s) {
    var out = esc(s);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/(^|[\s(])(https:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
    return out;
  }
  function isStart(l) {
    return /^\s*```/.test(l) || /^#{1,6}\s/.test(l) || /^\s*([-*•]|\d+[.)])\s+/.test(l) || /^\s*>/.test(l) || /^\s*\|.*\|\s*$/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);
  }
  // live: 쓰는 중인 글. 복사와 저장 버튼을 붙이지 않는다.
  function md(src, live) {
    var lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    var out = [];
    var i = 0, m;
    if (live && lines.length && !/^\s*```/.test(lines[lines.length - 1])) {  // 쓰다 만 굵은 글씨 기호가 그대로 보이지 않게
      var t = lines[lines.length - 1].replace(/([^*])\*$/, "$1");
      if ((t.match(/\*\*/g) || []).length % 2) t = /\*\*$/.test(t) ? t.slice(0, -2) : t + "**";
      if ((t.match(/`/g) || []).length % 2) t = /`$/.test(t) ? t.slice(0, -1) : t + "`";
      lines[lines.length - 1] = t;
    }
    while (i < lines.length) {
      var l = lines[i];
      if ((m = l.match(/^\s*```+\s*(.*)$/))) {
        var info = m[1].trim(), buf = [];
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        var body = buf.join("\n").replace(/^\n+|\n+$/g, "");
        if (/^(첨삭본|답변)/.test(info)) {
          var acts = "";
          if (!live) {
            var k = S.blocks.push({ title: info, text: body }) - 1;
            acts = '<div class="blk-a"><button type="button" class="chip sm" data-act="copy-blk" data-k="' + k + '">복사</button><button type="button" class="chip sm" data-act="save-blk" data-k="' + k + '">서류로 저장</button></div>';
          }
          out.push('<div class="blk"><div class="blk-h"><b>' + esc(info) + "</b><span>" + esc(counts(body)) + '</span></div><div class="blk-t">' + esc(body) + "</div>" + acts + "</div>");
        } else {
          out.push("<pre><code>" + esc(body) + "</code></pre>");
        }
        continue;
      }
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(/^(#{1,6})\s+(.*)$/))) {
        var lv = m[1].length <= 2 ? 3 : 4;
        out.push("<h" + lv + ">" + inline(m[2]) + "</h" + lv + ">");
        i++;
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
      if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        var rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(lines[i]); i++; }
        var cells = function (r) { return r.trim().replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); }); };
        var th = cells(rows[0]);
        var trs = rows.slice(2).map(function (r) { return "<tr>" + cells(r).map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>"; }).join("");
        out.push('<div class="tbl"><table><thead><tr>' + th.map(function (c) { return "<th>" + inline(c) + "</th>"; }).join("") + "</tr></thead><tbody>" + trs + "</tbody></table></div>");
        continue;
      }
      if (/^\s*>/.test(l)) {
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
        out.push("<blockquote>" + md(q.join("\n"), live) + "</blockquote>");
        continue;
      }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        var items = [];
        while (i < lines.length) {
          var x = lines[i];
          var mm = x.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/);
          if (mm) { items.push({ ind: mm[1].replace(/\t/g, "  ").length, ol: /\d/.test(mm[2]), text: mm[3] }); i++; continue; }
          if (x.trim() && /^\s{2,}/.test(x) && items.length) { items[items.length - 1].text += "\n" + x.trim(); i++; continue; }
          break;
        }
        out.push(list(items));
        continue;
      }
      var p = [l];
      i++;
      while (i < lines.length && lines[i].trim() && !isStart(lines[i])) { p.push(lines[i]); i++; }
      out.push("<p>" + p.map(inline).join("<br>") + "</p>");
    }
    return out.join("");
  }
  function list(items) {
    var html = "", stack = [];
    items.forEach(function (it) {
      while (stack.length && it.ind < stack[stack.length - 1].ind) { html += "</li></" + stack.pop().tag + ">"; }
      var top = stack[stack.length - 1];
      if (!top || it.ind > top.ind) {
        var tag = it.ol ? "ol" : "ul";
        html += "<" + tag + ">";
        stack.push({ ind: it.ind, tag: tag });
      } else {
        html += "</li>";
      }
      html += "<li>" + it.text.split("\n").map(inline).join("<br>");
    });
    while (stack.length) html += "</li></" + stack.pop().tag + ">";
    return html;
  }

  // ---------- 서류 ----------
  async function getDocs(force) {
    if (!S.docs || force) S.docs = (await api("GET", "/docs")).docs || [];
    return S.docs;
  }

  async function viewDocs() {
    S.cur = "";
    main.innerHTML = '<div class="cv">' + head("내 서류", '<a class="btn sm" href="#doc-new">서류 추가</a>') + '<div class="cv-scroll"><div class="dl" id="dl"><p class="cv-wait">불러오는 중</p></div></div></div>';
    try {
      var docs = await getDocs(true);
      if (location.hash !== "#docs") return;
      $("dl").innerHTML = docs.length ? docs.map(function (d) {
        return '<a class="dcard" href="#doc-' + esc(d.id) + '"><span class="k">' + esc(d.kind) + "</span><b>" + esc(d.title) + "</b><span class=\"m\">" +
          esc(num(Array.from(d.text || "").length)) + "자 · " + esc(when(d.updated)) + (d.file ? " · 원본 " + esc(d.file.name) : "") + "</span></a>";
      }).join("") : '<p class="empty">저장한 서류가 없어요</p>';
    } catch (e) {
      if ($("dl")) $("dl").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }

  async function viewDoc(id) {
    S.cur = "";
    S.file = null;
    var isNew = id === "new";
    var d = { title: "", kind: "이력서", text: "" };
    if (isNew && S.prefill) { d = S.prefill; S.prefill = null; }
    main.innerHTML = '<div class="cv">' + head(isNew ? "서류 추가" : "서류", '<a class="chip sm" href="#docs">목록으로</a>') + '<div class="cv-scroll" id="dbox"><p class="cv-wait">불러오는 중</p></div></div>';
    if (!isNew) {
      try {
        var docs = await getDocs();
        d = docs.find(function (x) { return x.id === id; });
        if (!d) { docs = await getDocs(true); d = docs.find(function (x) { return x.id === id; }); }
      } catch (e) {
        $("dbox").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
        return;
      }
      if (location.hash !== "#doc-" + id) return;
      if (!d) { $("dbox").innerHTML = '<p class="cv-wait">서류를 찾지 못했어요</p>'; return; }
    }
    $("dbox").innerHTML = '<form class="de" id="de">' +
      '<div class="de-row"><input class="de-in" id="de-title" placeholder="제목" aria-label="제목" value="' + esc(d.title) + '">' +
      '<select id="de-kind" aria-label="종류">' + options(KINDS.map(function (k) { return [k, k]; }), d.kind) + "</select></div>" +
      '<div class="de-row"><label class="chip sm de-file">파일 올리기<input type="file" id="de-file" aria-label="파일 올리기"></label>' +
      '<span class="de-msg" id="de-fmsg"></span>' + (d.file && d.file.path ? '<button type="button" class="chip sm" data-act="dl" data-path="' + esc(d.file.path) + '" data-name="' + esc(d.file.name) + '">원본 ' + esc(d.file.name) + "</button>" : "") + "</div>" +
      '<textarea class="de-text" id="de-text" placeholder="내용" aria-label="내용">' + esc(d.text) + "</textarea>" +
      '<div class="de-bar"><span class="cv-cnt" id="de-cnt"></span><span class="sp"></span>' +
      (isNew ? "" : '<button type="button" class="chip sm" data-act="hist" data-id="' + esc(id) + '">버전 기록</button><button type="button" class="chip sm" data-act="del-doc" data-id="' + esc(id) + '">삭제</button>') +
      '<button class="btn" type="submit" id="de-save">저장</button></div><div class="hist" id="hist"></div></form>';
    var ta = $("de-text");
    function cnt() { $("de-cnt").textContent = counts(ta.value); }
    cnt();
    ta.addEventListener("input", cnt);
    $("de-file").addEventListener("change", function () { if (this.files[0]) readFile(this.files[0]); });
    $("de").addEventListener("submit", function (ev) { ev.preventDefault(); saveDoc(isNew ? "" : id); });
  }

  function loadScript(src) {
    return new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = function () { no(new Error("파일 읽는 도구를 불러오지 못했어요")); };
      document.head.appendChild(s);
    });
  }
  // 어떤 파일이든 원본으로 저장한다. 글자는 PDF, Word, 글자 파일에서만 자동으로 뽑는다.
  async function readFile(f) {
    var msg = $("de-fmsg");
    var ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!f.size) { msg.textContent = "빈 파일이에요"; return; }
    if (f.size > MAX_FILE) { msg.textContent = "20MB까지 올릴 수 있어요"; return; }
    S.file = f;
    if (!$("de-title").value.trim()) $("de-title").value = f.name.replace(/\.[^.]+$/, "");
    msg.textContent = "읽는 중";
    try {
      var text = null;
      if (ext === "pdf") {
        if (!window.pdfjsLib) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        var pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
        var pages = [];
        for (var p = 1; p <= pdf.numPages; p++) {
          var c = await (await pdf.getPage(p)).getTextContent();
          pages.push(c.items.map(function (it) { return it.str + (it.hasEOL ? "\n" : ""); }).join(""));
        }
        text = pages.join("\n\n");
      } else if (ext === "docx") {
        if (!window.mammoth) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js");
        text = (await window.mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value;
      } else if (["txt", "md", "csv", "json"].indexOf(ext) >= 0) {
        text = await f.text();
      }
      if (text === null) {
        msg.textContent = f.name + " · 원본 파일로 저장해요. 내용을 아래에 붙여 넣어 두면 답이 더 빨라요";
        return;
      }
      text = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      var ta = $("de-text");
      if (ta.value.trim() && !window.confirm("지금 내용을 파일 내용으로 바꿀까요? 취소하면 원본 파일만 함께 저장돼요")) { msg.textContent = f.name + " · 원본만 저장"; return; }
      ta.value = text;
      ta.dispatchEvent(new Event("input"));
      msg.textContent = text ? f.name : f.name + " · 글자를 찾지 못했어요. 스캔한 PDF면 내용을 직접 붙여 넣어 주세요";
    } catch (e) {
      msg.textContent = f.name + " · 글자를 읽지 못했어요. 원본은 함께 저장돼요";
    }
  }

  async function saveDoc(id) {
    var title = $("de-title").value.trim();
    if (!title) { toast("제목을 입력해 주세요"); $("de-title").focus(); return; }
    var btn = $("de-save");
    btn.disabled = true;
    var docId = id || newId();
    try {
      var body = { title: title, kind: $("de-kind").value, text: $("de-text").value };
      if (S.file) {
        btn.textContent = "파일 올리는 중";
        var up = await upload("files/" + docId, S.file);
        body.file = { name: up.name, path: up.path, type: up.type, size: up.size };
      }
      btn.textContent = "저장하는 중";
      var r = await api("PUT", "/docs/" + docId, body);
      S.file = null;
      if (S.docs) {
        var i = S.docs.findIndex(function (x) { return x.id === r.doc.id; });
        if (i >= 0) S.docs[i] = r.doc; else S.docs.unshift(r.doc);
      }
      toast("저장했어요");
      if (!id) location.hash = "#doc-" + r.doc.id; else if ($("de-fmsg")) viewDoc(id);
    } catch (e) {
      toast(e.message);
    } finally {
      if ($("de-save")) { $("de-save").disabled = false; $("de-save").textContent = "저장"; }
    }
  }

  async function showHistory(id) {
    var box = $("hist");
    box.innerHTML = '<p class="cv-wait">불러오는 중</p>';
    try {
      var v = (await api("GET", "/docs/" + id + "/history")).versions || [];
      box.innerHTML = "<h3>버전 기록</h3>" + (v.length ? '<div class="hv">' + v.map(function (x, i) {
        return '<button type="button" class="chip sm" data-act="ver" data-id="' + esc(id) + '" data-sha="' + esc(x.sha) + '">' + esc(when(x.at)) + (i === 0 ? " (지금)" : "") + "</button>";
      }).join("") + '</div><div id="hv-body"></div>' : '<p class="cv-wait">기록이 없어요</p>');
    } catch (e) {
      box.innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }
  async function showVersion(id, sha) {
    var box = $("hv-body");
    box.innerHTML = '<p class="cv-wait">불러오는 중</p>';
    try {
      var d = (await api("GET", "/docs/" + id + "/at/" + sha)).doc;
      box.innerHTML = '<div class="blk"><div class="blk-h"><b>' + esc(d.title) + "</b><span>" + esc(counts(d.text || "")) + '</span></div><div class="blk-t">' + esc(d.text || "") +
        '</div><div class="blk-a"><button type="button" class="chip sm" data-act="restore">이 내용으로 되돌리기</button></div></div>';
      box._doc = d;
    } catch (e) {
      box.innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }

  // ---------- 지침 ----------
  async function defaultGuide() {
    if (S.defGuide == null) {
      try { S.defGuide = await (await fetch("data/chat_guidelines.md?t=" + Date.now(), { cache: "no-store" })).text(); } catch (e) { S.defGuide = ""; }
    }
    return S.defGuide;
  }
  async function viewSettings() {
    S.cur = "";
    var def = await defaultGuide();
    if (location.hash !== "#settings") return;
    var st = S.settings || {};
    main.innerHTML = '<div class="cv">' + head("지침") + '<div class="cv-scroll"><form class="de" id="st">' +
      '<p class="de-msg">저장하면 다음 질문부터 바로 반영돼요</p>' +
      '<textarea class="de-text tall" id="st-g" aria-label="지침">' + esc(st.guidelines || def) + "</textarea>" +
      '<div class="de-row"><label class="de-lab">기본 모델<select id="st-m">' + options(MODELS, st.model || "opus") + "</select></label>" +
      '<label class="de-lab">기본 사고 강도<select id="st-e">' + options(EFFORTS, st.effort || "xhigh") + "</select></label></div>" +
      '<div class="de-bar"><button type="button" class="chip sm" data-act="reset-guide">기본 지침으로</button><span class="sp"></span><button class="btn" type="submit" id="st-save">저장</button></div></form></div></div>';
    $("st").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      $("st-save").disabled = true;
      try {
        var g = $("st-g").value;
        var r = await api("PUT", "/settings", { guidelines: g.trim() === def.trim() ? null : g, model: $("st-m").value, effort: $("st-e").value });
        S.settings = r.settings;
        store("chat-model", null);
        store("chat-effort", null);
        toast("저장했어요");
      } catch (e) { toast(e.message); } finally { $("st-save").disabled = false; }
    });
  }

  // ---------- 버튼 ----------
  document.addEventListener("click", async function (ev) {
    var b = ev.target.closest("[data-act]");
    if (!b) {
      if (ev.target.closest(".cw-item, .cw-tool, #new")) document.body.classList.remove("side-open");
      return;
    }
    var act = b.dataset.act;
    var msgs = (S.conv && S.conv.messages) || [];
    if (act === "menu") { document.body.classList.toggle("side-open"); return; }
    if (act === "copy-blk") { copy(S.blocks[+b.dataset.k].text); return; }
    if (act === "copy-all") { copy(msgs[+b.dataset.i].text); return; }
    if (act === "dl") { download(b.dataset.path, b.dataset.name); return; }
    if (act === "att-x") { S.att.splice(+b.dataset.i, 1); renderAtt(); return; }
    if (act === "save-blk") {
      var blk = S.blocks[+b.dataset.k];
      S.prefill = { title: ((S.meta && S.meta.title) || "첨삭본").slice(0, 40) + " " + blk.title.replace(/^(첨삭본|답변)\s*/, "").slice(0, 30), kind: "자기소개서", text: blk.text };
      location.hash = "#doc-new";
      return;
    }
    if (act === "edit") {
      var em = msgs[+b.dataset.i];
      S.editing = em.at;
      S.editText = em.text || "";
      renderMsgs(false);
      if ($("edit-t")) { $("edit-t").focus(); $("edit-t").setSelectionRange(S.editText.length, S.editText.length); }
      return;
    }
    if (act === "edit-x") { S.editing = ""; renderMsgs(false); return; }
    if (act === "edit-go") { b.disabled = true; await saveEdit(); b.disabled = false; return; }
    if (act === "stop") { stopAnswer(); return; }
    if (act === "retry" || act === "regen") {
      b.disabled = true;
      try {
        var body = act === "regen" ? { regen: true, model: $("q-model").value, effort: $("q-effort").value } : {};
        apply(await api("POST", "/conv/" + S.cur + "/retry", body), true);
      } catch (e) { toast(e.message); b.disabled = false; }
      return;
    }
    if (act === "q-x" || act === "q-edit") {
      var item = ((S.conv && S.conv.queue) || []).find(function (x) { return x.id === b.dataset.id; });
      b.disabled = true;
      try {
        var rq = await api("DELETE", "/conv/" + S.cur + "/queue/" + b.dataset.id);
        S.conv = rq.conv;
        if (rq.removed === false) {  // 그 사이에 이미 시작된 질문
          toast("이미 답을 쓰기 시작한 질문이에요");
          loadConv(S.cur);
          return;
        }
        if (act === "q-edit" && item) {  // 입력칸으로 되돌려서 고친 뒤 다시 보내게 한다
          var q = $("q");
          q.value = (item.text || "") + (q.value.trim() ? "\n" + q.value : "");
          q.dispatchEvent(new Event("input"));
          S.att = (item.files || []).map(function (f) { return { up: f }; }).concat(S.att).slice(0, MAX_FILES);
          renderAtt();
          q.focus();
        }
        renderMsgs();
      } catch (e) { toast(e.message); b.disabled = false; }
      return;
    }
    if (act === "f-new") { newFolder(); return; }
    if (act === "f-toggle") {
      var tf = b.dataset.fid;
      if (S.closed[tf]) delete S.closed[tf]; else S.closed[tf] = 1;
      store("chat-folders-closed", JSON.stringify(S.closed));
      renderList();
      return;
    }
    if (act === "f-menu") { S.fmenu = S.fmenu === b.dataset.fid ? "" : b.dataset.fid; renderList(); return; }
    if (act === "f-add") {  // 이 폴더 안에서 새 질문
      S.newFolder = b.dataset.fid;
      if (S.closed[S.newFolder]) { delete S.closed[S.newFolder]; store("chat-folders-closed", JSON.stringify(S.closed)); }
      document.body.classList.remove("side-open");
      if (location.hash) location.hash = ""; else route();
      return;
    }
    if (act === "f-rename") {
      var rf = S.folders.find(function (f) { return f.id === b.dataset.fid; });
      var rn = rf && (window.prompt("폴더 이름", rf.name) || "").replace(/\s+/g, " ").trim().slice(0, 30);
      S.fmenu = "";
      if (!rn || rn === rf.name) { renderList(); return; }
      saveFolders(S.folders.map(function (f) { return f.id === rf.id ? { id: f.id, name: rn } : f; }));
      return;
    }
    if (act === "f-del") {
      var df = b.dataset.fid;
      var inside = S.convs.filter(function (x) { return x.folder === df; }).length;
      if (!window.confirm("이 폴더를 지울까요?" + (inside ? " 안에 있는 대화 " + inside + "개는 지워지지 않고 폴더 밖으로 나와요" : ""))) return;
      S.fmenu = "";
      if (S.newFolder === df) S.newFolder = "";
      saveFolders(S.folders.filter(function (f) { return f.id !== df; }));
      return;
    }
    if (act === "rename") {
      var t = window.prompt("새 제목", (S.meta && S.meta.title) || "");
      if (!t || !t.trim()) return;
      try {
        var rr = await api("PATCH", "/conv/" + S.cur, { title: t.trim() });
        S.meta = rr.meta; upsertMeta(rr.meta); $("cv-title").textContent = rr.meta.title; renderList();
      } catch (e) { toast(e.message); }
      return;
    }
    if (act === "del") {
      if (!window.confirm("이 대화를 지울까요?")) return;
      try {
        await api("DELETE", "/conv/" + S.cur);
        S.convs = S.convs.filter(function (c) { return c.id !== S.cur; });
        store("chat-draft-" + S.cur, null);
        S.newFolder = "";
        location.hash = "";
        route();
      } catch (e) { toast(e.message); }
      return;
    }
    if (act === "hist") { showHistory(b.dataset.id); return; }
    if (act === "ver") { showVersion(b.dataset.id, b.dataset.sha); return; }
    if (act === "restore") {
      var d = $("hv-body")._doc;
      if (d) { $("de-text").value = d.text || ""; $("de-text").dispatchEvent(new Event("input")); toast("되돌렸어요. 저장을 눌러야 반영돼요"); }
      return;
    }
    if (act === "del-doc") {
      if (!window.confirm("이 서류를 지울까요?")) return;
      try {
        await api("DELETE", "/docs/" + b.dataset.id);
        if (S.docs) S.docs = S.docs.filter(function (x) { return x.id !== b.dataset.id; });
        location.hash = "#docs";
      } catch (e) { toast(e.message); }
      return;
    }
    if (act === "reset-guide") {
      $("st-g").value = await defaultGuide();
      return;
    }
  });

  $("new").addEventListener("click", function () {
    S.newFolder = "";
    document.body.classList.remove("side-open");
    if (location.hash) location.hash = ""; else route();
  });
  $("scrim").addEventListener("click", function () { document.body.classList.remove("side-open"); });
  // 다른 창에 있다 돌아오면 바로 최신 상태를 본다
  document.addEventListener("visibilitychange", function () {
    if (document.hidden || $("cw").hidden) return;
    refreshState();
    if (S.cur && pending()) { clearTimeout(S.convT); S.convT = setTimeout(pollConv, 200); }
  });

  init();
})();
