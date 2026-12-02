/* Reader interactions: pinyin toggle, translation toggle, tap-word popover,
 * sentence & word audio via the browser's Chinese TTS.
 * Voice: auto-picks the clearest female Mandarin voice available on the
 * device, and offers a voice picker (persisted in localStorage). */
(function () {
  "use strict";

  /* ---------- TTS voice selection ---------- */
  // Known good, clear (mostly female) Mandarin voices across platforms,
  // best first: iOS/macOS Tingting, Windows Xiaoxiao/Huihui/Yaoyao,
  // Android/Chrome "Google 普通话".
  var PREFERRED = ["Tingting", "婷婷", "Xiaoxiao", "晓晓", "Google 普通话",
                   "Huihui", "慧慧", "Yaoyao", "瑶瑶", "Meijia", "Sinji"];
  var zhVoices = [], voice = null;

  function scoreVoice(v) {
    var s = 0;
    if (/zh[-_]CN/i.test(v.lang)) s += 40; else if (/^zh/i.test(v.lang)) s += 10;
    for (var i = 0; i < PREFERRED.length; i++) {
      if (v.name.indexOf(PREFERRED[i]) !== -1) { s += 100 - i * 5; break; }
    }
    if (/natural|neural|online/i.test(v.name)) s += 30;   // MS natural voices
    if (/enhanced|premium/i.test(v.name)) s += 15;        // Apple enhanced
    if (/eloquence|compact/i.test(v.name)) s -= 40;       // robotic fallbacks
    return s;
  }

  function refreshVoices() {
    if (!window.speechSynthesis) return;
    zhVoices = speechSynthesis.getVoices()
      .filter(function (v) { return /^zh/i.test(v.lang); })
      .sort(function (a, b) { return scoreVoice(b) - scoreVoice(a); });
    var saved = localStorage.getItem("zh-voice");
    voice = zhVoices.find(function (v) { return v.name === saved; }) || zhVoices[0] || null;
    fillVoicePicker();
  }
  if (window.speechSynthesis) {
    refreshVoices();
    speechSynthesis.onvoiceschanged = refreshVoices;
  }

  function fillVoicePicker() {
    var sel = document.getElementById("t-voice");
    if (!sel || !zhVoices.length) return;
    sel.innerHTML = zhVoices.map(function (v) {
      return '<option value="' + v.name + '"' +
        (voice && v.name === voice.name ? " selected" : "") + ">" +
        v.name.replace(/\s*\(.*\)$/, "") + "</option>";
    }).join("");
    sel.onchange = function () {
      voice = zhVoices.find(function (v) { return v.name === sel.value; }) || voice;
      localStorage.setItem("zh-voice", sel.value);
      speak("你好,我们一起读中文吧!");
    };
  }

  var rate = 1.0;
  /* --- Play-all state machine: idle -> playing <-> paused -> idle --- */
  var ICON_PLAY = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
  var playBtn = document.getElementById("t-play");
  var playState = "idle";
  function setPlayState(s) {
    playState = s;
    if (!playBtn) return;
    playBtn.innerHTML = s === "playing" ? ICON_PAUSE + " Pause"
      : s === "paused" ? ICON_PLAY + " Resume"
      : ICON_PLAY + " Play all";
  }
  var sents = Array.prototype.slice.call(document.querySelectorAll(".sent"));
  function clearKaraoke() {
    sents.forEach(function (s) { s.classList.remove("playing"); });
  }
  function ttsSpeak(text) {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    if (voice) u.voice = voice;
    u.rate = rate;
    speechSynthesis.speak(u);
  }

  /* ---------- file audio (pre-generated neural TTS), device TTS as fallback ---------- */
  var AUDIO_BASE = document.body.getAttribute("data-audio-base") || "audio/";
  var player = null;
  function stopAll() {
    if (player) { player.onended = player.onerror = null; player.pause(); player = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
    setPlayState("idle");
    clearKaraoke();
  }
  function playUrl(url, onend, onfail) {
    if (player) { player.onended = player.onerror = null; player.pause(); }
    var a = new Audio(url);
    player = a;
    try { a.preservesPitch = true; } catch (e) {}
    a.playbackRate = rate;
    a.onended = function () { if (onend) onend(); };
    a.onerror = function () { if (onfail) onfail(); };
    a.play().catch(function () { if (onfail) onfail(); });
  }
  function speakWord(zh) {
    stopAll();
    playUrl(AUDIO_BASE + "w/" + encodeURIComponent(zh) + ".mp3", null,
      function () { ttsSpeak(zh); });
  }
  function speak(text) {   // sentence-or-word by data-say (fallback path)
    stopAll();
    ttsSpeak(text);
  }

  /* ---------- toolbar toggles ---------- */
  var pb = document.getElementById("t-pinyin");
  if (pb) {
    pb.classList.add("on");
    pb.addEventListener("click", function () {
      var off = document.body.classList.toggle("no-pinyin");
      pb.classList.toggle("on", !off);
    });
  }
  var eb = document.getElementById("t-en");
  if (eb) {
    eb.addEventListener("click", function () {
      var on = document.body.classList.toggle("show-en");
      eb.classList.toggle("on", on);
    });
  }
  var sb = document.getElementById("t-speed");
  if (sb) {
    try {
      var savedRate = parseFloat(localStorage.getItem("rcd-rate"));
      if (savedRate >= 0.5 && savedRate <= 1.25) { rate = savedRate; sb.value = String(savedRate); }
    } catch (e) {}
    sb.classList.toggle("on", rate !== 1);
    sb.addEventListener("change", function () {
      rate = parseFloat(sb.value) || 1;
      sb.classList.toggle("on", rate !== 1);
      if (player) player.playbackRate = rate;   // 播放中实时变速
      try { localStorage.setItem("rcd-rate", String(rate)); } catch (e) {}
    });
  }
  if (playBtn) {
    playBtn.addEventListener("click", function () {
      if (!window.speechSynthesis) { alert("Your browser does not support audio."); return; }
      if (playState === "playing") {          // -> pause
        if (player) player.pause(); else speechSynthesis.pause();
        setPlayState("paused");
        return;
      }
      if (playState === "paused") {           // -> resume
        if (player) player.play(); else speechSynthesis.resume();
        setPlayState("playing");
        return;
      }
      // idle -> karaoke mode: play sentence by sentence with highlight
      stopAll();
      setPlayState("playing");
      playSentence(0);
    });
  }
  function playSentence(i) {
    if (i >= sents.length) { clearKaraoke(); setPlayState("idle"); return; }
    clearKaraoke();
    var s = sents[i];
    s.classList.add("playing");
    try { s.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    var line = s.querySelector(".zh-line");
    var next = function () { if (playState === "playing") playSentence(i + 1); };
    var au = line && line.getAttribute("data-audio");
    if (au) { playUrl(au, next, next); return; }
    var u = new SpeechSynthesisUtterance(line ? line.getAttribute("data-say") : "");
    u.lang = "zh-CN";
    if (voice) u.voice = voice;
    u.rate = rate;
    u.onend = next;
    u.onerror = next;
    speechSynthesis.speak(u);
  }

  /* ---------- per-sentence play ---------- */
  // data-tts: text with no recorded audio (a teacher's own text) -> straight to the device voice
  function bindPlay(b) {
    if (b._rb) return;
    b._rb = 1;
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      var au = b.getAttribute("data-audio");
      var say = b.getAttribute("data-say");
      if (au) { stopAll(); playUrl(au, null, function () { ttsSpeak(say); }); }
      else if (b.hasAttribute("data-tts")) { stopAll(); ttsSpeak(say); }
      else speakWord(say);
    });
  }
  document.querySelectorAll(".s-play[data-say]").forEach(bindPlay);

  /* ---------- tap-word popover ---------- */
  var pop = document.getElementById("pop");
  var lastW = null;
  function escH(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function bindWord(w) {
    if (w._rb) return;
    w._rb = 1;
    w.addEventListener("click", function (e) {
      e.stopPropagation();
      if (lastW) lastW.classList.remove("hl");
      w.classList.add("hl");
      lastW = w;
      var zh = w.getAttribute("data-zh"), py = w.getAttribute("data-py"),
          en = w.getAttribute("data-en");
      var saved = whas(zh);
      pop.innerHTML =
        '<div class="p-main">' +
          '<div class="p-word"><span class="p-zh">' + escH(zh) + '</span>' +
          '<span class="p-py">' + escH(py) + '</span></div>' +
          (en ? '<div class="p-en">' + escH(en) + '</div>' : "") +
        '</div>' +
        '<div class="p-actions">' +
          '<button id="pop-say" title="Play">🔊</button>' +
          '<button id="pop-write" title="Stroke order">✍️</button>' +
          '<button class="wstar' + (saved ? " saved" : "") + '" id="pop-star" ' +
          'title="Save to wordbook">' + (saved ? "★" : "☆") + '</button>' +
        '</div>';
      pop.classList.add("show");
      document.getElementById("pop-say").addEventListener("click", function (ev) {
        ev.stopPropagation();
        speakWord(zh);
      });
      document.getElementById("pop-write").addEventListener("click", function (ev) {
        ev.stopPropagation();
        toggleStrokes(zh);
      });
      document.getElementById("pop-star").addEventListener("click", function (ev) {
        ev.stopPropagation();
        var s = wtoggle(zh, py, en, sentenceOf(w));
        this.classList.toggle("saved", s);
        this.textContent = s ? "★" : "☆";
      });
      speakWord(zh);
    });
  }
  document.querySelectorAll(".w").forEach(bindWord);
  /* Pages that draw their text after load (a teacher's own text, classroom.js) wire it up here:
   * tap-a-word, sentence play buttons, and the sentence list "Play all" walks through. */
  window.RCD_READER = {
    bind: function (root) {
      root = root || document;
      root.querySelectorAll(".s-play[data-say]").forEach(bindPlay);
      root.querySelectorAll(".w").forEach(bindWord);
      sents = Array.prototype.slice.call(document.querySelectorAll(".sent"));
    },
    stop: function () { stopAll(); }
  };
  /* ---------- stroke-order animation (hanzi-writer, lazy-loaded) ---------- */
  var AB = document.body.getAttribute("data-audio-base") || "audio/";
  var STROKE_BASE = AB.replace(/audio\/$/, "strokes/");
  var hwReady = null;
  function loadHW() {
    if (hwReady) return hwReady;
    hwReady = new Promise(function (res, rej) {
      var sc = document.createElement("script");
      sc.src = AB.replace(/audio\/$/, "assets/vendor/hanzi-writer.min.js");
      sc.onload = res; sc.onerror = rej;
      document.head.appendChild(sc);
    });
    return hwReady;
  }
  function strokeLoader(char, onComplete) {
    fetch(STROKE_BASE + encodeURIComponent(char) + ".json")
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(onComplete)
      .catch(function () {
        var box = document.querySelector('.p-hz[data-ch="' + char + '"]');
        if (box) box.classList.add("nodata");
      });
  }
  function toggleStrokes(word) {
    var old = pop.querySelector(".p-strokes");
    if (old) { old.remove(); return; }
    var panel = document.createElement("div");
    panel.className = "p-strokes";
    pop.appendChild(panel);
    var chars = Array.from(word).filter(function (c) { return c >= "一" && c <= "鿿"; });
    loadHW().then(function () {
      var writers = [];
      chars.forEach(function (c, i) {
        var box = document.createElement("div");
        box.className = "p-hz";
        box.setAttribute("data-ch", c);
        panel.appendChild(box);
        var wr = HanziWriter.create(box, c, {
          width: 100, height: 100, padding: 5,
          strokeColor: "#f2e6c9", outlineColor: "#4a4038",
          radicalColor: "#e2a93d",
          delayBetweenStrokes: 120, strokeAnimationSpeed: 1.1,
          charDataLoader: strokeLoader
        });
        writers.push(wr);
        box.addEventListener("click", function (ev) {
          ev.stopPropagation();
          wr.animateCharacter();
        });
      });
      var playAll = function (i) {
        if (i >= writers.length) return;
        writers[i].animateCharacter({ onComplete: function () { playAll(i + 1); } });
      };
      var ctl = document.createElement("div");
      ctl.className = "p-sk-ctl";
      ctl.innerHTML = '<button id="sk-watch">▶ Watch again</button>';
      panel.appendChild(ctl);
      ctl.querySelector("#sk-watch").addEventListener("click", function (ev) {
        ev.stopPropagation();
        playAll(0);
      });
      setTimeout(function () { playAll(0); }, 250);
    }).catch(function () { panel.textContent = "Stroke data unavailable."; });
  }

  document.addEventListener("click", function () {
    if (pop) pop.classList.remove("show");
    if (lastW) { lastW.classList.remove("hl"); lastW = null; }
  });

  /* ---------- progress & streak (localStorage) ---------- */
  var STORE = "rcd-progress";
  function localDay(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
      "-" + String(d.getDate()).padStart(2, "0");
  }
  function pget() {
    try { return JSON.parse(localStorage.getItem(STORE)) || { done: {} }; }
    catch (e) { return { done: {} }; }
  }
  function markDone(slug) {
    var p = pget();
    if (!p.done[slug]) {
      p.done[slug] = localDay(new Date());
      localStorage.setItem(STORE, JSON.stringify(p));
      document.dispatchEvent(new CustomEvent("rcd-changed"));
    }
    return p;
  }
  // a day counts if you finished a reading or reviewed words (rcd-progress.rv, written by /review)
  function studyDays(p) {
    if (window.RCD_SRS) return RCD_SRS.studyDays(p);
    var days = {};
    Object.keys(p.done || {}).forEach(function (k) { days[p.done[k]] = 1; });
    return days;
  }
  function streak(p) {
    var days = studyDays(p);
    var s = 0, d = new Date();
    if (!days[localDay(d)]) d.setDate(d.getDate() - 1); // today not read yet
    while (days[localDay(d)]) { s++; d.setDate(d.getDate() - 1); }
    return s;
  }

  /* ---------- word review: "N due today" wherever the page asks for it ----------
   * [data-srs-due] gets the number, [data-srs-due-t] a sentence, #nav-review (account menu) both.
   * Counts come from localStorage (no network); auth.js refreshes the cards on pages that show them. */
  function srsCards() {
    try { return (JSON.parse(localStorage.getItem("rcd-srs")) || {}).c || {}; } catch (e) { return {}; }
  }
  function dueToday() {
    return window.RCD_SRS ? RCD_SRS.queue(wget(), srsCards(), localDay(new Date())).total : 0;
  }
  function paintDue() {
    var n = dueToday(), nw = wget().length;
    var txt = !nw ? "Star words to start" : n ? n + (n === 1 ? " word" : " words") + " due today" : "All caught up";
    document.querySelectorAll("[data-srs-due]").forEach(function (el) { el.textContent = n; });
    document.querySelectorAll("[data-srs-due-t]").forEach(function (el) { el.textContent = txt; });
    document.querySelectorAll("[data-srs-has]").forEach(function (el) { el.hidden = !n; });
    var nr = document.getElementById("nav-review");
    if (nr) {
      var sub = nr.querySelector(".nd-t i"), b = nr.querySelector(".nd-cnt");
      if (sub) sub.textContent = txt;
      if (b) { b.textContent = n > 99 ? "99+" : n ? String(n) : ""; b.hidden = !n; }
    }
  }
  window.RCD_PAINT_DUE = paintDue;
  document.addEventListener("rcd-changed", paintDue);
  document.addEventListener("rcd-srs-synced", paintDue);

  /* ---------- wordbook store ---------- */
  var WSTORE = "rcd-words";
  // the sentence a word is starred from (shown on the back of its review card): zh, en, reading slug, sentence index
  function sentenceOf(w) {
    var sent = w && w.closest && w.closest(".sent");
    if (!sent) return null;
    var zl = sent.querySelector(".zh-line"), el = sent.querySelector(".en-line");
    var m = location.pathname.match(/\/texts\/([^/.]+)/);
    var au = zl && zl.getAttribute("data-audio"), k = au && au.match(/\/(\d+)\.mp3$/);
    var o = { x: ((zl && zl.getAttribute("data-say")) || "").slice(0, 200), xe: ((el && el.textContent) || "").slice(0, 300) };
    if (!o.x) return null;
    if (m) o.s = m[1];
    if (k) o.k = +k[1];
    return o;
  }
  function wget() {
    try { return JSON.parse(localStorage.getItem(WSTORE)) || []; }
    catch (e) { return []; }
  }
  function whas(z) { return wget().some(function (w) { return w.z === z; }); }
  function wtoggle(z, p, e, from) {
    var l = wget();
    var i = l.findIndex(function (w) { return w.z === z; });
    if (i >= 0) { l.splice(i, 1); }
    else if (p !== undefined && p !== null) {
      var it = { z: z, p: p, e: e };
      if (from) Object.keys(from).forEach(function (k) { it[k] = from[k]; });
      l.push(it);
    }
    localStorage.setItem(WSTORE, JSON.stringify(l));
    document.dispatchEvent(new CustomEvent("rcd-changed"));
    return i < 0;
  }
  // static star buttons (words page)
  document.querySelectorAll(".wstar[data-z][data-p]").forEach(function (b) {
    if (whas(b.getAttribute("data-z"))) { b.classList.add("saved"); b.textContent = "★"; }
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      var s = wtoggle(b.getAttribute("data-z"), b.getAttribute("data-p"),
                      b.getAttribute("data-e"));
      b.classList.toggle("saved", s);
      b.textContent = s ? "★" : "☆";
    });
  });

  paintDue();   // (here, after the wordbook store above is set up)

  /* ---------- cached auth state: paint signed-in UI before Firebase loads ---------- */
  var authBtn0 = document.getElementById("t-auth");
  try {
    var cachedUser = localStorage.getItem("rcd-auth");
    var lbl0 = document.getElementById("acct-lbl");
    if (cachedUser && lbl0) lbl0.textContent = cachedUser;
    var ava0 = document.querySelector(".acct-ava"), photo0 = localStorage.getItem("rcd-auth-photo");
    if (cachedUser && ava0) {
      ava0.textContent = cachedUser.charAt(0).toUpperCase();
      if (photo0 && /^https:\/\//.test(photo0)) {
        ava0.setAttribute("data-photo", photo0);
        var im0 = new Image(); im0.alt = ""; im0.referrerPolicy = "no-referrer";
        im0.onload = function () {
          if (ava0.getAttribute("data-photo") !== photo0) return;   // auth.js repainted meanwhile
          ava0.textContent = ""; ava0.appendChild(im0); ava0.classList.add("has-photo");
        };
        im0.src = photo0;
      }
    }
    if (authBtn0 && cachedUser) authBtn0.hidden = true;
    // a teacher's "Homework" item is their dashboard (auth.js re-checks after sign in)
    if (cachedUser && localStorage.getItem("rcd-teacher") === "1") {
      var hw0 = document.getElementById("nav-hw");
      if (hw0) {
        hw0.setAttribute("href", hw0.getAttribute("href").replace(/homework(\.html)?$/, "teacher$1"));
        hw0.querySelector("b").textContent = "Teacher dashboard";
        hw0.querySelector("i").textContent = "Assign and review homework";
        hw0.querySelector(".nd-i").textContent = "🍎";
      }
    }
  } catch (e) {}

  /* ---------- mobile nav drawer ---------- */
  var burger = document.getElementById("nav-burger");
  var navMenu = document.getElementById("nav-menu");
  var navBack = document.getElementById("nav-backdrop");
  var navClose = document.getElementById("nav-close");
  function closeNav() {
    if (navMenu) navMenu.classList.remove("open");
    if (navBack) navBack.classList.remove("show");
  }
  if (burger && navMenu) {
    burger.addEventListener("click", function () {
      navMenu.classList.add("open");
      if (navBack) navBack.classList.add("show");
    });
    if (navBack) navBack.addEventListener("click", closeNav);
    if (navClose) navClose.addEventListener("click", closeNav);
    navMenu.querySelectorAll("a, #t-auth").forEach(function (a) {
      a.addEventListener("click", closeNav);
    });
  }

  /* ---------- theme toggle ---------- */
  var tt = document.getElementById("t-theme");
  if (tt) {
    var tti = document.getElementById("t-theme-i") || tt;
    if (document.documentElement.getAttribute("data-theme") === "dark") tti.textContent = "☀️";
    tt.addEventListener("click", function () {
      var dark = document.documentElement.getAttribute("data-theme") !== "dark";
      if (dark) document.documentElement.setAttribute("data-theme", "dark");
      else document.documentElement.removeAttribute("data-theme");
      tti.textContent = dark ? "☀️" : "🌙";
      try { localStorage.setItem("rcd-theme", dark ? "dark" : "light"); } catch (e) {}
    });
  }

  /* ---------- top progress bar while the next page loads ---------- */
  var pgbar = document.createElement("div");
  pgbar.id = "pgbar";
  document.body.appendChild(pgbar);
  document.addEventListener("click", function (e) {
    var a = e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey) return;
    if (a.origin !== location.origin) return;
    if (a.pathname === location.pathname && a.hash) return;
    pgbar.classList.add("on");
  });
  // bfcache 返回时页面不重载,得手动把进度条收掉
  window.addEventListener("pageshow", function () { pgbar.classList.remove("on"); });

  /* ---------- quiz ---------- */
  var quiz = document.getElementById("quiz");
  if (quiz) {
    var qitems = quiz.querySelectorAll(".qitem");
    var answered = 0, correctN = 0, picks = [];
    qitems.forEach(function (it, qi) {
      var c = parseInt(it.getAttribute("data-c"), 10);
      var opts = it.querySelectorAll(".qopt");
      opts.forEach(function (o, i) {
        o.addEventListener("click", function () {
          if (it.classList.contains("ans")) return;
          it.classList.add("ans");
          picks[qi] = i;
          if (i === c) { o.classList.add("ok"); correctN++; }
          else { o.classList.add("bad"); opts[c].classList.add("ok"); }
          answered++;
          if (answered === qitems.length) {
            var slug = location.pathname.split("/").pop().replace(".html", "");
            var p = markDone(slug);
            // 作业模块(classroom.js)在这里收成绩
            document.dispatchEvent(new CustomEvent("rcd-quiz", { detail: {
              slug: slug, correct: correctN, total: qitems.length, picks: picks } }));
            var r = document.getElementById("qresult");
            r.hidden = false;
            r.innerHTML = "You got <b>" + correctN + " / " + qitems.length +
              "</b> &nbsp;·&nbsp; ✓ Reading finished &nbsp;·&nbsp; 🔥 " +
              streak(p) + "-day streak";
            if (window.RCD_NEXT) {
              r.innerHTML += '<a class="next-cta" href="' + RCD_NEXT.url + '">' +
                '<span class="nc-k">🎉 Keep going</span>' +
                '<span class="nc-t">Next: ' + RCD_NEXT.zh + ' · ' + RCD_NEXT.en +
                '</span><span class="nc-a">读 →</span></a>';
            }
            try { r.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
          }
        });
      });
    });
  }

  /* ---------- progress annotations on index ---------- */
  var idxCards = document.querySelectorAll(".card[href]");
  if (idxCards.length) {
    var prog = pget(), doneCount = 0;
    idxCards.forEach(function (c) {
      var slug = (c.getAttribute("href") || "").split("/").pop().replace(".html", "");
      if (prog.done[slug]) {
        doneCount++;
        c.classList.add("done");
        var m = c.querySelector(".meta");
        if (m) {
          var f = document.createElement("span");
          f.className = "done-flag";
          f.textContent = "✓ Read";
          m.insertBefore(f, m.querySelector(".go"));
        }
      }
    });
    if (doneCount > 0) {
      var bar = document.createElement("div");
      bar.className = "progress-strip";
      bar.innerHTML = '<span class="fire">🔥 ' + streak(prog) +
        "-day streak</span><span>" + doneCount + " / " + idxCards.length +
        ' readings finished</span><a class="ps-link" href="progress">🏆 View →</a>';
      var anchorEl = document.getElementById("lvlgrid") ||
        document.querySelector(".cards");
      if (anchorEl) anchorEl.parentNode.insertBefore(bar, anchorEl);
    }
  }

  /* ---------- hero carousel on index ---------- */
  var track = document.getElementById("hero-track");
  if (track) {
    var dots = document.querySelectorAll("#hero-dots .dot");
    var n = track.children.length, idx = 0, timer = null;
    function go(i) {
      idx = (i + n) % n;
      track.scrollTo({ left: idx * track.clientWidth, behavior: "smooth" });
    }
    function sync() {
      var i = Math.round(track.scrollLeft / track.clientWidth);
      idx = Math.max(0, Math.min(n - 1, i));
      dots.forEach(function (d, k) { d.classList.toggle("on", k === idx); });
    }
    track.addEventListener("scroll", function () { requestAnimationFrame(sync); },
      { passive: true });
    dots.forEach(function (d, k) {
      d.addEventListener("click", function () { go(k); restart(); });
    });
    function restart() {
      if (timer) clearInterval(timer);
      timer = setInterval(function () { go(idx + 1); }, 5000);
    }
    // pause while the user is interacting
    track.addEventListener("touchstart", function () {
      if (timer) clearInterval(timer);
    }, { passive: true });
    track.addEventListener("touchend", restart, { passive: true });
    track.addEventListener("mouseenter", function () {
      if (timer) clearInterval(timer);
    });
    track.addEventListener("mouseleave", restart);
    restart();
  }

  /* ---------- level filter + search (index & words pages) ---------- */
  var chips = document.querySelectorAll(".lvl-chip");
  var searchEl = document.getElementById("search");
  var seg = document.querySelector(".seg");
  var segInd = document.querySelector(".seg-ind");
  function moveInd() {
    if (!segInd || !seg) return;
    var on = document.querySelector(".lvl-chip.on");
    if (!on) return;
    segInd.style.left = on.offsetLeft + "px";
    segInd.style.width = on.offsetWidth + "px";
    segInd.style.background =
      "var(--lvl" + (on.getAttribute("data-l") || "0") + ")";
    seg.classList.add("hasind");
    segInd.classList.add("ready");
    // 窄屏上 tab 条会横向溢出,把当前级别滚到可视区中间,不然像消失了一样
    if (seg.scrollWidth > seg.clientWidth) {
      seg.scrollLeft = Math.max(0,
        on.offsetLeft - (seg.clientWidth - on.offsetWidth) / 2);
    }
  }
  function applyFilters(animate) {
    var onChip = document.querySelector(".lvl-chip.on");
    var l = onChip ? onChip.getAttribute("data-l") : "0";
    var q = searchEl ? searchEl.value.trim().toLowerCase() : "";
    var shown = [];
    document.querySelectorAll("[data-search]").forEach(function (el) {
      var okL = l === "0" || el.getAttribute("data-l") === l;
      var okQ = !q || (el.getAttribute("data-search") || "").indexOf(q) >= 0;
      var ok = okL && okQ;
      el.style.display = ok ? "" : "none";
      if (ok) shown.push(el);
    });
    // 卡片直接显示 —— 逐张 stagger 淡入在桌面端(一屏十几张)观感是"一卡一卡"
  }
  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      if (c.classList.contains("on")) return;
      chips.forEach(function (x) { x.classList.remove("on"); });
      c.classList.add("on");
      moveInd();
      c.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      applyFilters(true);
    });
  });
  if (searchEl) searchEl.addEventListener("input", function () {
    // home page: search reveals the (otherwise hidden) full list,
    // and tucks the level grid / today's pick away while typing
    var res = document.getElementById("search-results");
    if (res) {
      var q = !!searchEl.value.trim();
      res.hidden = !q;
      var lg = document.getElementById("lvlgrid");
      if (lg) lg.hidden = q;
      var tw = document.getElementById("today-wrap");
      if (tw) tw.hidden = q || !tw.dataset.filled;
      // 搜索时把首页的内容区块让开,只留结果
      ["latest-wrap", "home-how", "home-faq"].forEach(function (id) {
        var e = document.getElementById(id);
        if (e) e.hidden = !!q;
      });
    }
    applyFilters(false);
  });
  if (segInd) {
    moveInd();
    window.addEventListener("resize", moveInd);
    setTimeout(moveInd, 300);   // re-measure once webfonts settle
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveInd);
  }

  /* ---------- word rows expand to examples & usage (words + wordbook) ----------
     Detail HTML is built lazily from assets/word-examples.json on first tap;
     inlining it at build time made words.html balloon past 1 MB. */
  var WEX = null, wexWaiters = [];
  if (document.querySelector(".wlist")) {
    fetch("assets/word-examples.json")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        WEX = d;
        wexWaiters.forEach(function (f) { f(); });
        wexWaiters = [];
      }).catch(function () {});
  }
  function wexSentence(idx, hlWord) {
    var s = WEX.s[idx];
    var zh = s[0].map(function (tk) {
      if (tk.length === 1) return tk[0];
      var r = "<ruby>" + tk[0] + "<rt>" + tk[1] + "</rt></ruby>";
      return tk[0] === hlWord ? "<b>" + r + "</b>" : r;
    }).join("");
    return { zh: zh, en: s[1], slug: s[2], title: s[3] };
  }
  function wexFirstEx(z) {
    var d = WEX && WEX.w && WEX.w[z];
    return (d && d.ex.length) ? wexSentence(d.ex[0], z) : null;
  }
  function wexDetail(z) {
    var d = WEX && WEX.w && WEX.w[z];
    if (!d || (!d.ex.length && !d.us.length)) return "";
    var h = '<div class="vdetail">';
    d.us.forEach(function (u) {
      h += '<div class="vuse"><b>' + u[0] + "</b> " + u[1] + "</div>";
    });
    d.ex.forEach(function (i) {
      var e = wexSentence(i, z);
      h += '<div class="vex"><span class="vex-zh">' + e.zh +
        '</span><span class="vex-en">' + e.en +
        '</span><a class="vex-src" href="texts/' + e.slug + '">《' +
        e.title + "》→</a></div>";
    });
    return h + "</div>";
  }
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("button, a")) return;
    var it = e.target.closest ? e.target.closest(".vitem.vx") : null;
    if (!it) return;
    if (it.querySelector(".vdetail")) { it.classList.toggle("open"); return; }
    var z = (it.querySelector(".vzh") || {}).textContent || "";
    var open = function () {
      var h = wexDetail(z);
      if (h) { it.insertAdjacentHTML("beforeend", h); it.classList.add("open"); }
    };
    if (WEX) open(); else wexWaiters.push(open);
  });

  /* ---------- today's picks: swipeable card stack (index only) ---------- */
  var todaySlot = document.getElementById("today-slot");
  if (idxCards.length && todaySlot) {
    var day = Math.floor(Date.now() / 86400000);
    var COUNT = Math.min(5, idxCards.length);
    var stack = [];
    for (var k = 0; k < COUNT; k++) {
      var src = idxCards[(day + k * 13) % idxCards.length];
      var cl = src.cloneNode(true);
      cl.classList.add("tcard");
      todaySlot.appendChild(cl);
      stack.push(cl);
    }
    var tflag = document.createElement("span");
    tflag.className = "today-flag";
    tflag.textContent = "📖 Today";
    stack[0].appendChild(tflag);
    var dotsEl = document.getElementById("today-dots");
    var order = stack.slice();
    function layoutStack() {
      order.forEach(function (el, i) {
        el.style.zIndex = 20 - i;
        el.style.transform = "translateY(" + (-i * 9) + "px) scale(" + (1 - i * 0.04) + ")";
        el.style.opacity = i > 2 ? "0" : "1";
        el.style.pointerEvents = i === 0 ? "" : "none";
      });
      if (dotsEl) {
        dotsEl.innerHTML = stack.map(function (el) {
          return '<i class="' + (el === order[0] ? "on" : "") + '"></i>';
        }).join("");
      }
    }
    // 高度由第一张卡决定(卡是绝对定位)
    var sizeStack = function () {
      todaySlot.style.height = (stack[0].offsetHeight + 14) + "px";
    };
    setTimeout(sizeStack, 50);
    window.addEventListener("resize", sizeStack);
    layoutStack();
    var tw = document.getElementById("today-wrap");
    if (tw) { tw.hidden = false; tw.dataset.filled = "1"; setTimeout(sizeStack, 100); }

    // 拖拽切换(pointer 事件覆盖触屏+鼠标)
    var drag = null, suppressClick = false;
    todaySlot.addEventListener("pointerdown", function (e) {
      var top = order[0];
      if (!top.contains(e.target)) return;
      drag = { x: e.clientX, dx: 0, el: top, moved: false };
      top.style.transition = "none";
      try { drag.el.setPointerCapture(e.pointerId); } catch (err) {}
    });
    todaySlot.addEventListener("pointermove", function (e) {
      if (!drag) return;
      drag.dx = e.clientX - drag.x;
      if (Math.abs(drag.dx) > 8) drag.moved = true;
      drag.el.style.transform = "translateX(" + drag.dx + "px) rotate(" + drag.dx * 0.04 + "deg)";
    });
    function endDrag(e) {
      if (!drag) return;
      var d = drag; drag = null;
      d.el.style.transition = "";
      if (d.moved) {
        suppressClick = true;
        setTimeout(function () { suppressClick = false; }, 80);
      }
      if (Math.abs(d.dx) > 70) {
        d.el.style.transform = "translateX(" + (d.dx > 0 ? 520 : -520) + "px) rotate(" + d.dx * 0.08 + "deg)";
        d.el.style.opacity = "0";
        setTimeout(function () {
          order.push(order.shift());
          layoutStack();
        }, 240);
      } else {
        layoutStack();
      }
    }
    todaySlot.addEventListener("pointerup", endDrag);
    todaySlot.addEventListener("pointercancel", endDrag);
    // 拖动过的那次抬手不算点击(否则一松手就跳转)
    todaySlot.addEventListener("click", function (e) {
      if (suppressClick) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  /* ---------- home level cards: fill read-progress ---------- */
  var lvlCards = document.querySelectorAll(".lvlcard[data-l]");
  if (lvlCards.length) {
    var lp = pget(), byLvl = {};
    Object.keys(lp.done || {}).forEach(function (s) {
      var l = (window.RCD_LEVELS || {})[s];
      if (l) byLvl[l] = (byLvl[l] || 0) + 1;
    });
    lvlCards.forEach(function (c) {
      var l = c.getAttribute("data-l"), n = +c.getAttribute("data-n") || 0;
      var d = byLvl[l] || 0;
      if (!d) return;
      var t = c.querySelector(".lv-done");
      if (t) t.textContent = d + " / " + n + " read";
      var b = c.querySelector(".lv-bar i");
      if (b) b.style.width = (n ? Math.min(100, Math.round(d / n * 100)) : 0) + "%";
    });
  }

  /* ---------- progress page: stats, badges, calendar ---------- */
  var pgBadges = document.getElementById("pg-badges");
  if (pgBadges) {
    var pp = pget(), doneMap = pp.done || {};
    var doneSlugs = Object.keys(doneMap);
    var doneN = doneSlugs.length, wordsN = wget().length;
    var dayCount = {}, rvMap = pp.rv || {};
    doneSlugs.forEach(function (s) {
      dayCount[doneMap[s]] = (dayCount[doneMap[s]] || 0) + 1;
    });
    var studied = studyDays(pp);
    function nextDay(s) {
      var d = new Date(s + "T00:00:00");
      d.setDate(d.getDate() + 1);
      return localDay(d);
    }
    var ds = Object.keys(studied).sort();
    var best = 0, run = 0, prev = null;
    ds.forEach(function (d) {
      run = (prev && nextDay(prev) === d) ? run + 1 : 1;
      best = Math.max(best, run);
      prev = d;
    });
    var curStreak = streak(pp);
    var lvlDone = {};
    doneSlugs.forEach(function (s) {
      var l = (window.RCD_LEVELS || {})[s];
      if (l) lvlDone[l] = (lvlDone[l] || 0) + 1;
    });
    var totals = window.RCD_TOTALS || {};

    document.getElementById("pg-stats").innerHTML = [
      ["🔥", curStreak, "day streak"],
      ["🏅", best, "best streak"],
      ["📖", doneN, "readings done"],
      ["⭐", wordsN, "words saved"],
    ].map(function (x) {
      return '<div class="stat"><div class="s-i">' + x[0] +
        '</div><div class="s-n">' + x[1] + '</div><div class="s-l">' +
        x[2] + "</div></div>";
    }).join("");

    function lvlBadge(l) {
      return (totals[l] || totals[String(l)]) &&
        (lvlDone[l] || 0) >= (totals[l] || totals[String(l)]);
    }
    var BD = [
      ["🌱", "First Read", "Finish your first reading", doneN >= 1],
      ["📖", "Reader", "Finish 5 readings", doneN >= 5],
      ["🐛", "Bookworm", "Finish 15 readings", doneN >= 15],
      ["🎓", "Scholar", "Finish 50 readings", doneN >= 50],
      ["🔥", "On Fire", "3-day reading streak", best >= 3],
      ["⚡", "Unstoppable", "7-day reading streak", best >= 7],
      ["🏆", "Iron Will", "30-day reading streak", best >= 30],
      ["⭐", "Collector", "Save 10 words", wordsN >= 10],
      ["💎", "Word Dragon", "Save 50 words", wordsN >= 50],
      ["🀄", "HSK 1 Complete", "Finish every HSK 1 reading", lvlBadge(1)],
      ["🎋", "HSK 2 Complete", "Finish every HSK 2 reading", lvlBadge(2)],
      ["🐉", "HSK 3 Complete", "Finish every HSK 3 reading", lvlBadge(3)],
    ];
    pgBadges.innerHTML = BD.map(function (b) {
      return '<div class="bd' + (b[3] ? " got" : "") + '"><div class="bd-i">' +
        b[0] + '</div><div class="bd-n">' + b[1] + '</div><div class="bd-d">' +
        b[2] + "</div></div>";
    }).join("");

    // word review card: due today + last 7 days + how much sticks
    var pgRv = document.getElementById("pg-review");
    function paintReview() {
      if (!pgRv || !window.RCD_SRS) return;
      var S = RCD_SRS, td = localDay(new Date()), p2 = pget(), ws = wget(), cs = srsCards();
      var q = S.queue(ws, cs, td), w7 = S.logStats(p2.rv, td, 7), w30 = S.logStats(p2.rv, td, 30);
      var nx = S.nextDue(ws, cs, td);
      var stat = function (v, l) { return '<div class="pr-s"><b>' + v + "</b><span>" + l + "</span></div>"; };
      pgRv.innerHTML = '<div class="pr-main"><div class="pr-n"><b>' + q.total + "</b><span>" + (q.total === 1 ? "word" : "words") +
        " due today</span></div><p>" + (!ws.length ? "Star words while you read — they come back here, spaced so they stick."
          : q.total ? "A few minutes now keeps your streak going." : nx ? "All caught up. Next review " + (nx.day === S.addDays(td, 1) ? "tomorrow"
            : "on " + new Date(nx.day + "T00:00:00").toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" })) + "." : "All caught up.") +
        '</p><a class="tb-play pr-go" href="review.html">' + (q.total ? "Review now →" : "Open review") + "</a></div>" +
        '<div class="pr-stats">' + stat(w7.n, "reviewed this week") + stat(w30.ret == null ? "—" : w30.ret + "%", "remembered (30 days)") +
        stat(Object.keys(cs).filter(function (z) { return ws.some(function (w) { return w.z === z; }); }).length + " / " + ws.length, "words started") + "</div>";
    }
    paintReview();
    document.addEventListener("rcd-srs-synced", paintReview);
    var calEl = document.getElementById("pg-cal");
    var now = new Date(), vy = now.getFullYear(), vm = now.getMonth();
    function renderCal() {
      var first = new Date(vy, vm, 1);
      var startDow = first.getDay();
      var dim = new Date(vy, vm + 1, 0).getDate();
      var html = '<div class="cal-head"><button class="tbtn" id="cal-prev">←</button><b>' +
        first.toLocaleString("en", { month: "long" }) + " " + vy +
        '</b><button class="tbtn" id="cal-next">→</button></div><div class="cal-grid">' +
        ["S", "M", "T", "W", "T", "F", "S"].map(function (d) {
          return '<span class="cal-dow">' + d + "</span>";
        }).join("");
      for (var i = 0; i < startDow; i++) html += "<span></span>";
      for (var d = 1; d <= dim; d++) {
        var key = vy + "-" + String(vm + 1).padStart(2, "0") + "-" +
          String(d).padStart(2, "0");
        var n = dayCount[key] || 0, nr = (rvMap[key] || [])[0] || 0;
        var isToday = key === localDay(new Date());
        var tt = [n ? n + (n === 1 ? " reading" : " readings") : "", nr ? nr + (nr === 1 ? " word reviewed" : " words reviewed") : ""]
          .filter(Boolean).join(" · ");
        html += '<span class="cal-day' + (n || nr ? " on" : "") +
          (isToday ? " td" : "") + '"' +
          (tt ? ' title="' + tt + '"' : "") + ">" + d + "</span>";
      }
      calEl.innerHTML = html + "</div>";
      document.getElementById("cal-prev").onclick = function () {
        vm--; if (vm < 0) { vm = 11; vy--; } renderCal();
      };
      document.getElementById("cal-next").onclick = function () {
        vm++; if (vm > 11) { vm = 0; vy++; } renderCal();
      };
    }
    renderCal();
  }

  /* ---------- wordbook page ---------- */
  var wbList = document.getElementById("wb-list");
  if (wbList) {
    var practiceBtn = document.getElementById("wb-practice");
    var deck = document.getElementById("deck");
    var deckCard = document.getElementById("deck-card");
    var order = [], di = 0;
    function renderWb() {
      var l = wget();
      if (!l.length) {
        wbList.innerHTML = '<div class="wb-empty">No words saved yet — tap ☆ on any word while reading.</div>';
        return;
      }
      wbList.innerHTML = l.map(function (w) {
        return '<div class="vitem vx"><button class="s-play" data-say="' + w.z +
          '">🔊</button><div class="vtext"><span class="vzh">' + w.z +
          '</span><span class="vpy">' + w.p + '</span><span class="ven">' +
          w.e + '</span></div><span class="vmore"></span>' +
          '<button class="wstar saved" data-z="' + w.z +
          '">★</button></div>';
      }).join("");
      wbList.querySelectorAll(".s-play").forEach(function (b) {
        b.addEventListener("click", function (e) {
          e.stopPropagation(); speak(b.getAttribute("data-say"));
        });
      });
      wbList.querySelectorAll(".wstar").forEach(function (b) {
        b.addEventListener("click", function () {
          wtoggle(b.getAttribute("data-z")); renderWb();
        });
      });
    }
    renderWb();
    function showDeckCard(flip) {
      var w = order[di];
      var fx = flip ? wexFirstEx(w.z) : null;
      var ex = fx
        ? '<div class="dex">' + fx.zh + '<i>' + fx.en + '</i></div>'
        : "";
      deckCard.innerHTML = flip
        ? '<div class="dz">' + w.z + '</div><div class="dp">' + w.p +
          '</div><div class="de">' + w.e + '</div>' + ex
        : '<div class="dz">' + w.z + '</div><div class="dhint">Tap “Show answer”</div>';
      if (flip) speakWord(w.z);
    }
    if (practiceBtn) {
      practiceBtn.addEventListener("click", function () {
        var l = wget();
        if (!l.length) { alert("Save some words first — tap ☆ on any word while reading."); return; }
        order = l.slice().sort(function () { return Math.random() - 0.5; });
        di = 0; deck.hidden = false; wbList.hidden = true;
        practiceBtn.style.display = "none";
        showDeckCard(false);
      });
      document.getElementById("deck-flip").addEventListener("click", function () { showDeckCard(true); });
      document.getElementById("deck-next").addEventListener("click", function () {
        di = (di + 1) % order.length; showDeckCard(false);
      });
      document.getElementById("deck-close").addEventListener("click", function () {
        deck.hidden = true; wbList.hidden = false;
        practiceBtn.style.display = ""; renderWb();
      });
    }
  }

  /* ---------- outbound clicks (Preply / Facebook) ----------
     页面浏览量说明有人来了,这个说明有人被打动了 —— 记下点的是哪一处。 */
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href^="http"]');
    if (!a) return;
    var href = a.getAttribute("href") || "";
    var dest = href.indexOf("preply.com") >= 0 ? "preply"
             : href.indexOf("facebook.com") >= 0 ? "facebook" : "";
    if (!dest) return;
    // 点的是哪个位置:导航 / 课文尾 / 作者卡 / 页脚 / About
    var where = a.closest(".nav-menu") ? "nav"
              : a.closest("[data-place]") ? a.closest("[data-place]").getAttribute("data-place")
              : a.closest(".tutor-poster") ? ("poster-" + (a.closest(".tutor-poster").getAttribute("data-slot") || "x"))
              : a.closest(".ab-cta") ? "about-cta"
              : a.closest(".teacher-card") ? "about-header"
              : a.closest(".reader-foot") ? "reader-foot"
              : a.closest(".footer") ? "footer"
              : a.closest(".slide") ? "hero" : "other";
    try {
      if (window.gtag) gtag("event", "outbound_" + dest, { placement: where });
      if (window.plausible) plausible("Outbound: " + dest, { props: { placement: where } });
      // 自建埋点(CF Functions + D1)。sendBeacon 不阻塞跳转,失败就算了。
      if (navigator.sendBeacon) {
        var m = location.pathname.match(/\/texts\/hsk(\d)-/);
        var payload = JSON.stringify({
          dest: dest, placement: where, path: location.pathname,
          level: m ? m[1] : "",
          device: window.matchMedia("(max-width: 700px)").matches ? "m" : "d"
        });
        navigator.sendBeacon("/api/click",
          new Blob([payload], { type: "application/json" }));
      }
    } catch (err) {}
  }, true);
})();


