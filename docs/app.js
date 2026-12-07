(function () {
  "use strict";

  var DAY = 86400000;
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function getJSON(name) {
    return fetch("data/" + name + "?t=" + Date.now()).then(function (r) {
      if (!r.ok) throw new Error(name);
      return r.json();
    });
  }
  function opt(name, empty) {
    return getJSON(name).catch(function () { return empty; });
  }
  function cleanName(n) {
    return n.replace(/\(구[ ,].*$/, "").replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").trim();
  }
  function normName(n) {
    return cleanName(n).replace(/[\s.·\-]/g, "").toLowerCase();
  }
  function domainOf(u) {
    return u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[\/?#].*$/, "");
  }
  function shortAddr(a) {
    return a ? a.split(" ").slice(0, 2).join(" ") : "";
  }
  // 직접 넣은 회사, 공고에서 찾은 회사, GMP 적합업소를 합친다. 같은 이름은 앞의 것 하나로 모으고 회사 정보를 붙인다
  var idmap = {};
  function getCompanies() {
    return Promise.all([getJSON("companies.json"), opt("companies_auto.json", []), opt("companies_gmp.json", []), opt("company_info.json", {}), opt("companies_kcia.json", []), opt("homepages.json", {})]).then(function (r) {
      var seen = {}, out = [];
      r[0].forEach(function (c) {
        c.hand = true;
        [c.name].concat(c.aliases || []).forEach(function (n) { seen[normName(n)] = c; });
        out.push(c);
      });
      r[1].forEach(function (c) {
        if (c.agency || c.not_cosmetic) return;
        var k = normName(c.name);
        if (seen[k]) { idmap[c.id] = seen[k].id; if (!seen[k].saramin_url) seen[k].saramin_url = c.saramin_url; return; }
        c.name = cleanName(c.name); seen[k] = c; out.push(c);
      });
      r[2].forEach(function (c) {
        var k = normName(c.name), e = seen[k];
        if (e) { idmap[c.id] = e.id; e.cgmp = c.cgmp; e.cgmp_base = c.cgmp_base; return; }
        seen[k] = c; out.push(c);
      });
      r[4].forEach(function (c) {
        var k = normName(c.name), e = seen[k];
        if (e) { idmap[c.id] = e.id; e.kcia = c.kcia; if (!e.homepage) e.homepage = c.homepage; return; }
        seen[k] = c; out.push(c);
      });
      out.forEach(function (c) {
        var i = c.info = r[3][c.id] || {};
        if (!c.group) c.group = i.group || "기타";
        if (!c.hand && i.business) c.business = i.business;
        if (!c.type && /화장품/.test(c.business + " " + (i.industry || "")) && /제조/.test(c.business + " " + (i.industry || ""))) c.type = "제조";
        c.kind = c.type === "ODM" || c.type === "제조" ? "제조, ODM" : c.type;
        c.where = c.hand ? shortAddr(i.address) : (c.site || shortAddr(i.address));
        c.saramin_url = i.saramin_url || c.saramin_url || "";
        c.homepage = c.homepage || i.homepage || r[5][c.id] || "";
      });
      return out;
    });
  }
  function ownerOf(p) {
    if (p.company_id && idmap[p.company_id]) p.company_id = idmap[p.company_id];
    return p;
  }
  var known = {};

  // 즐겨찾기는 이 브라우저에만 저장한다
  function store(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
  }
  function keep(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
  }
  var FAV = "cqj.fav", FAVCO = "cqj.favco";
  var favs = store(FAV), favCos = store(FAVCO), shown = {};
  var STAR = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3.4l2.7 5.4 6 .9-4.3 4.2 1 5.9-5.4-2.8-5.4 2.8 1-5.9-4.3-4.2 6-.9z"/></svg>';
  function favBtn(kind, id, label) {
    var on = !!(kind === "post" ? favs : favCos)[id];
    return '<button type="button" class="fav' + (label ? " wide" : "") + (on ? " on" : "") + '" data-fav="' + kind + '" data-id="' + esc(id) + '" aria-pressed="' + on + '"' +
      (label ? "" : ' aria-label="즐겨찾기" title="즐겨찾기"') + ">" + STAR + (label ? "<span>" + label + "</span>" : "") + "</button>";
  }
  function favCount() {
    var el = document.getElementById("fav-n"), n = Object.keys(favs).length + Object.keys(favCos).length;
    if (el) el.textContent = n || "";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-fav]");
    if (!b) return;
    e.preventDefault();
    var isPost = b.dataset.fav === "post", id = b.dataset.id, key = isPost ? FAV : FAVCO;
    var bag = store(key);   // 다른 창에서 바꾼 것까지 받아 온다
    if (bag[id]) delete bag[id];
    else {
      bag[id] = { at: new Date().toISOString() };
      var p = isPost && shown[id];
      if (p) bag[id].snap = { id: p.id, company: p.company, company_id: p.company_id, title: p.title, url: p.url, job: p.job, source: p.source, deadline: p.deadline || "", first_seen: p.first_seen, status: p.status };
    }
    keep(key, bag);
    if (isPost) favs = bag; else favCos = bag;
    document.querySelectorAll('[data-fav="' + b.dataset.fav + '"]').forEach(function (x) {
      if (x.dataset.id !== id) return;
      x.classList.toggle("on", !!bag[id]);
      x.setAttribute("aria-pressed", !!bag[id]);
    });
    favCount();
    document.dispatchEvent(new CustomEvent("favchange"));
  });
  function payOf(p) {
    return p.salary && /\d/.test(p.salary) ? p.salary.replace(/\s*\((면접|협의)[^)]*\)\s*$/, "") : "";
  }
  // 한국 시간 기준 오늘 날짜(자정)
  function todayKST() {
    var k = new Date(Date.now() + 9 * 3600000);
    return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  }
  function dayOf(iso) {
    var p = iso.slice(0, 10).split("-");
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }
  function fmtDay(iso) {
    var d = new Date(dayOf(iso));
    return (d.getUTCMonth() + 1) + "." + d.getUTCDate() + "(" + WEEK[d.getUTCDay()] + ")";
  }
  function fmtStamp(iso) {
    return iso.slice(0, 10).replace(/-/g, ".") + " " + iso.slice(11, 16);
  }
  function side(p) {
    if (p.status === "closed") return '<span class="post-dd">마감</span>';
    if (!p.deadline) return '<span class="post-dd">채용 시 마감</span>';
    var left = Math.round((dayOf(p.deadline) - todayKST()) / DAY);
    if (left < 0) return '<span class="post-dd">마감</span>';
    var clock = p.deadline_time && p.deadline_time_for === p.deadline ? " " + p.deadline_time : "";
    return '<span class="post-dd' + (left === 0 ? " today" : left <= 3 ? " soon" : "") + '">' +
      (left === 0 ? "오늘 마감" : "D-" + left) + '</span><span class="post-dl">' + esc(fmtDay(p.deadline) + clock) + "</span>";
  }
  function flag(p) {
    var t = todayKST();
    if (p.status !== "open") return "";
    if (t - dayOf(p.first_seen) <= 2 * DAY) return '<span class="post-new">새 공고</span>';
    if (p.changed_at && t - dayOf(p.changed_at) <= 2 * DAY) return '<span class="post-new chg">내용 변경</span>';
    return "";
  }
  function post(p, withCompany, extra) {
    var co = "";
    shown[p.id] = p;
    if (withCompany) {
      co = p.company_id && known[p.company_id]
        ? '<a href="company.html?id=' + encodeURIComponent(p.company_id) + '">' + esc(p.company) + "</a>"
        : esc(p.company);
    }
    var head = co + flag(p);
    // QA 와 QC 를 따로 표시한다. 둘 다 뽑는 공고는 표지를 두 개 붙인다
    var meta = [p.job === "QA/QC" ? '<span class="tag qa">QA</span><span class="tag qc">QC</span>'
      : p.job === "QA" ? '<span class="tag qa">QA</span>'
      : p.job === "QC" ? '<span class="tag qc">QC</span>'
      : '<span class="tag">' + esc(p.job) + "</span>"];
    [p.career, p.region, p.employment, p.education].forEach(function (v) { if (v) meta.push("<span>" + esc(v) + "</span>"); });
    if (payOf(p)) meta.push('<span class="pay">' + esc(payOf(p)) + "</span>");
    meta.push('<span class="src">' + esc(p.source) + "</span>");
    return '<li class="post' + (p.status === "closed" ? " closed" : "") + '"><div class="post-main">' +
      (head ? '<p class="post-co">' + head + "</p>" : "") +
      '<a class="post-title" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.title) + "</a>" +
      '<p class="post-meta">' + meta.join("") + "</p></div>" +
      '<div class="post-side">' + side(p) + "</div>" + (extra ? extra(p) : "") + favBtn("post", p.id) + "</li>";
  }
  function postList(items, withCompany, extra) {
    return '<ul class="posts">' + items.map(function (p) { return post(p, withCompany, extra); }).join("") + "</ul>";
  }
  function companyCard(c, open) {
    var i = c.info, rows = "", marks = [], meta = [];
    if (c.cgmp) marks.push('<span class="mark">CGMP</span>');
    if (c.research) marks.push('<span class="mark">기업조사</span>');
    if (c.where) meta.push(c.where);
    if (i.founded) meta.push(i.founded.slice(0, 5) + " 설립");
    if (i.employees) meta.push("사원 " + i.employees);
    if (c.hand && c.site) rows += "<dt>품질 근무지</dt><dd>" + esc(c.site) + "</dd>";
    if (c.hiring) rows += "<dt>품질 채용</dt><dd>" + esc(c.hiring) + "</dd>";
    var foot = (open[c.id] ? '<span class="open">접수 중 ' + open[c.id] + "건</span>" : "") +
      (c.homepage ? '<a class="home" href="' + esc(c.homepage) + '" target="_blank" rel="noopener" title="회사 홈페이지">' + esc(domainOf(c.homepage)) + "</a>" : "");
    return '<div class="card">' + favBtn("co", c.id) + '<p class="grp">' + esc(c.group) + (marks.length ? '<span class="marks">' + marks.join("") + "</span>" : "") + '</p><h3><a class="card-link" href="company.html?id=' + encodeURIComponent(c.id) + '">' + esc(c.name) + "</a></h3>" +
      '<p class="biz">' + esc(c.business) + "</p>" + (meta.length ? '<p class="meta">' + esc(meta.join(" · ")) + "</p>" : "") + (rows ? "<dl>" + rows + "</dl>" : "") +
      (foot ? '<p class="foot">' + foot + "</p>" : "") + "</div>";
  }
  function byDeadline(a, b) {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    var x = a.deadline || "9999", y = b.deadline || "9999";
    if (a.status === "closed") return x < y ? 1 : x > y ? -1 : 0;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  function byNewest(a, b) {
    var x = a.posted || a.first_seen.slice(0, 10), y = b.posted || b.first_seen.slice(0, 10);
    return x < y ? 1 : x > y ? -1 : 0;
  }
  function expire(p) {
    if (p.status === "open" && p.deadline && dayOf(p.deadline) < todayKST()) p.status = "closed";
    // 오늘 마감인 공고는 마감 시각이 지나면 마감으로 본다
    if (p.status === "open" && p.deadline && p.deadline_time && p.deadline_time_for === p.deadline && dayOf(p.deadline) === todayKST()) {
      var k = new Date(Date.now() + 9 * 3600000), t = p.deadline_time.split(":");
      if (k.getUTCHours() * 60 + k.getUTCMinutes() > +t[0] * 60 + +t[1]) p.status = "closed";
    }
    return p;
  }
  function showChecked() {
    getJSON("status.json").then(function (s) {
      var el = document.getElementById("checked");
      if (el) el.textContent = "마지막 확인 " + fmtStamp(s.last_run);
    }).catch(function () {});
  }

  // 공고 목록
  function initPostings() {
    Promise.all([getJSON("postings.json"), getCompanies()]).then(function (res) {
      var posts = res[0].map(expire).map(ownerOf), types = {}, groups = {}, researched = {};
      res[1].forEach(function (c) { types[c.id] = c.kind; groups[c.id] = c.group; known[c.id] = 1; if (c.research) researched[c.id] = 1; });
      var state = { job: "all", entry: false, registered: false, closed: false, pay: false, type: "", group: "", sido: "", sort: "deadline", q: "" };
      var box = document.getElementById("list"), count = document.getElementById("count");

      var sidos = {};
      posts.forEach(function (p) { if (p.sido) sidos[p.sido] = 1; });
      var sel = document.getElementById("f-sido");
      Object.keys(sidos).sort().forEach(function (s) {
        var o = document.createElement("option"); o.value = s; o.textContent = s; sel.appendChild(o);
      });

      var live = posts.filter(function (p) { return p.status === "open"; }), t0 = todayKST();
      function num(f) { return live.filter(f).length; }
      document.getElementById("stats").innerHTML = [
        ["hot", "오늘 마감", num(function (p) { return p.deadline && dayOf(p.deadline) === t0; })],
        ["", "3일 안 마감", num(function (p) { return p.deadline && dayOf(p.deadline) - t0 <= 3 * DAY; })],
        ["new", "새 공고", num(function (p) { return t0 - dayOf(p.first_seen) <= 2 * DAY; })],
        ["", "신입 가능", num(function (p) { return p.entry; })]
      ].map(function (r) { return '<div class="' + r[0] + '"><dt>' + r[1] + "</dt><dd>" + r[2] + "<small>건</small></dd></div>"; }).join("");

      function render() {
        var q = state.q.trim().toLowerCase();
        var items = posts.filter(function (p) {
          if (!state.closed && p.status !== "open") return false;
          if (state.job === "QA" && p.job !== "QA" && p.job !== "QA/QC") return false;
          if (state.job === "QC" && p.job !== "QC" && p.job !== "QA/QC") return false;
          if (state.entry && !p.entry) return false;
          if (state.registered && !researched[p.company_id]) return false;
          if (state.pay && !payOf(p)) return false;
          if (state.type && types[p.company_id] !== state.type) return false;
          if (state.group && groups[p.company_id] !== state.group) return false;
          if (state.sido && p.sido !== state.sido) return false;
          if (q && (p.company + " " + p.title + " " + p.region).toLowerCase().indexOf(q) < 0) return false;
          return true;
        });
        items.sort(state.sort === "deadline" ? byDeadline : byNewest);
        count.textContent = items.length + "건";
        box.innerHTML = items.length ? postList(items, true) : '<p class="empty">조건에 맞는 공고가 없습니다.</p>';
      }

      var jobs = document.querySelectorAll("[data-job]");
      jobs.forEach(function (b) {
        b.addEventListener("click", function () {
          state.job = b.dataset.job;
          jobs.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
          render();
        });
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.dataset.toggle;
          state[k] = !state[k];
          b.classList.toggle("on", state[k]);
          b.setAttribute("aria-pressed", state[k]);
          render();
        });
      });
      [["f-type", "type"], ["f-group", "group"], ["f-sido", "sido"], ["f-sort", "sort"]].forEach(function (m) {
        document.getElementById(m[0]).addEventListener("change", function (e) { state[m[1]] = e.target.value; render(); });
      });
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
      render();
    }).catch(function () {
      document.getElementById("list").innerHTML = '<p class="empty">공고를 불러오지 못했습니다.</p>';
    });
  }

  // 회사 목록
  function initCompanies() {
    Promise.all([getCompanies(), getJSON("postings.json")]).then(function (res) {
      var all = res[0], open = {};
      res[1].map(expire).map(ownerOf).forEach(function (p) { if (p.status === "open" && p.company_id) open[p.company_id] = (open[p.company_id] || 0) + 1; });
      var state = { group: "", kind: "", research: false, cgmp: false, open: false, q: "" };
      var box = document.getElementById("companies"), count = document.getElementById("count"), tabs = document.getElementById("f-group");

      var order = ["대기업", "중견기업", "중소기업", "기타"], n = {};
      all.forEach(function (c) { n[c.group] = (n[c.group] || 0) + 1; });
      tabs.innerHTML = '<button type="button" class="chip on" data-group="" aria-pressed="true">전체 ' + all.length + "</button>" +
        order.filter(function (g) { return n[g]; }).map(function (g) {
          return '<button type="button" class="chip" data-group="' + g + '" aria-pressed="false">' + g + " " + n[g] + "</button>";
        }).join("");

      function card(c) { return companyCard(c, open); }
      function render() {
        var q = state.q.trim().toLowerCase();
        var items = all.filter(function (c) {
          if (state.group && c.group !== state.group) return false;
          if (state.kind && c.kind !== state.kind) return false;
          if (state.research && !c.research) return false;
          if (state.cgmp && !c.cgmp) return false;
          if (state.open && !open[c.id]) return false;
          if (q && (c.name + " " + c.business + " " + c.site + " " + (c.info.address || "") + " " + (c.info.industry || "")).toLowerCase().indexOf(q) < 0) return false;
          return true;
        });
        items.sort(function (a, b) {
          var ra = a.research ? 0 : a.hiring ? 1 : 2, rb = b.research ? 0 : b.hiring ? 1 : 2;
          if (ra !== rb) return ra - rb;
          var d = (open[b.id] || 0) - (open[a.id] || 0);
          return d || a.name.localeCompare(b.name, "ko");
        });
        count.textContent = items.length + "곳";
        box.innerHTML = items.length ? '<div class="cards">' + items.map(card).join("") + "</div>" : '<p class="empty">조건에 맞는 회사가 없습니다.</p>';
      }
      tabs.addEventListener("click", function (e) {
        var b = e.target.closest("[data-group]");
        if (!b) return;
        state.group = b.dataset.group;
        tabs.querySelectorAll("[data-group]").forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
        render();
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.dataset.toggle;
          state[k] = !state[k];
          b.classList.toggle("on", state[k]);
          b.setAttribute("aria-pressed", state[k]);
          render();
        });
      });
      document.getElementById("f-kind").addEventListener("change", function (e) { state.kind = e.target.value; render(); });
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
      render();
    });
  }

  // 기업조사 본문을 절 단위 카드로 나눈다
  function researchCards(html) {
    var tmp = document.createElement("div");
    tmp.innerHTML = html;
    tmp.querySelectorAll("div.blk").forEach(function (d) {
      while (d.firstChild) d.parentNode.insertBefore(d.firstChild, d);
      d.remove();
    });
    tmp.querySelectorAll("table").forEach(function (t) {
      var w = document.createElement("div"); w.className = "tbl";
      t.parentNode.insertBefore(w, t); w.appendChild(t);
    });
    var out = document.createElement("div"), card = null;
    Array.prototype.slice.call(tmp.childNodes).forEach(function (n) {
      if (n.nodeType === 3 && !n.textContent.trim()) return;
      if (!card || n.nodeName === "H2") {
        card = document.createElement("section"); card.className = "rcard"; out.appendChild(card);
      }
      if (n.nodeName === "H2") n.textContent = n.textContent.replace(/^\d+\.\s*/, "");
      card.appendChild(n);
    });
    return out.innerHTML;
  }

  // 회사 상세
  function initCompany() {
    var id = new URLSearchParams(location.search).get("id");
    Promise.all([getCompanies(), getJSON("postings.json"), opt("recalls.json", null)]).then(function (res) {
      id = idmap[id] || id;
      var c = res[0].filter(function (x) { return x.id === id; })[0];
      var box = document.getElementById("company");
      if (!c) { box.innerHTML = '<section class="section"><div class="wrap"><p class="empty">회사를 찾지 못했습니다.</p></div></section>'; return; }
      document.title = c.name + " | 화장품 품질 채용";
      var mine = res[1].map(expire).map(ownerOf).filter(function (p) { return p.company_id === id; });
      var i = c.info;
      var open = mine.filter(function (p) { return p.status === "open"; }).sort(byDeadline);
      var closed = mine.filter(function (p) { return p.status !== "open"; }).sort(byDeadline);

      var facts = [[c.hand ? "품질 근무지" : c.gmp ? "제조소" : "위치", c.site], ["품질 채용", c.hiring], ["전형", c.process]]
        .filter(function (r) { return r[1]; })
        .map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("");
      var cta = (c.career_url ? '<a class="btn" href="' + esc(c.career_url) + '" target="_blank" rel="noopener">채용 사이트</a>' : "") +
        (c.homepage ? '<a class="btn' + (c.career_url ? " ghost" : "") + '" href="' + esc(c.homepage) + '" target="_blank" rel="noopener">홈페이지</a>' : "") +
        (c.saramin_url ? '<a class="btn ghost" href="' + esc(c.saramin_url) + '" target="_blank" rel="noopener">사람인 기업정보</a>' : "") +
        (c.research ? '<a class="btn ghost" href="#research">기업조사 보기</a>' : "") + favBtn("co", c.id, "즐겨찾기");

      var months = [];
      for (var k = 0; k < 12; k++) months.push(0);
      mine.forEach(function (p) { var d = p.posted || p.first_seen.slice(0, 10); months[+d.slice(5, 7) - 1]++; });
      var monthHtml = months.map(function (n, m) {
        return '<div class="' + (n ? "has" : "") + '"><b>' + (n || "") + "</b>" + (m + 1) + "월</div>";
      }).join("");

      var rows = [["설립", i.founded], ["기업형태", i.form], ["사원수", i.employees], ["매출액", i.revenue], ["업종", i.industry],
        ["사업내용", i.business], ["대표자", i.ceo], ["주소", i.address], ["홈페이지에 표기된 인증", (i.certs || []).join(", ")],
        ["대한화장품협회", c.kcia || ""]]
        .filter(function (r) { return r[1]; })
        .map(function (r) { return "<tr><th>" + r[0] + "</th><td>" + esc(r[1]) + "</td></tr>"; }).join("");
      var infoHtml = rows ? "<h2>회사 정보</h2>" + (i.csn ? '<p class="caption">사람인 기업정보, ' + esc(i.checked.replace(/-/g, ".")) + " 확인</p>" : "") +
        '<table class="plain kv">' + rows + "</table>" : "";
      if (c.cgmp) {
        infoHtml += '<h2' + (rows ? ' class="next"' : "") + '>CGMP 적합업소</h2><p class="caption">식약처 화장품 GMP 적합업소 현황, ' + esc(c.cgmp_base.replace(/-/g, ".")) + " 기준</p>" +
          '<div class="tbl"><table class="plain cg"><thead><tr><th>제조소</th><th>적합 판정일</th><th>범위</th></tr></thead><tbody>' +
          c.cgmp.map(function (g) { return "<tr><td>" + esc(g.address) + "</td><td>" + esc(g.date.replace(/-/g, ".")) + "</td><td>" + esc(g.scope) + "</td></tr>"; }).join("") + "</tbody></table></div>";
      }

      var recallHtml = "";
      if (res[2]) {
        var names = {};
        [c.name].concat(c.aliases || []).forEach(function (n) { names[normName(n)] = 1; });
        var hit = res[2].items.filter(function (x) { return names[normName(x.company)] || (x.maker && names[normName(x.maker)]); });
        recallHtml = '<section class="section info"><div class="wrap"><h2>회수·판매중지 공표</h2><p class="caption">소비자24 리콜-화장품, ' + esc(res[2].checked.replace(/-/g, ".")) + " 확인</p>" +
          (hit.length ? recallRows(hit, false) : '<p class="empty">공표된 회수가 없습니다.</p>') +
          '<p class="more"><a href="https://nedrug.mfds.go.kr/pbp/CCBAO01/getList?searchTypeCode=C" target="_blank" rel="noopener">식약처 화장품 행정처분 조회</a></p></div></section>';
      }

      box.innerHTML =
        '<header class="tile parchment"><div class="wrap"><p class="eyebrow">' + esc(c.group) + (c.type ? ", " + esc(c.type) : "") + "</p><h1>" + esc(c.name) + "</h1>" +
        '<p class="lead">' + esc(c.business) + "</p>" + (i.desc ? '<p class="desc">' + esc(i.desc) + "</p>" : "") + '<div class="cta">' + cta + "</div></div>" +
        (facts ? '<dl class="facts">' + facts + "</dl>" : "") + "</header>" +
        '<section class="section"><div class="wrap"><h2>접수 중인 품질 공고</h2>' +
        (open.length ? postList(open, false) : '<p class="empty">접수 중인 품질 공고가 없습니다.</p>') +
        (closed.length ? '<h2 class="next">지난 공고</h2>' + postList(closed, false) : "") +
        (mine.length ? '<h2 class="next">품질 공고가 올라온 달</h2><div class="months">' + monthHtml + "</div>" : "") +
        "</div></section>" +
        (infoHtml ? '<section class="section info"><div class="wrap">' + infoHtml + "</div></section>" : "") + recallHtml +
        (c.research ? '<section class="section parchment" id="research"><div class="wrap"><h2>기업조사</h2><p class="caption" id="research-note"></p><div class="research" id="research-body"></div></div></section>' : "");

      if (!c.research) return;
      fetch("data/company/" + encodeURIComponent(id) + ".html?t=" + Date.now()).then(function (r) {
        if (!r.ok) throw new Error("none");
        return r.text();
      }).then(function (html) {
        document.getElementById("research-note").textContent = "2026년 12월 5일 조사";
        document.getElementById("research-body").innerHTML = researchCards(html);
      }).catch(function () {
        document.getElementById("research").remove();
        var g = box.querySelector('.btn.ghost[href="#research"]'); if (g) g.remove();
      });
    });
  }

  // 수집 현황
  function initStatus() {
    getJSON("status.json").then(function (s) {
      var rows = s.sources.map(function (x) {
        return "<tr><td>" + esc(x.name) + "</td><td>" + (x.at ? fmtStamp(x.at) : "") + "</td><td>" + (x.ok ? '<span class="ok">정상</span>' : '<span class="bad">실패</span>') + "</td><td>" + x.found + "건</td><td>" + esc(x.error || "") + "</td></tr>";
      }).join("");
      function tile(cls, label, n, unit) { return '<div class="' + cls + '"><dt>' + label + "</dt><dd>" + n + "<small>" + unit + "</small></dd></div>"; }
      document.getElementById("status").innerHTML =
        '<dl class="stats five"><div><dt>마지막 확인</dt><dd class="txt">' + fmtStamp(s.last_run) + "</dd></div>" +
        tile("", "접수 중", s.open, "건") + tile("", "마감", s.closed, "건") + tile("new", "이번에 새로 찾은 공고", s.new, "건") +
        tile(s.failures ? "hot" : "", "수집 실패", s.failures, "곳") + "</dl>" +
        '<h2 class="next">출처별 결과</h2><div class="tbl"><table class="plain"><thead><tr><th>확인한 곳</th><th>확인 시각</th><th>결과</th><th>품질 공고</th><th>오류</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    });
  }

  // 즐겨찾기
  var STATES = ["지원 전", "지원함", "서류 합격", "면접", "최종 합격", "불합격"];
  function initSaved() {
    Promise.all([getJSON("postings.json"), getCompanies()]).then(function (res) {
      var byId = {}, cos = {}, open = {};
      res[1].forEach(function (c) { cos[c.id] = c; known[c.id] = 1; });
      res[0].map(expire).map(ownerOf).forEach(function (p) {
        byId[p.id] = p;
        if (p.status === "open" && p.company_id) open[p.company_id] = (open[p.company_id] || 0) + 1;
      });
      var state = { view: "" }, box = document.getElementById("saved"), count = document.getElementById("count");
      function pick(p) {
        var cur = (favs[p.id] || {}).state || STATES[0];
        return '<select class="chip state' + (cur !== STATES[0] ? " set" : "") + '" data-state="' + esc(p.id) + '" aria-label="지원 현황">' +
          STATES.map(function (s) { return "<option" + (s === cur ? " selected" : "") + ">" + s + "</option>"; }).join("") + "</select>";
      }
      function render() {
        var t0 = todayKST(), posts = Object.keys(favs).map(function (id) {
          var p = byId[id] || favs[id].snap;
          if (p && !byId[id]) { p = expire(p); if (p.status === "open") p.status = "closed"; }   // 목록에서 사라진 공고는 마감으로 본다
          return p;
        }).filter(Boolean).sort(byDeadline);
        var companies = Object.keys(favCos).map(function (id) { return cos[idmap[id] || id]; }).filter(Boolean)
          .sort(function (a, b) { return (open[b.id] || 0) - (open[a.id] || 0) || a.name.localeCompare(b.name, "ko"); });
        function st(p) { return (favs[p.id] || {}).state || STATES[0]; }
        var live = posts.filter(function (p) { return p.status === "open"; });
        count.textContent = (posts.length + companies.length) + "개";
        document.getElementById("stats").innerHTML = [
          ["", "공고", posts.length, "건"],
          ["hot", "3일 안 마감", live.filter(function (p) { return st(p) === STATES[0] && p.deadline && dayOf(p.deadline) - t0 <= 3 * DAY; }).length, "건"],
          ["new", "지원한 공고", posts.filter(function (p) { return st(p) !== STATES[0]; }).length, "건"],
          ["", "회사", companies.length, "곳"]
        ].map(function (r) { return '<div class="' + r[0] + '"><dt>' + r[1] + "</dt><dd>" + r[2] + "<small>" + r[3] + "</small></dd></div>"; }).join("");
        var list = posts.filter(function (p) {
          if (state.view === "todo") return p.status === "open" && st(p) === STATES[0];
          if (state.view === "done") return st(p) !== STATES[0];
          if (state.view === "closed") return p.status !== "open";
          return true;
        });
        box.innerHTML = (state.view === "co" ? "" : "<h2>공고</h2>" + (list.length ? postList(list, true, pick) : '<p class="empty">즐겨찾기한 공고가 없습니다.</p>')) +
          (state.view && state.view !== "co" ? "" : '<h2' + (state.view === "co" ? "" : ' class="next"') + ">회사</h2>" +
            (companies.length ? '<div class="cards">' + companies.map(function (c) { return companyCard(c, open); }).join("") + "</div>" : '<p class="empty">즐겨찾기한 회사가 없습니다.</p>'));
      }
      var views = document.querySelectorAll("[data-view]");
      views.forEach(function (b) {
        b.addEventListener("click", function () {
          state.view = b.dataset.view;
          views.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
          render();
        });
      });
      box.addEventListener("change", function (e) {
        var id = e.target.dataset.state;
        if (!id) return;
        var bag = store(FAV);
        if (!bag[id]) return;
        bag[id].state = e.target.value === STATES[0] ? "" : e.target.value;
        keep(FAV, bag); favs = bag;
        render();
      });
      document.addEventListener("favchange", render);
      render();
    });
  }

  // 공고 본문에 나오는 조건
  function initKeywords() {
    getJSON("postings.json").then(function (all) {
      var posts = all.map(expire).filter(function (p) { return p.tags; });
      var state = { job: "QA", entry: false, closed: false, tag: "" };
      var box = document.getElementById("keywords"), count = document.getElementById("count"), listBox = document.getElementById("list");
      function render() {
        var items = posts.filter(function (p) {
          if (!state.closed && p.status !== "open") return false;
          if (state.job === "QA" && p.job !== "QA" && p.job !== "QA/QC") return false;
          if (state.job === "QC" && p.job !== "QC" && p.job !== "QA/QC") return false;
          if (state.entry && !p.entry) return false;
          return true;
        });
        var n = {};
        items.forEach(function (p) { p.tags.forEach(function (t) { n[t] = (n[t] || 0) + 1; }); });
        var rows = Object.keys(n).sort(function (a, b) { return n[b] - n[a] || a.localeCompare(b, "ko"); });
        if (state.tag && !n[state.tag]) state.tag = "";
        count.textContent = items.length + "건";
        box.innerHTML = rows.length ? '<ul class="bars">' + rows.map(function (t) {
          var pct = Math.round(n[t] / items.length * 100);
          return '<li><button type="button" class="bar' + (t === state.tag ? " on" : "") + '" data-tag="' + esc(t) + '" aria-pressed="' + (t === state.tag) + '"><span class="bar-name">' + esc(t) +
            '</span><span class="bar-track"><span class="bar-fill" style="width:' + Math.max(pct, 1) + '%"></span></span><span class="bar-n"><b>' + pct + "%</b>" + n[t] + "건</span></button></li>";
        }).join("") + "</ul>" : '<p class="empty">조건에 맞는 공고가 없습니다.</p>';
        var paid = items.filter(payOf).sort(byDeadline);
        var picked = state.tag ? items.filter(function (p) { return p.tags.indexOf(state.tag) >= 0; }).sort(byDeadline) : [];
        listBox.innerHTML = (state.tag ? '<h2 class="next" id="picked">' + esc(state.tag) + " " + picked.length + "건</h2>" + postList(picked, true) : "") +
          (paid.length ? '<h2 class="next">급여가 적힌 공고 ' + paid.length + "건</h2>" + postList(paid, true) : "");
      }
      var jobs = document.querySelectorAll("[data-job]");
      jobs.forEach(function (b) {
        b.addEventListener("click", function () {
          state.job = b.dataset.job;
          jobs.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
          render();
        });
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.dataset.toggle;
          state[k] = !state[k];
          b.classList.toggle("on", state[k]);
          b.setAttribute("aria-pressed", state[k]);
          render();
        });
      });
      box.addEventListener("click", function (e) {
        var b = e.target.closest("[data-tag]");
        if (!b) return;
        state.tag = state.tag === b.dataset.tag ? "" : b.dataset.tag;
        render();
        var h = document.getElementById("picked");
        if (h) h.scrollIntoView({ block: "start" });
      });
      render();
    });
  }

  // 시험 일정
  function initExams() {
    getJSON("exams.json").then(function (data) {
      var t0 = todayKST(), state = { past: false };
      function left(iso) { return Math.round((dayOf(iso) - t0) / DAY); }
      function dd(iso) { var n = left(iso); return n < 0 ? "" : n === 0 ? "오늘" : "D-" + n; }
      function day(iso) { return iso.slice(2, 10).replace(/-/g, ".") + "(" + WEEK[new Date(dayOf(iso)).getUTCDay()] + ")"; }
      function short(iso) { return day(iso).slice(3); }
      function lastDay(x, r) {
        var m = "";
        x.columns.forEach(function (c) {
          [r[c.key], r[c.key + "_end"], r[c.key + "_start"], r[c.key + "2"]].forEach(function (v) { if (v && v > m) m = v; });
        });
        return m;
      }
      function render() {
        var tiles = [];
        var html = data.exams.map(function (x) {
          var near = null;
          function note(at, what) { if (!near || at < near.at) near = { at: at, what: what }; }
          var rows = x.rounds.map(function (r) {
            var over = dayOf(lastDay(x, r)) < t0, taking = false;
            var tds = x.columns.map(function (c) {
              var a = r[c.key + "_start"], z = r[c.key + "_end"], v = r[c.key], txt = "", badge = "", hot = false;
              if (a) {
                txt = day(a) + (z && z !== a ? " ~ " + short(z) : "");
                if (c.event && left(a) <= 0 && left(z || a) >= 0) {
                  if (c.apply) { taking = true; badge = "마감 " + dd(z || a); hot = left(z || a) <= 3; note(z || a, r.round + " " + c.event + " 마감"); }
                  else { badge = "진행 중"; hot = true; }
                } else if (c.event && left(a) > 0) { badge = dd(a); note(a, r.round + " " + c.event + (c.apply ? " 시작" : "")); }
              } else if (v) {
                txt = day(v) + (r[c.key + "2"] ? " · " + short(r[c.key + "2"]) : "");
                if (c.event && left(v) >= 0) { badge = dd(v); hot = left(v) <= 3; note(v, r.round + " " + c.event); }
              }
              return "<td>" + esc(txt) + (badge && !over ? '<span class="dday' + (hot ? " hot" : "") + '">' + badge + "</span>" : "") + "</td>";
            }).join("");
            if (over && !state.past) return "";
            return "<tr" + (over ? ' class="past"' : "") + "><td>" + esc(r.round) + (taking ? '<span class="badge">접수 중</span>' : "") + "</td>" + tds + "</tr>";
          }).join("");
          if (near) tiles.push('<div><dt>' + esc(x.short + " " + near.what) + "</dt><dd>" + dd(near.at) + "<small>" + short(near.at) + "</small></dd></div>");
          return '<section class="exam"><div class="exam-head"><h2>' + esc(x.name) + "</h2>" + '<a class="home" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.site) + "</a></div>" +
            (x.note ? '<p class="caption">' + esc(x.note) + "</p>" : "") +
            (rows ? '<div class="tbl"><table class="plain ex"><thead><tr><th>회차</th>' + x.columns.map(function (c) { return "<th>" + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows + "</tbody></table></div>"
              : '<p class="empty">남은 일정이 없습니다.</p>') + "</section>";
        }).join("");
        var st = document.getElementById("stats");
        st.className = "stats n" + tiles.length;
        st.innerHTML = tiles.join("");
        document.getElementById("exams").innerHTML = html;
        document.getElementById("count").textContent = data.checked.replace(/-/g, ".") + " 확인";
      }
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () {
          state.past = !state.past;
          b.classList.toggle("on", state.past);
          b.setAttribute("aria-pressed", state.past);
          render();
        });
      });
      render();
    });
  }

  // 회수·판매중지 공표 한 건
  var RECALL_URL = "https://www.consumer.go.kr/user/ftc/consumer/recallInfo/627/selectRecallInfoInternalDetail.do?searchCondition1=0206&recallSn=";
  function recallRows(items, withCompany) {
    return '<div class="tbl"><table class="plain rc"><thead><tr>' + (withCompany ? "<th>업체</th>" : "") + "<th>공표일</th><th>제품</th><th>사유</th><th>구분</th></tr></thead><tbody>" +
      items.map(function (x) {
        return "<tr data-find>" + (withCompany ? "<td>" + esc(cleanName(x.company)) + (x.maker && normName(x.maker) !== normName(x.company) ? '<small>제조 ' + esc(cleanName(x.maker)) + "</small>" : "") + "</td>" : "") +
          "<td>" + esc(x.start.replace(/-/g, ".")) + '</td><td><a href="' + RECALL_URL + encodeURIComponent(x.sn) + '" target="_blank" rel="noopener">' + esc(x.product) + "</a></td><td>" + esc(x.reason) + "</td><td>" + esc(x.kind) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  // 용어·면접: 검색어가 들어간 항목만 남긴다
  function initGuide() {
    var q = document.getElementById("f-q"), tabs = document.querySelectorAll("[data-part]"), part = "";
    function apply() {
      var v = q.value.trim().toLowerCase();
      document.querySelectorAll("[data-find]").forEach(function (el) { el.hidden = !!v && el.textContent.toLowerCase().indexOf(v) < 0; });
      document.querySelectorAll("[data-group]").forEach(function (g) {
        g.hidden = !g.querySelector("[data-find]:not([hidden])") || (!!part && g.dataset.group !== part);
      });
    }
    q.addEventListener("input", apply);
    tabs.forEach(function (b) {
      b.addEventListener("click", function () {
        part = b.dataset.part;
        tabs.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
        apply();
      });
    });
    opt("recalls.json", null).then(function (d) {
      if (!d || !d.items.length) return;
      document.getElementById("recall-note").textContent = "소비자24 리콜-화장품, " + d.checked.replace(/-/g, ".") + " 확인";
      document.getElementById("recalls").innerHTML = recallRows(d.items, true);
      apply();
    });
  }

  var page = document.body.dataset.page;
  favCount();
  showChecked();
  if (page === "postings") initPostings();
  if (page === "companies") initCompanies();
  if (page === "company") initCompany();
  if (page === "status") initStatus();
  if (page === "saved") initSaved();
  if (page === "keywords") initKeywords();
  if (page === "exams") initExams();
  if (page === "guide") initGuide();
})();
