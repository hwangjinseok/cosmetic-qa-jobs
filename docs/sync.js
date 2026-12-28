/* 내 자료(즐겨찾기, 캘린더, 답변 모음, 기억, 모의 면접 기록, 예약, 화면 설정)를
   비공개 저장소와 맞추는 공용 도구. 첨삭 탭과 같은 비밀번호(열쇠, localStorage "chat-token")를 쓴다.

   window.CQ
     ready()                 중간 서버 주소를 찾는다(Promise<string>)
     signedIn()              이 기기에서 비밀번호를 넣었는지
     login(pw)               비밀번호 확인. 맞으면 열쇠를 저장하고 자료를 받아 온다
     changePassword(cur, nx) 비밀번호 바꾸기. 이 기기는 새 열쇠로 그대로 열려 있다
     logout()
     api(method, path, body) 중간 서버 호출(열쇠를 붙인다). 401 이면 열쇠를 지우고 "auth" 를 알린다
     get(name)               자료 하나({ 항목 번호: 항목 }). 이 기기에 저장해 둔 것을 바로 준다
     set(name, id, value)    항목 넣기, 바꾸기(value 가 null 이면 지우기). 화면은 바로 바뀌고 서버에는 잠시 뒤 보낸다
     load(force)             서버에서 다시 받는다(Promise). 비밀번호를 안 넣은 기기에서는 이 기기 자료만 쓴다
     flush()                 기다리는 변경을 지금 보낸다(Promise)
     pending(name)           아직 서버에 못 보낸 변경이 있는지
     on(fn)                  알림 받기 fn(type, name): "change"(자료 바뀜), "load"(서버에서 받음), "auth"(열쇠 없어짐), "login", "error"
     id()                    새 항목 번호
   이름: fav(공고 즐겨찾기), favco(회사 즐겨찾기), cal(개인 일정, "_settings"), bank(답변 모음), mem(기억),
         iv(모의 면접 기록), sched(예약 작업), prefs(화면 설정, "_menu" 등) */