/* ---------- tutor poster: 进入视口时浮现 ----------
   默认不加 class,禁用 JS 也照常显示;reduced-motion 由 CSS 那边兜底。 */
(function () {
  var posters = document.querySelectorAll(".tutor-poster");
  if (!posters.length) return;
  if (!("IntersectionObserver" in window) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  posters.forEach(function (el) { el.classList.add("tp-armed"); });
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      en.target.classList.add("tp-in");
      io.unobserve(en.target);
    });
  }, { threshold: .25, rootMargin: "0px 0px -8% 0px" });
  posters.forEach(function (el) { io.observe(el); });
})();


/* ---------- home video shelf: arrows + gentle auto-advance ----------
   The row is a native horizontal scroller (works with JS off, swipes on touch).
   JS adds: arrow buttons that page by the visible width and hide at the ends,
   and an auto-advance of one card every 4.5 s that pauses on hover / focus /
   hidden tab / off-screen and stops for good after the first manual scroll. */
(function () {
  var row = document.querySelector(".vrow");
  if (!row) return;
  var sc = row.querySelector(".vscroller"), track = row.querySelector(".vtrack");
  var prev = row.querySelector(".vprev"), next = row.querySelector(".vnext");
  var cards = track ? track.querySelectorAll(".vcard") : [];
  if (!sc || cards.length < 2) return;

  function step() { return cards[1].offsetLeft - cards[0].offsetLeft; }
  function maxLeft() { return sc.scrollWidth - sc.clientWidth - 1; }
  function update() {
    if (prev) prev.hidden = sc.scrollLeft <= 2;
    if (next) next.hidden = sc.scrollLeft >= maxLeft();
  }
  var programmatic = 0;
  function scrollTo(left) {
    programmatic = Date.now();
    sc.scrollTo({ left: Math.max(0, Math.min(left, maxLeft())), behavior: "smooth" });
  }
  function page(dir) {
    var s = step(), n = Math.max(1, Math.floor(sc.clientWidth / s));
    scrollTo(sc.scrollLeft + dir * n * s);
  }
  if (prev) prev.addEventListener("click", function () { stop(); page(-1); });
  if (next) next.addEventListener("click", function () { stop(); page(1); });
  sc.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  update();

  // auto-advance
  var timer = null, paused = false, onScreen = true;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var touch = window.matchMedia("(hover: none)").matches;
  function tick() {
    if (paused || !onScreen || document.hidden) return;
    if (sc.scrollLeft >= maxLeft()) scrollTo(0);
    else scrollTo(sc.scrollLeft + step());
  }
  function start() {
    if (reduce || touch || timer) return;
    timer = setInterval(tick, 4500);
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  row.addEventListener("mouseenter", function () { paused = true; });
  row.addEventListener("mouseleave", function () { paused = false; });
  row.addEventListener("focusin", function () { paused = true; });
  row.addEventListener("focusout", function () { paused = false; });
  // any manual scroll (wheel, drag, trackpad) ends the auto-advance
  ["wheel", "touchstart", "pointerdown"].forEach(function (ev) {
    sc.addEventListener(ev, stop, { passive: true });
  });
  sc.addEventListener("scroll", function () {
    if (Date.now() - programmatic > 900) stop();
  }, { passive: true });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (en) {
      onScreen = en[0].isIntersecting;
    }, { threshold: .4 }).observe(row);
  }
  start();
})();


/* ---------- header dropdowns (Explore, account): click/tap toggle (hover and focus are CSS) ---------- */
[["nav-drop", "nav-drop-btn"], ["nav-acct", "acct-btn"]].forEach(function (ids) {
  var d = document.getElementById(ids[0]), b = document.getElementById(ids[1]);
  if (!d || !b) return;
  b.addEventListener("click", function (e) {
    e.stopPropagation();
    // signed out: the account button goes straight to sign in
    var signin = document.getElementById("t-auth");
    if (ids[0] === "nav-acct" && signin && !signin.hidden && !document.documentElement.getAttribute("data-auth")) {
      signin.click();
      return;
    }
    var open = d.classList.toggle("open");
    b.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", function (e) {
    if (!d.contains(e.target)) { d.classList.remove("open"); b.setAttribute("aria-expanded", "false"); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { d.classList.remove("open"); b.setAttribute("aria-expanded", "false"); }
  });
});
