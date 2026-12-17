/* 말로 입력하기(브라우저 음성 인식). 면접 연습과 첨삭 탭이 같이 쓴다.

   window.CQVoice
     supported()      이 브라우저에서 음성 입력을 쓸 수 있는지
     start(opt)       듣기 시작. 이미 듣는 중이거나 쓸 수 없으면 false
       opt.onText(finalText, interimText)  finalText 는 이번에 받아 적은 글 전체(확정), interimText 는 아직 확정 전인 뒷부분.
                                           finalText + interimText 가 지금까지 들은 말 전체다(interimText 는 필요하면 띄어쓰기로 시작)
       opt.onState(state, message)         "listening" 듣는 중, "stopping" 마무리 중, "error" 문제(message 는 한국어), "idle" 끝
       opt.onEnd({ text, secs, chars, cpm })  끝날 때 한 번. secs 는 시작부터 멈출 때까지, chars 는 공백 뺀 글자 수, cpm 은 1분당 글자 수
       opt.lang         기본 "ko-KR"
       opt.maxSecs      이만큼 지나면 스스로 멈춘다(기본 900초)
     stop()           멈추기. 남은 인식 결과를 받아 적고 onEnd 를 부른다
     active()         듣는 중인지
     chars(text)      공백을 뺀 글자 수

   말을 멈춰 인식기가 스스로 끝나도 stop() 을 부를 때까지 다시 켠다.
   크롬, 엣지, 삼성 인터넷은 webkitSpeechRecognition, 사파리(14.1 이상)는 webkitSpeechRecognition 을 쓴다. */
