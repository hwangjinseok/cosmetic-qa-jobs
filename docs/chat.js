/* 자기소개서 첨삭 및 면접 준비 (클로드) 탭.
   중간 서버(chat-worker)를 거쳐 비공개 저장소의 대화, 서류, 지침을 읽고 쓴다.
   질문을 보내면 GitHub Actions에서 Claude Code가 답을 쓰고, 이 화면은 답이 저장될 때까지 기다린다. */
(function () {
  "use strict";

  var MODELS = [["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
  var EFFORTS = [["low", "낮음"], ["medium", "보통"], ["high", "높음"], ["xhigh", "매우 높음"], ["max", "최대"]];
  var KINDS = ["이력서", "경험 정리", "자기소개서", "기타"];
  var STALE_MS = 8 * 60 * 1000;
  var RAW = "https://raw.githubusercontent.com/hwangjinseok/cosmetic-qa-jobs/main/docs/data/chat_api.json";

  var $ = function (id) { return document.getElementById(id); };
  var main = $("main");
  var API = "";
  var token = store("chat-token") || "";
  var S = { convs: [], settings: {}, cur: "", conv: null, meta: null, docs: null, blocks: [], prefill: null, file: null, defGuide: null, busy: false, pollT: 0, tickT: 0 };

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
  function modelName(m) {
    var s = String(m || "");
    for (var i = 0; i < MODELS.length; i++) if (s.indexOf(MODELS[i][0]) >= 0) return MODELS[i][1];
    return s;
  }
  function options(list, val) {
    return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === val ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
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
      if (r.status === 401 && d.code === "auth") { token = ""; store("chat-token", null); showLock("비밀번호를 다시 입력해 주세요"); }
      throw err;
    }
    return d;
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

  // ---------- 목록 ----------
  function upsertMeta(m) {
    if (!m || !m.id) return;
    var i = S.convs.findIndex(function (c) { return c.id === m.id; });
    if (i >= 0) S.convs[i] = m; else S.convs.unshift(m);
    S.convs.sort(function (a, b) { return String(b.updated || "").localeCompare(String(a.updated || "")); });
  }
  function renderList() {
    $("list").innerHTML = S.convs.map(function (c) {
      var st = c.status === "pending" ? '<span class="s ing">답 쓰는 중</span>' : c.status === "error" ? '<span class="s bad">실패</span>' : '<span class="s">' + esc(when(c.updated)) + "</span>";
      return '<a class="cw-item' + (c.id === S.cur ? " on" : "") + '" href="#c-' + esc(c.id) + '"><span class="t">' + esc(c.title || "새 질문") + "</span>" + st + "</a>";
    }).join("");
    var h = location.hash;
    $("go-docs").classList.toggle("on", h === "#docs" || h.indexOf("#doc-") === 0);
    $("go-settings").classList.toggle("on", h === "#settings");
  }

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
  function viewConv(id) {
    S.cur = id;
    S.conv = null;
    S.meta = id ? S.convs.find(function (c) { return c.id === id; }) || null : null;
    var model = store("chat-model") || S.settings.model || "opus";
    var effort = store("chat-effort") || S.settings.effort || "high";
    var right = id ? '<button type="button" class="chip sm" data-act="rename">제목 바꾸기</button><button type="button" class="chip sm" data-act="del">삭제</button>' : "";
    main.innerHTML = '<div class="cv">' + head(S.meta ? S.meta.title : "새 질문", right) +
      '<div class="cv-msgs" id="msgs">' + (id ? '<p class="cv-wait">불러오는 중</p>' : "") + "</div>" +
      '<form class="cv-form" id="ask">' +
      '<textarea id="q" rows="4" placeholder="자기소개서나 질문을 입력하세요" aria-label="질문"></textarea>' +
      '<div class="cv-bar"><span class="cv-cnt" id="q-cnt"></span>' +
      '<select id="q-model" aria-label="모델">' + options(MODELS, model) + "</select>" +
      '<select id="q-effort" aria-label="사고 강도">' + options(EFFORTS, effort) + "</select>" +
      '<button class="btn" type="submit" id="q-go">보내기</button></div></form></div>';
    var q = $("q");
    var dk = "chat-draft-" + (id || "new");
    q.value = store(dk) || "";
    function cnt() { $("q-cnt").textContent = q.value ? counts(q.value) : ""; }
    cnt();
    q.addEventListener("input", function () { store(dk, q.value || null); cnt(); grow(q); });
    q.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); send(); } });
    $("q-model").addEventListener("change", function () { store("chat-model", this.value); });
    $("q-effort").addEventListener("change", function () { store("chat-effort", this.value); });
    $("ask").addEventListener("submit", function (ev) { ev.preventDefault(); send(); });
    grow(q);
    if (id) loadConv(id); else { renderMsgs(); q.focus(); }
  }

  function grow(t) {
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight + 2, Math.round(window.innerHeight * 0.45)) + "px";
  }

  async function loadConv(id) {
    try {
      var r = await api("GET", "/conv/" + id);
      if (S.cur !== id) return;
      S.conv = r.conv;
      S.meta = r.meta;
      upsertMeta(r.meta);
      $("cv-title").textContent = r.meta.title || "새 질문";
      renderMsgs(true);
      renderList();
      if (r.meta.status === "pending") startPoll();
    } catch (e) {
      if (S.cur === id && $("msgs")) $("msgs").innerHTML = '<p class="cv-wait">' + esc(e.message) + "</p>";
    }
  }

  function renderMsgs(scroll) {
    var box = $("msgs");
    if (!box) return;
    S.blocks = [];
    var msgs = (S.conv && S.conv.messages) || [];
    var html = msgs.map(function (m, i) {
      if (m.role === "user") {
        return '<div class="msg me"><div class="bub">' + esc(m.text) + '</div><div class="msg-meta">' + esc(counts(m.text)) + " · " + esc(when(m.at)) + "</div></div>";
      }
      return '<div class="msg ai"><div class="ai-body">' + md(m.text) + '</div><div class="msg-meta">' + esc(modelName(m.model)) + " · " + esc(when(m.at)) +
        '<button type="button" class="link" data-act="copy-all" data-i="' + i + '">전체 복사</button></div></div>';
    }).join("");
    var mt = S.meta || {};
    if (mt.status === "pending") {
      html += '<div class="msg ai wait" id="pending"><div class="ai-body"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>답을 쓰는 중</span><b class="el" id="elapsed"></b>' +
        '<button type="button" class="chip sm" data-act="retry" id="stale-retry" hidden>다시 시도</button></div></div>';
    } else if (mt.status === "error") {
      html += '<div class="msg ai err"><div class="ai-body"><span>' + esc(mt.error || "답을 쓰지 못했어요") + '</span><button type="button" class="chip sm" data-act="retry">다시 시도</button></div></div>';
    }
    box.innerHTML = html;
    tick();
    if (scroll !== false) box.scrollTop = box.scrollHeight;
  }

  async function send() {
    var q = $("q");
    if (!q || S.busy) return;
    var text = q.value.trim();
    if (!text) return;
    if (S.meta && S.meta.status === "pending") { toast("답을 쓰는 중이에요"); return; }
    S.busy = true;
    $("q-go").disabled = true;
    var model = $("q-model").value, effort = $("q-effort").value;
    try {
      var r = await api("POST", "/ask", { id: S.cur || undefined, text: text, model: model, effort: effort });
      store("chat-draft-" + (S.cur || "new"), null);
      upsertMeta(r.meta);
      if (!S.cur) { location.hash = "#c-" + r.id; return; }
      q.value = "";
      grow(q);
      $("q-cnt").textContent = "";
      S.conv = S.conv || { id: r.id, messages: [] };
      S.conv.messages.push({ role: "user", text: text, at: new Date().toISOString(), model: model, effort: effort });
      S.meta = r.meta;
      renderMsgs();
      renderList();
      startPoll();
    } catch (e) {
      toast(e.message);
    } finally {
      S.busy = false;
      if ($("q-go")) $("q-go").disabled = false;
    }
  }

  function startPoll() {
    stopPoll();
    S.pollT = setTimeout(poll, 6000);
    S.tickT = setInterval(tick, 1000);
  }
  function stopPoll() {
    clearTimeout(S.pollT);
    clearInterval(S.tickT);
  }
  async function poll() {
    var id = S.cur;
    if (!id) return;
    try {
      var r = await api("GET", "/conv/" + id);
      if (S.cur !== id) return;
      S.meta = r.meta;
      upsertMeta(r.meta);
      if (r.meta.status === "pending") {
        S.pollT = setTimeout(poll, 4000);
        return;
      }
      S.conv = r.conv;
      stopPoll();
      renderMsgs();
      renderList();
    } catch (e) {
      if (e.code !== "auth") S.pollT = setTimeout(poll, 8000);
    }
  }
  function tick() {
    var el = $("elapsed");
    if (!el || !S.meta || !S.meta.pendingSince) return;
    var s = Math.max(0, Math.floor((Date.now() - Date.parse(S.meta.pendingSince)) / 1000));
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    var rb = $("stale-retry");
    if (rb) rb.hidden = s * 1000 < STALE_MS;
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
  function md(src) {
    var lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    var out = [];
    var i = 0, m;
    while (i < lines.length) {
      var l = lines[i];
      if ((m = l.match(/^\s*```+\s*(.*)$/))) {
        var info = m[1].trim(), buf = [];
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        var body = buf.join("\n").replace(/^\n+|\n+$/g, "");
        if (/^(첨삭본|답변)/.test(info)) {
          var k = S.blocks.push({ title: info, text: body }) - 1;
          out.push('<div class="blk"><div class="blk-h"><b>' + esc(info) + "</b><span>" + esc(counts(body)) + '</span></div><div class="blk-t">' + esc(body) +
            '</div><div class="blk-a"><button type="button" class="chip sm" data-act="copy-blk" data-k="' + k + '">복사</button><button type="button" class="chip sm" data-act="save-blk" data-k="' + k + '">서류로 저장</button></div></div>');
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
        out.push("<blockquote>" + md(q.join("\n")) + "</blockquote>");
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
      '<div class="de-row"><label class="chip sm de-file">파일 올리기<input type="file" id="de-file" accept=".pdf,.docx,.txt,.md,.hwp,.hwpx"></label>' +
      '<span class="de-msg" id="de-fmsg"></span>' + (d.file ? '<button type="button" class="chip sm" data-act="dl-file" data-id="' + esc(id) + '">원본 ' + esc(d.file.name) + "</button>" : "") + "</div>" +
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
  function dataUrl(file) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(",")[1] || ""); };
      r.onerror = function () { no(new Error("파일을 읽지 못했어요")); };
      r.readAsDataURL(file);
    });
  }
  async function readFile(f) {
    var msg = $("de-fmsg");
    var ext = (f.name.split(".").pop() || "").toLowerCase();
    if (f.size > 8 * 1024 * 1024) { msg.textContent = "8MB까지 올릴 수 있어요"; return; }
    if (ext === "hwp" || ext === "hwpx") { msg.textContent = "한글 파일은 PDF나 Word로 저장해서 올려 주세요"; return; }
    msg.textContent = "읽는 중";
    try {
      var text = "";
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
      } else if (ext === "txt" || ext === "md") {
        text = await f.text();
      } else {
        msg.textContent = "PDF, Word, 텍스트 파일만 읽을 수 있어요";
        return;
      }
      text = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      var ta = $("de-text");
      if (ta.value.trim() && !window.confirm("지금 내용을 파일 내용으로 바꿀까요?")) { msg.textContent = ""; return; }
      ta.value = text;
      ta.dispatchEvent(new Event("input"));
      if (!$("de-title").value.trim()) $("de-title").value = f.name.replace(/\.[^.]+$/, "");
      S.file = { name: f.name, type: f.type, b64: await dataUrl(f) };
      msg.textContent = text ? f.name : "글자를 찾지 못했어요. 스캔한 PDF면 내용을 직접 붙여 넣어 주세요";
    } catch (e) {
      msg.textContent = e.message || "파일을 읽지 못했어요";
    }
  }

  async function saveDoc(id) {
    var title = $("de-title").value.trim();
    if (!title) { toast("제목을 입력해 주세요"); $("de-title").focus(); return; }
    $("de-save").disabled = true;
    try {
      var body = { title: title, kind: $("de-kind").value, text: $("de-text").value };
      if (S.file) body.file = S.file;
      var r = await api(id ? "PUT" : "POST", id ? "/docs/" + id : "/docs", body);
      S.file = null;
      if (S.docs) {
        var i = S.docs.findIndex(function (x) { return x.id === r.doc.id; });
        if (i >= 0) S.docs[i] = r.doc; else S.docs.unshift(r.doc);
      }
      toast("저장했어요");
      if (!id) location.hash = "#doc-" + r.doc.id;
    } catch (e) {
      toast(e.message);
    } finally {
      if ($("de-save")) $("de-save").disabled = false;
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
  async function downloadFile(id) {
    try {
      var r = await api("GET", "/docs/" + id + "/file");
      var bin = atob(r.b64), u = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      var a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([u], { type: r.type || "application/octet-stream" }));
      a.download = r.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    } catch (e) { toast(e.message); }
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
      '<textarea class="de-text tall" id="st-g" aria-label="지침">' + esc(st.guidelines || def) + "</textarea>" +
      '<div class="de-row"><label class="de-lab">기본 모델<select id="st-m">' + options(MODELS, st.model || "opus") + "</select></label>" +
      '<label class="de-lab">기본 사고 강도<select id="st-e">' + options(EFFORTS, st.effort || "high") + "</select></label></div>" +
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
    if (act === "menu") { document.body.classList.toggle("side-open"); return; }
    if (act === "copy-blk") { copy(S.blocks[+b.dataset.k].text); return; }
    if (act === "copy-all") { copy(S.conv.messages[+b.dataset.i].text); return; }
    if (act === "save-blk") {
      var blk = S.blocks[+b.dataset.k];
      S.prefill = { title: ((S.meta && S.meta.title) || "첨삭본").slice(0, 40) + " " + blk.title.replace(/^(첨삭본|답변)\s*/, "").slice(0, 30), kind: "자기소개서", text: blk.text };
      location.hash = "#doc-new";
      return;
    }
    if (act === "retry") {
      b.disabled = true;
      try {
        var r = await api("POST", "/conv/" + S.cur + "/retry");
        S.meta = r.meta; upsertMeta(r.meta); renderMsgs(); renderList(); startPoll();
      } catch (e) { toast(e.message); b.disabled = false; }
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
    if (act === "dl-file") { downloadFile(b.dataset.id); return; }
    if (act === "reset-guide") {
      $("st-g").value = await defaultGuide();
      return;
    }
  });

  $("new").addEventListener("click", function () {
    document.body.classList.remove("side-open");
    if (location.hash) location.hash = ""; else route();
  });
  $("scrim").addEventListener("click", function () { document.body.classList.remove("side-open"); });

  init();
})();
