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
  // 과정 보기에 쓰는 이름(답과 함께 저장된 steps 의 종류). sum: 긴 대화 요약, more: 줄 수 상한을 넘은 나머지
  var STEPS = {
    site: "사이트 자료 보기", docs: "내 서류 보기", file: "파일 읽기", web: "웹에서 찾기", work: "파일 작업", make: "파일 만들기",
    setup: "문서 도구 준비", sum: "긴 대화 요약", more: "그 밖의 작업"
  };
  var STALE_MS = 32 * 60 * 1000;
  var DEAD_MS = 150 * 1000;
  var MAX_FILE = 20 * 1024 * 1024;
  var MAX_FILES = 10;
  var TOUCH = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  var SITE = window.SITE || {}, PRE = SITE.pre || "";
  var RAW = "https://raw.githubusercontent.com/hwangjinseok/cosmetic-qa-jobs/main/docs/data/chat_api.json";
  // 기억 주제, + 메뉴에 넣을 수 있는 기능, 처음 메뉴(prefs._menu 가 없을 때)
  var TOPICS = ["경험", "강점", "약점", "면접", "취향", "회사", "기타"];
  var FEATS = { file: "파일 첨부", refs: "대화 불러오기", plan: "계획 먼저 보기", grill: "그릴미로 캐묻기", review: "따로 검토", check: "제출 전 점검", follow: "꼬리 질문 뽑기", match: "공고 맞춤표", fit: "글자 수 맞춤", prompts: "자주 쓰는 부탁" };
  var FEAT_KEYS = Object.keys(FEATS);
  var DEF_MENU = FEAT_KEYS.map(function (k) { return { type: "feature", key: k }; }).concat([
    { type: "prompt", id: "piv5", label: "모의 면접 5문항", text: "모의 면접 5문항 해 줘. 한 문항씩 물어봐 줘" },
    { type: "prompt", id: "pjob", label: "공고 분석", text: "이 공고 분석해 줘: " }
  ]);
  var FORMS = [["new", "양식 없음"], ["hwpx", "한글 양식"], ["docx", "Word 양식"]];
  var FORM_TEXT = { "new": "양식 없음(Word로 새로 만들기)", hwpx: "한글 양식 파일", docx: "Word 양식 파일" };
  var RESUME_ITEMS = ["인적 사항", "학력", "경력", "직무 경험", "자격증", "교육", "보유 기술"];
  var UNITS = ["공백 포함", "공백 제외", "바이트"];
  var TASKS = { review: "따로 검토", check: "제출 전 점검", follow: "꼬리 질문 뽑기", match: "공고 맞춤표", fit: "글자 수 맞춤" };
  var TASK_SAY = { review: "따로 검토해 줘", check: "제출 전 점검해 줘", follow: "꼬리 질문 뽑아 줘", match: "공고 맞춤표 만들어 줘" };
  var DOWS = ["일", "월", "화", "수", "목", "금", "토"];
  var KST = 9 * 3600 * 1000;
  var MAX_REFS = 5;

  var $ = function (id) { return document.getElementById(id); };
  var main = $("main");
  var API = "";
  var token = store("chat-token") || "";
  var S = {
    convs: [], settings: {}, cur: "", conv: null, meta: null, docs: null, blocks: [], prefill: null, file: null, defGuide: null, outbox: [], sendChain: Promise.resolve(),
    att: [], live: null, shown: 0, editing: "", editText: "", stopping: false, find: "", hl: "", index: null, indexSig: "", indexing: null,
    unread: {}, liveT: 0, convT: 0, tickT: 0, typeT: 0, listT: 0, stopT: 0,
    // 입력칸에 붙은 참고 대화, 계획 먼저, 말로 넣은 양, 녹음 중 상태, 비교 열림, 지금 화면, 내 자료 편집 중인 항목
    refs: [], plan: false, grill: false, voice: null, rec: null, diff: {}, view: "", cqLoaded: false, edit: {},
    // 새 질문에 붙여 둔 공고(지원 준비 단추, 이력서 만들기에서 온다)
    post: null, keepPost: false
  };
  try { S.unread = JSON.parse(store("chat-unread") || "{}") || {}; } catch (e) { S.unread = {}; }
  // 그릴미 질문 칸에 쓰던 답: { key: 답 시각, a: { 질문 차례: 글 } }
  try { S.gq = JSON.parse(store("chat-gq") || "null"); } catch (e) { S.gq = null; }
  // 폴더: 목록, 접어 둔 폴더(이 기기), 새 질문을 넣을 폴더, 저장 중인지 세는 번호
  // 사고 강도 "자동"이 생기기 전에 골라 둔 값은 한 번 지운다(자동이 처음 값)
  if (!store("chat-effort-auto")) { store("chat-effort", null); store("chat-effort-auto", "1"); }
  S.folders = []; S.newFolder = ""; S.fmenu = ""; S.fstamp = 0; S.fchain = Promise.resolve();
  try { S.closed = JSON.parse(store("chat-folders-closed") || "{}") || {}; } catch (e) { S.closed = {}; }

  // ---------- 도구 ----------
  // 제약 쪽은 이름 앞에 PRE 를 붙여 따로 저장한다. 비밀번호 열쇠만 두 쪽이 같이 쓴다
  function store(k, v) {
    if (k !== "chat-token") k = PRE + k;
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
  // ---------- 답 도착 표시 ----------
  // 이 창을 보고 있지 않을 때(다른 탭, 다른 프로그램) 답이 오면 탭 제목 앞에 알린다. 돌아오면 지운다.
  var TITLE0 = document.title, ARR = { ok: 0, bad: 0 };
  function away() { return document.hidden || !(document.hasFocus && document.hasFocus()); }
  function paintTitle() {
    document.title = (ARR.ok ? "(" + ARR.ok + ") 답이 왔어요 · " : ARR.bad ? "(!) 답을 쓰지 못했어요 · " : "") + TITLE0;
  }
  function arrived(bad) {
    if (!away()) return;
    if (bad) ARR.bad++; else ARR.ok++;
    paintTitle();
  }
  function seenTitle() {
    if (!ARR.ok && !ARR.bad) return;
    ARR.ok = ARR.bad = 0;
    paintTitle();
  }
  window.addEventListener("focus", seenTitle);
  document.addEventListener("visibilitychange", function () { if (!away()) seenTitle(); });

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
  // 비밀번호를 바꾸는 사이에 예전 열쇠로 나간 요청이 거절되면 잠그지 않고 새 열쇠로 이어 간다.
  // used: 거절된 요청이 쓴 열쇠. 그것과 다른 새 열쇠가 있으면 true.
  var pwP = null, pwTok = "", pwAt = 0;
  async function newerKey(used) {
    if (pwP) { try { await pwP; } catch (e) {} }
    if (pwTok && Date.now() - pwAt < 20000 && store("chat-token") !== pwTok) store("chat-token", pwTok);
    var t = store("chat-token") || "";
    if (!t || t === used) return false;
    token = t;
    return true;
  }
  async function api(method, path, body, again) {
    var opt = { method: method, headers: {} }, used = token;
    if (token) opt.headers.Authorization = "Bearer " + token;
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    var r;
    try { r = await fetch(API + path, opt); } catch (e) { throw Object.assign(new Error("서버에 연결하지 못했어요"), { code: "net" }); }
    var d = {};
    try { d = await r.json(); } catch (e) {}
    if (!r.ok) {
      var err = Object.assign(new Error(d.error || "문제가 생겼어요"), { code: d.code || "http", status: r.status });
      if (r.status === 401 && d.code === "auth") {
        if (!again && used && (await newerKey(used))) return api(method, path, body, true);
        authFail();
      }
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
    var r, d;
    for (var k = 0; k < 2; k++) {
      try {
        r = await fetch(API + "/upload/" + dir, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "text/plain", "X-Name": encodeURIComponent(file.name) }, body: b64 });
      } catch (e) { throw new Error("파일을 올리지 못했어요. 연결을 확인해 주세요"); }
      d = {};
      try { d = await r.json(); } catch (e) {}
      if (r.status !== 502 || k) break;  // 저장소가 잠깐 바빠서 실패한 것이면 한 번 더 올려 본다
      await new Promise(function (ok) { setTimeout(ok, 1200); });
    }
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
      var chip = '<button type="button" class="fchip" data-act="dl" data-path="' + esc(f.path) + '" data-name="' + esc(f.name) + '" title="내려받기"><span>' + esc(f.name) + "</span><i>" + esc(size(f.size)) + "</i></button>";
      if (!isImg(f) || !f.path) return chip;
      // 사진은 작은 그림으로 보여 주고(보일 때 받아 온다), 누르면 크게 본다. 이름 칩은 그 아래에 작게.
      var done = S.imgDone[f.path];
      return '<div class="thumb"><button type="button" class="th-b" data-act="img" data-path="' + esc(f.path) + '" aria-label="' + esc(f.name) + ' 크게 보기">' +
        '<img alt="' + esc(f.name) + '" data-path="' + esc(f.path) + '"' + (done ? ' src="' + esc(done) + '"' : "") + "></button>" + chip + "</div>";
    }).join("") + "</div>";
  }

  // ---------- 사진: 작은 그림, 크게 보기 ----------
  var IMG_RE = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i;
  var IMG_TYPE = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", heic: "image/heic", heif: "image/heif" };
  S.imgs = {}; S.imgDone = {};
  function isImg(f) { return !!f && (IMG_RE.test(f.name || f.path || "") || /^image\/(png|jpe?g|gif|webp|bmp|avif|hei[cf])$/i.test(f.type || "")); }
  // 올린 파일은 열쇠를 붙여 받아야 해서 blob 주소로 바꿔 둔다(이 대화에 있는 동안만)
  function imgUrl(path, name) {
    if (!S.imgs[path]) {
      var p = S.imgs[path] = (async function () {
        var r = await fetch(API + "/file", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ path: path }) });
        if (!r.ok) throw new Error("사진을 불러오지 못했어요");
        var ext = String(name || path).split(".").pop().toLowerCase();
        var u = URL.createObjectURL(new Blob([await r.blob()], { type: IMG_TYPE[ext] || "image/png" }));
        if (S.imgs[path] === p) S.imgDone[path] = u; else URL.revokeObjectURL(u);
        return u;
      })();
      p.catch(function () { if (S.imgs[path] === p) delete S.imgs[path]; });
    }
    return S.imgs[path];
  }
  function dropImgs() {
    Object.keys(S.imgDone).forEach(function (p) { URL.revokeObjectURL(S.imgDone[p]); });
    S.imgs = {};
    S.imgDone = {};
  }
  var imgObs = null;
  function loadImg(im) {
    var t = im.closest(".thumb, .att-im");
    im.onerror = function () { if (t) t.classList.add("bad"); };
    if (im.getAttribute("src")) return;
    imgUrl(im.dataset.path, im.alt).then(function (u) { if (im.isConnected) im.src = u; }, function () { if (t) t.classList.add("bad"); });
  }
  // 화면에 보일 때만 받아 온다
  function watchImgs(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll("img[data-path]"), function (im) {
      if (im.getAttribute("src")) { loadImg(im); return; }
      if (!("IntersectionObserver" in window)) { loadImg(im); return; }
      if (!imgObs) imgObs = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { imgObs.unobserve(e.target); loadImg(e.target); } });
      }, { rootMargin: "300px" });
      imgObs.observe(im);
    });
  }
  function convImages() {
    var out = [];
    ((S.conv && S.conv.messages) || []).forEach(function (m) { (m.files || []).forEach(function (f) { if (isImg(f) && f.path) out.push({ path: f.path, name: f.name }); }); });
    return out;
  }
  // 크게 보기: 화면에 맞춰 보이고, 누르기·+/−·휠·두 손가락으로 확대, 확대하면 끌어서 옮기기, ← → 로 다른 사진, Esc·×·바깥 누르기·아래로 밀기로 닫기
  function lightbox(list, idx, opener) {
    if (!list.length) return;
    closeMenu();
    var ov = document.createElement("div");
    ov.className = "lb";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "사진 크게 보기");
    ov.innerHTML = '<div class="lb-stage"><img class="lb-img" alt="" draggable="false"></div>' +
      '<div class="lb-top"><span class="lb-n"></span><span class="lb-name"></span><span class="sp"></span>' +
      '<button type="button" class="lb-b" data-lb="out" aria-label="작게 보기">−</button><button type="button" class="lb-b" data-lb="in" aria-label="크게 보기">+</button>' +
      '<button type="button" class="lb-b" data-lb="dl" aria-label="내려받기">↓</button><button type="button" class="lb-b" data-lb="x" aria-label="닫기">×</button></div>' +
      '<button type="button" class="lb-nav prev" data-lb="prev" aria-label="이전 사진">‹</button><button type="button" class="lb-nav next" data-lb="next" aria-label="다음 사진">›</button>';
    document.body.appendChild(ov);
    document.documentElement.classList.add("cq-lock");
    var stage = ov.querySelector(".lb-stage"), img = ov.querySelector(".lb-img"), cur = 0, z = 1, tx = 0, ty = 0;
    function apply() { img.style.transform = "translate(" + tx + "px, " + ty + "px) scale(" + z + ")"; ov.classList.toggle("zoomed", z > 1.01); }
    function clamp() {
      var r = stage.getBoundingClientRect(), mx = Math.max(0, (img.offsetWidth * z - r.width) / 2), my = Math.max(0, (img.offsetHeight * z - r.height) / 2);
      tx = Math.max(-mx, Math.min(mx, tx));
      ty = Math.max(-my, Math.min(my, ty));
    }
    // (cx, cy): 화면 가운데에서 본 확대 중심
    function zoom(nz, cx, cy) {
      nz = Math.max(1, Math.min(6, nz));
      cx = cx || 0; cy = cy || 0;
      tx = cx - (cx - tx) * nz / z;
      ty = cy - (cy - ty) * nz / z;
      z = nz;
      if (z <= 1.01) { z = 1; tx = 0; ty = 0; }
      clamp();
      apply();
    }
    function rel(x, y) { var r = stage.getBoundingClientRect(); return [x - (r.left + r.width / 2), y - (r.top + r.height / 2)]; }
    function show(i) {
      cur = (i + list.length) % list.length;
      z = 1; tx = 0; ty = 0; apply();
      var it = list[cur];
      ov.querySelector(".lb-n").textContent = list.length > 1 ? (cur + 1) + " / " + list.length : "";
      ov.querySelector(".lb-name").textContent = it.name || "";
      ov.querySelector('[data-lb="dl"]').hidden = !it.path;
      ov.querySelector(".prev").hidden = ov.querySelector(".next").hidden = list.length < 2;
      img.alt = it.name || "";
      img.removeAttribute("src");
      ov.classList.add("loading");
      (it.url ? Promise.resolve(it.url) : imgUrl(it.path, it.name)).then(function (u) { if (list[cur] === it) img.src = u; }, function (e) { toast(e.message); });
    }
    img.addEventListener("load", function () { ov.classList.remove("loading"); });
    function close() {
      if (!ov.parentNode) return;
      ov.remove();
      document.removeEventListener("keydown", key, true);
      if (!document.querySelector(".cq-ov, .lb")) document.documentElement.classList.remove("cq-lock");
      if (opener && document.body.contains(opener)) opener.focus();
    }
    function key(ev) {
      var k = ev.key;
      if (k === "Escape") { ev.preventDefault(); close(); }
      else if (k === "ArrowLeft" && list.length > 1) { ev.preventDefault(); show(cur - 1); }
      else if (k === "ArrowRight" && list.length > 1) { ev.preventDefault(); show(cur + 1); }
      else if (k === "+" || k === "=") { ev.preventDefault(); zoom(z * 1.4); }
      else if (k === "-" || k === "_") { ev.preventDefault(); zoom(z / 1.4); }
      else if (k === "0") { ev.preventDefault(); zoom(1); }
      else if (k === "Tab") {
        var fs = Array.prototype.filter.call(ov.querySelectorAll("button"), function (b) { return !b.hidden && b.offsetParent !== null; }), i = fs.indexOf(document.activeElement);
        if (!fs.length) return;
        ev.preventDefault();
        fs[(i + (ev.shiftKey ? -1 : 1) + fs.length) % fs.length].focus();
      }
    }
    document.addEventListener("keydown", key, true);
    ov.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-lb]");
      if (!b) return;
      var a = b.dataset.lb;
      if (a === "x") close();
      else if (a === "prev") show(cur - 1);
      else if (a === "next") show(cur + 1);
      else if (a === "in") zoom(z * 1.4);
      else if (a === "out") zoom(z / 1.4);
      else if (a === "dl" && list[cur].path) download(list[cur].path, list[cur].name);
    });
    // 끌기, 두 손가락 확대, 누르기(사진: 확대/원래대로, 바깥: 닫기), 아래로 밀어 닫기, 옆으로 밀어 넘기기
    var pts = {}, start = null, pinch = null, moved = false;
    function list2() { return Object.keys(pts).map(function (k) { return pts[k]; }); }
    stage.addEventListener("pointerdown", function (ev) {
      if (ev.button > 0) return;
      try { stage.setPointerCapture(ev.pointerId); } catch (e) {}
      pts[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      var ps = list2();
      if (ps.length === 2) {
        var c = rel((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2);
        pinch = { d: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1, z: z, cx: c[0], cy: c[1] };
        moved = true;
      } else if (ps.length === 1) { start = { x: ev.clientX, y: ev.clientY, tx: tx, ty: ty, onImg: ev.target === img }; moved = false; }
      ov.classList.add("drag");
    });
    stage.addEventListener("pointermove", function (ev) {
      if (!pts[ev.pointerId]) return;
      pts[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      var ps = list2();
      if (pinch && ps.length >= 2) {
        var d = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
        zoom(pinch.z * d / pinch.d, pinch.cx, pinch.cy);
        return;
      }
      if (!start) return;
      var dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (z > 1) { tx = start.tx + dx; ty = start.ty + dy; clamp(); apply(); }
      else if (moved) { img.style.transform = "translate(" + (Math.abs(dx) > Math.abs(dy) ? dx : 0) + "px, " + Math.max(0, dy) + "px)"; ov.style.opacity = String(Math.max(.4, 1 - Math.max(0, dy) / 400)); }
    });
    function up(ev) {
      if (!pts[ev.pointerId]) return;
      delete pts[ev.pointerId];
      ov.classList.remove("drag");
      if (pinch) { if (list2().length < 2) { pinch = null; start = null; } return; }
      if (!start) return;
      var s0 = start, dx = ev.clientX - s0.x, dy = ev.clientY - s0.y;
      start = null;
      ov.style.opacity = "";
      if (!moved) {
        if (s0.onImg) { if (z > 1) zoom(1); else { var c = rel(ev.clientX, ev.clientY); zoom(2.5, c[0], c[1]); } }
        else close();
        return;
      }
      if (z > 1) return;
      if (dy > 90 && dy > Math.abs(dx)) { close(); return; }
      if (Math.abs(dx) > 70 && list.length > 1) { show(cur + (dx < 0 ? 1 : -1)); return; }
      apply();
    }
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", up);
    stage.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var c = rel(ev.clientX, ev.clientY);
      zoom(z * (ev.deltaY < 0 ? 1.2 : 1 / 1.2), c[0], c[1]);
    }, { passive: false });
    show(idx || 0);
    ov.querySelector('[data-lb="x"]').focus();
  }

  // ---------- 시작과 잠금 ----------
  async function findApi() {
    var urls = [(SITE.root || "") + "data/chat_api.json?t=" + Date.now(), RAW + "?t=" + Date.now()];
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetch(urls[i], { cache: "no-store" });
        if (!r.ok) continue;
        var d = await r.json();
        if (d && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$)/.test(d.url)) return d.url.replace(/\/+$/, "") + (SITE.api || "");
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
    // 비교(원래 글 찾기)에 쓰려고 내 서류를 미리 받아 둔다
    getDocs().then(function () { if (S.view === "conv" && S.conv && (S.conv.messages || []).length) renderMsgs(); }).catch(function () {});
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
      // 내 자료(기억, 답변 모음, 예약, 메뉴)도 같은 열쇠로 받아 온다
      if (window.CQ) { CQ.flush().catch(function () {}); CQ.load(true).catch(function () {}); }
      showApp();
    } catch (e) {
      $("lock-msg").textContent = e.message;
      $("lock-pw").select();  // 틀린 비밀번호를 바로 고쳐 칠 수 있게
    } finally {
      $("lock-go").disabled = false;
    }
  });

  // 대화 목록, 설정, 폴더. 서버는 GitHub 응답을 그대로 넘기고(/state2) 여기서 풀어 목록을 만든다.
  // 예전 서버(404)거나 응답이 온전하지 않으면(잘려 온 파일 등) 서버가 풀어 주는 /state 로 받는다.
  function newest(a, b) { var x = String(a.updated || ""), y = String(b.updated || ""); return x < y ? 1 : x > y ? -1 : 0; }
  async function getState() {
    if (!S.stateOld) {
      var d = null;
      try { d = await api("GET", "/state2"); } catch (e) { if (e.status === 404) S.stateOld = true; else throw e; }
      var repo = d && !d.errors && d.data && d.data.repository, ok = !!repo, convs = [], st = {};
      if (ok) {
        ((repo.meta && repo.meta.entries) || []).forEach(function (e) {
          var o = e && e.object;
          if (!o || !/\.json$/.test(e.name || "")) return;
          if (o.isTruncated) { ok = false; return; }
          if (typeof o.text !== "string") return;
          try { var c = JSON.parse(o.text); if (c && typeof c === "object" && c.id) convs.push(c); } catch (x) {}
        });
        var sf = repo.settings;
        if (sf && (sf.isTruncated || typeof sf.text !== "string")) ok = false;
        else if (sf) { try { st = JSON.parse(sf.text) || {}; } catch (x) { ok = false; } }
      }
      if (ok) {
        convs.sort(newest);
        return { convs: convs, settings: st, folders: Array.isArray(st.folders) ? st.folders : [] };
      }
    }
    return api("GET", "/state");
  }
  function fids(list) { return (list || []).map(function (f) { return f.id; }); }
  async function loadState() {
    var r = await getState();
    // 제약 쪽을 처음 열면 화장품 쪽의 이력서와 경험 정리 서류를 한 번 옮겨 온다(서버가 옮긴 때를 적어 두어 두 번 하지 않는다)
    if (SITE.api && !(r.settings && r.settings.seeded)) {
      try { await api("POST", "/seed", {}); r = await getState(); } catch (e) { if (e.status === 401) throw e; }
    }
    S.convs = r.convs || [];
    S.settings = r.settings || {};
    S.folders = r.folders || [];
    S.fknown = fids(S.folders);
  }

  // 다른 대화에서 쓰고 있는 답이 끝났는지 본다(여러 대화를 동시에 물어볼 수 있다)
  async function refreshState(force) {
    if ($("cw").hidden) return;
    // 창이 가려져 있을 때는 쓰는 중인 답이 있을 때만 30초에 한 번 본다(답이 오면 탭 제목에 알리려고)
    if (document.hidden && (force === true || Date.now() - (S.stateAt || 0) < 30000)) return;
    if (!(force === true && Date.now() - (S.stateAt || 0) > 15000) && !S.convs.some(alivePending) && Date.now() > (S.linger || 0)) return;
    S.stateAt = Date.now();
    var before = {}, old = {}, stamp = S.fstamp, fsig = JSON.stringify(S.folders);
    S.convs.forEach(function (c) { before[c.id] = c.status; old[c.id] = c; });
    try {
      var r = await getState();
      S.convs = r.convs || [];
      // 받아 오는 사이에 폴더를 바꿨으면 화면 쪽 값을 믿는다
      if (stamp === S.fstamp) { S.folders = r.folders || []; S.fknown = fids(S.folders); }
      else S.convs.forEach(function (c) { if (old[c.id]) c.folder = old[c.id].folder; });
      S.convs.forEach(function (c) {
        // 답이 끝난 대화에 대기 질문이 있으면 곧 이어서 시작되므로 30초쯤 더 지켜본다
        if (before[c.id] === "pending" && c.status !== "pending") S.linger = Date.now() + 30000;
        if (before[c.id] === "pending" && c.status !== "pending" && c.id !== S.cur) {
          S.unread[c.id] = 1;
          store("chat-unread", JSON.stringify(S.unread));
          toast((c.status === "error" ? (c.limit ? "사용량 한도에 걸렸어요: " : "답을 쓰지 못했어요: ") : "답이 왔어요: ") + (c.title || "새 질문"));
          arrived(c.status === "error");
        }
      });
      renderList();
      if (fsig !== JSON.stringify(S.folders)) headState();  // 다른 기기에서 폴더가 바뀌었으면 폴더 고르기 칸도 맞춘다
      // 열어 둔 대화가 다른 기기나 예약으로 바뀌었으면 다시 받는다(답을 지켜보는 중이면 그쪽에서 받는다)
      var cm = S.view === "conv" && S.cur && S.meta ? S.convs.find(function (c) { return c.id === S.cur; }) : null;
      if (cm && !pending() && !queued() && !S.editing && !S.outbox.some(function (j) { return j.id === S.cur; }) &&
        (cm.updated !== S.meta.updated || cm.status !== S.meta.status || cm.run !== S.meta.run)) pollConv();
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
      if (e.code === "auth") return;
      showLock(e.message);
      // 열쇠는 그대로라서 서버가 다시 닿으면 비밀번호 없이 들어간다
      if (e.code === "net") retryInit(8000);
    }
  }
  var reT = 0;
  function retryInit(ms) {
    clearTimeout(reT);
    reT = setTimeout(async function () {
      if ($("lock").hidden || !token) return;
      try {
        await loadState();
        $("lock-msg").textContent = "";
        showApp();
      } catch (e) {
        if (e.code === "net") retryInit(Math.min(ms * 2, 60000));
        else if (e.code !== "auth") $("lock-msg").textContent = e.message;
      }
    }, ms);
  }
  window.addEventListener("online", function () { if (reT && !$("lock").hidden) retryInit(500); });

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
  // 폴더 안의 폴더는 한 단계만. 상위 폴더가 없거나 그 자신이 하위 폴더면 맨 위 폴더로 본다(서버와 같은 규칙)
  function parentOf(f) {
    var p = f && f.parent && S.folders.find(function (x) { return x.id === f.parent && x.id !== f.id && !x.parent; });
    return p || null;
  }
  function kidsOf(fid) { return S.folders.filter(function (x) { var p = parentOf(x); return p && p.id === fid; }); }
  function fpath(f) { var p = parentOf(f); return (p ? p.name + " · " : "") + f.name; }
  // 폴더(와 그 상위 폴더)를 펼친다
  function openFolder(fid) {
    var f = S.folders.find(function (x) { return x.id === fid; }), p = parentOf(f), ch = false;
    [fid, p && p.id].forEach(function (id) { if (id && S.closed[id]) { delete S.closed[id]; ch = true; } });
    if (ch) store("chat-folders-closed", JSON.stringify(S.closed));
  }
  function listItem(c, snip, showFolder) {
    var f = showFolder && folderOf(c);
    var pre = f ? esc(fpath(f)) + " · " : "";
    var st = alivePending(c) ? '<span class="s ing">' + pre + "답 쓰는 중</span>" : c.status === "error" || c.status === "pending" ? '<span class="s bad">' + pre + (c.limit ? "사용량 한도" : "실패") + "</span>" :
      '<span class="s">' + pre + (S.unread[c.id] ? '<b class="new">새 답</b> · ' : "") + esc(when(c.updated)) + "</span>";
    return '<a class="cw-item' + (c.id === S.cur ? " on" : "") + '" href="#c-' + esc(c.id) + '" data-id="' + esc(c.id) + '" draggable="true"><span class="t">' + esc(c.title || "새 질문") + "</span>" +
      (snip ? '<span class="sn">' + snip + "</span>" : "") + st + "</a>";
  }
  function folderBlock(f, by, sub) {
    var open = !S.closed[f.id];
    var own = by[f.id] || [];
    var kids = sub ? [] : kidsOf(f.id);
    var all = own.concat.apply(own, kids.map(function (k) { return by[k.id] || []; }));
    var busy = all.some(alivePending);
    var fresh = all.some(function (c) { return S.unread[c.id]; });
    var id = esc(f.id), name = esc(f.name);
    var inner = kids.map(function (k) { return folderBlock(k, by, true); }).join("") + own.map(function (c) { return listItem(c, ""); }).join("");
    return '<div class="cw-fold ' + (sub ? "sub" : "top") + (open ? " open" : "") + (S.newFolder === f.id && !S.cur && !location.hash ? " pick" : "") + '" data-fid="' + id + '">' +
      '<div class="cw-fh" draggable="true" data-fid="' + id + '"><button type="button" class="cw-ft" data-act="f-toggle" data-fid="' + id + '" aria-expanded="' + open + '">' +
      '<i class="arr"></i><span class="t">' + name + "</span>" + (f.guide ? '<span class="cw-fg" title="폴더 지침 있음">지침</span>' : "") + '<span class="n">' + all.length + "</span>" +
      (!open && (busy || fresh) ? '<span class="st">' + (busy ? "답 쓰는 중" : "새 답") + "</span>" : "") + "</button>" +
      '<button type="button" class="cw-fb" data-act="f-add" data-fid="' + id + '" title="이 폴더에 새 질문" aria-label="' + name + ' 폴더에 새 질문">+</button>' +
      '<button type="button" class="cw-fb" data-act="f-menu" data-fid="' + id + '" title="폴더 관리" aria-label="' + name + ' 폴더 관리" aria-haspopup="menu" aria-expanded="' + (S.fmenu === f.id) + '">⋯</button></div>' +
      (open ? '<div class="cw-fl">' + (inner || '<p class="cw-empty">비어 있어요</p>') + "</div>" : "") +
      "</div>";
  }
  function snippet(text, i, len) {
    var a = Math.max(0, i - 16);
    function plain(s) { return s.replace(/[#*`|]+|-{3,}/g, " ").replace(/\s+/g, " "); }  // 표, 제목 기호는 빼고 보여 준다
    return (a > 0 ? "…" : "") + esc(plain(text.slice(a, i))) + "<mark>" + esc(text.slice(i, i + len)) + "</mark>" + esc(plain(text.slice(i + len, i + len + 40)));
  }
  // 검색: 띄어 쓴 낱말이 제목이나 내용에 모두 있으면 찾은 것. 검색어 전체가 그대로 있는 대화를 먼저 보여 준다.
  function words(q) { return String(q || "").toLowerCase().split(/\s+/).filter(Boolean); }
  function searchConvs(q, skip) {
    var ws = words(q), full = String(q || "").toLowerCase().trim(), rows = [];
    if (!ws.length) return rows;
    S.convs.forEach(function (c, order) {
      if (skip && skip === c.id) return;
      var x = (S.index || []).find(function (e) { return e.id === c.id; });
      var low = x ? x.low : "", title = String(c.title || "").toLowerCase();
      var hay = title + "\n" + low;
      if (!ws.every(function (w) { return hay.indexOf(w) >= 0; })) return;
      var snip = "";
      if (x) {
        var i = low.indexOf(full), len = full.length;
        if (i < 0) for (var k = 0; k < ws.length; k++) { i = low.indexOf(ws[k]); if (i >= 0) { len = ws[k].length; break; } }
        if (i >= 0) snip = snippet(x.text, i, len);
      }
      rows.push({ c: c, exact: hay.indexOf(full) >= 0, snip: snip, order: order });
    });
    rows.sort(function (a, b) { return (b.exact - a.exact) || (a.order - b.order); });
    return rows;
  }
  function renderList() {
    // 끌고 있거나 폴더 ⋯ 메뉴가 열려 있는 동안에는 목록을 다시 그리지 않는다(닫을 때 그린다)
    if (S.drag || S.fmenu) { S.listDirty = true; tools(); return; }
    var q = S.find.toLowerCase();
    var html;
    if (q) {
      var rows = searchConvs(q).map(function (r) { return listItem(r.c, r.snip, true); });
      // 내용 검색 자료를 못 받았으면 제목으로만 찾은 것이라 그렇게 알린다
      html = S.indexing ? rows.join("") || '<p class="cw-none">찾는 중</p>' :
        S.indexFail ? rows.join("") + '<p class="cw-none">검색 자료를 불러오지 못했어요</p>' :
        rows.join("") || '<p class="cw-none">찾은 대화가 없어요</p>';
    } else {
      var by = {}, loose = [];
      S.convs.forEach(function (c) {
        var f = folderOf(c);
        if (f) (by[f.id] = by[f.id] || []).push(c); else loose.push(c);
      });
      // 폴더가 없으면 "폴더" 제목 대신 "대화" 제목 줄에 + 새 폴더를 둔다(폴더 밖 대화가 폴더 안처럼 보이지 않게)
      var nf = '<button type="button" class="link" data-act="f-new">+ 새 폴더</button>';
      html = S.folders.length ? '<div class="cw-sec" data-top="1"><span>폴더</span>' + nf + "</div>" +
        S.folders.filter(function (f) { return !parentOf(f); }).map(function (f) { return folderBlock(f, by, false); }).join("") +
        '<div class="cw-sec"><span>폴더 밖 대화</span></div>' : '<div class="cw-sec"><span>대화</span>' + nf + "</div>";
      html += '<div class="cw-loose" data-fid="">' + loose.map(function (c) { return listItem(c, ""); }).join("") + "</div>";
    }
    $("list").innerHTML = html;
    tools();
  }
  // 옆 목록 아래 단추: 내 서류(서류, 답변 모음), 예약, 지침·설정(지침, 기억), 이력서 만들기(창이 열린다)
  function tools() {
    var h = location.hash;
    [["go-docs", h === "#docs" || h === "#bank" || h.indexOf("#doc-") === 0], ["go-sched", h === "#sched"], ["go-settings", h === "#settings" || h === "#memory"]].forEach(function (x) {
      var el = $(x[0]);
      if (el) { el.classList.toggle("on", x[1]); if (x[1]) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current"); }
    });
  }
  // 대화 내용 검색: 모든 대화를 한 번 받아 두고 이 기기에서 찾는다
  function ensureIndex() {
    var sig = S.convs.map(function (c) { return c.id + (c.updated || ""); }).join("|");
    if (S.index && S.indexSig === sig) return Promise.resolve();
    if (S.indexing) return S.indexing;
    if (S.indexFail && Date.now() - S.indexFail < 30000) return Promise.resolve();  // 방금 실패했으면 글자를 칠 때마다 다시 받지 않는다
    S.indexing = (async function () {
      try {
        var r = await api("GET", "/dump");
        if (!r || r.errors || !r.data || !r.data.repository) throw new Error("dump");
        var entries = ((r.data.repository.object || {}).entries) || [];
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
        S.indexFail = 0;
      } catch (e) { S.indexFail = Date.now(); } finally { S.indexing = null; }
    })();
    return S.indexing;
  }
  // ---------- 폴더 ----------
  // known: 이 화면이 알고 있던 폴더 번호들(서버에서 받은 것과 여기서 보낸 것). 서버는 거기에 없는 폴더(다른 기기나 예약이 그 사이 만든 것)를 지우지 않는다.
  function saveFolders(list) {
    var known = (S.fknown || []).slice();
    S.fknown = known.concat(fids(list).filter(function (id) { return known.indexOf(id) < 0; }));
    S.folders = list;
    S.fstamp++;
    renderList();
    headState();
    S.fchain = S.fchain.then(async function () {
      try {
        var r = await api("PUT", "/folders", { folders: list, known: known });
        if (S.folders === list) { S.folders = r.folders || []; S.fknown = fids(S.folders); }
      } catch (e) {
        toast(e.message);
        try { S.folders = (await getState()).folders || []; S.fknown = fids(S.folders); } catch (x) {}
      }
      S.fstamp++;
      renderList();
      headState();
    });
    return S.fchain;
  }
  // parent 를 주면 그 폴더 안에 하위 폴더를 만든다
  function newFolder(parent) {
    var name = (window.prompt(parent ? "하위 폴더 이름" : "새 폴더 이름", "") || "").replace(/\s+/g, " ").trim().slice(0, 30);
    if (!name) return "";
    if (S.folders.length >= 60) { toast("폴더는 60개까지 만들 수 있어요"); return ""; }
    var id = newId();
    var f = { id: id, name: name };
    if (parent) { f.parent = parent; openFolder(parent); }
    saveFolders(S.folders.concat(f));
    return id;
  }
  // 폴더를 다른 맨 위 폴더 안으로 넣거나(parent), 맨 위로 꺼낸다(parent 가 빈 값)
  function nestFolder(fid, parent) {
    var f = S.folders.find(function (x) { return x.id === fid; });
    if (!f || fid === parent) return;
    if ((parentOf(f) ? parentOf(f).id : "") === (parent || "")) return;
    if (parent) {
      var p = S.folders.find(function (x) { return x.id === parent; });
      if (!p || parentOf(p)) return;
      if (kidsOf(fid).length) { toast("하위 폴더가 있는 폴더는 넣을 수 없어요"); return; }
      openFolder(parent);
    }
    saveFolders(S.folders.map(function (x) {
      if (x.id !== fid) return x;
      var n = Object.assign({}, x);
      if (parent) n.parent = parent; else delete n.parent;
      return n;
    }));
  }
  // 대화를 폴더로 옮긴다(fid 가 빈 값이면 폴더 밖으로). 화면을 먼저 바꾸고 서버에 알린다.
  async function moveConv(id, fid) {
    var c = S.convs.find(function (x) { return x.id === id; });
    if (!c) return;
    var prev = c.folder || "";
    if (prev === (fid || "")) return;
    function set(v) { c.folder = v; if (S.meta && S.meta.id === id) S.meta.folder = v; }
    set(fid || "");
    if (fid) openFolder(fid);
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
  // 폴더 고르기 목록: 맨 위 폴더 다음에 그 하위 폴더를 "상위 · 하위"로 보여 준다
  function folderOptions(cur) {
    var opt = function (f) { return '<option value="' + esc(f.id) + '"' + (f.id === cur ? " selected" : "") + ">" + esc(fpath(f)) + "</option>"; };
    return '<option value="">폴더 없음</option>' + S.folders.filter(function (f) { return !parentOf(f); }).map(function (f) {
      return opt(f) + kidsOf(f.id).map(opt).join("");
    }).join("") + '<option value="__new">+ 새 폴더</option>';
  }
  // 끌어다 놓기: 대화를 폴더 위에 놓으면 그 폴더로, 폴더 밖 대화 자리에 놓으면 폴더에서 뺀다.
  // 폴더 머리를 끌어 맨 위 폴더에 놓으면 그 안으로(한 단계만), "폴더" 제목 줄에 놓으면 맨 위로 꺼낸다.
  (function () {
    var list = $("list");
    function zone(ev) {
      var t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return null;
      if (S.dragF) {
        var top = t.closest(".cw-sec[data-top]");
        if (top) return top;
        var f = t.closest(".cw-fold.top");
        return f && f.dataset.fid !== S.dragF ? f : null;
      }
      return t.closest(".cw-fold, .cw-loose");
    }
    function mark(z) {
      Array.prototype.forEach.call(list.querySelectorAll(".drop"), function (e) { if (e !== z) e.classList.remove("drop"); });
      if (z) z.classList.add("drop");
    }
    function end() {
      S.drag = "";
      S.dragF = "";
      mark(null);
      Array.prototype.forEach.call(list.querySelectorAll(".dragging"), function (e) { e.classList.remove("dragging"); });
      if (S.listDirty) { S.listDirty = false; renderList(); }
    }
    list.addEventListener("dragstart", function (ev) {
      if (S.find || !ev.target.closest) return;
      var a = ev.target.closest(".cw-item");
      var fh = !a && ev.target.closest(".cw-fh");
      if (a) {
        S.drag = a.dataset.id;
        a.classList.add("dragging");
      } else if (fh) {
        S.drag = "folder";
        S.dragF = fh.dataset.fid;
        fh.parentNode.classList.add("dragging");
      } else return;
      ev.dataTransfer.effectAllowed = "move";
      try { ev.dataTransfer.setData("text/plain", (a || fh).querySelector(".t").textContent); } catch (e) {}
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
      var z = zone(ev), id = S.drag, fid = S.dragF;
      ev.preventDefault();
      end();
      if (!z) return;
      if (fid) nestFolder(fid, z.dataset.top ? "" : z.dataset.fid);
      else moveConv(id, z.dataset.fid || "");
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
    stopRec(true);
    closeMenu();
    document.body.classList.remove("side-open");
    var h = location.hash;
    var m;
    S.view = "";
    if ((m = h.match(/^#c-([a-z0-9]+)$/))) viewConv(m[1]);
    else if (h === "#docs") viewDocs();
    else if ((m = h.match(/^#doc-([a-z0-9]+)$/))) viewDoc(m[1]);
    else if (h === "#settings") viewSettings();
    else if (h === "#memory") viewMemory();
    else if (h === "#bank") viewBank();
    else if (h === "#sched") viewSched();
    else if ((m = h.match(/^#match=(.+)$/))) startMatch(m[1]);
    else if (h === "#iv") startIv();
    else if (h === "#prep") startPrep();
    else viewConv("");
    renderList();
  }
  window.addEventListener("hashchange", function () { if (!$("cw").hidden) route(); });

  function head(title, right) {
    return '<header class="cv-head"><button type="button" class="cv-menu" data-act="menu" aria-label="대화 목록">목록</button><h2 class="cv-title" id="cv-title">' + esc(title) + "</h2>" + (right || "") + "</header>";
  }
  // 내 서류(서류, 답변 모음)와 지침·설정(지침·설정, 기억)은 머리에 탭 두 개를 둔다
  var TABS = { docs: [["#docs", "서류"], ["#bank", "답변 모음"]], settings: [["#settings", "지침·설정"], ["#memory", "기억"]] };
  function tabHead(title, group, right) {
    var h = location.hash;
    return '<header class="cv-head"><button type="button" class="cv-menu" data-act="menu" aria-label="대화 목록">목록</button><h2 class="sr" id="cv-title">' + esc(title) + "</h2>" +
      '<nav class="cv-tabs" aria-label="' + esc(group === "docs" ? "내 서류" : "지침·설정") + '">' + TABS[group].map(function (t) {
        var on = t[0] === h;
        return '<a class="cv-tab' + (on ? " on" : "") + '" href="' + t[0] + '"' + (on ? ' aria-current="page"' : "") + ">" + t[1] + "</a>";
      }).join("") + '</nav><span class="sp"></span>' + (right || "") + "</header>";
  }

  // ---------- 대화 ----------
  function alivePending(m) { return !!m && m.status === "pending" && Date.now() - Date.parse(m.pendingSince || 0) < STALE_MS; }
  function pending() { return alivePending(S.meta); }
  // 답은 끝났는데 기다리는 질문이 남아 있는 상태(서버가 곧 이어서 시작한다)
  function queued() { return !!S.meta && S.meta.status !== "error" && !!S.conv && (S.conv.queue || []).length > 0; }
  function watchQueue() {
    clearTimeout(S.convT);
    S.qTry = (S.qTry || 0) + 1;
    S.convT = setTimeout(pollConv, Math.min(10000, 1500 + 500 * S.qTry));
  }

  function viewConv(id) {
    if (id !== S.cur || !id) dropImgs();  // 다른 대화로 가면 받아 둔 사진 주소를 놓아 준다
    S.view = "conv";
    ORIG = {};
    S.cur = id;
    S.conv = null;
    S.att.forEach(function (a) { if (a.url) URL.revokeObjectURL(a.url); });
    S.att = [];
    S.editing = "";
    S.stopping = false;
    S.live = null;
    S.tapI = null;
    S.meta = id ? S.convs.find(function (c) { return c.id === id; }) || null : null;
    S.voice = null;
    if (!S.keepRefs) { S.refs = []; S.plan = false; S.grill = false; }
    S.keepRefs = false;
    if (!S.keepPost) S.post = null;
    S.keepPost = false;
    S.mkFolder = "";
    if (id && S.unread[id]) { delete S.unread[id]; store("chat-unread", JSON.stringify(S.unread)); }
    if (id) {  // 열어 본 대화가 접힌 폴더 안에 있으면 펼친다
      S.newFolder = "";
      if (S.meta && S.meta.folder) openFolder(S.meta.folder);
    }
    // 휴대폰에서는 폴더 고르기를 ⋯ 메뉴에 넣고 머리를 한 줄로 쓴다(그래서 새 질문에서도 ⋯ 가 보인다)
    var right = '<select class="cv-folder" id="h-folder" aria-label="폴더"></select>' +
      '<button type="button" class="cw-fb cv-more solo" data-act="h-more" id="h-more" aria-label="대화 관리" aria-haspopup="menu" aria-expanded="false">⋯</button>';
    main.innerHTML = '<div class="cv">' + head(S.meta ? S.meta.title : "새 질문", right) + '<div class="cv-post" id="cv-post" hidden></div>' +
      '<div class="cv-msgs" id="msgs">' + (id ? '<p class="cv-wait">불러오는 중</p>' : "") + "</div>" +
      '<form class="cv-form" id="ask">' +
      '<div class="cv-in" id="drop"><div class="att" id="att"></div>' +
      '<textarea id="q" rows="3" placeholder="자기소개서, 면접 등 질문을 입력하세요. 편하게 개인적인 질문도 가능해요.&#10;파일은 끌어다 놓아도 돼요." aria-label="질문"></textarea></div>' +
      '<div class="cv-bar"><button type="button" class="cv-plus" data-act="plus" id="q-plus" aria-label="파일 첨부와 더 보기" aria-haspopup="menu" aria-expanded="false">+</button>' +
      '<input type="file" id="q-file" multiple hidden aria-label="파일 첨부">' +
      '<span class="cv-cnt" id="q-cnt"></span>' +
      '<button type="button" class="cv-pick" data-act="q-pick" id="q-pick" aria-label="모델과 사고 강도" aria-haspopup="menu" aria-expanded="false"><span id="q-pick-t">' + esc(pickLabel()) + "</span></button>" +
      '<button type="button" class="chip sm cv-stop" data-act="stop" id="q-stop" hidden>멈추기</button>' +
      '<button type="button" class="cv-mic" data-act="mic" id="q-mic" aria-label="말로 입력" aria-pressed="false" hidden>' + MIC_SVG + '<span class="t" id="q-mic-t"></span></button>' +
      '<button class="btn" type="submit" id="q-go">보내기</button></div></form></div>';
    var q = $("q");
    q.value = store(dkey()) || "";
    function cnt() { $("q-cnt").textContent = q.value ? counts(q.value) : ""; }
    cnt();
    $("q-mic").hidden = !voiceOk();
    renderAtt();
    q.addEventListener("input", function () { store(dkey(), q.value || null); cnt(); grow(q); if (!q.value.trim() && !S.rec) S.voice = null; });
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
    $("ask").addEventListener("submit", function (ev) { ev.preventDefault(); send(); });
    $("h-folder").addEventListener("change", function () { setConvFolder(this.value); });
    grow(q);
    hint();
    headState();
    if (id) loadConv(id); else { renderMsgs(); q.focus(); }
  }

  function dkey() { return "chat-draft-" + (S.cur || "new"); }
  function headState() {
    var on = !!S.cur && !!S.meta;
    // solo: 아직 만들어지지 않은 대화. ⋯ 에는 폴더 고르기만 있어서 큰 화면(폴더 고르기 칸이 보이는 곳)에서는 숨긴다
    if ($("h-more")) $("h-more").classList.toggle("solo", !on);
    if ($("cv-title") && S.meta) $("cv-title").textContent = S.meta.title || "새 질문";
    var hf = $("h-folder");
    if (hf) {
      var cur = convFolder();
      hf.innerHTML = folderOptions(cur);
      hf.value = cur;
      if (!S.cur && !cur && S.mkFolder) {   // 아직 없는 회사 폴더. 질문을 보낼 때 만든다
        hf.insertAdjacentHTML("afterbegin", '<option value="__mk">' + esc(S.mkFolder) + "</option>");
        hf.value = "__mk";
      }
      hf.classList.toggle("set", !!hf.value);
    }
  }
  // 지금 대화(또는 새 질문)의 폴더
  function convFolder() {
    var cur = S.meta ? S.meta.folder || "" : S.newFolder;
    return S.folders.some(function (f) { return f.id === cur; }) ? cur : "";
  }
  // 폴더 고르기 칸과 휴대폰 ⋯ 메뉴의 "폴더 옮기기" 가 같이 쓴다. v 가 "__new" 면 새 폴더를 만들어 넣는다
  function setConvFolder(v) {
    if (v === "__mk") return;
    S.mkFolder = "";
    if (v === "__new") { v = newFolder(); if (!v) { headState(); return; } }
    if (S.cur && S.meta) moveConv(S.cur, v);
    else {  // 아직 만들어지지 않은 새 대화
      S.newFolder = v;
      S.outbox.forEach(function (j) { if (j.id === S.cur && j.isNew) j.folder = v; });
      renderList();
      headState();
    }
  }
  function folderItems() {
    var cur = convFolder(), it = function (f) { return { label: fpath(f), radio: true, check: cur === f.id, run: function () { setConvFolder(f.id); } }; };
    return [{ label: "폴더 없음", radio: true, check: !cur, run: function () { setConvFolder(""); } }].concat(
      S.folders.filter(function (f) { return !parentOf(f); }).reduce(function (a, f) { return a.concat(it(f), kidsOf(f.id).map(it)); }, []),
      { sep: true }, { label: "+ 새 폴더", run: function () { setConvFolder("__new"); } });
  }

  // 입력칸 아래 안내 줄은 없앴고, 멈추기 단추만 맞춘다
  function hint() { stopState(); }
  function stopState() {
    var off = !pending() || S.stopping || !!(S.live && S.live.done);
    if ($("q-stop")) $("q-stop").hidden = off;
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
  // 입력칸 위: 계획 먼저, 불러온 대화, 붙인 파일
  function renderAtt() {
    var el = $("att");
    if (!el) return;
    el.innerHTML = (S.plan ? '<span class="fchip plan"><span>계획 먼저</span><button type="button" class="x" data-act="plan-x" aria-label="계획 먼저 끄기">×</button></span>' : "") +
      (S.grill ? '<span class="fchip plan"><span>그릴미</span><button type="button" class="x" data-act="grill-x" aria-label="그릴미 끄기">×</button></span>' : "") +
      S.refs.map(function (id, i) {
        var c = S.convs.find(function (x) { return x.id === id; });
        var t = c ? c.title || "새 질문" : "대화";
        return '<span class="fchip ref"><i>대화</i><span>' + esc(t) + '</span><button type="button" class="x" data-act="ref-x" data-i="' + i + '" aria-label="' + esc(t) + ' 빼기">×</button></span>';
      }).join("") +
      S.att.map(function (a, i) {
        var f = a.file || a.up;
        if (isImg(f)) {  // 사진은 작은 그림으로(보내기 전에는 이 기기 파일을 바로 보여 준다)
          if (a.file && !a.url) a.url = URL.createObjectURL(a.file);
          return '<span class="att-im"><button type="button" class="th-b" data-act="img-att" data-i="' + i + '" aria-label="' + esc(f.name) + ' 크게 보기" title="' + esc(f.name + " · " + size(f.size)) + '">' +
            '<img alt="' + esc(f.name) + '"' + (a.url ? ' src="' + esc(a.url) + '"' : ' data-path="' + esc(f.path || "") + '"') + "></button>" +
            '<button type="button" class="x" data-act="att-x" data-i="' + i + '" aria-label="' + esc(f.name) + ' 빼기">×</button></span>';
        }
        return '<span class="fchip"><span>' + esc(f.name) + "</span><i>" + esc(size(f.size)) + '</i><button type="button" class="x" data-act="att-x" data-i="' + i + '" aria-label="' + esc(f.name) + ' 빼기">×</button></span>';
      }).join("");
    watchImgs(el);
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
      freshIfNeeded();
      if (pending()) startPoll(); else if (queued()) watchQueue();
    } catch (e) {
      if (S.cur === id && $("msgs")) $("msgs").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }

  function highlight() {
    var q = S.hl.toLowerCase().trim(), ws = words(q);
    S.hl = "";
    var msgs = (S.conv && S.conv.messages) || [];
    var has = function (s) { return function (m) { return String(m.text || "").toLowerCase().indexOf(s) >= 0; }; };
    var i = msgs.findIndex(has(q));
    for (var k = 0; i < 0 && k < ws.length; k++) i = msgs.findIndex(has(ws[k]));
    var el = i >= 0 && document.querySelector('.msg[data-i="' + i + '"]');
    if (!el) return;
    el.classList.add("hit");
    el.scrollIntoView({ block: "center" });
    setTimeout(function () { el.classList.remove("hit"); }, 2600);
  }

  // 다시 받기 전의 답(질문의 prev 에 남아 있다): 그 질문 바로 다음 답 아래에 '이전 답 n개'로 보여 준다
  function prevCount(i) {
    var msgs = (S.conv && S.conv.messages) || [], u = msgs[i - 1];
    return u && u.role === "user" && Array.isArray(u.prev) ? u.prev.length : 0;
  }
  function showPrev(ui) {
    var u = ((S.conv && S.conv.messages) || [])[ui], list = u && Array.isArray(u.prev) ? u.prev : [];
    if (!list.length) return;
    var html = list.map(function (a, k) {
      var parts = [modelName(a.model)];
      if (effortName(a.effort)) parts.push(effortName(a.effort));
      if (a.at) parts.push(when(a.at));
      return '<section class="pv"><div class="msg-meta">' + (a.stopped ? '<span class="tag">멈춤</span>' : "") + "<span>" + esc(parts.filter(Boolean).join(" · ")) + "</span>" +
        '<button type="button" class="link" data-act="prev-copy" data-i="' + ui + '" data-k="' + k + '">전체 복사</button></div>' +
        '<div class="ai-body">' + md(a.text, false, true) + "</div>" + fileChips(a.files) + "</section>";
    }).reverse().join("");
    var m = openModal("이전 답", html, null, "wide");
    watchImgs(m.el);
  }
  // 과정 보기: 답을 쓰는 동안 Claude 가 한 일의 차례(답과 함께 저장된 steps: [종류, 내용, 시작한 지 몇 초, 횟수])
  function stepList(m) {
    return (m && Array.isArray(m.steps) ? m.steps : []).filter(function (x) { return Array.isArray(x) && STEPS[x[0]]; });
  }
  function clock(sec) { sec = Math.max(0, Math.round(Number(sec) || 0)); return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }
  function showSteps(i) {
    var m = ((S.conv && S.conv.messages) || [])[i], list = stepList(m);
    if (!list.length) return;
    var st = m.stats || {}, total = list.reduce(function (n, x) { return n + (Number(x[3]) || 1); }, 0);
    var head = [total + "단계"];
    if (st.secs) head.push(dur(st.secs));
    if (st.think) head.push("생각 " + dur(st.think));
    var html = '<p class="stp-sum">' + esc(head.join(" · ")) + '</p><ol class="stp">' + list.map(function (x) {
      var n = Number(x[3]) || 1;
      return '<li><span class="stp-t">' + clock(x[2]) + '</span><span class="stp-k">' + esc(STEPS[x[0]]) + "</span>" +
        (x[1] ? '<span class="stp-d">' + esc(x[1]) + "</span>" : "") + (n > 1 ? '<span class="stp-n">' + n + "번</span>" : "") + "</li>";
    }).join("") + "</ol>";
    openModal("과정", html);
  }
  function aiMeta(m, i, last) {
    var parts = [modelName(m.model)];
    if (effortName(m.effort)) parts.push(effortName(m.effort));
    var st = m.stats;
    if (st && st.secs) parts.push(dur(st.secs) + (st.think ? " (생각 " + dur(st.think) + ")" : ""));
    if (st && st.web) parts.push("웹 " + st.web + "번");
    parts.push(when(m.at));
    // hv: 마우스를 올리거나(휴대폰은 누르면) 보이는 줄. 마지막 답은 늘 보인다
    return '<div class="msg-meta hv">' + (m.stopped ? '<span class="tag">멈춤</span>' : "") + "<span>" + esc(parts.filter(Boolean).join(" · ")) + "</span>" +
      '<button type="button" class="link" data-act="copy-all" data-i="' + i + '">전체 복사</button>' +
      (m.at ? '<button type="button" class="link" data-act="fork" data-i="' + i + '">여기서 갈래</button>' : "") +
      (last && !pending() ? '<button type="button" class="link" data-act="regen">다시 받기</button>' : "") +
      (stepList(m).length ? '<button type="button" class="link" data-act="steps" data-i="' + i + '">과정 보기</button>' : "") +
      (prevCount(i) ? '<button type="button" class="link" data-act="prev" data-i="' + (i - 1) + '">이전 답 ' + prevCount(i) + "개</button>" : "") + "</div>";
  }
  // 보낸 질문에 붙은 부가 정보: 불러온 대화(위), 계획 먼저, 점검 종류, 말로 입력, 모의 면접, 예약(아래 작은 표시)
  function refChips(ids) {
    if (!ids || !ids.length) return "";
    return '<div class="files">' + ids.map(function (id) {
      var c = S.convs.find(function (x) { return x.id === id; });
      return '<a class="fchip ref" href="#c-' + esc(id) + '"><i>대화</i><span>' + esc(c ? c.title || "새 질문" : "지운 대화") + "</span></a>";
    }).join("") + "</div>";
  }
  function msgTags(m) {
    var t = [];
    if (m.plan) t.push("계획 먼저");
    if (m.grill) t.push("그릴미");
    if (m.task && TASKS[m.task.kind]) t.push(TASKS[m.task.kind]);
    if (m.iv) t.push("모의 면접");
    if (m.voice && m.voice.secs) t.push("말로 입력 " + dur(m.voice.secs));
    if (m.sched) t.push("예약");
    return t.map(function (x) { return '<span class="tag">' + esc(x) + "</span>"; }).join("");
  }
  // 답 아래: 모의 면접 평가, 기억, 예약, 새 탭에서 이어 가기
  function aiExtras(m) {
    var h = "";
    if (m.eval && typeof m.eval === "object") h += evalCard(m.eval);
    var mem = Array.isArray(m.memory) ? m.memory : [];
    var sc = Array.isArray(m.schedule) ? m.schedule : [];
    // 기억, 예약, 새 탭에서 이어 가기는 같은 작은 칩으로 한 줄에(넘치면 다음 줄로)
    var chips = "";
    if (mem.length) {
      var have = cqGet("mem");
      chips += mem.map(function (x) {
        // 이 기기에서 지웠거나, 답이 저장되고 한참 뒤에 받아 온 자료에 없으면 지운 것으로 본다
        var del = x.op === "del", gone = !del && !!x.id && (!!(S.memGone && S.memGone[x.id]) || (S.cqLoadedAt > Date.parse(m.at || 0) + 5000 && !have[x.id]));
        return '<span class="mx-c mem' + (gone || del ? " off" : "") + '"><span class="mx-t">🧠 ' + (del ? "기억에서 뺌: " : "기억함: ") + esc(x.text || "") + "</span>" +
          (del ? "" : gone ? '<span class="mx-s">지움</span>' : '<button type="button" class="mx-x" data-act="mem-forget" data-id="' + esc(x.id || "") + '">지우기</button>') + "</span>";
      }).join("");
    }
    chips += sc.map(function (x) {
      return '<a class="mx-c" href="#sched"><span class="mx-t">⏰ 예약함: ' + esc(x.title || "") + (x.when ? " · " + esc(x.when) : "") + "</span></a>";
    }).join("");
    if (m.suggest_new) chips += '<button type="button" class="mx-c go" data-act="cont-new"><span class="mx-t">새 탭에서 이어 가기</span></button>';
    if (chips) h += '<div class="mx">' + chips + "</div>";
    return h;
  }
  // 이어서 물어보기: 답을 읽고 더 깊이, 또는 다른 쪽으로 물어볼 질문. 누르면 그대로 보낸다. 지난 답의 것은 접어 둔다
  function nextHtml(m, i, msgs) {
    var qs = (Array.isArray(m.next) ? m.next : []).filter(Boolean).slice(0, 3);
    if (!qs.length) return "";
    var asked = msgs.slice(i + 1).concat((S.conv && S.conv.queue) || []).map(function (x) { return x.role === "assistant" ? "" : String(x.text || "").trim(); });
    var h = qs.map(function (q, k) {
      return '<button type="button" class="nq-b' + (asked.indexOf(q.trim()) >= 0 ? " done" : "") + '" data-act="nq" data-t="' + esc(q) + '"><b>Q' + (k + 1) + "</b><span>" + esc(q) + "</span></button>";
    }).join("");
    return i === msgs.length - 1 ? '<div class="nq"><p class="nq-h">이어서 물어보기</p>' + h + "</div>" : '<details class="nq"><summary class="nq-h">이어서 물어보기</summary>' + h + "</details>";
  }
  function stars(n) { n = Math.max(0, Math.min(5, Math.round(Number(n) || 0))); return "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n); }
  function evalCard(e) {
    var info = [];
    if (e.secs) info.push(dur(e.secs));
    if (e.cpm) info.push("분당 " + num(Math.round(e.cpm)) + "자");
    var li = function (a) { return (Array.isArray(a) ? a : []).filter(Boolean).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join(""); };
    var good = li(e.good), fix = li(e.fix);
    return '<div class="evc"><div class="evc-h"><b>면접 평가</b>' + (e.type ? '<span class="tag">' + esc(e.type) + "</span>" : "") +
      '<span class="evc-s" aria-label="' + esc((Number(e.score) || 0) + "점") + '">' + stars(e.score) + " <i>" + esc(String(Number(e.score) || 0)) + "/5</i></span></div>" +
      (e.question ? '<p class="evc-q">' + esc(e.question) + "</p>" : "") + (info.length ? '<p class="evc-i">' + esc(info.join(" · ")) + "</p>" : "") +
      (good || fix ? '<div class="evc-g">' + (good ? "<div><b>잘한 점</b><ul>" + good + "</ul></div>" : "") + (fix ? "<div><b>고칠 점</b><ul>" + fix + "</ul></div>" : "") + "</div>" : "") + "</div>";
  }
  // 고른 답(선택 블록 단추): 그 답 바로 다음 질문
  function answerAfter(i, msgs) {
    for (var k = i + 1; k < msgs.length; k++) if (msgs[k].role === "user") return { text: msgs[k].text || "" };
    var q = (S.conv && S.conv.queue) || [];
    if (q.length) return { text: q[0].text || "" };
    var j = S.outbox.find(function (x) { return x.id === S.cur; });
    return j ? { text: j.text || "" } : null;
  }

  function renderMsgs(scroll) {
    var box = $("msgs");
    if (!box) return;
    postBar();
    var stick = scroll === true || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    S.blocks = [];
    var msgs = (S.conv && S.conv.messages) || [];
    var lastAi = -1;
    msgs.forEach(function (m, i) { if (m.role !== "user") lastAi = i; });
    if (lastAi !== msgs.length - 1) lastAi = -1;
    var sum = S.conv && S.conv.summary && typeof S.conv.summary.upto === "number" ? S.conv.summary.upto : -1;
    var html = msgs.map(function (m, i) {
      var after = i === sum && i < msgs.length - 1 ? '<div class="sumline" role="separator"><span>여기까지 요약됨</span></div>' : "";
      if (m.role === "user") {
        if (S.editing && S.editing === m.at) {
          return '<div class="msg me editing" data-i="' + i + '">' + fileChips(m.files) + '<textarea class="edit-t" id="edit-t" aria-label="질문 고치기">' + esc(S.editText) + "</textarea>" +
            '<div class="msg-meta"><span>' + (i < msgs.length - 1 ? "이 질문 뒤의 대화는 지워지고 답을 다시 받아요" : "답을 다시 받아요") + "</span>" +
            '<button type="button" class="chip sm" data-act="edit-x">취소</button><button type="button" class="btn sm" data-act="edit-go">다시 묻기</button></div></div>' + after;
        }
        return '<div class="msg me" data-i="' + i + '">' + refChips(m.refs) + fileChips(m.files) + (m.text ? '<div class="bub">' + esc(m.text) + "</div>" : "") +
          '<div class="msg-meta hv">' + msgTags(m) + "<span>" + (m.text ? esc(counts(m.text)) + " · " : "") + esc(when(m.at)) + (m.edited ? " · 고침" : "") + "</span>" +
          (m.text ? '<button type="button" class="link" data-act="copy-all" data-i="' + i + '">복사</button>' : "") +
          '<button type="button" class="link" data-act="edit" data-i="' + i + '">고치기</button>' +
          (m.text ? '<button type="button" class="link" data-act="to-prompt" data-i="' + i + '">자주 쓰는 부탁에 추가</button>' : "") + "</div></div>" + after;
      }
      var nx = answerAfter(i, msgs);
      S.mdCtx = { i: i, at: m.at || String(i), n: 0, chosen: nx ? nx.text : null, done: !!nx || pending() || i !== msgs.length - 1 };
      var body = md(m.text);
      S.mdCtx = null;
      return '<div class="msg ai' + (i === lastAi ? " last" : "") + '" data-i="' + i + '"><div class="ai-body">' + body + "</div>" + aiExtras(m) + fileChips(m.files) + aiMeta(m, i, i === lastAi) + nextHtml(m, i, msgs) + "</div>" + after;
    }).join("");
    var mt = S.meta || {};
    if (pending()) {
      html += '<div class="msg ai wait" id="pending"><div class="live-st"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="live-st">준비하는 중</span>' +
        '<span class="d" id="live-d"></span><b class="el" id="elapsed"></b><span class="sp"></span>' +
        '<button type="button" class="chip sm" data-act="retry" id="stale-retry" hidden>다시 시도</button></div>' +
        '<div class="ai-body live" id="live-body" hidden></div></div>';
    } else if (mt.status === "error" || mt.status === "pending") {
      html += '<div class="msg ai err' + (mt.limit ? " lim" : "") + '"><div class="ai-body"><span>' + esc(mt.status === "pending" ? "답을 받지 못했어요" : mt.limit ? limitText(mt) : mt.error || "답을 쓰지 못했어요") + '</span><button type="button" class="chip sm" data-act="retry">다시 시도</button></div></div>';
    } else if (S.meta && msgs.length && msgs[msgs.length - 1].role === "user" && !S.editing && !queued() && !S.outbox.some(function (j) { return j.id === S.cur; })) {
      // 글을 쓰기 전에 멈췄거나, 답 없는 질문에서 갈래를 만들면 마지막 질문에 답이 없다. 다시 받을 수 있게 한다
      html += '<div class="msg ai err none"><div class="ai-body"><span>답이 없어요</span><button type="button" class="chip sm" data-act="retry">다시 시도</button></div></div>';
    }
    html += ((S.conv && S.conv.queue) || []).map(function (x) {
      return '<div class="msg me q">' + refChips(x.refs) + fileChips(x.files) + (x.text ? '<div class="bub">' + esc(x.text) + "</div>" : "") +
        '<div class="msg-meta">' + msgTags(x) + '<span>기다리는 중</span><button type="button" class="link" data-act="q-now" data-id="' + esc(x.id) + '">지금 바로 질문하기</button>' +
        '<button type="button" class="link" data-act="q-edit" data-id="' + esc(x.id) + '">고치기</button>' +
        '<button type="button" class="link" data-act="q-x" data-id="' + esc(x.id) + '">취소</button></div></div>';
    }).join("");
    html += S.outbox.filter(function (j) { return j.id === S.cur; }).map(function (j) {
      var names = j.att.map(function (a) { return (a.file || a.up).name; });
      return '<div class="msg me q">' + refChips(j.refs) + (names.length ? '<div class="files">' + names.map(function (n) { return '<span class="fchip"><span>' + esc(n) + "</span></span>"; }).join("") + "</div>" : "") +
        (j.text ? '<div class="bub">' + esc(j.text) + "</div>" : "") + '<div class="msg-meta">' + msgTags(j) + "<span>" + esc(j.note || "보내는 중") + "</span></div></div>";
    }).join("");
    var gt = document.activeElement, gf = gt && gt.classList.contains("gq-t") && box.contains(gt) ? [gt.dataset.i, gt.selectionStart, gt.selectionEnd] : null;
    box.innerHTML = html;
    box.querySelectorAll(".gq-t").forEach(grow);
    if (gf && (gt = box.querySelector('.gq-t[data-i="' + gf[0] + '"]'))) { gt.focus({ preventScroll: true }); gt.setSelectionRange(gf[1], gf[2]); }
    if (S.tapI != null) { var tm = box.querySelector('.msg[data-i="' + S.tapI + '"]'); if (tm) tm.classList.add("tap"); else S.tapI = null; }
    watchImgs(box);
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
    if (S.rec) stopRec(false, true);  // 말하는 중에 보내면 지금까지 들은 데까지 보낸다
    var text = q.value.trim();
    var att = S.att.slice();
    if (!text && !att.length) return;
    // 대부분 말로 넣은 글이면 말한 시간과 글자 수를 같이 보낸다
    var nc = nonSpace(text), v = S.voice;
    var voice = v && nc && v.chars >= nc * 0.5 ? { secs: Math.round(v.secs), chars: Math.min(v.chars, nc) } : null;
    store(dkey(), null);
    q.value = "";
    grow(q);
    $("q-cnt").textContent = "";
    var extra = { text: text, att: att, refs: S.refs.slice(), plan: S.plan, grill: S.grill, voice: voice, fromInput: true };
    S.att = [];
    S.refs = [];
    S.plan = false;
    S.grill = false;
    S.voice = null;
    renderAtt();
    sendJob(extra);
  }
  // 보내기 공통: 입력칸에서 보낸 것과 단추(점검, 선택지, 공고 맞춰 보기 등)로 보낸 것. 단추로 보낼 때는 입력칸을 건드리지 않는다.
  function sendJob(o) {
    var isNew = !S.cur;
    var post = isNew && S.post ? S.post : null;
    var job = { id: S.cur || newId(), text: o.text || "", att: o.att || [], model: curModel(),
      effort: effortFor({ text: o.text, att: o.att, task: o.task, iv: o.iv, plan: o.plan, grill: o.grill, refs: o.refs, post: post, resume: o.resume }), note: "", isNew: isNew, folder: isNew ? S.newFolder : "",
      mkFolder: isNew && !S.newFolder ? S.mkFolder : "", post: post, resume: o.resume || null,
      refs: o.refs && o.refs.length ? o.refs : null, plan: !!o.plan, grill: !!o.grill, task: o.task || null, voice: o.voice || null, iv: o.iv || null, fromInput: !!o.fromInput };
    if (isNew) {  // 새 대화는 번호를 여기서 정하고 화면은 그대로 둔다
      S.cur = job.id;
      S.conv = { id: job.id, messages: [] };
      S.meta = null;
      S.post = null;
      S.mkFolder = "";
      history.replaceState(null, "", "#c-" + job.id);
    }
    S.outbox.push(job);
    renderMsgs(true);
    S.sendChain = S.sendChain.then(function () { return deliver(job); });
  }
  function nonSpace(t) { return Array.from(String(t || "")).filter(function (c) { return !/\s/.test(c); }).length; }

  async function deliver(job) {
    function note(t) { job.note = t; if (S.cur === job.id) renderMsgs(); }
    function done() { S.outbox = S.outbox.filter(function (j) { return j !== job; }); }
    try {
      var files = [];
      for (var i = 0; i < job.att.length; i++) {
        if (!job.att[i].up) {
          note("파일 올리는 중 " + (i + 1) + "/" + job.att.length);
          job.att[i] = { up: await upload("uploads/" + job.id, job.att[i].file), url: job.att[i].url, file: job.att[i].file };
        }
        files.push(job.att[i].up);
      }
      if (job.att.length) note("보내는 중");
      if (S.cqLoaded && job.isNew && job.post && !job.post.id && job.post.cid && !cqGet("favco")[job.post.cid]) {   // 회사만 붙은 대화는 관심 회사에 이어 둔다
        var fnow = new Date().toISOString();
        cqSet("favco", job.post.cid, { at: fnow, u: fnow, name: job.post.company });
      }
      if (job.mkFolder && !job.folder) {   // 회사 폴더는 질문을 실제로 보낼 때 만든다(누르기만 하고 나가면 빈 폴더가 남지 않게)
        job.folder = await makeFolder(job.mkFolder);
        if (S.cur === job.id) S.newFolder = job.folder;
      }
      var isNew = !S.convs.some(function (c) { return c.id === job.id; });
      var body = { id: job.id, isNew: isNew, text: job.text, model: job.model, effort: job.effort, files: files, folder: isNew ? job.folder : undefined };
      ["refs", "task", "voice", "iv", "post", "resume"].forEach(function (k) { if (job[k]) body[k] = job[k]; });
      if (job.plan) body.plan = true;
      if (job.grill) body.grill = true;
      var r = await api("POST", "/ask", body);
      done();
      job.att.forEach(function (a) { if (a.url) { URL.revokeObjectURL(a.url); a.url = ""; } });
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
      // 서버에 질문이 이미 들어갔으면(실행 시작 실패 등) 입력칸에 되돌리지 않고 서버 상태를 보여 준다
      if (e.code === "dispatch" || e.status >= 500) {
        try {
          var rc = await api("GET", "/conv/" + job.id), lm = rc.conv.messages[rc.conv.messages.length - 1];
          if (lm && lm.role === "user" && lm.text === job.text) {
            upsertMeta(rc.meta);
            renderList();
            if (S.cur === job.id) { S.conv = rc.conv; S.meta = rc.meta; headState(); renderMsgs(true); hint(); }
            return;
          }
        } catch (x) {}
      }
      var q = $("q");
      if (S.cur !== job.id) {
        // 다른 화면으로 간 뒤에 실패했으면 못 보낸 글을 그 대화(만들어지지 못한 새 대화면 새 질문)의 입력칸에 남겨 둔다
        if (job.text && !job.task) {
          var made = S.convs.some(function (c) { return c.id === job.id; }), dk = "chat-draft-" + (made ? job.id : "new");
          if (q && S.view === "conv" && dkey() === dk) { q.value = job.text + (q.value ? "\n" + q.value : ""); q.dispatchEvent(new Event("input")); }
          else store(dk, job.text + (store(dk) ? "\n" + store(dk) : ""));
        }
        return;
      }
      if (q && !job.task) {  // 못 보낸 글과 파일을 입력칸에 되돌린다
        q.value = job.text + (q.value ? "\n" + q.value : "");
        q.dispatchEvent(new Event("input"));
        S.att = job.att.concat(S.att).slice(0, MAX_FILES);
        (job.refs || []).forEach(function (id) { if (S.refs.indexOf(id) < 0 && S.refs.length < MAX_REFS) S.refs.push(id); });
        if (job.plan) S.plan = true;
        if (job.grill) S.grill = true;
        renderAtt();
      }
      if (!S.meta && !S.outbox.some(function (j) { return j.id === job.id; })) {  // 만들어지지 못한 새 대화
        S.cur = "";
        S.conv = null;
        // 올려 둔 파일은 그 대화 번호 아래에 있어서 새 번호로는 못 쓴다. 다시 올리게 한다
        S.att = S.att.map(function (a) { return a.file ? { file: a.file, url: a.url } : a; });
        renderAtt();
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
    var eid = S.cur;
    try {
      var r = await api("POST", "/conv/" + eid + "/edit", { at: m.at, text: text, model: curModel(), effort: effortFor({ text: text, att: m.files, task: m.task, iv: m.iv, post: m.post, resume: m.resume, plan: m.plan, grill: m.grill, refs: m.refs }) });
      if (S.cur !== eid) { upsertMeta(r.meta); renderList(); return; }
      S.editing = "";
      apply(r, true);
    } catch (e) { toast(e.message); }
  }

  // 서버가 돌려준 대화 상태를 화면에 반영하고, 답을 쓰는 중이면 지켜보기 시작한다
  // answer.py 가 기억, 예약, 면접 기록을 서버에 바로 쓰므로 그런 답이 오면 내 자료를 다시 받아 온다
  function freshIfNeeded() {
    var ms = (S.conv && S.conv.messages) || [], m = ms[ms.length - 1];
    if (m && m.role !== "user" && (m.memory || m.schedule || m.eval) && !(S.cqLoadedAt > Date.parse(m.at || 0) + 5000)) cqFresh();
  }
  function apply(r, fresh) {
    if (r.conv) S.conv = r.conv;
    if (r.meta) { S.meta = r.meta; upsertMeta(r.meta); }
    if (fresh) { S.live = null; S.stopping = false; }
    renderMsgs(fresh ? true : undefined);
    renderList();
    hint();
    freshIfNeeded();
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
  // 실행기 소식이 끊겼는지: 오던 소식이 멎었거나, 시작한 지 한참인데 소식이 한 번도 없거나
  function runDead() {
    if (!S.meta || !S.meta.pendingSince) return false;
    var ms = Date.now() - Date.parse(S.meta.pendingSince), lv = S.live;
    return ms > STALE_MS || (lv && lv.beat ? Date.now() - lv.beat > DEAD_MS : ms > DEAD_MS + 30000);
  }
  // 쓰고 있는 글 읽기. 읽은 자리를 본문에 실어 주소를 늘 같게 한다(주소가 바뀌면 브라우저가 읽을 때마다 사전 확인 요청을 한 번씩 더 보낸다).
  // 예전 서버(404, 405)면 이 창에서는 주소에 싣는 예전 방식으로 읽는다.
  async function readLive(id, lv) {
    if (!S.liveOld) {
      try { return await api("POST", "/live/" + id + "/read", { run: lv.run, m: lv.m, n: lv.text.length }); }
      catch (e) { if (e.status !== 404 && e.status !== 405) throw e; S.liveOld = true; }
    }
    return api("GET", "/live/" + id + "?run=" + encodeURIComponent(lv.run) + "&m=" + lv.m + "&n=" + lv.text.length);
  }
  async function pollLive() {
    var id = S.cur, lv = S.live;
    if (!id || !lv || !pending()) return;
    var wait = 1100;
    try {
      var r = await readLive(id, lv);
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
    if (runDead()) wait = Math.max(wait, 6000);  // 소식이 끊긴 실행은 천천히 본다
    if (S.cur === id && S.live === lv && !lv.done) { clearTimeout(S.liveT); S.liveT = setTimeout(pollLive, wait); }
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
      if (changed) {
        if (pending() && !S.stopping) arrived(r.meta.status === "error");   // 쓰던 답이 끝났다(다음 대기 질문이 이어서 시작된 때도)
        apply(r, true);
        return;
      }
      S.meta = r.meta;
      upsertMeta(r.meta);
      if (queueChanged) { S.conv = r.conv; renderMsgs(); }
      if (pending()) {
        var w = runDead() ? 10000 : 5000;
        // 답은 다 썼는데 저장이 늦으면 간격을 늘려 가며 본다
        if (S.live && S.live.done) { S.live.tries = (S.live.tries || 0) + 1; w = Math.min(15000, 1000 + 500 * S.live.tries); }
        clearTimeout(S.convT);
        S.convT = setTimeout(pollConv, w);
      } else if (queued()) watchQueue();
      else { stopPoll(); renderMsgs(); renderList(); }
    } catch (e) {
      if (S.cur !== id || e.code === "auth") return;
      if (e.status === 404) { unlinkConv(id); stopPoll(); S.convs = S.convs.filter(function (c) { return c.id !== id; }); S.meta = null; renderList(); if ($("msgs")) $("msgs").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>"; return; }
      clearTimeout(S.convT);
      S.convT = setTimeout(pollConv, 8000);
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
    var rb = $("stale-retry");
    if (rb) rb.hidden = !runDead();
  }
  async function stopAnswer() {
    if (!pending() || S.stopping) return;
    S.stopping = true;
    paintLive();
    var sid = S.cur;
    async function call() {
      if (S.cur !== sid || !pending() || !S.stopping) return;
      try {
        var r = await api("POST", "/conv/" + sid + "/stop");
        if (S.cur !== sid) { upsertMeta(r.meta); renderList(); return; }
        if (!r.stopping) { apply(r, true); return; }
      } catch (e) {}
      if (S.cur !== sid) return;
      clearTimeout(S.stopT);
      S.stopT = setTimeout(call, 15000);
    }
    await call();
    clearTimeout(S.convT);
    if (pending()) S.convT = setTimeout(pollConv, 1500);
  }

  // ---------- 마크다운(제한된 형식만, 먼저 이스케이프) ----------
  // `코드` 안의 기호는 그대로 두고, 나머지에서 굵게, 기울임, 취소선, 링크를 바꾼다
  function inline(s) {
    return esc(s).split(/(`[^`]+`)/).map(function (seg, k) {
      if (k % 2) return "<code>" + seg.slice(1, -1) + "</code>";
      var out = seg.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      out = out.replace(/(^|[^*\\])\*([^\s*](?:[^*]*[^\s*])?)\*(?!\*)/g, "$1<em>$2</em>");
      out = out.replace(/~~([^~\s](?:[^~]*[^~\s])?)~~/g, "<del>$1</del>");
      out = out.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      out = out.replace(/(^|[\s(])(https:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
      return out;
    }).join("");
  }
  function isStart(l) {
    return /^\s*```/.test(l) || /^#{1,6}\s/.test(l) || /^\s*([-*•]|\d+[.)])\s+/.test(l) || /^\s*>/.test(l) || /^\s*\|.*\|\s*$/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);
  }
  // live: 쓰는 중인 글. 복사와 저장 버튼을 붙이지 않는다. plain: 인쇄용(단추 없음).
  function md(src, live, plain) {
    var lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    var out = [];
    var i = 0, m;
    if (live && !plain && lines.length && !/^\s*```/.test(lines[lines.length - 1])) {  // 쓰다 만 굵은 글씨 기호가 그대로 보이지 않게
      var t = lines[lines.length - 1].replace(/([^*])\*$/, "$1");
      if ((t.match(/\*\*/g) || []).length % 2) t = /\*\*$/.test(t) ? t.slice(0, -2) : t + "**";
      if ((t.match(/`/g) || []).length % 2) t = /`$/.test(t) ? t.slice(0, -1) : t + "`";
      if (/^\s*\|/.test(t) && !/\|\s*$/.test(t)) t = "";  // 쓰다 만 표 줄은 끝날 때까지 숨긴다(| 만 글처럼 보이지 않게)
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
          if (!live && !plain) {
            var ctx = S.mdCtx;
            var blk = { title: info, text: body, mi: ctx ? ctx.i : -1, key: ctx ? ctx.at + ":" + ctx.n++ : "x" + S.blocks.length };
            blk.orig = ctx ? findOriginal(body, ctx.i) : null;
            var k = S.blocks.push(blk) - 1;
            var dopen = !!(blk.orig && S.diff[blk.key] && S.diff[blk.key].open);
            acts = '<div class="blk-a"><button type="button" class="chip sm" data-act="copy-blk" data-k="' + k + '">복사</button>' +
              (blk.orig ? '<button type="button" class="chip sm' + (dopen ? " on" : "") + '" data-act="diff" data-k="' + k + '" aria-expanded="' + dopen + '">비교</button>' : "") +
              '<button type="button" class="chip sm dd" data-act="chk-menu" data-k="' + k + '" aria-haspopup="menu" aria-expanded="false">점검</button>' +
              '<button type="button" class="chip sm dd" data-act="save-menu" data-k="' + k + '" aria-haspopup="menu" aria-expanded="false">저장</button></div>' +
              (dopen ? '<div class="df" id="df-' + k + '">' + diffHtml(k) + "</div>" : "");
          }
          out.push('<div class="blk"><div class="blk-h"><b>' + esc(info) + "</b><span>" + esc(counts(body)) + '</span></div><div class="blk-t">' + esc(body) + "</div>" + acts + "</div>");
        } else if (/^선택(\s|$)/.test(info)) {
          out.push(pickHtml(body, live || plain));
        } else if (/^질문(\s|$)/.test(info)) {
          out.push(askHtml(body, live || plain));
        } else if (/^(면접평가|이어서)/.test(info)) {
          // 모의 면접 평가 원본(JSON)은 저장할 때 평가 카드로 바뀐다. 쓰는 중에도 보이지 않게 한다.
        } else {
          // 답 안의 상자: 그 상자만 복사하는 단추를 붙인다(쓰는 중에는 아직 다 안 쓴 글이라 붙이지 않는다)
          out.push('<div class="pre"><pre><code>' + esc(body) + "</code></pre>" +
            (live ? "" : '<div class="pre-a"><button type="button" class="chip sm" data-act="copy-pre">복사</button></div>') + "</div>");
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
        out.push("<blockquote>" + md(q.join("\n"), live, plain) + "</blockquote>");
        continue;
      }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        var items = [];
        while (i < lines.length) {
          var x = lines[i];
          var mm = x.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/);
          if (mm) { items.push({ ind: mm[1].replace(/\t/g, "  ").length, ol: /\d/.test(mm[2]), no: parseInt(mm[2], 10) || 1, text: mm[3] }); i++; continue; }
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
        // 설명 문단 뒤에 이어지는 번호 목록(3. …)이 다시 1번부터 시작하지 않게 한다
        html += "<" + tag + (it.ol && it.no > 1 ? ' start="' + it.no + '"' : "") + ">";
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
    main.innerHTML = '<div class="cv">' + tabHead("내 서류", "docs", '<a class="btn sm" href="#doc-new">서류 추가</a>') + '<div class="cv-scroll"><div class="dl" id="dl"><p class="cv-wait">불러오는 중</p></div></div></div>';
    try {
      var docs = await getDocs(true);
      if (location.hash !== "#docs") return;
      // 빈 자리 안내: 서류가 없으면 가운데에 크게, 있으면 목록 아래에 작게
      var guide = "<b>자기소개서와 이력서를 넣어 두세요</b><span>Claude에게 물어보면 여기 서류를 찾아보고 내 경험에 맞춰 답해요. 매번 붙여 넣지 않아도 돼요.</span>";
      $("dl").innerHTML = docs.length ? docs.map(function (d) {
        return '<a class="dcard" href="#doc-' + esc(d.id) + '"><span class="k">' + esc(d.kind) + "</span><b>" + esc(d.title) + "</b><span class=\"m\">" +
          esc(num(Array.from(d.text || "").length)) + "자 · " + esc(when(d.updated)) + (d.file ? " · 원본 " + esc(d.file.name) : "") + "</span></a>";
      }).join("") + '<p class="dl-guide">' + guide + "</p>" : '<div class="dl-empty">' + guide + '<a class="btn" href="#doc-new">서류 추가</a></div>';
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
    if (S.defGuide == null) main.innerHTML = '<div class="cv">' + tabHead("지침·설정", "settings") + '<div class="cv-scroll"><p class="cv-wait">불러오는 중</p></div></div>';
    var def = await defaultGuide();
    if (location.hash !== "#settings") return;
    var st = S.settings || {};
    main.innerHTML = '<div class="cv">' + tabHead("지침·설정", "settings") + '<div class="cv-scroll"><form class="de" id="st">' +
      '<textarea class="de-text tall" id="st-g" aria-label="지침">' + esc(st.guidelines || def) + "</textarea>" +
      '<div class="de-row"><label class="de-lab">기본 모델<select id="st-m">' + options(MODELS, st.model || "opus") + "</select></label>" +
      '<label class="de-lab">기본 사고 강도<select id="st-e">' + options(EFFORTS, st.effort || "xhigh") + "</select></label></div>" +
      '<div class="de-bar"><button type="button" class="chip sm" data-act="reset-guide">기본 지침으로</button><span class="sp"></span><button class="btn" type="submit" id="st-save">저장</button></div></form>' +
      '<details class="cq-pw" id="pw-box"><summary>비밀번호 바꾸기</summary><form class="de" id="pw" autocomplete="on">' +
      '<input class="sr" type="text" name="username" autocomplete="username" value="첨삭" tabindex="-1" aria-hidden="true">' +
      '<input class="de-in" type="password" id="pw-cur" autocomplete="current-password" placeholder="현재 비밀번호" aria-label="현재 비밀번호" required>' +
      '<input class="de-in" type="password" id="pw-new" autocomplete="new-password" inputmode="numeric" placeholder="새 비밀번호(숫자)" aria-label="새 비밀번호(숫자)" minlength="4" maxlength="64" required>' +
      '<input class="de-in" type="password" id="pw-new2" autocomplete="new-password" inputmode="numeric" placeholder="새 비밀번호 확인" aria-label="새 비밀번호 확인" required>' +
      '<div class="de-bar"><span class="de-msg" id="pw-msg" role="alert"></span><span class="sp"></span><button class="btn sm" type="submit" id="pw-go">바꾸기</button></div></form></details></div></div>';
    $("pw-box").addEventListener("toggle", function () { if (this.open) $("pw-cur").focus(); });
    $("pw").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var cur = $("pw-cur").value, nx = $("pw-new").value, nx2 = $("pw-new2").value, msg = $("pw-msg");
      msg.textContent = "";
      if (nx !== nx2) { msg.textContent = "새 비밀번호가 서로 달라요"; $("pw-new2").focus(); return; }
      if (!/^[0-9]+$/.test(nx)) { msg.textContent = "숫자만 쓸 수 있어요"; $("pw-new").focus(); return; }  // 잠금 화면이 숫자 자판이라서
      if (nx.length < 4) { msg.textContent = "4자 이상 넣어 주세요"; $("pw-new").focus(); return; }
      if (!window.CQ) { msg.textContent = "지금은 바꿀 수 없어요"; return; }
      $("pw-go").disabled = true;
      try {
        pwP = CQ.changePassword(cur, nx);
        await pwP;
        token = store("chat-token") || token;  // 새 열쇠로 이어서 쓴다
        pwTok = token; pwAt = Date.now();
        ["pw-cur", "pw-new", "pw-new2"].forEach(function (k) { $(k).value = ""; });
        if ($("pw-box")) $("pw-box").open = false;
        toast("비밀번호를 바꿨어요");
      } catch (e) {
        msg.textContent = e.message;
      } finally { pwP = null; if ($("pw-go")) $("pw-go").disabled = false; }
    });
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
      } catch (e) { toast(e.message); } finally { if ($("st-save")) $("st-save").disabled = false; }
    });
  }

  // ---------- 한국 시간 ----------
  function pad(n) { return String(n).padStart(2, "0"); }
  function kparts(ms) {
    var d = new Date(ms + KST);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
  function kdate(p) { return p.mo + "월 " + p.d + "일(" + DOWS[p.dow] + ")"; }
  function kampm(p) { return (p.h < 12 ? "오전 " : "오후 ") + (p.h % 12 || 12) + "시" + (p.mi ? " " + p.mi + "분" : ""); }
  function kwhen(iso) {
    var t = typeof iso === "number" ? iso : Date.parse(iso || "");
    if (isNaN(t)) return "";
    var p = kparts(t);
    return kdate(p) + " " + pad(p.h) + ":" + pad(p.mi);
  }
  function kday(add) { var p = kparts(Date.now() + (add || 0) * 86400000); return p.y + "-" + pad(p.mo) + "-" + pad(p.d); }
  // 사용량이 풀리는 때: 서버가 알려 준 시각, 모르면 다음 목요일 오전 11시(한국 시간)
  function nextThu() {
    var now = Date.now(), k = kparts(now);
    for (var i = 0; i < 8; i++) {
      var t = Date.UTC(k.y, k.mo - 1, k.d + i, 11, 0) - KST;
      if (t > now && new Date(t + KST).getUTCDay() === 4) return t;
    }
    return now;
  }
  function limitText(meta) {
    var t = Date.parse((meta && meta.retry_at) || "");
    if (isNaN(t)) t = nextThu();
    var p = kparts(t);
    return "사용량 한도에 걸렸어요. " + kdate(p) + " " + kampm(p) + " 이후에 다시 써 주세요";
  }
  // 예약 규칙을 말로: "매일 08:00", "매주 월·수 08:00", "12월 23일(수) 21:00 한 번"
  function ruleText(r) {
    if (!r) return "";
    if (r.type === "once") {
      var m = String(r.at || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
      if (!m) return "";
      var dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
      return +m[2] + "월 " + +m[3] + "일(" + DOWS[dow] + ") " + m[4] + ":" + m[5] + " 한 번";
    }
    if (r.type === "weekly") {
      var ds = (r.days || []).map(Number).sort(), k = ds.join(",");
      var s = k === "1,2,3,4,5" ? "평일" : k === "6,7" ? "주말" : ds.length === 7 ? "매일" : "매주 " + ds.map(function (d) { return DOWS[d % 7]; }).join("·");
      return s + " " + (r.time || "08:00");
    }
    return "매일 " + (r.time || "08:00");
  }
  // 다음 실행 시각(서버 worker.js 와 같은 계산)
  function nextRun(rule, from, last) {
    if (!rule) return null;
    if (rule.type === "once") {
      var t0 = Date.parse(rule.at + ":00+09:00");
      if (isNaN(t0) || last || t0 < from - 30 * 60 * 1000) return null;
      return t0;
    }
    var hm = String(rule.time || "08:00").split(":").map(Number), k = new Date(from + KST);
    for (var i = 0; i < 8; i++) {
      var t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + i, hm[0], hm[1]) - KST;
      if (t <= from) continue;
      var dow = new Date(t + KST).getUTCDay() || 7;
      if (rule.type === "weekly" && (rule.days || []).indexOf(dow) < 0) continue;
      return t;
    }
    return null;
  }
  // 첫 줄을 n자까지. 이모지 같은 글자가 반으로 잘리지 않게 한다(반쪽 글자가 제목에 남으면 저장한 자료가 깨진다)
  function firstLine(t, n) {
    var l = String(t || "").split("\n").map(function (x) { return x.trim(); }).find(Boolean) || "";
    if (l.length > n) l = l.slice(0, n).replace(/[\ud800-\udbff]$/, "");
    return l;
  }
  // 바이트: 채용 사이트 방식(한글 등 2, 영문·숫자·띄어쓰기 1, 줄바꿈 2)
  function bytes(t) { var n = 0; Array.from(String(t || "").replace(/\r/g, "")).forEach(function (c) { n += c === "\n" ? 2 : c.charCodeAt(0) < 128 ? 1 : 2; }); return n; }
  function nowIso() { return new Date().toISOString(); }

  // ---------- 내 자료(sync.js 의 CQ) ----------
  function cqGet(name) { try { return (window.CQ && window.CQ.get(name)) || {}; } catch (e) { return {}; } }
  function cqSet(name, id, v) {
    if (!window.CQ) { toast("저장하지 못했어요"); return false; }
    try { window.CQ.set(name, id, v); return true; } catch (e) { toast(e.message); return false; }
  }
  function cqId() { return window.CQ ? window.CQ.id() : newId(); }
  function cqFresh() { return window.CQ ? window.CQ.load(true).catch(function () {}) : Promise.resolve(); }
  // 예약이 새 결과를 냈는지 알아보는 표시(예약들의 마지막 결과 대화 번호)
  function schedSig() {
    var all = cqGet("sched");
    return Object.keys(all).map(function (id) { return (all[id] && all[id].conv_last) || ""; }).filter(Boolean).sort().join("|");
  }
  var cqErr = { text: "", at: 0 };
  if (window.CQ) window.CQ.on(function (type, name) {
    if (type === "load") { S.cqLoaded = true; S.cqLoadedAt = Date.now(); }
    if (type === "login") { token = store("chat-token") || token; return; }
    if (type === "auth") {
      // 비밀번호를 바꾸는 사이에 예전 열쇠로 나간 요청 때문이면 잠그지 않는다
      newerKey("").then(function (ok) { if (!ok && !$("cw").hidden) authFail(); });
      return;
    }
    if (type === "error") {  // 내 자료를 저장하지 못했을 때. 같은 말은 1분에 한 번만 알린다
      var text = String(name || "");
      if (!text || $("cw").hidden || (text === cqErr.text && Date.now() - cqErr.at < 60000)) return;
      cqErr = { text: text, at: Date.now() };
      toast(text);
      return;
    }
    if (type !== "change" && type !== "load") return;
    var all = type === "load";
    // 예약이 새 대화를 만들었으면 목록을 새로 받는다(열어 둔 창에도 결과가 보이게)
    if (all || name === "sched") {
      var sig = schedSig();
      if (S.schedSig != null && sig !== S.schedSig) { S.stateAt = 0; refreshState(true); }
      S.schedSig = sig;
    }
    if ($("cw").hidden) return;
    if ((all || name === "fav") && S.view === "conv") postBar();   // 공고 줄의 지원 단계, 이어서 하기 기록
    if ((all || name === "mem") && S.view === "memory" && !S.edit.memory) drawMemory();
    if ((all || name === "bank") && S.view === "bank") drawBank();
    if ((all || name === "sched") && S.view === "sched" && !S.edit.sched) drawSched();
    if ((all || name === "mem") && S.view === "conv" && ((S.conv && S.conv.messages) || []).some(function (m) { return m.memory && m.memory.length; })) renderMsgs();
  });

  // ---------- 작은 메뉴와 창 ----------
  var MENU = null;
  function closeMenu(back) {
    var m = MENU;
    if (!m) return;
    MENU = null;
    m.el.remove();
    document.removeEventListener("pointerdown", m.out, true);
    document.removeEventListener("keydown", m.key, true);
    window.removeEventListener("resize", m.shut);
    document.removeEventListener("scroll", m.scroll, true);
    if (m.anchor) {
      m.anchor.setAttribute("aria-expanded", "false");
      if (back && document.body.contains(m.anchor)) m.anchor.focus();
    }
    if (m.onClose) m.onClose();
  }
  // items: [{ label, run, sub, check, radio, stay, note, disabled, sep, head, cls }] 또는 그 목록을 만드는 함수.
  // head: 묶음 제목 줄, radio: 하나만 고르는 항목, stay: 눌러도 메뉴를 닫지 않고 다시 그린다, note: 오른쪽에 작게 보일 지금 값.
  // opt.html 을 주면 작은 입력 창(opt.bind(el, close)), opt.onClose 는 닫힐 때
  function openMenu(anchor, items, opt) {
    opt = opt || {};
    var again = MENU && MENU.anchor === anchor;
    closeMenu();
    if (again) return;
    var el = document.createElement("div");
    el.className = "cq-menu" + (opt.cls ? " " + opt.cls : "");
    el.setAttribute("role", opt.html ? "dialog" : "menu");
    if (opt.label) el.setAttribute("aria-label", opt.label);
    document.body.appendChild(el);
    var m = MENU = { el: el, anchor: anchor, onClose: opt.onClose };
    anchor.setAttribute("aria-expanded", "true");
    function place() {
      var r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
      var vw = document.documentElement.clientWidth, vh = window.innerHeight;
      var left = Math.max(8, Math.min(opt.right ? r.right - w : r.left, vw - w - 8));
      var top = r.bottom + 6;
      if (top + h > vh - 8 && r.top - h - 6 >= 8) top = r.top - h - 6;
      el.style.left = left + "px";
      el.style.top = Math.max(8, Math.min(top, vh - h - 8)) + "px";
    }
    // gen: 이 목록을 다시 만드는 함수(고른 표시가 바뀌면 다시 그린다), focus: 다시 그린 뒤 둘 자리
    function draw(list, stack, gen, focus) {
      el.innerHTML = (stack.length ? '<button type="button" class="cq-mi back" role="menuitem" data-mi="back"><span>‹ ' + esc(stack[stack.length - 1].title) + "</span></button><div class=\"cq-sep\" role=\"separator\"></div>" : "") +
        list.map(function (it, i) {
          if (it.sep) return '<div class="cq-sep" role="separator"></div>';
          if (it.head) return '<div class="cq-mh" role="presentation">' + esc(it.head) + "</div>";
          var chk = it.check != null;
          return '<button type="button" class="cq-mi' + (it.cls ? " " + it.cls : "") + '" role="' + (chk ? (it.radio ? "menuitemradio" : "menuitemcheckbox") : "menuitem") + '"' +
            (chk ? ' aria-checked="' + !!it.check + '"' : "") + (it.sub ? ' aria-haspopup="menu"' : "") + (it.disabled ? " disabled" : "") + ' data-mi="' + i + '"><span>' + esc(it.label) + "</span>" +
            (it.note ? '<i class="nt">' + esc(it.note) + "</i>" : "") +
            (it.sub ? '<i class="ar" aria-hidden="true">›</i>' : chk && it.check ? '<i class="ck" aria-hidden="true">✓</i>' : "") + "</button>";
        }).join("");
      el.onclick = function (ev) {
        var b = ev.target.closest("[data-mi]");
        if (!b || b.disabled) return;
        if (b.dataset.mi === "back") { var up = stack[stack.length - 1]; draw(up.gen ? up.gen() : up.list, stack.slice(0, -1), up.gen); return; }
        var it = list[+b.dataset.mi];
        if (it.sub) { var sg = typeof it.sub === "function" ? it.sub : null; draw(sg ? sg() : it.sub, stack.concat({ list: list, title: it.label, gen: gen }), sg); return; }
        if (it.stay) { if (it.run) it.run(anchor); draw(gen ? gen() : list, stack, gen, +b.dataset.mi); return; }
        // 초점을 메뉴를 연 단추로 돌려 두고 실행한다(창을 열면 닫을 때 그 단추로 돌아오게)
        closeMenu(true);
        if (it.run) it.run(anchor);
      };
      place();
      var f = (focus != null && el.querySelector('[data-mi="' + focus + '"]')) || el.querySelector(".cq-mi:not([disabled])");
      if (f) f.focus();
    }
    m.out = function (ev) { if (!el.contains(ev.target) && !anchor.contains(ev.target)) closeMenu(); };
    m.key = function (ev) {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); closeMenu(true); return; }
      if (opt.html || ["ArrowDown", "ArrowUp", "Home", "End"].indexOf(ev.key) < 0) return;
      var bs = Array.prototype.slice.call(el.querySelectorAll(".cq-mi:not([disabled])"));
      if (!bs.length) return;
      ev.preventDefault();
      var i = bs.indexOf(document.activeElement);
      i = ev.key === "Home" ? 0 : ev.key === "End" ? bs.length - 1 : ev.key === "ArrowDown" ? (i + 1) % bs.length : (i - 1 + bs.length) % bs.length;
      bs[i].focus();
    };
    m.shut = function () { closeMenu(); };
    m.scroll = function (ev) { if (!el.contains(ev.target) && document.body.contains(anchor)) place(); };
    document.addEventListener("pointerdown", m.out, true);
    document.addEventListener("keydown", m.key, true);
    window.addEventListener("resize", m.shut);
    document.addEventListener("scroll", m.scroll, true);
    if (opt.html) {
      el.innerHTML = opt.html;
      place();
      if (opt.bind) opt.bind(el, function () { closeMenu(true); });
      var f = el.querySelector("input, select, textarea, button");
      if (f) f.focus();
    } else if (typeof items === "function") draw(items(), [], items);
    else draw(items, []);
  }
  // 가운데 창. bind(md): md.el(내용), md.close(). [data-close] 를 누르면 닫힌다.
  function openModal(title, html, bind, cls) {
    closeMenu();
    var prev = document.activeElement;
    var ov = document.createElement("div");
    ov.className = "cq-ov";
    ov.innerHTML = '<div class="cq-box' + (cls ? " " + cls : "") + '" role="dialog" aria-modal="true" aria-labelledby="cq-mt-' + (S.mseq = (S.mseq || 0) + 1) + '">' +
      '<div class="cq-mhd"><strong id="cq-mt-' + S.mseq + '">' + esc(title) + '</strong><button type="button" class="cq-x" aria-label="닫기">×</button></div><div class="cq-mb">' + html + "</div></div>";
    document.body.appendChild(ov);
    document.documentElement.classList.add("cq-lock");
    var box = ov.firstChild;
    function top() { var all = document.querySelectorAll(".cq-ov"); return all[all.length - 1] === ov; }
    function close() {
      if (!ov.parentNode) return;
      ov.remove();
      document.removeEventListener("keydown", key, true);
      if (!document.querySelector(".cq-ov")) document.documentElement.classList.remove("cq-lock");
      if (prev && prev.focus && document.body.contains(prev)) prev.focus();
    }
    function key(ev) {
      if (MENU || !top()) return;
      if (ev.key === "Escape") { ev.preventDefault(); close(); return; }
      if (ev.key !== "Tab") return;
      var fs = Array.prototype.filter.call(box.querySelectorAll("button, input, select, textarea, a[href]"), function (e) { return !e.disabled && !e.hidden && e.offsetParent !== null; });
      if (!fs.length) return;
      var i = fs.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); fs[fs.length - 1].focus(); }
      else if (!ev.shiftKey && i === fs.length - 1) { ev.preventDefault(); fs[0].focus(); }
    }
    document.addEventListener("keydown", key, true);
    ov.addEventListener("mousedown", function (ev) { if (ev.target === ov) close(); });
    box.querySelector(".cq-x").addEventListener("click", close);
    box.addEventListener("click", function (ev) { if (ev.target.closest("[data-close]")) close(); });
    var md = { el: box.querySelector(".cq-mb"), box: box, close: close };
    if (bind) bind(md);
    var f = box.querySelector("[autofocus]") || box.querySelector(".cq-mb input:not([type=checkbox]), .cq-mb textarea, .cq-mb select");
    (f || box.querySelector(".cq-x")).focus();
    return md;
  }

  // ---------- + 메뉴(prefs._menu) ----------
  // 저장해 둔 메뉴: 기능은 켜고 끄기만, 차례는 자주 쓰는 부탁에만 쓴다(+ 메뉴의 줄 차례는 정해져 있다)
  function menuItems() {
    var m = cqGet("prefs")._menu, seen = {};
    var saved = m && Array.isArray(m.items), src = saved ? m.items : DEF_MENU;
    // 메뉴를 묶기 전(v 없음)에 저장한 것은 그때 꺼 둔 기능 표시를 쓰지 않는다. 그때는 메뉴에 안 넣은 기능이 모두 꺼짐으로 저장됐다
    if (saved && m.v !== 2) src = src.map(function (it) { return it && it.type === "feature" ? { type: "feature", key: it.key } : it; });
    return src.filter(function (it) {
      if (!it || typeof it !== "object") return false;
      if (it.type === "prompt") return !!it.id && typeof it.text === "string";
      if (it.type === "feature" && FEATS[it.key] && !seen[it.key]) { seen[it.key] = 1; return true; }
      return false;
    }).map(function (it) { return JSON.parse(JSON.stringify(it)); });
  }
  // 편집 화면용: 기능을 정해진 차례로 먼저, 부탁을 그 뒤에. 저장된 메뉴에 없는 기능은 켠 채로 붙인다
  function allMenu() {
    var items = menuItems();
    return FEAT_KEYS.map(function (k) {
      return items.find(function (x) { return x.type === "feature" && x.key === k; }) || { type: "feature", key: k };
    }).concat(items.filter(function (x) { return x.type === "prompt"; }));
  }
  function putMenu(items) {
    cqSet("prefs", "_menu", { v: 2, items: items.map(function (it) {
      var o = it.type === "prompt" ? { type: "prompt", id: it.id, label: it.label, text: it.text } : { type: "feature", key: it.key };
      if (it.hidden) o.hidden = true;
      return o;
    }), u: nowIso() });
  }
  function promptName(p) { return p.label || firstLine(p.text, 20) || "부탁"; }
  // + 메뉴: 파일 첨부, 대화 불러오기, 답하는 방식 ›, 점검 ›, 자주 쓰는 부탁 ›, 편집. 이력서 만들기는 옆 목록 아래 단추에 있다
  function plusMenu(anchor) {
    openMenu(anchor, function () {
      var list = [], off = {};
      allMenu().forEach(function (it) { if (it.type === "feature" && it.hidden) off[it.key] = 1; });
      function feat(k) { return off[k] ? null : featItem(k, anchor); }
      function group(label, keys, note) {
        if (keys.some(function (k) { return !off[k]; })) list.push({ label: label, note: note || "", sub: function () { return keys.map(feat).filter(Boolean); } });
      }
      // 휴대폰에서는 입력칸 아래 모델 단추를 숨기고 여기서 고른다
      if (phone()) list.push({ label: "모델", note: pickLabel(), sub: function () { return pickItems().slice(1); } }, { sep: true });  // 위 ‹ 모델 과 겹치는 첫 제목 줄은 뺀다
      ["file", "refs"].forEach(function (k) { var x = feat(k); if (x) list.push(x); });
      group("답하는 방식", ["plan", "grill"], S.plan ? "계획 먼저" : S.grill ? "그릴미" : "");
      group("점검", ["review", "check", "follow", "match", "fit"]);
      var pr = feat("prompts");
      if (pr) list.push(pr);
      list.push({ sep: true }, { label: "편집", cls: "ed", run: editMenu });
      return list;
    }, { label: "더 보기" });
  }
  // ---------- 모델과 사고 강도: 입력칸 아래 단추 하나(휴대폰은 + 메뉴) ----------
  function phone() { return !!(window.matchMedia && window.matchMedia("(max-width: 640px)").matches); }
  function curModel() { return store("chat-model") || S.settings.model || "opus"; }
  // 사고 강도 "자동": 첨삭, 이력서처럼 글을 만드는 일은 설정의 사고 강도(처음 값 매우 높음), 그 밖의 질문은 높음까지만 쓴다
  function curEffort() { return store("chat-effort") || "auto"; }
  var HEAVY = /첨삭|자기\s*소개서|자소서|이력서|경력\s*기술서|지원\s*동기|입사\s*후|포부|문항|고쳐|다듬|줄여|늘려|글자\s*수|맞춰|평가|검토|점검|써\s*줘|작성|초안|답변/;
  function effortFor(o) {
    var e = curEffort();
    if (e !== "auto") return e;
    var keys = EFFORTS.map(function (x) { return x[0]; });
    var top = keys.indexOf(S.settings.effort) >= 0 ? S.settings.effort : "xhigh";
    var light = keys[Math.min(keys.indexOf(top), keys.indexOf("high"))];
    o = o || {};
    var t = String(o.text || "");
    if (o.task || o.iv || o.post || o.resume || o.plan || o.grill || (o.att && o.att.length) || (o.refs && o.refs.length) || t.length >= 300 || HEAVY.test(t)) return top;
    // 글을 만들던 대화에서 이어지는 짧은 말("두 번째 문단만 다시")도 같은 강도로 쓴다
    var us = ((S.conv && S.conv.messages) || []).filter(function (m) { return m.role === "user"; });
    if (convPost() || us.slice(-2).some(function (m) { return m.effort === top; })) return top;
    return light;
  }
  function msgEffort(m) { m = m || {}; return effortFor({ text: m.text, att: m.files, task: m.task, iv: m.iv, post: m.post, resume: m.resume, plan: m.plan, grill: m.grill, refs: m.refs }); }
  function pickLabel() {
    var m = MODELS.find(function (x) { return x[0] === curModel(); });
    return (m ? m[1] : modelName(curModel())) + " · " + (curEffort() === "auto" ? "자동" : effortName(curEffort()) || curEffort());
  }
  function paintPick() { var b = $("q-pick-t"); if (b) b.textContent = pickLabel(); }
  // 고르면 메뉴를 닫지 않고 고른 표시만 옮긴다(모델과 사고 강도를 이어서 고를 수 있게)
  function pickItems() {
    return [{ head: "모델" }].concat(MODELS.map(function (o) {
      return { label: o[1], radio: true, stay: true, check: curModel() === o[0], run: function () { store("chat-model", o[0]); paintPick(); } };
    }), { sep: true }, { head: "사고 강도" }, { label: "자동", radio: true, stay: true, check: curEffort() === "auto", run: function () { store("chat-effort", null); paintPick(); } }, EFFORTS.map(function (o) {
      return { label: o[1], radio: true, stay: true, check: curEffort() === o[0], run: function () { store("chat-effort", o[0]); paintPick(); } };
    }));
  }
  function featItem(k, anchor) {
    var label = FEATS[k];
    if (k === "file") return { label: label, run: function () { var f = $("q-file"); if (f) f.click(); } };
    if (k === "refs") return { label: label, run: openRefs };
    if (k === "plan") return { label: label, check: S.plan, run: function () { S.plan = !S.plan; if (S.plan) S.grill = false; renderAtt(); if ($("q")) $("q").focus(); } };
    if (k === "grill") return { label: label, check: S.grill, run: function () { S.grill = !S.grill; if (S.grill) S.plan = false; renderAtt(); if ($("q")) $("q").focus(); } };
    if (k === "prompts") return { label: label, sub: function () {
      return menuItems().filter(function (x) { return x.type === "prompt"; }).map(function (p) { return { label: promptName(p), run: function () { fillPrompt(p.text); } }; })
        .concat({ sep: true }, { label: "+ 부탁 추가", run: function () { promptForm({}); } });
    } };
    if (TASK_SAY[k]) return { label: label, run: function () { inputTask(k); } };
    if (k === "fit") return { label: label, run: function () { fitAsk(anchor, null); } };
    return null;
  }
  // 자주 쓰는 부탁은 입력칸만 채운다(보내지 않는다). 입력칸에 글이 있으면 그 앞에 넣는다.
  function fillPrompt(t) {
    var q = $("q");
    if (!q) return;
    var cur = q.value;
    q.value = cur.trim() ? t + (/\s$/.test(t) ? "" : "\n\n") + cur : t;
    q.dispatchEvent(new Event("input"));
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  }
  // 부탁 넣기, 고치기. p.id 가 있으면 고치기
  function promptForm(p, done) {
    openModal(p.id ? "부탁 고치기" : "자주 쓰는 부탁", '<form class="cq-form" id="pf">' +
      '<label class="cq-lab">이름<input class="de-in" id="pf-l" maxlength="30" value="' + esc(p.label || "") + '" required></label>' +
      '<label class="cq-lab">내용<textarea class="cq-ta" id="pf-t" rows="6" maxlength="4000" required>' + esc(p.text || "") + "</textarea></label>" +
      '<div class="cq-foot"><span class="sp"></span><button type="button" class="chip sm" data-close>취소</button><button class="btn sm" type="submit">저장</button></div></form>', function (md) {
      md.el.querySelector("form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var label = md.el.querySelector("#pf-l").value.replace(/\s+/g, " ").trim().slice(0, 30);
        var text = md.el.querySelector("#pf-t").value.replace(/\r\n/g, "\n").slice(0, 4000);
        if (!label || !text.trim()) return;
        var items = allMenu(), i = p.id ? items.findIndex(function (x) { return x.type === "prompt" && x.id === p.id; }) : -1;
        if (i >= 0) { items[i].label = label; items[i].text = text; }
        else items.push({ type: "prompt", id: "p" + cqId(), label: label, text: text });
        putMenu(items);
        md.close();
        toast(i >= 0 ? "고쳤어요" : "자주 쓰는 부탁에 넣었어요");
        if (done) done();
      });
    });
  }
  // 메뉴 편집: 켜고 끄기, 순서(끌기, ↑↓), 부탁 넣기·고치기·지우기. 바꿀 때마다 바로 저장한다.
  function editMenu() {
    openModal("메뉴 편집", '<div class="me-list" id="me-list"></div><div class="cq-foot"><button type="button" class="chip sm" data-me="add">+ 부탁 추가</button><span class="sp"></span><button type="button" class="btn sm" data-close>닫기</button></div>', function (md) {
      var L = md.el.querySelector("#me-list"), items = allMenu(), from = -1;
      function name(it) { return it.type === "prompt" ? promptName(it) : FEATS[it.key]; }
      function draw(focus) {
        L.innerHTML = items.map(function (it, i) {
          var n = esc(name(it));
          var pr = it.type === "prompt";
          return '<div class="me-row' + (it.hidden ? " off" : "") + (pr ? "" : " fx") + '"' + (pr ? ' draggable="true"' : "") + ' data-i="' + i + '"><span class="me-grip" aria-hidden="true"></span>' +
            '<label class="me-on"><input type="checkbox" data-me="on" data-i="' + i + '"' + (it.hidden ? "" : " checked") + "><span>" + n + "</span></label>" +
            (it.type === "prompt" ? '<span class="tag">부탁</span><button type="button" class="link" data-me="edit" data-i="' + i + '">고치기</button><button type="button" class="link" data-me="del" data-i="' + i + '">삭제</button>' : "") +
            (pr ? '<button type="button" class="me-b" data-me="up" data-i="' + i + '" aria-label="' + n + ' 위로"' + (i && items[i - 1].type === "prompt" ? "" : " disabled") + ">↑</button>" +
            '<button type="button" class="me-b" data-me="down" data-i="' + i + '" aria-label="' + n + ' 아래로"' + (i < items.length - 1 ? "" : " disabled") + ">↓</button>" : "") + "</div>";
        }).join("");
        if (focus) { var f = L.querySelector(focus); if (f && !f.disabled) f.focus(); }
      }
      function move(a, b) {
        if (b < 0 || b >= items.length || a === b || items[a].type !== "prompt" || items[b].type !== "prompt") return;
        var x = items.splice(a, 1)[0];
        items.splice(b, 0, x);
        putMenu(items);
      }
      md.el.addEventListener("click", function (ev) {
        var b = ev.target.closest("[data-me]");
        if (!b || b.dataset.me === "on") return;
        var i = +b.dataset.i, k = b.dataset.me;
        if (k === "up" || k === "down") { var to = k === "up" ? i - 1 : i + 1; move(i, to); draw('[data-me="' + k + '"][data-i="' + to + '"]'); return; }
        if (k === "del") {
          if (!window.confirm("'" + name(items[i]) + "' 부탁을 지울까요?")) return;
          items.splice(i, 1); putMenu(items); draw(); return;
        }
        if (k === "edit") { promptForm(items[i], function () { items = allMenu(); draw(); }); return; }
        if (k === "add") { promptForm({}, function () { items = allMenu(); draw(); }); }
      });
      L.addEventListener("change", function (ev) {
        var x = ev.target;
        if (x.dataset.me !== "on") return;
        items[+x.dataset.i].hidden = !x.checked;
        putMenu(items);
        x.closest(".me-row").classList.toggle("off", !x.checked);
      });
      L.addEventListener("dragstart", function (ev) {
        var r = ev.target.closest && ev.target.closest(".me-row");
        if (!r) return;
        from = +r.dataset.i;
        r.classList.add("dragging");
        ev.dataTransfer.effectAllowed = "move";
        try { ev.dataTransfer.setData("text/plain", String(from)); } catch (e) {}
      });
      L.addEventListener("dragover", function (ev) {
        var r = from >= 0 && ev.target.closest && ev.target.closest(".me-row");
        if (!r) return;
        ev.preventDefault();
        Array.prototype.forEach.call(L.querySelectorAll(".drop"), function (e) { if (e !== r) e.classList.remove("drop"); });
        r.classList.add("drop");
      });
      L.addEventListener("drop", function (ev) {
        var r = from >= 0 && ev.target.closest && ev.target.closest(".me-row");
        if (!r) return;
        ev.preventDefault();
        move(from, +r.dataset.i);
        from = -1;
        draw();
      });
      L.addEventListener("dragend", function () { from = -1; draw(); });
      draw();
    }, "wide");
  }

  // ---------- 대화 불러오기(참고 대화, 5개까지) ----------
  function openRefs() {
    var sel = S.refs.slice();
    openModal("대화 불러오기", '<input class="cw-find" type="search" id="rf-q" placeholder="대화 검색" aria-label="대화 검색" autocomplete="off">' +
      '<div class="rf-list" id="rf-list" role="group" aria-label="대화"></div>' +
      '<div class="cq-foot"><span class="cq-n" id="rf-n" aria-live="polite"></span><span class="sp"></span><button type="button" class="chip sm" data-close>취소</button><button type="button" class="btn sm" id="rf-go">불러오기</button></div>', function (md) {
      var L = md.el.querySelector("#rf-list"), Q = md.el.querySelector("#rf-q"), N = md.el.querySelector("#rf-n"), t = 0;
      function row(c, path) {
        var on = sel.indexOf(c.id) >= 0;
        return '<label class="rf-row"><input type="checkbox" value="' + esc(c.id) + '"' + (on ? " checked" : "") + (!on && sel.length >= MAX_REFS ? " disabled" : "") + ">" +
          '<span class="t">' + esc(c.title || "새 질문") + '</span><span class="s">' + esc((path ? path + " · " : "") + when(c.updated)) + "</span></label>";
      }
      function count() {
        N.textContent = sel.length + " / " + MAX_REFS;
        Array.prototype.forEach.call(L.querySelectorAll("input"), function (x) { x.disabled = !x.checked && sel.length >= MAX_REFS; });
      }
      function draw() {
        var q = Q.value.trim(), html = "";
        if (q) {
          var rows = searchConvs(q, S.cur);
          html = rows.map(function (r) { var f = folderOf(r.c); return row(r.c, f ? fpath(f) : ""); }).join("") || '<p class="cw-none">' + (S.indexing ? "찾는 중" : "찾은 대화가 없어요") + "</p>";
        } else {
          var by = {}, loose = [];
          S.convs.forEach(function (c) { if (c.id === S.cur) return; var f = folderOf(c); if (f) (by[f.id] = by[f.id] || []).push(c); else loose.push(c); });
          S.folders.filter(function (f) { return !parentOf(f); }).forEach(function (f) {
            [f].concat(kidsOf(f.id)).forEach(function (g) { var l = by[g.id]; if (l && l.length) html += '<div class="rf-h">' + esc(fpath(g)) + "</div>" + l.map(function (c) { return row(c); }).join(""); });
          });
          if (loose.length) html += (html ? '<div class="rf-h">폴더 밖</div>' : "") + loose.map(function (c) { return row(c); }).join("");
          if (!html) html = '<p class="cw-none">불러올 대화가 없어요</p>';
        }
        L.innerHTML = html;
        count();
      }
      L.addEventListener("change", function (ev) {
        var x = ev.target;
        if (x.type !== "checkbox") return;
        var i = sel.indexOf(x.value);
        if (x.checked && i < 0) sel.push(x.value);
        if (!x.checked && i >= 0) sel.splice(i, 1);
        count();
      });
      Q.addEventListener("input", function () {
        draw();
        clearTimeout(t);
        if (Q.value.trim().length >= 2) t = setTimeout(function () { ensureIndex().then(draw); draw(); }, 250);
      });
      md.el.querySelector("#rf-go").addEventListener("click", function () {
        S.refs = sel.slice(0, MAX_REFS);
        md.close();
        renderAtt();
        if ($("q")) $("q").focus();
      });
      draw();
    }, "wide");
  }

  // ---------- 말로 입력(voice.js 의 CQVoice) ----------
  var MIC_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function voiceOk() { try { return !!(window.CQVoice && window.CQVoice.supported()); } catch (e) { return false; } }
  function paintMic() {
    var b = $("q-mic");
    if (!b) return;
    var rec = S.rec, s = rec ? Math.floor((Date.now() - rec.t0) / 1000) : 0;
    b.classList.toggle("rec", !!rec);
    b.setAttribute("aria-pressed", String(!!rec));
    b.setAttribute("aria-label", rec ? "말로 입력 끝내기" : "말로 입력");
    $("q-mic-t").textContent = rec ? Math.floor(s / 60) + ":" + pad(s % 60) : "";
  }
  function toggleVoice() {
    if (S.rec) { stopRec(false); return; }
    if (!voiceOk()) { toast("이 브라우저에서는 말로 입력할 수 없어요"); return; }
    var q = $("q");
    if (!q) return;
    var rec = { base: q.value, acc: "", interim: "", t0: Date.now(), timer: 0 };
    var sep = rec.base && !/\s$/.test(rec.base) ? " " : "";
    rec.put = function () {
      if (!document.body.contains(q)) return;
      q.value = rec.base + sep + rec.acc + rec.interim;
      store(dkey(), q.value || null);
      if ($("q-cnt")) $("q-cnt").textContent = q.value ? counts(q.value) : "";
      grow(q);
    };
    S.rec = rec;
    rec.timer = setInterval(paintMic, 500);
    paintMic();
    try {
      var started = window.CQVoice.start({
        // finalText 가 지금까지 모인 글이든 새로 끝난 조각이든 맞게 이어 붙인다
        onText: function (fin, interim) {
          if (S.rec !== rec) return;
          fin = String(fin || "");
          rec.acc = !rec.acc || fin.indexOf(rec.acc) === 0 ? fin : rec.acc + fin;
          rec.interim = String(interim || "");
          rec.put();
        },
        // listening | stopping | error(두 번째 값: 한국어 안내) | idle
        onState: function (st, msg) { if (st === "error") toast(msg || "말로 입력하지 못했어요"); },
        onEnd: function (r) { endRec(rec, r || {}); }
      });
      // 앞 녹음이 아직 끝나는 중이면 시작하지 못하고 알림도 오지 않는다. 녹음 중으로 멈춰 있지 않게 되돌린다
      if (started === false && window.CQVoice.active()) {
        clearInterval(rec.timer);
        rec.done = true;
        if (S.rec === rec) S.rec = null;
        paintMic();
        toast("잠시 뒤에 다시 눌러 주세요");
      }
    } catch (e) { endRec(rec, {}); toast("말로 입력하지 못했어요"); }
  }
  // 녹음이 끝나면 들은 글을 입력칸에 두고, 말한 시간과 글자 수를 모아 둔다
  function endRec(rec, r) {
    clearInterval(rec.timer);
    if (rec.done) return;
    rec.done = true;
    var text = r.text != null && String(r.text).trim() ? String(r.text) : rec.acc + rec.interim;
    if (S.rec === rec) { rec.acc = text; rec.interim = ""; rec.put(); S.rec = null; }
    if (!rec.dropped) {
      var chars = Number(r.chars) || nonSpace(text);
      if (chars) S.voice = { secs: ((S.voice && S.voice.secs) || 0) + (Number(r.secs) || (Date.now() - rec.t0) / 1000), chars: ((S.voice && S.voice.chars) || 0) + chars };
    }
    paintMic();
  }
  // drop: 화면을 떠날 때(말한 양은 버린다), now: 보낼 때(기다리지 않고 지금까지 들은 데까지)
  function stopRec(drop, now) {
    var rec = S.rec;
    if (!rec) return;
    if (drop) rec.dropped = true;
    try { window.CQVoice.stop(); } catch (e) {}
    if (drop || now) { endRec(rec, {}); return; }
    setTimeout(function () { if (!rec.done) endRec(rec, {}); }, 2500);
  }

  // ---------- 첨삭본 단추: 점검(따로 검토, 제출 전 점검, 꼬리 질문 뽑기, 공고 맞춤표, 글자 수 맞춤)과 저장 ----------
  async function sendTask(kind, text, o) {
    o = o || {};
    var task = { kind: kind, text: text }, vis;
    if (kind === "fit") {
      task.limit = o.limit;
      task.unit = o.unit;
      vis = o.unit === "바이트" ? num(o.limit) + "바이트로 맞춰 줘" : o.unit + " " + num(o.limit) + "자로 맞춰 줘";
    } else if (kind === "review") vis = TASK_SAY[kind];
    else {
      var cur = S.cur, p = kind === "check" ? null : convPost(), g = await Promise.race([guessCtx(), new Promise(function (ok) { setTimeout(function () { ok({}); }, 1500); })]);
      if (S.cur !== cur) return;
      var co = (p && p.company) || g.company;  // 공고가 붙은 대화는 그 공고의 회사에 맞춘다
      if (co) task.company = co;
      if (g.question) task.question = g.question;
      vis = TASK_SAY[kind];
    }
    if (o.withText) vis += "\n\n" + text;
    sendJob({ text: vis, task: task });
  }
  // + 메뉴에서: 입력칸의 글(없으면 이 대화의 마지막 첨삭본)을 점검한다
  function inputTask(kind, o) {
    var q = $("q"), t = q ? q.value.trim() : "";
    var blk = !t && S.blocks.length ? S.blocks[S.blocks.length - 1] : null;
    var text = t || (blk ? blk.text : "");
    if (!text) { toast("입력칸에 글을 넣어 주세요"); if (q) q.focus(); return; }
    if (t) { q.value = ""; q.dispatchEvent(new Event("input")); }
    sendTask(kind, text, Object.assign({ withText: !!t }, o));
  }
  function checkMenu(anchor, blk) {
    if (!blk) return;
    companyNames();  // 제출 전 점검에 쓸 회사 이름을 미리 받아 둔다
    openMenu(anchor, [
      { label: "따로 검토", run: function () { sendTask("review", blk.text); } },
      { label: "제출 전 점검", run: function () { sendTask("check", blk.text); } },
      { label: "꼬리 질문 뽑기", run: function () { sendTask("follow", blk.text); } },
      { label: "공고 맞춤표", run: function () { sendTask("match", blk.text); } },
      { label: "글자 수 맞춤", run: function () { fitAsk(anchor, blk); } },
      { label: "빈 내용 캐묻기 (그릴미)", run: function () {
        sendJob({ text: "「" + blk.title + "」(" + firstLine(blk.text, 30) + "…)에서 내용이 빈 곳을 그릴미로 캐물어 줘", grill: true });
      } }
    ], { label: "점검" });
  }
  function unitOptions(u) { return UNITS.map(function (x) { return '<option value="' + x + '"' + (x === (u || "공백 포함") ? " selected" : "") + ">" + x + "</option>"; }).join(""); }
  function fitAsk(anchor, blk) {
    var g = guessLimit();
    openMenu(anchor, null, { cls: "pop", label: "글자 수 맞춤", html: '<form class="fit"><label class="fit-l"><span>글자 수</span><input class="de-in sm" type="number" inputmode="numeric" min="10" max="20000" step="10" id="fit-n" value="' + (g.limit || 500) + '" required></label>' +
      '<select id="fit-u" aria-label="세는 방법">' + unitOptions(g.unit) + '</select><button class="btn sm" type="submit">맞추기</button></form>', bind: function (el, close) {
      el.querySelector("form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var n = Math.round(Number(el.querySelector("#fit-n").value)), u = el.querySelector("#fit-u").value;
        if (!(n >= 10 && n <= 20000)) { el.querySelector("#fit-n").focus(); return; }
        close();
        if (blk) sendTask("fit", blk.text, { limit: n, unit: u }); else inputTask("fit", { limit: n, unit: u });
      });
    } });
  }
  function saveMenu(anchor, blk) {
    if (!blk) return;
    companyNames();
    openMenu(anchor, [
      { label: "내 서류", run: function () { saveToDocs(blk); } },
      { label: "답변 모음", run: function () { bankFromBlock(blk); } },
      { label: "내보내기", sub: [
        { label: "텍스트 (.txt)", run: function () { exportBlock(blk, "txt"); } },
        { label: "Word (.docx)", run: function () { exportBlock(blk, "docx"); } }
      ] }
    ], { label: "저장" });
  }
  function saveToDocs(blk) {
    S.prefill = { title: ((S.meta && S.meta.title) || "첨삭본").slice(0, 40) + " " + blk.title.replace(/^(첨삭본|답변)\s*/, "").slice(0, 30), kind: "자기소개서", text: blk.text };
    location.hash = "#doc-new";
  }

  // ---------- 회사, 문항, 글자 수 짐작(답변 모음 저장, 제출 전 점검) ----------
  var postP = null, coP = null;
  // fresh: 공고 맞춰 보기처럼 최신이 필요할 때. 회사 이름 짐작에는 브라우저에 받아 둔 것을 써도 된다.
  function getPostings(fresh) {
    if (fresh) return fetch("data/postings.json?t=" + Date.now()).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; });
    return postP || (postP = fetch("data/postings.json").then(function (r) { return r.ok ? r.json() : []; }).catch(function () { postP = null; return []; }));
  }
  function cleanCo(n) { return String(n || "").replace(/\(구[ ,].*$/, "").replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/\s+/g, " ").trim(); }
  function companyNames() {
    if (coP) return coP;
    coP = Promise.all([fetch("data/companies.json").then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; }), getPostings()]).then(function (r) {
      var set = {};
      function add(n) { n = cleanCo(n); if (n.length >= 2) set[n] = 1; }
      (r[0] || []).forEach(function (c) { [c.name].concat(c.aliases || []).forEach(add); });
      (r[1] || []).forEach(function (p) { add(p.company); });
      var fav = cqGet("fav"), bank = cqGet("bank");
      Object.keys(fav).forEach(function (k) { if (fav[k] && fav[k].snap) add(fav[k].snap.company); });
      Object.keys(bank).forEach(function (k) { if (bank[k]) add(bank[k].company); });
      return Object.keys(set).sort(function (a, b) { return b.length - a.length; });
    });
    return coP;
  }
  function userTexts() {
    var msgs = (S.conv && S.conv.messages) || [];
    return msgs.filter(function (m) { return m.role === "user" && !m.task; }).map(function (m) { return m.text || ""; }).reverse();
  }
  function guessLimit() {
    var t = userTexts().join("\n"), m = t.match(/(\d{2,5})\s*(자|바이트|byte)/i), out = {};
    if (m) out.limit = Number(m[1]);
    out.unit = /바이트|byte/i.test(m ? m[0] : "") ? "바이트" : /공백\s*제외/.test(t) ? "공백 제외" : "공백 포함";
    return out;
  }
  async function guessCtx() {
    var names = await companyNames();
    var texts = [(S.meta && S.meta.title) || ""].concat(userTexts());
    var company = "", question = "";
    for (var i = 0; i < texts.length && !company; i++) {
      var t = texts[i], best = -1;
      names.forEach(function (n) { var k = t.indexOf(n); if (k >= 0 && (best < 0 || k < best)) { best = k; company = n; } });
    }
    var tx = userTexts().concat((S.meta && S.meta.title) || "");
    for (var j = 0; j < tx.length && !question; j++) {
      var lines = tx[j].split("\n").map(function (x) { return x.trim(); }).filter(Boolean), m;
      for (var k = 0; k < lines.length && !question; k++) {
        if ((m = lines[k].match(/^(?:\[?문항\]?|질문|Q)\s*\d*\s*[:.)：]\s*(.{4,300})$/i))) question = m[1];
        else if (lines[k].length <= 300 && /(기술|서술|작성|설명|소개|말씀)(해|하여|하)?\s*(주십시오|주세요|하시오|바랍니다)/.test(lines[k])) question = lines[k];
      }
      if (!question && (m = tx[j].match(/지원\s?동기|입사\s?후\s?포부|성장\s?과정|성격의?\s?장단점|직무\s?역량|협업\s?경험|갈등\s?해결\s?경험|실패\s?경험|도전\s?경험|자기\s?소개/))) question = m[0];
    }
    var lim = guessLimit();
    return { company: company, question: question.slice(0, 300), limit: lim.limit, unit: lim.unit };
  }

  // ---------- 답변 모음(bank) ----------
  // Claude 답변에서 첨삭본 같은 블록을 뺀 나머지(평가, 고친 곳과 이유)
  function feedbackOf(text) {
    var lines = String(text || "").replace(/\r\n/g, "\n").split("\n"), out = [], i = 0, m;
    while (i < lines.length) {
      if ((m = lines[i].match(/^\s*```+\s*(.*)$/)) && /^(첨삭본|답변|선택|질문|면접평가|이어서)/.test(m[1].trim())) {
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) i++;
        i++;
        continue;
      }
      out.push(lines[i]);
      i++;
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000);
  }
  function bankFromBlock(blk) {
    var o = { text: blk.text, conv: S.cur || "" };
    var src = blk.mi >= 0 && S.conv && S.conv.messages ? S.conv.messages[blk.mi] : null;
    if (src && src.role === "assistant") o.fb = feedbackOf(src.text);
    var md = bankForm(o, "");
    guessCtx().then(function (g) {
      if (!md.el.isConnected) return;
      [["#bk-co", g.company], ["#bk-q", g.question], ["#bk-l", g.limit || ""]].forEach(function (x) { var el = md.el.querySelector(x[0]); if (el && !el.value && !el.dataset.touched && x[1]) el.value = x[1]; });
      var u = md.el.querySelector("#bk-u");
      if (u && !u.dataset.touched && g.unit) u.value = g.unit;
      md.el.querySelector("#bk-t").dispatchEvent(new Event("input"));
    });
  }
  function bankCount(text, unit) { return unit === "바이트" ? num(bytes(text)) + "바이트 · " + counts(text) : counts(text); }
  function bankForm(o, id) {
    var md = openModal(id ? "답변 고치기" : "답변 모음에 저장", '<form class="cq-form" id="bk-f">' +
      '<label class="cq-lab">회사<input class="de-in" id="bk-co" list="bk-cos" maxlength="60" autocomplete="off" placeholder="비워 두면 공통" value="' + esc(o.company || "") + '"></label><datalist id="bk-cos"></datalist>' +
      '<label class="cq-lab">문항<textarea class="cq-ta sm" id="bk-q" rows="2" maxlength="1000">' + esc(o.question || "") + "</textarea></label>" +
      '<label class="cq-lab">내용<textarea class="cq-ta" id="bk-t" rows="8" maxlength="20000" required>' + esc(o.text || "") + "</textarea></label>" +
      '<div class="cq-row"><span class="cv-cnt" id="bk-n"></span><label class="cq-lab in">글자 제한<input class="de-in sm" type="number" id="bk-l" min="10" max="20000" step="10" inputmode="numeric" value="' + esc(o.limit || "") + '"></label>' +
      '<select id="bk-u" aria-label="세는 방법">' + unitOptions(o.unit) + "</select></div>" +
      '<div class="cq-foot"><span class="sp"></span><button type="button" class="chip sm" data-close>취소</button><button class="btn sm" type="submit">저장</button></div></form>', function (md) {
      var el = md.el, t = el.querySelector("#bk-t");
      function cnt() { el.querySelector("#bk-n").textContent = bankCount(t.value, el.querySelector("#bk-u").value); }
      t.addEventListener("input", cnt);
      el.addEventListener("input", function (ev) { ev.target.dataset.touched = "1"; });
      el.querySelector("#bk-u").addEventListener("change", function () { this.dataset.touched = "1"; cnt(); });
      cnt();
      companyNames().then(function (ns) { var dl = el.querySelector("#bk-cos"); if (dl) dl.innerHTML = ns.slice(0, 400).map(function (n) { return '<option value="' + esc(n) + '">'; }).join(""); });
      el.querySelector("form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var text = t.value.replace(/\r\n/g, "\n").trim();
        if (!text) { t.focus(); return; }
        var old = id ? cqGet("bank")[id] || {} : {}, now = nowIso();
        var it = Object.assign({}, old, { company: cleanCo(el.querySelector("#bk-co").value).slice(0, 60), question: el.querySelector("#bk-q").value.trim().slice(0, 1000), text: text,
          chars: Array.from(text).length, at: old.at || now, u: now });
        var lim = Math.round(Number(el.querySelector("#bk-l").value));
        if (lim >= 10 && lim <= 20000) { it.limit = lim; it.unit = el.querySelector("#bk-u").value; } else { delete it.limit; delete it.unit; }
        if (o.conv) it.conv = o.conv;
        if (o.fb && !id) it.fb = o.fb;
        md.close();
        if (cqSet("bank", id || cqId(), it)) toast(id ? "고쳤어요" : "답변 모음에 저장했어요");
      });
    }, "wide");
    return md;
  }
  function viewBank() {
    S.cur = "";
    S.view = "bank";
    main.innerHTML = '<div class="cv">' + tabHead("답변 모음", "docs", '<button type="button" class="btn sm" data-act="bk-add">+ 직접 추가</button>') +
      '<div class="cv-scroll"><div class="cq-page"><input class="cw-find cq-find" type="search" id="bk-find" placeholder="회사, 문항, 내용 검색" aria-label="답변 검색" autocomplete="off"><div id="bk"></div></div></div></div>';
    $("bk-find").value = S.bankQ || "";
    $("bk-find").addEventListener("input", function () { S.bankQ = this.value; drawBank(); });
    drawBank();
  }
  // 제한과 견줄 글자 수: 바이트, 공백 제외, 그 밖에는 공백 포함
  function bankNum(text, unit) {
    var a = Array.from(String(text || "").replace(/\r/g, ""));
    return unit === "바이트" ? bytes(text) : unit === "공백 제외" ? a.filter(function (c) { return !/\s/.test(c); }).length : a.length;
  }
  function bankDay(iso) {
    var d = new Date(iso || ""), t = new Date();
    return isNaN(d) ? "" : (d.getFullYear() !== t.getFullYear() ? d.getFullYear() + "년 " : "") + (d.getMonth() + 1) + "월 " + d.getDate() + "일";
  }
  // 피드백: 저장할 때 함께 넣어 둔 것(fb). 예전에 저장한 답변은 펼칠 때 그 대화에서 찾아 넣는다
  function bankFbLoad(id, it) {
    S.bankFb[id] = null;
    api("GET", "/conv/" + it.conv).then(function (r) {
      var ms = (r.conv && r.conv.messages) || [], key = String(it.text || "").replace(/\s+/g, "").slice(0, 60), fb = "";
      for (var i = ms.length - 1; i >= 0 && !fb; i--) {
        if (ms[i].role === "assistant" && key && String(ms[i].text || "").replace(/\s+/g, "").indexOf(key) >= 0) fb = feedbackOf(ms[i].text);
      }
      S.bankFb[id] = fb;
      var cur = cqGet("bank")[id];
      if (fb && cur && !cur.fb) cqSet("bank", id, Object.assign({}, cur, { fb: fb }));
      else drawBank();
    }).catch(function () { S.bankFb[id] = false; drawBank(); });   // 대화가 지워졌거나 불러오지 못함
  }
  function bankFbHtml(id, it) {
    var fb = it.fb || S.bankFb[id], talk = it.conv ? '<a class="link" href="#c-' + esc(it.conv) + '">대화 열기</a>' : "";
    if (fb) {
      var long = fb.length > 160 || fb.split("\n").length > 5, wide = !!S.bankFbOpen[id];
      return '<div class="bk-fb"><div class="bk-fb-h"><b>Claude 피드백</b>' + talk + '</div><div class="ai-body bk-fb-t' + (long && !wide ? " clamp" : "") + '">' + md(fb, false, true) + "</div>" +
        (long ? '<button type="button" class="link" data-act="bk-fb-more" data-id="' + esc(id) + '" aria-expanded="' + wide + '">' + (wide ? "피드백 접기" : "피드백 더 보기") + "</button>" : "") + "</div>";
    }
    if (!it.conv) return "";                 // 직접 추가한 답변
    if (S.bankFb[id] === undefined) bankFbLoad(id, it);
    return S.bankFb[id] === null ? '<div class="bk-fb none"><span>피드백 불러오는 중</span></div>' : '<div class="bk-fb none"><span>저장된 피드백을 찾지 못했어요</span>' + (S.bankFb[id] === false ? "" : talk) + "</div>";
  }
  function drawBank() {
    var box = $("bk");
    if (!box) return;
    var all = cqGet("bank"), ws = words(S.bankQ), groups = {}, order = [];
    S.bankOpen = S.bankOpen || {};
    S.bankFold = S.bankFold || {};
    S.bankFb = S.bankFb || {};
    S.bankFbOpen = S.bankFbOpen || {};
    Object.keys(all).forEach(function (id) {
      var it = all[id];
      if (!it || typeof it !== "object") return;
      var hay = [it.company, it.question, it.text].join("\n").toLowerCase();
      if (!ws.every(function (w) { return hay.indexOf(w) >= 0; })) return;
      var co = cleanCo(it.company) || "";
      if (!groups[co]) { groups[co] = []; order.push(co); }
      groups[co].push(id);
    });
    var latest = function (co) { return groups[co].reduce(function (a, id) { var u = all[id].u || all[id].at || ""; return u > a ? u : a; }, ""); };
    // 회사를 고르지 않은 답변은 '공통' 묶음, 맨 위. 회사 묶음은 최근에 고친 순
    order.sort(function (a, b) { return (!b) - (!a) || latest(b).localeCompare(latest(a)); });
    box.innerHTML = order.length ? order.map(function (co) {
      var ids = groups[co].sort(function (a, b) { return String(all[b].u || "").localeCompare(String(all[a].u || "")); });
      var fold = !!S.bankFold[co] && !ws.length;
      return '<section class="cq-sec bk-sec' + (fold ? " fold" : "") + '"><h3><button type="button" class="bk-co" data-act="bk-fold" data-id="' + esc(co) + '" aria-expanded="' + !fold + '">' + esc(co || "공통") +
        '<span class="n">' + ids.length + "</span></button></h3>" + (fold ? "" : '<div class="cq-list">' + ids.map(function (id) {
        var it = all[id], open = !!S.bankOpen[id], n = bankNum(it.text, it.unit), suf = it.unit === "바이트" ? "바이트" : "자";
        return '<div class="cq-item bk-card' + (open ? " open" : "") + '">' +
          '<div class="bk-top" role="button" tabindex="0" data-act="bk-more" data-id="' + esc(id) + '" aria-expanded="' + open + '">' +
          '<b class="cq-q">' + esc(it.question || "문항 없음") + '</b><div class="cq-text' + (open ? "" : " clamp2") + '">' + esc(it.text || "") + "</div></div>" +
          (open ? bankFbHtml(id, it) : "") +
          '<div class="bk-foot"><span class="bk-cnt' + (it.limit && n > it.limit ? " over" : "") + '">' + esc(num(n) + (it.limit ? " / " + num(it.limit) : "") + suf) + (it.unit === "공백 제외" ? " 공백 제외" : "") + "</span>" +
          "<span>" + esc(bankDay(it.u || it.at)) + '</span><span class="sp"></span>' +
          '<button type="button" class="chip sm" data-act="bk-copy" data-id="' + esc(id) + '">복사</button>' +
          '<button type="button" class="chip sm" data-act="bk-menu" data-id="' + esc(id) + '" aria-haspopup="menu" aria-expanded="false">더 보기</button></div></div>';
      }).join("") + "</div>") + "</section>";
    }).join("") : '<p class="empty">' + (ws.length ? "찾은 답변이 없어요" : "모은 답변이 없어요") + "</p>";
  }

  // ---------- 기억(mem) ----------
  function forgetMem(id) {
    if (!id) return;
    if (!cqSet("mem", id, null)) return;
    (S.memGone = S.memGone || {})[id] = 1;
    toast("기억에서 지웠어요");
    renderMsgs();
  }
  function viewMemory() {
    S.cur = "";
    S.view = "memory";
    S.edit.memory = "";
    main.innerHTML = '<div class="cv">' + tabHead("기억", "settings", '<button type="button" class="btn sm" data-act="mem-add">+ 직접 추가</button>') + '<div class="cv-scroll"><div class="cq-page" id="mm"></div></div></div>';
    drawMemory();
  }
  function memForm(id, it) {
    return '<form class="cq-edit" id="mm-f" data-id="' + esc(id) + '"><div class="cq-row"><select id="mm-topic" aria-label="주제">' +
      TOPICS.map(function (t) { return '<option value="' + t + '"' + (t === (it.topic || "경험") ? " selected" : "") + ">" + t + "</option>"; }).join("") +
      '</select><span class="sp"></span><span class="cv-cnt" id="mm-n"></span></div>' +
      '<textarea class="cq-ta" id="mm-t" rows="3" maxlength="300" aria-label="기억할 내용">' + esc(it.text || "") + "</textarea>" +
      '<div class="cq-row"><span class="sp"></span><button type="button" class="chip sm" data-act="mem-cancel">취소</button><button class="btn sm" type="submit">저장</button></div></form>';
  }
  function drawMemory() {
    var box = $("mm");
    if (!box) return;
    var all = cqGet("mem"), ed = S.edit.memory || "", html = ed === "new" ? memForm("new", {}) : "";
    var ids = Object.keys(all).filter(function (id) { return all[id] && typeof all[id] === "object"; });
    TOPICS.forEach(function (tp) {
      var list = ids.filter(function (id) { return (TOPICS.indexOf(all[id].topic) >= 0 ? all[id].topic : "기타") === tp; })
        .sort(function (a, b) { return String(all[b].u || all[b].at || "").localeCompare(String(all[a].u || all[a].at || "")); });
      if (!list.length) return;
      html += '<section class="cq-sec"><h3>' + esc(tp) + '<span class="n">' + list.length + '</span></h3><div class="cq-list">' + list.map(function (id) {
        var it = all[id];
        if (ed === id) return memForm(id, it);
        return '<div class="cq-item"><p class="cq-text">' + esc(it.text || "") + '</p><div class="cq-meta"><span>' + esc(when(it.u || it.at)) + "</span>" +
          (it.src && it.src.conv ? '<a class="link" href="#c-' + esc(it.src.conv) + '">대화</a>' : "") + '<span class="sp"></span>' +
          '<button type="button" class="link" data-act="mem-edit" data-id="' + esc(id) + '">고치기</button><button type="button" class="link" data-act="mem-del" data-id="' + esc(id) + '">지우기</button></div></div>';
      }).join("") + "</div></section>";
    });
    if (!ids.length && ed !== "new") html = '<p class="empty">아직 기억한 게 없어요</p>';
    box.innerHTML = html;
    var f = $("mm-f");
    if (!f) return;
    var t = $("mm-t");
    function cnt() { $("mm-n").textContent = Array.from(t.value).length + " / 300자"; }
    cnt();
    t.addEventListener("input", cnt);
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
    t.addEventListener("keydown", function (ev) { if (ev.key === "Escape") { S.edit.memory = ""; drawMemory(); } });
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var text = t.value.replace(/\s+/g, " ").trim().slice(0, 300);
      if (!text) { t.focus(); return; }
      var id = f.dataset.id === "new" ? cqId() : f.dataset.id, old = all[id] || {}, now = nowIso();
      S.edit.memory = "";
      cqSet("mem", id, Object.assign({}, old, { topic: $("mm-topic").value, text: text, at: old.at || now, u: now }));
      drawMemory();
      toast("저장했어요");
    });
  }

  // ---------- 예약(sched) ----------
  function viewSched() {
    S.cur = "";
    S.view = "sched";
    S.edit.sched = "";
    main.innerHTML = '<div class="cv">' + head("예약", '<button type="button" class="btn sm" data-act="sc-add">+ 새 예약</button>') +
      '<div class="cv-scroll"><div class="cq-page"><div class="cq-row sc-top"><button type="button" class="link" data-act="sc-folder">예약 폴더 보기</button></div><div id="sc"></div></div></div></div>';
    drawSched();
  }
  function schedForm(id, it) {
    var r = it.rule || { type: "daily", time: "08:00" }, type = r.type || "daily";
    var date = r.type === "once" ? String(r.at || "").slice(0, 10) : kday(1);
    var time = r.type === "once" ? String(r.at || "").slice(11, 16) : r.time || "08:00";
    var days = r.type === "weekly" ? r.days || [] : [1];
    return '<form class="cq-edit sc-f" id="sc-f" data-id="' + esc(id) + '">' +
      '<label class="cq-lab">제목<input class="de-in" id="sc-title" maxlength="60" value="' + esc(it.title || "") + '"></label>' +
      '<label class="cq-lab">부탁 내용<textarea class="cq-ta" id="sc-prompt" rows="4" maxlength="4000" required>' + esc(it.prompt || "") + "</textarea></label>" +
      '<div class="cq-lab">언제<div class="seg" role="group" aria-label="언제" id="sc-type">' + [["once", "한 번"], ["daily", "매일"], ["weekly", "매주"]].map(function (x) {
        return '<button type="button" class="chip sm' + (type === x[0] ? " on" : "") + '" data-t="' + x[0] + '" aria-pressed="' + (type === x[0]) + '">' + x[1] + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cq-row sc-when"><input class="de-in sm" type="date" id="sc-date" value="' + esc(date) + '" aria-label="날짜"' + (type === "once" ? "" : " hidden") + ">" +
      '<div class="dows" id="sc-days" role="group" aria-label="요일"' + (type === "weekly" ? "" : " hidden") + ">" + [1, 2, 3, 4, 5, 6, 7].map(function (d) {
        var on = days.indexOf(d) >= 0;
        return '<button type="button" class="dow' + (on ? " on" : "") + '" data-d="' + d + '" aria-pressed="' + on + '">' + DOWS[d % 7] + "</button>";
      }).join("") + "</div>" +
      '<input class="de-in sm" type="time" id="sc-time" value="' + esc(time) + '" aria-label="시간" required></div>' +
      '<div class="cq-row"><span class="sp"></span><button type="button" class="chip sm" data-act="sc-cancel">취소</button><button class="btn sm" type="submit" id="sc-go">저장</button></div></form>';
  }
  function drawSched() {
    var box = $("sc");
    if (!box) return;
    var all = cqGet("sched"), ed = S.edit.sched || "", now = Date.now();
    var ids = Object.keys(all).filter(function (id) { return all[id] && typeof all[id] === "object"; })
      .sort(function (a, b) { return String(all[b].created || all[b].u || "").localeCompare(String(all[a].created || all[a].u || "")); });
    var html = ed === "new" ? schedForm("new", {}) : "";
    html += ids.length ? '<div class="cq-list">' + ids.map(function (id) {
      var it = all[id];
      if (ed === id) return schedForm(id, it);
      var on = it.enabled !== false, nx = on ? nextRun(it.rule, now, it.last) : null;
      var title = it.title || firstLine(it.prompt, 40) || "예약";
      return '<div class="cq-item sc-item' + (on ? "" : " off") + '"><div class="sc-h"><button type="button" class="cq-sw" role="switch" aria-checked="' + on + '" data-act="sc-on" data-id="' + esc(id) + '" aria-label="' + esc(title) + '"><i></i></button>' +
        "<b>" + esc(title) + "</b></div>" +
        '<p class="cq-sub">' + esc(ruleText(it.rule)) + (nx ? " · 다음 " + esc(kwhen(nx)) : on ? " · 끝남" : " · 꺼짐") + "</p>" +
        (it.last ? '<p class="cq-sub">지난 실행 ' + esc(kwhen(it.last)) + (it.conv_last ? ' · <a class="link" href="#c-' + esc(it.conv_last) + '">결과 보기</a>' : "") + (it.error ? ' · <span class="bad">' + esc(it.error) + "</span>" : "") + "</p>" : "") +
        '<div class="cq-meta"><span class="sp"></span><button type="button" class="link" data-act="sc-edit" data-id="' + esc(id) + '">고치기</button><button type="button" class="link" data-act="sc-del" data-id="' + esc(id) + '">지우기</button></div></div>';
    }).join("") + "</div>" : ed === "new" ? "" : '<p class="empty">예약한 작업이 없어요</p>';
    box.innerHTML = html;
    var f = $("sc-f");
    if (!f) return;
    $("sc-prompt").focus();
    f.addEventListener("click", function (ev) {
      var t = ev.target.closest("[data-t]"), d = ev.target.closest("[data-d]");
      if (t) {
        Array.prototype.forEach.call(f.querySelectorAll("[data-t]"), function (b) { var on = b === t; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
        $("sc-date").hidden = t.dataset.t !== "once";
        $("sc-days").hidden = t.dataset.t !== "weekly";
      }
      if (d) { var on = !d.classList.contains("on"); d.classList.toggle("on", on); d.setAttribute("aria-pressed", String(on)); }
    });
    f.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var prompt = $("sc-prompt").value.replace(/\r\n/g, "\n").trim(), title = $("sc-title").value.trim();
      if (!prompt) { $("sc-prompt").focus(); return; }
      var type = (f.querySelector("[data-t].on") || {}).dataset;
      type = type ? type.t : "daily";
      var time = $("sc-time").value || "08:00", rule;
      if (!/^\d{2}:\d{2}$/.test(time)) { $("sc-time").focus(); return; }
      if (type === "once") {
        var date = $("sc-date").value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { $("sc-date").focus(); return; }
        rule = { type: "once", at: date + "T" + time };
        if (Date.parse(rule.at + ":00+09:00") < Date.now()) { toast("지난 시각이에요"); return; }
      } else if (type === "weekly") {
        var days = Array.prototype.map.call(f.querySelectorAll(".dow.on"), function (b) { return +b.dataset.d; }).sort();
        if (!days.length) { toast("요일을 골라 주세요"); return; }
        rule = { type: "weekly", days: days, time: time };
      } else rule = { type: "daily", time: time };
      $("sc-go").disabled = true;
      await cqFresh();  // 서버에서 실행 기록이 바뀌었을 수 있으니 먼저 받아 온다
      var id = f.dataset.id === "new" ? cqId() : f.dataset.id, old = cqGet("sched")[id] || {}, now = nowIso();
      var it = Object.assign({}, old, { title: (title || firstLine(prompt, 60)).slice(0, 60), prompt: prompt, rule: rule, enabled: true, created: old.created || now, u: now });
      if (JSON.stringify(old.rule) !== JSON.stringify(rule)) { delete it.next; delete it.error; if (rule.type === "once") delete it.last; }
      S.edit.sched = "";
      if (cqSet("sched", id, it)) toast("예약했어요");
      drawSched();
    });
  }
  async function schedToggle(b) {
    var id = b.dataset.id, on = b.getAttribute("aria-checked") !== "true";
    b.setAttribute("aria-checked", String(on));
    await cqFresh();
    var it = cqGet("sched")[id];
    if (!it) { drawSched(); return; }
    if (on && it.rule && it.rule.type === "once" && !nextRun(it.rule, Date.now(), it.last)) { toast("지난 예약이에요. 고치기로 시각을 바꿔 주세요"); drawSched(); return; }
    cqSet("sched", id, Object.assign({}, it, { enabled: on, u: nowIso() }));
    drawSched();
  }
  function showSchedFolder() {
    var f = S.folders.find(function (x) { return x.id === "schedule"; });
    if (!f) { toast("아직 예약 결과가 없어요"); return; }
    openFolder(f.id);
    S.find = "";
    $("find").value = "";
    renderList();
    document.body.classList.add("side-open");
    var el = document.querySelector('.cw-fold[data-fid="schedule"]');
    if (el) {
      el.scrollIntoView({ block: "nearest" });
      el.classList.add("flash");
      setTimeout(function () { el.classList.remove("flash"); }, 1600);
      var t = el.querySelector(".cw-ft");
      if (t) t.focus();
    }
  }

  // 기억, 답변 모음, 예약 화면의 단추
  function pageAct(act, b) {
    var id = b.dataset.id;
    if (act === "mem-forget") { forgetMem(id); return; }
    if (act === "mem-add") { S.edit.memory = "new"; drawMemory(); return; }
    if (act === "mem-edit") { S.edit.memory = id; drawMemory(); return; }
    if (act === "mem-cancel") { S.edit.memory = ""; drawMemory(); return; }
    if (act === "mem-del") { if (window.confirm("이 기억을 지울까요?")) { cqSet("mem", id, null); drawMemory(); } return; }
    if (act === "bk-add") { bankForm({}, ""); return; }
    if (act === "bk-edit") { var it = cqGet("bank")[id]; if (it) bankForm(it, id); return; }
    if (act === "bk-copy") { var c = cqGet("bank")[id]; if (c) copy(c.text || ""); return; }
    if (act === "bk-more") {
      var sel = window.getSelection ? window.getSelection() : null;
      if (sel && !sel.isCollapsed && b.contains(sel.anchorNode)) return;   // 이 카드의 글을 끌어서 고르는 중이면 접지 않는다
      S.bankOpen[id] = !S.bankOpen[id]; drawBank();
      var nb = document.querySelector('[data-act="bk-more"][data-id="' + id + '"]'); if (nb) nb.focus({ preventScroll: true });
      return;
    }
    if (act === "bk-fold") { S.bankFold[id] = !S.bankFold[id]; drawBank(); var fb = document.querySelector('[data-act="bk-fold"][data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); if (fb) fb.focus({ preventScroll: true }); return; }
    if (act === "bk-fb-more") { S.bankFbOpen[id] = !S.bankFbOpen[id]; drawBank(); return; }
    if (act === "bk-menu") {
      var bi = cqGet("bank")[id];
      if (!bi) return;
      openMenu(b, [{ label: "고치기", run: function () { bankForm(bi, id); } }].concat(bi.conv ? [{ label: "대화 열기", run: function () { location.hash = "#c-" + bi.conv; } }] : [],
        [{ label: "지우기", run: function () { if (window.confirm("이 답변을 지울까요?")) cqSet("bank", id, null); } }]), { label: "더 보기" });
      return;
    }
    if (act === "bk-del") { if (window.confirm("이 답변을 지울까요?")) cqSet("bank", id, null); return; }
    if (act === "sc-add") { S.edit.sched = "new"; drawSched(); return; }
    if (act === "sc-edit") { S.edit.sched = id; drawSched(); return; }
    if (act === "sc-cancel") { S.edit.sched = ""; drawSched(); return; }
    if (act === "sc-on") { schedToggle(b); return; }
    if (act === "sc-del") { if (window.confirm("이 예약을 지울까요?")) { cqSet("sched", id, null); drawSched(); } return; }
    if (act === "sc-folder") { showSchedFolder(); return; }
  }

  // 폴더 ⋯: 단추 옆에 붙는 작은 메뉴(바깥을 누르거나 Esc 로 닫힌다). 폴더 삭제는 맨 아래 빨간 글씨
  function folderMenu(b) {
    var fid = b.dataset.fid, f = S.folders.find(function (x) { return x.id === fid; });
    if (!f) return;
    var run = function (a) { return function () { folderAct(a, fid); }; };
    S.fmenu = fid;  // 열려 있는 동안에는 목록을 다시 그리지 않는다
    openMenu(b, [
      { label: "이름 바꾸기", run: run("f-rename") },
      { label: "폴더 지침", run: run("f-guide") },
      parentOf(f) ? { label: "밖으로 꺼내기", run: run("f-out") } : { label: "하위 폴더 만들기", run: run("f-sub") },
      { sep: true },
      { label: "폴더 삭제", cls: "bad", run: run("f-del") }
    ], { right: true, label: f.name + " 폴더 관리", onClose: function () {
      if (S.fmenu !== fid) return;
      S.fmenu = "";
      if (S.listDirty) { S.listDirty = false; renderList(); }
    } });
  }
  function folderAct(act, fid) {
    var f = S.folders.find(function (x) { return x.id === fid; });
    if (!f) return;
    if (act === "f-rename") {
      var rn = (window.prompt("폴더 이름", f.name) || "").replace(/\s+/g, " ").trim().slice(0, 30);
      if (rn && rn !== f.name) saveFolders(S.folders.map(function (x) { return x.id === fid ? Object.assign({}, x, { name: rn }) : x; }));
      return;
    }
    if (act === "f-sub") { newFolder(fid); return; }
    if (act === "f-out") { nestFolder(fid, ""); return; }
    if (act === "f-guide") { folderGuide(fid); return; }
    if (act === "f-del") {
      var inside = S.convs.filter(function (x) { return x.folder === fid; }).length;
      var subs = kidsOf(fid).length;
      if (!window.confirm("이 폴더를 지울까요?" + (inside ? " 안에 있는 대화 " + inside + "개는 지워지지 않고 폴더 밖으로 나와요" : "") + (subs ? " 하위 폴더 " + subs + "개는 맨 위로 올라가요" : ""))) return;
      if (S.newFolder === fid) S.newFolder = "";
      // 하위 폴더는 맨 위 폴더로 올린다
      saveFolders(S.folders.filter(function (x) { return x.id !== fid; }).map(function (x) {
        if (x.parent !== fid) return x;
        var n = Object.assign({}, x);
        delete n.parent;
        return n;
      }));
    }
  }

  // ---------- 폴더 지침 ----------
  function folderGuide(fid) {
    var f = S.folders.find(function (x) { return x.id === fid; });
    if (!f) return;
    openModal(fpath(f) + " 폴더 지침", '<form class="cq-form" id="fg-f"><textarea class="cq-ta tall" id="fg-t" maxlength="4000" aria-label="폴더 지침">' + esc(f.guide || "") + "</textarea>" +
      '<div class="cq-foot"><span class="cv-cnt" id="fg-n"></span><span class="sp"></span><button type="button" class="chip sm" data-close>취소</button><button class="btn sm" type="submit">저장</button></div></form>', function (md) {
      var t = md.el.querySelector("#fg-t"), n = md.el.querySelector("#fg-n");
      function cnt() { n.textContent = num(t.value.length) + " / 4,000자"; }
      cnt();
      t.addEventListener("input", cnt);
      md.el.querySelector("form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var g = t.value.replace(/\r\n/g, "\n").trim().slice(0, 4000);
        md.close();
        if (g === (f.guide || "")) return;
        saveFolders(S.folders.map(function (x) {
          if (x.id !== fid) return x;
          var o = Object.assign({}, x);
          if (g) o.guide = g; else delete o.guide;
          return o;
        }));
        toast(g ? "폴더 지침을 저장했어요" : "폴더 지침을 지웠어요");
      });
    }, "wide");
  }

  // ---------- 대화 관리(⋯): 제목, 갈래, 내보내기, 삭제 ----------
  function convMenu(anchor) {
    openMenu(anchor, function () {
      var on = !!S.cur && !!S.meta, f = S.folders.find(function (x) { return x.id === convFolder(); });
      // 휴대폰: 머리의 폴더 고르기 칸 대신 여기서 폴더를 옮긴다
      if (!on) return phone() ? [{ head: "폴더" }].concat(folderItems()) : [];  // 아직 만들어지지 않은 새 질문: 폴더만
      var list = phone() ? [{ label: "폴더 옮기기", note: f ? fpath(f) : "폴더 없음", sub: folderItems }, { sep: true }] : [];
      return list.concat([
        { label: "제목 바꾸기", run: renameConv },
        { label: "갈래 만들기", run: function () { var ms = (S.conv && S.conv.messages) || []; forkAt(ms[ms.length - 1]); } },
        { label: "내보내기", sub: exportItems },
        { sep: true },
        { label: "삭제", cls: "bad", run: deleteConv }
      ]);
    }, { right: true, label: "대화 관리" });
  }
  function exportItems() {
    return [
      { label: "PDF (인쇄)", run: printConv },
      { label: "Word (.docx)", run: function () { exportConv("docx"); } },
      { label: "텍스트 (.md)", run: function () { exportConv("md"); } }
    ];
  }
  async function forkAt(m) {
    if (!S.cur || !S.meta) return;
    try {
      var r = await api("POST", "/conv/" + S.cur + "/fork", m && m.at ? { at: m.at } : {});
      upsertMeta(r.meta);
      if (r.meta.folder) openFolder(r.meta.folder);
      location.hash = "#c-" + r.id;
      toast("갈래를 만들었어요");
    } catch (e) { toast(e.message); }
  }
  // 새 탭에서 이어 가기: 새 대화를 열고 지금 대화를 참고 대화로 붙인다
  function continueNew() {
    var id = S.cur;
    if (!id) return;
    var fid = (S.meta && S.meta.folder) || "";
    S.newFolder = S.folders.some(function (f) { return f.id === fid; }) ? fid : "";
    S.refs = [id];
    S.plan = false;
    S.grill = false;
    S.keepRefs = true;
    if (location.hash) location.hash = ""; else route();
  }

  // ---------- 선택 블록(되묻기): 질문과 고르는 단추 ----------
  function pickHtml(body, dis) {
    var ls = body.split("\n").map(function (x) { return x.trim(); }).filter(Boolean), bullet = /^([-*•]|\d+[.)])\s+/;
    var q = ls.length && !bullet.test(ls[0]) ? ls.shift() : "";
    var os = ls.filter(function (x) { return bullet.test(x); }).map(function (x) { return x.replace(bullet, "").trim(); }).filter(Boolean).slice(0, 6);
    if (os.length < 2) return "<p>" + [q].concat(ls).filter(Boolean).map(inline).join("<br>") + "</p>";
    var ctx = S.mdCtx;
    dis = dis || !ctx || ctx.done;
    var chosen = ctx && ctx.chosen != null ? String(ctx.chosen).trim() : null;
    return '<div class="pick" role="group"' + (q ? ' aria-label="' + esc(q) + '"' : "") + ">" + (q ? '<p class="pick-q">' + inline(q) + "</p>" : "") + '<div class="pick-o">' + os.map(function (o) {
      var on = chosen !== null && chosen === o;
      return '<button type="button" class="chip sm' + (on ? " on" : "") + '" data-act="pick" data-t="' + esc(o) + '"' + (dis ? " disabled" : "") + (on ? ' aria-pressed="true"' : "") + ">" + esc(o) + "</button>";
    }).join("") + "</div></div>";
  }

  // ---------- 질문 블록(그릴미): 질문마다 칸에 답을 적어 한 번에 보낸다 ----------
  function parseAsk(body) {
    var qs = [], c = null;
    String(body || "").split("\n").forEach(function (l) {
      var x = l.trim(), m;
      if (!x) return;
      if ((m = x.match(/^\d+[.)]\s*(.+)$/))) { c = { q: m[1], rec: "", why: "", opts: [] }; qs.push(c); return; }
      if (!c) return;
      if ((m = x.match(/^추천\s*:\s*(.+)$/))) {
        var p = m[1].match(/^(.+?)\.\s+(.+)$/);  // 첫 문장은 추천 답, 나머지는 까닭
        c.rec = p ? p[1] : m[1].replace(/\.$/, "");
        c.why = p ? p[2] : "";
      } else if ((m = x.match(/^[-*•]\s+(.+)$/))) { if (c.opts.length < 5) c.opts.push(m[1]); }
      else if (!c.rec && !c.opts.length) c.q += " " + x;
    });
    return qs.slice(0, 8);
  }
  function askHtml(body, dis) {
    var qs = parseAsk(body), ctx = S.mdCtx;
    if (!qs.length) return "<p>" + inline(body).replace(/\n/g, "<br>") + "</p>";
    dis = dis || !ctx || ctx.done || ctx.gq;
    var a = {}, rec = false;
    if (!dis) {
      ctx.gq = true;
      S.gqs = { key: ctx.at, qs: qs };
      a = askSaved();
    }
    var h = qs.map(function (q, i) {
      if (q.rec) rec = true;
      var chips = (q.rec ? ["추천대로"] : []).concat(q.opts);
      return '<div class="gq-i"><p class="gq-q">' + (i + 1) + ". " + inline(q.q) + "</p>" +
        (q.rec ? '<p class="gq-r"><b>추천</b> ' + inline(q.rec) + (q.why ? "<span>" + inline(q.why) + "</span>" : "") + "</p>" : "") +
        (dis ? "" : (chips.length ? '<div class="pick-o">' + chips.map(function (o, k) {
          var v = q.rec && !k ? q.rec : o;
          return '<button type="button" class="chip sm' + ((a[i] || "").trim() === v ? " on" : "") + '" data-act="gq-o" data-i="' + i + '" data-t="' + esc(v) + '">' + esc(o) + "</button>";
        }).join("") + "</div>" : "") +
        '<textarea class="cq-ta gq-t" rows="1" maxlength="4000" data-i="' + i + '" aria-label="' + esc(q.q) + '">' + esc(a[i] || "") + "</textarea>") + "</div>";
    }).join("");
    return '<div class="gq">' + h + (dis ? "" : '<div class="gq-f">' + (rec ? '<button type="button" class="chip sm" data-act="gq-rec">빈칸은 추천대로</button>' : "") +
      '<button type="button" class="chip sm" data-act="gq-stop">그만 묻고 정리</button><span class="sp"></span><button type="button" class="btn sm" data-act="gq-go">답 보내기</button></div>') + "</div>";
  }
  function askSaved() { return S.gq && S.gqs && S.gq.key === S.gqs.key && S.gq.a ? S.gq.a : {}; }
  // 답 하나를 적어 둔다(다시 그리거나 새로 고침해도 남게)
  function askPut(i, v) {
    if (!S.gqs) return;
    var a = askSaved();
    a[i] = v;
    S.gq = { key: S.gqs.key, a: a };
    store("chat-gq", JSON.stringify(S.gq));
    var box = $("msgs");
    if (!box) return;
    box.querySelectorAll('[data-act="gq-o"][data-i="' + i + '"]').forEach(function (b) { b.classList.toggle("on", b.dataset.t === v.trim()); });
  }
  function askFill(i, v) {
    var t = $("msgs").querySelector('.gq-t[data-i="' + i + '"]');
    if (!t) return;
    t.value = v;
    grow(t);
    askPut(i, v);
  }
  function askSend(stop) {
    if (!S.gqs || pending()) return;
    var a = askSaved(), any = false;
    var t = S.gqs.qs.map(function (q, i) {
      var v = String(a[i] || "").trim();
      if (v) any = true;
      return (i + 1) + ". " + q.q + "\n" + (v || "(건너뜀)");
    }).join("\n\n");
    if (!any && !stop) { toast("답을 하나 이상 적어 주세요"); return; }
    S.gq = null;
    store("chat-gq", null);
    sendJob({ text: (any ? t : "") + (stop ? (any ? "\n\n" : "") + "그만 묻고 지금까지 나온 것으로 정리해 줘" : "") });
  }

  // ---------- 비교: 원래 글 찾기(글자 두 개씩 묶어 얼마나 겹치는지) ----------
  function grams(t) {
    var s = String(t || "").replace(/\s+/g, ""), m = {}, n = 0;
    for (var i = 0; i < s.length - 1; i++) { var g = s.substr(i, 2); m[g] = (m[g] || 0) + 1; n++; }
    return { m: m, n: n, len: s.length };
  }
  function simG(A, B) {
    if (!A.n || !B.n) return 0;
    var small = A.n < B.n ? A : B, big = small === A ? B : A, c = 0;
    for (var g in small.m) if (big.m[g]) c += Math.min(small.m[g], big.m[g]);
    return 2 * c / (A.n + B.n);
  }
  var ORIG = {};
  // 앞의 질문 글, 내 서류, 앞 답의 첨삭본 중 가장 비슷한 것(0.3 이상). 질문 글과 서류는 줄을 이어 붙인 구간도 본다.
  function findOriginal(text, mi) {
    var msgs = (S.conv && S.conv.messages) || [];
    var docsSig = S.docs ? S.docs.map(function (d) { return d.id + (d.updated || ""); }).join(",") : "";
    var key = S.cur + "|" + mi + "|" + text.length + "|" + text.slice(0, 60) + "|" + docsSig;
    if (Object.prototype.hasOwnProperty.call(ORIG, key)) return ORIG[key];
    var B = grams(text), best = null, want = text.trim();
    function take(sc, src) { if (src.trim() !== want && (!best || sc > best.score)) best = { score: sc, text: src }; }
    function consider(src) {
      if (!src || !String(src).trim()) return;
      src = String(src).replace(/\r\n/g, "\n");
      var lines = [], re = /[^\n]+/g, mm;
      while ((mm = re.exec(src)) && lines.length < 400) if (mm[0].trim()) lines.push({ s: mm.index, e: mm.index + mm[0].length, g: grams(mm[0]) });
      for (var i = 0; i < lines.length; i++) {
        var acc = { m: {}, n: 0, len: 0 };
        for (var j = i; j < lines.length; j++) {
          var g = lines[j].g;
          for (var k in g.m) acc.m[k] = (acc.m[k] || 0) + g.m[k];
          acc.n += g.n;
          acc.len += g.len;
          if (acc.len > B.len * 2 + 20) break;
          if (acc.len < B.len * 0.5) continue;
          take(simG(acc, B), src.slice(lines[i].s, lines[j].e));
        }
      }
    }
    for (var i = 0; i < mi && i < msgs.length; i++) if (msgs[i].role === "user") consider(msgs[i].text);
    S.blocks.forEach(function (b) { if (b.mi >= 0 && b.mi < mi) take(simG(grams(b.text), B), b.text); });
    (S.docs || []).forEach(function (d) { consider(d.text); });
    var r = best && best.score >= 0.3 ? best : null;
    ORIG[key] = r;
    return r;
  }

  // ---------- 비교: 낱말 단위로 지운 곳(빨강), 넣은 곳(파랑) ----------
  function toks(s) { return String(s).match(/\s+|[A-Za-z0-9]+|[가-힣]+|[^\sA-Za-z0-9가-힣]/g) || []; }
  function lcsOps(a, b) {
    var n = a.length, m = b.length, W = m + 1, L = new Uint16Array((n + 1) * W), ops = [], i, j;
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i * W + j] = a[i] === b[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push([0, a[i]]); i++; j++; }
      else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) ops.push([-1, a[i++]]);
      else ops.push([1, b[j++]]);
    }
    while (i < n) ops.push([-1, a[i++]]);
    while (j < m) ops.push([1, b[j++]]);
    return ops;
  }
  function sentences(s) { return s.match(/[^.!?。\n]*[.!?。\n]+\s*|[^.!?。\n]+$/g) || []; }
  function diffOps(x, y) {
    var a = toks(x), b = toks(y), n = a.length, m = b.length, pre = 0, suf = 0, mid;
    while (pre < n && pre < m && a[pre] === b[pre]) pre++;
    while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
    var A = a.slice(pre, n - suf), B = b.slice(pre, m - suf);
    if ((A.length + 1) * (B.length + 1) <= 4e6) mid = lcsOps(A, B);
    else {  // 너무 길면 문장 단위로
      var sa = sentences(A.join("")), sb = sentences(B.join(""));
      mid = (sa.length + 1) * (sb.length + 1) <= 4e6 ? lcsOps(sa, sb) : [[-1, A.join("")], [1, B.join("")]];
    }
    return a.slice(0, pre).map(function (t) { return [0, t]; }).concat(mid, a.slice(n - suf).map(function (t) { return [0, t]; }));
  }
  // 같은 부분 { eq }, 바뀐 곳 { o: 원래, n: 고친 것 }. 바뀐 곳 사이가 띄어쓰기나 두 글자 이하면 한 덩어리로 묶는다.
  function hunks(ops) {
    var segs = [], out = [];
    ops.forEach(function (op) {
      var last = segs[segs.length - 1];
      if (op[0] === 0) { if (last && last.eq != null) last.eq += op[1]; else segs.push({ eq: op[1] }); return; }
      if (!last || last.eq != null) { last = { o: "", n: "" }; segs.push(last); }
      if (op[0] < 0) last.o += op[1]; else last.n += op[1];
    });
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i], prev = out[out.length - 1], nx = segs[i + 1];
      if (s.eq != null && prev && prev.eq == null && nx && nx.eq == null && s.eq.replace(/\s/g, "").length <= 2 && !/\n/.test(s.eq)) {
        prev.o += s.eq + nx.o;
        prev.n += s.eq + nx.n;
        i++;
        continue;
      }
      out.push(s.eq != null ? { eq: s.eq } : { o: s.o, n: s.n });
    }
    return out;
  }
  function diffData(blk) { return blk._d || (blk._d = hunks(diffOps(blk.orig.text, blk.text))); }
  function diffState(blk) { return S.diff[blk.key] || (S.diff[blk.key] = { open: false, off: {} }); }
  function diffMerged(blk) {
    var st = diffState(blk);
    return diffData(blk).map(function (s, i) { return s.eq != null ? s.eq : st.off[i] ? s.o : s.n; }).join("");
  }
  function diffHtml(k) {
    var blk = S.blocks[k], st = diffState(blk), nh = 0;
    var body = diffData(blk).map(function (s, i) {
      if (s.eq != null) return esc(s.eq);
      nh++;
      var off = !!st.off[i];
      return '<span class="df-h' + (off ? " off" : "") + '">' + (s.o ? "<del>" + esc(s.o) + "</del>" : "") + (s.n ? "<ins>" + esc(s.n) + "</ins>" : "") +
        '<button type="button" class="df-tg" data-act="df-tg" data-k="' + k + '" data-h="' + i + '">' + (off ? "받기" : "원래대로") + "</button></span>";
    }).join("");
    return '<div class="df-bar"><b>바뀐 곳 ' + nh + "</b>" + (nh > 1 ? '<button type="button" class="link" data-act="df-all" data-k="' + k + '" data-v="0">모두 받기</button><button type="button" class="link" data-act="df-all" data-k="' + k + '" data-v="1">모두 원래대로</button>' : "") +
      '<span class="sp"></span><span class="df-n">' + esc(counts(diffMerged(blk))) + "</span></div>" +
      '<div class="df-t">' + body + "</div>" +
      '<div class="blk-a"><button type="button" class="chip sm" data-act="df-copy" data-k="' + k + '">합친 글 복사</button><button type="button" class="chip sm dd" data-act="df-save" data-k="' + k + '" aria-haspopup="menu" aria-expanded="false">합친 글 저장</button></div>';
  }
  function toggleDiff(k) {
    var blk = S.blocks[k];
    if (!blk || !blk.orig) return;
    var st = diffState(blk);
    st.open = !st.open;
    var btn = document.querySelector('[data-act="diff"][data-k="' + k + '"]'), el = $("df-" + k);
    if (st.open && !el && btn) { el = document.createElement("div"); el.className = "df"; el.id = "df-" + k; btn.closest(".blk").appendChild(el); }
    if (el) { if (st.open) el.innerHTML = diffHtml(k); else el.remove(); }
    if (btn) { btn.classList.toggle("on", st.open); btn.setAttribute("aria-expanded", String(st.open)); }
  }
  function diffToggle(b) {
    var k = +b.dataset.k, blk = S.blocks[k];
    if (!blk || !blk.orig) return;
    var st = diffState(blk), focus;
    if (b.dataset.act === "df-all") {
      st.off = {};
      if (b.dataset.v === "1") diffData(blk).forEach(function (s, i) { if (s.eq == null) st.off[i] = true; });
      focus = '[data-act="df-all"][data-v="' + b.dataset.v + '"]';
    } else {
      st.off[b.dataset.h] = !st.off[b.dataset.h];
      focus = '[data-act="df-tg"][data-h="' + b.dataset.h + '"]';
    }
    var el = $("df-" + k);
    if (el) { el.innerHTML = diffHtml(k); var f = el.querySelector(focus); if (f) f.focus(); }
  }

  // ---------- 내보내기: 텍스트, Word(.docx 를 직접 만든다), PDF(인쇄 화면) ----------
  function fileName(s) { return String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "내보내기"; }
  function saveBlob(blob, name) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 8000);
  }
  var CRC = null;
  function crc32(b) {
    if (!CRC) {
      CRC = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
    }
    var x = 0xffffffff;
    for (var i = 0; i < b.length; i++) x = CRC[(x ^ b[i]) & 0xff] ^ (x >>> 8);
    return (x ^ 0xffffffff) >>> 0;
  }
  // 압축하지 않고 담는 zip(파일 이름은 UTF-8)
  function zip(files, type) {
    var enc = new TextEncoder(), parts = [], central = [], off = 0, d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = typeof f.data === "string" ? enc.encode(f.data) : f.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true);
      c.setUint32(38, 0, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    });
    var size = central.reduce(function (s, a) { return s + a.length; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(4, 0, true); e.setUint16(6, 0, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, size, true); e.setUint32(16, off, true); e.setUint16(20, 0, true);
    return new Blob(parts.concat(central, [new Uint8Array(e.buffer)]), { type: type || "application/zip" });
  }
  function xmlEsc(s) {
    return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }
  // **굵게** 는 굵은 글씨로, 줄바꿈은 줄 넘김으로
  function wRuns(t, bold) {
    return String(t).split(/(\*\*[^*\n]+\*\*)/).map(function (seg) {
      if (!seg) return "";
      var b = bold;
      if (/^\*\*[^*\n]+\*\*$/.test(seg)) { seg = seg.slice(2, -2); b = true; }
      return seg.split("\n").map(function (ln, i) {
        return "<w:r>" + (b ? "<w:rPr><w:b/></w:rPr>" : "") + (i ? "<w:br/>" : "") + '<w:t xml:space="preserve">' + xmlEsc(ln) + "</w:t></w:r>";
      }).join("");
    }).join("");
  }
  // paras: [{ t: 글, s: 스타일(Title, Heading1, Heading2, Quote, Box, Meta), b: 굵게 }]
  function docxBlob(paras) {
    var W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    var body = paras.map(function (p) { return "<w:p>" + (p.s ? '<w:pPr><w:pStyle w:val="' + p.s + '"/></w:pPr>' : "") + wRuns(p.t, p.b) + "</w:p>"; }).join("");
    var st = function (id, name, ppr, rpr) { return '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' + (ppr ? "<w:pPr>" + ppr + "</w:pPr>" : "") + (rpr ? "<w:rPr>" + rpr + "</w:rPr>" : "") + "</w:style>"; };
    var styles = X + "<w:styles " + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="맑은 고딕" w:cs="Malgun Gothic"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="312" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      st("Title", "Title", '<w:spacing w:after="240"/>', '<w:b/><w:sz w:val="36"/><w:szCs w:val="36"/>') +
      st("Heading1", "heading 1", '<w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="26"/><w:szCs w:val="26"/>') +
      st("Heading2", "heading 2", '<w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="23"/><w:szCs w:val="23"/>') +
      st("Quote", "Quote", '<w:ind w:left="400"/>', '<w:color w:val="4E5968"/>') +
      st("Box", "Box", '<w:shd w:val="clear" w:color="auto" w:fill="F2F4F6"/><w:ind w:left="200" w:right="200"/>', "") +
      st("Meta", "Meta", "", '<w:color w:val="6B7684"/><w:sz w:val="18"/><w:szCs w:val="18"/>') + "</w:styles>";
    var doc = X + "<w:document " + W + "><w:body>" + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>';
    var R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
    return zip([
      { name: "[Content_Types].xml", data: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
      { name: "_rels/.rels", data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + 'officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: "word/_rels/document.xml.rels", data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + 'styles" Target="styles.xml"/></Relationships>' },
      { name: "word/document.xml", data: doc },
      { name: "word/styles.xml", data: styles }
    ], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }
  function textParas(t) { return String(t || "").replace(/\r\n/g, "\n").split("\n").filter(function (l) { return l.trim(); }).map(function (l) { return { t: l }; }); }
  // 마크다운을 Word 문단으로(표는 칸을 · 로 잇고, 첨삭본 상자는 회색 바탕)
  function mdParas(src) {
    var out = [], lines = String(src || "").replace(/\r\n/g, "\n").split("\n"), i = 0, m;
    var clean = function (s) { return s.replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)"); };
    while (i < lines.length) {
      var l = lines[i];
      if ((m = l.match(/^\s*```+\s*(.*)$/))) {
        var info = m[1].trim(), buf = [];
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) buf.push(lines[i++]);
        i++;
        if (/^(면접평가|이어서)/.test(info)) continue;
        if (info) out.push({ t: info, b: true });
        buf.forEach(function (x) { if (x.trim()) out.push({ t: x, s: "Box" }); });
        continue;
      }
      i++;
      if (!l.trim() || /^\s*(-{3,}|\*{3,})\s*$/.test(l) || /^\s*\|?\s*:?-{2,}[-:|\s]*$/.test(l)) continue;
      if ((m = l.match(/^(#{1,6})\s+(.*)$/))) { out.push({ t: clean(m[2]), s: "Heading2" }); continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) { out.push({ t: clean(l.trim().replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); }).join("  ·  ")) }); continue; }
      if ((m = l.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/))) { out.push({ t: (m[1].length >= 2 ? "    " : "") + (/\d/.test(m[2]) ? m[2] + " " : "• ") + clean(m[3]) }); continue; }
      if ((m = l.match(/^\s*>\s?(.*)$/))) { out.push({ t: clean(m[1]), s: "Quote" }); continue; }
      out.push({ t: clean(l) });
    }
    return out;
  }
  function fullWhen(iso) {
    var d = new Date(iso || "");
    return isNaN(d) ? "" : d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function exportBlock(blk, ext) {
    var name = fileName(((S.meta && S.meta.title) || "") + " " + blk.title);
    if (ext === "txt") saveBlob(new Blob(["﻿" + blk.text.replace(/\r?\n/g, "\r\n")], { type: "text/plain;charset=utf-8" }), name + ".txt");
    else saveBlob(docxBlob([{ t: blk.title, s: "Title" }].concat(textParas(blk.text))), name + ".docx");
  }
  function exportConv(kind) {
    var msgs = (S.conv && S.conv.messages) || [];
    if (!msgs.length) { toast("내보낼 대화가 없어요"); return; }
    var title = (S.meta && S.meta.title) || "대화", name = fileName(title);
    var who = function (m) { return (m.role === "user" ? "나" : "Claude") + " · " + fullWhen(m.at); };
    if (kind === "md") {
      var md = "# " + title + "\n\n" + msgs.map(function (m) { return "## " + who(m) + "\n\n" + String(m.text || "").trim() + "\n"; }).join("\n");
      saveBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), name + ".md");
      return;
    }
    var paras = [{ t: title, s: "Title" }, { t: fullWhen(nowIso()) + " 내보냄", s: "Meta" }];
    msgs.forEach(function (m) {
      paras.push({ t: who(m), s: "Heading1" });
      paras = paras.concat(m.role === "user" ? textParas(m.text) : mdParas(m.text));
    });
    saveBlob(docxBlob(paras), name + ".docx");
  }
  function printConv() {
    var msgs = (S.conv && S.conv.messages) || [];
    if (!msgs.length) { toast("내보낼 대화가 없어요"); return; }
    var title = (S.meta && S.meta.title) || "대화";
    var html = '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>' + esc(title) + "</title><style>" +
      "body{font-family:'Pretendard Variable',Pretendard,system-ui,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#191f28;max-width:760px;margin:32px auto;padding:0 20px;line-height:1.7;font-size:14.5px;word-break:keep-all}" +
      "h1{font-size:24px;margin:0 0 4px}.meta{color:#6b7684;font-size:12px;margin:0 0 24px}.m{margin:0 0 22px;break-inside:auto}.who{font-size:12px;font-weight:700;color:#6b7684;margin:0 0 6px;border-top:1px solid #e5e8eb;padding-top:10px}" +
      ".me .t{white-space:pre-wrap;background:#f2f4f6;border-radius:10px;padding:10px 14px}h3{font-size:16px;margin:16px 0 6px}h4{font-size:15px;margin:14px 0 6px}p{margin:0 0 8px}ul,ol{margin:0 0 8px;padding-left:22px}" +
      "table{border-collapse:collapse;font-size:13px;margin:0 0 10px}th,td{border:1px solid #d1d6db;padding:5px 8px;text-align:left;vertical-align:top}blockquote{margin:0 0 8px;padding:2px 12px;border-left:3px solid #d1d6db;color:#4e5968}" +
      "pre{background:#f2f4f6;border-radius:8px;padding:10px;white-space:pre-wrap}code{font-size:13px}.blk{border:1px solid #d1d6db;border-radius:10px;margin:10px 0;break-inside:avoid}.blk-h{display:flex;justify-content:space-between;gap:10px;padding:8px 12px;border-bottom:1px solid #e5e8eb;font-size:13px}" +
      ".blk-t{white-space:pre-wrap;padding:10px 12px}.pick-o{display:flex;flex-wrap:wrap;gap:6px}.pick-o button{font:inherit;font-size:13px;border:1px solid #d1d6db;background:#fff;border-radius:8px;padding:4px 10px;color:#191f28}" +
      "a{color:#1b64da}@page{margin:16mm}</style></head><body><h1>" + esc(title) + '</h1><p class="meta">' + esc(fullWhen(nowIso())) + " 내보냄</p>" +
      msgs.map(function (m) {
        return '<div class="m ' + (m.role === "user" ? "me" : "ai") + '"><p class="who">' + esc((m.role === "user" ? "나" : "Claude") + " · " + fullWhen(m.at)) + "</p>" +
          (m.role === "user" ? '<div class="t">' + esc(m.text || "") + "</div>" : '<div class="t">' + md(m.text, false, true) + "</div>") + "</div>";
      }).join("") + "</body></html>";
    var w = window.open("", "_blank");
    if (!w) { toast("새 창을 열지 못했어요. 팝업을 허용해 주세요"); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(function () { try { w.print(); } catch (e) {} }, 400);
  }

  // ---------- 다른 화면에서 들어올 때: #match=공고, #iv(모의 면접) ----------
  async function startMatch(raw) {
    var id = raw;
    try { id = decodeURIComponent(raw); } catch (e) {}
    history.replaceState(null, "", location.pathname + location.search);
    S.newFolder = "";
    viewConv("");
    var p = null;
    try { p = ((await getPostings(true)) || []).find(function (x) { return x.id === id; }) || null; } catch (e) {}
    if (!p) { var f = cqGet("fav")[id]; p = f && f.snap ? f.snap : null; }
    if (S.cur || S.view !== "conv" || location.hash) return;  // 그 사이에 다른 화면으로 갔다
    if (!p) { toast("공고를 찾지 못했어요"); return; }
    sendJob({ text: "이 공고와 내 서류를 맞춰 봐 줘. 맞는 경험, 부족한 점, 지원할 때 강조할 점을 알려 줘.\n\n회사: " + (p.company || "") + "\n공고: " + (p.title || "") +
      "\n링크: " + (p.url || "") + "\n마감: " + (p.deadline || p.deadline_text || "정해지지 않음") });
  }
  async function startIv() {
    var d = null;
    try { d = JSON.parse(sessionStorage.getItem(PRE + "cq.iv") || "null"); sessionStorage.removeItem(PRE + "cq.iv"); } catch (e) {}
    history.replaceState(null, "", location.pathname + location.search);
    var f = S.folders.find(function (x) { return x.name === "모의 면접"; });
    S.newFolder = f ? f.id : "";
    viewConv("");
    if (!d || typeof d !== "object" || !(d.question || d.answer)) return;
    if (!f && S.folders.length < 60) {  // 모의 면접 폴더가 없으면 만든다
      var fid = newId();
      saveFolders(S.folders.concat({ id: fid, name: "모의 면접" }));
      await S.fchain;
      if (S.cur || S.view !== "conv" || location.hash) return;
      S.newFolder = S.folders.some(function (x) { return x.id === fid; }) ? fid : "";
      headState();
      renderList();
    }
    if (S.cur || S.view !== "conv" || location.hash) return;
    var secs = Math.round(Number(d.secs) || 0);
    sendJob({
      text: "면접 답변 평가해 줘\n\n질문: " + String(d.question || "").trim() + "\n내 답변: " + String(d.answer || "").trim(),
      iv: { type: d.type || "", question: String(d.question || "").slice(0, 500), source: d.source || "" },
      voice: secs > 0 ? { secs: secs, chars: Number(d.chars) || nonSpace(d.answer) } : null
    });
  }


  // ---------- 공고가 붙은 대화: 공고 화면의 지원 준비 단추(#prep), 이력서 만들기 ----------
  function postClean(d) {
    function s(v, n) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n); }
    var p = { id: s(d.id, 80), company: s(d.company, 60), cid: s(d.company_id || d.cid, 80), title: s(d.title, 200), url: s(d.url, 500),
      deadline: s(d.deadline, 10), dtext: s(d.deadline_text || d.dtext, 40), job: s(d.job, 20), career: s(d.career, 40) };
    if (!/^https?:\/\//.test(p.url)) p.url = "";
    Object.keys(p).forEach(function (k) { if (!p[k]) delete p[k]; });
    return p.company ? p : null;
  }
  // 지금 대화에 붙은 공고: 첫 질문에 붙어 서버에 저장된다. 아직 보내지 않은 새 질문이면 붙여 둔 공고
  function convPost() {
    var ms = (S.conv && S.conv.messages) || [];
    for (var i = 0; i < ms.length; i++) if (ms[i].role === "user" && ms[i].post && ms[i].post.company) return ms[i].post;
    var j = S.outbox.find(function (x) { return x.id === S.cur && x.post; });
    return j ? j.post : S.cur ? null : S.post;
  }
  // 대화 머리 아래 한 줄: 회사, 공고, 마감
  function postBar() {
    var box = $("cv-post");
    if (!box) return;
    var p = convPost();
    box.hidden = !p;
    if (!p) { box.innerHTML = ""; return; }
    if (S.cur && S.meta && S.meta.id === S.cur) linkConv(p, S.cur, S.meta.title);
    var fv = p.id && cqGet("fav")[p.id];
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.deadline || ""), left = null, dl = p.dtext || "";
    if (m) {
      var t = new Date(Date.now() + KST), day = Date.UTC(+m[1], +m[2] - 1, +m[3]);
      left = Math.round((day - Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())) / 86400000);
      dl = +m[2] + "." + m[3] + "(" + DOWS[new Date(day).getUTCDay()] + ")";
    }
    box.innerHTML = (p.cid ? '<a class="cp-co" href="company.html?id=' + encodeURIComponent(p.cid) + '" target="_blank" rel="noopener" title="기업조사와 회사 정보">' + esc(p.company) + "</a>" : '<b class="cp-co">' + esc(p.company) + "</b>") +
      (p.url ? '<a class="cp-t" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.title || "공고 보기") + "</a>" : '<span class="cp-t">' + esc(p.title || "") + "</span>") +
      (left === null ? "" : '<span class="cp-dd' + (left < 0 ? " end" : left <= 3 ? " hot" : "") + '">' + (left < 0 ? "마감" : left ? "D-" + left : "오늘 마감") + "</span>") +
      (dl ? '<span class="cp-dl">' + esc(dl) + "</span>" : "") +
      (fv ? '<a class="cp-st" href="saved.html#p-' + encodeURIComponent(p.id) + '" target="_blank" rel="noopener" title="지원 현황에서 보기">' + esc(fv.state || "관심") + "</a>" : "") +
      (S.cur ? "" : '<button type="button" class="cp-x" data-act="post-x" aria-label="공고 떼기">×</button>');
  }
  // 새 질문을 그 회사 폴더에 넣는다. '회사별' 폴더가 있으면 그 아래에서 찾는다. 없으면 이름만 적어 두고 질문을 보낼 때 만든다(deliver)
  function folderNamed(name) {
    var top = S.folders.find(function (x) { return !x.parent && x.name === "회사별"; });
    return S.folders.find(function (x) { return x.name === name && (top ? x.parent === top.id : !x.parent); }) || S.folders.find(function (x) { return x.name === name; });
  }
  async function makeFolder(name) {
    var f = folderNamed(name);
    if (!f && S.folders.length < 60) {
      var fid = newId(), top = S.folders.find(function (x) { return !x.parent && x.name === "회사별"; });
      saveFolders(S.folders.concat(top ? { id: fid, name: name, parent: top.id } : { id: fid, name: name }));
      await S.fchain;
      f = S.folders.find(function (x) { return x.id === fid; });
    }
    if (f) openFolder(f.id);
    return f ? f.id : "";
  }
  function companyFolder(p) {
    var name = p.company.slice(0, 30), f = folderNamed(name);
    S.newFolder = f ? f.id : "";
    S.mkFolder = f ? "" : name;
    if (f) openFolder(f.id);
    headState();
    renderList();
  }
  // 공고(없으면 관심 회사)에 이 대화를 적어 둔다. 공고 화면과 지원 현황의 "이어서 하기"가 이걸 본다. 최근 다섯 개
  function linkConv(p, id, title) {
    var name = p.id ? "fav" : "favco", key = p.id || p.cid, v = key && cqGet(name)[key];
    if (!v || !S.cqLoaded) return;   // 서버 것을 받은 뒤에만 적는다(다른 기기에서 지운 별이 되살아나지 않게)
    var list = Array.isArray(v.convs) ? v.convs : [], old = list.find(function (x) { return x.id === id; }), t = String(title || "").slice(0, 60);
    if (old && old.t === t) return;
    var m = S.convs.find(function (c) { return c.id === id; }), row = { id: id, t: t, at: (m && m.created) || (old && old.at) || new Date().toISOString() };
    cqSet(name, key, Object.assign({}, v, { convs: list.filter(function (x) { return x.id !== id; }).concat(row)
      .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }).slice(0, 5) }));
  }
  function unlinkConv(id) {
    ["fav", "favco"].forEach(function (name) {
      var all = cqGet(name);
      Object.keys(all).forEach(function (k) {
        var l = all[k] && all[k].convs;
        if (!Array.isArray(l) || !l.some(function (x) { return x.id === id; })) return;
        var v = Object.assign({}, all[k], { convs: l.filter(function (x) { return x.id !== id; }) });
        if (!v.convs.length) delete v.convs;
        cqSet(name, k, v);
      });
    });
  }
  function newWithPost(p) {
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    S.post = p;
    S.keepPost = true;
    S.newFolder = "";
    viewConv("");
    renderList();
  }
  function startPrep() {
    var d = null;
    try { d = JSON.parse(sessionStorage.getItem(PRE + "cq.prep") || "null"); sessionStorage.removeItem(PRE + "cq.prep"); } catch (e) {}
    var p = d && typeof d === "object" ? postClean(d) : null;
    newWithPost(p);
    if (!p) return;
    // 전에 여기서 채워 준 글을 손대지 않은 채 두었으면 치운다(문항을 두 번 고르면 두 문항이 겹쳐 쌓이지 않게)
    var q = $("q"), auto = store("chat-prep-fill");
    if (q && auto && q.value === auto) { q.value = ""; q.dispatchEvent(new Event("input")); }
    if (d.kind === "resume") { resumeForm(p); return; }
    companyFolder(p);
    if (d.kind === "ask") { if ($("q")) $("q").focus(); }
    else if (d.kind === "match") sendJob({ text: p.company + " 공고와 내 서류를 맞춰 봐 줘. 공고가 요구하는 것과 내 경험을 짝지어 맞음, 약함, 없음으로 나눈 표부터 보여 줘" });
    else if (d.kind === "iv") sendJob({ text: p.company + (p.id ? " 공고로" : " 품질 직무로") + " 모의 면접 5문항 해 줘. 한 문항씩 물어봐 줘" });
    else {
      var ask = String(d.q || "").replace(/\s+/g, " ").trim().slice(0, 1000), lim = Math.round(Number(d.limit)) || 0;
      fillPrompt(p.company + " 자기소개서를 같이 써 줘\n문항: " + ask + (ask && lim ? "\n글자 수: " + lim.toLocaleString() + "자" : ""));
      if ($("q")) store("chat-prep-fill", $("q").value);
    }
  }
  // 이력서 만들기: 공고, 바탕 서류, 양식을 고르면 새 대화에서 짝 맞춤 표(공고 없이면 경험 정리)부터 만든다
  var RF_DONE = { "최종 합격": 1, "불합격": 1 };
  function rfChip(name, value, text, on, tip) {
    return '<label class="rf-f"' + (tip ? ' title="' + esc(tip) + '"' : "") + '><input type="checkbox" name="' + name + '" value="' + esc(value) + '"' + (on ? " checked" : "") + "><span>" + esc(text) + "</span></label>";
  }
  // 접어 두는 칸: 닫혀 있을 때는 제목 아래에 sum 한 줄만 보인다
  function rfFold(id, title, open, shut, sum, inner) {
    return '<details class="rf-more" id="' + id + '"><summary><span class="rf-mt">' + title + '</span><span class="rf-ch"><i>' + open + "</i><i>" + shut + "</i></span>" + sum + "</summary>" + inner + "</details>";
  }
  function resumeForm(post) {
    var fav = cqGet("fav");
    // 지원한 공고(지원함, 서류 합격, 면접)가 위, 그다음 관심, 결과가 나온 공고가 맨 아래. 같은 묶음 안에서는 최근에 만진 것부터
    var list = Object.keys(fav).map(function (id) {
      var v = fav[id] || {}, p = v.snap ? postClean(Object.assign({}, v.snap, { id: id })) : null;
      return p ? { p: p, st: v.state || "관심", g: !v.state ? 1 : RF_DONE[v.state] ? 2 : 0, u: String(v.u || v.at || "") } : null;
    }).filter(Boolean).sort(function (a, b) { return a.g - b.g || (a.u < b.u ? 1 : a.u > b.u ? -1 : 0); });
    // 지원 준비 단추나 공고가 붙은 대화에서 열었으면 그 공고, 아니면 공고 없이
    var pick = post ? list.findIndex(function (x) { return x.p.id && x.p.id === post.id; }) : -1;
    if (post && pick < 0) { list.unshift({ p: post, st: "", g: 0, u: "" }); pick = 0; }
    // 넣을 항목: 지난번에 켜 둔 항목을 기억한다. 처음 항목에 없는 이름은 직접 추가한 항목
    var saved = null;
    try { saved = (localStorage.getItem(PRE + "chat-resume-items") || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean); } catch (e) {}
    if (!saved || !saved.length) saved = null;
    var items = RESUME_ITEMS.concat((saved || []).filter(function (x) { return RESUME_ITEMS.indexOf(x) < 0; })).slice(0, 20);
    openModal("이력서 만들기", '<form class="cq-form" id="rf">' +
      '<div class="cq-lab">맞출 공고<div class="rf-posts" id="rf-p" role="radiogroup" aria-label="맞출 공고">' +
        '<label class="rf-row"><input type="radio" name="rf-p" value="base"' + (pick < 0 ? " checked autofocus" : "") + '><span class="t"><span class="nm">공고 없이</span></span><span class="s">어느 회사에나 낼 공통 이력서</span></label>' +
        list.map(function (x, i) {
          return '<label class="rf-row"><input type="radio" name="rf-p" value="' + i + '"' + (i === pick ? " checked autofocus" : "") + '><span class="t"><span class="nm">' + esc(x.p.company) + "</span>" +
            (x.st ? '<em class="rf-st' + (x.g ? "" : " go") + '">' + esc(x.st) + "</em>" : "") + '</span><span class="s">' + esc(x.p.title || "공고 제목 없음") + "</span></label>";
        }).join("") + "</div>" +
        (list.length ? "" : '<p class="cq-sub rf-tip">공고에 맞추려면 공고 화면의 지원 준비에서 이력서를 눌러요</p>') + "</div>" +
      rfFold("rf-body-l", "공고 내용 붙여 넣기", "열기", "접기", '<span class="rf-sum">안 넣어도 돼요. 비워 두면 공고 링크에서 읽어요</span>',
        '<textarea class="cq-ta" id="rf-body" rows="4" maxlength="20000" placeholder="주요 업무, 자격 요건, 우대 사항" aria-label="공고 내용"></textarea>') +
      rfFold("rf-docs-l", '바탕 서류<span class="rf-n" id="rf-docs-n"></span>', "고르기", "접기", '<span class="rf-sum" id="rf-docs-sum">불러오는 중</span>',
        '<div class="rf-dlist" id="rf-docs"></div>' +
        '<div class="rf-dfoot"><button type="button" class="chip sm" id="rf-docs-all">전부 끄기</button><button type="button" class="chip sm" data-rf-docs>서류 추가</button></div>') +
      '<div class="cq-lab" id="rf-docs-none" hidden><span class="rf-lh"><span>바탕 서류</span><button type="button" class="rf-ch" data-rf-docs>서류 추가</button></span>' +
        '<span class="cq-sub rf-tip">내 서류에 이력서나 자기소개서를 넣으면 여기서 골라 쓸 수 있어요</span></div>' +
      '<div class="cq-lab">양식<div class="rf-forms" role="radiogroup" aria-label="양식">' + FORMS.map(function (x, i) {
        return '<label class="rf-f"><input type="radio" name="rf-form" value="' + x[0] + '"' + (i === 0 ? " checked" : "") + "><span>" + x[1] + "</span></label>";
      }).join("") + "</div></div>" +
      rfFold("rf-items-l", '넣을 항목<span class="rf-n" id="rf-items-n"></span>', "바꾸기", "접기", '<span class="rf-sum" id="rf-items-sum"></span>',
        '<div class="rf-chips" id="rf-items">' + items.map(function (x) { return rfChip("rf-item", x, x, !saved || saved.indexOf(x) >= 0); }).join("") + "</div>" +
        '<div class="rf-add"><input class="de-in sm" id="rf-item-new" maxlength="30" placeholder="항목 추가  예) 수상 내역" aria-label="항목 추가" enterkeyhint="done"><button type="button" class="chip sm" id="rf-item-add">추가</button></div>') +
      '<label class="cq-lab" id="rf-file-l" hidden>양식 파일<input type="file" id="rf-file" accept=".hwpx,.hwp"></label>' +
      '<p class="cq-sub rf-tip" id="rf-how"></p>' +
      '<p class="cq-err" id="rf-err" hidden></p>' +
      '<div class="cq-foot"><span class="sp"></span><button type="button" class="chip sm" data-close>취소</button><button class="btn sm" type="submit">만들기</button></div></form>', function (md) {
      var el = function (q) { return md.el.querySelector(q); };
      var all = function (q) { return Array.prototype.slice.call(md.el.querySelectorAll(q)); };
      function form() { return (el('input[name="rf-form"]:checked') || {}).value || "new"; }
      function pv() { return (el('input[name="rf-p"]:checked') || {}).value || "base"; }
      function onItems() { return all('input[name="rf-item"]:checked').map(function (x) { return x.value; }); }
      function paint() {
        var base = pv() === "base", fm = form(), it = onItems(), d = all('input[name="rf-doc"]'), dn = d.filter(function (x) { return x.checked; }).length;
        el("#rf-body-l").hidden = base;
        el("#rf-items-l").hidden = fm !== "new";
        el("#rf-file-l").hidden = fm === "new";
        el("#rf-file").setAttribute("accept", fm === "docx" ? ".docx" : ".hwpx,.hwp");
        el("#rf-items-n").textContent = it.length + "개";
        el("#rf-items-sum").textContent = it.join(", ") || "고른 항목이 없어요";
        el("#rf-docs-n").textContent = !d.length ? "" : dn === d.length ? d.length + "개 모두" : d.length + "개 중 " + dn + "개";
        if (d.length) {
          // 접혀 있을 때 보이는 한 줄: 모두 골랐으면 종류별 수, 일부만 골랐으면 고른 서류 이름
          var onD = d.filter(function (x) { return x.checked; });
          el("#rf-docs-sum").textContent = !onD.length ? "고른 서류가 없어요" : onD.length === d.length ?
            KINDS.map(function (k) { var c = d.filter(function (x) { return x.dataset.k === k; }).length; return c ? k + " " + c + "개" : ""; }).filter(Boolean).join(", ") :
            onD.slice(0, 3).map(function (x) { return x.dataset.t; }).join(", ") + (onD.length > 3 ? " 외 " + (onD.length - 3) + "개" : "");
          el("#rf-docs-all").textContent = onD.length === d.length ? "전부 끄기" : "전부 켜기";
        }
        el("#rf-how").textContent = (base ? "먼저 경험 정리를 보여 주고, 확인한 뒤 " : "먼저 공고와 내 경험을 맞춘 표를 보여 주고, 앞세울 경험을 고른 뒤 ") + (fm === "new" ? "Word 파일로 만들어요" : "올린 양식에 채워요");
      }
      function err(t) { var e = el("#rf-err"); e.textContent = t; e.hidden = false; }
      // 적어 둔 항목을 단추로 넣는다. 같은 이름이 있으면 그 단추를 켠다
      function addItem() {
        var inp = el("#rf-item-new"), v = inp.value.replace(/[,\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
        inp.value = "";
        if (!v) return;
        var same = all('input[name="rf-item"]').filter(function (b) { return b.value === v; })[0];
        if (same) same.checked = true;
        else if (all('input[name="rf-item"]').length < 20) el("#rf-items").insertAdjacentHTML("beforeend", rfChip("rf-item", v, v, true));
        paint();
      }
      md.el.addEventListener("change", function (ev) {
        if (ev.target && ev.target.name === "rf-doc") noneOk = false;
        paint();
      });
      paint();
      var cur = el('input[name="rf-p"]:checked');
      if (cur && pick > 2) cur.closest(".rf-row").scrollIntoView({ block: "nearest" });
      el("#rf-item-add").addEventListener("click", function () { addItem(); el("#rf-item-new").focus(); });
      el("#rf-item-new").addEventListener("keydown", function (ev) {
        if (ev.key !== "Enter") return;
        ev.preventDefault();               // 창이 그대로 보내지지 않게
        if (!ev.isComposing && ev.keyCode !== 229) addItem();
      });
      // 바탕 서류: 내 서류가 종류별(이력서, 경험 정리, 자기소개서, 기타) 목록으로 나온다. 처음에는 모두 꺼 두고, 눌러서 고른다.
      // 서류가 많아도 창이 길어지지 않게 목록은 안에서 굴리고, 고른 뒤에는 한 줄로 접을 수 있다.
      // 가지고 있던 목록으로 먼저 그리고, 다른 기기에서 넣은 서류가 있으면 다시 그린다
      var shown = false, noneOk = false;
      function drawDocs(d) {
        var box = el("#rf-docs"), on = {}, by = {};
        if (!box) return;
        all('input[name="rf-doc"]:checked').forEach(function (b) { on[b.value] = 1; });
        d.slice(0, 60).forEach(function (x) { var k = KINDS.indexOf(x.kind) >= 0 ? x.kind : "기타"; (by[k] = by[k] || []).push(x); });
        box.innerHTML = KINDS.filter(function (k) { return by[k]; }).map(function (k) {
          return '<div class="rf-h">' + esc(k) + "</div>" + by[k].map(function (x) {
            var t = firstLine(x.title || k, 40), day = when(x.updated);
            return '<label class="rf-row"><input type="checkbox" name="rf-doc" value="' + esc(x.id) + '" data-k="' + esc(k) + '" data-t="' + esc(t) + '"' + (on[x.id] ? " checked" : "") + '><span class="t">' + esc(t) +
              '</span><span class="s">' + esc(num(Array.from(x.text || "").length)) + "자" + (day ? ", " + esc(day) : "") + "</span></label>";
          }).join("");
        }).join("");
        el("#rf-docs-l").hidden = !d.length;
        el("#rf-docs-none").hidden = !!d.length;
        if (d.length && !shown) { shown = true; el("#rf-docs-l").open = true; }   // 골라야 하니 처음에는 펼쳐 둔다
        paint();
      }
      el("#rf-docs-all").addEventListener("click", function () {
        var d = all('input[name="rf-doc"]'), on = d.some(function (x) { return !x.checked; });
        d.forEach(function (x) { x.checked = on; });
        noneOk = false;
        paint();
      });
      function docSig(d) { return d.map(function (x) { return x.id + "|" + (x.title || ""); }).join("\n"); }
      var had = S.docs ? docSig(S.docs) : null;
      if (S.docs) drawDocs(S.docs);
      getDocs(true).then(function (d) { if (docSig(d) !== had) drawDocs(d); }).catch(function () { var l = el("#rf-docs-l"); if (l && had === null) l.hidden = true; });
      md.el.addEventListener("click", function (ev) {
        if (!ev.target.closest("[data-rf-docs]")) return;
        md.close();
        location.hash = "#doc-new";       // 내 서류의 서류 추가 화면
      });
      el("form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        el("#rf-err").hidden = true;      // 칸을 고칠 때 지우면 단추가 밀려 헛눌린다
        var v = pv(), x = v === "base" ? null : list[+v], p = x ? x.p : null;
        var fm = form(), file = fm === "new" ? null : el("#rf-file").files[0];
        if (fm !== "new") {
          if (!file) { err("양식 파일을 골라 주세요"); return; }
          var ext = (file.name.split(".").pop() || "").toLowerCase();
          if (fm === "hwpx" && ext === "hwp") { err("한글에서 '다른 이름으로 저장'으로 hwpx 파일로 바꿔서 올려 주세요"); return; }
          if (ext !== fm) { err(fm + " 파일을 골라 주세요"); return; }
          if (!file.size || file.size > MAX_FILE) { err("20MB까지 올릴 수 있어요"); return; }
        }
        if (fm === "new") addItem();      // 적어 두고 추가를 누르지 않은 항목
        var want = fm === "new" ? onItems().join(", ") : "";
        if (fm === "new" && !want) { el("#rf-items-l").open = true; err("넣을 항목을 하나 이상 골라 주세요"); return; }
        var boxes = all('input[name="rf-doc"]'), on = boxes.filter(function (b) { return b.checked; });
        // 하나도 고르지 않았으면 한 번 알리고, 다시 누르면 서류 없이 만든다
        if (boxes.length && !on.length && !noneOk) { noneOk = true; el("#rf-docs-l").open = true; err("고른 서류가 없어요. 서류 없이 물어보면서 만들려면 만들기를 한 번 더 눌러요"); return; }
        if (fm === "new") { try { localStorage.setItem(PRE + "chat-resume-items", want); } catch (e) {} }
        // 모두 골랐으면 보내지 않는다(나중에 넣은 서류도 쓰게). 하나도 안 골랐으면 빈 목록을 보낸다
        var docs = boxes.length && on.length < boxes.length ? on.map(function (b) { return { id: b.value, title: firstLine(b.dataset.t, 24) }; }) : null;
        var body = v === "base" ? "" : el("#rf-body").value.replace(/\r\n/g, "\n").trim();
        md.close();
        startResume(p, fm, file, want, body, docs);
      });
    });
  }
  function startResume(p, fm, file, want, body, docs) {
    newWithPost(p);
    if (p) companyFolder(p);
    var r = p ? { form: fm } : { form: fm, base: true };
    if (docs) r.docs = docs.map(function (d) { return d.id; });
    var names = !docs ? "" : !docs.length ? "고르지 않음" : docs.slice(0, 8).map(function (d) { return d.title; }).join(", ") + (docs.length > 8 ? " 외 " + (docs.length - 8) + "개" : "");
    // 첫 줄이 대화 제목이 된다
    sendJob({
      text: (p ? p.company + " " : "") + "이력서 생성" + (p && p.title ? "\n공고: " + p.title : "") + "\n양식: " + (FORM_TEXT[fm] || FORM_TEXT["new"]) + (want ? "\n넣을 항목: " + want : "") +
        (names ? "\n바탕 서류: " + names : "") + (body ? "\n\n공고 본문\n" + body : ""),
      att: file ? [{ file: file }] : [], resume: r
    });
  }

  if ($("go-resume")) $("go-resume").addEventListener("click", function () { document.body.classList.remove("side-open"); resumeForm(convPost()); });

  // ---------- 버튼 ----------
  document.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t && t.classList && t.classList.contains("gq-t")) { grow(t); askPut(+t.dataset.i, t.value); }
  });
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
    if (act === "copy-all") { copy((msgs[+b.dataset.i] || {}).text || ""); return; }
    if (act === "copy-pre") { var pre = b.closest(".pre"); pre = pre && pre.querySelector("pre"); if (pre) copy(pre.textContent); return; }
    if (act === "dl") { download(b.dataset.path, b.dataset.name); return; }
    if (act === "att-x") { var ax = S.att.splice(+b.dataset.i, 1)[0]; if (ax && ax.url) URL.revokeObjectURL(ax.url); renderAtt(); return; }
    if (act === "img") { var il = convImages(), ii = il.findIndex(function (x) { return x.path === b.dataset.path; }); lightbox(ii >= 0 ? il : [{ path: b.dataset.path, name: b.getAttribute("aria-label") }], Math.max(0, ii), b); return; }
    if (act === "img-att") {
      var al = [], ai = 0;
      S.att.forEach(function (a, i) { var f = a.file || a.up; if (!isImg(f)) return; if (i === +b.dataset.i) ai = al.length; al.push(a.url ? { url: a.url, name: f.name } : { path: f.path, name: f.name }); });
      lightbox(al, ai, b);
      return;
    }
    if (act === "ref-x") { S.refs.splice(+b.dataset.i, 1); renderAtt(); return; }
    if (act === "plan-x") { S.plan = false; renderAtt(); return; }
    if (act === "post-x") { S.post = null; S.mkFolder = ""; headState(); postBar(); return; }
    if (act === "grill-x") { S.grill = false; renderAtt(); return; }
    if (act === "gq-o") { askFill(+b.dataset.i, b.classList.contains("on") ? "" : b.dataset.t); return; }
    if (act === "gq-rec") { var ga = askSaved(); S.gqs.qs.forEach(function (x, i) { if (x.rec && !(ga[i] || "").trim()) askFill(i, x.rec); }); return; }
    if (act === "gq-go" || act === "gq-stop") { askSend(act === "gq-stop"); return; }
    if (act === "plus") { plusMenu(b); return; }
    if (act === "q-pick") { openMenu(b, pickItems, { right: true, label: "모델과 사고 강도", cls: "pk" }); return; }
    if (act === "mic") { toggleVoice(); return; }
    if (act === "h-more") { convMenu(b); return; }
    if (act === "chk-menu") { checkMenu(b, S.blocks[+b.dataset.k]); return; }
    if (act === "save-menu") { saveMenu(b, S.blocks[+b.dataset.k]); return; }
    if (act === "diff") { toggleDiff(+b.dataset.k); return; }
    if (act === "df-tg" || act === "df-all") { diffToggle(b); return; }
    if (act === "df-copy") { var dk = S.blocks[+b.dataset.k]; copy(diffMerged(dk)); return; }
    if (act === "df-save") { var dk2 = S.blocks[+b.dataset.k]; saveMenu(b, { title: dk2.title, text: diffMerged(dk2) }); return; }
    if (act === "nq") { b.disabled = true; sendJob({ text: b.dataset.t }); return; }
    if (act === "pick") { if (!b.disabled) { b.classList.add("on"); sendJob({ text: b.dataset.t }); } return; }
    if (act === "fork") { forkAt(msgs[+b.dataset.i]); return; }
    if (act === "prev") { showPrev(+b.dataset.i); return; }
    if (act === "steps") { showSteps(+b.dataset.i); return; }
    if (act === "prev-copy") { var pu = msgs[+b.dataset.i], pa = pu && Array.isArray(pu.prev) ? pu.prev[+b.dataset.k] : null; if (pa) copy(pa.text || ""); return; }
    if (act === "to-prompt") { var pm = msgs[+b.dataset.i]; promptForm({ label: firstLine(pm.text, 20), text: pm.text || "" }); return; }
    if (act === "mem-forget") { forgetMem(b.dataset.id); return; }
    if (act === "cont-new") { continueNew(); return; }
    if (/^(mem|bk|sc)-/.test(act)) { pageAct(act, b); return; }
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
        var lu = ((S.conv && S.conv.messages) || []).filter(function (x) { return x.role === "user"; }).pop();
        var body = act === "regen" ? { regen: true, model: curModel(), effort: msgEffort(lu) } : {};
        var rid = S.cur, rr2 = await api("POST", "/conv/" + rid + "/retry", body);
        if (S.cur !== rid) { upsertMeta(rr2.meta); renderList(); return; }
        apply(rr2, true);
      } catch (e) { toast(e.message); b.disabled = false; }
      return;
    }
    if (act === "q-now") {  // 쓰던 답을 멈추고 이 질문부터 답한다
      b.disabled = true;
      try {
        var nid = S.cur, rn = await api("POST", "/conv/" + nid + "/queue/" + b.dataset.id + "/now");
        if (S.cur !== nid) { upsertMeta(rn.meta); renderList(); return; }
        if (!rn.found) { toast("이미 답을 쓰기 시작한 질문이에요"); loadConv(nid); return; }
        if (!rn.stopping) { apply(rn, true); return; }
        S.conv = rn.conv;
        S.stopping = true;
        renderMsgs();
        clearTimeout(S.convT);
        S.convT = setTimeout(pollConv, 1500);
      } catch (e) { toast(e.message); b.disabled = false; }
      return;
    }
    if (act === "q-x" || act === "q-edit") {
      var item = ((S.conv && S.conv.queue) || []).find(function (x) { return x.id === b.dataset.id; });
      b.disabled = true;
      try {
        var qid = S.cur, rq = await api("DELETE", "/conv/" + qid + "/queue/" + b.dataset.id);
        if (S.cur !== qid) return;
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
          (item.refs || []).forEach(function (id) { if (S.refs.indexOf(id) < 0 && S.refs.length < MAX_REFS) S.refs.push(id); });
          if (item.plan) S.plan = true;
          if (item.grill) S.grill = true;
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
    if (act === "f-menu") { folderMenu(b); return; }
    if (act === "f-add") {  // 이 폴더 안에서 새 질문
      S.newFolder = b.dataset.fid;
      openFolder(S.newFolder);
      document.body.classList.remove("side-open");
      if (location.hash) location.hash = ""; else route();
      return;
    }
    if (/^f-(rename|sub|out|guide|del)$/.test(act)) { folderAct(act, b.dataset.fid); return; }
    if (act === "rename") { renameConv(); return; }
    if (act === "del") { deleteConv(); return; }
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

  async function renameConv() {
    var t = window.prompt("새 제목", (S.meta && S.meta.title) || "");
    if (!t || !t.trim()) return;
    try {
      var rr = await api("PATCH", "/conv/" + S.cur, { title: t.trim() });
      S.meta = rr.meta; upsertMeta(rr.meta); if ($("cv-title")) $("cv-title").textContent = rr.meta.title; renderList();
    } catch (e) { toast(e.message); }
  }
  async function deleteConv() {
    if (!window.confirm("이 대화를 지울까요?")) return;
    try {
      await api("DELETE", "/conv/" + S.cur);
      unlinkConv(S.cur);
      S.convs = S.convs.filter(function (c) { return c.id !== S.cur; });
      store("chat-draft-" + S.cur, null);
      S.newFolder = "";
      location.hash = "";
      route();
    } catch (e) { toast(e.message); }
  }

  $("new").addEventListener("click", function () {
    S.newFolder = "";
    document.body.classList.remove("side-open");
    if (location.hash) location.hash = ""; else route();
  });
  $("scrim").addEventListener("click", function () { document.body.classList.remove("side-open"); });
  // 좁은 화면에서 열린 대화 목록은 Esc 로도 닫는다(작은 메뉴, 가운데 창, 사진 크게 보기가 먼저 닫힌다)
  // 답변 모음 카드는 글쇠로도 펼친다
  document.addEventListener("keydown", function (ev) {
    var t = ev.target;
    if ((ev.key !== "Enter" && ev.key !== " ") || !t || !t.classList || !t.classList.contains("bk-top")) return;
    ev.preventDefault();
    t.click();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape" || ev.defaultPrevented || MENU || document.querySelector(".cq-ov, .lb") || !document.body.classList.contains("side-open")) return;
    document.body.classList.remove("side-open");
    var m = document.querySelector("#main .cv-menu");
    if (m && document.getElementById("side").contains(document.activeElement)) m.focus();
  });
  // 마우스를 올릴 수 없는 기기(휴대폰): 메시지를 누르면 아래 줄(시간, 복사 등)을 보이고, 다른 곳을 누르면 숨긴다
  document.addEventListener("click", function (ev) {
    var box = $("msgs");
    if (!box || (window.matchMedia && window.matchMedia("(hover: hover)").matches)) return;
    var m = ev.target.closest && ev.target.closest("#msgs .msg");
    if (m && ev.target.closest("a, button, input, textarea, select, label, summary")) return;  // 단추를 누른 것은 그대로 둔다
    if (m && (!m.querySelector(".msg-meta.hv") || m.classList.contains("last"))) m = null;
    Array.prototype.forEach.call(box.querySelectorAll(".msg.tap"), function (x) { if (x !== m) x.classList.remove("tap"); });
    if (m) m.classList.toggle("tap");
    S.tapI = m && m.classList.contains("tap") ? m.dataset.i : null;
  });
  // 다른 창에 있다 돌아오면 바로 최신 상태를 본다
  document.addEventListener("visibilitychange", function () {
    if (document.hidden || $("cw").hidden) return;
    refreshState(true);
    if (S.cur && pending()) { clearTimeout(S.convT); S.convT = setTimeout(pollConv, 200); }
  });

  init();
})();
