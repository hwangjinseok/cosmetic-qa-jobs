(function () {
  "use strict";

  // 화장품 쪽과 제약 쪽(docs/pharma)이 이 파일을 같이 쓴다. 제약 화면은 pharma.js 가 window.SITE 에 이름, 업종, 자소서 팁, 회수 사유 같은 값을 넣어 두고, 없으면 화장품 값을 쓴다.
  // PRE: 이 기기에 저장하는 이름 앞에 붙는 말. 두 쪽의 필터, 외움 표시, 연습 기록이 섞이지 않게 한다
  var SITE = window.SITE || {}, PRE = SITE.pre || "";

  // 맨 위의 화장품, 제약 단추 줄(.sides)은 화면을 내리면 같이 올라간다. 메뉴 아래에 고정으로 뜨는 창들이 그 높이를 --sb 로 읽는다
  (function () {
    var bar = document.querySelector(".sides"), last = -1;
    if (!bar) return;
    function set() {
      var b = Math.max(0, Math.round(bar.getBoundingClientRect().bottom));
      if (b !== last) { last = b; document.documentElement.style.setProperty("--sb", b + "px"); }
    }
    set();
    addEventListener("scroll", set, { passive: true });
    addEventListener("resize", set);
  })();

  // 다크 모드 스위치. 고른 값은 이 브라우저에만 저장하고, 고른 적이 없으면 기기 설정을 따른다
  (function () {
    var nav = document.querySelector(".gnav-in");
    if (!nav || document.querySelector(".theme")) return;
    var root = document.documentElement, b = document.createElement("button");
    var MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
    var SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
    function dark(on) { if (on) root.dataset.theme = "dark"; else delete root.dataset.theme; }
    function paint() {
      var d = root.dataset.theme === "dark";
      b.setAttribute("aria-checked", d ? "true" : "false");
      b.querySelector(".theme-knob").innerHTML = d ? MOON : SUN;
    }
    b.type = "button";
    b.className = "theme";
    b.setAttribute("role", "switch");
    b.setAttribute("aria-label", "다크 모드");
    b.title = "다크 모드";
    b.innerHTML = '<span class="theme-track"><span class="theme-knob"></span></span>';
    b.addEventListener("click", function () {
      var d = root.dataset.theme !== "dark";
      dark(d);
      try { localStorage.setItem("theme", d ? "dark" : "light"); } catch (e) {}
      paint();
    });
    try {
      matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (e) {
        if (!localStorage.getItem("theme")) { dark(e.matches); paint(); }
      });
    } catch (e) {}
    nav.parentNode.appendChild(b);
    paint();
  })();

  // 사용법: 상단 오른쪽 단추를 누르면 지금 페이지의 사용법을 캡처와 함께 보여 준다. 내용은 help/help.json
  (function () {
    var nav = document.querySelector(".gnav-in");
    if (!nav || document.querySelector(".help-btn")) return;
    var btn = document.createElement("button"), ov = null, data = null, back = null;
    btn.type = "button";
    btn.className = "help-btn";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-label", "사용법");
    btn.title = "사용법";
    btn.innerHTML = '<span aria-hidden="true">?</span>';
    nav.parentNode.appendChild(btn);
    function h(s) {
      return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
    }
    function txt(s) { return h(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
    function load() {
      if (data) return Promise.resolve(data);
      return fetch("help/help.json?t=" + Date.now()).then(function (r) {
        if (!r.ok) throw new Error("help");
        return r.json();
      }).then(function (d) { data = d; return d; });
    }
    // 화면이 여러 장인 페이지는 화면 제목만 늘어놓고, 누른 화면 하나만 그림과 설명을 편다. 설명은 번호와 제목, 누르면 내용
    var curKey = "", shotOpen = {}, stepOpen = {};
    function stepsHtml(key, si, s) {
      return '<ol class="help-steps fold">' + s.steps.map(function (t, i) {
        var id = key + ":" + si + ":" + i, on = !!stepOpen[id], head = '<span class="help-n">' + (i + 1) + "</span><b>" + h(t[0]) + "</b>";
        return "<li" + (on ? ' class="open"' : "") + ">" + (t[1]
          ? '<button type="button" class="help-st" data-step="' + id + '" aria-expanded="' + on + '">' + head + "</button><p" + (on ? "" : " hidden") + ">" + txt(t[1]) + "</p>"
          : '<div class="help-st">' + head + "</div>") + "</li>";
      }).join("") + "</ol>";
    }
    function shotHtml(key, p, s, i) {
      return '<a class="help-zoom" href="help/' + h(s.img) + "?v=" + h(data.v) + '" target="_blank" rel="noopener" title="크게 보기">' +
        '<img src="help/' + h(s.img) + "?v=" + h(data.v) + '" width="' + s.w + '" height="' + s.h + '" alt="' + h(s.caption || p.title) + ' 화면"></a>' + stepsHtml(key, i, s);
    }
    function secHtml(v, title, on, inner) {
      return '<section class="help-sec' + (on ? " open" : "") + '"><h3><button type="button" class="help-sh" data-shot="' + v + '" aria-expanded="' + on + '">' + h(title) + "</button></h3>" +
        (on ? '<div class="help-sb">' + inner() + "</div>" : "") + "</section>";
    }
    function draw(key, keep) {
      if (!data.pages[key]) key = data.order[0];
      var p = data.pages[key], many = p.shots.length > 1, cur = shotOpen[key];
      curKey = key;
      ov.querySelector(".help-tabs").innerHTML = data.order.map(function (k) {
        return '<button type="button" class="chip' + (k === key ? " on" : "") + '" data-help="' + k + '" aria-pressed="' + (k === key) + '">' + h(data.pages[k].tab) + "</button>";
      }).join("");
      var tips = p.tips && p.tips.length ? secHtml("tips", "알아 두면 좋은 것", cur === "tips", function () {
        return '<ul class="help-tips">' + p.tips.map(function (t) { return "<li>" + txt(t) + "</li>"; }).join("") + "</ul>";
      }) : "";
      var body = ov.querySelector(".help-body");
      body.innerHTML = '<h2 id="help-title">' + h(p.title) + "</h2>" + (p.lead ? '<p class="help-lead">' + txt(p.lead) + "</p>" : "") +
        (many ? "" : p.shots.map(function (s, i) {
          return '<figure class="help-shot">' + (s.caption ? "<figcaption>" + h(s.caption) + "</figcaption>" : "") + shotHtml(key, p, s, i) + "</figure>";
        }).join("")) +
        '<div class="help-acc">' + (many ? p.shots.map(function (s, i) {
          return secHtml(i, s.caption || p.title, cur === i, function () { return shotHtml(key, p, s, i); });
        }).join("") : "") + tips + "</div>";
      if (!keep) body.scrollTop = 0;
      var on = ov.querySelector(".help-tabs .on");
      if (on && on.scrollIntoView && !keep) on.scrollIntoView({ block: "nearest", inline: "center" });
    }
    function toggleShot(b) {
      var v = b.dataset.shot === "tips" ? "tips" : +b.dataset.shot, opening = shotOpen[curKey] !== v;
      var body = ov.querySelector(".help-body"), was = b.getBoundingClientRect().top;
      shotOpen[curKey] = opening ? v : -1;
      draw(curKey, true);
      var nb = ov.querySelector('.help-sh[data-shot="' + v + '"]');
      if (!nb) return;
      // 펼 때는 제목을 맨 위로, 접을 때는 제목이 있던 자리 그대로
      body.scrollTop += nb.getBoundingClientRect().top - (opening ? body.getBoundingClientRect().top + 8 : was);
      nb.focus({ preventScroll: true });
    }
    function toggleStep(b) {
      var on = !stepOpen[b.dataset.step], p = b.nextElementSibling;
      stepOpen[b.dataset.step] = on;
      b.setAttribute("aria-expanded", on);
      b.parentNode.classList.toggle("open", on);
      if (p) p.hidden = !on;
    }
    function close() {
      if (!ov) return;
      ov.remove();
      ov = null;
      document.documentElement.classList.remove("help-open");
      document.removeEventListener("keydown", onKey);
      if (location.hash === "#help") history.replaceState(null, "", location.pathname + location.search);
      if (back && back.focus) back.focus();
    }
    function onKey(e) {
      if (!ov) return;
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      var f = ov.querySelectorAll("button, a[href], select, input");
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    function open(key) {
      if (ov) return;
      back = document.activeElement;
      ov = document.createElement("div");
      ov.className = "help-ov";
      ov.innerHTML = '<div class="help-box" role="dialog" aria-modal="true" aria-labelledby="help-title">' +
        '<div class="help-head"><strong>사용법</strong><button type="button" class="help-x" aria-label="닫기">×</button></div>' +
        '<div class="help-tabs" role="group" aria-label="페이지"></div><div class="help-body"><p class="help-lead">불러오는 중</p></div></div>';
      document.body.appendChild(ov);
      document.documentElement.classList.add("help-open");
      document.addEventListener("keydown", onKey);
      ov.addEventListener("click", function (e) {
        if (e.target === ov || e.target.closest(".help-x")) { close(); return; }
        var t = e.target.closest("[data-help]");
        if (t) { draw(t.dataset.help); return; }
        var sh = e.target.closest("button[data-shot]"), sp = e.target.closest("button[data-step]");
        if (sh) toggleShot(sh);
        else if (sp) toggleStep(sp);
      });
      ov.querySelector(".help-x").focus();
      load().then(function () { if (ov) draw(key); }).catch(function () {
        if (ov) ov.querySelector(".help-body").innerHTML = '<p class="empty">사용법을 불러오지 못했어.</p>';
      });
    }
    btn.addEventListener("click", function () { open(document.body.dataset.page || ""); });
    if (location.hash === "#help") open(document.body.dataset.page || "");
  })();

  // 영상 창: 폭죽 영상과 함박눈 영상이 같이 쓴다. list: [영상 번호, 칸 이름, 올린 곳]. 다른 사이트에 넣어 보기가 허용된 영상만
  function esc2(t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  var vidOv = null;
  function videoBox(title, list, back) {
    if (vidOv) return;
    var ov = vidOv = document.createElement("div");
    function play(i) {
      var v = list[i];
      ov.querySelector(".vid-frame").innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + v[0] + '?autoplay=1&rel=0&playsinline=1" title="' + esc2(v[1]) + ' 영상" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"></iframe>';
      ov.querySelector(".vid-who").textContent = v[2];
      ov.querySelector(".vid-yt").href = "https://www.youtube.com/watch?v=" + v[0];
      ov.querySelectorAll("[data-vid]").forEach(function (x) { var on = +x.dataset.vid === i; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    }
    function close() {
      if (!vidOv) return;
      ov.remove();   // 영상도 함께 멈춘다
      vidOv = null;
      document.documentElement.classList.remove("help-open");
      document.removeEventListener("keydown", key);
      if (back && back.focus) back.focus();
    }
    function key(e) { if (e.key === "Escape") { e.preventDefault(); close(); } }
    ov.className = "help-ov vid-ov";
    ov.innerHTML = '<div class="help-box vid-box" role="dialog" aria-modal="true" aria-labelledby="vid-title">' +
      '<div class="help-head"><strong id="vid-title">' + esc2(title) + '</strong><button type="button" class="help-x" aria-label="닫기">×</button></div>' +
      '<div class="help-tabs" role="group" aria-label="영상">' + list.map(function (v, i) {
        return '<button type="button" class="chip" data-vid="' + i + '" aria-pressed="false">' + esc2(v[1]) + "</button>";
      }).join("") + "</div>" +
      '<div class="vid-body"><div class="vid-frame"></div><p class="vid-src"><span class="vid-who"></span> <a class="vid-yt" href="#" target="_blank" rel="noopener">유튜브에서 보기</a></p></div></div>';
    document.body.appendChild(ov);
    document.documentElement.classList.add("help-open");
    document.addEventListener("keydown", key);
    ov.addEventListener("click", function (e) {
      if (e.target === ov || e.target.closest(".help-x")) { close(); return; }
      var t = e.target.closest("[data-vid]");
      if (t) play(+t.dataset.vid);
    });
    play(0);
    ov.querySelector(".help-x").focus();
  }
  // 오른쪽 위 둥근 단추와 누르면 펴지는 작은 메뉴(폭죽, 눈). items(): [{ icon, label, cls, run(btn) }]
  function navButton(cls, name, icon, items) {
    var nav = document.querySelector(".gnav-in");
    if (!nav || document.querySelector("." + cls)) return;
    var btn = document.createElement("button"), menu = null;
    btn.type = "button";
    btn.className = cls;
    btn.title = name;
    btn.setAttribute("aria-label", name);
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = icon;
    nav.parentNode.appendChild(btn);
    function close() {
      if (!menu) return;
      menu.remove();
      menu = null;
      btn.setAttribute("aria-expanded", "false");
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", key);
    }
    function outside(e) { if (menu && !menu.contains(e.target) && !btn.contains(e.target)) close(); }
    function key(e) { if (e.key === "Escape") { close(); btn.focus(); } }
    function open() {
      var r = btn.getBoundingClientRect(), list = items();
      menu = document.createElement("div");
      menu.className = "fw-menu";
      menu.setAttribute("role", "menu");
      menu.style.top = Math.round(r.bottom + 8) + "px";
      menu.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + "px";
      menu.innerHTML = list.map(function (it, i) {
        return '<button type="button" role="menuitem" data-i="' + i + '"><span class="fw-i' + (it.cls ? " " + it.cls : "") + '">' + it.icon + "</span>" + it.label + "</button>";
      }).join("");
      document.body.appendChild(menu);
      btn.setAttribute("aria-expanded", "true");
      menu.querySelector("button").focus();
      document.addEventListener("click", outside, true);
      document.addEventListener("keydown", key);
      menu.addEventListener("click", function (e) {
        var b = e.target.closest("[data-i]");
        if (!b) return;
        var it = list[+b.dataset.i];
        close();
        it.run(btn);
      });
    }
    btn.addEventListener("click", function () { if (menu) close(); else open(); });
  }
  var BURST = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>';
  var PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
  var FLAKE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5v19M3.8 7.25l16.4 9.5M20.2 7.25L3.8 16.75M9.6 4.2L12 6.4l2.4-2.2M9.6 19.8l2.4-2.2 2.4 2.2M4.2 11.3l3-.9-.7-3.1M19.8 12.7l-3 .9.7 3.1M19.8 11.3l-3-.9.7-3.1M4.2 12.7l3 .9-.7 3.1"/></svg>';
  var FW_VIDEOS = [["eZWv_Dvyz38", "1시간 불꽃놀이", "Relaxation Time"],
    ["IPNxeKx_nso", "2026 서울 한국팀(한화)", "한화TV, 서울세계불꽃축제 공식"], ["nvom5CttbA0", "2026 서울 영국팀", "한화TV, 서울세계불꽃축제 공식"],
    ["TD9nHm6Ctew", "2026 서울 미국팀", "한화TV, 서울세계불꽃축제 공식"], ["LO9u6dWCJ0c", "2024 서울 하이라이트", "한화TV, 서울세계불꽃축제 공식"]];
  var SNOW_VIDEOS = [["GjoNZbucaLA", "8시간 펑펑 함박눈", "피스풀모닝 Peaceful Morning"], ["3JZ-bhenYaQ", "함박눈 내리는 민속촌", "서울여행워커 Seoul Travel Walker"],
    ["SDPf0hbUA3o", "함박눈 오는 겨울 계곡", "디윈"], ["I6ujHTkgAfI", "폭설 내리는 경복궁", "서울여행워커 Seoul Travel Walker"],
    ["Pe_V92Xp4h0", "눈 내리는 정원 8시간", "힐링모멘트 Healing Moment"], ["nOEADFi_bH0", "헤이리 밤 함박눈", "SoundWatcher 사운드왓쳐"]];
  // 폭죽 단추: 누르면 '폭죽 터트리기'와 '폭죽 영상 보기'를 고른다
  navButton("fw-btn", "폭죽", BURST, function () {
    return [{ icon: BURST, label: "폭죽 터트리기", run: function () { fireworks(true); } },
      { icon: PLAY, label: "폭죽 영상 보기", run: function (b) { videoBox("불꽃놀이 영상", FW_VIDEOS, b); } }];
  });
  // 눈 단추: 폭죽 단추 왼쪽. '눈 내리기'(다시 누르면 그친다)와 '함박눈 영상 보기'
  navButton("snow-btn", "눈", FLAKE, function () {
    var on = !!SN && !SN.stop;
    return [{ icon: FLAKE, cls: "sn", label: on ? "눈 그치기" : "눈 내리기", run: function () { snow(!on, true); } }].concat(
      SNOW_VIDEOS.length ? [{ icon: PLAY, cls: "sn", label: "함박눈 영상 보기", run: function (b) { videoBox("함박눈 영상", SNOW_VIDEOS, b); } }] : []);
  });

  // 좁은 화면 메뉴: 메뉴가 한 줄에 다 안 들어가면 '지금 페이지 이름 ▾' 단추 하나로 접고, 누르면 메뉴 전체가 펼쳐진다
  (function () {
    var nav = document.querySelector(".gnav-in");
    if (!nav || document.querySelector(".nav-cur")) return;
    var links = Array.prototype.filter.call(nav.querySelectorAll("a"), function (a) { return !a.classList.contains("brand"); });
    var on = links.filter(function (a) { return a.classList.contains("on"); })[0];
    var btn = document.createElement("button"), sheet = null;
    btn.type = "button";
    btn.className = "nav-cur";
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", "메뉴" + (on ? ", 지금 " + on.firstChild.textContent.trim() : ""));
    btn.innerHTML = '<span class="nav-cur-t"' + (on && on.dataset.short ? ' data-short="' + on.dataset.short + '"' : "") + ">" + (on ? on.firstChild.textContent.trim() : "메뉴") + '</span><svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var brand = nav.querySelector(".brand");
    nav.insertBefore(btn, brand ? brand.nextSibling : nav.firstChild);
    function close(back) {
      if (!sheet) return;
      sheet.remove();
      sheet = null;
      btn.setAttribute("aria-expanded", "false");
      document.removeEventListener("keydown", key);
      document.removeEventListener("click", outside, true);
      if (back) btn.focus();
    }
    function key(e) { if (e.key === "Escape") close(true); }
    function outside(e) { if (sheet && !sheet.contains(e.target) && !btn.contains(e.target)) close(); }
    btn.addEventListener("click", function () {
      if (sheet) { close(); return; }
      sheet = document.createElement("nav");
      sheet.className = "nav-sheet";
      sheet.setAttribute("aria-label", "메뉴");
      sheet.innerHTML = links.map(function (a) {
        var n = a.querySelector(".n"), cnt = n && n.textContent.trim();
        return '<a href="' + a.getAttribute("href") + '"' + (a.classList.contains("on") ? ' class="on" aria-current="page"' : "") + ">" +
          a.firstChild.textContent.trim() + (cnt ? '<b class="n">' + cnt + "</b>" : "") + "</a>";
      }).join("");
      document.body.appendChild(sheet);
      btn.setAttribute("aria-expanded", "true");
      document.addEventListener("keydown", key);
      document.addEventListener("click", outside, true);
      var first = sheet.querySelector("a.on") || sheet.querySelector("a");
      if (first) first.focus();
    });
    window.addEventListener("resize", function () { if (sheet && getComputedStyle(btn).display === "none") close(); });
  })();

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
  function failed(id, what) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = '<p class="empty">' + what + " 불러오지 못했어요</p>";
  }
  function opt(name, empty) {
    return getJSON(name).catch(function () { return empty; });
  }
  function cleanName(n) {
    return n.replace(/\(구[ ,].*$/, "").replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").trim();
  }
  function normName(n) {
    // 끝에 붙은 영문 이름 괄호는 빼고 맞춘다(하이뷰티와 하이뷰티(HYBEAUTYCo.,Ltd.)는 같은 회사)
    return cleanName(n).replace(/\s*\([^()가-힣]*\)\s*$/, "").replace(/[\s.·\-]/g, "").toLowerCase();
  }
  function domainOf(u) {
    return u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[\/?#].*$/, "");
  }
  function shortAddr(a) {
    return a ? a.split(" ").slice(0, 2).join(" ") : "";
  }
  // 직접 넣은 회사, 공고에서 찾은 회사, GMP 적합업소를 합친다. 같은 이름은 앞의 것 하나로 모으고 회사 정보를 붙인다
  var idmap = {};
  // 화장품이 주업이 아닌 회사(scope.json)는 회사 목록, 공고, 자기소개서에서 뺀다
  var scopeP = null;
  function getScope() {
    return scopeP || (scopeP = opt("scope.json", { drop: {} }).then(function (s) {
      var ids = {}, names = {};
      Object.keys(s.drop || {}).forEach(function (k) { ids[k] = 1; names[normName(s.drop[k])] = 1; });
      return function (id, name) { return !!(ids[id] || (name && names[normName(name)])); };
    }));
  }
  // 다른 곳에도 같이 올라와 한 건으로 합친 공고는 뺀다. 같은 곳에 다시 올린 앞 공고는 지난 공고로 남긴다
  var dupTo = {};
  function getPostings() {
    return Promise.all([getJSON("postings.json"), getScope()]).then(function (r) {
      r[0].forEach(function (p) { if (p.dup) dupTo[p.id] = p.dup; });
      return r[0].filter(function (p) { return (!p.dup || p.dup.split("-")[0] === p.id.split("-")[0]) && !r[1](p.company_id, p.company); });
    });
  }

  // 채용 대행사 번호(companies_auto.json 의 agency). 회사 목록에서는 빼고 공고에는 표시만 붙인다
  var agencyIds = {};
  function isAgency(p) { return !!agencyIds[p.company_id] || /채용\s*대행|헤드헌팅|서치펌/.test(p.title || ""); }
  // 업종: 직접 넣은 값이 먼저. 없으면 사업 내용과 업종 이름에서 용기, 원료, 제조, 유통을 가린다
  function kindOf(c, i) {
    if (SITE.kindOf) return SITE.kindOf(c, i);
    if (c.type === "ODM" || c.type === "제조") return "제조, ODM";
    if (c.type) return c.type;
    var ind = i.industry || "", t = (c.business || "") + " " + ind, made = /화장품 제조업/.test(ind);
    if (!made && /용기|패키지|부자재|금형|튜브|펌프|포장재/.test(t)) return "용기";
    if (!made && /원료|소재|계면활성제|화공약품|안료|향료/.test(t)) return "원료";
    if (/화장품|화장용|비누|향수/.test(t) && /제조|OEM|ODM|충전|충진/i.test(t)) return "제조, ODM";
    if (/화장품|화장용|향수|뷰티/.test(t) && /도매|소매|도소매|전자상거래|무역|수입|판매/.test(t)) return "유통";
    return "";
  }
  // 사업 내용 원문에서 화장품과 이어지는 묶음만 남긴다(부동산 임대, 태양광 발전 같은 곁가지는 뺀다)
  var BIZ_KEY = SITE.bizKey || /화장품|화장용|미용|뷰티|향수|비누|마스크팩|용기|패키지|부자재|원료|소재|계면활성|세제|치약|스킨|헤어|네일|OEM|ODM/i;
  var BIZ_ACT = /제조|도소매|도매|소매|판매|무역|수출|수입|유통|연구|개발|전자상거래|서비스/;
  function bizShort(b, ind) {
    // 화장품이 나오는 첫 묶음만 쓰고, 그 안에서도 화장품과 상관없는 항목(광물자원 중개 등)은 뺀다
    var part = String(b || "").split("/").map(function (x) { return x.trim(); }).filter(function (x) { return x && x.length <= 60 && BIZ_KEY.test(x); })[0] || "";
    var t = part.split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x && (BIZ_KEY.test(x) || BIZ_ACT.test(x)); }).join(", ");
    if (!t && ind && BIZ_KEY.test(ind)) t = ind;
    return t.length > 46 ? t.slice(0, 44).replace(/[,\s]+$/, "") + "…" : t;
  }
  // 회사 로고: data/logos.json 에 있으면 그 그림, 없거나 못 받으면 이름 첫 글자
  function logoHtml(c, big) {
    var name = String(c.name || ""), ch = (name.replace(/^[^가-힣A-Za-z0-9]+/, "").charAt(0) || "?").toUpperCase(), k = 0;
    for (var n = 0; n < name.length; n++) k = (k * 31 + name.charCodeAt(n)) % 997;
    return '<span class="co-logo c' + (k % 6) + (big ? " big" : "") + (c.logo ? " img" : "") + '" data-ch="' + esc(ch) + '" aria-hidden="true">' +
      (c.logo ? '<img src="data/logo/' + esc(c.logo) + '" alt="" loading="lazy" decoding="async">' : esc(ch)) + "</span>";
  }
  document.addEventListener("error", function (e) {
    var t = e.target, box = t && t.tagName === "IMG" && t.parentNode;
    if (!box || !box.classList || !box.classList.contains("co-logo")) return;
    box.classList.remove("img");
    box.textContent = box.dataset.ch || "";
  }, true);

  function getCompanies() {
    return Promise.all([getJSON("companies.json"), opt("companies_auto.json", []), opt("companies_gmp.json", []), opt("company_info.json", {}), opt("companies_kcia.json", []), opt("homepages.json", {}), getScope(), opt("research.json", {}), opt("logos.json", {}), opt("fresh.json", null), opt("research_upd.json", {})]).then(function (r) {
      var seen = {}, out = [], dropped = r[6];
      // 같은 회사로 합칠 때 기업조사(research.json, data/company/<id>.html)가 합쳐진 쪽 번호에만 있으면 그 번호를 남긴다
      function merge(e, c) {
        idmap[c.id] = e.id;
        if (!r[7][e.id] && e.research !== true && !e.researchId && r[7][c.id]) e.researchId = c.id;
        // 회사 정보(사람인)도 본 회사에 빈 칸이면 합쳐진 쪽 것으로 채운다
        var ei = r[3][e.id] = r[3][e.id] || {}, ci = r[3][c.id] || {};
        Object.keys(ci).forEach(function (k) { if (ei[k] == null || ei[k] === "") ei[k] = ci[k]; });
        if (!e.business && c.business) e.business = c.business;
      }
      [0, 1, 2, 4].forEach(function (k) { r[k] = r[k].filter(function (c) { return !dropped(c.id, c.name); }); });
      r[0].forEach(function (c) {
        c.hand = true;
        [c.name].concat(c.aliases || []).forEach(function (n) { seen[normName(n)] = c; });
        out.push(c);
      });
      r[1].forEach(function (c) {
        if (c.agency) agencyIds[c.id] = 1;
        if (c.agency || c.not_cosmetic) return;
        var k = normName(c.name);
        if (seen[k]) { merge(seen[k], c); if (!seen[k].saramin_url) seen[k].saramin_url = c.saramin_url; return; }
        c.name = cleanName(c.name); seen[k] = c; out.push(c);
      });
      r[2].forEach(function (c) {
        var k = normName(c.name), e = seen[k];
        if (e) { merge(e, c); e.cgmp = c.cgmp; e.cgmp_base = c.cgmp_base; return; }
        seen[k] = c; out.push(c);
      });
      r[4].forEach(function (c) {
        var k = normName(c.name), e = seen[k];
        if (e) { merge(e, c); e.kcia = c.kcia; if (!e.homepage) e.homepage = c.homepage; return; }
        seen[k] = c; out.push(c);
      });
      out.forEach(function (c) {
        var i = c.info = r[3][c.id] || {};
        if (!c.group) c.group = i.group || "기타";
        if (!c.hand && i.business) c.business = i.business;
        c.kind = kindOf(c, i);
        // 카드에 보일 사업 한 줄, 사원 수(숫자), 로고 파일
        c.biz = c.hand ? (c.business === c.type ? "" : c.business) : bizShort(c.business, i.industry);
        c.emp = i.employees ? +String(i.employees).replace(/\D/g, "") || 0 : 0;
        c.logo = r[8][c.id] || (c.researchId && r[8][c.researchId]) || "";
        c.where = c.hand ? shortAddr(i.address) : (c.site || shortAddr(i.address));
        c.saramin_url = i.saramin_url || c.saramin_url || "";
        c.homepage = c.homepage || i.homepage || r[5][c.id] || "";
        c.sido = sidoOf(i.address) || sidoOf(c.site) || sidoOf(c.cgmp && c.cgmp[0] && c.cgmp[0].address);
        // research.json: 기업조사를 한 회사와 조사한 날
        if (r[7][c.id]) c.research = r[7][c.id];
        else if (c.researchId) c.research = r[7][c.researchId];
        else if (c.research === true) c.research = "2026-12-05";
        // fresh.json: 기업조사 뒤에 새로 잡힌 자료(소식, 회수 공표, 품질 공고, 자소서 문항). research_upd.json: 월간 보강이 살펴본 날, 고친 날, 고친 내용
        var fr = c.research && r[9] && r[9].companies && r[9].companies[c.id];
        c.fresh = Array.isArray(fr) ? fr.filter(function (x) { return x && x.t && FRESH_KIND[x.k]; }) : [];
        var up = c.research && r[10] && r[10][c.researchId || c.id];
        c.upd = up && typeof up === "object" ? up : null;
      });
      return out;
    });
  }
  function ownerOf(p) {
    if (p.company_id && idmap[p.company_id]) p.company_id = idmap[p.company_id];
    return p;
  }
  var known = {};

  // 이 브라우저에만 두는 값(필터 기억, 지난 방문 등)
  function lsName(key) { return key === "cqj.snow" ? key : PRE + key; }   // 눈은 두 쪽이 같이 쓴다
  function store(key) {
    try { return JSON.parse(localStorage.getItem(lsName(key))) || {}; } catch (e) { return {}; }
  }
  function keep(key, v) {
    try { localStorage.setItem(lsName(key), JSON.stringify(v)); } catch (e) {}
  }
  // 즐겨찾기는 sync.js(window.CQ)의 fav(공고), favco(회사)에 둔다. 이 기기에 바로 저장하고, 비밀번호를 넣은 기기끼리는 서버로 맞춘다
  var CQ = window.CQ;
  function favs() { return CQ ? CQ.get("fav") : {}; }
  function favCos() { return CQ ? CQ.get("favco") : {}; }
  var shown = {};
  var STAR = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3.4l2.7 5.4 6 .9-4.3 4.2 1 5.9-5.4-2.8-5.4 2.8 1-5.9-4.3-4.2 6-.9z"/></svg>';
  // 회사 즐겨찾기는 예전 번호(나중에 다른 회사로 합쳐진 번호)로 저장돼 있을 수 있어 합친 번호로도 찾는다
  function favCoKeys(id) {
    var c = favCos();
    return Object.keys(c).filter(function (k) { return k === id || idmap[k] === id; });
  }
  function favOn(kind, id) { return kind === "post" ? !!favs()[id] : favCoKeys(id).length > 0; }
  function favBtn(kind, id, label) {
    var on = favOn(kind, id);
    return '<button type="button" class="fav' + (label ? " wide" : "") + (on ? " on" : "") + '" data-fav="' + kind + '" data-id="' + esc(id) + '" aria-pressed="' + on + '"' +
      (label ? "" : ' aria-label="' + (kind === "post" ? "관심 공고" : "관심 회사") + '" title="' + (kind === "post" ? "관심 공고" : "관심 회사") + '"') + ">" + STAR + (label ? "<span>" + label + "</span>" : "") + "</button>";
  }
  // 지원 현황에 같이 적어 두는 공고 요약(목록에서 사라져도 무엇이었는지 보이게)
  function snapOf(p) {
    return { id: p.id, company: p.company, company_id: p.company_id, title: p.title, url: p.url, job: p.job, source: p.source, deadline: p.deadline || "", first_seen: p.first_seen, status: p.status };
  }
  // 지원 준비: 공고에서 내 서류 맞춰 보기, 이력서, 자기소개서, 면접 준비로 바로 간다. 고른 공고는 sessionStorage("cq.prep")로 첨삭 탭에 넘기고, 지원 현황에 없으면 넣는다
  var PREPS = [["match", "내 서류와 맞춰 보기"], ["resume", "이력서"], ["essay", "자기소개서"], ["iv", "면접"]], prepMenu = null;
  function closePrep(back) {
    var m = prepMenu;
    if (!m) return;
    prepMenu = null;
    m.el.remove();
    m.btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", m.key);
    window.removeEventListener("scroll", m.shut, true);
    window.removeEventListener("resize", m.shut);
    if (back) m.btn.focus();
  }
  // more: 자소서 문항에서 시작할 때의 문항(q)과 글자 수(limit). p.id 가 없으면 공고 없이 회사만 붙인다
  function goPrep(p, kind, more) {
    if (CQ && p.id && !favs()[p.id]) { var now = new Date().toISOString(); CQ.set("fav", p.id, { at: now, u: now, snap: snapOf(p) }); }
    try {
      sessionStorage.setItem(PRE + "cq.prep", JSON.stringify(Object.assign({ kind: kind, id: p.id || "", company: p.company || "", company_id: p.company_id || "", title: p.title || "", url: p.url || "",
        job: p.job || "", career: p.career || "", deadline: p.deadline || "", deadline_text: p.deadline_text || "" }, more || {})));
    } catch (e) {}
    location.href = "chat.html#prep";
  }
  // 회사 화면과 자소서 문항에서 시작할 때: 지원 현황에 그 회사 공고가 있으면 그 공고를 붙인다. 면접은 지원한 공고부터, 나머지는 접수 중인 공고부터
  var COPREPS = [["essay", "자기소개서"], ["iv", "면접"], ["ask", "회사 질문"]];
  function coFavs(id) {
    var f = favs();
    return Object.keys(f).filter(function (k) { var s = f[k] && f[k].snap, c = s && s.company_id; return !!c && (idmap[c] || c) === id; });
  }
  function coTarget(id, name, kind) {
    var f = favs(), best = null, top = 0;
    coFavs(id).forEach(function (k) {
      var v = f[k], s = expire(Object.assign({}, v.snap, { id: k })), done = v.state === "최종 합격" || v.state === "불합격";
      var open = s.status === "open", n = done ? 0 : kind === "iv" ? (v.state ? 4 : 0) + (open ? 1 : 0) : (open ? 4 : 0) + (v.state ? 1 : 0);
      if (n > top || (n && n === top && String(v.u || "") > String(f[best.id].u || ""))) { top = n; best = s; }
    });
    return best || { id: "", company: name, company_id: id };
  }
  // 첨삭 탭에서 이 공고(회사)로 하던 대화. 첨삭 탭(chat.js linkConv)이 적어 둔 것, 최근 것부터
  function convsOf(kind, id) {
    var f = favs(), c = favCos(), seen = {}, out = [];
    (kind === "post" ? [f[id]] : favCoKeys(id).map(function (k) { return c[k]; }).concat(coFavs(id).map(function (k) { return f[k]; }))).forEach(function (v) {
      (v && Array.isArray(v.convs) ? v.convs : []).forEach(function (x) {
        if (!x || !/^[a-z0-9]+$/.test(x.id || "") || seen[x.id]) return;
        seen[x.id] = 1;
        out.push(x);
      });
    });
    return out.sort(function (a, b) { return String(b.at || "").localeCompare(String(a.at || "")); });
  }
  function convDay(x) { var t = Date.parse(x.at || ""); return isFinite(t) ? fmtDay(new Date(t + 9 * 3600000).toISOString()) : ""; }
  function openPrep(btn) {
    var co = btn.dataset.prepCo, p = co ? null : shown[btn.dataset.prep];
    if (!co && !p) return;
    var convs = convsOf(co ? "co" : "post", co || p.id).slice(0, 3);
    var el = document.createElement("div"), r = btn.getBoundingClientRect();
    el.className = "fw-menu prep-menu";
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", "지원 준비");
    el.innerHTML = (convs.length ? '<p class="fw-h">하던 대화</p>' + convs.map(function (x) {
      return '<a role="menuitem" href="chat.html#c-' + esc(x.id) + '"><span class="t">' + esc(x.t || "대화") + "</span><small>" + esc(convDay(x)) + "</small></a>";
    }).join("") + '<p class="fw-h">새로 시작</p>' : "") +
      (co ? COPREPS : PREPS).map(function (x) { return '<button type="button" role="menuitem" data-prep-go="' + x[0] + '">' + x[1] + "</button>"; }).join("");
    document.body.appendChild(el);
    var w = el.offsetWidth, h = el.offsetHeight, top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    el.style.top = Math.round(top) + "px";
    el.style.left = Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))) + "px";
    btn.setAttribute("aria-expanded", "true");
    prepMenu = { el: el, btn: btn, key: function (e) { if (e.key === "Escape") closePrep(true); }, shut: function () { closePrep(); } };
    document.addEventListener("keydown", prepMenu.key);
    window.addEventListener("scroll", prepMenu.shut, true);
    window.addEventListener("resize", prepMenu.shut);
    el.querySelector("a, button").focus({ preventScroll: true });
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-prep-go]");
      if (b) goPrep(p || coTarget(co, btn.dataset.prepName, b.dataset.prepGo), b.dataset.prepGo);
    });
  }
  document.addEventListener("click", function (e) {
    var q = e.target.closest("[data-es-co]");
    if (q) {   // 자소서 문항의 '이 문항으로 쓰기'
      var es = q.closest(".es").querySelector(".es-q");
      goPrep(coTarget(q.dataset.esCo, q.dataset.esName, "essay"), "essay", { q: es ? es.textContent : "", limit: +q.dataset.esLim || 0 });
      return;
    }
    var b = e.target.closest("[data-prep], [data-prep-co]");
    if (b) {
      e.preventDefault();
      var again = prepMenu && prepMenu.btn === b;
      closePrep();
      if (!again) openPrep(b);
      return;
    }
    if (prepMenu && !prepMenu.el.contains(e.target)) closePrep();
  });
  var armFav = "", armFavT = 0, lastTip = { m: "", at: 0 };
  function tip(msg, once) {
    if (!msg) return;
    if (once && msg === lastTip.m && Date.now() - lastTip.at < 60000) return;
    lastTip = { m: msg, at: Date.now() };
    var t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove("on"); }, 2600);
  }
  function favCount() {
    var el = document.getElementById("fav-n"), n = Object.keys(favs()).length + Object.keys(favCos()).length;
    if (el) el.textContent = n || "";
  }
  // 별 단추를 지금 자료에 맞춘다(다른 창, 다른 기기에서 바꾼 것 포함)
  function paintStars() {
    document.querySelectorAll("[data-fav]").forEach(function (x) {
      var on = favOn(x.dataset.fav, x.dataset.id);
      x.classList.toggle("on", on);
      x.setAttribute("aria-pressed", on);
    });
    favCount();
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-fav]");
    if (!b || !CQ) return;
    e.preventDefault();
    var isPost = b.dataset.fav === "post", id = b.dataset.id, name = isPost ? "fav" : "favco";
    if (isPost && CQ.get(name)[id]) {
      // 지원 현황, 일정, 메모를 적어 둔 공고는 한 번 더 눌러야 지운다(잘못 눌러 한꺼번에 사라지지 않게)
      var cur = CQ.get(name)[id];
      if ((cur.state || cur.memo || (cur.dates && cur.dates.length)) && armFav !== id) {
        armFav = id;
        clearTimeout(armFavT);
        armFavT = setTimeout(function () { armFav = ""; }, 4000);
        tip("적어 둔 지원 현황과 메모도 지워져요. 한 번 더 누르면 지워요");
        return;
      }
      armFav = "";
      CQ.set(name, id, null);
      return;
    }
    var old = isPost ? [] : favCoKeys(id);
    if (old.length) { old.forEach(function (k) { CQ.set(name, k, null); }); return; }
    var now = new Date().toISOString(), it = { at: now, u: now }, p = isPost && shown[id];
    if (p) it.snap = snapOf(p);
    // 회사는 이름을 같이 적어 둔다(나중에 목록에서 빠져도 무엇이었는지 보이게)
    var h3 = !isPost && b.closest(".card") && b.closest(".card").querySelector("h3");
    if (h3) it.name = h3.textContent.trim().slice(0, 60);
    CQ.set(name, id, it);
  });
  if (CQ) CQ.on(function (type, name) {
    if (type === "load" || (type === "change" && (name === "fav" || name === "favco"))) paintStars();
    // 저장하지 못한 것은 알린다(캘린더와 첨삭 화면은 자기 알림을 쓴다)
    if (type === "error" && !window.CQCal && document.body.dataset.page !== "chat") tip(name, true);
  });
  // 고른 필터를 이 브라우저에 기억해 두었다가 다음에 그대로 편다
  function memory(page, state, skip) {
    var base = JSON.parse(JSON.stringify(state)), saved = store("cqj.f." + page);
    Object.keys(state).forEach(function (k) { if (skip.indexOf(k) < 0 && typeof saved[k] === typeof state[k]) state[k] = saved[k]; });
    var btn = document.querySelector("[data-reset]");
    return {
      save: function () {
        var o = {}, dirty = false;
        Object.keys(state).forEach(function (k) { if (skip.indexOf(k) < 0) { o[k] = state[k]; if (state[k] !== base[k]) dirty = true; } });
        keep("cqj.f." + page, o);
        if (btn) btn.hidden = !dirty;
      },
      reset: function () { Object.keys(base).forEach(function (k) { if (skip.indexOf(k) < 0) state[k] = base[k]; }); }
    };
  }
  // 단추와 고르기 칸을 state 에 맞춘다
  function paint(state, selects) {
    var part = SITE.qaOnly && (state.entry || state.exp || state.temp);   // 제약 쪽의 전체는 신입, 경력, 인턴을 고르지 않았을 때 켜진다
    document.querySelectorAll("[data-job]").forEach(function (x) { var on = x.dataset.job === state.job && !part; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    document.querySelectorAll("[data-sec]").forEach(function (x) { var on = x.dataset.sec === state.sec; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    document.querySelectorAll("[data-toggle]").forEach(function (x) { var on = !!state[x.dataset.toggle]; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    (selects || []).forEach(function (m) {
      var el = document.getElementById(m[0]);
      el.value = state[m[1]];
      if (el.value !== state[m[1]]) { state[m[1]] = ""; el.value = ""; }   // 없어진 선택지는 전체로
      el.classList.toggle("set", !!state[m[1]] && m[1] !== "sort");
    });
  }
  var SIDO = [["서울", "서울"], ["경기", "경기"], ["인천", "인천"], ["부산", "부산"], ["대구", "대구"], ["대전", "대전"], ["광주", "광주"], ["울산", "울산"], ["세종", "세종"],
    ["강원", "강원"], ["충북", "충북"], ["충청북", "충북"], ["충남", "충남"], ["충청남", "충남"], ["전북", "전북"], ["전라북", "전북"], ["전남", "전남"], ["전라남", "전남"],
    ["경북", "경북"], ["경상북", "경북"], ["경남", "경남"], ["경상남", "경남"], ["제주", "제주"]];
  function sidoOf(addr) {
    addr = (addr || "").trim();
    for (var k = 0; k < SIDO.length; k++) if (addr.indexOf(SIDO[k][0]) === 0) return SIDO[k][1];
    return "";
  }
  function payText(i) {
    return i.pay ? i.pay.avg + "만원" + (i.pay.min && i.pay.max ? " (최저 " + i.pay.min + " ~ 최고 " + i.pay.max + ")" : "") : "";
  }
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
  var CARD_COND = ["기숙사", "통근버스", "정규직 전환", "교대근무"], fresh = {};
  var DOT = '<span class="dot" title="지난 방문 뒤 올라온 공고"></span>';
  // o.side: 오른쪽 날짜 칸을 다르게 그릴 때(지원 현황의 다음 일정)
  function post(p, withCompany, extra, o) {
    var co = "";
    shown[p.id] = p;
    if (withCompany) {
      co = p.company_id && known[p.company_id]
        ? '<a href="company.html?id=' + encodeURIComponent(p.company_id) + '">' + esc(p.company) + "</a>"
        : esc(p.company);
    }
    var head = (fresh[p.id] ? DOT : "") + co + flag(p);
    // QA 와 QC 를 따로 표시한다. 둘 다 뽑는 공고는 표지를 두 개 붙인다
    var meta = [p.job === "QA/QC" ? '<span class="tag qa">QA</span><span class="tag qc">QC</span>'
      : p.job === "QA" ? '<span class="tag qa">QA</span>'
      : p.job === "QC" ? '<span class="tag qc">QC</span>'
      : '<span class="tag">' + esc(p.job) + "</span>"];
    [p.career, p.region, p.employment].forEach(function (v) { if (v) meta.push("<span>" + esc(v) + "</span>"); });
    if (p.education) meta.push('<span class="edu">' + esc(p.education) + "</span>");
    if (payOf(p)) meta.push('<span class="pay">' + esc(payOf(p)) + "</span>");
    if (p.bundle) meta.push('<span class="cond re" title="여러 직무를 함께 뽑는 공고. 모집 직무에 품질이 있음">묶음 공고</span>');
    if (p._same > 1) meta.push('<span class="cond re" title="같은 제목으로 올라온 지난 공고를 하나로 묶음">같은 공고 ' + p._same + "건</span>");
    else if (p.repost) meta.push('<span class="cond re" title="같은 제목으로 전에도 올라온 공고">재공고' + (p.repost > 1 ? " " + (p.repost + 1) + "번째" : "") + "</span>");
    // 카드에는 공고를 가르는 조건만 싣는다. 수습은 3개월이 아닐 때만
    (p.cond || []).forEach(function (v) {
      if (CARD_COND.indexOf(v) < 0 && !(/^수습 \d+개월$/.test(v) && v !== "수습 3개월")) return;
      meta.push('<span class="cond' + (v === "교대근무" ? " warn" : "") + '">' + esc(v) + "</span>");
    });
    if (SITE.side && /(?:^|[^제])약사(?![법회])/.test(p.title)) meta.push('<span class="cond warn">약사 면허</span>');
    if (isAgency(p)) meta.push('<span class="cond re" title="채용 대행사가 올린 공고">채용 대행</span>');
    meta.push('<span class="src">' + esc(p.source) + "</span>");
    return '<li class="post' + (p.status === "closed" ? " closed" : "") + '" data-post="' + esc(p.id) + '"><div class="post-main">' +
      (head ? '<p class="post-co">' + head + "</p>" : "") +
      '<a class="post-title" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.title) + "</a>" +
      '<p class="post-meta">' + meta.join("") + "</p>" + (extra ? extra(p) : "") + "</div>" +
      '<div class="post-side"><div class="post-when">' + (o && o.side ? o.side(p) : side(p)) + "</div>" +
      (p.status === "open" || favs()[p.id] ? '<button type="button" class="chip sm go-prep" data-prep="' + esc(p.id) + '" aria-haspopup="menu" aria-expanded="false">지원 준비</button>' : "") +
      "</div>" + favBtn("post", p.id) + "</li>";
  }
  function postList(items, withCompany, extra, o) {
    return '<ul class="posts">' + items.map(function (p) { return post(p, withCompany, extra, o); }).join("") + "</ul>";
  }
  function companyCard(c, open) {
    var i = c.info, rows = "", meta = [];
    if (c.where) meta.push(c.where);
    if (i.founded) meta.push(i.founded.slice(0, 5) + " 설립");
    if (i.employees) meta.push("사원 " + i.employees);
    if (c.hand && c.site) rows += "<dt>품질 근무지</dt><dd>" + esc(c.site) + "</dd>";
    if (c.hiring) rows += "<dt>품질 채용</dt><dd>" + esc(c.hiring) + "</dd>";
    // 규모를 모르는 회사('기타')는 규모 대신 사원 수만 보인다
    var sub = [c.kind, c.group === "기타" ? "" : c.group].filter(Boolean).join(", ");
    var foot = (open[c.id] ? '<span class="open">접수 중 ' + open[c.id] + "건</span>" : "") +
      (c.cgmp ? '<span class="mark">CGMP</span>' : "") + (c.research ? '<span class="mark">기업조사</span>' : "") +
      (c.fresh && c.fresh.length ? '<span class="mark new">새 소식 ' + c.fresh.length + "</span>" : "") +
      (c.homepage ? '<a class="home" href="' + esc(c.homepage) + '" target="_blank" rel="noopener" title="회사 홈페이지">' + esc(domainOf(c.homepage)) + "</a>" : "");
    return '<div class="card co">' + favBtn("co", c.id) + '<div class="co-top">' + logoHtml(c) + '<div class="co-name"><h3><a class="card-link" href="company.html?id=' + encodeURIComponent(c.id) + '">' + esc(c.name) + "</a></h3>" +
      (sub ? '<p class="grp">' + esc(sub) + "</p>" : "") + "</div></div>" +
      (c.biz ? '<p class="biz">' + esc(c.biz) + "</p>" : "") + (meta.length ? '<p class="meta">' + meta.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</p>" : "") +
      (rows ? "<dl>" + rows + "</dl>" : "") + (foot ? '<p class="foot">' + foot + "</p>" : "") + "</div>";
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
    // 마감일이 없는 공고(채용 시 마감 등)는 수집에서 2주 넘게 안 보이면 지난 공고로 본다(수집이 멈춘 뒤에도 접수 중으로 남지 않게)
    if (p.status === "open" && !p.deadline && p.last_seen && todayKST() - dayOf(p.last_seen) > 14 * DAY) p.status = "closed";
    return p;
  }
  // 지난 방문 시각. 3시간 넘게 지나서 다시 오면 새 방문으로 친다
  function lastVisit() {
    var v = store("cqj.visit"), now = Date.now();
    if (!v.last) v = { prev: 0, last: now };
    else if (now - v.last > 3 * 3600000) v = { prev: v.last, last: now };
    keep("cqj.visit", v);
    return v.prev;
  }
  // 공고 수집이 이틀 넘게 멈춰 있으면 목록 위에 알린다
  function showStale(box) {
    getJSON("status.json").then(function (s) {
      var last = s.ok_at || s.last_run;   // ok_at: 공고를 한 곳에서라도 받은 마지막 시각(수집은 도는데 모두 실패하는 날에도 알리게)
      var days = Math.floor((todayKST() - dayOf(last)) / DAY);
      if (!(days >= 2) || document.getElementById("stale")) return;
      var el = document.createElement("p");
      el.id = "stale";
      el.className = "stale";
      el.textContent = "공고 수집이 " + days + "일째 멈춰 있어요 · 마지막 수집 " + fmtStamp(last).slice(0, 10);
      box.parentNode.insertBefore(el, box);
    }).catch(function () {});
  }

  // 공고 목록. 처음에는 QA 신입 공고가 보인다. 직무가 QA 일 때는 다른 조건이 같은 QC, 품질 공고를 '비슷한 공고'로 아래에 둔다
  function initPostings() {
    Promise.all([getPostings(), getCompanies(), opt("company_news.json", null), opt("exams.json", null)]).then(function (res) {
      var posts = res[0].map(expire).map(ownerOf), types = {}, groups = {}, researched = {}, byId = {}, coBy = {};
      res[1].forEach(function (c) { coBy[c.id] = c; types[c.id] = c.kind; groups[c.id] = c.group; known[c.id] = 1; if (c.research) researched[c.id] = 1; });
      posts.forEach(function (p) { byId[p.id] = p; });
      var JOB = SITE.qaOnly ? "all" : "QA";   // 제약 쪽은 공고가 모두 QA 라 직무를 고르지 않는다
      var state = { job: JOB, entry: true, exp: false, registered: false, closed: false, pay: false, dorm: false, bus: false, meal: false, noshift: false, temp: false, type: "", group: "", sido: "", emp: "", sort: "deadline", q: "", fresh: false };
      // 처음 보이는 조건이 QA 신입으로 바뀌어 기억 이름도 새로 쓴다(예전에 기억한 '전체'가 그대로 펴지지 않게)
      var mem = memory("postings2", state, ["q", "fresh"]), SELECTS = [["f-type", "type"], ["f-group", "group"], ["f-sido", "sido"], ["f-emp", "emp"], ["f-sort", "sort"]];
      var CONDS = [["dorm", "기숙사"], ["bus", "통근버스"], ["meal", "식사·식대"]];
      function has(p, v) { return (p.cond || []).indexOf(v) >= 0; }
      var box = document.getElementById("list"), count = document.getElementById("count"), statsEl = document.getElementById("stats"), todoEl = document.getElementById("todo");
      var more = document.getElementById("f-more"), panel = document.getElementById("fpanel");
      var PANEL = ["registered", "closed", "pay", "dorm", "bus", "meal", "noshift", "type", "group", "sido", "emp"];
      var shift = document.querySelector('[data-toggle="noshift"]');
      shift.hidden = !posts.some(function (p) { return p.status === "open" && has(p, "교대근무"); });
      if (shift.hidden) state.noshift = false;
      var prev = lastVisit(), t0 = todayKST();
      if (prev) posts.forEach(function (p) { if (p.status === "open" && Date.parse(p.first_seen) > prev) fresh[p.id] = 1; });
      // 새 공고: 전에 온 적이 있으면 지난 방문 뒤에 올라온 것, 처음이면 이틀 안에 올라온 것
      function isNew(p) { return p.status === "open" && (prev ? !!fresh[p.id] : t0 - dayOf(p.first_seen) <= 2 * DAY); }
      function isQA(p) { return p.job === "QA" || p.job === "QA/QC"; }

      var sidos = {};
      posts.forEach(function (p) { if (p.sido) sidos[p.sido] = 1; });
      var sel = document.getElementById("f-sido");
      Object.keys(sidos).sort().forEach(function (s) {
        var o = document.createElement("option"); o.value = s; o.textContent = s; sel.appendChild(o);
      });

      function jobOk(p) { return state.job === "all" || (state.job === "QA" ? isQA(p) : p.job === "QC" || p.job === "QA/QC"); }
      function levelOk(p) { return (!state.entry || p.entry) && !(state.exp && p.career && !/경력/.test(p.career)); }
      function restOk(p, q) {
        if (!state.closed && p.status !== "open") return false;
        if (state.registered && !researched[p.company_id]) return false;
        if (state.pay && !payOf(p)) return false;
        if (state.type && types[p.company_id] !== state.type) return false;
        if (state.group && groups[p.company_id] !== state.group) return false;
        if (state.sido && p.sido !== state.sido) return false;
        if (state.emp && (p.employment || "").indexOf(state.emp) < 0) return false;
        for (var k = 0; k < CONDS.length; k++) if (state[CONDS[k][0]] && !has(p, CONDS[k][1])) return false;
        if (state.noshift && has(p, "교대근무")) return false;
        if (state.temp && !/인턴|계약|전환/.test(p.employment || "")) return false;
        if (state.fresh && !isNew(p)) return false;
        if (q && (p.company + " " + p.title + " " + p.region).toLowerCase().indexOf(q) < 0) return false;
        return true;
      }
      // 마감 임박순에서는 새 공고를 맨 위에 둔다
      function sorter(a, b) {
        if (state.sort !== "deadline") return byNewest(a, b);
        var x = isNew(a) ? 0 : 1, y = isNew(b) ? 0 : 1;
        return x - y || byDeadline(a, b);
      }
      // 머리 숫자는 지금 고른 직무와 신입, 경력 기준으로 센다(아래 목록과 숫자가 맞게). 넷째 칸은 QA 신입과 전체 공고를 한 번에 오간다
      function tiles() {
        var mine = state.job === JOB && state.entry && !state.exp && !state.temp;
        var live = posts.filter(function (p) { return p.status === "open" && jobOk(p) && levelOk(p); });
        function num(fn) { return live.filter(fn).length; }
        var nNew = num(isNew), other = posts.filter(function (p) { return p.status === "open" && (mine || (isQA(p) && p.entry)); }).length;
        statsEl.innerHTML = [
          ["hot", "오늘 마감", num(function (p) { return p.deadline && dayOf(p.deadline) === t0; }), ""],
          ["", "3일 안 마감", num(function (p) { return p.deadline && dayOf(p.deadline) - t0 <= 3 * DAY; }), ""],
          ["new" + (nNew || state.fresh ? " pick" + (state.fresh ? " on" : "") : ""), prev ? DOT + "지난 방문 뒤" : "새 공고", nNew, nNew || state.fresh ? "fresh" : ""],
          ["pick go", mine ? "전체 공고" : "QA 신입", other, mine ? "all" : "mine"]
        ].map(function (r) {
          return '<div class="' + r[0] + '"' + (r[3] ? ' role="button" tabindex="0" data-tile="' + r[3] + '"' + (r[3] === "fresh" ? ' aria-pressed="' + state.fresh + '"' : "") : "") + "><dt>" + r[1] + "</dt><dd>" + r[2] + "<small>건</small></dd></div>";
        }).join("");
      }
      var PAGE = 20, NEAR = 10, limit = PAGE, nearLimit = NEAR, sig = "";   // 한 번에 그리는 수

      function render() {
        var q = state.q.trim().toLowerCase(), now = JSON.stringify(state);
        if (now !== sig) { sig = now; limit = PAGE; nearLimit = NEAR; }
        var pool = posts.filter(function (p) { return levelOk(p) && restOk(p, q); });
        var items = pool.filter(jobOk).sort(sorter);
        var near = state.job === "QA" ? pool.filter(function (p) { return !isQA(p); }).sort(sorter) : [];
        mem.save();
        if (state.fresh) document.querySelector("[data-reset]").hidden = false;   // '새 공고'만 고른 때도 초기화로 끈다
        var n = PANEL.filter(function (k) { return state[k]; }).length;
        document.getElementById("f-n").textContent = n || "";
        more.classList.toggle("set", n > 0);
        tiles();
        count.textContent = items.length + "건";
        box.innerHTML = (items.length ? postList(items.slice(0, limit), true) +
          (items.length > limit ? '<button type="button" class="chip more-btn" data-more="main">더 보기 ' + (items.length - limit) + "건</button>" : "")
          : '<p class="empty">조건에 맞는 공고가 없어요</p>') +
          (near.length ? '<h2 class="near-h">비슷한 공고<b>' + near.length + '건</b></h2><p class="caption">같은 조건의 QC, 품질 공고</p>' + postList(near.slice(0, nearLimit), true) +
            (near.length > nearLimit ? '<button type="button" class="chip more-btn" data-more="near">더 보기 ' + (near.length - nearLimit) + "건</button>" : "") : "");
      }
      box.addEventListener("click", function (e) {
        var b = e.target.closest("[data-more]");
        if (!b) return;
        if (b.dataset.more === "near") nearLimit += PAGE; else limit += PAGE;
        render();
      });
      showStale(box);

      // 관심 회사에 새로 올라온 공고와 소식. 전에 온 적이 있으면 지난 방문 뒤(기사는 하루 늦게 잡히기도 해 전날부터), 처음이면 이틀 안
      function coRows() {
        var c = favCos(), seen = {}, from = prev ? dayOf(new Date(prev + 9 * 3600000).toISOString()) - DAY : t0 - 2 * DAY;
        return Object.keys(c).map(function (k) {
          var id = idmap[k] || k, co = coBy[id];
          if (!co || seen[id]) return null;
          seen[id] = 1;
          var np = posts.filter(function (p) { return p.company_id === id && isNew(p); }).length;
          var news = co.research ? co.fresh.filter(function (x) { return x.k !== "post"; }) : ((res[2] && res[2].items) || []).filter(function (x) { return (idmap[x.id] || x.id) === id; });
          var nn = news.filter(function (x) { return /^\d{4}-\d{2}-\d{2}/.test(x.d || "") && dayOf(x.d) >= from; }).length;
          return np + nn ? { co: co, np: np, nn: nn, to: np ? "posts" : co.research ? "research" : "info" } : null;
        }).filter(Boolean).sort(function (a, b) { return b.np - a.np || b.nn - a.nn || a.co.name.localeCompare(b.co.name, "ko"); });
      }
      // 오늘 할 일: QA 신입 새 공고, 7일 안의 일정(면접, 서류 발표, 캘린더에 넣은 시험), 관심 공고 가운데 3일 안에 마감하는 것, 관심 회사의 새 공고와 소식
      var todoAll = false;
      function todo() {
        if (!todoEl) return;
        var f = favs(), rows = [], dl = [], ev = [];
        var nNew = posts.filter(function (p) { return isNew(p) && isQA(p) && p.entry; }).length;
        // 줄마다 종류(g)를 붙여 둔다. 마감이 많아도 일정과 관심 회사가 밀려나지 않게 종류별로 몇 줄씩 먼저 보인다
        function row(g, html) { rows.push({ g: g, html: html }); }
        if (nNew) row("new", '<li><button type="button" class="td-row" data-todo="new"><span class="td-k new">새 공고</span><span class="td-t">QA 신입 ' + nNew + '건</span><span class="td-go">보기</span></button></li>');
        Object.keys(f).forEach(function (id) {
          var it = f[id], t = id;
          for (var n = 0; dupTo[t] && n < 5; n++) t = dupTo[t];
          var p = byId[t] || byId[id] || (it.snap ? expire(Object.assign({}, it.snap)) : null);
          if (!p) return;
          if (!it.state && p.status === "open" && p.deadline) {
            var left = Math.round((dayOf(p.deadline) - t0) / DAY);
            if (left >= 0 && left <= 3) dl.push({ left: left, p: p, id: id });
          }
          (it.dates || []).forEach(function (d) {
            var l = d.date ? Math.round((dayOf(d.date) - t0) / DAY) : -1;
            if (l >= 0 && l <= 7) ev.push({ left: l, d: d, p: p });
          });
        });
        if (CQ && CQ.examDays) CQ.examDays(res[3]).forEach(function (x) {
          var l = Math.round((dayOf(x.date) - t0) / DAY);
          if (l >= 0 && l <= 7) ev.push({ left: l, x: x, d: { date: x.date } });
        });
        dl.sort(function (a, b) { return a.left - b.left; });
        ev.sort(function (a, b) { return a.left - b.left || String(a.d.time || "").localeCompare(String(b.d.time || "")); });
        function dd(left) { return '<span class="td-dd' + (left <= 1 ? " hot" : "") + '">' + (left ? "D-" + left : "오늘") + "</span>"; }
        ev.forEach(function (x) {
          row(x.d.kind === "면접" ? "iv" : "ev", '<li><a class="td-row" href="calendar.html#d-' + esc(x.d.date) + '"><span class="td-k ' + (x.x ? "xm" : x.d.kind === "면접" ? "iv" : "ev") + '">' + (x.x ? "시험" : esc(x.d.kind)) + '</span><span class="td-t">' + esc(x.x ? x.x.exam + " " + x.x.kind : x.p.company) +
            '<small>' + esc(fmtDay(x.d.date)) + (x.d.time ? " " + esc(x.d.time) : "") + "</small></span>" + dd(x.left) + "</a></li>");
        });
        dl.forEach(function (x) {
          row("dl", '<li><a class="td-row" href="saved.html#p-' + encodeURIComponent(x.id) + '"><span class="td-k due">관심 마감</span><span class="td-t">' + esc(x.p.company) + "<small>" + esc(x.p.title) + "</small></span>" + dd(x.left) + "</a></li>");
        });
        coRows().forEach(function (x) {
          row("co", '<li><a class="td-row" href="company.html?id=' + encodeURIComponent(x.co.id) + "#" + x.to + '"><span class="td-k co">관심 회사</span><span class="td-t">' + esc(x.co.name) + "<small>" +
            [x.np ? "새 공고 " + x.np + "건" : "", x.nn ? "새 소식 " + x.nn + "건" : ""].filter(Boolean).join(", ") + '</small></span><span class="td-go">보기</span></a></li>');
        });
        todoEl.hidden = !rows.length;
        var MAX = 6, first = { "new": 1, iv: 1, ev: 1, dl: 2, co: 1 }, n = 0;
        rows.forEach(function (r) { r.on = todoAll || first[r.g]-- > 0; if (r.on) n++; });
        rows.forEach(function (r) { if (!r.on && n < MAX) { r.on = true; n++; } });
        var extra = rows.length - n;
        todoEl.innerHTML = rows.length ? "<h2>오늘 할 일</h2><ul>" + rows.filter(function (r) { return r.on; }).map(function (r) { return r.html; }).join("") + "</ul>" +
          (extra > 0 ? '<button type="button" class="td-more" data-todo="all">' + extra + "건 더 보기</button>" : "") : "";
      }
      if (todoEl) todoEl.addEventListener("click", function (e) {
        if (e.target.closest('[data-todo="all"]')) {
          var had = todoEl.querySelectorAll(".td-row").length;
          todoAll = true;
          todo();
          todoEl.querySelectorAll(".td-row")[Math.min(had, todoEl.querySelectorAll(".td-row").length - 1)].focus({ preventScroll: true });
          return;
        }
        if (!e.target.closest('[data-todo="new"]')) return;
        state.job = JOB; state.entry = true; state.exp = false; state.temp = false; state.fresh = true;
        redraw();
        box.scrollIntoView({ block: "start", behavior: "smooth" });
      });
      if (CQ) CQ.on(function (type, name) { if (type === "load" || (type === "change" && /^(fav|favco|prefs)$/.test(name))) todo(); });

      function redraw() { paint(state, SELECTS); render(); }
      document.querySelectorAll("[data-job]").forEach(function (b) {
        b.addEventListener("click", function () {
          state.job = b.dataset.job;
          if (state.job === "all") { state.entry = false; state.exp = false; state.temp = false; }   // 전체는 직무와 신입, 경력을 한 번에 푼다
          redraw();
        });
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.dataset.toggle;
          state[k] = !state[k];
          // 신입과 경력은 둘 중 하나만 고른다
          if (state[k] && (k === "entry" || k === "exp")) state[k === "entry" ? "exp" : "entry"] = false;
          redraw();
        });
      });
      SELECTS.forEach(function (m) {
        document.getElementById(m[0]).addEventListener("change", function (e) { state[m[1]] = e.target.value; redraw(); });
      });
      document.querySelector("[data-reset]").addEventListener("click", function () { mem.reset(); state.fresh = false; redraw(); });
      more.addEventListener("click", function () {
        var open = panel.hidden;
        panel.hidden = !open;
        more.setAttribute("aria-expanded", open);
        if (open) panel.scrollIntoView({ block: "nearest" });
      });
      function tile(e) {
        var t = e.target.closest("[data-tile]");
        if (!t) return;
        if (e.type === "keydown") { if (e.key !== "Enter" && e.key !== " ") return; e.preventDefault(); }
        var k = t.dataset.tile;
        if (k === "fresh") state.fresh = !state.fresh;
        else if (k === "all") { state.job = "all"; state.entry = false; state.exp = false; state.temp = false; }
        else { state.job = JOB; state.entry = true; state.exp = false; state.temp = false; }
        redraw();
        var again = statsEl.querySelector('[data-tile="' + (k === "fresh" ? "fresh" : k === "all" ? "mine" : "all") + '"]');
        if (again && e.type === "keydown") again.focus();
      }
      statsEl.addEventListener("click", tile);
      statsEl.addEventListener("keydown", tile);
      paint(state, SELECTS);
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
      state.q = document.getElementById("f-q").value;   // 뒤로 와서 검색어가 칸에 남아 있으면 목록도 그 검색어로
      render();
      todo();
    }).catch(function () {
      document.getElementById("list").innerHTML = '<p class="empty">공고를 불러오지 못했어요</p>';
    });
  }

  // 회사 목록
  function initCompanies() {
    Promise.all([getCompanies(), getPostings()]).then(function (res) {
      var all = res[0], open = {};
      res[1].map(expire).map(ownerOf).forEach(function (p) { if (p.status === "open" && p.company_id) open[p.company_id] = (open[p.company_id] || 0) + 1; });
      var state = { group: "", kind: "", sido: "", size: "", research: false, cgmp: false, open: false, q: "" };
      var mem = memory("companies", state, ["q"]), SELECTS = [["f-kind", "kind"], ["f-sido", "sido"], ["f-size", "size"]];
      var box = document.getElementById("companies"), count = document.getElementById("count"), tabs = document.getElementById("f-group");
      var sidos = {}, sel = document.getElementById("f-sido");
      all.forEach(function (c) { if (c.sido) sidos[c.sido] = (sidos[c.sido] || 0) + 1; });
      Object.keys(sidos).sort(function (a, b) { return sidos[b] - sidos[a]; }).forEach(function (x) {
        var o = document.createElement("option"); o.value = x; o.textContent = x + " " + sidos[x]; sel.appendChild(o);
      });

      var order = ["대기업", "중견기업", "중소기업", "기타"], n = {};
      all.forEach(function (c) { n[c.group] = (n[c.group] || 0) + 1; });
      tabs.innerHTML = '<button type="button" class="chip on" data-group="" aria-pressed="true">전체 ' + all.length + "</button>" +
        order.filter(function (g) { return n[g]; }).map(function (g) {
          return '<button type="button" class="chip" data-group="' + g + '" aria-pressed="false">' + (g === "기타" ? "규모 미확인" : g) + " " + n[g] + "</button>";
        }).join("");

      function card(c) { return companyCard(c, open); }
      var PAGE = 60, limit = PAGE, sig = "";
      // 사원 수: s 50명 미만, m 50~299명, l 300명 이상. 사원 수를 모르는 회사는 고르면 빠진다
      function sizeOk(c) { return !state.size || (c.emp > 0 && (state.size === "s" ? c.emp < 50 : state.size === "m" ? c.emp >= 50 && c.emp < 300 : c.emp >= 300)); }
      function render() {
        var q = state.q.trim().toLowerCase(), now = JSON.stringify(state);
        if (now !== sig) { sig = now; limit = PAGE; }
        var items = all.filter(function (c) {
          if (state.group && c.group !== state.group) return false;
          if (state.kind && c.kind !== state.kind) return false;
          if (state.sido && c.sido !== state.sido) return false;
          if (!sizeOk(c)) return false;
          if (state.research && !c.research) return false;
          if (state.cgmp && !c.cgmp) return false;
          if (state.open && !open[c.id]) return false;
          if (q && (c.name + " " + c.business + " " + c.kind + " " + c.site + " " + (c.info.address || "") + " " + (c.info.industry || "")).toLowerCase().indexOf(q) < 0) return false;
          return true;
        });
        items.sort(function (a, b) {
          var ra = a.research ? 0 : a.hiring ? 1 : 2, rb = b.research ? 0 : b.hiring ? 1 : 2;
          if (ra !== rb) return ra - rb;
          var d = (open[b.id] || 0) - (open[a.id] || 0);
          return d || a.name.localeCompare(b.name, "ko");
        });
        mem.save();
        count.textContent = items.length + "곳";
        box.innerHTML = items.length ? '<div class="cards">' + items.slice(0, limit).map(card).join("") + "</div>" +
          (items.length > limit ? '<button type="button" class="chip more-btn" data-more>더 보기 ' + (items.length - limit) + "곳</button>" : "")
          : '<p class="empty">조건에 맞는 회사가 없어요</p>';
      }
      box.addEventListener("click", function (e) { if (e.target.closest("[data-more]")) { limit += PAGE; render(); } });
      function redraw() {
        paint(state, SELECTS);
        tabs.querySelectorAll("[data-group]").forEach(function (x) { var on = x.dataset.group === state.group; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
        render();
      }
      tabs.addEventListener("click", function (e) {
        var b = e.target.closest("[data-group]");
        if (!b) return;
        state.group = b.dataset.group;
        redraw();
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () { state[b.dataset.toggle] = !state[b.dataset.toggle]; redraw(); });
      });
      SELECTS.forEach(function (m) {
        document.getElementById(m[0]).addEventListener("change", function (e) { state[m[1]] = e.target.value; redraw(); });
      });
      document.querySelector("[data-reset]").addEventListener("click", function () { mem.reset(); redraw(); });
      paint(state, SELECTS);
      tabs.querySelectorAll("[data-group]").forEach(function (x) { var on = x.dataset.group === state.group; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
      state.q = document.getElementById("f-q").value;
      render();
    }).catch(function () { failed("companies", "회사를"); });
  }

  // 기업조사 본문을 절 단위 카드로 나눈다
  // 새 소식: 기업조사 뒤에 새로 잡힌 자료 알림(collector/fresh.py 가 만든 fresh.json). 없으면 아무것도 그리지 않는다
  var FRESH_KIND = { news: "소식", recall: "회수 공표", post: "품질 공고", essay: "자소서 문항" };
  function httpUrl(u) { return /^https?:\/\//.test(u || "") ? u : ""; }
  function mdText(d) { var p = String(d || "").split("-"); return p.length === 3 ? +p[1] + "월 " + +p[2] + "일" : ""; }
  function freshHtml(c) {
    var f = c.fresh || [];
    if (!f.length) return "";
    return '<section class="fresh" aria-label="새 소식"><h3>새 소식<b class="h-n">' + f.length + "</b></h3><ul>" + f.map(function (x) {
      var u = httpUrl(x.u), t = esc(x.t);
      return '<li><span class="fr-k ' + x.k + '">' + esc(x.k === "news" && x.c ? x.c : FRESH_KIND[x.k]) + "</span>" +
        (u ? '<a class="fr-t" href="' + esc(u) + '" target="_blank" rel="noopener">' + t + "</a>" : '<span class="fr-t">' + t + "</span>") +
        '<span class="fr-d">' + esc(String(x.d || "").slice(5).replace("-", ".")) + "</span></li>";
    }).join("") + "</ul></section>";
  }
  // 월간 보강이 고친 내용(research_upd.json 의 n). 근거 기사로 이어진다
  function updHtml(c) {
    var u = c.upd, n = u && u.e && Array.isArray(u.n) ? u.n.filter(function (x) { return x && x.t; }) : [];
    if (!n.length) return "";
    return '<p class="upd-n"><b>' + esc(mdText(u.e)) + " 보강</b>" + n.map(function (x) {
      var h = httpUrl(x.u);
      return h ? '<a href="' + esc(h) + '" target="_blank" rel="noopener">' + esc(x.t) + "</a>" : "<span>" + esc(x.t) + "</span>";
    }).join("") + "</p>";
  }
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
    Promise.all([getCompanies(), getPostings(), opt("recalls.json", null), opt("essays.json", null), opt("essay_tips.json", null), getScope(), opt("company_news.json", null)]).then(function (res) {
      id = idmap[id] || id;
      var c = res[0].filter(function (x) { return x.id === id; })[0];
      var box = document.getElementById("company");
      if (!c) { box.innerHTML = '<section class="section"><div class="wrap"><p class="empty">회사를 찾지 못했어요</p></div></section>'; return; }
      var eg = res[3] ? essayGroups(res[3], res[4], res[5])[c.id] : null;
      document.title = c.name + " | " + (SITE.name || "화장품 품질 채용");
      var mine = res[1].map(expire).map(ownerOf).filter(function (p) { return p.company_id === id; });
      var i = c.info;
      var open = mine.filter(function (p) { return p.status === "open"; }).sort(byDeadline);
      var closed = mine.filter(function (p) { return p.status !== "open"; }).sort(byDeadline);
      // 지난 공고: 같은 제목은 가장 최근 것 하나만 남기고 몇 번 올라왔는지 붙인다
      var sameKey = function (p) { return (p.title || "").replace(/^\s*[\[(【][^\])】]*[\])】]\s*/, "").replace(/[\s\-·,./()\[\]]/g, "").toLowerCase(); };
      var pastGroups = {}, past = [];
      closed.slice().sort(function (a, b) { return (b.posted || b.first_seen || "").localeCompare(a.posted || a.first_seen || ""); }).forEach(function (p) {
        var k = sameKey(p) || p.id;
        if (pastGroups[k]) { pastGroups[k]._same++; return; }
        pastGroups[k] = Object.assign({}, p, { _same: 1 });
        past.push(pastGroups[k]);
      });

      var facts = [[c.hand ? "품질 근무지" : c.gmp ? "제조소" : "위치", c.site], ["품질 채용", c.hiring], ["전형", c.process]]
        .filter(function (r) { return r[1]; })
        .map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("");
      var cta = (c.career_url ? '<a class="btn" href="' + esc(c.career_url) + '" target="_blank" rel="noopener">채용 사이트</a>' : "") +
        (c.homepage ? '<a class="btn' + (c.career_url ? " ghost" : "") + '" href="' + esc(c.homepage) + '" target="_blank" rel="noopener">홈페이지</a>' : "") +
        (c.saramin_url ? '<a class="btn ghost" href="' + esc(c.saramin_url) + '" target="_blank" rel="noopener">사람인 기업정보</a>' : "") +
        '<button type="button" class="btn ghost go-prep-co" data-prep-co="' + esc(c.id) + '" data-prep-name="' + esc(c.name) + '" aria-haspopup="menu" aria-expanded="false">지원 준비</button>' +
        favBtn("co", c.id, "관심 회사");

      // 채용 시기: 수집한 품질 공고가 올라온 달과 접수 기간, 합격 자기소개서에 남은 신입·인턴 채용 연도와 반기
      var months = [], since = "9999", spans = [], last = "", untilHired = 0;
      for (var k = 0; k < 12; k++) months.push(0);
      res[1].forEach(function (p) { var d = p.first_seen.slice(0, 7); if (d < since) since = d; });
      mine.forEach(function (p) {
        var d = p.posted || p.first_seen.slice(0, 10);
        months[+d.slice(5, 7) - 1]++;
        if (d > last) last = d;
        if (p.deadline && p.posted && p.deadline >= p.posted) spans.push(Math.round((dayOf(p.deadline) - dayOf(p.posted)) / DAY));
        if (!p.deadline) untilHired++;
      });
      var monthHtml = months.map(function (n, m) {
        return '<div class="' + (n ? "has" : "") + '"><b>' + (n || "") + "</b>" + (m + 1) + "월</div>";
      }).join("");
      var seasonRows = [["수집한 품질 공고", mine.length + "건"], ["최근 등록일", last.replace(/-/g, ".")],
        ["접수 기간", spans.length ? "평균 " + Math.round(spans.reduce(function (a, b) { return a + b; }, 0) / spans.length) + "일 (" + spans.length + "건 기준)" : ""],
        ["채용 시 마감", untilHired ? untilHired + "건" : ""]]
        .filter(function (r) { return r[1]; })
        .map(function (r) { return "<tr><th>" + r[0] + "</th><td>" + esc(r[1]) + "</td></tr>"; }).join("");
      var seasonHtml = mine.length ? '<h2 class="next">품질 공고가 올라온 달</h2><p class="caption">' + esc(since.replace("-", ".")) + ' 이후 수집한 공고</p><div class="months">' + monthHtml + "</div>" +
        '<table class="plain kv season-kv">' + seasonRows + "</table>" : "";
      if (res[3]) {
        var byHalf = {}, years = [];
        Object.keys(res[3].companies).forEach(function (k) {
          if ((idmap[k] || k) !== c.id) return;
          res[3].companies[k].items.forEach(function (x) {
            if (!x.year || !x.half) return;
            var key = x.year + x.half, b = byHalf[key] = byHalf[key] || { kinds: {}, qa: {} };
            b.kinds[x.kind || "채용"] = (b.kinds[x.kind || "채용"] || 0) + 1;
            if (/품질|QA|QC|Quality/i.test(x.job || "")) b.qa[x.job.trim()] = 1;
            if (years.indexOf(x.year) < 0) years.push(x.year);
          });
        });
        years.sort(function (a, b) { return b - a; });
        if (years.length) {
          var rowsY = "";
          for (var y = years[0]; y > years[0] - 6 && y >= years[years.length - 1]; y--) {
            rowsY += '<div><span class="yr">' + y + "</span>" + ["상반기", "하반기"].map(function (h) {
              var b = byHalf[y + h];
              if (!b) return '<div class="hf"><b>' + h + "</b></div>";
              return '<div class="hf has"><b>' + h + "</b><span>" + esc(["신입", "인턴", "채용"].filter(function (k) { return b.kinds[k]; }).join(" · ")) + "</span>" +
                Object.keys(b.qa).map(function (j) { return '<span class="qa">' + esc(j) + "</span>"; }).join("") + "</div>";
            }).join("") + "</div>";
          }
          seasonHtml += '<h2 class="next">신입·인턴 채용 시기</h2><p class="caption">잡코리아, 링커리어 합격 자기소개서 기준</p><div class="seasons">' + rowsY + "</div>";
        }
      }

      var rows = [["설립", i.founded], ["기업형태", i.form], ["사원수", i.employees], ["매출액", i.revenue], [i.pay ? i.pay.year + "년 평균연봉(사람인 추정)" : "", payText(i)], ["업종", i.industry],
        ["사업내용", i.business], ["대표자", i.ceo], ["주소", i.address], ["홈페이지에 표기된 인증", (i.certs || []).join(", ")],
        [SITE.assoc || "대한화장품협회", c.kcia || ""]]
        .filter(function (r) { return r[1]; })
        .map(function (r) { return "<tr><th>" + r[0] + "</th><td>" + esc(r[1]) + "</td></tr>"; }).join("");
      var infoHtml = rows ? "<h2>회사 정보</h2>" + (i.csn ? '<p class="caption">사람인 기업정보</p>' : "") +
        '<table class="plain kv">' + rows + "</table>" : "";
      if (c.cgmp) {
        var gm = SITE.gmp || { title: "CGMP 적합업소", note: "식약처 화장품 GMP 적합업소 현황", heads: ["제조소", "적합 판정일", "범위"] };
        infoHtml += '<h2' + (rows ? ' class="next"' : "") + ">" + gm.title + '</h2><p class="caption">' + gm.note + ", " + esc(c.cgmp_base.replace(/-/g, ".")) + " 기준</p>" +
          '<div class="tbl"><table class="plain cg"><thead><tr>' + gm.heads.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>" +
          c.cgmp.map(function (g) { return "<tr><td>" + esc(g.address) + "</td><td>" + esc(g.date.replace(/-/g, ".")) + "</td><td>" + esc(g.scope) + "</td></tr>"; }).join("") + "</tbody></table></div>";
      }

      var recallHtml = "";
      if (res[2]) {
        var names = {};
        [c.name].concat(c.aliases || []).forEach(function (n) { names[normName(n)] = 1; });
        var hit = res[2].items.filter(function (x) { return names[normName(x.company)] || (x.maker && names[normName(x.maker)]); });
        recallHtml = '<h2 class="next">회수와 판매중지 공표</h2><p class="caption">' + RECALL_NOTE + "</p>" +
          (hit.length ? recallRows(hit, false) : '<p class="empty">공표된 회수가 없어요.</p>') +
          '<p class="more"><a href="' + (SITE.penalty || ["https://nedrug.mfds.go.kr/pbp/CCBAO01/getList?searchTypeCode=C"])[0] + '" target="_blank" rel="noopener">' + (SITE.penalty || ["", "식약처 화장품 행정처분 조회"])[1] + "</a></p>";
      }

      var coNewsHtml = "";
      if (res[6]) {
        var cn = res[6].items.filter(function (x) { return x.id === c.id; });
        cn.forEach(function (x) { x.co = c.name; });
        coNewsHtml = '<h2 class="next">최근 소식</h2><p class="caption">업계지와 DART 공시, 최근 6개월</p>' +
          (cn.length ? coNewsRows(cn.slice(0, 10), false) + (cn.length > 10 ? '<p class="more"><a href="conews.html?co=' + encodeURIComponent(c.id) + '">소식 ' + cn.length + "건 모두 보기</a></p>" : "")
            : '<p class="empty">최근 6개월 소식이 없어요</p>');
      }
      // 페이지 안 목차: 기업조사 / 공고 / 자소서 문항 / 회사 정보. 한 번에 한 묶음만 보이고(PC는 왼쪽, 좁은 화면은 위쪽 칸) 기업조사가 있으면 그것부터 보인다
      var groups = [];
      if (c.research) groups.push(["research", "기업조사", "", '<h2>기업조사</h2><p class="caption" id="research-note"></p>' + updHtml(c) + freshHtml(c) + '<div class="research" id="research-body"></div>']);
      // 접수 중인 공고가 없으면 빈 상자 대신 한 줄만 둔다
      groups.push(["posts", "공고", open.length,
        (open.length ? "<h2>접수 중인 품질 공고</h2>" + postList(open, false) : '<p class="co-none">접수 중인 품질 공고 없음</p>') +
        (past.length ? '<details class="co-past"><summary><span>지난 공고</span><b class="n">' + past.length + "</b></summary>" + postList(past, false) + "</details>" : "") +
        seasonHtml]);
      if (eg) groups.push(["essays", "자소서 문항", "", '<h2>자소서 문항</h2><p class="caption">2020년 이후 잡코리아, 링커리어 합격 자기소개서, 최근 순</p><div class="es-co">' + essayCompany(eg.order, true, "", { id: c.id, name: c.name }) + "</div>"]);
      var infoAll = (infoHtml || "") + coNewsHtml + recallHtml;
      if (infoAll) groups.push(["info", "회사 정보", "", infoAll.replace(/^<h2 class="next">/, "<h2>")]);
      var sub = [c.kind, c.group === "기타" ? "" : c.group].filter(Boolean).join(", ");
      box.innerHTML =
        '<header class="tile parchment"><div class="wrap"><div class="co-head">' + logoHtml(c, true) + "<div>" + (sub ? '<p class="eyebrow">' + esc(sub) + "</p>" : "") + "<h1>" + esc(c.name) + "</h1></div></div>" +
        (c.biz ? '<p class="lead">' + esc(c.biz) + "</p>" : "") + (i.desc ? '<p class="desc">' + esc(i.desc) + "</p>" : "") + '<div class="cta">' + cta + "</div></div>" +
        (facts ? '<dl class="facts">' + facts + "</dl>" : "") + "</header>" +
        '<div class="wrap co-wrap"><div class="co-lay"><nav class="co-side" aria-label="이 회사 목차">' + groups.map(function (g) {
          return '<a href="#' + g[0] + '" data-g="' + g[0] + '">' + g[1] + (g[2] ? '<b class="n">' + g[2] + "</b>" : "") + "</a>";
        }).join("") + '</nav><div class="co-main">' + groups.map(function (g) {
          return '<section class="co-sec" id="g-' + g[0] + '" data-g="' + g[0] + '" aria-label="' + g[1] + '">' + g[3] + "</section>";
        }).join("") + "</div></div></div>";
      function showGroup(g, scroll) {
        if (!box.querySelector('.co-sec[data-g="' + g + '"]')) g = (box.querySelector(".co-sec") || { dataset: {} }).dataset.g || "posts";
        box.querySelectorAll(".co-sec").forEach(function (x) { x.hidden = x.dataset.g !== g; });
        box.querySelectorAll(".co-side a").forEach(function (a) {
          var on = a.dataset.g === g;
          a.classList.toggle("on", on);
          if (on) { a.setAttribute("aria-current", "true"); if (a.scrollIntoView && a.parentNode.scrollWidth > a.parentNode.clientWidth) a.scrollIntoView({ block: "nearest", inline: "center" }); }
          else a.removeAttribute("aria-current");
        });
        fitTables();
        if (!scroll) return;
        var lay = box.querySelector(".co-lay"), navH = (document.querySelector(".gnav") || {}).offsetHeight || 0;
        var top = lay.getBoundingClientRect().top + window.scrollY - navH - 8;
        if (window.scrollY > top) window.scrollTo(0, top);
      }
      // 휴대폰에서 칸을 다 줄여도 옆으로 넘치는 기업조사 표에만 표시를 붙인다(모양은 style.css)
      function fitTables() {
        box.querySelectorAll("#research-body .tbl").forEach(function (t) { if (t.clientWidth && t.scrollWidth > t.clientWidth + 1) t.classList.add("fit"); });
      }
      showGroup(location.hash.slice(1), false);
      window.addEventListener("hashchange", function () { showGroup(location.hash.slice(1), true); });
      if (/^#(research|posts|essays|info)$/.test(location.hash)) setTimeout(function () { showGroup(location.hash.slice(1), true); }, 0);

      if (!c.research) return;
      fetch("data/company/" + encodeURIComponent(c.researchId || id) + ".html?t=" + Date.now()).then(function (r) {
        if (!r.ok) throw new Error("none");
        return r.text();
      }).then(function (html) {
        var rd = String(c.research).split("-");
        var ed = c.upd && c.upd.e && !updHtml(c) ? mdText(c.upd.e) : "";   // 보강한 내용 줄이 있으면 날짜는 거기에만 적는다
        document.getElementById("research-note").textContent = (rd.length === 3 ? rd[0] + "년 " + +rd[1] + "월 " + +rd[2] + "일 조사" : "") + (ed ? ", " + ed + " 보강" : "");
        var body = document.getElementById("research-body");
        body.innerHTML = researchCards(html);
        fitTables();
        // 마지막 보강 때 새로 넣거나 고친 줄(data-u 가 고친 날과 같은 것)에 표시를 붙인다
        if (c.upd && c.upd.e) body.querySelectorAll('[data-u="' + String(c.upd.e).replace(/[^0-9-]/g, "") + '"]').forEach(function (x) { x.classList.add("u-new"); });
      }).catch(function () {
        ["#g-research", '.co-side a[data-g="research"]', '.btn.ghost[href="#research"]'].forEach(function (q) { var n = box.querySelector(q); if (n) n.remove(); });
        showGroup(location.hash === "#research" ? "" : location.hash.slice(1), false);
      });
    }).catch(function () {
      document.getElementById("company").innerHTML = '<section class="section"><div class="wrap"><p class="empty">회사를 불러오지 못했어요</p></div></section>';
    });
  }

  // 수집 현황
  function initStatus() {
    // 접수 중, 마감 수는 공고 탭과 같은 기준(겹친 공고 빼기, 지난 마감일)으로 센다
    Promise.all([getJSON("status.json"), getPostings().catch(function () { return null; })]).then(function (r) {
      var s = r[0];
      if (r[1]) {
        s.open = 0; s.closed = 0;
        r[1].map(expire).forEach(function (p) { if (p.status === "open") s.open++; else s.closed++; });
      }
      var rows = s.sources.map(function (x) {
        return "<tr><td>" + esc(x.name) + "</td><td>" + (x.at ? fmtStamp(x.at) : "") + "</td><td>" + (x.ok ? '<span class="ok">정상</span>' : '<span class="bad">실패</span>') + "</td><td>" + x.found + "건</td><td>" + esc(x.error || "") + "</td></tr>";
      }).join("");
      function tile(cls, label, n, unit) { return '<div class="' + cls + '"><dt>' + label + "</dt><dd>" + n + "<small>" + unit + "</small></dd></div>"; }
      document.getElementById("status").innerHTML =
        '<dl class="stats five"><div><dt>마지막 확인</dt><dd class="txt">' + fmtStamp(s.last_run) + "</dd></div>" +
        tile("", "접수 중", s.open, "건") + tile("", "마감", s.closed, "건") + tile("new", "이번에 새로 찾은 공고", s.new, "건") +
        tile(s.failures ? "hot" : "", "수집 실패", s.failures, "곳") + "</dl>" +
        '<h2 class="next">출처별 결과</h2><div class="tbl"><table class="plain"><thead><tr><th>확인한 곳</th><th>확인 시각</th><th>결과</th><th>품질 공고</th><th>오류</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    }).catch(function () { failed("status", "수집 현황을"); });
  }

  // 불꽃: 아래에서 쏘아 올려 터뜨리고 3초쯤 뒤 사라진다. 터지는 중에 또 부르면 더 쏘아 올린다.
  // 최종 합격처럼 저절로 터질 때는 기기의 움직임 줄이기 설정을 따르고, 폭죽 단추를 직접 누르면 터뜨린다
  var FW = null;
  // 눈: 화면 위에 함박눈을 내린다. 단추로 켠 눈은 이 브라우저에 기억해 다른 화면으로 가도 이어지고, 동탄에 눈 오는 날 저절로 내리는 눈은 30초 뒤 그친다
  var SN = null;
  function snowKept() { try { return localStorage.getItem("snow") === "1"; } catch (e) { return false; } }
  function snowCount(s) { return Math.round(Math.max(36, Math.min(130, s.W * s.H / 12000))); }
  function flake(s, anywhere) {
    var r = 1.6 + Math.pow(Math.random(), 1.6) * 4.6;   // 큰 눈송이는 드물게
    return { x: Math.random() * (s.W + 80) - 40, y: anywhere ? Math.random() * s.H : -20 - Math.random() * 40, r: r, v: 24 + r * 10 + Math.random() * 14,
      a: 8 + Math.random() * 22, p: Math.random() * 6.28, w: 0.4 + Math.random() * 0.9, o: 0.6 + Math.random() * 0.4,
      k: Math.floor(Math.random() * 3), rot: Math.random() * 6.28, rs: (Math.random() - 0.5) * 1.1 };
  }
  // 눈송이 그림: 여섯 가지가 뻗은 결정 세 가지와 작은 점 하나. 한 번 그려 두고 크기와 방향만 바꿔 찍는다. 밝은 화면에서는 흰 눈이 안 보여 옅은 푸른빛으로 그린다
  function snowArt(dark) {
    var col = dark ? "rgba(255,255,255,0.95)" : "#9dbbe3", R = 40;
    function sheet(draw) {
      var c = document.createElement("canvas"), g = c.getContext("2d");
      c.width = c.height = R * 2;
      g.translate(R, R);
      g.strokeStyle = col;
      g.fillStyle = col;
      g.lineCap = "round";
      g.lineJoin = "round";
      draw(g);
      return c;
    }
    function arms(g, len, twigs, w) {
      g.lineWidth = w;
      for (var k = 0; k < 6; k++) {
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -len);
        twigs.forEach(function (t) {   // [가지가 갈라지는 자리(0~1), 잔가지 길이]
          var y = -len * t[0];
          g.moveTo(0, y); g.lineTo(-t[1] * 0.87, y - t[1] * 0.5);
          g.moveTo(0, y); g.lineTo(t[1] * 0.87, y - t[1] * 0.5);
        });
        g.stroke();
        g.rotate(Math.PI / 3);
      }
    }
    var crystals = [
      sheet(function (g) { arms(g, 34, [[0.45, 11], [0.72, 8]], 4.4); }),
      sheet(function (g) {
        arms(g, 33, [[0.62, 10]], 4.4);
        g.lineWidth = 4;
        g.beginPath();
        for (var k = 0; k < 6; k++) { var a = Math.PI / 3 * k - Math.PI / 2; g[k ? "lineTo" : "moveTo"](Math.cos(a) * 11, Math.sin(a) * 11); }
        g.closePath();
        g.stroke();
      }),
      sheet(function (g) {
        arms(g, 30, [[0.5, 9]], 5);
        for (var k = 0; k < 6; k++) { var a = Math.PI / 3 * k - Math.PI / 2; g.beginPath(); g.arc(Math.cos(a) * 33, Math.sin(a) * 33, 3.6, 0, 6.2832); g.fill(); }
      })
    ];
    var dot = sheet(function (g) {
      var gr = g.createRadialGradient(0, 0, 0, 0, 0, R);
      (dark ? [[0, "rgba(255,255,255,1)"], [0.5, "rgba(255,255,255,0.9)"], [1, "rgba(255,255,255,0)"]]
        : [[0, "rgba(178,201,232,1)"], [0.5, "rgba(186,207,235,0.92)"], [1, "rgba(196,213,238,0)"]]).forEach(function (x) { gr.addColorStop(x[0], x[1]); });
      g.fillStyle = gr;
      g.fillRect(-R, -R, R * 2, R * 2);
    });
    return { crystals: crystals, dot: dot };
  }
  function snow(on, remember) {
    if (remember) { try { if (on) localStorage.setItem("snow", "1"); else localStorage.removeItem("snow"); } catch (e) {} }
    if (SN) clearTimeout(SN.endT);
    if (!on) { if (SN) SN.stop = true; return; }
    if (SN) { SN.stop = false; return; }
    if (!window.requestAnimationFrame) return;
    var cv = document.createElement("canvas"), ctx = cv.getContext && cv.getContext("2d");
    if (!ctx) return;
    cv.className = "fw snow";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    var s = SN = { cv: cv, ctx: ctx, W: 0, H: 0, dpr: 1, flakes: [], last: 0, stop: false, endT: 0, art: {} };
    s.size = function () {
      var dpr = s.dpr = Math.min(window.devicePixelRatio || 1, 2);
      s.W = window.innerWidth;
      s.H = window.innerHeight;
      cv.width = Math.round(s.W * dpr);
      cv.height = Math.round(s.H * dpr);
    };
    s.size();
    window.addEventListener("resize", s.size);
    for (var k = snowCount(s); k > 0; k--) s.flakes.push(flake(s, true));
    window.requestAnimationFrame(snowFrame);
  }
  function snowFrame(now) {
    var s = SN;
    if (!s) return;
    var dt = Math.min(0.05, (now - (s.last || now)) / 1000), ctx = s.ctx, dark = document.documentElement.dataset.theme === "dark", z = s.dpr;
    var want = s.stop ? 0 : snowCount(s), out = [], art = s.art[dark] || (s.art[dark] = snowArt(dark));
    s.last = now;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, s.cv.width, s.cv.height);
    s.flakes.forEach(function (f) {
      f.y += f.v * dt;
      f.p += f.w * dt;
      f.rot += f.rs * dt;
      var big = f.r >= 2.6, d = big ? f.r * 4.6 : f.r * 3.2, x = f.x + Math.sin(f.p) * f.a;
      if (f.y - d > s.H) return;
      out.push(f);
      ctx.globalAlpha = f.o;
      if (big) {
        var c = Math.cos(f.rot) * z, n = Math.sin(f.rot) * z;
        ctx.setTransform(c, n, -n, c, x * z, f.y * z);
        ctx.drawImage(art.crystals[f.k], -d / 2, -d / 2, d, d);
      } else {
        ctx.setTransform(z, 0, 0, z, 0, 0);
        ctx.drawImage(art.dot, x - d / 2, f.y - d / 2, d, d);
      }
    });
    ctx.globalAlpha = 1;
    while (out.length < want) out.push(flake(s, false));
    s.flakes = out;
    if (s.stop && !out.length) { window.removeEventListener("resize", s.size); s.cv.remove(); SN = null; return; }
    window.requestAnimationFrame(snowFrame);
  }
  // 동탄(화성)에 눈이 오는 날은 그날 처음 들어왔을 때 눈을 30초 내린다. 날씨는 열쇠 없이 쓰는 공개 자료(Open-Meteo)에서 받고, 세 시간 안에는 다시 묻지 않는다
  function snowDay() {
    if (SN || !window.fetch) return;
    try { if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; } catch (e) {}
    var today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10), m = store("cqj.snow");
    if (m.shown === today || (m.day === today && Date.now() - (m.at || 0) < 3 * 3600000)) return;
    fetch("https://api.open-meteo.com/v1/forecast?latitude=37.2&longitude=127.08&current=snowfall,weather_code&daily=snowfall_sum&timezone=Asia%2FSeoul&forecast_days=1").then(function (r) {
      if (!r.ok) throw new Error("weather");
      return r.json();
    }).then(function (d) {
      var c = d.current || {}, code = +c.weather_code, sum = d.daily && d.daily.snowfall_sum ? +d.daily.snowfall_sum[0] : 0;
      var yes = +c.snowfall > 0 || (code >= 71 && code <= 77) || code === 85 || code === 86 || sum >= 0.1;
      keep("cqj.snow", { day: today, at: Date.now(), shown: yes ? today : m.shown || "" });
      if (!yes || SN) return;
      snow(true);
      SN.endT = setTimeout(function () { if (!snowKept()) snow(false); }, 30000);
      tip("동탄에 눈이 와요");
    }).catch(function () {});
  }

  function fireworks(force) {
    if (!force) { try { if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; } catch (e) {} }
    if (!window.requestAnimationFrame) return;
    if (!FW) {
      var cv = document.createElement("canvas"), ctx = cv.getContext && cv.getContext("2d");
      if (!ctx) return;
      var W = window.innerWidth, H = window.innerHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.className = "fw";
      cv.setAttribute("aria-hidden", "true");
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      ctx.scale(dpr, dpr);
      document.body.appendChild(cv);
      FW = { cv: cv, ctx: ctx, W: W, H: H, rockets: [], sparks: [], t: 0, last: 0 };
      window.requestAnimationFrame(fwFrame);
    }
    var dark = document.documentElement.dataset.theme === "dark";
    var colors = ["#ff5a36", dark ? "#ffc928" : "#f29d00", "#8aa236", "#3182f6", "#ff4f9a", "#19b394", "#9a5cff"];
    for (var i = 0; i < 6; i++) {
      var ty = FW.H * (0.14 + Math.random() * 0.3);
      FW.rockets.push({ at: FW.t + i * 280 + Math.random() * 120, x: FW.W * (0.15 + Math.random() * 0.7), y: FW.H + 8, ty: ty, v: (FW.H + 8 - ty) / 0.75,
        c: colors[(i + Math.floor(Math.random() * 7)) % colors.length], glint: dark ? "#fff6d5" : "#ffb400", gone: false });
    }
  }
  function fwBurst(r) {
    var n = FW.sparks.length > 1500 ? 30 : 70 + Math.floor(Math.random() * 30), sp = Math.min(FW.W, FW.H) * (0.34 + Math.random() * 0.14);
    for (var k = 0; k < n; k++) {
      var a = Math.PI * 2 * k / n + Math.random() * 0.25, v = sp * (0.45 + Math.random() * 0.55);
      FW.sparks.push({ x: r.x, y: r.y, px: r.x, py: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, fade: 0.6 + Math.random() * 0.4, c: Math.random() < 0.18 ? r.glint : r.c });
    }
  }
  function fwFrame(now) {
    var f = FW;
    if (!f) return;
    if (!f.last) f.last = now;
    var dt = Math.min(0.05, (now - f.last) / 1000), drag = Math.pow(0.35, dt), G = Math.max(220, f.H * 0.35), ctx = f.ctx;
    f.last = now;
    f.t += dt * 1000;
    ctx.clearRect(0, 0, f.W, f.H);
    ctx.lineCap = "round";
    f.rockets.forEach(function (r) {
      if (r.gone || f.t < r.at) return;
      r.y -= r.v * dt;
      if (r.y <= r.ty) { r.gone = true; fwBurst(r); return; }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = r.c;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x, r.y + 18); ctx.stroke();
    });
    f.rockets = f.rockets.filter(function (r) { return !r.gone; });
    f.sparks = f.sparks.filter(function (p) { return p.life > 0; });
    f.sparks.forEach(function (p) {
      p.px = p.x; p.py = p.y;
      p.vx *= drag; p.vy = p.vy * drag + G * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.life -= p.fade * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
      ctx.strokeStyle = p.c;
      ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(p.x, p.y); ctx.stroke();
    });
    ctx.globalAlpha = 1;
    if (f.sparks.length || f.rockets.length) window.requestAnimationFrame(fwFrame);
    else { f.cv.remove(); FW = null; }
  }

  // 회사 목록 휴대폰: 규모 칩만 줄에 두고 업종, 지역, CGMP, 기업조사, 접수 중은 '필터' 단추 안으로. 고른 조건 수를 단추에 붙인다
  function companyFilterFold() {
    var btn = document.getElementById("co-more-btn"), more = document.getElementById("co-more"), n = document.getElementById("co-n");
    if (!btn || !more) return;
    var row = btn.parentNode;
    function count() {
      var k = 0;
      more.querySelectorAll("select").forEach(function (x) { if (x.value) k++; });
      more.querySelectorAll("[aria-pressed]").forEach(function (x) { if (x.getAttribute("aria-pressed") === "true") k++; });
      n.textContent = k ? k : "";
      btn.classList.toggle("set", k > 0);
    }
    btn.addEventListener("click", function () {
      var open = !more.classList.contains("open");
      more.classList.toggle("open", open);
      row.classList.toggle("co-open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    row.addEventListener("change", function () { setTimeout(count, 0); });
    row.addEventListener("click", function () { setTimeout(count, 0); });
    setTimeout(count, 300);
  }

  // 지원 현황(saved.html, 예전 이름은 즐겨찾기)과 캘린더(calendar.html). 캘린더는 calendar.js(window.CQCal)가 그린다. calOnly 면 캘린더 페이지
  // 첫 단계(관심)는 저장하지 않는다. 별만 눌러 둔 공고가 관심이다
  var STATES = ["관심", "지원함", "서류 합격", "면접", "최종 합격", "불합격"];
  var DKINDS = ["면접", "서류 발표", "필기", "기타"];
  // 다시 그려도 쓰던 칸에 글쇠 자리가 그대로 남게 한다(data-* 로 같은 칸을 찾는다)
  function keepFocus(root, fn) {
    var a = document.activeElement, sel = "", s = null, e = null;
    if (a && a !== document.body && root.contains(a) && window.CSS && CSS.escape) {
      sel = Array.prototype.map.call(a.attributes, function (x) {
        return /^data-/.test(x.name) ? "[" + x.name + '="' + CSS.escape(x.value) + '"]' : "";
      }).join("");
      try { s = a.selectionStart; e = a.selectionEnd; } catch (er) {}
    }
    fn();
    if (!sel) return;
    var n = root.querySelector(a.tagName.toLowerCase() + sel);
    if (!n || n === document.activeElement) return;
    try { n.focus({ preventScroll: true }); } catch (er) { n.focus(); }
    try { if (s != null) n.setSelectionRange(s, e); } catch (er) {}
  }
  function initSaved(calOnly) {
    if (!calOnly && location.hash === "#my") { location.replace("calendar.html"); return; }  // 예전 주소(즐겨찾기 안 내 지원)
    var box = document.getElementById("saved"), count = document.getElementById("count"), statsEl = document.getElementById("stats");
    var state = { view: calOnly ? "my" : "" }, byId = {}, cos = {}, open = {}, loaded = false, listOk = false;
    var muted = 0, drafts = {}, redrawT = 0, waitIme = false;
    var editing = {}, memoOpen = {}, goneOpen = false;   // 고치는 중인 일정 줄, 비어 있어도 펼친 메모 칸, 마감된 관심 공고를 펼쳤는지
    var views = document.querySelectorAll("[data-view]"), unlock = document.getElementById("unlock");
    function paintViews() {
      views.forEach(function (x) { var on = x.dataset.view === state.view; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
      if (unlock) unlock.hidden = !CQ || CQ.signedIn();
    }
    paintViews();
    // 글자를 치는 동안 저장할 때는 다시 그리지 않는다
    function quietly(fn) { muted++; try { fn(); } finally { muted--; } }
    function st(p) { return (favs()[p.id] || {}).state || STATES[0]; }
    function byDate(a, b) { var x = (a.date || "9999") + (a.time || ""), y = (b.date || "9999") + (b.time || ""); return x < y ? -1 : x > y ? 1 : 0; }
    // 일정 줄: 평소에는 '면접 12.21(월) 14:00 메모 D-4' 한 줄 글자, 누르면 고치는 칸으로 바뀐다
    function dateRow(pid, d) {
      var a = ' data-pid="' + esc(pid) + '" data-did="' + esc(d.id) + '"';
      var left = d.date ? Math.round((dayOf(d.date) - todayKST()) / DAY) : -1;
      var dd = d.date && left >= 0 ? '<span class="pd-dd' + (left <= 3 ? " soon" : "") + '">' + (left ? "D-" + left : "오늘") + "</span>" : "";
      if (d.date && !editing[d.id]) {
        return '<div class="pd view' + (left < 0 ? " past" : "") + '"><button type="button" class="pd-line" data-pd-edit="1"' + a + ' aria-label="일정 고치기: ' + esc(d.kind) + " " + esc(fmtDay(d.date)) + '">' +
          '<span class="pd-k ' + (d.kind === "면접" ? "c-iv" : "c-pd") + '">' + esc(d.kind) + "</span>" +
          '<span class="pd-when">' + esc(fmtDay(d.date)) + (d.time ? " " + esc(d.time) : "") + "</span>" +
          (d.memo ? '<span class="pd-note">' + esc(d.memo) + "</span>" : "") + "</button>" + dd + "</div>";
      }
      return '<div class="pd edit' + (d.date ? (left < 0 ? " past" : "") : " draft") + '">' +
        '<select class="pd-kind" data-pd="kind"' + a + ' aria-label="종류">' + DKINDS.map(function (k) { return "<option" + (k === d.kind ? " selected" : "") + ">" + k + "</option>"; }).join("") + "</select>" +
        '<input class="pd-date" type="date" data-pd="date"' + a + ' value="' + esc(d.date || "") + '" aria-label="날짜">' +
        '<input class="pd-time" type="time" data-pd="time"' + a + ' value="' + esc(d.time || "") + '" aria-label="시간">' +
        '<input class="pd-memo" type="text" data-pd="memo"' + a + ' value="' + esc(d.memo || "") + '" placeholder="메모" aria-label="일정 메모" maxlength="200">' +
        dd + (d.date ? '<button type="button" class="chip sm pd-ok" data-pd-done="1"' + a + ">완료</button>" : "") +
        '<button type="button" class="pd-x" data-pd="del"' + a + ' aria-label="일정 지우기" title="지우기">×</button></div>';
    }
    function note(p) {
      var conv = convsOf("post", p.id)[0];
      var f = favs()[p.id] || {}, cur = st(p), list = (f.dates || []).slice().sort(byDate).concat(drafts[p.id] || []);
      return '<div class="post-note"><select class="chip state' + (cur !== STATES[0] ? " set" : "") + '" data-state="' + esc(p.id) + '" aria-label="지원 현황">' +
        STATES.map(function (x) { return "<option" + (x === cur ? " selected" : "") + ">" + x + "</option>"; }).join("") + "</select>" +
        '<button type="button" class="chip pd-add" data-pd-add="' + esc(p.id) + '" aria-label="일정 더하기">+ 일정</button>' +
        (f.memo || memoOpen[p.id] ? '<input class="memo" type="text" data-memo="' + esc(p.id) + '" value="' + esc(f.memo || "") + '" placeholder="메모" aria-label="메모" maxlength="2000">'
          : '<button type="button" class="chip pd-add pn-memo" data-memo-open="' + esc(p.id) + '">+ 메모</button>') +
        (conv ? '<a class="chip pn-conv" href="chat.html#c-' + esc(conv.id) + '" title="' + esc(conv.t || "") + '">이어서 하기</a>' : "") + "</div>" +
        (list.length ? '<div class="pds">' + list.map(function (d) { return dateRow(p.id, d); }).join("") + "</div>" : "");
    }
    function compare(list) {
      function row(label, f) { return "<tr><th>" + label + "</th>" + list.map(function (c) { return "<td>" + (f(c) || "") + "</td>"; }).join("") + "</tr>"; }
      return '<div class="tbl"><table class="plain cmp"><thead><tr><th></th>' + list.map(function (c) {
        return '<th><a href="company.html?id=' + encodeURIComponent(c.id) + '">' + esc(c.name) + "</a></th>";
      }).join("") + "</tr></thead><tbody>" +
        row("규모", function (c) { return esc(c.group); }) +
        row("사업", function (c) { return esc(c.business || c.kind || ""); }) +   // 유형(브랜드사 등)은 사업 설명에 들어 있어 한 줄로
        row("위치", function (c) { return esc(c.where || c.site || ""); }) +
        row("설립", function (c) { return esc(c.info.founded || ""); }) +
        row("사원수", function (c) { return esc(c.info.employees || ""); }) +
        row("매출액", function (c) { return esc(c.info.revenue || ""); }) +
        row("평균연봉(사람인 추정)", function (c) { return esc(payText(c.info)); }) +
        row("CGMP 적합업소", function (c) { return c.cgmp ? esc(c.cgmp.map(function (g) { return g.date.replace(/-/g, "."); }).join(", ")) : ""; }) +
        row("접수 중 공고", function (c) { return open[c.id] ? open[c.id] + "건" : ""; }) +
        row("홈페이지", function (c) { return c.homepage ? '<a href="' + esc(c.homepage) + '" target="_blank" rel="noopener">' + esc(domainOf(c.homepage)) + "</a>" : ""; }) +
        "</tbody></table></div>";
    }
    // 머리 숫자: 지원 현황. 아래 단계 단추(지금 그 단계에 있는 수)와 헷갈리지 않게 이름을 달리 쓴다. 지원은 지원한 공고 모두(불합격 포함), 서류 통과부터는 그 단계까지 간 공고 수. 캘린더 페이지에는 숫자 칸이 없다
    function stats(posts, companies) {
      if (count) count.textContent = (posts.length + companies.length) + "개";
      if (!statsEl) return;
      var step = posts.map(function (p) { return STATES.indexOf(st(p)); });
      function reached(i) { return step.filter(function (k) { return k >= i && k !== 5; }).length; }
      statsEl.innerHTML = [
        ["", "지원", step.filter(function (k) { return k > 0; }).length],
        ["new", "서류 통과", reached(2)],
        ["new", "면접 진출", reached(3)],
        ["win", "최종 합격", reached(4)]
      ].map(function (r) { return '<div class="' + r[0] + '"><dt>' + r[1] + "</dt><dd>" + r[2] + "<small>건</small></dd></div>"; }).join("");
    }
    // 다음 일정: 오늘부터 가장 가까운 일정 하나
    function nextDate(p) {
      var t = todayKST();
      return ((favs()[p.id] || {}).dates || []).filter(function (d) { return d.date && dayOf(d.date) >= t; }).sort(byDate)[0] || null;
    }
    // 카드 오른쪽: 다음 일정이 있으면 그 일정, 없으면 관심 공고는 마감일, 나머지는 지금 단계
    function sideOf(p) {
      var d = nextDate(p), s = st(p);
      if (d) {
        var left = Math.round((dayOf(d.date) - todayKST()) / DAY);
        return '<span class="post-dd' + (left === 0 ? " today" : left <= 3 ? " soon" : "") + '">' + esc(d.kind) + " " + (left ? "D-" + left : "오늘") + '</span><span class="post-dl">' + esc(fmtDay(d.date)) + (d.time ? " " + esc(d.time) : "") + "</span>";
      }
      return s === STATES[0] ? side(p) : '<span class="post-dd st' + (s === "최종 합격" ? " win" : "") + '">' + esc(s) + "</span>";
    }
    function byNext(a, b) {
      var x = nextDate(a), y = nextDate(b);
      if (x || y) return !x ? 1 : !y ? -1 : byDate(x, y);
      return byDeadline(a, b);
    }
    function gather() {
      var f = favs(), c = favCos();
      var posts = Object.keys(f).map(function (id) {
        // 다른 곳에 올라온 같은 공고와 합쳐진 것은 남은 쪽의 상태와 마감일로 보여 준다(즐겨찾기 번호는 그대로)
        var p = byId[id], t = id;
        for (var n = 0; dupTo[t] && n < 5; n++) t = dupTo[t];
        if (t !== id && byId[t] && byId[t].status === "open") return Object.assign({}, byId[t], { id: id });
        if (p) return p;
        p = f[id].snap && Object.assign({}, f[id].snap);
        if (p) { p = expire(p); if (listOk && p.status === "open") p.status = "closed"; }   // 목록에서 사라진 공고는 마감으로 본다(목록을 못 받았을 때는 저장해 둔 대로)
        return p;
      }).filter(Boolean).sort(byDeadline);
      var seenCo = {};
      // 회사 목록에서 빠진 회사(범위 밖으로 정리된 곳 등)도 별표를 풀 수 있게 이름만으로 보여 준다
      var companies = Object.keys(c).map(function (id) { return cos[idmap[id] || id] || (listOk ? { id: id, name: c[id].name || "목록에서 빠진 회사", group: "", info: {}, gone: true } : null); })
        .filter(function (x) { if (!x || seenCo[x.id]) return false; seenCo[x.id] = 1; return true; })
        .sort(function (a, b) { return (open[b.id] || 0) - (open[a.id] || 0) || a.name.localeCompare(b.name, "ko"); });
      return [posts, companies];
    }
    // 캘린더(calendar.js)에 넘기는 것
    var ctx = {
      stats: statsEl,
      posts: function () { return gather()[0]; },
      region: function (p) {
        var c = cos[idmap[p.company_id] || p.company_id];
        return sidoOf(p.region || "") || sidoOf(p.sido || "") || (c && c.sido) || "";
      },
      quietly: quietly
    };
    function render() {
      if (!loaded) return;
      // 한글을 조합하는 중이거나 날짜, 시간 칸을 키보드로 치는 중에는 다시 그리지 않는다(칸이 새로 그려지면 치던 자리가 처음으로 돌아가 엉뚱한 값이 저장된다)
      var act = document.activeElement;
      if (box.dataset.ime || (act && box.contains(act) && (act.type === "date" || act.type === "time"))) { waitIme = true; return; }
      keepFocus(box, function () {
        var g = gather(), posts = g[0], companies = g[1];
        stats(posts, companies);
        paintViews();
        if (state.view === "my") {
          if (window.CQCal) window.CQCal.render(box, ctx);
          else box.innerHTML = '<p class="empty">캘린더를 불러오지 못했어요</p>';
          return;
        }
        // 단계 칩 옆 숫자
        var cn = { todo: 0, s1: 0, s2: 0, s3: 0, end: 0, co: companies.length };
        posts.forEach(function (p) { var k = STATES.indexOf(st(p)); cn[k <= 0 ? "todo" : k >= 4 ? "end" : "s" + k]++; });
        document.querySelectorAll("[data-vn]").forEach(function (x) { x.textContent = cn[x.dataset.vn] || ""; });
        var none = '<p class="empty">관심 회사가 없어요</p>';
        var real = companies.filter(function (c) { return !c.gone; });
        var coCards = companies.length ? '<div class="cards">' + companies.map(function (c) {
          return c.gone ? '<div class="card">' + favBtn("co", c.id) + "<h3>" + esc(c.name) + "</h3></div>" : companyCard(c, open);
        }).join("") + "</div>" : "";
        if (state.view === "cmp") { box.innerHTML = "<h2>회사 비교</h2>" + (real.length ? compare(real) : none); return; }
        if (state.view === "co") { box.innerHTML = "<h2>관심 회사</h2>" + (coCards || none); return; }
        // 단계별로 나눈다. 관심 공고 가운데 마감된 것은 따로 접어 둔다
        var by = [[], [], [], [], [], []], gone = [], o = { side: sideOf };
        posts.forEach(function (p) { var k = Math.max(0, STATES.indexOf(st(p))); if (!k && p.status !== "open") gone.push(p); else by[k].push(p); });
        function cards(list) { return postList(list.slice().sort(byNext), true, note, o); }
        function sec(title, list) { return list.length ? "<h2>" + title + '<b class="h-n">' + list.length + "</b></h2>" + cards(list) : ""; }
        var goneHtml = gone.length ? '<details class="co-past sv-gone"' + (goneOpen ? " open" : "") + '><summary><span>마감된 관심 공고</span><b class="n">' + gone.length + "</b></summary>" + cards(gone) + "</details>" : "";
        var html = "";
        if (state.view === "todo") html = (by[0].length ? cards(by[0]) : "") + goneHtml;
        else if (/^s[123]$/.test(state.view)) html = by[+state.view.slice(1)].length ? cards(by[+state.view.slice(1)]) : "";
        else if (state.view === "end") html = by[4].length + by[5].length ? cards(by[4].concat(by[5])) : "";
        else {
          html = [sec("면접", by[3]), sec("서류 합격", by[2]), sec("지원함", by[1]), sec("관심", by[0]), sec("결과", by[4].concat(by[5]))].filter(Boolean).join("") + goneHtml +
            (coCards ? "<h2>관심 회사" + '<b class="h-n">' + companies.length + "</b></h2>" + coCards : "");
        }
        box.innerHTML = html ? '<div class="sv">' + html + "</div>" : '<p class="empty">' + (state.view ? "이 단계의 공고가 없어요" : "관심 공고가 없어요") + "</p>";
      });
    }
    box.addEventListener("toggle", function (e) { if (e.target.classList && e.target.classList.contains("sv-gone")) goneOpen = e.target.open; }, true);
    // 주소 #p-공고번호(오늘 할 일, 첨삭 대화에서 온 것): 그 공고 카드가 보이게 옮기고 잠깐 테두리를 켠다
    var want = "", hit = "", hitEnd = 0;
    function readHash() {
      var m = calOnly ? null : /^#p-(.+)$/.exec(location.hash);
      if (!m) return;
      try { want = decodeURIComponent(m[1]); } catch (e) { want = ""; }
      if (want) state.view = "";
      setTimeout(function () { want = ""; }, 10000);   // 서버에서 받아 오는 동안만 기다린다
    }
    function card(id) { return box.querySelector('[data-post="' + CSS.escape(id) + '"]'); }
    function toWant() {
      var el = want && card(want);
      if (el) {
        hit = want;
        hitEnd = Date.now() + 2600;
        want = "";
        var fold = el.closest("details");
        if (fold) { goneOpen = true; fold.open = true; }
        history.replaceState(null, "", location.pathname + location.search);
        el.scrollIntoView({ block: "center", behavior: "instant" });
        setTimeout(function () { hit = ""; box.querySelectorAll(".post.hit").forEach(function (x) { x.classList.remove("hit"); }); }, 2600);
      }
      if (hit && Date.now() < hitEnd && (el = card(hit))) el.classList.add("hit");
    }
    readHash();
    function draw() { render(); if (!calOnly) toWant(); }
    function later() { clearTimeout(redrawT); redrawT = setTimeout(draw, 30); }
    function setView(v) {
      if (calOnly || state.view === v) return;
      state.view = v;
      render();
    }
    views.forEach(function (b) { b.addEventListener("click", function () { setView(b.dataset.view); }); });
    window.addEventListener("hashchange", function () {
      if (calOnly) return;
      if (location.hash === "#my") { location.replace("calendar.html"); return; }
      readHash();
      if (want) draw();
    });
    if (unlock) unlock.addEventListener("click", function () {
      if (!window.CQCal) return;
      if (state.view === "my") { var pw = box.querySelector("[data-lock] input[type=password]"); if (pw) { pw.focus(); return; } }
      window.CQCal.unlock(unlock);
    });
    box.addEventListener("focusout", function (e) {
      var id = e.target.dataset && e.target.dataset.memo;
      if (id && memoOpen[id] && !e.target.value) { delete memoOpen[id]; setTimeout(later, 0); }
      if (waitIme && (e.target.type === "date" || e.target.type === "time")) { waitIme = false; setTimeout(later, 0); }
    });
    box.addEventListener("compositionstart", function () { box.dataset.ime = "1"; });
    box.addEventListener("compositionend", function () {
      delete box.dataset.ime;
      if (waitIme) { waitIme = false; later(); }
    });

    // 공고 카드: 지원 현황, 일정(종류, 날짜, 시간, 메모), 메모
    function favPut(id, fn) {
      var cur = favs()[id];
      if (!cur) return;
      var v = JSON.parse(JSON.stringify(cur));
      fn(v);
      v.u = new Date().toISOString();
      CQ.set("fav", id, v);
    }
    function cleanDate(d) {
      var o = { id: d.id, kind: DKINDS.indexOf(d.kind) >= 0 ? d.kind : "기타", date: d.date };
      if (d.time) o.time = d.time;
      if (d.memo) o.memo = d.memo;
      return o;
    }
    function dateEdit(pid, did, key, val) {
      var dr = (drafts[pid] || []).filter(function (x) { return x.id === did; })[0];
      if (dr) {
        if (key === "del") { drafts[pid] = drafts[pid].filter(function (x) { return x !== dr; }); render(); return; }
        dr[key] = val;
        if (key === "date" && val) {
          editing[dr.id] = true;
          drafts[pid] = drafts[pid].filter(function (x) { return x !== dr; });
          favPut(pid, function (v) { (v.dates = v.dates || []).push(cleanDate(dr)); });
        }
        return;
      }
      var write = function () {
        favPut(pid, function (v) {
          var out = [];
          (v.dates || []).forEach(function (d) {
            if (d.id !== did) { out.push(d); return; }
            if (key === "del") return;
            var n = Object.assign({}, d);
            n[key] = val;
            if (key === "date" && !val) { (drafts[pid] = drafts[pid] || []).push(n); return; }   // 날짜를 지우면 고치는 중인 줄로 돌린다
            out.push(cleanDate(n));
          });
          if (out.length) v.dates = out; else delete v.dates;
        });
      };
      if (key === "memo") quietly(write); else write();
    }
    // 날짜를 적을 빈 줄을 열고 날짜 칸으로 간다
    function newDate(pid, kind) {
      var nid = "d" + (CQ ? CQ.id() : Date.now().toString(36));
      (drafts[pid] = drafts[pid] || []).push({ id: nid, kind: kind, date: "", time: "", memo: "" });
      render();
      var inp = box.querySelector('[data-pd="date"][data-did="' + nid + '"]');
      if (inp) { inp.focus({ preventScroll: true }); inp.scrollIntoView({ block: "center", behavior: "instant" }); }
    }
    // 단계를 면접으로 바꾸면 면접 날짜 칸을 바로 연다(앞으로 잡힌 면접이 이미 있으면 그대로)
    function askIv(pid) {
      var t = todayKST(), f = favs()[pid] || {};
      if ((f.dates || []).some(function (x) { return x.kind === "면접" && x.date && dayOf(x.date) >= t; })) return;
      if ((drafts[pid] || []).some(function (x) { return x.kind === "면접"; })) return;
      if (state.view) state.view = "s3";   // 지금 보던 단계에서는 카드가 빠지므로 면접 단계로 따라간다
      newDate(pid, "면접");
    }
    box.addEventListener("change", function (e) {
      var d = e.target.dataset;
      if (d.state) {
        var v = e.target.value;
        favPut(d.state, function (x) { if (v === STATES[0]) delete x.state; else x.state = v; });
        if (v === "최종 합격") fireworks();
        if (v === "면접") askIv(d.state);
      }
      if (d.pd && d.pd !== "memo" && d.pid) dateEdit(d.pid, d.did, d.pd, e.target.value);
    });
    box.addEventListener("input", function (e) {
      var d = e.target.dataset;
      if (d.memo) {
        var v = e.target.value;
        quietly(function () { favPut(d.memo, function (x) { if (v) x.memo = v; else delete x.memo; }); });
      }
      if (d.pd === "memo" && d.pid) dateEdit(d.pid, d.did, "memo", e.target.value);
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-pd-add], [data-pd=del], [data-pd-edit], [data-pd-done], [data-memo-open]");
      if (!b) return;
      if (b.dataset.memoOpen) {
        var mid = b.dataset.memoOpen;
        memoOpen[mid] = true;
        render();
        var mi = box.querySelector('[data-memo="' + CSS.escape(mid) + '"]');
        if (mi) mi.focus();
        return;
      }
      if (b.dataset.pdEdit) {
        editing[b.dataset.did] = true;
        render();
        var ki = box.querySelector('[data-pd="memo"][data-did="' + CSS.escape(b.dataset.did) + '"]');
        if (ki) ki.focus();
        return;
      }
      if (b.dataset.pdDone) { delete editing[b.dataset.did]; render(); return; }
      if (b.dataset.pdAdd) {
        newDate(b.dataset.pdAdd, DKINDS[0]);
        return;
      }
      dateEdit(b.dataset.pid, b.dataset.did, "del");
    });
    if (CQ) CQ.on(function (type, name) {
      if (type === "login" || type === "auth") { paintViews(); later(); return; }
      if (type === "error") { if (window.CQCal) window.CQCal.toast(name); return; }
      if (muted) return;
      if (type === "load" || (type === "change" && /^(fav|favco|cal|sched|prefs)$/.test(name))) later();
    });

    Promise.all([getPostings(), getCompanies()]).then(function (res) {
      res[1].forEach(function (c) { cos[c.id] = c; known[c.id] = 1; });
      res[0].map(expire).map(ownerOf).forEach(function (p) {
        byId[p.id] = p;
        if (p.status === "open" && p.company_id) open[p.company_id] = (open[p.company_id] || 0) + 1;
      });
      loaded = listOk = true;
      draw();
    }).catch(function () { loaded = true; draw(); });   // 목록을 못 받아도 저장해 둔 공고(snap)로 그린다
  }

  // 준비(용어와 면접, 자기소개서, 우대사항, 시험 일정) 공통 목차. 넓은 화면은 왼쪽 목차, 좁은 화면은 위 '목차' 단추로 여는 판.
  // o.secs 를 주면 한 번에 한 절만 보이고 주소 #id 로 옮겨 다닌다(뒤로 가기, 링크). 주소에 절이 없으면 이 브라우저에서 마지막에 본 절
  // o.secs: [{ id, label, grp, els }], o.groups: [{ key, label, icon }], o.first: 주소보다 뒤, 마지막에 본 절보다 앞, o.onShow(id, prev)
  function prepToc(o) {
    var side = document.getElementById("pside"), sub = document.getElementById("pside-sub"), btn = document.getElementById("ptoc-btn");
    var curEl = document.getElementById("ptoc-cur"), nextEl = document.getElementById("pnext"), box = document.querySelector(".prep");
    if (!side || !btn) return null;
    o = o || {};
    var secs = o.secs || [], groups = o.groups || [], byId = {}, cur = "", KEY = "cqj.toc", page = document.body.dataset.page;
    var pageName = (side.querySelector('[aria-current="page"]') || {}).textContent || "";
    secs.forEach(function (s, i) { s.i = i; byId[s.id] = s; });
    function grpOf(s) { return groups.filter(function (g) { return g.key === s.grp; })[0] || null; }
    function item(s) { return '<li><a href="#' + s.id + '" data-go="' + s.id + '">' + esc(s.label) + "</a></li>"; }
    if (sub && secs.length) {
      sub.innerHTML = groups.length ? groups.map(function (g) {
        return '<div class="pside-grp" data-grp="' + g.key + '"><button type="button" class="pside-gh" aria-expanded="false">' + (g.icon || "") + "<span>" + esc(g.label) + "</span></button>" +
          "<ul>" + secs.filter(function (s) { return s.grp === g.key; }).map(item).join("") + "</ul></div>";
      }).join("") : "<ul>" + secs.map(item).join("") + "</ul>";
    }
    function opened() { return btn.getAttribute("aria-expanded") === "true"; }
    function panel(on) {
      document.documentElement.classList.toggle("toc-open", on);
      btn.setAttribute("aria-expanded", on);
      if (on) reveal();
    }
    // 지금 절이 목차 안에서 보이게 목차만 굴린다
    function reveal() {
      var a = side.querySelector("a.on");
      if (!a || !side.getClientRects().length) return;
      var r = a.getBoundingClientRect(), b = side.getBoundingClientRect();
      if (r.top < b.top + 8 || r.bottom > b.bottom - 8) side.scrollTop += r.top - b.top - side.clientHeight / 3;
    }
    function top() {
      if (!window.scrollY) return;
      var h = document.documentElement, was = h.style.scrollBehavior;
      h.style.scrollBehavior = "auto";
      window.scrollTo(0, 0);
      h.style.scrollBehavior = was;
    }
    function link(x, cls, word, g) {
      var xg = grpOf(x);
      return '<a class="' + cls + '" href="#' + x.id + '" data-go="' + x.id + '"><small>' + word + (xg && xg !== g ? " · " + esc(xg.label) : "") + "</small><span>" + esc(x.label) + "</span></a>";
    }
    function paint() {
      var s = byId[cur], g = s ? grpOf(s) : null;
      side.querySelectorAll("[data-go]").forEach(function (a) {
        var on = a.dataset.go === cur;
        a.classList.toggle("on", on);
        if (on) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
      });
      side.querySelectorAll(".pside-grp").forEach(function (x) {
        var on = !!g && x.dataset.grp === g.key;
        x.classList.toggle("open", on);
        x.querySelector(".pside-gh").setAttribute("aria-expanded", on);
      });
      side.classList.toggle("sub", !!s);
      if (curEl) curEl.innerHTML = s ? (g ? "<small>" + esc(g.label) + "</small>" : "") + esc(s.label) : esc(pageName);
      if (nextEl && s) {
        var a = secs[s.i - 1], b = secs[s.i + 1];
        nextEl.innerHTML = (a ? link(a, "prev", "이전", g) : "") + (b ? link(b, "next", "다음", g) : "");
        nextEl.hidden = false;
      }
      reveal();
    }
    function show(id, force, still) {
      var s = byId[id] || secs[0], prev = cur;
      if (!s || (s.id === cur && !force)) return;
      cur = s.id;
      secs.forEach(function (x) { if (x !== s) (x.els || []).forEach(function (el) { el.hidden = true; }); });
      (s.els || []).forEach(function (el) { el.hidden = false; });
      document.querySelectorAll("[data-show]").forEach(function (el) { el.hidden = el.dataset.show.split(" ").indexOf(cur) < 0; });
      paint();
      var m = store(KEY);
      m[page] = cur;
      keep(KEY, m);
      if (o.onShow) o.onShow(cur, prev);
      if (prev && !still) top();
    }
    function fromHash() {
      var h = "";
      try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) {}
      return byId[h] ? h : "";
    }
    btn.addEventListener("click", function () { panel(!opened()); });
    document.addEventListener("click", function (e) {
      if (opened() && !side.contains(e.target) && !btn.contains(e.target)) panel(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && opened()) { panel(false); btn.focus(); }
    });
    document.addEventListener("click", function (e) {
      var g = e.target.closest(".pside-gh");
      if (g) {
        var x = g.parentNode, on = !x.classList.contains("open");
        x.classList.toggle("open", on);
        g.setAttribute("aria-expanded", on);
        return;
      }
      var a = e.target.closest("a[data-go]");
      if (!a) return;
      if (side.contains(a)) panel(false);
      if (a.dataset.go === cur) { e.preventDefault(); show(cur, true); }   // 지금 절을 다시 누르면 맨 위로(찾는 중이면 찾기를 끝낸다)
    });
    if (secs.length) {
      var start = fromHash(), last = store(KEY)[page];
      if (!start) start = byId[o.first] ? o.first : byId[last] ? last : secs[0].id;
      if (fromHash() !== start) history.replaceState(null, "", location.pathname + location.search + "#" + start);   // 없는 절 주소는 지금 절로 바꾼다
      show(start);
      window.addEventListener("hashchange", function () { var id = fromHash(); if (id && id !== cur) show(id); });
      window.addEventListener("popstate", function () { var id = fromHash(); if (id && id !== cur) show(id); });
    } else paint();
    if (box) box.classList.add("ready");
    return {
      cur: function () { return cur; },
      go: function (id) {
        if (!byId[id]) return;
        if (id !== cur) history.pushState(null, "", "#" + id);
        show(id, true);
      },
      // 절 안에서 바뀐 것(연습 카드와 기록)을 목차와 주소에만 옮긴다
      note: function (id) {
        if (!byId[id] || id === cur) return;
        cur = id;
        history.pushState(null, "", "#" + id);
        paint();
        var m = store(KEY);
        m[page] = cur;
        keep(KEY, m);
      },
      refresh: function () { show(cur, true, true); }
    };
  }

  // 공고 본문에 나오는 조건
  function initKeywords() {
    prepToc();
    getPostings().then(function (all) {
      var posts = all.map(expire).filter(function (p) { return p.tags; });
      var state = { job: "QA", sec: "", entry: false, closed: false, tag: "" };
      var mem = memory("keywords", state, ["tag"]);
      function tagsOf(p) { return state.sec ? p["tags_" + state.sec] : p.tags; }
      var box = document.getElementById("keywords"), count = document.getElementById("count"), listBox = document.getElementById("list");
      function render() {
        var items = posts.filter(function (p) {
          if (!state.closed && p.status !== "open") return false;
          if (state.job === "QA" && p.job !== "QA" && p.job !== "QA/QC") return false;
          if (state.job === "QC" && p.job !== "QC" && p.job !== "QA/QC") return false;
          if (state.entry && !p.entry) return false;
          return !!tagsOf(p);
        });
        var n = {};
        mem.save();
        items.forEach(function (p) { tagsOf(p).forEach(function (t) { n[t] = (n[t] || 0) + 1; }); });
        var rows = Object.keys(n).sort(function (a, b) { return n[b] - n[a] || a.localeCompare(b, "ko"); });
        if (state.tag && !n[state.tag]) state.tag = "";
        count.textContent = items.length + "건";
        box.innerHTML = rows.length ? '<ul class="bars">' + rows.map(function (t) {
          var pct = Math.round(n[t] / items.length * 100);
          return '<li><button type="button" class="bar' + (t === state.tag ? " on" : "") + '" data-tag="' + esc(t) + '" aria-pressed="' + (t === state.tag) + '"><span class="bar-name">' + esc(t) +
            '</span><span class="bar-track"><span class="bar-fill" style="width:' + Math.max(pct, 1) + '%"></span></span><span class="bar-n"><b>' + pct + "%</b>" + n[t] + "건</span></button></li>";
        }).join("") + "</ul>" : '<p class="empty">' + (items.length ? "해당하는 조건이 없어요" : "조건에 맞는 공고가 없어요") + "</p>";
        var paid = items.filter(payOf).sort(byDeadline);
        var picked = state.tag ? items.filter(function (p) { return tagsOf(p).indexOf(state.tag) >= 0; }).sort(byDeadline) : [];
        listBox.innerHTML = (state.tag ? '<h2 class="next" id="picked">' + esc(state.tag) + " " + picked.length + "건</h2>" + postList(picked, true) : "") +
          (paid.length ? '<h2 class="next">급여가 적힌 공고 ' + paid.length + "건</h2>" + postList(paid, true) : "");
      }
      function redraw() { paint(state); render(); }
      document.querySelectorAll("[data-job]").forEach(function (b) {
        b.addEventListener("click", function () { state.job = b.dataset.job; redraw(); });
      });
      document.querySelectorAll("[data-sec]").forEach(function (b) {
        b.addEventListener("click", function () { state.sec = b.dataset.sec; redraw(); });
      });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.addEventListener("click", function () { state[b.dataset.toggle] = !state[b.dataset.toggle]; redraw(); });
      });
      document.querySelector("[data-reset]").addEventListener("click", function () { mem.reset(); redraw(); });
      paint(state);
      box.addEventListener("click", function (e) {
        var b = e.target.closest("[data-tag]");
        if (!b) return;
        state.tag = state.tag === b.dataset.tag ? "" : b.dataset.tag;
        render();
        var h = document.getElementById("picked");
        if (h) h.scrollIntoView({ block: "start" });
      });
      render();
    }).catch(function () { failed("keywords", "공고를"); });
  }

  // 시험 일정
  function initExams() {
    prepToc();
    getJSON("exams.json").then(function (data) {
      var t0 = todayKST(), state = { past: false };
      function left(iso) { return Math.round((dayOf(iso) - t0) / DAY); }
      function dd(iso) { var n = left(iso); return n < 0 ? "" : n === 0 ? "오늘" : "D-" + n; }
      function day(iso) { return iso.slice(2, 10).replace(/-/g, ".") + "(" + WEEK[new Date(dayOf(iso)).getUTCDay()] + ")"; }
      function short(iso) { return day(iso).slice(3); }
      // 날짜 한 덩이는 줄을 바꾸지 않는다(기간은 ~ 앞에서만 줄바꿈)
      function d(s) { return '<span class="d">' + esc(s) + "</span>"; }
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
          // 시험마다 가장 가까운 날짜 하나에만 D-day 를 붙인다
          var near = null;
          function note(at, what, ri, key) { if (!near || at < near.at) near = { at: at, what: what, ri: ri, key: key }; }
          x.rounds.forEach(function (r, ri) {
            if (dayOf(lastDay(x, r)) < t0) return;
            x.columns.forEach(function (c) {
              if (!c.event) return;
              var a = r[c.key + "_start"], z = r[c.key + "_end"], v = r[c.key];
              if (a) {
                if (left(a) <= 0 && left(z || a) >= 0) { if (c.apply) note(z || a, r.round + " " + c.event + " 마감", ri, c.key); }
                else if (left(a) > 0) note(a, r.round + " " + c.event + (c.apply ? " 시작" : ""), ri, c.key);
              } else if (v && left(v) >= 0) note(v, r.round + " " + c.event, ri, c.key);
            });
          });
          var rows = x.rounds.map(function (r, ri) {
            var over = dayOf(lastDay(x, r)) < t0, taking = false;
            var tds = x.columns.map(function (c) {
              var a = r[c.key + "_start"], z = r[c.key + "_end"], v = r[c.key], txt = "", badge = "", hot = false, mine = !!near && near.ri === ri && near.key === c.key;
              if (a) {
                txt = d(day(a)) + (z && z !== a ? " " + d("~ " + short(z)) : "");
                if (c.event && left(a) <= 0 && left(z || a) >= 0) {
                  if (c.apply) { taking = true; if (mine) { badge = "마감 " + dd(z || a); hot = left(z || a) <= 3; } }
                  else { badge = "진행 중"; hot = true; }
                } else if (mine) badge = dd(a);
              } else if (v) {
                txt = d(day(v)) + (r[c.key + "2"] ? " " + d("· " + short(r[c.key + "2"])) : "");
                if (mine) { badge = dd(v); hot = left(v) <= 3; }
              }
              return '<td data-label="' + esc(c.label) + '"><span class="dv">' + txt + "</span>" + (badge && !over ? '<span class="dday' + (hot ? " hot" : "") + '">' + badge + "</span>" : "") + "</td>";
            }).join("");
            if (over && !state.past) return "";
            var key = CQ && CQ.examKey ? CQ.examKey(x, r) : "", on = !!key && !!(CQ.get("prefs")._exams || {})[key];
            return "<tr" + (over ? ' class="past"' : "") + '><td><div class="ex-h"><span class="ex-r">' + esc(r.round) + (taking ? '<span class="badge">접수 중</span>' : "") + "</span>" +
              (key && !over ? '<button type="button" class="chip sm ex-cal' + (on ? " on" : "") + '" data-exam="' + esc(key) + '" aria-pressed="' + on + '" aria-label="' + esc(x.short + " " + r.round) + ' 캘린더에 넣기">' + (on ? "✓ 캘린더" : "+ 캘린더") + "</button>" : "") + "</div></td>" + tds + "</tr>";
          }).join("");
          if (near) tiles.push('<div><dt>' + esc(x.short + " " + near.what) + "</dt><dd>" + dd(near.at) + "<small>" + short(near.at) + "</small></dd></div>");
          return '<section class="exam"><div class="exam-head"><h2>' + esc(x.name) + "</h2>" + '<a class="home" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.site) + "</a></div>" +
            (x.note ? '<p class="caption">' + esc(x.note) + "</p>" : "") +
            (x.info ? '<dl class="xinfo">' + x.info.map(function (r) { return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>" : "") +
            (rows ? '<div class="tbl"><table class="plain ex"><thead><tr><th>회차</th>' + x.columns.map(function (c) { return "<th>" + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows + "</tbody></table></div>"
              : '<p class="empty">남은 일정이 없어요 · <a href="' + esc(x.url) + '" target="_blank" rel="noopener">새 일정 확인</a></p>') + "</section>";
        }).join("");
        var st = document.getElementById("stats");
        st.className = "stats n" + tiles.length;
        st.innerHTML = tiles.join("");
        document.getElementById("exams").innerHTML = html;
      }
      // 회차의 '캘린더' 단추: 접수와 시험, 발표 날짜를 캘린더와 오늘 할 일에 보인다. 회차 이름만 적어 두고 날짜는 늘 exams.json 에서 읽는다
      document.getElementById("exams").addEventListener("click", function (e) {
        var b = e.target.closest("[data-exam]");
        if (!b || !CQ) return;
        var v = Object.assign({}, CQ.get("prefs")._exams || {}), k = b.dataset.exam;
        v[k] = !v[k];
        v.u = new Date().toISOString();
        CQ.set("prefs", "_exams", v);
        tip(v[k] ? "캘린더에 넣었어요" : "캘린더에서 뺐어요");
      });
      if (CQ) CQ.on(function (type, name) { if (type === "load" || (type === "change" && name === "prefs")) keepFocus(document.getElementById("exams"), render); });
      // 지난 회차가 없으면 '지난 회차 포함' 단추를 숨긴다
      var anyPast = data.exams.some(function (x) { return x.rounds.some(function (r) { return dayOf(lastDay(x, r)) < t0; }); });
      document.querySelectorAll("[data-toggle]").forEach(function (b) {
        b.hidden = !anyPast;
        b.addEventListener("click", function () {
          state.past = !state.past;
          b.classList.toggle("on", state.past);
          b.setAttribute("aria-pressed", state.past);
          render();
        });
      });
      render();
    }).catch(function () { failed("exams", "시험 일정을"); });
  }

  // 회수·판매중지 공표 한 건
  var RECALL_URL = "https://www.consumer.go.kr/user/ftc/consumer/recallInfo/627/selectRecallInfoInternalDetail.do?searchCondition1=0206&recallSn=";
  var RECALL_NOTE = SITE.recallNote || "소비자24 리콜-화장품";
  // 자료에 주소(u)가 있으면 그것을, 없으면 소비자24 번호로 만든 주소를 쓴다
  function recallUrl(x) { return httpUrl(x.u) || (SITE.recallUrl || RECALL_URL) + encodeURIComponent(x.sn); }
  // 회수 사유별 근거와 기준. 공표 사유 문구를 위에서부터 맞춰 보고 처음 맞는 것으로 묶는다
  var WHY = SITE.why || [
    { k: "미생물 한도 초과", re: /미생물|세균|진균/, grade: "나등급",
      law: "화장품 안전기준 등에 관한 규정 제6조(유통화장품 안전관리 기준) 미생물 한도. 화장품법 제15조 제5호",
      std: ["총호기성생균수: 영유아용 제품류, 눈 화장용 제품류 500개/g(mL) 이하", "물휴지: 세균, 진균 각각 100개/g(mL) 이하", "그 밖의 화장품: 1,000개/g(mL) 이하", "대장균, 녹농균, 황색포도상구균 불검출"],
      qa: ["정제수 미생물 모니터링 주기와 배관 순환, 살균 기록", "설비 세척과 소독 SOP, 세척 후 잔류와 건조 상태 확인", "방부력(보존력) 시험 결과와 처방의 방부 체계, 무방부 콘셉트 제품의 리스크", "출하 전 미생물 시험 성적서 검토, 영유아용과 입욕제는 시험 누락 여부"] },
    { k: "변패", re: /변패|변질|곰팡이/, grade: "다등급",
      law: "화장품법 제15조 제2호(전부 또는 일부가 변패된 화장품 판매 금지)",
      qa: ["물휴지 원단과 함침액의 미생물, 곰팡이 관리, 원단 입고 검사", "캡, 리드 필름 밀봉 불량과 누액 검사", "창고와 유통 보관 온습도, 장기 재고 관리", "변색, 이취 불만 접수 시 같은 제조번호 보관 검체 시험과 확대 조사"] },
    { k: "사용할 수 없는 원료 검출", re: /사용할\s*수\s*없는|색소|금지\s*원료|금지\s*성분/, grade: "가등급",
      law: "화장품법 제8조(사용기준이 고시되지 않은 보존제, 색소, 자외선 차단 성분 사용 금지), 화장품 안전기준 등에 관한 규정 별표 1, 화장품의 색소 종류와 기준 및 시험방법",
      std: ["고시된 색소만 사용, 색소마다 사용 부위 제한(눈 주위, 입술, 영유아용 등)", "별표 1 원료의 비의도적 혼입은 검출 허용 한도가 없으면 위해평가 후 위해 여부를 결정"],
      qa: ["원료 규격서, 공급자 COA와 전성분의 색소 이름(CI 번호) 대조", "수입 원료와 수입 완제품의 성분 조사, 수출국과 국내 허용 목록 차이", "립, 영유아 제품은 입술과 영유아에 쓸 수 있는 색소인지 처방 검토 단계에서 확인", "신규 협력사 원료는 입고 시험 항목 추가"] },
    { k: "사용 한도 초과", re: /기준\s*초과|한도\s*초과|함량\s*초과|p-아미노페놀|아미노페놀/, grade: "",
      law: "화장품 안전기준 등에 관한 규정 별표 2(사용상의 제한이 필요한 원료와 사용 한도)",
      std: ["p-아미노페놀: 산화염모제에 0.9% 이하, 그 밖의 제품에는 사용 금지", "보존제, 자외선 차단 성분, 염모제 성분마다 최대 배합 한도"],
      qa: ["처방서의 배합 비율과 별표 2 한도 대조, 개정 고시 반영 여부", "칭량 이중 확인(작업자, 확인자)과 칭량 기록 검토", "벌크 함량 시험, 염모제는 1제와 2제 혼합 기준 확인", "헤나 등 천연 원료 제품은 원료 단계의 염모 성분 혼입 확인"] },
    { k: "기능성 주원료 함량 미달", re: /함량\s*미달|주원료|기능성/, grade: "다등급",
      law: "화장품 안전기준 등에 관한 규정 제6조(기능성화장품 주원료 함량), 기능성화장품 기준 및 시험방법, 화장품법 제4조 심사 또는 보고 기준",
      std: ["심사 또는 보고한 주원료 함량 기준에 적합"],
      qa: ["안정성시험에서 사용기한까지 주원료 함량 추이", "자외선 차단 성분처럼 분해되기 쉬운 성분의 공정 중 손실과 보관 조건", "출하 시험의 주성분 정량 결과와 시험법 밸리데이션", "원료 함량(역가) 변동 시 처방 보정 여부"] },
    { k: "표시 기재 위반, 사용기한 변조", re: /표시|기재|라벨|사용기한|변조|위조/, grade: "다등급",
      law: "화장품법 제10조(1차, 2차 포장 기재 사항), 제15조 제9호(사용기한 또는 개봉 후 사용기간 위조, 변조 금지)",
      std: ["화장품 명칭, 영업자 상호와 주소, 전성분, 내용량, 제조번호, 사용기한 또는 개봉 후 사용기간, 가격, 기능성 문구, 사용 시 주의사항 등"],
      qa: ["문안 검토 체크리스트와 전성분 순서, 기능성 심사 문구 대조", "포장 라인 클리어런스와 라벨 혼입 방지", "제조번호, 사용기한 타각 검사와 기록", "재작업, 재포장 시 사용기한 재표시 금지 원칙"] },
    { k: "그 밖의 품질 부적합, 자진 회수", re: /./, grade: "",
      law: "화장품법 제5조의2(위해화장품의 회수), 제15조(영업의 금지)",
      qa: ["회수 판단 근거와 위해성 평가 기록", "같은 원료, 같은 공정을 쓴 다른 제조번호로 확대 조사", "출하 기록으로 유통 경로 추적, 회수율 관리", "원인 조사와 CAPA, 재발 방지 효과 확인"] }
  ];
  function recallRows(items, withCompany) {
    return '<div class="tbl"><table class="plain rc"><thead><tr>' + (withCompany ? "<th>업체</th>" : "") + "<th>공표일</th><th>제품</th><th>사유</th><th>구분</th></tr></thead><tbody>" +
      items.map(function (x) {
        return "<tr data-find>" + (withCompany ? "<td>" + esc(cleanName(x.company)) + (x.maker && normName(x.maker) !== normName(x.company) ? '<small>제조 ' + esc(cleanName(x.maker)) + "</small>" : "") + "</td>" : "") +
          "<td>" + esc(x.start.replace(/-/g, ".")) + '</td><td><a href="' + esc(recallUrl(x)) + '" target="_blank" rel="noopener">' + esc(x.product) + "</a></td><td>" + esc(x.reason) + "</td><td>" + esc(x.kind) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  // 용어·면접: 왼쪽 목차에서 고른 절 하나만 보인다. 검색어가 있으면 모든 절에서 그 글자가 들어간 항목만 모아 보여 준다
  var GUIDE_GROUPS = [{ key: "term", label: "용어" }, { key: "limit", label: "기준" }, { key: "ask", label: "면접 질문" }, { key: "drill", label: "면접 연습" }, { key: "recall", label: "회수 사례" }];
  var GUIDE_OF = { term: "term", field: "term", limit: "limit", ask: "ask", recall: "recall" };
  function initGuide() {
    var q = document.getElementById("f-q"), main = document.querySelector(".pmain"), found = document.getElementById("g-found"), pnext = document.getElementById("pnext");
    var boxes = [].slice.call(document.querySelectorAll("section.guide[data-toc]")), secs = [], finding = false, toc = null;
    GUIDE_GROUPS.forEach(function (g) {
      if (g.key === "drill") {
        g.icon = MIC;
        secs.push({ id: "drill", label: "연습 카드", grp: "drill" }, { id: "drill-rec", label: "기록", grp: "drill" });
        return;
      }
      boxes.forEach(function (el) {
        if (GUIDE_OF[el.dataset.group] !== g.key) return;
        el.dataset.glabel = g.label;
        secs.push({ id: el.dataset.toc, label: el.dataset.label || el.querySelector("h2").textContent.trim(), grp: g.key, els: [el] });
      });
    });
    function find() {
      var v = q.value.trim().toLowerCase(), n = 0;
      finding = !!v;
      main.classList.toggle("finding", finding);
      document.querySelectorAll("[data-find]").forEach(function (el) {
        var hit = !v || el.textContent.toLowerCase().indexOf(v) >= 0;
        el.hidden = !hit;
        if (v && hit) n++;
      });
      if (finding) {
        drill.show(false);
        boxes.forEach(function (el) { el.hidden = !el.querySelector("[data-find]:not([hidden])"); });
        found.textContent = n ? "검색 결과 " + n + "개" : "찾는 항목이 없어요";
        found.classList.toggle("none", !n);
        pnext.hidden = true;
      } else if (toc) toc.refresh();
      found.hidden = !finding;
    }
    q.addEventListener("input", find);
    var drill = initDrill(function (id) { if (toc) toc.note(id); });
    // 꼭 볼 용어 30개: 외움 표시(이 기기에 저장)와 안 외운 것만 보기
    var mustBox = document.querySelector(".terms.must");
    if (mustBox) {
      var mustDone = {}, mustLeft = false;
      try { mustDone = JSON.parse(localStorage.getItem(PRE + "cqj.must") || "{}") || {}; } catch (e) {}
      var paintMust = function () {
        mustBox.querySelectorAll("[data-must]").forEach(function (el) {
          var on = !!mustDone[el.dataset.must];
          el.classList.toggle("ok", on);
          el.hidden = mustLeft && on;
          el.querySelector("[data-must-ok]").setAttribute("aria-pressed", on);
        });
      };
      mustBox.addEventListener("click", function (e) {
        var b = e.target.closest("[data-must-ok]");
        if (!b) return;
        var k = b.closest("[data-must]").dataset.must;
        if (mustDone[k]) delete mustDone[k]; else mustDone[k] = 1;
        try { localStorage.setItem(PRE + "cqj.must", JSON.stringify(mustDone)); } catch (x) {}
        paintMust();
      });
      var leftBtn = document.querySelector("[data-must-left]");
      if (leftBtn) leftBtn.addEventListener("click", function () {
        mustLeft = !mustLeft;
        leftBtn.classList.toggle("on", mustLeft);
        leftBtn.setAttribute("aria-pressed", mustLeft);
        paintMust();
      });
      paintMust();
    }
    toc = prepToc({ secs: secs, groups: GUIDE_GROUPS, onShow: function (id) {
      if (finding) { q.value = ""; find(); }
      drill.show(id === "drill" || id === "drill-rec", id === "drill-rec");
    } });
    opt("recalls.json", null).then(function (d) {
      if (!d || !d.items.length) return;
      document.getElementById("recall-note").textContent = RECALL_NOTE;
      var co = document.getElementById("rc-co"), cnt = {};
      d.items.forEach(function (x) { var c = cleanName(x.company); cnt[c] = (cnt[c] || 0) + 1; });
      co.innerHTML = '<option value="">전체 회사 ' + d.items.length + "건</option>" + Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a] || a.localeCompare(b); }).map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + " " + cnt[c] + "건</option>";
      }).join("");
      function whyOf(x) { for (var k = 0; k < WHY.length; k++) if (WHY[k].re.test(x.reason || "")) return WHY[k]; return WHY[WHY.length - 1]; }
      function draw() {
        var items = d.items.filter(function (x) { return !co.value || cleanName(x.company) === co.value; }), by = {};
        items.forEach(function (x) { var w = whyOf(x); (by[w.k] = by[w.k] || []).push(x); });
        var shown = WHY.filter(function (w) { return by[w.k]; });
        document.getElementById("recall-stat").innerHTML = '<ul class="bars static">' + shown.map(function (w) {
          var pct = Math.round(by[w.k].length / items.length * 100);
          return '<li data-find><div class="bar"><span class="bar-name">' + w.k + '</span><span class="bar-track"><span class="bar-fill" style="width:' + pct + '%"></span></span><span class="bar-n"><b>' + pct + "%</b>" + by[w.k].length + "건</span></div></li>";
        }).join("") + "</ul>";
        document.getElementById("recall-why").innerHTML = shown.map(function (w) {
          function ul(a) { return "<ul>" + a.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>"; }
          return '<article class="why" data-find><header><h3>' + w.k + '</h3><span class="why-n">' + by[w.k].length + "건</span>" + (w.grade ? '<span class="why-g">위해성 ' + w.grade + "</span>" : "") + "</header><dl>" +
            "<dt>근거</dt><dd>" + esc(w.law) + "</dd>" + (w.std ? "<dt>기준</dt><dd>" + ul(w.std) + "</dd>" : "") + "<dt>QA 확인 지점</dt><dd>" + ul(w.qa) + "</dd>" +
            '<dt>공표 사례</dt><dd><ul class="why-case">' + by[w.k].map(function (x) {
              return "<li><span>" + esc(x.start.replace(/-/g, ".")) + "</span>" + esc(cleanName(x.company)) + ' <a href="' + esc(recallUrl(x)) + '" target="_blank" rel="noopener">' + esc(x.product) + "</a><em>" + esc(x.reason) + "</em></li>";
            }).join("") + "</ul></dd></dl></article>";
        }).join("");
        document.getElementById("recalls").innerHTML = recallRows(items, true);
        if (finding) find();
      }
      co.addEventListener("change", draw);
      draw();
      if (d.overseas && d.overseas.length) {
        document.getElementById("overseas-note").textContent = "한국소비자원 소비자위해감시시스템 위해정보 처리속보, " + d.overseas.length + "건";
        document.getElementById("overseas").innerHTML = '<div class="tbl"><table class="plain rc"><thead><tr><th>게시일</th><th>내용</th></tr></thead><tbody>' + d.overseas.map(function (x) {
          return "<tr data-find><td>" + esc(x.date.replace(/-/g, ".")) + '</td><td><a href="https://www.ciss.go.kr/www/selectBbsNttPrductView.do?key=738&pKnd=&bKnd=brknews&nttNo=' + encodeURIComponent(x.no) + '" target="_blank" rel="noopener">' + esc(x.title) + "</a></td></tr>";
        }).join("") + "</tbody></table></div>";
      }
      if (finding) find();
    });
  }

  // 면접 질문과 용어 연습. 화면에 있는 질문과 용어를 그대로 카드로 쓰고, 표시와 답변은 이 브라우저에만 저장한다.
  // 면접 질문은 말로 답할 수 있고(voice.js), 답변을 첨삭 탭으로 넘겨 평가받는다. 평가 기록(iv)은 "기록"에서 본다
  var IV_TYPE = { "직무 이해": "실무 면접", "상황 대응": "실무 면접", "법규와 기준 지식": "실무 면접", "시험과 분석 지식": "실무 면접", "문서와 데이터": "실무 면접", "지원 동기와 역량": "인사 면접", "신입 공통": "인사 면접" };
  Object.keys(SITE.ivType || {}).forEach(function (k) { IV_TYPE[k] = SITE.ivType[k]; });
  var IV_ORDER = ["실무 면접", "인사 면접", "임원 면접", "섞어서"];
  var MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21.5"/></svg>';
  function ivType(t) {
    t = String(t || "").trim();
    if (/섞/.test(t)) return "섞어서";
    var m = t.match(/실무|인사|임원/);
    return m ? m[0] + " 면접" : t || "기타";
  }
  function ivClock(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    return Math.floor(sec / 60) + ":" + ("0" + sec % 60).slice(-2);
  }
  // 한국어 말하기는 1분에 250~350자 정도가 듣기 편하다
  function ivPace(cpm) { return cpm < 250 ? ["느림", "slow"] : cpm > 350 ? ["빠름", "fast"] : ["알맞음", "ok"]; }
  function ivDate(iso) {
    var t = Date.parse(iso || "");
    if (isNaN(t)) return "";
    var d = new Date(t + 9 * 3600000), y = new Date(Date.now() + 9 * 3600000).getUTCFullYear();
    return (d.getUTCFullYear() !== y ? d.getUTCFullYear() + "." : "") + (d.getUTCMonth() + 1) + "." + d.getUTCDate() + "(" + WEEK[d.getUTCDay()] + ")";
  }
  function ivStars(n) {
    return '<span class="iv-star" role="img" aria-label="5점 만점에 ' + n + '점">' + "★★★★★".slice(0, n) + "<i>" + "★★★★★".slice(0, 5 - n) + "</i></span>";
  }
  function ivChars(t) { return String(t || "").replace(/\s+/g, "").length; }
  function ivList(a) {
    return (Array.isArray(a) ? a : a ? [a] : []).map(function (s) { return String(s == null ? "" : s).trim(); }).filter(Boolean);
  }
  // 저장된 기록 한 건을 화면에 쓰기 좋게 고른다(answer.py 가 쓰는 iv 항목)
  function ivItem(id, x) {
    if (!x || typeof x !== "object" || !String(x.question || "").trim()) return null;
    var sc = Math.round(Number(x.score)), secs = Math.max(0, Math.round(Number(x.secs) || 0)), cpm = Math.max(0, Math.round(Number(x.cpm) || 0));
    return {
      id: id, at: x.at || x.u || "", t: Date.parse(x.at || x.u || "") || 0, type: ivType(x.type), question: String(x.question).trim(), answer: String(x.answer || "").trim(),
      score: sc >= 1 && sc <= 5 ? sc : 0, secs: secs, cpm: cpm, good: ivList(x.good), fix: ivList(x.fix), conv: /^[a-z0-9]{1,64}$/.test(x.conv || "") ? x.conv : ""
    };
  }

  // onView(id): 연습 카드(drill)와 기록(drill-rec) 사이를 오가면 목차와 주소에 알린다
  function initDrill(onView) {
    var KEY = "cqj.drill", marks = store(KEY), opt0 = store("cqj.drillopt");
    var ds = { deck: opt0.deck === "term" ? "term" : "ask", scope: "", weak: !!opt0.weak, flip: !!opt0.flip };
    var sec = document.getElementById("drill"), card = document.getElementById("d-card"), prog = document.getElementById("d-prog"), scope = document.getElementById("d-scope");
    var recBox = document.getElementById("d-rec"), recChip = sec.querySelector("[data-dview]");
    var decks = { ask: [], term: [] }, queue = [], pos = 0, timer = 0, open = false, view = "card";
    var V = window.CQVoice, canTalk = !!(V && V.supported());
    var t0 = 0, said = { secs: 0, chars: 0 }, vs = null, recMax = 20, recAll = [];
    document.querySelectorAll('[data-group="ask"]').forEach(function (g) {
      var h = g.querySelector("h2").textContent.trim();
      if (/물어볼 질문/.test(h)) return;
      g.querySelectorAll("details[data-find]").forEach(function (d) {
        var s = d.querySelector("summary"), body = d.cloneNode(true);
        body.removeChild(body.querySelector("summary"));
        decks.ask.push({ key: "q:" + s.textContent.trim(), grp: h, q: s.textContent.trim(), type: IV_TYPE[h] || "", front: esc(s.textContent.trim()), back: body.innerHTML, el: d });
      });
    });
    document.querySelectorAll('[data-group="term"], [data-group="field"]').forEach(function (g) {
      var h = g.querySelector("h2").textContent.trim();
      g.querySelectorAll(".terms > div[data-find]").forEach(function (d) {
        var t = d.querySelector("dt").textContent.trim();
        decks.term.push({ key: "t:" + t, grp: h, front: esc(t), back: esc(d.querySelector("dd").textContent.trim()), el: d });
      });
    });
    function stateOf(it) { return (marks[it.key] || {}).s || 0; }
    // 목록에도 준비됨, 미흡 표시와 적어 둔 답변을 보여 준다
    function decorate() {
      decks.ask.concat(decks.term).forEach(function (it) {
        var m = marks[it.key] || {}, old = it.el.querySelector(".mine");
        if (m.s) it.el.dataset.mark = m.s === 2 ? "ok" : "weak"; else delete it.el.dataset.mark;
        if (old) old.remove();
        if (m.a && it.el.tagName === "DETAILS") {
          var p = document.createElement("p");
          p.className = "mine"; p.textContent = m.a;
          it.el.appendChild(p);
        }
      });
    }
    function pool() {
      return decks[ds.deck].filter(function (it) { return !ds.scope || it.grp === ds.scope; });
    }
    function shuffle(a) {
      for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
      return a;
    }
    // 아직 안 본 것, 미흡, 준비됨 순서로 섞어서 낸다
    function build() {
      var all = pool(), tier = [[], [], []];
      all.forEach(function (it) { if (!ds.weak || stateOf(it) === 1) tier[stateOf(it)].push(it); });
      queue = shuffle(tier[0]).concat(shuffle(tier[1]), shuffle(tier[2]));
      pos = 0;
    }
    function fillScope() {
      var seen = {}, html = '<option value="">범위 전체</option>';
      decks[ds.deck].forEach(function (it) { if (!seen[it.grp]) { seen[it.grp] = 1; html += "<option>" + esc(it.grp) + "</option>"; } });
      scope.innerHTML = html;
      if (!seen[ds.scope]) ds.scope = "";
      scope.value = ds.scope;
      scope.classList.toggle("set", !!ds.scope);
    }
    function paintTop() {
      var rec = view === "rec";
      sec.querySelectorAll("[data-drill]").forEach(function (b) { var on = !rec && b.dataset.drill === ds.deck; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
      sec.querySelectorAll("[data-dopt]").forEach(function (b) { var on = !!ds[b.dataset.dopt]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.hidden = rec; });
      sec.querySelector('[data-dopt="flip"]').hidden = rec || ds.deck !== "term";
      scope.hidden = rec;
      if (recChip) { recChip.classList.toggle("on", rec); recChip.setAttribute("aria-pressed", rec); }
      prog.hidden = card.hidden = rec;
      if (recBox) recBox.hidden = !rec;
      keep("cqj.drillopt", { deck: ds.deck, weak: ds.weak, flip: ds.flip });
      if (open && onView) onView(rec ? "drill-rec" : "drill");
    }
    function progress() {
      var all = pool(), ok = 0, weak = 0;
      all.forEach(function (it) { var s = stateOf(it); if (s === 2) ok++; else if (s === 1) weak++; });
      var n = all.length || 1;
      prog.innerHTML = '<span class="drill-track"><span class="ok" style="width:' + (ok / n * 100) + '%"></span><span class="weak" style="width:' + (weak / n * 100) + '%"></span></span>' +
        '<span class="drill-n"><b class="ok">준비됨 ' + ok + '</b><b class="weak">미흡 ' + weak + "</b><b>남음 " + (all.length - ok - weak) + "</b></span>" +
        (ok + weak ? '<button type="button" class="chip reset" data-act="clear">기록 지우기</button>' : "");
    }
    function draw() {
      quiet();
      clearInterval(timer);
      progress();
      if (!queue.length) { card.innerHTML = '<p class="empty">' + (ds.weak ? "미흡으로 표시한 항목이 없어요" : "항목이 없어요") + "</p>"; return; }
      var it = queue[pos], m = marks[it.key] || {}, ask = ds.deck === "ask", flip = !ask && ds.flip, s = stateOf(it);
      card.innerHTML = '<p class="drill-meta"><span>' + esc(it.grp) + "</span>" + (s ? '<span class="d-mark ' + (s === 2 ? "ok" : "weak") + '">' + (s === 2 ? "준비됨" : "미흡") + "</span>" : "") +
        '<span class="d-pos">' + (pos + 1) + " / " + queue.length + "</span></p>" +
        '<div class="drill-q' + (flip ? " small" : "") + '">' + (flip ? it.back : it.front) + "</div>" +
        (ask ? '<textarea id="d-ans" rows="5" maxlength="2000" placeholder="내 답변" aria-label="내 답변">' + esc(m.a || "") + "</textarea>" +
          '<div class="iv-row">' +
          (canTalk ? '<button type="button" class="chip iv-mic" data-act="mic" aria-pressed="false" aria-label="말로 답하기">' + MIC + "<span>말하기</span></button>" : "") +
          '<button type="button" class="chip iv-eval" data-act="eval"' + ((m.a || "").trim() ? "" : " hidden") + ">Claude에게 평가받기</button>" +
          '<span class="iv-msg" id="d-vmsg" role="status" aria-live="polite"></span>' +
          '<p class="drill-time" id="d-time">0:00</p></div>' : "") +
        '<div class="drill-back' + (flip ? " big" : "") + '" id="d-back" hidden>' + (flip ? it.front : it.back) + "</div>" +
        '<div class="drill-btns"><button type="button" class="btn ghost" data-act="show">' + (ask ? "답변 포인트" : flip ? "용어 보기" : "뜻 보기") + "</button>" +
        '<button type="button" class="btn weak" data-act="weak">미흡</button><button type="button" class="btn" data-act="ok">준비됨</button>' +
        '<button type="button" class="btn ghost" data-act="skip">건너뛰기</button></div>';
      if (ask) {
        t0 = Date.now();
        said = { secs: 0, chars: 0 };
        timer = setInterval(paintTime, 1000);
      }
    }
    // 답변 시간: 카드를 열면 바로 재기 시작하고, 말하기를 쓰면 말한 시간만 잰다(말 빠르기도 같이)
    function paintTime() {
      var tm = document.getElementById("d-time");
      if (!tm) return;
      tm.classList.toggle("rec", !!vs);
      if (!vs && !said.secs) { tm.textContent = ivClock(Math.floor((Date.now() - t0) / 1000)); return; }
      var html = ivClock(Math.floor(said.secs + (vs ? (Date.now() - vs.t0) / 1000 : 0)));
      if (!vs && said.chars) {
        var c = Math.round(said.chars / said.secs * 60), p = ivPace(c);
        html += ' <span class="iv-pace ' + p[1] + '">' + c + "자/분 " + p[0] + "</span>";
      }
      tm.innerHTML = html;
    }
    function vmsg(t, err) {
      var el = document.getElementById("d-vmsg");
      if (!el) return;
      el.textContent = t || "";
      el.classList.toggle("err", !!err);
    }
    function micBtn(on) {
      var b = card.querySelector('[data-act="mic"]');
      if (!b) return;
      b.setAttribute("aria-pressed", on);
      b.setAttribute("aria-label", on ? "멈추기" : "말로 답하기");
      b.querySelector("span").textContent = on ? "멈추기" : "말하기";
    }
    function saveAns(v) {
      var it = queue[pos], m = store(KEY);
      if (!it) return;
      m[it.key] = m[it.key] || {};
      m[it.key].a = v;
      if (!m[it.key].a && !m[it.key].s) delete m[it.key];
      keep(KEY, m); marks = m;
      var ev = card.querySelector('[data-act="eval"]');
      if (ev) ev.hidden = !v.trim();
    }
    // 받아 적은 말을 원래 적어 둔 답변 뒤에 붙인다
    function dictate(s) {
      var ta = document.getElementById("d-ans");
      if (!ta) return;
      var add = (s.fin.slice(s.off) + s.mid).replace(/^\s+/, "");
      ta.value = (s.base + (add && s.base && !/\s$/.test(s.base) ? " " : "") + add).slice(0, 2000);
      ta.scrollTop = ta.scrollHeight;
      saveAns(ta.value);
    }
    // 다른 카드로 넘어가면 듣기를 끝낸다
    function quiet() {
      if (!vs) return;
      vs.dead = true;
      vs = null;
      if (V) V.stop();
    }
    function talk() {
      if (vs) { V.stop(); return; }
      var ta = document.getElementById("d-ans");
      if (!ta || !V) return;
      var s = { t0: Date.now(), base: ta.value, off: 0, fin: "", mid: "", dead: false, after: null, err: false };
      var ok = V.start({
        onText: function (fin, mid) { if (s.dead) return; s.fin = fin; s.mid = mid; dictate(s); },
        onState: function (st, msg) {
          if (s.dead) return;
          if (st === "error") { s.err = true; vmsg(msg, true); }
          else if (st === "listening") vmsg("듣는 중");
          else if (!s.err) vmsg("");
        },
        onEnd: function (r) {
          if (s.dead) return;
          s.dead = true;
          vs = null;
          said.secs += r.secs;
          said.chars += r.chars;
          clearInterval(timer);
          if (!said.secs) timer = setInterval(paintTime, 1000);  // 한마디도 못 받았으면 원래 시간을 계속 잰다
          micBtn(false);
          paintTime();
          if (s.after) s.after();
        }
      });
      // 앞 녹음이 아직 끝나는 중이면(카드를 넘긴 직후 등) 시작하지 못한다. 녹음 중 표시로 남지 않게 두고 다시 누르라고 알린다
      if (!ok) { s.dead = true; micBtn(false); vmsg(V.active() ? "잠시 뒤에 다시 눌러 주세요" : "음성 입력을 쓸 수 없어요", true); return; }
      vs = s;
      clearInterval(timer);
      micBtn(true);
      vmsg("");
      paintTime();
      timer = setInterval(paintTime, 500);
    }
    // 첨삭 탭으로 넘겨 평가받는다. 첨삭 탭이 sessionStorage cq.iv 를 읽어 "모의 면접" 폴더에 새 대화를 만든다
    function evalAns() {
      var ta = document.getElementById("d-ans"), it = queue[pos];
      if (!ta || !it) return;
      if (vs) { vs.after = evalAns; V.stop(); return; }
      var a = ta.value.trim();
      if (!a) return;
      var o = { type: it.type || "", question: it.q || "", answer: a, secs: said.secs, chars: said.secs ? said.chars : ivChars(a), source: "drill" };
      try { sessionStorage.setItem(PRE + "cq.iv", JSON.stringify(o)); } catch (e) {}
      location.href = "chat.html#iv";
    }
    function next() {
      pos++;
      if (pos >= queue.length) build();
      draw();
    }
    function restart() { view = "card"; paintTop(); fillScope(); build(); draw(); }
    function mark(s) {
      var it = queue[pos], m = marks = store(KEY);
      m[it.key] = m[it.key] || {};
      m[it.key].s = s; m[it.key].t = new Date().toISOString().slice(0, 10);
      keep(KEY, m);
      decorate();
      if (ds.weak && s === 2) { queue.splice(pos, 1); pos--; }
      next();
    }

    // ---------- 기록(모의 면접 평가) ----------
    function setView(v) {
      if (v === "card") return restart();
      quiet();
      clearInterval(timer);
      view = "rec";
      recMax = 20;
      paintTop();
      drawRec();
      if (window.CQ && CQ.signedIn()) CQ.load().catch(function () {});
    }
    function lockHtml() {
      return '<form class="lock-card iv-lock" id="d-lock" autocomplete="on"><h3>🔒 잠금 풀기</h3>' +
        '<input class="sr" type="text" name="username" autocomplete="username" value="첨삭" tabindex="-1" aria-hidden="true">' +
        '<input class="lock-in" type="password" name="password" id="d-lock-pw" autocomplete="current-password" inputmode="numeric" placeholder="비밀번호" aria-label="비밀번호" required>' +
        '<button class="btn" type="submit">들어가기</button><p class="lock-msg" role="alert"></p></form>';
    }
    function recItem(x) {
      var p = x.cpm ? ivPace(x.cpm) : null;
      function ul(a) { return "<ul>" + a.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>"; }
      return '<li class="iv-item"><div class="iv-head"><span class="iv-date">' + ivDate(x.at) + '</span><span class="tag">' + esc(x.type) + "</span>" + (x.score ? ivStars(x.score) : "") + "</div>" +
        '<p class="iv-q">' + esc(x.question) + "</p>" +
        (x.secs || x.cpm ? '<p class="iv-meta">' + (x.secs ? "<span>시간 <b>" + ivClock(x.secs) + "</b></span>" : "") +
          (p ? '<span>말 빠르기 <b class="iv-pace ' + p[1] + '">' + x.cpm + "자/분 " + p[0] + "</b></span>" : "") + "</p>" : "") +
        (x.good.length || x.fix.length ? '<div class="iv-gf">' + (x.good.length ? '<div class="good"><b>잘한 점</b>' + ul(x.good) + "</div>" : "") +
          (x.fix.length ? '<div class="fix"><b>고칠 점</b>' + ul(x.fix) + "</div>" : "") + "</div>" : "") +
        '<div class="iv-acts">' + (x.answer ? '<button type="button" class="chip" data-act="ans" aria-expanded="false">내 답변</button>' : "") +
        (x.conv ? '<a class="chip" href="chat.html#c-' + x.conv + '">대화 보기</a>' : "") +
        '<button type="button" class="chip" data-act="again" data-id="' + esc(x.id) + '">다시 연습</button></div>' +
        (x.answer ? '<p class="iv-ans" hidden>' + esc(x.answer) + "</p>" : "") + "</li>";
    }
    function drawRec() {
      if (view !== "rec" || !recBox) return;
      var Q = window.CQ;
      if (!Q) { recBox.innerHTML = '<p class="empty">불러오지 못했어요</p>'; return; }
      if (!Q.signedIn()) {
        if (!document.getElementById("d-lock")) recBox.innerHTML = lockHtml();
        return;
      }
      var bag = Q.get("iv") || {};
      recAll = Object.keys(bag).map(function (id) { return ivItem(id, bag[id]); }).filter(Boolean)
        .sort(function (a, b) { return b.t - a.t || (a.id < b.id ? 1 : -1); });
      if (!recAll.length) { recBox.innerHTML = '<p class="empty">기록이 없어요</p>'; return; }
      // 유형별 평균 점수
      var by = {}, sum = 0, n = 0;
      recAll.forEach(function (x) {
        if (!x.score) return;
        sum += x.score; n++;
        var t = by[x.type] || (by[x.type] = { s: 0, n: 0 });
        t.s += x.score; t.n++;
      });
      var types = Object.keys(by).sort(function (a, b) {
        var i = IV_ORDER.indexOf(a), j = IV_ORDER.indexOf(b);
        return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b);
      });
      function avg(s, k) { return (Math.round(s / k * 10) / 10).toFixed(1); }
      // 질문마다 가장 최근 점수로 보고 낮은 세 개
      var seen = {}, low = [];
      recAll.forEach(function (x) { if (!seen[x.question]) { seen[x.question] = 1; if (x.score && x.score < 5) low.push(x); } });
      low.sort(function (a, b) { return a.score - b.score || b.t - a.t; });
      low = low.slice(0, 3);
      recBox.innerHTML = '<dl class="iv-stats"><div><dt>전체</dt><dd>' + recAll.length + "<small>회</small></dd>" + (n ? '<dd class="iv-sub">평균 ' + avg(sum, n) + "</dd>" : "") + "</div>" +
        types.map(function (t) { return "<div><dt>" + esc(t) + "</dt><dd>" + avg(by[t].s, by[t].n) + '<small>점</small></dd><dd class="iv-sub">' + by[t].n + "회</dd></div>"; }).join("") + "</dl>" +
        (low.length ? '<section class="iv-low"><h3>점수 낮은 질문</h3><ul>' + low.map(function (x) {
          return "<li>" + ivStars(x.score) + '<span class="iv-lq">' + esc(x.question) + '</span><button type="button" class="chip" data-act="again" data-id="' + esc(x.id) + '">다시 연습</button></li>';
        }).join("") + "</ul></section>" : "") +
        '<ul class="iv-list">' + recAll.slice(0, recMax).map(recItem).join("") + "</ul>" +
        (recAll.length > recMax ? '<button type="button" class="chip iv-more" data-act="more">더 보기 ' + (recAll.length - recMax) + "</button>" : "");
    }
    // 기록의 질문을 연습 카드 맨 앞에 놓는다. 연습 목록에 없는 질문이면 그 질문으로 카드를 하나 만든다
    function again(id) {
      var x = recAll.filter(function (r) { return r.id === id; })[0];
      if (!x) return;
      var it = decks.ask.filter(function (d) { return d.q === x.question; })[0];
      if (!it) {
        it = { key: "x:" + x.question.slice(0, 200), grp: x.type, q: x.question, type: x.type === "기타" ? "" : x.type, front: esc(x.question), el: null,
          back: x.fix.length ? '<dl class="qa"><dt>고칠 점</dt><dd><ul>' + x.fix.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></dd></dl>" : "" };
      }
      ds.deck = "ask"; ds.scope = "";
      view = "card";
      paintTop(); fillScope(); build();
      queue = [it].concat(queue.filter(function (q) { return q !== it; }));
      pos = 0;
      draw();
      sec.scrollIntoView({ block: "start" });
    }
    if (window.CQ) {
      CQ.on(function (type, name) {
        if (view !== "rec" || !open) return;
        if (type === "change" && name !== "iv") return;
        if (type === "error") return;
        drawRec();
      });
    }
    if (recBox) {
      recBox.addEventListener("submit", function (e) {
        var f = e.target.closest("#d-lock");
        if (!f) return;
        e.preventDefault();
        var pw = f.querySelector("#d-lock-pw"), b = f.querySelector("button"), msg = f.querySelector(".lock-msg");
        if (!pw.value) return;
        b.disabled = true;
        msg.textContent = "";
        CQ.login(pw.value).then(function () {
          pw.value = "";
          drawRec();
        }, function (err) {
          msg.textContent = err && err.message || "문제가 생겼어요";
        }).then(function () { b.disabled = false; });
      });
    }

    sec.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.drill) { ds.deck = b.dataset.drill; ds.scope = ""; restart(); }
      else if (b.dataset.dview) setView(view === "rec" ? "card" : "rec");
      else if (b.dataset.dopt) { ds[b.dataset.dopt] = !ds[b.dataset.dopt]; restart(); }
      else if (b.dataset.act === "show") { var back = document.getElementById("d-back"); back.hidden = !back.hidden; }
      else if (b.dataset.act === "weak") mark(1);
      else if (b.dataset.act === "ok") mark(2);
      else if (b.dataset.act === "skip") next();
      else if (b.dataset.act === "mic") talk();
      else if (b.dataset.act === "eval") evalAns();
      else if (b.dataset.act === "again") again(b.dataset.id);
      else if (b.dataset.act === "more") { recMax += 20; drawRec(); }
      else if (b.dataset.act === "ans") {
        var p = b.closest(".iv-item").querySelector(".iv-ans"), on = p.hidden;
        p.hidden = !on;
        b.classList.toggle("on", on);
        b.setAttribute("aria-expanded", on);
      }
      else if (b.dataset.act === "clear") {
        var m = store(KEY);
        pool().forEach(function (it) { delete m[it.key]; });
        keep(KEY, m); marks = m;
        decorate(); build(); draw();
      }
    });
    scope.addEventListener("change", function () { ds.scope = scope.value; restart(); });
    card.addEventListener("input", function (e) {
      if (e.target.id !== "d-ans") return;
      // 받아 적는 중에 손으로 고치면, 고친 글 뒤에 이어서 받아 적는다
      if (vs) {
        var v = e.target.value, mid = vs.mid.replace(/^\s+/, ""), i = mid ? v.lastIndexOf(mid) : -1;
        vs.base = i >= 0 ? (v.slice(0, i) + v.slice(i + mid.length)).replace(/\s+$/, "") : v;
        vs.off = vs.fin.length;
        vs.mid = "";
      }
      saveAns(e.target.value);
    });
    // Tab 으로 단추에 옮겨 갔는지(그때 누르는 Space 는 그 단추를 누르는 것으로 둔다)
    var tabbed = false;
    document.addEventListener("pointerdown", function () { tabbed = false; }, true);
    document.addEventListener("keydown", function (e) { if (e.key === "Tab") tabbed = true; }, true);
    document.addEventListener("keydown", function (e) {
      if (!open || view !== "card" || /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || !queue.length) return;
      // 사용법, 영상 창이나 목차 판이 떠 있을 때는 그대로 둔다
      var root = document.documentElement, btn = /^(BUTTON|A|SUMMARY)$/.test(e.target.tagName);
      if (root.classList.contains("help-open") || root.classList.contains("toc-open")) return;
      if (e.key === " " && btn && tabbed) return;
      var act = { " ": "show", "1": "weak", "2": "ok", "ArrowRight": "skip" }[e.key];
      if (!act) return;
      e.preventDefault();
      if (btn) e.target.blur();   // 마우스로 누른 단추에 남은 초점 때문에 Space 가 그 단추를 한 번 더 누르지 않게
      card.querySelector('[data-act="' + act + '"]').click();
    });
    decorate();
    return {
      // rec: 기록 화면. 이미 열려 있던 화면이면 카드를 다시 섞지 않는다
      show: function (on, rec) {
        var was = open;
        open = on;
        sec.hidden = !on;
        if (!on) { if (was) { quiet(); clearInterval(timer); decorate(); } return; }
        if (rec) { if (!was || view !== "rec") setView("rec"); }
        else if (!was || view === "rec") restart();
      }
    };
  }

  // 식약처 소식
  function initNews() {
    getJSON("news.json").then(function (d) {
      var state = { kind: "", q: "" }, box = document.getElementById("news"), count = document.getElementById("count"), t0 = todayKST();
      function render() {
        var q = state.q.trim().toLowerCase();
        var items = d.items.filter(function (x) { return (!state.kind || x.kind === state.kind) && (!q || (x.title + " " + x.dept).toLowerCase().indexOf(q) >= 0); });
        count.textContent = items.length + "건";
        box.innerHTML = items.length ? '<ul class="posts">' + items.map(function (x) {
          return '<li class="post"><div class="post-main"><a class="post-title" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + "</a>" +
            '<p class="post-meta"><span class="tag' + (x.kind === "고시 제·개정" ? " qa" : x.kind === "입법·행정예고" ? " qc" : "") + '">' + esc(x.kind.replace("고시 제·개정", "고시 제정과 개정").replace("입법·행정예고", "입법예고와 행정예고")) + "</span>" + (x.dept ? "<span>" + esc(x.dept) + "</span>" : "") + "</p></div>" +
            '<div class="post-side">' + (t0 - dayOf(x.date) <= 7 * DAY ? '<span class="post-dd soon">새 글</span>' : "") + '<span class="post-dl">' + esc(x.date.replace(/-/g, ".")) + "</span></div></li>";
        }).join("") + "</ul>" : '<p class="empty">해당하는 글이 없어요</p>';
      }
      var kinds = document.querySelectorAll("[data-kind]");
      kinds.forEach(function (b) {
        b.addEventListener("click", function () {
          state.kind = b.dataset.kind;
          kinds.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
          render();
        });
      });
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
      state.q = document.getElementById("f-q").value;
      render();
    }).catch(function () { failed("news", "소식을"); });
  }

  // 회사 소식: 업계지와 DART 공시에서 실적, 공장과 투자, CGMP와 인증, 회수와 처분, 대표와 임원 인사, 채용만 모은 것
  var CO_CAT = SITE.coCat || { "실적": "qa", "공장과 투자": "qc", "회수와 처분": "warn" };
  function coNewsRows(items, withCompany) {
    var t0 = todayKST();
    return '<ul class="posts">' + items.map(function (x) {
      return '<li class="post"><div class="post-main">' + (withCompany ? '<p class="post-co"><a href="company.html?id=' + encodeURIComponent(x.id) + '">' + esc(x.co) + "</a></p>" : "") +
        '<a class="post-title" href="' + esc(x.u) + '" target="_blank" rel="noopener">' + esc(x.t) + "</a>" +
        '<p class="post-meta"><span class="tag' + (CO_CAT[x.c] ? " " + CO_CAT[x.c] : "") + '">' + esc(x.c) + '</span><span class="src">' + esc(x.s) + "</span></p></div>" +
        '<div class="post-side">' + (t0 - dayOf(x.d) <= 3 * DAY ? '<span class="post-dd soon">새 글</span>' : "") + '<span class="post-dl">' + esc(x.d.replace(/-/g, ".")) + "</span></div></li>";
    }).join("") + "</ul>";
  }
  function initCoNews() {
    Promise.all([getJSON("company_news.json"), getCompanies()]).then(function (r) {
      var names = {}, n = {}, box = document.getElementById("news"), count = document.getElementById("count"), more = document.getElementById("more");
      r[1].forEach(function (c) { names[c.id] = c.name; });
      var all = r[0].items.filter(function (x) { return names[x.id]; });
      all.forEach(function (x) { x.co = names[x.id]; n[x.id] = (n[x.id] || 0) + 1; });
      var sel = document.getElementById("f-co"), state = { cat: "", co: new URLSearchParams(location.search).get("co") || "", q: "" }, limit = 60;
      sel.innerHTML = '<option value="">전체 회사</option>' + Object.keys(n).sort(function (a, b) { return names[a].localeCompare(names[b], "ko"); }).map(function (id) {
        return '<option value="' + esc(id) + '">' + esc(names[id]) + " " + n[id] + "건</option>";
      }).join("");
      if (!n[state.co]) state.co = "";
      sel.value = state.co;
      function render() {
        var q = state.q.trim().toLowerCase();
        var items = all.filter(function (x) { return (!state.cat || x.c === state.cat) && (!state.co || x.id === state.co) && (!q || (x.co + " " + x.t).toLowerCase().indexOf(q) >= 0); });
        count.textContent = items.length + "건";
        sel.classList.toggle("set", !!state.co);
        box.innerHTML = items.length ? coNewsRows(items.slice(0, limit), true) : '<p class="empty">해당하는 소식이 없어요</p>';
        more.hidden = items.length <= limit;
      }
      var cats = document.querySelectorAll("[data-cat]");
      cats.forEach(function (b) {
        b.addEventListener("click", function () {
          state.cat = b.dataset.cat; limit = 60;
          cats.forEach(function (x) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
          render();
        });
      });
      sel.addEventListener("change", function () { state.co = sel.value; limit = 60; history.replaceState(null, "", state.co ? "?co=" + encodeURIComponent(state.co) : location.pathname); render(); });
      document.getElementById("f-q").addEventListener("input", function (e) { state.q = e.target.value; limit = 60; render(); });
      more.addEventListener("click", function () { limit += 60; render(); });
      render();
    }).catch(function () { failed("news", "소식을"); });
  }

  // 자기소개서: 문항 유형과 유형별 작성 팁
  // ask: 이 유형에서 면접관이 보는 것. pairs: 작성 포인트([현업자 관점, 지원자 관점] 짝, 공통). byKind: 회사 유형별 작성 포인트(회사마다 달라지는 문항만)
  // find: 소재 찾기. bad: 감점 포인트. follow: 면접 꼬리 질문
  var ESSAY_TYPES = SITE.essayTypes || [
    { key: "motive", label: "지원 동기", re: /지원\s*(동기|이유|계기)|지원한\s*(동기|이유)|지원하게 된|왜\s.*(지원|선택)|선택하는 기준|입사.{0,6}(동기|이유)/,
      ask: "왜 품질 직무인지, 왜 이 회사 품질인지 두 가지. 이 회사 공장과 제품을 알고 지원했는지",
      pairs: [["품질을 검사로만 아는지, 기준을 정하고 지키게 하는 일로 아는지 봐요", "첫 문단에 직무 이유와 회사 이유를 함께. 품질을 검사가 아니라 기준을 정하고 지키게 하는 일로 이해했다는 것이 드러나게"],
        ["우리 공장과 제품을 알고 왔는지, 어느 회사에 내도 되는 글인지 바로 보여요", "회사 이유는 그 회사에만 있는 사실 하나에서: 공장과 품목, 해외 인증(FDA OTC, 할랄), 수출국, 공고의 담당업무 문구, 최근 증설"],
        ["회사 형태마다 품질팀이 매일 하는 일이 달라요", "ODM이면 고객사 Spec과 고객사 Audit, 다품종 출하를 근거로. 브랜드사면 책임판매업자의 품질 책임과 제조소 관리, 출시 전 품질 검토를 근거로. 원료사는 COA와 시험 성적, 용기사는 수입검사와 외관 불량을 근거로"],
        ["입사하면 무엇부터 맡게 되는지 아는 사람이 빨리 적응해요", "마지막 문장은 입사 후 처음 맡을 업무 이름으로"]],
      byKind: {"브랜드사": [["직접 만들지 않아도 시장에 나간 제품의 품질 책임은 브랜드사에 있어요", "책임판매업자의 품질 책임(제조업자 관리, 출하 판단, 회수)을 알고 지원했다는 문장 하나"], ["좋아하는 브랜드라는 말은 이 자리에서 힘이 약해요", "그 브랜드 제품의 전성분, 표시사항, 사용기한, 용기를 직접 살펴본 사실로"], ["위탁 제조가 많아 제조소와 기준을 맞추는 일이 커요", "외부와 기준을 맞춰 본 경험(공동 실험, 협력 과제)이 있으면 동기의 근거로"]], "ODM": [["고객사마다 다른 기준을 한 공장에서 동시에 맞추는 곳이에요", "다품종, 고객사 Spec, 고객사 Audit을 알고 지원했다는 근거 하나"], ["자기 브랜드가 없어서 제품을 좋아한다는 이유는 통하지 않아요", "회사 이름보다 공장, 생산 품목, CGMP 적합 여부, 주요 수출국 같은 사실로"], ["출하 일정이 빠듯해서 기준과 속도를 함께 지킬 사람을 찾아요", "정해진 기한 안에 기준을 지켜 끝낸 경험을 동기와 연결"]], "원료": [["완제품이 아니라 원료의 규격과 시험이 일의 중심이에요", "원료 규격, COA, 시험법에 관심이 생긴 계기로"], ["고객이 화장품 회사라 시험 성적서가 곧 신뢰예요", "성적서를 실제 값과 대조하거나 기록을 정리해 본 경험을 근거로"], ["화학, 분석 전공이 그대로 쓰이는 자리예요", "직접 해 본 분석 실험을 이 회사 원료 품목과 이어서"]], "용기": [["화장품보다 부자재 제조 품질에 가까운 일이에요", "외관, 치수, 기능 검사가 품질의 중심이라는 걸 알고 지원했다는 문장"], ["용기 불량 하나가 고객사 충전 라인을 멈출 수 있어요", "작은 불량을 끝까지 찾아본 경험이나 측정 경험을 근거로"], ["사출, 블로우, 인쇄 같은 공정을 아는 사람이 빨리 적응해요", "공장 견학, 실습, 공정 공부에서 본 것을 구체적으로"]]},
      find: ["실험에서 기준값과 다른 결과를 받고 다시 확인한 과정", "제품의 전성분, 표시사항, 사용기한을 직접 비교해 본 경험",
        "공장 견학, 현장실습, 박람회에서 본 충전, 포장 공정", "용기 불량이나 변질을 소비자로 겪고 원인을 찾아본 일"],
      bad: ["화장품을 좋아해서, 오래 써 와서 같은 애용 경험뿐인 동기", "글로벌 1위, K-뷰티 선도처럼 홈페이지 문구를 옮긴 이유",
        "직무 이유 없이 회사 칭찬만, 또는 회사 이유 없이 직무 설명만", "연구원이나 마케터 지원서에 그대로 써도 되는 동기"],
      follow: ["우리 공장 품목 중 품질 관리가 가장 까다로운 것은 무엇이라고 보나요?", "QC와 QA의 차이를 우리 회사 업무로 설명해 보세요", "다른 회사도 지원했나요? 우리가 1순위인 이유는?"] },
    { key: "job", label: "직무 역량", re: /직무|역량|전문성|강점|경쟁력|준비|차별/,
      ask: "공고의 담당업무를 해낼 준비가 됐는지. 지식보다 기준을 지키고 기록하는 습관을 장면으로",
      pairs: [["공고에 적은 업무를 실제로 해낼 수 있을지 봐요", "공고의 담당업무, 자격요건 단어(입고검사, 공정검사, 시험성적서, SOP, 기준일탈)를 그대로 가져와 경험과 하나씩 짝짓기"],
        ["꼼꼼하다는 말보다 기준을 지키고 기록을 남긴 장면을 믿어요", "역량 하나에 장면 하나. 시료 수, 반복 횟수, 허용 오차, 기간 같은 숫자로"],
        ["신입에게 현업 경험은 기대하지 않아요. 손으로 해 본 시험이 있는지 봐요", "지식은 설명 대신 써 본 경험으로: 미생물 한도시험, pH, 점도, 비중 측정, HPLC 함량 분석, 기준서 읽기"],
        ["QC는 시험 결과의 정확도, QA는 문서와 판단을 맡아요", "QC 지원이면 시험 정확도와 재현성, QA 지원이면 문서, 일탈 처리, 협력사 관리로 강조점을 나눔"]],
      byKind: {"브랜드사": [["실험보다 판단과 문서 검토가 많은 자리예요", "기준서, 시험 성적서를 읽고 판단해 본 경험을 앞에"], ["제조소에서 온 자료를 그대로 믿지 않는 습관이 중요해요", "남의 자료를 기준과 대조해 틀린 곳을 찾은 장면"], ["표시사항, 안전성 정보처럼 규정을 읽는 힘이 필요해요", "화장품법이나 표시 기준을 직접 찾아 확인해 본 경험이 있으면 구체적으로"]], "ODM": [["입고, 공정, 완제품 검사를 빠르고 정확하게 돌리는 게 기본이에요", "시료 수, 반복 측정, 허용 오차 같은 숫자로 시험 경험을"], ["고객사마다 기준이 달라 기준서를 꼼꼼히 읽는 사람이 필요해요", "여러 기준이나 매뉴얼을 비교해 맞춰 본 장면"], ["일탈이 나면 원인 조사와 기록이 바로 따라와요", "실험값이 기준을 벗어났을 때 다시 확인한 순서"]], "원료": [["기기분석 실력이 바로 쓰여요", "HPLC, GC, 적정처럼 직접 해 본 분석만 구체적으로"], ["로트마다 조금씩 달라지는 값을 관리하는 일이 많아요", "반복 측정에서 편차를 줄이거나 원인을 찾은 경험"], ["시험법 검증, 규격 설정이라는 말이 낯설지 않은 사람이 좋아요", "시험 조건을 바꿔 결과를 비교해 본 경험이 있으면 그 과정으로"]], "용기": [["눈으로 하는 외관 검사와 치수 측정이 많아요", "캘리퍼스, 현미경처럼 측정 도구를 써 본 경험과 정확도"], ["샘플링 기준(AQL)으로 합격과 불합격을 가려요", "통계나 샘플링을 공부하거나 써 본 경험이 있으면 짧게"], ["누액, 펌프 토출량 같은 기능 시험도 해요", "직접 해 본 기능 확인이나 반복 테스트를 장면으로"]]},
      find: ["분석화학, 기기분석 실험의 검량선 작성과 반복 측정", "미생물 실험의 배지 조제, 무균 조작, 집락 계수",
        "실험노트, 시약 관리대장, 장비 사용일지처럼 남긴 기록", "맞춤형화장품조제관리사, 화학분석기사, 품질경영기사 공부에서 실제로 써 본 내용"],
      bad: ["꼼꼼함, 책임감 같은 성격 단어만 있고 장면이 없는 답", "수강 과목과 자격증 나열", "공고에 없는 역량(트렌드 감각, 마케팅)을 앞세운 답"],
      follow: ["pH 미터 교정은 어떻게 하나요? 교정이 안 맞으면?", "실험 결과가 이론값과 다를 때 무엇부터 확인했나요?", "기록을 잘못 적으면 어떻게 고치나요?"] },
    { key: "vision", label: "입사 후 포부", re: /포부|입사\s*후|비전|커리어|\d+\s*년\s*(후|뒤)|이루고\s*싶|목표.{0,12}(직무|회사|입사)|계획/,
      ask: "회사 품질 업무의 구조를 알고 단계마다 무엇을 맡을지 그릴 수 있는지",
      pairs: [["품질 업무가 어떤 순서로 넓어지는지 아는지 봐요", "1~2년 차, 3~5년 차로 나눠 업무 이름으로: 입고검사와 시험법 숙달, 다음에 기준서 개정, 일탈 조사, 협력사 Audit"],
        ["회사가 앞으로 하려는 일을 알면 함께 일할 사람으로 보여요", "회사의 실제 계획에 맞춤: 신공장 가동, 해외 인증 추가, 수출국 확대, 새 품목"],
        ["전문가가 되겠다는 다짐은 흔해서 기억에 남지 않아요", "익히는 방법을 구체적으로: 사내 교육, 맞춤형화장품조제관리사, 품질경영기사, ISO 22716 내부심사원 교육"],
        ["품질팀은 결국 지표로 평가받아요", "끝은 회사 품질 지표와 연결: 클레임 감소, 부적합률, Audit 지적 건수"]],
      byKind: {"브랜드사": [["처음엔 서류 검토와 시험, 그다음 제조소 관리와 출시 품질 검토로 넓어져요", "1~2년 차 기준과 서류 검토 익히기, 3~5년 차 제조소 Audit과 출시 전 품질 검토처럼 업무 이름으로"], ["결국 클레임과 회수를 줄이는 게 성과예요", "끝은 소비자 클레임, 회수 같은 지표와 연결"], ["수출 브랜드라면 해외 규제 대응이 점점 커져요", "회사 수출국이 있으면 그 나라 규제(MoCRA, CPNP 등) 공부 계획으로"]], "ODM": [["검사에서 시작해 일탈 조사, 고객사 Audit 대응으로 넓어져요", "1~2년 차 입고·공정 검사 숙달, 3~5년 차 일탈 조사와 고객사 Audit 대응처럼"], ["새 공장, 새 고객사, 새 품목이 계속 생기는 곳이에요", "회사의 증설, 수출 같은 실제 계획에 맞춰"], ["고객사 클레임과 Audit 지적 건수가 그대로 성적표예요", "끝은 고객사 클레임, Audit 지적 건수 같은 숫자와 연결"]], "원료": [["분석 숙달 다음은 시험법과 규격 관리예요", "1~2년 차 분석 숙달, 3~5년 차 시험법 검증과 규격 개정처럼"], ["해외 고객사의 서류 요청이 갈수록 늘어요", "수출 원료라면 규제 서류(성분 정보, 증명서) 대응 계획으로"], ["편차를 줄여 고객사 신뢰를 얻는 게 성과예요", "끝은 로트 편차, 고객 문의 감소 같은 지표와 연결"]], "용기": [["검사 다음은 불량 원인 분석과 협력사 관리예요", "1~2년 차 검사 기준 숙달, 3~5년 차 불량 분석과 협력사 관리처럼"], ["새 용기를 개발할 때 품질 기준을 같이 잡아요", "신제품 검토에 참여하는 단계까지 그려도 좋아요"], ["불량률과 고객사 클레임이 성과예요", "끝은 불량률, 클레임 건수 같은 숫자와 연결"]]},
      find: ["한 가지를 오래 익혀 남을 가르칠 수준이 된 경험", "배운 것을 매뉴얼, 정리 노트로 만들어 나눈 경험", "목표를 기간별로 나눠 지킨 경험"],
      bad: ["최고의 품질 전문가가 되겠다처럼 업무 이름이 없는 포부", "몇 년 뒤 연구, 마케팅으로 옮기고 싶다는 뜻이 읽히는 포부", "회사 상황과 상관없는 개인 계획(유학, MBA)"],
      follow: ["입사 첫 달에 무엇부터 익히겠습니까?", "QA와 QC 중 원하지 않는 쪽으로 배치되면?"] },
    { key: "team", label: "협업, 갈등", re: /갈등|협업|협력|팀워크|팀\s*(프로젝트|활동|과제|단위|원)|공동|소통|설득|의견\s*(차이|충돌|대립|조율)|조직\s*(생활|내|에서)|구성원|타인과|함께\s*(일|한|했|하여|해서)/,
      ask: "기준을 지키면서 다른 부서와 일을 풀어 가는지. 품질은 생산, 연구, 영업과 매일 부딪치는 자리",
      pairs: [["품질은 생산, 연구, 영업과 매일 부딪치는 자리라 그 안에서 어떻게 움직였는지 봐요", "상황, 내 역할, 행동, 결과 순서. 행동을 가장 길게"],
        ["현장에서 흔한 갈등은 출하 일정과 기준이 부딪칠 때예요", "일정과 기준이 부딪친 장면이면 출하 일정과 부적합 판정의 갈등과 같은 구조로"],
        ["목소리 큰 쪽이 아니라 근거로 설득하는 사람을 원해요", "상대를 탓하지 않고 데이터, 규정, 기록으로 합의한 과정"],
        ["같은 일이 다시 생기지 않게 했는지가 중요해요", "결과는 숫자나 그 뒤 달라진 방식(공용 양식, 점검표)으로"]],
      byKind: {"브랜드사": [["마케팅, 연구, 제조소 사이에서 기준을 지키는 일이 잦아요", "출시 일정과 기준이 부딪친 것과 같은 구조의 장면"], ["외부 제조소와는 말보다 자료로 합의해요", "데이터와 기록으로 상대를 설득한 과정"], ["다른 부서 사정을 이해하는 사람이 오래 버텨요", "상대 입장을 듣고 기준 안에서 방법을 찾은 결과"]], "ODM": [["생산, 영업, 고객사 사이에서 출하를 판단해야 해요", "일정 압박 속에서 기준을 지킨 장면"], ["현장 인원, 교대 근무자와 손발을 맞추는 일이 많아요", "다양한 사람과 역할을 나눠 끝까지 해낸 경험"], ["같은 문제가 반복되지 않게 바꿨는지가 중요해요", "결과로 바뀐 양식이나 점검표"]], "원료": [["연구, 생산, 영업이 가져오는 고객 요청을 함께 맞춰요", "요청이 엇갈릴 때 기준과 자료로 정리한 장면"], ["분석 결과를 다른 부서가 알아듣게 설명해야 해요", "전문 내용을 쉽게 풀어 합의한 경험"], ["다음 사람이 쓸 수 있게 남겨 두는 습관이 쌓여요", "공유 양식이나 문서로 남긴 결과"]], "용기": [["생산 현장, 금형, 고객사와 불량을 두고 자주 마주해요", "불량 원인을 두고 의견이 갈린 장면과 근거로 푼 과정"], ["현장 작업자와 말이 통하는 게 큰 힘이에요", "현장에서 직접 확인하며 함께 해결한 경험"], ["같은 불량이 다시 안 나게 했는지가 결론이에요", "점검표, 기준 사진처럼 남긴 장치"]]},
      find: ["팀 실험에서 측정 방법을 통일하자고 제안한 경험", "조별 과제에서 마감과 완성도가 부딪힌 경험", "아르바이트에서 매뉴얼과 손님 요구가 부딪힌 경험"],
      bad: ["갈등이 없었다, 내가 양보했다로 끝나는 답", "상대가 틀렸다는 이야기", "기준을 낮춰 해결한 이야기"],
      follow: ["생산팀장이 판정을 바꿔 달라고 하면?", "선배와 시험 방법이 다르면 어떻게 하나요?"] },
    { key: "goal", label: "도전, 목표 달성", re: /도전|목표|성취|끝까지|완수|열정|몰입|최선|주도/,
      ask: "목표를 계획하고 중간에 점검하며 끝까지 가는 방식. 품질 개선 과제와 같은 구조",
      pairs: [["품질 개선 과제도 계획을 세우고 중간에 점검하며 끝내는 일이에요", "목표가 어려웠던 이유 한 줄, 계획과 점검 방법(체크리스트, 주간 기록)을 길게"],
        ["계획대로만 된 이야기보다 중간에 바로잡은 판단을 봐요", "중간에 계획을 고친 지점과 그 근거"],
        ["결과를 숫자로 말하는 습관이 있는지 봐요", "결과는 숫자로, 배운 점은 품질 업무 방식과 연결"]],
      find: ["졸업 연구에서 재현성을 얻으려고 조건을 바꿔 반복한 경험", "기간을 정해 자격증을 준비한 경험", "처음 해 보는 일을 매뉴얼부터 익혀 끝낸 경험"],
      bad: ["열정, 끈기 같은 태도만 있고 방법이 없는 답", "결과 없이 노력만 있는 이야기"],
      follow: ["목표를 못 이뤘다면 무엇을 바꾸겠나요?"] },
    { key: "solve", label: "문제 해결, 실패", re: /문제|실패|어려움|위기|극복|역경|실수|한계|좌절/,
      ask: "원인을 증거로 좁히고 다시 생기지 않게 막는지. 품질의 일탈 조사, CAPA와 같은 흐름",
      pairs: [["일탈 조사, CAPA와 같은 흐름으로 생각하는지 봐요", "현상, 원인 조사, 조치, 재발 방지 순서"],
        ["짐작이 아니라 증거로 원인을 좁혔는지가 핵심이에요", "원인을 하나씩 지운 근거(기록 확인, 조건 비교, 재현 실험)"],
        ["실수를 남 탓으로 돌리지 않는지 봐요", "실패는 내 판단에서 나온 것, 업무에 치명적이지 않은 것"],
        ["더 조심하겠다는 다짐은 재발 방지로 보지 않아요", "재발 방지는 장치로: 기록 양식, 이중 확인, 점검표"]],
      byKind: {"브랜드사": [["직접 만들지 않은 제품의 문제도 원인을 끝까지 확인해야 해요", "직접 하지 않은 일의 원인을 자료로 좁혀 간 과정"], ["소비자 클레임은 원인과 재발 방지를 한 묶음으로 다뤄요", "현상, 원인, 조치, 재발 방지 순서"], ["더 조심하겠다는 다짐은 재발 방지로 치지 않아요", "재발 방지는 장치로: 기록 양식, 이중 확인, 점검표"]], "ODM": [["일탈 조사, CAPA 흐름이 매일 쓰는 사고방식이에요", "현상, 원인 조사, 조치, 재발 방지 순서"], ["여러 품목이 한 라인을 지나 원인이 복잡해요", "조건을 하나씩 비교해 원인을 좁힌 근거"], ["고객사에 보고할 수 있게 정리하는 힘이 필요해요", "결과를 남이 읽을 수 있게 정리한 기록"]], "원료": [["결과 편차의 원인을 시험 조건까지 거슬러 찾는 일이에요", "시약, 기기, 조건을 하나씩 확인한 과정"], ["다시 해 보고 확인하는 습관이 신뢰를 만들어요", "재현 실험으로 확인한 근거"], ["재발 방지를 시험 절차로 남겨야 끝나요", "바꾼 절차나 점검 항목"]], "용기": [["불량이 공정, 금형, 원재료 중 어디서 왔는지 좁히는 게 핵심이에요", "원인을 하나씩 지운 근거(조건 비교, 재현)"], ["불량은 사진과 수치로 말해야 통해요", "측정값, 사진처럼 남긴 증거"], ["검사 기준이 바뀌어야 같은 불량이 안 나요", "바꾼 검사 기준이나 점검표"]]},
      find: ["실험 실패의 원인을 기록으로 찾은 경험", "시약, 장비 문제로 결과가 흔들린 경험", "아르바이트에서 재고, 유통기한 실수를 막는 방법을 만든 경험"],
      bad: ["운이 나빴다, 남 탓으로 끝나는 실패", "원인을 모른 채 다시 해서 성공한 이야기", "재발 방지 없이 반성으로 끝나는 답"],
      follow: ["근본 원인이라고 어떻게 확신했나요?", "같은 일이 생산 현장에서 일어나면 첫 조치는?"] },
    { key: "growth", label: "성장 과정, 가치관", re: /성장\s*과정|가치관|인생|영향|신념|좌우명|살아오|중요하게\s*생각/,
      ask: "지금의 일하는 방식이 어디서 왔는지. 원칙, 기록, 책임처럼 품질 직무와 닿는 가치",
      pairs: [["어린 시절 이야기보다 지금 일하는 방식이 어디서 왔는지 궁금해요", "연대기 대신 사건 하나"],
        ["원칙, 기록, 책임 같은 가치가 실제 행동으로 이어졌는지 봐요", "가치가 행동으로 드러난 장면과 그 가치를 지금도 지키는 습관"],
        ["직무와 이어지지 않으면 읽고 나서 남는 게 없어요", "품질 직무와 잇는 한 문장으로 마무리"]],
      find: ["기준을 지키느라 손해를 본 경험", "기록하는 습관이 생긴 계기", "어른에게 배운 원칙을 지킨 일"],
      bad: ["가족 소개로 분량을 채운 답", "품질 직무와 연결이 없는 가치"],
      follow: ["그 원칙이 흔들린 적은 없나요?"] },
    { key: "self", label: "성격 장단점", re: /장점|단점|장단점|성격|보완|약점/,
      ask: "장점이 업무에 쓰이는지, 단점을 알고 관리하는지",
      pairs: [["장점이 품질 업무에서 실제로 쓰이는지 봐요", "장점은 사례와 함께, 품질 업무 장면으로 연결"],
        ["단점이 있는지보다 알고 관리하는지가 중요해요", "단점은 업무에 치명적이지 않은 것과 고치는 방법, 지금의 상태"],
        ["현장은 바빠서 꼼꼼함과 속도를 함께 봐요", "꼼꼼함이 속도 문제로 이어질 때 우선순위를 정하는 방법"]],
      find: ["실수 없이 끝내려고 만든 확인 절차", "속도가 느리다는 지적을 받고 고친 경험"],
      bad: ["완벽주의처럼 장점으로 들리게 포장한 단점", "기준을 대충 넘기는 성격을 단점으로 쓴 답"],
      follow: ["단점 때문에 실제로 문제가 생긴 적은?"] },
    { key: "idea", label: "창의, 개선", re: /창의|새로운|혁신|개선|변화|아이디어|차별화|효율/,
      ask: "불편을 찾아 바꾸고 효과를 확인하는지. 기준서 개정, 개선 활동과 같은 구조",
      pairs: [["기준서 개정, 개선 활동처럼 불편을 찾아 바꾸고 효과를 확인하는지 봐요", "기존 방식의 불편, 바꾼 방법, 효과 순서. 효과는 시간, 오류 수 같은 숫자로"],
        ["거창한 혁신보다 작은 개선을 꾸준히 하는 사람이 현장에 맞아요", "작은 개선도 소재: 양식 정리, 실험 순서 변경, 엑셀 자동화"],
        ["나만 편해진 개선은 반쪽이에요. 모두가 쓰는 방식이 돼야 해요", "바꾼 방식을 다른 사람도 쓰게 만든 과정(공유, 문서화)"]],
      find: ["실험 준비 시간을 줄인 방법", "엑셀 함수나 매크로로 데이터 정리를 바꾼 경험", "점검표를 만들어 빠뜨림을 줄인 경험"],
      bad: ["실행과 효과 없이 아이디어만 있는 답", "절차를 임의로 줄인 것을 개선이라고 쓴 답"],
      follow: ["바꾼 방식이 다른 문제를 만들지는 않았나요?"] },
    { key: "industry", label: "회사, 산업 이해", re: /당사|브랜드|제품|산업|트렌드|시장|화장품|뷰티|소명|인재상|핵심\s*가치|이슈|고객/,
      ask: "화장품 품질을 둘러싼 규제와 이슈를 알고 회사에 대입할 수 있는지",
      pairs: [["트렌드보다 품질을 둘러싼 규제와 이슈를 아는지 봐요", "품질 쪽 이슈를 고름: 수출국 규제(미국 MoCRA, EU CPNP, 중국 NMPA), 회수 사례, 기능성, 자외선 차단 표시"],
        ["최근 소식을 챙겨 보는 습관이 글에서 드러나요", "근거는 소식 탭의 최근 고시와 회수 공표"],
        ["제품을 소비자가 아니라 품질 담당의 눈으로 보는지 봐요", "회사 제품은 전성분, 표시사항, 사용기한, 용기 재질처럼 품질의 눈으로"],
        ["이슈를 아는 것보다 우리 회사에 무슨 일이 생기는지 아는 게 중요해요", "이슈 설명에서 끝내지 않고 회사 QA가 할 일로 연결"]],
      byKind: {"브랜드사": [["표시광고, 안전성 정보, 회수 같은 책임판매업자 규정이 바로 일이에요", "식약처 회수 공표나 표시 기준 개정 중 하나를 골라 회사 제품에 대입"], ["수출 브랜드면 MoCRA, CPNP 같은 해외 규제가 실제 업무예요", "회사 수출국 규제 하나를 QA가 할 일로 연결"], ["제품을 품질 담당의 눈으로 봤는지가 글에서 드러나요", "회사 제품의 전성분, 사용기한, 용기 재질을 직접 본 사실"]], "ODM": [["고객사 다변화, 해외 고객사 Audit, 증설 같은 흐름이 매일 체감돼요", "공시나 기사에서 회사 증설, 수출 사실 하나를 골라"], ["CGMP와 고객사 기준이 함께 굴러가는 구조예요", "CGMP 적합업소 여부와 고객사 Spec 관리를 연결"], ["이슈 설명보다 우리 공장에 생길 일을 말해야 해요", "이슈를 공장 품질 업무 하나로 좁혀 마무리"]], "원료": [["사용 금지·제한 원료와 해외 성분 규제가 그대로 일이 돼요", "최근 원료 관련 고시나 해외 규제 하나를 회사 원료와 연결"], ["친환경, 지속 가능 원료 요구로 고객사 요청 서류가 늘었어요", "요청 서류가 늘어나는 흐름과 QA 일을 연결"], ["회사 주력 원료를 아는지가 첫 줄에서 갈려요", "회사 원료 품목 하나를 골라 품질 포인트로"]], "용기": [["친환경 소재, 재활용 표시 같은 포장 규제가 계속 바뀌어요", "포장재 재질, 재활용 관련 기준 하나를 회사 제품과 연결"], ["고객사의 요구가 곧 검사 기준이 돼요", "고객사 요구가 검사 기준으로 바뀌는 흐름을 이해한 문장"], ["회사 주력 용기를 아는지가 바로 드러나요", "회사 제품(펌프, 튜브, 콤팩트 등) 하나를 골라 품질 포인트로"]]},
      find: ["최근 회수, 판매중지 공표를 찾아 원인을 본 것", "같은 회사 제품 둘의 라벨과 전성분을 비교해 본 것", "해외 수출 제품의 표시사항 차이를 찾아본 것"],
      bad: ["시장 규모, 성장률 같은 마케팅 숫자뿐인 답", "회사와 연결 없이 이슈만 설명한 답"],
      follow: ["MoCRA 이후 미국 수출 제품 QA가 할 일은 무엇이 늘었나요?", "최근 화장품 회수 사례 하나를 말해 보세요"] },
    { key: "rule", label: "원칙, 윤리", re: /원칙|윤리|정직|규정|규칙|양심|신뢰|책임감/,
      ask: "손해를 보더라도 기준을 지키는지. 품질 직무의 핵심",
      pairs: [["손해를 보더라도 기준을 지키는지가 품질 직무의 핵심이에요", "손해를 감수하고 기준을 지킨 사례 하나"],
        ["현장에서 원칙이 가장 흔들리는 순간은 출하 일정 압박이에요", "출하 일정 압박 속 부적합 판정과 같은 구조로"],
        ["옳았다는 말보다 근거와 기록을 남겼는지 봐요", "그때 근거로 삼은 규정과 남긴 기록"]],
      byKind: {"브랜드사": [["출시 일정이 급해도 품질 판단을 지키는 게 이 자리의 무게예요", "일정이나 사람 압박 속에서 기준을 지킨 사례 하나"], ["표시, 광고 문구도 규정 안에 있어야 해요", "규정을 찾아보고 틀린 것을 바로잡은 경험이 있으면"], ["근거와 기록이 있어야 책임질 수 있어요", "그때 근거로 삼은 규정과 남긴 기록"]], "ODM": [["출하 일정 압박 속 부적합 판정이 가장 흔한 시험대예요", "출하 일정 압박 속 부적합 판정과 같은 구조로"], ["불리한 결과도 고객사에 사실대로 말해야 해요", "불리한 결과를 그대로 보고한 경험"], ["기록을 함부로 고치지 않는 게 기본이에요", "기록을 고칠 때 원칙을 지킨 장면"]], "원료": [["성적서는 고객사가 그대로 믿는 문서예요", "측정값을 있는 그대로 기록하고 보고한 경험"], ["원하는 값이 나올 때까지 재시험하지 않는 게 원칙이에요", "결과가 마음에 안 들어도 절차대로 처리한 장면"], ["근거가 남아야 고객 문의에 답할 수 있어요", "그때 남긴 기록과 근거"]], "용기": [["경계선에 걸린 불량을 그냥 넘기지 않는 게 핵심이에요", "애매한 판정에서 기준대로 판단한 사례"], ["납기 때문에 검사를 줄이자는 압박이 흔해요", "일정 압박 속에서도 절차를 지킨 장면"], ["판단 근거를 사진과 기록으로 남겨야 해요", "그때 남긴 기록과 근거"]]},
      find: ["시험 시간을 줄이자는 제안을 거절한 경험", "데이터를 손보자는 말을 거절한 경험", "아르바이트에서 유통기한, 위생 규정을 지킨 경험"],
      bad: ["상황에 따라 유연하게 했다는 답", "원칙을 지켰다는 말만 있고 근거가 없는 답"],
      follow: ["상사가 기록은 나중에 쓰라고 하면?", "시험 결과를 하루 늦게 적어도 될까요?"] },
    { key: "free", label: "자기소개, 자유", re: /자기\s*소개|자유|본인을.{0,12}(소개|표현)|키워드|한\s*문장/,
      ask: "다른 문항에서 다루지 않은 나를 한 장면으로",
      pairs: [["다른 문항에서 못 본 모습을 한 장면으로 보고 싶어요", "키워드 하나, 근거 경험 둘"],
        ["같은 이야기가 두 번 나오면 소재가 부족해 보여요", "다른 문항과 겹치지 않는 소재"],
        ["결국 이 사람이 품질 일을 할 사람인지로 돌아와요", "품질 직무와 이어지는 마무리"]],
      find: ["다른 문항에 못 쓴 실험, 현장 경험", "꾸준히 이어 온 기록 습관"],
      bad: ["성장 과정 연대기", "다른 문항 내용 반복"],
      follow: ["자신을 한 단어로 표현하면?"] }
  ];
  function essayTypes(q) {
    var out = ESSAY_TYPES.filter(function (t) { return t.re.test(q); });
    return out.length > 3 ? out.slice(0, 3) : out;
  }
  // 같은 문항을 하나로 본다. 앞 번호, [신입 1] 같은 머리, 글자 수 표기, 띄어쓰기와 문장부호를 뺀다(수집기 qkey 와 같다)
  function qKey(q) {
    return q.replace(/\[[^\]]*\]/g, "").replace(/[(\[]\s*(최대|최소|공백|한글|필수입력|\d{3,4}\s*[)\]~])[^)\]]*[)\]]?/g, "").replace(/[^가-힣A-Za-z0-9]/g, "").replace(/^\d+/, "");
  }
  var ESSAY_SINCE = 2020;
  // 회사별로 2020년 이후 문항을 모은다. 같은 문항은 하나로 합치고 나온 시기, 직무, 글자 수, 원문을 모은다
  function essayGroups(d, tips, dropped) {
    var groups = {}, tipBy = (tips && tips.companies) || {}, short = {};
    // "지원동기"처럼 짧은 문항은 회사별 팁이 있을 때만 보여 준다(잘려 온 소제목과 가리려고)
    Object.keys(tipBy).forEach(function (cid) { tipBy[cid].forEach(function (tp) { tp.qs.forEach(function (q) { short[cid + "|" + qKey(q)] = 1; }); }); });
    Object.keys((d && d.companies) || {}).forEach(function (k) {
      var c = d.companies[k], cid = idmap[k] || k;
      if (dropped(k, c.name) || dropped(cid, c.name)) return;
      var g = groups[cid] = groups[cid] || { cid: cid, name: c.name, qs: {}, order: [], items: 0, last: 0 };
      c.items.forEach(function (x) {
        if (!x.qs || !x.qs.length || (x.year || 0) < ESSAY_SINCE) return;
        g.items++;
        var at = x.year * 10 + (x.half === "하반기" ? 2 : 1), w = (x.year + " " + (x.half || "")).trim();
        if (at > g.last) g.last = at;
        x.qs.forEach(function (qq) {
          var key = qKey(qq[0]);
          if (key.length < 6 && !short[cid + "|" + key]) return;
          var e = g.qs[key];
          if (!e) { e = g.qs[key] = { key: key, text: qq[0], when: [], last: 0, limits: [], jobs: [], qa: false, srcs: [], lim: 0, limAt: 0 }; g.order.push(e); }
          if (e.when.indexOf(w) < 0) e.when.push(w);
          if (at > e.last) { e.last = at; e.text = qq[0]; }
          if (qq[1] && e.limits.indexOf(qq[1]) < 0) e.limits.push(qq[1]);
          if (qq[1] && at > e.limAt) { e.limAt = at; e.lim = qq[1]; }   // 가장 최근에 나온 글자 수
          if (x.job && e.jobs.indexOf(x.job) < 0) e.jobs.push(x.job);
          if (/품질|QA|QC|Quality/i.test(x.job || "")) e.qa = true;
          if (e.srcs.length < 2 && !e.srcs.some(function (s) { return s.src === x.src; })) e.srcs.push({ src: x.src, url: x.url });
        });
      });
    });
    Object.keys(groups).forEach(function (cid) {
      var g = groups[cid], t = {};
      if (!g.items) { delete groups[cid]; return; }
      (tipBy[cid] || []).forEach(function (tp) { tp.qs.forEach(function (q) { t[qKey(q)] = tp; }); });
      g.order.forEach(function (e) {
        e.tip = t[e.key] || null;
        e.types = essayTypes(e.text);
        e.when.sort().reverse();
      });
      g.order.sort(function (a, b) { return b.last - a.last; });
    });
    return groups;
  }
  function tipBox(h, list, cls) {
    return list && list.length ? "<div><h4" + (cls ? ' class="' + cls + '"' : "") + ">" + h + "</h4><ul>" + list.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div>" : "";
  }
  // 작성 포인트를 현업자 관점과 지원자 관점으로 짝지어 보여 준다(유형별 팁). 회사별 팁은 목록 그대로.
  var KINDS = SITE.kinds || ["브랜드사", "ODM", "원료", "용기"];
  function kindPairs(t, kind) { return (kind && t.byKind && t.byKind[kind]) || t.pairs; }
  function pairsBox(pairs, kind) {
    return '<div class="es-pairs"><h4>작성 포인트' + (kind ? '<span class="es-kind">' + esc(kind) + "</span>" : "") + '</h4><div class="es-pair hd" aria-hidden="true"><span>현업자 관점</span><span>지원자 관점</span></div>' +
      pairs.map(function (x) {
        return '<div class="es-pair"><p class="pro"><i>현업자 관점</i>' + esc(x[0]) + '</p><p class="me"><i>지원자 관점</i>' + esc(x[1]) + "</p></div>";
      }).join("") + "</div>";
  }
  function tipCols(t, open, label, kind) {
    var k = kind && t.byKind && t.byKind[kind] ? kind : "";
    var html = t.pairs ? pairsBox(kindPairs(t, k), k) + '<div class="es-cols two">' + tipBox("소재 찾기", t.find) + tipBox("감점 포인트", t.bad, "bad") + "</div>"
      : '<div class="es-cols">' + tipBox("작성 포인트", t.write) + tipBox("소재 찾기", t.find) + tipBox("감점 포인트", t.bad, "bad") + "</div>";
    return open ? html : '<details class="es-more"><summary>' + label + "</summary>" + html + "</details>";
  }
  // 문항 하나: 나온 시기, 글자 수, 유형, 직무, 원문 링크, 문항, 회사에 맞춘 팁(없으면 유형별 팁)
  function esBlock(e, open, kind, co) {
    var when = e.when.slice(0, 3).join(", ") + (e.when.length > 3 ? " 외 " + (e.when.length - 3) + "번" : "");
    var head = '<p class="es-head"><b>' + esc(when) + "</b>" +
      e.limits.map(function (n) { return "<span>" + n.toLocaleString() + "자</span>"; }).join("") +
      e.types.map(function (t) { return '<span class="t">' + esc(t.label) + "</span>"; }).join("") +
      (e.jobs.length ? "<span>" + esc(e.jobs.slice(0, 2).join(", ") + (e.jobs.length > 2 ? " 외 " + (e.jobs.length - 2) : "")) + "</span>" : "") +
      '<span class="src">' + e.srcs.map(function (s) { return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.src) + "</a>"; }).join("") + "</span>" +
      (co ? '<button type="button" class="chip sm es-go" data-es-co="' + esc(co.id) + '" data-es-name="' + esc(co.name) + '" data-es-lim="' + (e.lim || "") + '">이 문항으로 쓰기</button>' : "") + "</p>";
    var body = "";
    if (e.tip && !e.tip.skip) body = '<p class="es-key">' + esc(e.tip.key) + "</p>" + tipCols(e.tip, open, "작성 포인트, 소재 찾기, 감점 포인트");
    else if (!e.tip && e.types.length) {
      var t = e.types[0];
      body = tipCols(t, false, esc(t.label) + " 유형 작성 팁", kind);
    }
    return '<div class="es">' + head + '<p class="es-q">' + esc(e.text) + "</p>" + body + "</div>";
  }
  // 회사 하나의 문항들. 최근 2년 문항을 먼저 펼치고 그 전 문항은 접는다
  function essayCompany(qs, open, kind, co) {
    var cut = (new Date().getFullYear() - 1) * 10;
    var recent = qs.filter(function (e) { return e.last > cut; }), old = qs.filter(function (e) { return e.last <= cut; });
    if (!recent.length) { recent = old; old = []; }
    var years = old.map(function (e) { return Math.floor(e.last / 10); });
    return recent.map(function (e) { return esBlock(e, open, kind, co); }).join("") +
      (old.length ? '<details class="es-old"><summary>' + Math.min.apply(null, years) + "~" + Math.max.apply(null, years) + "년 문항 " + old.length + "개</summary>" +
        old.map(function (e) { return esBlock(e, open, kind, co); }).join("") + "</details>" : "");
  }
  // 유형별 팁. 회사 유형을 고르면 회사마다 달라지는 문항의 작성 포인트가 그 유형에 맞게 바뀐다
  function typeTipsHtml(kind, coName, opened) {
    return '<div class="es-kinds" role="group" aria-label="회사 유형">' + [""].concat(KINDS).map(function (k) {
      return '<button type="button" class="chip' + (k === kind ? " on" : "") + '" data-kind="' + esc(k) + '" aria-pressed="' + (k === kind) + '">' + (k || "공통") + "</button>";
    }).join("") + (coName && kind ? '<span class="es-kind-co">' + esc(coName) + "</span>" : "") + "</div>" +
      '<div class="asks cv">' + ESSAY_TYPES.map(function (t) {
      var k = kind && t.byKind && t.byKind[kind] ? kind : "";
      return "<details" + (opened && opened[t.key] ? " open" : "") + ' data-tk="' + t.key + '"><summary>' + esc(t.label) + '</summary><div class="ty"><p class="es-ask">' + esc(t.ask) + "</p>" +
        pairsBox(kindPairs(t, k), k) + '<div class="es-cols">' + tipBox("소재 찾기", t.find) + tipBox("감점 포인트", t.bad, "bad") + tipBox("면접 꼬리 질문", t.follow) + "</div></div></details>";
    }).join("") + "</div>";
  }

  // 자기소개서: 회사별로 2020년 이후 문항과 회사에 맞춘 작성 팁을 본다
  function initEssay() {
    // 절: 회사별 문항, 작성 팁, 글자 수별 구성, QA 소재, 문항 유형(막대그래프는 맨 뒤). 주소에 회사(?c=)가 있으면 회사별 문항부터
    var want = new URLSearchParams(location.search).get("c");
    var toc = prepToc({ first: want ? "questions" : "", secs: [].slice.call(document.querySelectorAll("section.guide[data-toc]")).map(function (el) {
      return { id: el.dataset.toc, label: el.dataset.label || el.querySelector("h2").textContent.trim(), els: [el] };
    }) });
    Promise.all([opt("essays.json", null), getCompanies(), opt("essay_tips.json", null), getScope()]).then(function (res) {
      var d = res[0], state = { co: "", qa: false, type: "", q: "", more: 12 };
      var box = document.getElementById("essays"), count = document.getElementById("count"), sel = document.getElementById("f-co"), typeSel = document.getElementById("f-type");
      var kindOf = {}, nameOf = {}, tipsKind = "";
      res[1].forEach(function (c) { if (KINDS.indexOf(c.type) >= 0) kindOf[c.id] = c.type; nameOf[c.id] = c.name; });
      function drawTips(keepOpen) {
        var tips = document.getElementById("tips"), opened = {};
        if (keepOpen) tips.querySelectorAll("details[open]").forEach(function (x) { opened[x.dataset.tk] = 1; });
        tips.innerHTML = typeTipsHtml(tipsKind, state && state.co && kindOf[state.co] === tipsKind ? nameOf[state.co] : "", opened);
      }
      drawTips();
      document.getElementById("tips").addEventListener("click", function (ev) {
        var b = ev.target.closest("[data-kind]");
        if (!b) return;
        tipsKind = b.dataset.kind;
        drawTips(true);
      });
      if (!d) { box.innerHTML = '<p class="empty">아직 받은 문항이 없어요</p>'; return; }
      var groups = essayGroups(d, res[2], res[3]);
      var list = Object.keys(groups).map(function (k) { return groups[k]; })
        .sort(function (a, b) { return b.last - a.last || a.name.localeCompare(b.name, "ko"); });
      sel.innerHTML = '<option value="">회사 전체</option>' + list.slice().sort(function (a, b) { return a.name.localeCompare(b.name, "ko"); })
        .map(function (g) { return '<option value="' + esc(g.cid) + '">' + esc(g.name) + " " + g.order.length + "</option>"; }).join("");
      if (want) list.forEach(function (g) { if (g.cid === want || g.cid === idmap[want]) state.co = g.cid; });
      sel.value = state.co;
      if (kindOf[state.co]) { tipsKind = kindOf[state.co]; drawTips(); }

      function render() {
        var q = state.q.trim().toLowerCase(), n = {}, total = 0, nq = 0, shown = [];
        list.forEach(function (g) {
          if (state.co && g.cid !== state.co) return;
          var hitName = q && g.name.toLowerCase().indexOf(q) >= 0;
          var qs = g.order.filter(function (e) {
            if (state.qa && !e.qa) return false;
            return !q || hitName || (e.text + " " + e.jobs.join(" ")).toLowerCase().indexOf(q) >= 0;
          });
          if (!qs.length) return;
          total += qs.length;
          qs.forEach(function (e) { e.types.forEach(function (t) { n[t.key] = (n[t.key] || 0) + 1; }); });
          var typed = state.type ? qs.filter(function (e) { return e.types.some(function (t) { return t.key === state.type; }); }) : qs;
          if (typed.length) { shown.push({ g: g, qs: typed }); nq += typed.length; }
        });
        count.textContent = shown.length + "곳, 문항 " + nq + "개";
        sel.classList.toggle("set", !!state.co);
        var bars = ESSAY_TYPES.filter(function (t) { return n[t.key]; }).sort(function (a, b) { return n[b.key] - n[a.key]; });
        document.getElementById("types").innerHTML = bars.length ? '<ul class="bars">' + bars.map(function (t) {
          var pct = Math.round(n[t.key] / total * 100);
          return '<li><button type="button" class="bar' + (t.key === state.type ? " on" : "") + '" data-type="' + t.key + '" aria-pressed="' + (t.key === state.type) + '"><span class="bar-name">' + esc(t.label) +
            '</span><span class="bar-track"><span class="bar-fill" style="width:' + Math.max(pct, 1) + '%"></span></span><span class="bar-n"><b>' + pct + "%</b>" + n[t.key] + "개</span></button></li>";
        }).join("") + "</ul>" : "";
        if (state.type && !n[state.type]) bars.push(ESSAY_TYPES.filter(function (t) { return t.key === state.type; })[0]);
        typeSel.innerHTML = '<option value="">유형 전체</option>' + bars.map(function (t) { return '<option value="' + t.key + '">' + esc(t.label) + " " + (n[t.key] || 0) + "</option>"; }).join("");
        typeSel.value = state.type;
        typeSel.classList.toggle("set", !!state.type);
        box.innerHTML = shown.length ? shown.slice(0, state.more).map(function (s) {
          return '<section class="es-co" data-find><div class="es-co-head"><h3><a href="company.html?id=' + encodeURIComponent(s.g.cid) + '">' + esc(s.g.name) + "</a></h3>" +
            '<p class="post-meta">' + (kindOf[s.g.cid] ? "<span>" + esc(kindOf[s.g.cid]) + "</span>" : "") + "<span>자소서 " + s.g.items + "건</span><span>문항 " + s.g.order.length + "개</span></p></div>" + essayCompany(s.qs, !!state.co, kindOf[s.g.cid] || "", { id: s.g.cid, name: s.g.name }) + "</section>";
        }).join("") + (shown.length > state.more ? '<button type="button" class="chip more-btn" id="more">더 보기 ' + (shown.length - state.more) + "곳</button>" : "")
          : '<p class="empty">해당하는 문항이 없어요</p>';
      }
      sel.addEventListener("change", function () {
        state.co = sel.value; state.more = 12; state.type = "";
        if (kindOf[state.co]) { tipsKind = kindOf[state.co]; drawTips(true); } else if (!state.co) drawTips(true);
        render();
      });
      document.getElementById("f-q").addEventListener("input", function (e) {
        state.q = e.target.value; state.more = 12; render();
        if (toc && state.q.trim() && ["types", "questions"].indexOf(toc.cur()) < 0) toc.go("questions");
      });
      typeSel.addEventListener("change", function () { state.type = typeSel.value; state.more = 12; render(); });
      var qa = document.querySelector("[data-qa]");
      qa.addEventListener("click", function () { state.qa = !state.qa; qa.classList.toggle("on", state.qa); qa.setAttribute("aria-pressed", state.qa); state.more = 12; render(); });
      document.addEventListener("click", function (ev) {
        var b = ev.target.closest("[data-type]");
        if (b) {
          state.type = state.type === b.dataset.type ? "" : b.dataset.type;
          state.more = 12;
          render();
          if (state.type && toc) toc.go("questions");   // 유형 막대를 누르면 그 유형 문항으로
          return;
        }
        if (ev.target.id === "more") { state.more += 12; render(); }
      });
      state.q = document.getElementById("f-q").value;
      render();
    }).catch(function () { failed("essays", "문항을"); });
  }

  var page = document.body.dataset.page;
  favCount();
  if (snowKept()) snow(true); else snowDay();
  if (page === "postings") initPostings();
  if (page === "companies") { initCompanies(); companyFilterFold(); }
  if (page === "company") initCompany();
  if (page === "status") initStatus();
  if (page === "saved") initSaved();
  if (page === "calendar") initSaved(true);
  if (page === "keywords") initKeywords();
  if (page === "exams") initExams();
  if (page === "guide") initGuide();
  if (page === "news") initNews();
  if (page === "conews") initCoNews();
  if (page === "essay") initEssay();
})();