(function () {
  "use strict";
  if (window.CQVoice) return;

  var ERR = {
    perm: "마이크 권한이 없어요",
    unsupported: "음성 입력을 지원하지 않는 브라우저예요",
    net: "네트워크 연결을 확인해 주세요",
    mic: "마이크를 찾지 못했어요",
    fail: "음성 인식이 멈췄어요"
  };
  var FATAL = {
    "not-allowed": "perm",
    "service-not-allowed": "unsupported",
    "language-not-supported": "unsupported",
    "network": "net",
    "audio-capture": "mic",
    "bad-grammar": "fail"
  };

  function Ctor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  function supported() { return !!Ctor() && window.isSecureContext !== false; }
  function chars(t) { return String(t || "").replace(/\s+/g, "").length; }
  function join(a, b) {
    a = a || ""; b = (b || "").trim();
    if (!b) return a;
    if (!a) return b;
    return /\s$/.test(a) ? a + b : a + " " + b;
  }
  // 안드로이드 크롬은 연속 모드에서 같은 말을 겹쳐 돌려주는 문제가 있어 한 마디씩 끊어 듣고 다시 켠다
  var ONE_SHOT = /Android/i.test(navigator.userAgent || "");

  var cur = null;   // 지금 듣고 있는 세션

  function start(opt) {
    opt = opt || {};
    if (cur) return false;
    var C = Ctor();
    if (!C || window.isSecureContext === false) {
      setTimeout(function () {
        call(opt.onState, "error", ERR.unsupported);
        call(opt.onEnd, { text: "", secs: 0, chars: 0, cpm: 0 });
      }, 0);
      return false;
    }
    var s = {
      opt: opt, C: C, rec: null, t0: Date.now(), t1: 0,
      done: "",        // 끝난 인식기들에서 받은 확정 글
      fin: "",         // 지금 인식기의 확정 글
      interim: "",
      stopping: false, ended: false, heard: false,
      quick: 0,        // 켜자마자 끝난 횟수(계속 그러면 멈춘다)
      runs: 0,         // 인식기를 켠 횟수
      began: 0, killT: 0, maxT: 0
    };
    cur = s;
    s.maxT = setTimeout(function () { if (cur === s) stop(); }, Math.max(5, opt.maxSecs || 900) * 1000);
    open(s);
    return true;
  }

  function call(fn) {
    if (typeof fn !== "function") return;
    try { fn.apply(null, [].slice.call(arguments, 1)); } catch (e) { console.error(e); }
  }
  function text(s) { return join(s.done, s.fin); }
  function emit(s) { call(s.opt.onText, text(s), s.interim ? (text(s) ? " " : "") + s.interim.trim() : ""); }

  function open(s) {
    var r;
    try { r = new s.C(); } catch (e) { return fail(s, "unsupported"); }
    s.rec = r;
    s.fin = "";
    s.began = Date.now();
    s.runs++;
    r.lang = s.opt.lang || "ko-KR";
    r.continuous = !ONE_SHOT;
    r.interimResults = true;
    try { r.maxAlternatives = 1; } catch (e) {}
    r.onstart = function () {
      if (s.rec !== r || s.ended) return;
      if (!s.heard) { s.heard = true; call(s.opt.onState, "listening"); }
    };
    r.onresult = function (ev) {
      if (s.rec !== r || s.ended) return;
      var fin = "", mid = "", res = ev.results;
      for (var i = 0; i < res.length; i++) {
        var t = res[i][0] ? res[i][0].transcript : "";
        if (res[i].isFinal) fin = join(fin, t); else mid = join(mid, t);
      }
      s.fin = fin;
      s.interim = mid;
      if (fin || mid) s.quick = 0;
      emit(s);
    };
    r.onerror = function (ev) {
      if (s.rec !== r || s.ended) return;
      var code = FATAL[ev && ev.error];
      // 다시 켜다가 권한 오류가 나면(사파리의 사용자 동작 제한 등) 권한 문제로 보지 않는다
      if (code === "perm" && s.runs > 1) code = "fail";
      if (code) fail(s, code);
      // no-speech, aborted 는 그냥 넘긴다(끝나면 다시 켠다)
    };
    r.onend = function () {
      if (s.rec !== r || s.ended) return;
      // 확정되지 않은 채 끝난 말도 버리지 않는다
      s.done = join(text(s), s.interim);
      s.fin = ""; s.interim = "";
      s.rec = null;   // 끝난 인식기에서 늦게 오는 알림은 받지 않는다
      if (s.stopping) return finish(s);
      if (Date.now() - s.began < 1000) s.quick++;
      if (s.quick >= 4) return fail(s, "fail");
      emit(s);
      setTimeout(function () { if (cur === s && !s.stopping && !s.ended) open(s); }, s.quick ? 250 * s.quick : 0);
    };
    try { r.start(); } catch (e) { fail(s, "fail"); }
  }

  function fail(s, code) {
    if (s.ended) return;
    call(s.opt.onState, "error", ERR[code] || ERR.fail);
    s.stopping = true;
    finish(s);
  }

  function finish(s) {
    if (s.ended) return;
    s.ended = true;
    clearTimeout(s.killT); clearTimeout(s.maxT);
    var r = s.rec;
    s.rec = null;
    if (r) { r.onresult = r.onerror = r.onend = r.onstart = null; try { r.abort(); } catch (e) {} }
    if (s.interim) { s.done = join(text(s), s.interim); s.fin = ""; s.interim = ""; }
    if (cur === s) cur = null;
    var t = text(s), secs = Math.max(0, Math.round(((s.t1 || Date.now()) - s.t0) / 1000)), n = chars(t);
    emit(s);
    call(s.opt.onState, "idle");
    call(s.opt.onEnd, { text: t, secs: secs, chars: n, cpm: secs > 0 ? Math.round(n / secs * 60) : 0 });
  }

  function stop() {
    var s = cur;
    if (!s || s.stopping) return;
    s.stopping = true;
    s.t1 = Date.now();
    call(s.opt.onState, "stopping");
    var r = s.rec;
    if (!r) return finish(s);
    // 남은 결과를 받아 적도록 stop() 을 부르고, 끝 알림이 늦으면 지금까지 받은 것으로 마친다
    try { r.stop(); } catch (e) { return finish(s); }
    s.killT = setTimeout(function () { finish(s); }, 1500);
  }

  window.CQVoice = {
    supported: supported,
    start: start,
    stop: stop,
    active: function () { return !!cur; },
    chars: chars
  };
})();