(function () {
  "use strict";
  if (window.CQ) return;
  var RAW = "https://raw.githubusercontent.com/hwangjinseok/cosmetic-qa-jobs/main/docs/data/chat_api.json";
  // 제약 쪽(docs/pharma)은 이 기기의 저장 이름과 서버 주소를 따로 써서 화장품 쪽 자료와 섞이지 않는다. 비밀번호 열쇠만 같이 쓴다
  var SITE = window.SITE || {}, PRE = SITE.pre || "";
  var NAMES = ["fav", "favco", "cal", "bank", "mem", "iv", "sched", "prefs"];
  var TOKEN = "chat-token", CACHE = PRE + "cq.cache.", PEND = PRE + "cq.pending";

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
      return true;
    } catch (e) { return v === undefined ? null : false; }
  }
  function parse(s) { try { var v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (e) { return null; } }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  var subs = [];
  function emit(type, name) { subs.slice().forEach(function (f) { try { f(type, name); } catch (e) { console.error(e); } }); }

  // ---------- 서버 ----------
  var apiP = null;
  function ready() {
    if (apiP) return apiP;
    apiP = (async function () {
      var urls = [(SITE.root || "") + "data/chat_api.json?t=" + Date.now(), RAW + "?t=" + Date.now()];
      for (var i = 0; i < urls.length; i++) {
        try {
          var r = await fetch(urls[i], { cache: "no-store" });
          if (!r.ok) continue;
          var d = await r.json();
          if (d && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$)/.test(d.url)) return d.url.replace(/\/+$/, "") + (SITE.api || "");
        } catch (e) {}
      }
      apiP = null;  // 다음에 다시 찾는다
      return "";
    })();
    return apiP;
  }
  function token() { return ls(TOKEN) || ""; }
  function signedIn() { return !!token(); }
  async function api(method, path, body, opt) {
    var base = await ready();
    if (!base) throw Object.assign(new Error("연결 설정 전이에요"), { code: "setup" });
    var o = { method: method, headers: {} };
    var t = token();
    if (t) o.headers.Authorization = "Bearer " + t;
    if (body !== undefined) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    if (opt && opt.keepalive) o.keepalive = true;
    var r;
    try { r = await fetch(base + path, o); } catch (e) { throw Object.assign(new Error("서버에 연결하지 못했어요"), { code: "net" }); }
    var d = {};
    try { d = await r.json(); } catch (e) {}
    if (!r.ok) {
      if (r.status === 401 && d.code === "auth") {
        // 보내는 사이에 열쇠가 새로 바뀌었으면(비밀번호 바꾸기, 다른 창에서 다시 잠금 풀기) 지우지 않고 새 열쇠로 한 번 더 보낸다
        var now = token();
        if (t && now && now !== t && !(opt && opt.again)) return api(method, path, body, Object.assign({}, opt, { again: true }));
        ls(TOKEN, null);
        emit("auth");
      }
      throw Object.assign(new Error(d.error || "문제가 생겼어요"), { code: d.code || "http", status: r.status });
    }
    return d;
  }
  async function login(pw) {
    var r = await api("POST", "/login", { password: pw });
    ls(TOKEN, r.token);
    emit("login");
    // 잠금을 풀기 전에 이 기기에서 바꾼 항목은 서버에 있던 내용(지원 현황, 일정, 메모) 위에 얹어 보낸다
    try {
      var got = (await fetchAll()).got;
      NAMES.forEach(function (name) {
        var p = (pend[name] || {}).set || {}, sv = got[name] || {};
        Object.keys(p).forEach(function (id) { if (p[id] && sv[id]) p[id] = Object.assign({}, sv[id], p[id]); });
      });
      savePend();
    } catch (e) {}
    await flush().catch(function () {});
    await load(true).catch(function () {});
    return true;
  }
  async function changePassword(cur, nx) {
    var r = await api("POST", "/password", { current: cur, next: nx });
    ls(TOKEN, r.token);
    return true;
  }
  function logout() { ls(TOKEN, null); emit("auth"); }

  // ---------- 자료 ----------
  var mem = {}, pend = parse(ls(PEND)) || {};
  NAMES.forEach(function (n) { mem[n] = parse(ls(CACHE + n)) || {}; });
  var warned = false;
  function put(k, v) {
    if (ls(k, v) !== false || warned) return;
    warned = true;   // 저장 공간이 꽉 찼거나 막혀 있을 때. 한 번만 알린다
    setTimeout(function () { emit("error", "이 기기에 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요"); }, 0);
  }
  function saveLocal(name) { put(CACHE + name, JSON.stringify(mem[name])); }
  function savePend() { put(PEND, JSON.stringify(pend)); }
  // ---------- 캘린더에 넣은 시험 회차(prefs._exams: {"토익|제586회": true}). 날짜는 data/exams.json 것을 그대로 쓴다 ----------
  function examKey(x, r) { return x.short + "|" + r.round; }
  function examDays(data) {
    var on = (mem.prefs || {})._exams || {}, out = [];
    ((data && data.exams) || []).forEach(function (x) {
      (x.rounds || []).forEach(function (r) {
        if (!on[examKey(x, r)]) return;
        (x.columns || []).forEach(function (c) {
          var name = c.event || c.label, a = r[c.key + "_start"], z = r[c.key + "_end"];
          function add(date, kind) { if (/^\d{4}-\d{2}-\d{2}$/.test(date || "")) out.push({ exam: x.short, round: r.round, kind: kind, date: date }); }
          if (a && z && z !== a) { add(a, name + " 시작"); add(z, name + (c.apply ? " 마감" : " 끝")); }
          else add(a || r[c.key], name);
          add(r[c.key + "2"], name);
        });
      });
    });
    return out;
  }

  function check(name) { if (NAMES.indexOf(name) < 0) throw new Error("모르는 자료: " + name); }

  // 예전에 이 기기에만 저장하던 즐겨찾기를 한 번 옮긴다. 서버에 이미 있는 항목은 건드리지 않는다(add).
  (function migrate() {
    if (PRE || ls("cq.migrated")) return;
    var f = parse(ls("cqj.fav")) || {}, c = parse(ls("cqj.favco")) || {};
    [["fav", f], ["favco", c]].forEach(function (x) {
      var name = x[0], src = x[1];
      Object.keys(src).forEach(function (id) {
        var it = clone(src[id]) || {};
        if (it.when) { it.dates = [{ id: "d0", kind: "기타", date: it.when }]; delete it.when; }
        it.u = it.u || it.at || new Date().toISOString();
        if (!mem[name][id]) mem[name][id] = it;
        var p = pend[name] || (pend[name] = {});
        (p.add || (p.add = {}))[id] = it;
      });
      saveLocal(name);
    });
    savePend();
    ls("cq.migrated", "1");
  })();

  // base: 이 창에서 항목을 처음 고치기 직전의 모습. 그사이 다른 기기가 같은 항목을 고쳤으면, 내가 바꾼 칸만 서버 것 위에 얹는다
  // (통째로 덮어쓰면 다른 기기에서 바꾼 지원 현황이나 메모가 사라진다). 창을 새로 열면 base 는 없고 예전처럼 통째로 보낸다
  var base = {}, seenAt = 0;
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function mix(name, id, mine, sv) {
    var b = base[name] && base[name][id];
    if (!b || !mine || !sv || same(sv, b)) return mine;
    var out = clone(sv);
    Object.keys(Object.assign({}, b, mine)).forEach(function (k) {
      if (same(mine[k], b[k])) return;
      if (mine[k] === undefined) delete out[k]; else out[k] = mine[k];
    });
    base[name][id] = clone(sv);
    return out;
  }
  // 보내기 전에 서버 것을 한 번 보고 합친다(방금 본 지 5초가 안 됐으면 건너뛴다)
  async function freshen() {
    var need = NAMES.some(function (n) {
      var p = (pend[n] || {}).set || {}, b = base[n] || {};
      return Object.keys(p).some(function (id) { return p[id] && b[id]; });
    });
    if (!need || Date.now() - seenAt < 5000) return;
    var got = (await fetchAll()).got;
    seenAt = Date.now();
    NAMES.forEach(function (name) {
      var p = (pend[name] || {}).set || {}, sv = got[name], hit = false;
      if (!sv) return;
      Object.keys(p).forEach(function (id) {
        var m = mix(name, id, p[id], sv[id]);
        if (m !== p[id]) { p[id] = m; mem[name][id] = clone(m); hit = true; }
      });
      if (hit) { saveLocal(name); emit("change", name); }
    });
    savePend();
  }

  function get(name) { check(name); return mem[name]; }
  function set(name, id, value) {
    check(name);
    id = String(id);
    var p0 = pend[name] || {}, b0 = base[name] || (base[name] = {});
    if (!(id in b0) && !(p0.set && id in p0.set) && !(p0.add && id in p0.add)) b0[id] = clone(mem[name][id]) || null;
    if (value == null) delete mem[name][id];
    else { value = clone(value); if (!value.u) value.u = new Date().toISOString(); mem[name][id] = value; }
    var p = pend[name] || (pend[name] = {});
    (p.set || (p.set = {}))[id] = value == null ? null : value;
    if (p.add) delete p.add[id];
    saveLocal(name);
    savePend();
    emit("change", name);
    later();
    return value;
  }
  function pending(name) {
    var p = pend[name];
    return !!p && (Object.keys(p.set || {}).length + Object.keys(p.add || {}).length) > 0;
  }

  var flushT = 0, flushing = null, backoff = 0;
  function later(ms) {
    clearTimeout(flushT);
    flushT = setTimeout(function () { flush().catch(function () {}); }, ms == null ? 700 : ms);
  }
  function flush(keepalive) {
    if (flushing) return flushing.then(function () { return flush(keepalive); });
    if (!signedIn() || !NAMES.some(pending)) return Promise.resolve();
    flushing = (async function () {
      await null;  // flushing 에 먼저 담긴 뒤에 끝나게(바로 끝나면 finally 가 먼저 돌아 flushing 이 남는다)
      try {
        if (!keepalive) await freshen().catch(function () {});
        var refused = null;
        for (var i = 0; i < NAMES.length; i++) {
          var name = NAMES[i];
          if (!pending(name)) continue;
          var p = pend[name], body = {};
          if (p.set && Object.keys(p.set).length) body.set = p.set;
          if (p.add && Object.keys(p.add).length) body.add = p.add;
          var sent = JSON.stringify(body);
          try {
            await api("PATCH", "/data/" + name, body, { keepalive: !!keepalive && sent.length < 60000 });
          } catch (e) {
            // 서버가 이 자료만 받지 않은 것(너무 큼 등)이면 나머지 자료는 계속 보낸다
            if (e.code === "net" || e.code === "setup" || e.code === "auth" || !(e.status >= 400 && e.status < 500) || e.status === 401 || e.status === 429) throw e;
            refused = refused || e;
            continue;
          }
          gen++;
          // 보내는 사이에 또 바뀐 항목은 남긴다
          var sentObj = JSON.parse(sent);
          ["set", "add"].forEach(function (k) {
            Object.keys(sentObj[k] || {}).forEach(function (id) {
              if (p[k] && id in p[k] && JSON.stringify(p[k][id]) === JSON.stringify(sentObj[k][id])) { delete p[k][id]; if (base[name]) delete base[name][id]; }
              else if (k === "set" && base[name] && id in base[name]) base[name][id] = sentObj[k][id];   // 보내는 사이 또 고친 항목: 서버에는 방금 보낸 것이 있다
            });
          });
          savePend();
        }
        backoff = 0;
        if (refused) throw refused;
      } catch (e) {
        if (e.code === "net" || e.status >= 500) { backoff = Math.min(60000, (backoff || 2500) * 2); later(backoff); }
        emit("error", e.message);
        throw e;
      } finally { flushing = null; }
    })();
    return flushing;
  }

  // 서버 자료를 받는다. got: 받은 자료, bad: 받지 못한 자료 이름(이 기기에 있던 것을 그대로 둔다)
  async function fetchAll() {
    var d = await api("GET", "/data");
    // 응답이 온전하지 않으면(GitHub 오류 등) 서버가 비어 있다고 보지 않는다
    if (!d || d.errors || !d.data || !d.data.repository) throw Object.assign(new Error("자료를 받지 못했어요"), { code: "data" });
    var obj = d.data.repository.object, got = {}, bad = [];
    ((obj && obj.entries) || []).forEach(function (e) {
      var name = String(e.name || "").replace(/\.json$/, "");
      if (NAMES.indexOf(name) < 0) return;
      var v = e.object && !e.object.isTruncated && typeof e.object.text === "string" ? parse(e.object.text) : null;
      if (v) got[name] = v; else bad.push(name);
    });
    // 파일이 커서 잘려 온 자료는 하나씩 따로 받는다
    for (var i = 0; i < bad.length; i++) {
      try {
        var one = await api("GET", "/data/" + bad[i]);
        if (one && one.file && typeof one.file === "object" && !Array.isArray(one.file)) got[bad[i]] = one.file;
      } catch (e) {}
    }
    return { got: got, bad: bad.filter(function (n) { return !got[n]; }) };
  }
  var loadedAt = 0, loading = null, gen = 0;
  function load(force) {
    if (!signedIn()) return Promise.resolve(mem);
    if (loading) return loading;
    if (!force && Date.now() - loadedAt < 30000) return Promise.resolve(mem);
    loading = (async function () {
      try {
        var g = gen, res = await fetchAll(), got = res.got;
        // 받는 사이에 이 기기에서 보낸 변경이 있으면 방금 받은 것은 그 전 내용이라 버리고 다시 받는다
        if (g !== gen) { setTimeout(function () { load(true).catch(function () {}); }, 0); return mem; }
        NAMES.forEach(function (name) {
          if (res.bad.indexOf(name) >= 0) return;
          var server = got[name] || {};
          // 아직 못 보낸 변경은 그 위에 얹는다
          var p = pend[name] || {};
          Object.keys(p.add || {}).forEach(function (id) { if (!(id in server)) server[id] = p.add[id]; });
          Object.keys(p.set || {}).forEach(function (id) {
            if (p.set[id] == null) { delete server[id]; return; }
            p.set[id] = mix(name, id, p.set[id], server[id]);
            server[id] = p.set[id];
          });
          mem[name] = server;
          saveLocal(name);
        });
        savePend();
        loadedAt = seenAt = Date.now();
        emit("load");
        if (NAMES.some(pending)) later(50);
        return mem;
      } finally { loading = null; }
    })();
    return loading;
  }

  // 다른 창에서 바꾼 것도 받는다
  window.addEventListener("storage", function (e) {
    if (!e.key) return;
    if (e.key.indexOf(CACHE) === 0) {
      var name = e.key.slice(CACHE.length);
      if (NAMES.indexOf(name) < 0) return;
      mem[name] = parse(e.newValue) || {};
      emit("change", name);
    } else if (e.key === PEND) pend = parse(e.newValue) || {};
    else if (e.key === TOKEN) emit(e.newValue ? "login" : "auth");
  });
  // 열어 둔 창이 다른 기기에서 바꾼 것을 모른 채 덮어쓰지 않게, 창으로 돌아올 때와 3분마다(보이는 동안) 새로 받는다
  function refresh(age) {
    if (signedIn() && document.visibilityState === "visible" && Date.now() - loadedAt > (age || 60000)) load(true).catch(function () {});
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { if (NAMES.some(pending)) flush(true).catch(function () {}); }
    else refresh();
  });
  window.addEventListener("focus", function () { refresh(); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) refresh(); });
  setInterval(function () { refresh(180000); }, 60000);
  window.addEventListener("pagehide", function () { if (NAMES.some(pending)) flush(true).catch(function () {}); });

  function id() {
    var r = "";
    for (var i = 0; i < 4; i++) r += Math.floor(Math.random() * 36).toString(36);
    return Date.now().toString(36) + r;
  }

  window.CQ = {
    ready: ready, signedIn: signedIn, login: login, changePassword: changePassword, logout: logout, api: api,
    get: get, set: set, load: load, flush: flush, pending: pending, id: id,
    on: function (fn) { subs.push(fn); return function () { subs = subs.filter(function (x) { return x !== fn; }); }; },
    names: NAMES.slice(), examKey: examKey, examDays: examDays
  };
  if (signedIn()) { load(true).catch(function () {}); if (NAMES.some(pending)) later(200); }
})();
