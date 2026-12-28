/* 캘린더 페이지(calendar.html): 지원 현황, 다가오는 일정, 캘린더(연, 월, 일), 날씨, 공휴일, 잠금 카드.
   app.js 의 initSaved(true) 가 window.CQCal.render(box, ctx) 로 그린다. 즐겨찾기 화면은 잠금 풀기 창(unlock)만 쓴다.
     ctx.posts()    즐겨찾기한 공고(목록에서 사라진 공고는 저장해 둔 snap)
     ctx.region(p)  공고 회사의 시·도("경기" 등)
     ctx.stats      머리의 요약 숫자 칸
     ctx.quietly(fn) 글자를 치는 동안 저장할 때 화면을 다시 그리지 않게 감싼다
   자료(sync.js window.CQ): fav(공고 마감과 일정), cal(개인 일정, "_settings" 날씨 위치), sched(예약 작업).
   시험: data/exams.json 가운데 시험 일정 화면에서 고른 회차(prefs._exams).
   공휴일: data/holidays.json. 날씨: Open-Meteo(열쇠 없음), 이 기기에 1시간 저장. 날짜와 시각은 모두 한국 시간. */
(function () {
  "use strict";
  if (window.CQCal) return;
  var CQ = window.CQ;
  var DAY = 86400000, KST = 9 * 3600000;
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];
  var IMPS = [["high", "중요"], ["mid", "보통"], ["low", "낮음"]];
  var COUNTS = ["지원함", "서류 합격", "면접", "최종 합격"];
  var DEF_WX = { name: "동탄", lat: 37.2005, lon: 127.0739 };
  // 시·도 대표 좌표(시·도청이나 큰 도시). 면접 날 회사 지역 날씨와 위치 고르기에 쓴다
  var SIDO_XY = [["서울", 37.5665, 126.978], ["경기", 37.2636, 127.0286], ["인천", 37.4563, 126.7052], ["강원", 37.8813, 127.7298],
    ["충북", 36.6424, 127.489], ["충남", 36.6588, 126.6728], ["세종", 36.48, 127.289], ["대전", 36.3504, 127.3845],
    ["전북", 35.8242, 127.148], ["전남", 34.8161, 126.4629], ["광주", 35.1595, 126.8526], ["경북", 36.576, 128.5056],
    ["대구", 35.8714, 128.6014], ["경남", 35.2383, 128.6924], ["울산", 35.5384, 129.3114], ["부산", 35.1796, 129.0756], ["제주", 33.4996, 126.5312]];
  var FORECAST = "https://api.open-meteo.com/v1/forecast?daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FSeoul&forecast_days=16";
  var GEO = "https://geocoding-api.open-meteo.com/v1/search?count=8&language=ko&countryCode=KR&name=";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isDay(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ""); }
  function ms(s) { var p = s.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function ymd(t) { var d = new Date(t); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function today() { var k = new Date(Date.now() + KST); return ymd(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate())); }
  function addDays(s, n) { return ymd(ms(s) + n * DAY); }
  function dow(s) { return new Date(ms(s)).getUTCDay(); }
  function md(s) { return +s.slice(5, 7) + "." + +s.slice(8, 10) + "(" + WEEK[dow(s)] + ")"; }
  function mdLong(s) { return +s.slice(5, 7) + "월 " + +s.slice(8, 10) + "일(" + WEEK[dow(s)] + ")"; }
  function left(s) { return Math.round((ms(s) - ms(today())) / DAY); }
  function ddText(s) { var n = left(s); return n === 0 ? "오늘" : n > 0 ? "D-" + n : ""; }
  var SITE = window.SITE || {};
  function lsKey(k) { return k.indexOf("cq.wx.") === 0 ? k : (SITE.pre || "") + k; }   // 날씨는 화장품과 제약이 같이 쓴다
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(lsKey(k))); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(lsKey(k), JSON.stringify(v)); } catch (e) {} }

  // ---------- 알림 ----------
  var lastToast = { m: "", at: 0 };
  function toast(msg) {
    if (!msg) return;
    if (msg === lastToast.m && Date.now() - lastToast.at < 60000) return;   // 같은 알림은 1분에 한 번만
    lastToast = { m: msg, at: Date.now() };
    var t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove("on"); }, 2600);
  }

  // ---------- 공휴일 ----------
  var HOL = {}, holP = null;
  function holidays() {
    return holP || (holP = fetch((SITE.root || "") + "data/holidays.json?t=" + Date.now()).then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; }).then(function (d) { HOL = d && typeof d === "object" ? d : {}; redraw(); }));
  }

  // ---------- 시험(고른 회차만) ----------
  var EX = null, exP = null;
  function exams() {
    return exP || (exP = fetch("data/exams.json?t=" + Date.now()).then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; }).then(function (d) { EX = d; if (d) redraw(); }));
  }

  // ---------- 날씨 ----------
  var wxMem = {};
  function wxCode(c) {
    if (c === 0) return ["☀️", "맑음"];
    if (c === 1) return ["🌤️", "구름 조금"];
    if (c === 2) return ["⛅", "구름 많음"];
    if (c === 3) return ["☁️", "흐림"];
    if (c === 45 || c === 48) return ["🌫️", "안개"];
    if (c >= 51 && c <= 57) return ["🌦️", "이슬비"];
    if (c >= 61 && c <= 67) return ["🌧️", "비"];
    if (c >= 71 && c <= 77) return ["🌨️", "눈"];
    if (c >= 80 && c <= 82) return ["🌦️", "소나기"];
    if (c === 85 || c === 86) return ["🌨️", "눈"];
    if (c >= 95) return ["⛈️", "뇌우"];
    return ["", ""];
  }
  // 그 위치의 날씨({날짜: {c, hi, lo, p}}). 없으면 받기 시작하고 받은 뒤 다시 그린다
  function wxDays(loc) {
    if (!loc) return null;
    var k = (+loc.lat).toFixed(3) + "," + (+loc.lon).toFixed(3), c = wxMem[k];
    if (!c) { c = lsGet("cq.wx." + k); if (c && c.days) wxMem[k] = c; else c = null; }
    if (c && (c.busy || Date.now() - c.at < 3600000)) return c.days;
    var old = c && c.days;
    wxMem[k] = { busy: true, at: 0, days: old };
    fetch(FORECAST + "&latitude=" + (+loc.lat) + "&longitude=" + (+loc.lon)).then(function (r) {
      if (!r.ok) throw new Error("wx");
      return r.json();
    }).then(function (d) {
      var x = d.daily || {}, days = {};
      (x.time || []).forEach(function (t, i) {
        days[t] = { c: (x.weather_code || [])[i], hi: (x.temperature_2m_max || [])[i], lo: (x.temperature_2m_min || [])[i], p: (x.precipitation_probability_max || [])[i] };
      });
      wxMem[k] = { at: Date.now(), days: days };
      lsSet("cq.wx." + k, wxMem[k]);
      redraw();
    }).catch(function () { wxMem[k] = { at: Date.now() - 3000000, days: old }; });   // 10분 뒤 다시
    return old;
  }
  function wxOn(loc, day) {
    if (day < today()) return null;
    var days = wxDays(loc), w = days && days[day];
    if (!w || w.hi == null) return null;
    var c = wxCode(w.c);
    return { icon: c[0], label: c[1], hi: Math.round(w.hi), lo: Math.round(w.lo), p: w.p };
  }
  function home() {
    var s = (CQ.get("cal")._settings || {}).weather;
    return s && isFinite(s.lat) && isFinite(s.lon) && s.name ? s : DEF_WX;
  }
  function sidoLoc(sido) {
    for (var i = 0; i < SIDO_XY.length; i++) if (SIDO_XY[i][0] === sido) return { name: sido, lat: SIDO_XY[i][1], lon: SIDO_XY[i][2] };
    return null;
  }
  function presets() {
    return [{ name: DEF_WX.name, sub: "경기 화성시", lat: DEF_WX.lat, lon: DEF_WX.lon }].concat(SIDO_XY.map(function (s) { return { name: s[0], sub: "", lat: s[1], lon: s[2] }; }));
  }
  // 이름 검색. 지명 사전이 짧은 이름('화성')보다 '화성시'를 잘 찾아서 '시', '군'을 붙여서도 찾는다
  function geoSearch(q) {
    var names = [q];
    if (!/[시군구도동읍면리]$/.test(q)) names.push(q + "시", q + "군");
    var local = presets().filter(function (x) { return (x.name + " " + x.sub).indexOf(q) >= 0; });
    return Promise.all(names.map(function (n) {
      return fetch(GEO + encodeURIComponent(n)).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    })).then(function (rs) {
      var got = [], seen = {};
      rs.forEach(function (d) {
        (d.results || []).forEach(function (r) {
          if (!/^(PPL|ADM)/.test(r.feature_code || "") || !isFinite(r.latitude)) return;
          got.push({ name: r.name, sub: [r.admin1, r.admin2].filter(function (x) { return x && x !== r.name; }).join(" "), lat: r.latitude, lon: r.longitude, pop: r.population || 0, big: /^PPL(C|A)/.test(r.feature_code) ? 1 : 0 });
        });
      });
      got.sort(function (a, b) { return b.big - a.big || b.pop - a.pop; });
      return local.concat(got).filter(function (x) {
        var k = x.name + "|" + x.sub;
        if (seen[k]) return false;
        seen[k] = 1;
        return true;
      }).slice(0, 8);
    });
  }

  // ---------- 일정 모으기 ----------
  function stateOf(f) { return (f && f.state) || "지원 전"; }
  function imp(v) { return v === "high" || v === "low" ? v : "mid"; }
  function collect(ctx) {
    var fav = CQ.get("fav"), cal = CQ.get("cal"), sched = CQ.get("sched"), out = [];
    ctx.posts().forEach(function (p) {
      var f = fav[p.id] || {};
      if (p.deadline && isDay(String(p.deadline).slice(0, 10))) {
        var dl = String(p.deadline).slice(0, 10);
        out.push({ t: "dl", date: dl, time: p.deadline_time && p.deadline_time_for === p.deadline ? p.deadline_time : "", p: p, f: f });
      }
      (f.dates || []).forEach(function (d) {
        if (isDay(d.date)) out.push({ t: "pd", date: d.date, time: d.time || "", kind: d.kind || "기타", d: d, p: p, f: f });
      });
    });
    if (EX && CQ.examDays) CQ.examDays(EX).forEach(function (x) { out.push({ t: "xm", date: x.date, time: "", x: x }); });
    Object.keys(cal).forEach(function (id) {
      var e = cal[id];
      if (id === "_settings" || !e || !isDay(e.date)) return;
      out.push({ t: "ev", id: id, date: e.date, end: isDay(e.end) && e.end > e.date ? e.end : "", time: e.time || "", imp: imp(e.imp), e: e });
    });
    Object.keys(sched).forEach(function (id) {
      var s = sched[id], r = s && s.rule;
      if (!r) return;
      if (r.type === "once") { if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(r.at || "")) out.push({ t: "sc", id: id, date: r.at.slice(0, 10), time: r.at.slice(11, 16), s: s }); }
      else { var made = Date.parse(s.created || ""); out.push({ t: "sr", id: id, time: r.time || "", s: s, from: isFinite(made) ? ymd(made + KST) : "" }); }
    });
    return out;
  }
  // 그 보기에 나오는지: 개인 일정은 연 = 중요만, 월 = 중요와 보통, 일 = 모두. 반복 예약은 일 보기에만
  function shows(it, mode) {
    if (it.t === "sr") return mode === "day";
    if (it.t === "ev") return mode === "day" || it.imp === "high" || (mode === "month" && it.imp === "mid");
    return true;
  }
  function onDay(it, day) {
    if (it.t === "sr") {
      var s = it.s, r = s.rule;
      if (s.enabled === false || (it.from && day < it.from)) return false;
      if (r.type === "daily") return true;
      return r.type === "weekly" && (r.days || []).indexOf(dow(day) || 7) >= 0;
    }
    return it.end ? day >= it.date && day <= it.end : day === it.date;
  }
  function index(items, mode, from, to) {
    var m = {};
    items.forEach(function (it) {
      if (it.t === "sr" || !shows(it, mode)) return;
      var a = it.date < from ? from : it.date, b = it.end || it.date;
      if (b > to) b = to;
      for (var d = a, n = 0; d <= b && n < 400; d = addDays(d, 1), n++) (m[d] || (m[d] = [])).push(it);
    });
    return m;
  }
  function rank(it) {
    if (it.t === "pd") return it.kind === "면접" ? 0 : 2;
    if (it.t === "dl") return 1;
    if (it.t === "xm") return 2;
    if (it.t === "ev") return it.imp === "high" ? 3 : it.imp === "mid" ? 4 : 5;
    return 6;
  }
  function byRank(a, b) { return rank(a) - rank(b) || (a.time || "").localeCompare(b.time || ""); }
  function byTime(a, b) { return (a.time || "").localeCompare(b.time || "") || rank(a) - rank(b); }
  function cls(it) {
    if (it.t === "dl") return "c-dl";
    if (it.t === "xm") return "c-xm";
    if (it.t === "pd") return it.kind === "면접" ? "c-iv" : "c-pd";
    if (it.t === "ev") return it.imp === "high" ? "c-hi" : it.imp === "mid" ? "c-mid" : "c-lo";
    return "c-sc" + (it.s.enabled === false && !it.s.last ? " off" : "");
  }
  function company(it) { return (it.p && (it.p.company || "")) || ""; }
  function label(it) {
    if (it.t === "dl") return company(it) + " 마감";
    if (it.t === "xm") return it.x.exam + " " + it.x.kind;
    if (it.t === "pd") return company(it) + " " + it.kind;
    if (it.t === "ev") return it.e.title || "일정";
    return "⏰ " + (it.s.title || "예약");
  }
  function ruleText(r) {
    if (!r) return "";
    if (r.type === "once") return "한 번";
    if (r.type === "daily") return "매일";
    return "매주 " + (r.days || []).map(function (n) { return WEEK[n % 7]; }).join("·");
  }

  // ---------- 화면 ----------
  var S = { mode: "month", cur: "", form: "", fd: null, arm: "", armT: 0, pop: false, q: "", res: null, busy: false, box: null, ctx: null, ime: false, wait: false, memo: "" };
  S.mode = (lsGet("cqj.cal") || {}).mode || "month";
  if (["year", "month", "day"].indexOf(S.mode) < 0) S.mode = "month";
  var phone = window.matchMedia ? window.matchMedia("(max-width: 640px)") : null;
  if (phone && phone.addEventListener) phone.addEventListener("change", function () { redraw(); });

  function lockHtml(title) {
    return '<form class="lock-card mini" data-lock autocomplete="on">' + (title ? "<h2>" + esc(title) + "</h2>" : "") +
      '<input class="sr" type="text" name="username" autocomplete="username" value="첨삭" tabindex="-1" aria-hidden="true">' +
      '<input class="lock-in" type="password" name="password" autocomplete="current-password" inputmode="numeric" placeholder="비밀번호" aria-label="비밀번호" required>' +
      '<button class="btn" type="submit">들어가기</button><p class="lock-msg" role="alert"></p></form>';
  }
  function login(form, done) {
    var pw = form.querySelector("input[type=password]"), msg = form.querySelector(".lock-msg"), go = form.querySelector("button[type=submit]");
    if (!pw.value) return;
    go.disabled = true;
    msg.textContent = "";
    CQ.login(pw.value).then(function () {
      pw.value = "";
      toast("잠금을 풀었어요");
      if (done) done();
    }, function (e) {
      msg.textContent = e && e.message || "문제가 생겼어요";
      go.disabled = false;
      pw.select();
    });
  }
  // 🔒 단추: 다른 보기에서도 비밀번호를 넣을 수 있게 작은 창을 띄운다
  var lockOv = null;
  function unlock(back) {
    if (lockOv || !CQ) return;
    lockOv = document.createElement("div");
    lockOv.className = "help-ov lock-ov";
    lockOv.innerHTML = '<div role="dialog" aria-modal="true" aria-label="잠금 풀기">' + lockHtml("잠금 풀기") + '<button type="button" class="help-x lock-x" aria-label="닫기">×</button></div>';
    document.body.appendChild(lockOv);
    function close() {
      if (!lockOv) return;
      lockOv.remove();
      lockOv = null;
      document.removeEventListener("keydown", key);
      if (back && back.focus && document.body.contains(back)) back.focus();
    }
    function key(e) { if (e.key === "Escape") close(); }
    document.addEventListener("keydown", key);
    lockOv.addEventListener("click", function (e) { if (e.target === lockOv || e.target.closest(".lock-x")) close(); });
    lockOv.querySelector("form").addEventListener("submit", function (e) { e.preventDefault(); login(e.target, close); });
    lockOv.querySelector("input[type=password]").focus();
  }

  function render(box, ctx) {
    S.box = box;
    S.ctx = ctx;
    if (!S.cur) S.cur = today();
    holidays();
    exams();
    if (!box._cal) { bind(box); box._cal = true; }
    if (!CQ || !CQ.signedIn()) {
      // 이미 떠 있는 잠금 카드는 그대로 둔다(치던 비밀번호가 지워지지 않게)
      if (!box.querySelector(":scope > .my-lock")) box.innerHTML = '<div class="my-lock">' + lockHtml("") + "</div>";   // 페이지 제목이 이미 '캘린더'라 카드 제목은 없다
      return;
    }
    // 주소 #d-날짜(오늘 할 일에서 온 것): 그 날을 일 보기로 연다. 잠겨 있으면 잠금을 푼 뒤에 연다
    var hd = /^#d-(\d{4}-\d{2}-\d{2})$/.exec(location.hash);
    if (hd) {
      history.replaceState(null, "", location.pathname + location.search);
      S.cur = hd[1];
      S.mode = "day";
      S.form = "";
      setTimeout(function () { var c = box.querySelector(".cal"); if (c) c.scrollIntoView({ block: "nearest" }); }, 0);
    }
    var items = collect(ctx);
    counts(ctx);
    box.innerHTML = '<div class="my">' + nextRow(items) + '<section class="cal" aria-label="캘린더">' + bar() + '<div class="cal-body">' +
      (S.mode === "year" ? yearHtml(items) : S.mode === "day" ? dayHtml(items, ctx) : monthHtml(items)) + "</div></section></div>";
  }
  function redraw() {
    var box = S.box;
    if (!box || !document.body.contains(box) || !box.querySelector(".my, .my-lock")) return;
    if (box.dataset.ime) { S.wait = true; return; }
    var a = document.activeElement, sel = "", s = null, e = null;
    if (a && box.contains(a) && window.CSS && CSS.escape) {
      sel = a.tagName.toLowerCase() + Array.prototype.map.call(a.attributes, function (x) { return /^data-/.test(x.name) ? "[" + x.name + '="' + CSS.escape(x.value) + '"]' : ""; }).join("");
      try { s = a.selectionStart; e = a.selectionEnd; } catch (er) {}
    }
    render(box, S.ctx);
    if (sel && /\[/.test(sel)) {
      var n = box.querySelector(sel);
      if (n) { try { n.focus({ preventScroll: true }); } catch (er) { n.focus(); } try { if (s != null) n.setSelectionRange(s, e); } catch (er) {} }
    }
  }

  // 지원 현황: 머리 요약 칸에 지원함, 서류 합격, 면접, 최종 합격 수
  function counts(ctx) {
    if (!ctx.stats) return;
    var fav = CQ.get("fav"), n = {};
    Object.keys(fav).forEach(function (id) { var s = stateOf(fav[id]); n[s] = (n[s] || 0) + 1; });
    ctx.stats.innerHTML = COUNTS.map(function (k, i) {
      return '<div class="' + (i === 3 ? "win" : i === 2 ? "new" : "") + '"><dt>' + k + "</dt><dd>" + (n[k] || 0) + "<small>건</small></dd></div>";
    }).join("");
  }
  // 다가오는 일정 3개: 공고 일정, 아직 지원 전인 공고 마감, 고른 시험, 중요한 개인 일정. 마감이 많아도 가장 가까운 면접은 늘 넣는다
  function nextRow(items) {
    var t = today(), list = items.filter(function (it) {
      if (it.t === "sr" || it.date < t) return false;
      if (it.t === "pd" || it.t === "xm") return true;
      if (it.t === "dl") return it.p.status === "open" && stateOf(it.f) === "지원 전";
      return it.t === "ev" && it.imp === "high";
    }).sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time) || rank(a) - rank(b); });
    var iv = list.filter(function (it) { return it.t === "pd" && it.kind === "면접"; })[0];
    if (iv && list.indexOf(iv) > 2) list = list.slice(0, 2).concat(iv);
    list = list.slice(0, 3);
    if (!list.length) return '<div class="my-next"><p class="nx-none">다가오는 일정 없음</p></div>';
    return '<div class="my-next">' + list.map(function (it) {
      var k = it.t === "dl" ? "마감" : it.t === "pd" ? it.kind : it.t === "xm" ? "시험" : "일정", n = left(it.date);
      var title = it.t === "ev" ? it.e.title : it.t === "xm" ? label(it) : company(it);
      return '<button type="button" class="nx ' + cls(it) + '" data-cday="' + it.date + '">' +
        '<b class="nx-dd' + (n <= 3 ? " soon" : "") + '">' + ddText(it.date) + "</b>" +
        '<span class="nx-m"><span class="nx-k">' + esc(k) + '</span><span class="nx-t">' + esc(title) + "</span></span>" +
        '<span class="nx-d">' + md(it.date) + (it.time ? " " + esc(it.time) : "") + "</span></button>";
    }).join("") + "</div>";
  }
  function bar() {
    var y = +S.cur.slice(0, 4), m = +S.cur.slice(5, 7);
    var title = S.mode === "year" ? y + "년" : S.mode === "month" ? y + "년 " + m + "월" : (y !== +today().slice(0, 4) ? y + "년 " : "") + mdLong(S.cur).replace("(", " (");
    var loc = home();
    return '<div class="cal-bar"><div class="cal-seg" role="group" aria-label="보기">' +
      [["year", "연"], ["month", "월"], ["day", "일"]].map(function (x) {
        var on = S.mode === x[0];
        return '<button type="button" class="chip' + (on ? " on" : "") + '" data-cmode="' + x[0] + '" aria-pressed="' + on + '">' + x[1] + "</button>";
      }).join("") + "</div>" +
      '<div class="cal-nav"><button type="button" class="cal-arw" data-cstep="-1" aria-label="이전">‹</button>' +
      '<h2 class="cal-t" aria-live="polite">' + esc(title) + "</h2>" +
      '<button type="button" class="cal-arw" data-cstep="1" aria-label="다음">›</button>' +
      '<button type="button" class="chip sm cal-today" data-ctoday>오늘</button></div>' +
      '<div class="cal-setw"><button type="button" class="cal-set" data-cset aria-expanded="' + S.pop + '" aria-label="날씨 위치 ' + esc(loc.name) + '" title="날씨 위치">' +
      '<span aria-hidden="true">⚙</span><span class="cal-set-n">' + esc(loc.name) + "</span></button>" + (S.pop ? popHtml(loc) : "") + "</div></div>";
  }
  function popHtml(loc) {
    var list = S.res || presets();
    S.list = list;
    return '<div class="cal-pop" role="dialog" aria-label="날씨 위치">' +
      '<input type="search" class="cal-q" data-cq value="' + esc(S.q) + '" placeholder="지역 검색" aria-label="지역 검색" autocomplete="off" enterkeyhint="search">' +
      '<ul class="cal-res">' + resHtml(list, loc) + "</ul></div>";
  }
  function resHtml(list, loc) {
    if (S.busy && !list.length) return '<li class="cal-res-s">찾는 중</li>';
    if (!list.length) return '<li class="cal-res-s">결과 없음</li>';
    return list.map(function (r, i) {
      var on = Math.abs(r.lat - loc.lat) < 1e-3 && Math.abs(r.lon - loc.lon) < 1e-3;
      return '<li><button type="button" data-cloc="' + i + '"' + (on ? ' class="on" aria-current="true"' : "") + ">" + esc(r.name) + (r.sub ? "<small>" + esc(r.sub) + "</small>" : "") + "</button></li>";
    }).join("");
  }

  function chip(it, day) {
    var n = (it.t === "dl" || it.t === "pd" || it.t === "xm") ? left(day) : -1;
    return '<span class="ci ' + cls(it) + '">' + (n >= 0 && n <= 7 ? '<b class="ci-dd">' + ddText(day) + "</b>" : "") +
      (it.time && it.t !== "dl" ? '<i class="ci-tm">' + esc(it.time) + "</i>" : "") + esc(label(it)) + "</span>";
  }
  function wxSmall(loc, d) {
    var w = wxOn(loc, d);
    if (!w || !w.icon) return "";
    return '<span class="wx" title="' + esc(w.label + " " + w.hi + "° / " + w.lo + "°") + '"><span class="wx-i" aria-hidden="true">' + w.icon + "</span>" +
      '<span class="wx-t"><b>' + w.hi + "°</b><i>" + w.lo + "°</i></span></span>";
  }
  function monthHtml(items) {
    var y = +S.cur.slice(0, 4), m = +S.cur.slice(5, 7), first = y + "-" + pad(m) + "-01", last = ymd(Date.UTC(y, m, 0));
    var start = addDays(first, -dow(first)), end = addDays(last, 6 - dow(last));
    var idx = index(items, "month", start, end), t = today(), loc = home(), max = phone && phone.matches ? 2 : 3, cells = "";
    for (var d = start; d <= end; d = addDays(d, 1)) {
      var list = (idx[d] || []).sort(byRank), w = dow(d), h = HOL[d];
      var c = "mc" + (d.slice(0, 7) !== first.slice(0, 7) ? " out" : "") + (d === t ? " today" : "") + (w === 0 || h ? " red" : w === 6 ? " sat" : "");
      var aria = mdLong(d) + (h ? " " + h : "") + (list.length ? ", 일정 " + list.length + "개" : "");
      cells += '<button type="button" class="' + c + '" data-cday="' + d + '" aria-label="' + esc(aria) + '">' +
        '<span class="mc-top"><b class="mc-n">' + +d.slice(8) + "</b>" + wxSmall(loc, d) + "</span>" +
        (h ? '<span class="mc-hol">' + esc(h) + "</span>" : "") +
        '<span class="mc-its">' + list.slice(0, list.length > max ? max - 1 : max).map(function (it) { return chip(it, d); }).join("") +
        (list.length > max ? '<span class="ci more">+' + (list.length - max + 1) + "</span>" : "") + "</span></button>";
    }
    return '<div class="mg"><div class="mg-h" aria-hidden="true">' + WEEK.map(function (x, i) { return '<span class="' + (i === 0 ? "red" : i === 6 ? "sat" : "") + '">' + x + "</span>"; }).join("") +
      '</div><div class="mg-b">' + cells + "</div></div>";
  }
  function yearHtml(items) {
    var y = +S.cur.slice(0, 4), idx = index(items, "year", y + "-01-01", y + "-12-31"), t = today(), out = "";
    for (var m = 1; m <= 12; m++) {
      var first = y + "-" + pad(m) + "-01", n = new Date(Date.UTC(y, m, 0)).getUTCDate(), cells = "";
      for (var i = 0; i < dow(first); i++) cells += '<span class="yd-pad"></span>';
      for (var k = 1; k <= n; k++) {
        var d = y + "-" + pad(m) + "-" + pad(k), list = (idx[d] || []).sort(byRank), w = dow(d), h = HOL[d], seen = {}, dots = "";
        list.forEach(function (it) { var c = cls(it).split(" ")[0]; if (!seen[c] && dots.split("<i").length <= 3) { seen[c] = 1; dots += '<i class="' + c + '"></i>'; } });
        var aria = mdLong(d) + (h ? " " + h : "") + (list.length ? ", 일정 " + list.length + "개" : "");
        cells += '<button type="button" class="yd' + (d === t ? " today" : "") + (w === 0 || h ? " red" : w === 6 ? " sat" : "") + (list.length ? " has" : "") +
          '" data-cday="' + d + '" aria-label="' + esc(aria) + '"' + (h ? ' title="' + esc(h) + '"' : "") + ">" + k +
          '<span class="yd-dots">' + dots + "</span></button>";
      }
      out += '<div class="ym' + (first.slice(0, 7) === t.slice(0, 7) ? " now" : "") + '"><button type="button" class="ym-t" data-cmonth="' + first + '">' + m + "월</button>" +
        '<div class="ym-w" aria-hidden="true">' + WEEK.map(function (x) { return "<span>" + x + "</span>"; }).join("") + '</div><div class="ym-g">' + cells + "</div></div>";
    }
    return '<div class="yg">' + out + '</div><p class="cal-lg"><span><i class="c-dl"></i>마감</span><span><i class="c-iv"></i>면접</span>' +
      '<span><i class="c-pd"></i>서류 발표·필기·기타</span><span><i class="c-xm"></i>시험</span><span><i class="c-hi"></i>중요 일정</span><span><i class="c-sc"></i>예약</span></p>';
  }

  // ---------- 일 보기 ----------
  function prepOf(p, d) {
    var at = addDays(d.date, -1) + "T21:00", sched = CQ.get("sched");
    for (var id in sched) {
      var s = sched[id];
      if (s && s.src && s.src.posting === p.id && s.rule && s.rule.type === "once" && s.rule.at === at) return { id: id, at: at };
    }
    return Date.parse(at + ":00+09:00") > Date.now() ? { at: at } : null;
  }
  function postLink(p) {
    return p.company_id ? '<a href="company.html?id=' + encodeURIComponent(p.company_id) + '">' + esc(p.company || "") + "</a>" : esc(p.company || "");
  }
  // 메모 칸: 메모가 있거나 방금 '+ 메모'를 눌렀을 때만 보인다
  function memoField(key, val, input) {
    return val || S.memo === key ? input : '<button type="button" class="chip sm dv-addmemo" data-cmemo="' + esc(key) + '">+ 메모</button>';
  }
  function dayItem(it, day, ctx) {
    var tm = '<span class="dv-tm">' + (it.time ? esc(it.time) : "종일") + "</span>", n = left(day);
    var dd = (it.t === "dl" || it.t === "pd" || it.t === "xm") && n >= 0 ? '<b class="dv-dd' + (n <= 3 ? " soon" : "") + '">' + ddText(day) + "</b>" : "";
    if (it.t === "dl" || it.t === "pd") {
      var p = it.p, extra = "";
      if (it.t === "pd" && it.kind === "면접") {
        var sido = ctx.region(p), w = sido ? wxOn(sidoLoc(sido), day) : null, prep = prepOf(p, it.d);
        if (w && w.icon) extra += '<span class="dv-wx">' + esc(sido) + " " + w.icon + " " + w.hi + "° / " + w.lo + "°" + (w.p != null ? " · 비 " + w.p + "%" : "") + "</span>";
        if (prep && prep.id) extra += '<a class="chip sm dv-prep on" href="chat.html#sched">⏰ 전날 준비 ' + md(prep.at.slice(0, 10)) + " 21:00</a>";
        else if (prep) extra += '<button type="button" class="chip sm dv-prep" data-cprep="' + esc(p.id) + '" data-cdid="' + esc(it.d.id) + '">⏰ 전날 준비 예약</button>';
      }
      return '<li class="dv-it ' + cls(it) + '">' + tm + '<div class="dv-m"><p class="dv-t"><span class="dv-k">' + (it.t === "dl" ? "마감" : esc(it.kind)) + "</span>" + postLink(p) + dd + "</p>" +
        (p.url ? '<a class="dv-s" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.title || "") + "</a>" : '<p class="dv-s">' + esc(p.title || "") + "</p>") +
        (it.t === "pd" ? memoField(it.d.id, it.d.memo, '<input class="dv-memo" type="text" data-cpm="' + esc(p.id) + '" data-cdid="' + esc(it.d.id) + '" value="' + esc(it.d.memo || "") + '" placeholder="메모" aria-label="메모" maxlength="200">') : "") +
        (extra ? '<div class="dv-x">' + extra + "</div>" : "") + "</div></li>";
    }
    if (it.t === "xm") {
      return '<li class="dv-it ' + cls(it) + '">' + tm + '<div class="dv-m"><p class="dv-t"><span class="dv-k">시험</span><a href="exams.html">' + esc(label(it)) + "</a>" + dd + "</p>" +
        '<p class="dv-s">' + esc(it.x.round) + "</p></div></li>";
    }
    if (it.t === "ev") {
      var e = it.e, armed = S.arm === it.id;
      return '<li class="dv-it ' + cls(it) + '">' + tm + '<div class="dv-m"><p class="dv-t"><span class="dv-k">' + (it.imp === "high" ? "중요" : it.imp === "mid" ? "보통" : "낮음") + "</span>" +
        '<span class="dv-n">' + esc(e.title || "일정") + "</span>" + (it.end ? '<span class="dv-r">' + md(it.date) + " ~ " + md(it.end) + "</span>" : "") + "</p>" +
        memoField(it.id, e.memo, '<input class="dv-memo" type="text" data-cem="' + esc(it.id) + '" value="' + esc(e.memo || "") + '" placeholder="메모" aria-label="메모" maxlength="1000">') + "</div>" +
        '<div class="dv-act"><button type="button" class="chip sm" data-cedit="' + esc(it.id) + '">고치기</button>' +
        '<button type="button" class="chip sm dv-del' + (armed ? " armed" : "") + '" data-cdel="' + esc(it.id) + '">' + (armed ? "지울까요?" : "지우기") + "</button></div></li>";
    }
    var s = it.s;
    return '<li class="dv-it ' + cls(it) + (s.enabled === false ? " off" : "") + '">' + tm + '<div class="dv-m"><p class="dv-t"><span class="dv-k">⏰ 예약</span>' +
      '<a class="dv-n" href="chat.html#sched">' + esc(s.title || "예약") + "</a></p>" +
      '<p class="dv-s">' + ruleText(s.rule) + (s.enabled === false ? " · 꺼짐" : "") + "</p></div></li>";
  }
  function formHtml() {
    var f = S.fd;
    return '<form class="ev-form" data-cform>' +
      '<input class="ev-in ev-title" type="text" data-cf="title" value="' + esc(f.title) + '" placeholder="제목" aria-label="제목" maxlength="60" required>' +
      '<div class="ev-row"><label class="ev-f"><span>날짜</span><input type="date" data-cf="date" value="' + esc(f.date) + '" required></label>' +
      '<label class="ev-f"><span>끝 날짜</span><input type="date" data-cf="end" value="' + esc(f.end) + '"></label>' +
      '<label class="ev-f"><span>시간</span><input type="time" data-cf="time" value="' + esc(f.time) + '"></label></div>' +
      '<div class="ev-imp" role="radiogroup" aria-label="중요도">' + IMPS.map(function (x) {
        return '<label class="chip sm"><input class="sr" type="radio" name="cimp" value="' + x[0] + '"' + (f.imp === x[0] ? " checked" : "") + ">" + x[1] + "</label>";
      }).join("") + "</div>" +
      '<textarea class="ev-in ev-memo" data-cf="memo" rows="2" maxlength="1000" placeholder="메모" aria-label="메모">' + esc(f.memo) + "</textarea>" +
      '<div class="ev-btns"><button class="btn sm" type="submit">저장</button><button class="btn sm ghost" type="button" data-ccancel>취소</button></div></form>';
  }
  function dayHtml(items, ctx) {
    var d = S.cur, h = HOL[d], w = wxOn(home(), d);
    var list = items.filter(function (it) { return shows(it, "day") && onDay(it, d); }).sort(byTime);
    var head = '<div class="dv-head">' + (h ? '<span class="dv-hol">' + esc(h) + "</span>" : "") +
      (w && w.icon ? '<span class="dv-hwx"><span class="wx-i" aria-hidden="true">' + w.icon + "</span>" + esc(w.label) + " <b>" + w.hi + "°</b> / " + w.lo + "°" + (w.p != null ? " · 비 " + w.p + "%" : "") + "</span>" : "") +
      '<button type="button" class="btn sm dv-new" data-cnew' + (S.form ? " disabled" : "") + ">+ 일정</button></div>";
    var rows = list.map(function (it) { return it.t === "ev" && S.form === it.id ? '<li class="dv-it edit">' + formHtml() + "</li>" : dayItem(it, d, ctx); }).join("");
    return '<div class="dv">' + head + (S.form === "new" ? formHtml() : "") +
      (rows ? '<ul class="dv-list">' + rows + "</ul>" : S.form === "new" ? "" : '<p class="empty dv-none">일정 없음</p>') + "</div>";
  }

  // ---------- 동작 ----------
  function go(day, mode) {
    if (day) S.cur = day;
    if (mode && mode !== S.mode) { S.mode = mode; lsSet("cqj.cal", { mode: mode }); }
    S.form = "";
    S.arm = "";
    S.pop = false;
    redraw();
  }
  // 보기를 바꾼 뒤 달력 머리가 화면 위로 지나가 있으면(휴대폰에서 아래쪽 날짜를 누른 때) 머리가 보이게 올린다
  function toCal() {
    var c = S.box && S.box.querySelector(".cal");
    if (!c) return;
    var nav = document.querySelector(".gnav"), top = c.getBoundingClientRect().top - (nav ? nav.offsetHeight : 0) - 8;
    if (top < 0) window.scrollTo(0, window.scrollY + top);
  }
  function step(n) {
    var y = +S.cur.slice(0, 4), m = +S.cur.slice(5, 7), d = +S.cur.slice(8, 10);
    if (S.mode === "day") return go(addDays(S.cur, n));
    if (S.mode === "year") y += n; else { m += n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } }
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    go(y + "-" + pad(m) + "-" + pad(Math.min(d, last)));
  }
  function save() {
    var f = S.fd, title = (f.title || "").trim();
    if (!title || !isDay(f.date)) return false;
    var id = S.form === "new" ? "e" + CQ.id() : S.form, v = { title: title.slice(0, 60), date: f.date, imp: imp(f.imp), u: new Date().toISOString() };
    if (isDay(f.end) && f.end > f.date) v.end = f.end;
    if (/^\d{2}:\d{2}$/.test(f.time || "")) v.time = f.time;
    if ((f.memo || "").trim()) v.memo = f.memo.trim().slice(0, 1000);
    S.form = "";
    S.cur = f.date;
    CQ.set("cal", id, v);
    redraw();
    return true;
  }
  function favPut(pid, fn) {
    var cur = CQ.get("fav")[pid];
    if (!cur) return;
    var v = JSON.parse(JSON.stringify(cur));
    fn(v);
    v.u = new Date().toISOString();
    CQ.set("fav", pid, v);
  }
  function quiet(fn) { if (S.ctx && S.ctx.quietly) S.ctx.quietly(fn); else fn(); }
  function prep(pid, did) {
    var p = S.ctx.posts().filter(function (x) { return x.id === pid; })[0], f = CQ.get("fav")[pid];
    var d = f && (f.dates || []).filter(function (x) { return x.id === did; })[0];
    if (!p || !d) return;
    var at = addDays(d.date, -1) + "T21:00", co = p.company || "회사";
    CQ.set("sched", "s" + CQ.id(), {
      title: co + " 면접 준비",
      prompt: co + " " + (p.title || "") + " 면접이 " + mdLong(d.date) + (d.time ? " " + d.time : "") + "에 있어. 회사 최근 소식, 예상 질문, 내 서류를 바탕으로 한 답변 방향을 정리해 줘",
      rule: { type: "once", at: at }, enabled: true, created: new Date().toISOString(), src: { posting: pid }
    });
    toast("⏰ " + md(at.slice(0, 10)) + " 21:00 예약했어요");
    redraw();
  }
  var searchT = 0, searchN = 0;
  function search() {
    var q = S.q.trim(), box = S.box, n = ++searchN;
    clearTimeout(searchT);
    if (q.length < 2) { S.res = null; S.busy = false; paintRes(); return; }
    searchT = setTimeout(function () {
      if (box.dataset.ime) return;   // 글자 조합이 끝나면 다시 부른다
      S.busy = true;
      paintRes();
      geoSearch(q).then(function (r) {
        if (n !== searchN) return;
        S.busy = false;
        S.res = r;
        paintRes();
      });
    }, 350);
  }
  // 검색 결과만 바꾼다(검색 칸은 그대로 두어 글자 조합이 끊기지 않게)
  function paintRes() {
    var ul = S.box && S.box.querySelector(".cal-res");
    if (!ul) return;
    S.list = S.res || presets();
    ul.innerHTML = resHtml(S.list, home());
  }
  function bind(box) {
    box.addEventListener("focusout", function (e) {
      if (!e.target.classList || !e.target.classList.contains("dv-memo") || e.target.value) return;
      if (S.memo) { S.memo = ""; setTimeout(redraw, 0); }
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-cmode], [data-cstep], [data-ctoday], [data-cday], [data-cmonth], [data-cset], [data-cloc], [data-cnew], [data-cedit], [data-ccancel], [data-cdel], [data-cprep], [data-cmemo]");
      if (S.pop && !e.target.closest(".cal-setw")) { S.pop = false; if (!b) { redraw(); return; } }
      if (!b || !box.contains(b)) return;
      var d = b.dataset;
      if (d.cmemo) {
        S.memo = d.cmemo;
        redraw();
        var mi = box.querySelector('[data-cem="' + CSS.escape(d.cmemo) + '"], [data-cdid="' + CSS.escape(d.cmemo) + '"].dv-memo');
        if (mi) mi.focus();
        return;
      }
      if (d.cmode) { go("", d.cmode); return toCal(); }
      if (d.cstep) return step(+d.cstep);
      if (d.ctoday != null) return go(today());
      if (d.cday) { go(d.cday, "day"); return toCal(); }
      if (d.cmonth) { go(d.cmonth, "month"); return toCal(); }
      if (d.cset != null) {
        S.pop = !S.pop;
        S.q = "";
        S.res = null;
        redraw();
        var q = box.querySelector(".cal-q");
        if (q) q.focus();
        return;
      }
      if (d.cloc) {
        var r = (S.list || [])[+d.cloc];
        if (!r) return;
        S.pop = false;
        CQ.set("cal", "_settings", Object.assign({}, CQ.get("cal")._settings || {}, { weather: { name: r.name, lat: +(+r.lat).toFixed(4), lon: +(+r.lon).toFixed(4) }, u: new Date().toISOString() }));
        redraw();
        var s = box.querySelector("[data-cset]");
        if (s) s.focus();
        return;
      }
      if (d.cnew != null) {
        S.form = "new";
        S.fd = { title: "", date: S.cur, end: "", time: "", imp: "mid", memo: "" };
        redraw();
        var t = box.querySelector(".ev-title");
        if (t) t.focus();
        return;
      }
      if (d.cedit) {
        var ev = CQ.get("cal")[d.cedit];
        if (!ev) return;
        S.form = d.cedit;
        S.fd = { title: ev.title || "", date: ev.date, end: ev.end || "", time: ev.time || "", imp: imp(ev.imp), memo: ev.memo || "" };
        redraw();
        var t2 = box.querySelector(".ev-title");
        if (t2) t2.focus();
        return;
      }
      if (d.ccancel != null) { S.form = ""; redraw(); return; }
      if (d.cdel) {
        clearTimeout(S.armT);
        if (S.arm === d.cdel) { S.arm = ""; CQ.set("cal", d.cdel, null); toast("지웠어요"); return; }
        S.arm = d.cdel;
        S.armT = setTimeout(function () { S.arm = ""; redraw(); }, 4000);
        redraw();
        return;
      }
      if (d.cprep) prep(d.cprep, d.cdid);
    });
    box.addEventListener("input", function (e) {
      var d = e.target.dataset;
      if (d.cf && S.fd) S.fd[d.cf] = e.target.value;
      if (d.cq != null) { S.q = e.target.value; search(); }
      if (d.cpm) {
        var v = e.target.value;
        quiet(function () {
          favPut(d.cpm, function (x) {
            (x.dates || []).forEach(function (y) { if (y.id === d.cdid) { if (v) y.memo = v; else delete y.memo; } });
          });
        });
      }
      if (d.cem) {
        var ev = CQ.get("cal")[d.cem], m = e.target.value;
        if (!ev) return;
        var n = Object.assign({}, ev, { u: new Date().toISOString() });
        if (m) n.memo = m; else delete n.memo;
        quiet(function () { CQ.set("cal", d.cem, n); });
      }
    });
    box.addEventListener("change", function (e) {
      if (e.target.name === "cimp" && S.fd) S.fd.imp = e.target.value;
    });
    box.addEventListener("submit", function (e) {
      var f = e.target;
      if (f.hasAttribute("data-lock")) { e.preventDefault(); login(f); return; }
      if (f.hasAttribute("data-cform")) {
        e.preventDefault();
        if (!save()) { var t = f.querySelector(".ev-title"); if (t && !t.value.trim()) t.focus(); }
      }
    });
    box.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (S.pop) { S.pop = false; redraw(); var s = box.querySelector("[data-cset]"); if (s) s.focus(); }
      else if (S.form && e.target.closest(".ev-form")) { S.form = ""; redraw(); }
    });
    box.addEventListener("compositionend", function (e) {
      setTimeout(function () {
        if (e.target.dataset && e.target.dataset.cq != null) { S.q = e.target.value; search(); }
        if (S.wait) { S.wait = false; redraw(); }
      }, 0);
    });
  }

  window.addEventListener("hashchange", function () { if (/^#d-/.test(location.hash)) redraw(); });
  window.CQCal = { render: render, unlock: unlock, toast: toast };
})();
