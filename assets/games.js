/* Read Mandarin —— 听力小游戏的界面。window.RCD_GAME 决定页面:
 *   "hub"        /games      入口:两张游戏卡 + 本机成绩
 *   "tones"      /tones      声调:听录音选声调(单字 → 双音节词 → 变调:3+3、不、一)
 *   "dictation"  /dictation  听写:听词或短句,打汉字或拼音
 * 判分全在 assets/games-core.js(window.RCD_GAMES,纯函数,node tests/games.test.mjs)。
 * 题库:assets/games-words.json(词、课文生词表、有录音的单音节、字的读音),句子 assets/games-sents.json(听写句子时才取)。
 * 音频只用站上的录音(audio/w、audio/py、audio/<课文>/<句>.mp3);生词本里没有录音的词才退回设备的中文语音。
 * 存储只在本机:localStorage rcd-games = { t: 声调成绩, d: 听写成绩, pref: 上次的选择, days: {日期: 局数} };
 * 收藏错词 = 写进 rcd-words(生词本)+ 发 rcd-changed,auth.js 登录时照常同步,词就进了 /review。不碰 Firestore。 */
(function () {
  "use strict";
  var G = window.RCD_GAMES, KIND = window.RCD_GAME || "hub";
  var ROOT = (document.body.getAttribute("data-audio-base") || "audio/").replace(/audio\/$/, "");
  var ROUND = 10;

  /* ================= helpers ================= */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function today() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }
  var LS = {
    get: function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Icons: Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Contributors — only the ones used here. */
  var ICONS = {
    "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    "book-open": '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
    "check": '<path d="M20 6 9 17l-5-5"/>',
    "circle-alert": '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
    "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
    "circle-x": '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    "circle-half": '<circle cx="12" cy="12" r="10"/><path d="M12 2a10 10 0 0 1 0 20z" fill="currentColor"/>',
    "delete": '<path d="M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m12 9 6 6"/><path d="m18 9-6 6"/>',
    "ear": '<path d="M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0"/><path d="M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4"/>',
    "flame": '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
    "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    "keyboard": '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
    "layers": '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
    "lightbulb": '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
    "play": '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
    "repeat": '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    "rotate-ccw": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    "skip-forward": '<path d="M21 4v16"/><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"/>',
    "sliders-horizontal": '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
    "snail": '<path d="M2 13a6 6 0 1 0 12 0 4 4 0 1 0-8 0 2 2 0 0 0 4 0"/><circle cx="10" cy="13" r="8"/><path d="M2 21h12c4.4 0 8-3.6 8-8V7a2 2 0 1 0-4 0v6"/><path d="M18 3 19.1 5.2"/><path d="M22 3 20.9 5.2"/>',
    "sparkles": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
    "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
    "target": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    "trophy": '<path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/>',
    "volume-2": '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
    "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
  };
  function ic(name, cls) {
    return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || "") + "</svg>";
  }
  function hasSL(tag) { return !!(window.customElements && customElements.get(tag)); }
  function tip(text, html) {
    return hasSL("sl-tooltip") ? '<sl-tooltip content="' + esc(text) + '" hoist>' + html + "</sl-tooltip>"
      : html.replace(/^<(\w+) /, '<$1 title="' + esc(text) + '" ');
  }
  function tTile(icon, label, value, sub, tone) {
    return '<div class="cl-tile' + (tone ? " tone-" + tone : "") + '"><div class="cl-tile-top"><span class="cl-tile-l">' + label + "</span>" +
      '<span class="cl-tile-i">' + ic(icon) + '</span></div><b class="cl-tile-v">' + value + "</b>" +
      '<span class="cl-tile-s">' + sub + "</span></div>";
  }
  function blank(icon, title, text, action) {
    return '<div class="cl-blank"><span class="cl-blank-i">' + ic(icon) + "</span><b>" + title + "</b>" +
      (text ? "<p>" + text + "</p>" : "") + (action || "") + "</div>";
  }
  function toast(msg, bad) {
    if (hasSL("sl-alert")) {
      var a = Object.assign(document.createElement("sl-alert"), { variant: bad ? "danger" : "success", closable: true, duration: bad ? 7000 : 3000 });
      a.className = "cl-alert";
      a.innerHTML = '<span slot="icon">' + ic(bad ? "circle-alert" : "circle-check") + "</span>";
      a.append(String(msg));
      document.body.appendChild(a);
      return a.toast();
    }
    var t = $("#cl-toast");
    if (!t) { t = document.createElement("div"); t.id = "cl-toast"; document.body.appendChild(t); }
    t.innerHTML = ic(bad ? "circle-alert" : "circle-check") + "<span>" + esc(msg) + "</span>";
    t.setAttribute("role", "status");
    t.className = "show" + (bad ? " bad" : "");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.className = ""; }, bad ? 6000 : 2800);
  }
  /** In-page confirm (Shoelace dialog, or a plain overlay if it didn't load) -> Promise<boolean>. */
  function confirmDlg(o) {
    return new Promise(function (resolve) {
      var done = false, m;
      var head = '<div class="cl-ask-h"><span class="cl-ask-ic">' + ic(o.icon || "info") + '</span><span class="cl-dlg-t">' + esc(o.title) + "</span></div>";
      var body = '<div class="cl-ask-b"><p>' + esc(o.body || "") + "</p></div>";
      var foot = '<div class="cl-ask-f"><button class="cl-btn cl-btn--ghost" data-ask="no">' + esc(o.cancel || "Cancel") + "</button>" +
        '<button class="cl-btn cl-btn--primary" data-ask="ok">' + esc(o.ok || "OK") + "</button></div>";
      function finish(v) { if (done) return; done = true; resolve(v); if (m) m.close(); }
      if (hasSL("sl-dialog")) {
        m = document.createElement("sl-dialog");
        m.className = "cl-dialog cl-dialog--sm";
        m.innerHTML = '<div slot="label" class="cl-dlg-h">' + head + "</div>" + body + '<div slot="footer">' + foot + "</div>";
        document.body.appendChild(m);
        m.addEventListener("sl-after-hide", function (e) { if (e.target !== m) return; if (!done) { done = true; resolve(false); } m.remove(); });
        m.close = function () { m.hide(); };
        m.addEventListener("sl-after-show", function () { $('[data-ask="ok"]', m).focus(); }, { once: true });
        requestAnimationFrame(function () { m.show(); });
      } else {
        m = document.createElement("div");
        m.className = "cl-modal cl-dialog--sm";
        m.innerHTML = '<div class="cl-mbox" role="dialog" aria-modal="true"><div class="cl-mhead"><div class="cl-dlg-h">' + head + "</div>" +
          '<button class="cl-btn cl-btn--ghost cl-ibtn" data-close aria-label="Close">' + ic("x") + "</button></div>" +
          '<div class="cl-mbody">' + body + '</div><div class="cl-mfoot">' + foot + "</div></div>";
        document.body.appendChild(m);
        var onKey = function (e) { if (e.key === "Escape") finish(false); };
        m.close = function () { m.remove(); document.removeEventListener("keydown", onKey); };
        document.addEventListener("keydown", onKey);
        m.addEventListener("click", function (e) { if (e.target === m || e.target.closest("[data-close]")) finish(false); });
        setTimeout(function () { $('[data-ask="ok"]', m).focus(); }, 30);
      }
      $('[data-ask="ok"]', m).addEventListener("click", function () { finish(true); });
      $('[data-ask="no"]', m).addEventListener("click", function () { finish(false); });
    });
  }
  // the account menu's "Sign out?" (auth.js) uses this dialog instead of the browser's confirm()
  window.RCD_CONFIRM = function (o) { return confirmDlg(Object.assign({ icon: "info" }, o)); };
  function dialogOpen() { return !!document.querySelector("sl-dialog[open], .cl-modal, #auth-modal.show"); }

  /* ================= stores ================= */
  var KEY = "rcd-games";
  function store() { var s = LS.get(KEY, {}); return s && typeof s === "object" ? s : {}; }
  var GK = { tones: "t", dictation: "d" };
  function statsOf(s, g) { var x = (s || store())[g] || {}; return { n: x.n | 0, q: x.q || 0, ok: x.ok || 0, best: x.best == null ? null : x.best, combo: x.combo | 0, last: x.last || "" }; }
  function wbList() { return LS.get("rcd-words", []).filter(function (w) { return w && w.z; }); }
  function inWb(z) { return wbList().some(function (w) { return w.z === z; }); }
  /** Star / unstar a word (same store and event as the ☆ on readings: auth.js syncs it, /review picks it up). */
  function toggleWb(it) {
    var l = LS.get("rcd-words", []), i = -1;
    for (var k = 0; k < l.length; k++) if (l[k] && l[k].z === it.z) { i = k; break; }
    if (i >= 0) l.splice(i, 1);
    else l.push({ z: it.z, p: it.sy.map(function (s) { return G.markSyl(s.b, s.t); }).join(""), e: it.e || "" });
    LS.set("rcd-words", l);
    document.dispatchEvent(new CustomEvent("rcd-changed"));
    return i < 0;
  }

  /* ================= data ================= */
  var dataP = null, sentP = null;
  function loadWords() {
    if (!dataP) dataP = fetch(ROOT + "assets/games-words.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
      d.words = d.w.map(function (r, i) { return { i: i, z: r[0], sy: G.sylls(r[0], r[1]), e: r[2], l: r[3] }; });
      d.byZ = {};
      d.words.forEach(function (w) { d.byZ[w.z] = w; });
      d.pySet = {};
      d.py.split(" ").forEach(function (k) { d.pySet[k] = 1; });
      return d;
    });
    return dataP;
  }
  function loadSents() {
    if (!sentP) sentP = fetch(ROOT + "assets/games-sents.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
      return d.s.map(function (r) { return { z: r[2], sy: G.sylls(r[2], r[3]), e: r[4], l: r[5], s: r[0], k: r[1], sent: true }; });
    });
    return sentP;
  }
  function wordUrl(z) { return ROOT + "audio/w/" + encodeURIComponent(z) + ".mp3"; }
  function audioOf(it) {
    if (it.py) return ROOT + "audio/py/" + encodeURIComponent(it.sy[0].b) + it.sy[0].t + ".mp3";
    if (it.sent) return ROOT + "audio/" + it.s + "/" + it.k + ".mp3";
    return it.tts ? "" : wordUrl(it.z);
  }
  /** "zǎo diǎn r" -> "zǎo diǎnr" (the erhua r is written on the syllable before it). */
  function pyLine(sy, tones) { return sy.map(function (s, i) { return G.markSyl(s.b, tones ? tones[i] : s.t); }).join(" ").replace(/ r(?= |$)/g, "r"); }
  function sayText(it) { return it.py ? G.markSyl(it.sy[0].b, it.sy[0].t) : it.z; }

  /* ================= audio ================= */
  var AU = { el: null, btns: [] };
  function playing(on) { $$(".gm-listen, [data-play]").forEach(function (b) { b.classList.toggle("is-playing", !!on && b === AU.btn); }); }
  function tts(text, rate) {
    if (!window.speechSynthesis || !text) return;
    try {
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text); u.lang = "zh-CN"; u.rate = rate < 1 ? 0.65 : 0.9;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  /** Play an item's recording (rate < 1 = slow, pitch kept). Recording missing -> the device's Chinese voice. */
  function play(it, rate, btn) {
    if (!it) return;
    var url = audioOf(it);
    if (!AU.el) {
      AU.el = new Audio();
      AU.el.preload = "auto";
      AU.el.addEventListener("playing", function () { playing(true); });
      AU.el.addEventListener("ended", function () { playing(false); });
      AU.el.addEventListener("pause", function () { playing(false); });
    }
    var a = AU.el;
    AU.btn = btn || $(".gm-listen");
    try { a.pause(); } catch (e) {}
    if (!url) { tts(sayText(it), rate); return; }
    if (a.getAttribute("src") !== url) a.setAttribute("src", url);
    else try { a.currentTime = 0; } catch (e) {}
    a.playbackRate = rate || 1;
    if ("preservesPitch" in a) a.preservesPitch = true;
    var p = a.play();
    if (p && p.catch) p.catch(function (e) { if (e && e.name !== "AbortError" && e.name !== "NotAllowedError") tts(sayText(it), rate); });
    a.onerror = function () { tts(sayText(it), rate); };
  }

  /* ================= tone contour drawing ================= */
  /** SVG path through Chao pitch points (1 low … 5 high) across width w, height h, inset pad. */
  function contourD(pts, w, h, padX, padY) {
    var y = function (v) { return padY + (5 - v) * (h - 2 * padY) / 4; };
    if (pts.length === 1) { var cx = w / 2; return "M" + (cx - 3) + " " + y(pts[0]) + "H" + (cx + 3); }
    var xs = pts.map(function (_, i) { return padX + i * (w - 2 * padX) / (pts.length - 1); });
    var d = "M" + xs[0].toFixed(1) + " " + y(pts[0]).toFixed(1);
    for (var i = 1; i < pts.length; i++) {
      var x0 = xs[i - 1], x1 = xs[i], y0 = y(pts[i - 1]), y1 = y(pts[i]), mx = (x0 + x1) / 2;
      d += " C" + mx.toFixed(1) + " " + y0.toFixed(1) + " " + mx.toFixed(1) + " " + y1.toFixed(1) + " " + x1.toFixed(1) + " " + y1.toFixed(1);
    }
    return d;
  }
  function miniContour(t, prev) {
    var pts = G.contour(t, prev);
    return '<svg class="gm-mc gm-mc-' + t + '" viewBox="0 0 36 24" aria-hidden="true"><path d="' + contourD(pts, 36, 24, 5, 4) + '"/></svg>';
  }
  /** The big comparison chart: the right contour solid, the learner's pick dashed when different. */
  function chart(want, got, prev) {
    var W = 120, H = 66, grid = "";
    for (var v = 1; v <= 5; v++) { var y = 6 + (5 - v) * (H - 12) / 4; grid += '<line x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '"/>'; }
    var p = '<path class="gm-ch-want" d="' + contourD(G.contour(want, prev), W, H, 14, 6) + '"/>';
    if (got && got !== want) p = '<path class="gm-ch-got" d="' + contourD(G.contour(got, prev), W, H, 14, 6) + '"/>' + p;
    return '<svg class="gm-chart" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true"><g class="gm-ch-grid">' + grid + "</g>" + p + "</svg>";
  }

  /* ================= hub ================= */
  function hub() {
    var s = store();
    $$("[data-gm-stat]").forEach(function (el) {
      var x = statsOf(s, el.getAttribute("data-gm-stat"));
      el.innerHTML = x.n ? ic("trophy") + "<span><b>" + x.n + "</b> " + (x.n === 1 ? "round" : "rounds") + " · best " + (x.best == null ? "—" : x.best + "%") +
        (x.combo ? " · combo " + x.combo : "") + "</span>" : ic("sparkles") + "<span>Not played yet — about 2 minutes a round</span>";
    });
  }

  /* ================= game (tones + dictation) ================= */
  var SRC_HSK = [1, 2, 3, 4, 5, 6];
  var LEVELS = {
    tones: [
      { k: "syl", zh: "单字", t: "Single syllables", d: "One syllable, one tone", tone: 3 },
      { k: "word", zh: "词语", t: "Two-syllable words", d: "Pick a tone for each half", tone: 2 },
      { k: "sandhi", zh: "变调", t: "Tone changes", d: "你好, 不是, 一个 — as they’re said", tone: 4 }
    ],
    dictation: [
      { k: "word", zh: "词语", t: "Words", d: "One word at a time", icon: "volume-2" },
      { k: "sent", zh: "句子", t: "Short sentences", d: "Whole lines from the readings", icon: "book-open" }
    ]
  };

  var Game = {
    boot: function () {
      var root = $("#gm-root");
      if (!root) return;
      this.root = root;
      this.kind = KIND;
      var pref = (store().pref || {})[GK[KIND]] || {};
      var q = new URLSearchParams(location.search);
      var src = q.get("src") || pref.src || "hsk1";
      var lv = q.get("level") || pref.lv || LEVELS[KIND][0].k;
      if (!LEVELS[KIND].some(function (l) { return l.k === lv; })) lv = LEVELS[KIND][0].k;
      this.cfg = { src: src, lv: lv };
      var self = this;
      document.addEventListener("keydown", function (e) { self.onKey(e); });
      document.addEventListener("rcd-srs-synced", function () { if (self.state === "setup") self.setup(); });
      loadWords().then(function (d) {
        self.data = d;
        if (!self.validSrc(self.cfg.src)) self.cfg.src = "hsk1";
        root.removeAttribute("aria-busy");
        self.setup();
      }).catch(function (e) {
        console.warn("games data failed", e);
        root.removeAttribute("aria-busy");
        root.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "The game couldn’t load", "Check your connection and refresh the page.",
          '<button class="cl-btn cl-btn--primary" onclick="location.reload()">' + ic("rotate-ccw") + "Try again</button>") + "</div>";
      });
    },
    validSrc: function (src) {
      if (src === "wb" || /^hsk[1-6]$/.test(src)) return true;
      var m = /^r:(.+)$/.exec(src || "");
      return !!(m && this.data.r.some(function (r) { return r[0] === m[1]; }));
    },
    savePref: function () {
      var s = store(); s.pref = s.pref || {}; s.pref[GK[this.kind]] = { src: this.cfg.src, lv: this.cfg.lv }; LS.set(KEY, s);
    },

    /* ---------- word sources ---------- */
    srcWords: function (src) {
      var d = this.data, m;
      if (src === "wb") {
        var out = [];
        wbList().forEach(function (w) {
          var it = d.byZ[w.z];
          if (it) { out.push(it); return; }
          // a word the site has no recording of (e.g. from a lesson note): the device voice reads it
          var hans = Array.from(w.z).filter(function (c) { return G.HAN.test(c); });
          if (!hans.length || hans.length !== Array.from(w.z).length || !w.p) return;
          var sp = G.splitPinyin(w.p, hans.length);
          if (sp) out.push({ z: w.z, sy: G.sylls(w.z, sp), e: w.e || "", l: 0, tts: true });
        });
        return out;
      }
      if ((m = /^hsk([1-6])$/.exec(src))) { var L = +m[1]; return d.words.filter(function (w) { return w.l === L; }); }
      if ((m = /^r:(.+)$/.exec(src))) {
        var r = d.r.filter(function (x) { return x[0] === m[1]; })[0];
        return r ? r[4].map(function (i) { return d.words[i]; }) : [];
      }
      return [];
    },
    srcLabel: function (src) {
      if (src === "wb") return "your wordbook";
      var m = /^hsk([1-6])$/.exec(src);
      if (m) return "HSK " + m[1];
      var r = this.reading(src);
      return r ? "“" + r[3] + "”" : "this reading";
    },
    reading: function (src) {
      var m = /^r:(.+)$/.exec(src || "");
      return m ? this.data.r.filter(function (x) { return x[0] === m[1]; })[0] : null;
    },
    /** Items the chosen level can draw from -> { items, extra: how many were topped up from the common list, sents: bool }. */
    pool: function (cfg) {
      var ws = this.srcWords(cfg.src), d = this.data, self = this;
      var clean = function (w) { return w.sy.length && w.sy.every(function (s) { return s.h && s.b !== "r"; }); };
      if (this.kind === "tones") {
        if (cfg.lv === "syl") {
          var one = ws.filter(function (w) { return clean(w) && w.sy.length === 1 && w.sy[0].t !== 5; });
          var seen = {}, py = [];
          one.forEach(function (w) { seen[w.sy[0].b + w.sy[0].t] = 1; });
          ws.forEach(function (w) {
            w.sy.forEach(function (s) {
              var k = s.b + s.t;
              if (s.t >= 1 && s.t <= 4 && d.pySet[k] && !seen[k]) { seen[k] = 1; py.push({ z: "", sy: [{ h: "", b: s.b, t: s.t }], e: "", py: true }); }
            });
          });
          return { items: one.concat(py), extra: 0 };
        }
        var two = ws.filter(function (w) { return clean(w) && w.sy.length === 2; });
        if (cfg.lv === "word") return { items: two, extra: 0 };
        var mine = two.filter(function (w) { return G.sandhi(w.sy); }), have = {};
        mine.forEach(function (w) { have[w.z] = 1; });
        if (mine.length >= ROUND) return { items: mine, extra: 0 };
        // top up with the common pairs (lowest HSK level first)
        var common = d.words.filter(function (w) { return !have[w.z] && w.l <= 3 && clean(w) && w.sy.length === 2 && G.sandhi(w.sy); });
        var add = shuffle(common).slice(0, Math.max(0, 40 - mine.length));
        return { items: mine.concat(add), extra: add.length, mine: mine.length };
      }
      if (cfg.lv === "sent") return { items: null, sents: true };
      var multi = ws.filter(function (w) { return w.sy.length >= 2 && w.sy.every(function (s) { return s.h; }); });
      var single = ws.filter(function (w) { return w.sy.length === 1 && w.sy[0].h; });
      void self;
      return { items: multi.length >= ROUND ? multi : multi.concat(single), extra: 0 };
    },
    /** Sentences for the source: a reading's own lines, an HSK level's, or (wordbook) the lines words were starred from, then lines using them. */
    sentPool: function (sents, src) {
      var m;
      if ((m = /^hsk([1-6])$/.exec(src))) { var L = +m[1]; return sents.filter(function (s) { return s.l === L; }); }
      if ((m = /^r:(.+)$/.exec(src))) return sents.filter(function (s) { return s.s === m[1]; });
      var wb = wbList(), from = {}, zs = [];
      wb.forEach(function (w) { if (w.s && w.k != null) from[w.s + "/" + w.k] = 1; if (w.z && w.z.length >= 2) zs.push(w.z); });
      var a = sents.filter(function (s) { return from[s.s + "/" + s.k]; });
      var b = sents.filter(function (s) { return !from[s.s + "/" + s.k] && zs.some(function (z) { return s.z.indexOf(z) >= 0; }); });
      return a.concat(shuffle(b).slice(0, 60));
    },

    /* ---------- setup ---------- */
    setup: function () {
      this.state = "setup";
      this.round = null;
      document.body.classList.remove("gm-on");
      var cfg = this.cfg, self = this, d = this.data, wbN = wbList().length;
      var chip = function (src, label, extra) {
        var on = cfg.src === src || (src === "r" && /^r:/.test(cfg.src));
        return '<button type="button" class="gm-chip' + (on ? " is-on" : "") + '" role="radio" aria-checked="' + on + '" data-src="' + src + '">' + label + (extra || "") + "</button>";
      };
      var chips = chip("wb", ic("star") + "My wordbook", '<i class="gm-chip-n">' + wbN + "</i>") +
        SRC_HSK.map(function (n) { return chip("hsk" + n, "HSK " + n); }).join("") + chip("r", ic("book-open") + "A reading");
      var r = this.reading(cfg.src), opts = "", lastL = 0;
      d.r.forEach(function (x) {
        if (x[1] !== lastL) { opts += (lastL ? "</optgroup>" : "") + '<optgroup label="HSK ' + x[1] + '">'; lastL = x[1]; }
        opts += '<option value="' + esc(x[0]) + '"' + (r && r[0] === x[0] ? " selected" : "") + ">" + esc(x[2] + " · " + x[3]) + "</option>";
      });
      opts += "</optgroup>";
      var lvHtml = LEVELS[this.kind].map(function (l) {
        var on = cfg.lv === l.k;
        var art = self.kind === "tones" ? '<span class="gm-opt-art">' + (l.k === "syl" ? miniContour(3) : l.k === "word" ? miniContour(2) + miniContour(4)
          : '<span class="gm-opt-zh2">你好</span>') + "</span>" : '<span class="gm-opt-art gm-opt-ic">' + ic(l.icon) + "</span>";
        return '<button type="button" class="gm-opt' + (on ? " is-on" : "") + '" role="radio" aria-checked="' + on + '" data-lv="' + l.k + '">' + art +
          '<span class="gm-opt-b"><span class="gm-opt-zh">' + l.zh + "</span><b>" + l.t + "</b><span>" + l.d + '</span><em class="gm-opt-n" data-n="' + l.k + '"></em></span>' +
          '<span class="gm-opt-tick">' + ic("check") + "</span></button>";
      }).join("");
      var st = statsOf(null, GK[this.kind]), acc = st.q ? Math.round(st.ok * 100 / st.q) : null;
      var h = '<section class="cl-panel gm-setup"><div class="gm-setup-in">' +
        '<div class="gm-field"><span class="gm-lbl" id="gm-src-l">Words from</span><div class="gm-chips" role="radiogroup" aria-labelledby="gm-src-l">' + chips + "</div>" +
        '<div class="gm-rsel"' + (/^r:/.test(cfg.src) || cfg.src === "r" ? "" : " hidden") + '><label class="sr-only" for="gm-reading">Reading</label>' +
        '<select class="cl-in gm-select" id="gm-reading"><option value="">Choose a reading…</option>' + opts + "</select></div></div>" +
        '<div class="gm-field"><span class="gm-lbl" id="gm-lv-l">' + (this.kind === "tones" ? "Level" : "What to write") + '</span><div class="gm-opts' + (this.kind === "dictation" ? " gm-opts2" : "") +
        '" role="radiogroup" aria-labelledby="gm-lv-l">' + lvHtml + "</div></div>" +
        '<div class="gm-go-row"><button class="cl-btn cl-btn--primary cl-btn--lg gm-go" id="gm-go">' + ic("play") + "Start round</button>" +
        '<span class="gm-go-meta" id="gm-meta"></span><span class="rv-hint"><kbd>Enter</kbd> to start</span></div>' +
        '<p class="gm-msg" id="gm-msg" hidden></p></div></section>' +
        '<div class="cl-tiles">' +
        tTile("trophy", "Rounds", st.n, st.last ? "Last played " + (st.last === today() ? "today" : st.last) : "None yet", st.n ? "ok" : "") +
        tTile("target", "Best score", st.best == null ? "—" : st.best + "<small>%</small>", "Best round so far", st.best >= 90 ? "ok" : "") +
        tTile("flame", "Best combo", st.combo, st.combo ? "Right in a row" : "Answer right in a row", st.combo >= 5 ? "warn" : "") +
        tTile("layers", "Accuracy", acc == null ? "—" : acc + "<small>%</small>", st.q ? Math.round(st.q) + " items answered" : "All rounds together", "") +
        "</div><p class=\"rv-note gm-note\">" + ic("info") + "<span>Scores stay on this device. Words you star go to your wordbook and " +
        '<a href="review.html">daily review</a>.</span></p>';
      this.root.innerHTML = h;
      $$("[data-src]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          var v = b.getAttribute("data-src");
          if (v === "r") {
            var sel = $("#gm-reading");
            cfg.src = sel.value ? "r:" + sel.value : "r";
            self.setup();
            if (!sel.value) setTimeout(function () { var s2 = $("#gm-reading"); if (s2) s2.focus(); }, 0);
            return;
          }
          cfg.src = v; self.savePref(); self.setup();
          var again = $('[data-src="' + v + '"]', self.root); if (again) again.focus();
        });
      });
      $("#gm-reading").addEventListener("change", function (e) {
        cfg.src = e.target.value ? "r:" + e.target.value : "r";
        if (e.target.value) self.savePref();
        self.setup();
        var s2 = $("#gm-reading"); if (s2) s2.focus();
      });
      $$("[data-lv]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          cfg.lv = b.getAttribute("data-lv"); self.savePref(); self.setup();
          var again = $('[data-lv="' + cfg.lv + '"]', self.root); if (again) again.focus();
        });
      });
      $("#gm-go").addEventListener("click", function () { self.start(); });
      this.paintCounts();
    },
    /** Item counts on the level cards and the start line; sentence counts wait for the sentence file. */
    paintCounts: function () {
      var self = this, cfg = this.cfg, go = $("#gm-go"), msg = $("#gm-msg"), meta = $("#gm-meta");
      var noSrc = cfg.src === "r";
      LEVELS[this.kind].forEach(function (l) {
        var el = $('[data-n="' + l.k + '"]', self.root);
        if (!el) return;
        if (noSrc) { el.textContent = ""; return; }
        var p = self.pool({ src: cfg.src, lv: l.k });
        if (p.sents) {
          el.textContent = "…";
          loadSents().then(function (ss) { var n = self.sentPool(ss, cfg.src).length; if (el.isConnected) el.textContent = n ? n + (n === 1 ? " sentence" : " sentences") : "None here"; }).catch(function () { el.textContent = ""; });
          return;
        }
        var n = p.items.length;
        el.textContent = p.extra ? (p.mine ? p.mine + " yours + common pairs" : "Common pairs") : n ? n + (self.kind === "tones" && l.k === "syl" ? " to hear" : n === 1 ? " word" : " words") : "None here";
      });
      var setMsg = function (t) { msg.hidden = !t; msg.innerHTML = t ? ic("info") + "<span>" + t + "</span>" : ""; };
      if (noSrc) { go.disabled = true; meta.textContent = ""; setMsg("Choose a reading above."); return; }
      var p = this.pool(cfg);
      var fill = function (n) {
        if (!go.isConnected) return;
        go.disabled = !n;
        meta.textContent = n ? Math.min(ROUND, n) + " items · about " + Math.max(1, Math.round(Math.min(ROUND, n) * (self.kind === "tones" ? 0.15 : 0.3))) + " min" : "";
        if (!n) setMsg(cfg.src === "wb" ? (wbList().length ? "None of your wordbook words fit this level yet — try another level, or an HSK level." :
          "Your wordbook is empty. Star words while you read (☆), or pick an HSK level.") : "Nothing for this level here — try another level or source.");
        else if (n < ROUND) setMsg("Only " + n + " " + (n === 1 ? "item" : "items") + " from " + esc(self.srcLabel(cfg.src)) + " fit this level, so the round is shorter.");
        else setMsg("");
      };
      if (p.sents) { go.disabled = true; loadSents().then(function (ss) { fill(self.sentPool(ss, cfg.src).length); }).catch(function () { fill(0); }); }
      else fill(p.items.length);
    },

    /* ---------- round ---------- */
    start: function (items) {
      var self = this;
      if (items) return this.begin(items);
      var p = this.pool(this.cfg);
      if (p.sents) {
        var go = $("#gm-go");
        if (go) { go.disabled = true; go.classList.add("is-busy"); }
        return loadSents().then(function (ss) { self.begin(shuffle(self.sentPool(ss, self.cfg.src)).slice(0, ROUND)); })
          .catch(function () { toast("Couldn’t load the sentences — check your connection", true); self.setup(); });
      }
      if (!p.items || !p.items.length) return;
      var pick = shuffle(p.items);
      if (this.kind === "tones" && this.cfg.lv === "syl") {
        // mix: up to half of the round from one-character words, the rest single syllables
        var ws = pick.filter(function (x) { return !x.py; }), ps = pick.filter(function (x) { return x.py; });
        var nw = Math.min(ws.length, Math.max(ROUND - ps.length, Math.ceil(ROUND / 2)));
        pick = shuffle(ws.slice(0, nw).concat(ps.slice(0, ROUND - nw)));
      }
      this.begin(pick.slice(0, ROUND));
    },
    begin: function (items) {
      if (!items.length) return this.setup();
      this.state = "play";
      this.round = { items: items, i: -1, res: [], combo: 0, best: 0, t0: Date.now(), lv: this.cfg.lv };
      document.body.classList.add("gm-on");
      var dots = items.map(function () { return "<li></li>"; }).join("");
      this.root.innerHTML = '<div class="gm-play">' +
        '<div class="gm-bar">' + tip("End the round (Esc)", '<button class="cl-btn cl-btn--ghost cl-btn--sm gm-exit" id="gm-exit">' + ic("x") + "<span>End</span></button>") +
        '<ol class="gm-dots" aria-label="Progress">' + dots + "</ol>" +
        '<span class="gm-combo" id="gm-combo" aria-live="polite" hidden></span>' +
        '<span class="gm-count" id="gm-count"></span></div>' +
        '<article class="gm-card" id="gm-card"></article>' +
        '<p class="rv-keys gm-keys" id="gm-keys"></p></div>';
      var self = this;
      $("#gm-exit").addEventListener("click", function () { self.end(); });
      this.next();
      window.scrollTo({ top: 0, behavior: "auto" });
    },
    next: function () {
      var R = this.round;
      clearTimeout(this.autoT);
      R.i++;
      if (R.i >= R.items.length) return this.summary();
      R.answered = false; R.picks = []; R.hint = false;
      var it = R.items[R.i];
      $("#gm-count").innerHTML = "<b>" + (R.i + 1) + "</b> / " + R.items.length;
      $$(".gm-dots li", this.root).forEach(function (li, k) { li.classList.toggle("is-cur", k === R.i); });
      var card = $("#gm-card");
      card.className = "gm-card";
      card.innerHTML = this.kind === "tones" ? this.toneCard(it) : this.dictCard(it);
      void card.offsetWidth; card.classList.add("is-in");
      this.bindCard(it);
      $("#gm-keys").innerHTML = this.keysHtml();
      play(it, 1);
    },
    badge: function (it) {
      if (this.kind === "tones") return it.py ? "Syllable" : it.sy.length === 1 ? "One character" : this.round.lv === "sandhi" ? "Tone change" : "Two-syllable word";
      var n = it.sy.length;
      return (it.sent ? "Sentence · " : "Word · ") + n + (n === 1 ? " character" : " characters");
    },
    cardTop: function (it) {
      return '<div class="gm-card-top"><span class="cl-badge gm-tag">' + esc(this.badge(it)) + "</span>" +
        '<div class="gm-aud">' + tip("Slow (S)", '<button class="cl-btn cl-btn--sm gm-slow" id="gm-slow" aria-label="Play slowly">' + ic("snail") + "<span>Slow</span></button>") + "</div></div>" +
        '<button class="gm-listen" id="gm-listen" aria-label="Play again (Space)"><span class="gm-ring" aria-hidden="true"></span><span class="gm-ring gm-ring2" aria-hidden="true"></span>' + ic("volume-2") + "</button>" +
        '<span class="gm-listen-l">Tap to hear it again</span>';
    },

    /* ---------- tone card ---------- */
    toneCard: function (it) {
      var slots = it.sy.map(function (s, i) {
        return '<button type="button" class="gm-slot' + (i === 0 ? " is-act" : "") + '" data-slot="' + i + '" aria-label="Syllable ' + (i + 1) + ": " + esc(s.b) + '">' +
          '<span class="gm-slot-py">' + esc(s.b) + '</span><span class="gm-slot-t" aria-hidden="true">?</span></button>';
      }).join('<span class="gm-slot-sep" aria-hidden="true"></span>');
      var pick = [1, 2, 3, 4, 5].map(function (t) {
        return '<button type="button" class="gm-tb gm-tb' + t + '" data-t="' + t + '"><span class="gm-tb-c">' + miniContour(t, 1) + "</span>" +
          "<b>" + (t === 5 ? "0 / 5" : t) + "</b><span>" + G.TONE_NAMES[t] + "</span><kbd>" + t + "</kbd></button>";
      }).join("");
      return this.cardTop(it) + '<div class="gm-slots" id="gm-slots">' + slots + "</div>" +
        '<div class="gm-act" id="gm-act"><div class="gm-tbs" role="group" aria-label="Pick the tone">' + pick + "</div></div>";
    },
    /* ---------- dictation card ---------- */
    dictCard: function (it) {
      return this.cardTop(it) +
        '<div class="gm-act" id="gm-act"><form class="gm-dq" id="gm-form" autocomplete="off" onsubmit="return false">' +
        '<label class="sr-only" for="gm-in">What did you hear?</label>' +
        '<input class="gm-in" id="gm-in" type="text" lang="zh-CN" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ' +
        'enterkeyhint="done" placeholder="' + (it.sent ? "Type the sentence…" : "你好 or ni3 hao3") + '">' +
        '<button type="button" class="cl-btn cl-btn--primary gm-check" id="gm-check">' + ic("check") + "Check</button></form>" +
        '<div class="gm-dtools"><button type="button" class="cl-btn cl-btn--ghost cl-btn--sm" id="gm-hint">' + ic("lightbulb") + "<span>Meaning</span></button>" +
        '<span class="gm-hint-t" id="gm-hint-t" hidden></span>' +
        '<button type="button" class="cl-btn cl-btn--ghost cl-btn--sm gm-skip" id="gm-skip">' + ic("skip-forward") + "<span>I don’t know</span></button></div></div>";
    },
    keysHtml: function () {
      if (this.kind === "tones")
        return ic("keyboard") + "<span><kbd>1</kbd>–<kbd>5</kbd> pick tones</span><span><kbd>⌫</kbd> undo</span><span><kbd>Space</kbd> play again</span>" +
          "<span><kbd>S</kbd> slow</span><span><kbd>Enter</kbd> next</span><span><kbd>Esc</kbd> end</span>";
      return ic("keyboard") + "<span><kbd>Enter</kbd> check / next</span><span><kbd>↑</kbd> play again</span><span><kbd>↓</kbd> slow</span>" +
        "<span><kbd>Space</kbd> play (outside the box)</span><span><kbd>Esc</kbd> end</span>";
    },
    bindCard: function (it) {
      var self = this;
      $("#gm-listen").addEventListener("click", function () { play(it, 1, $("#gm-listen")); });
      $("#gm-slow").addEventListener("click", function () { play(it, 0.7, $("#gm-slow")); });
      if (this.kind === "tones") {
        $$("[data-t]", this.root).forEach(function (b) { b.addEventListener("click", function () { self.pickTone(+b.getAttribute("data-t")); }); });
        $$("[data-slot]", this.root).forEach(function (b) {
          b.addEventListener("click", function () { if (self.round.answered) return; self.round.cur = +b.getAttribute("data-slot"); self.paintSlots(); });
        });
        this.round.cur = 0;
        var first = $(".gm-tb1"); if (first) first.focus({ preventScroll: true });
        return;
      }
      var inp = $("#gm-in"), R = this.round;
      // IME: never act on keys while a composition is open (pinyin -> 汉字 candidates); Safari sends the confirming
      // Enter right after compositionend, so an Enter within 60 ms of it belongs to the IME too.
      R.composing = false; R.compEnd = 0;
      inp.addEventListener("compositionstart", function () { R.composing = true; });
      inp.addEventListener("compositionend", function () { R.composing = false; R.compEnd = Date.now(); });
      inp.addEventListener("keydown", function (e) {
        if (e.isComposing || R.composing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          if (Date.now() - R.compEnd < 60) return;
          e.preventDefault();
          if (R.answered) self.next(); else self.checkDict();
        } else if (e.key === "ArrowUp" && !R.answered) { e.preventDefault(); play(it, 1); }
        else if (e.key === "ArrowDown" && !R.answered) { e.preventDefault(); play(it, 0.7, $("#gm-slow")); }
      });
      $("#gm-check").addEventListener("click", function () { if (R.answered) self.next(); else self.checkDict(); });
      $("#gm-skip").addEventListener("click", function () { if (!R.answered) self.checkDict(true); });
      $("#gm-hint").addEventListener("click", function () {
        var t = $("#gm-hint-t");
        R.hint = true;
        t.hidden = false;
        t.textContent = it.e || "No meaning listed";
        $("#gm-hint").hidden = true;
        inp.focus({ preventScroll: true });
      });
      // on phones, focusing opens the keyboard over the card: only do it with a real keyboard
      if (!matchMedia("(hover: none), (pointer: coarse)").matches) inp.focus({ preventScroll: true });
    },

    /* ---------- tone answers ---------- */
    paintSlots: function () {
      var R = this.round;
      $$("[data-slot]", this.root).forEach(function (b, i) {
        var t = R.picks[i];
        b.classList.toggle("is-act", i === R.cur && !R.answered);
        b.classList.toggle("is-set", !!t);
        var s = R.items[R.i].sy[i];
        $(".gm-slot-py", b).textContent = t ? G.markSyl(s.b, t) : s.b;
        $(".gm-slot-t", b).innerHTML = t ? miniContour(t, R.picks[i - 1] || 1) : "?";
      });
    },
    pickTone: function (t) {
      var R = this.round;
      if (!R || R.answered || this.state !== "play") return;
      var it = R.items[R.i];
      R.picks[R.cur] = t;
      var b = $('.gm-tb[data-t="' + t + '"]');
      if (b && !reduced) { b.classList.remove("is-hit"); void b.offsetWidth; b.classList.add("is-hit"); }
      // next empty slot, else check
      var nx = -1;
      for (var k = 0; k < it.sy.length; k++) if (!R.picks[k]) { nx = k; break; }
      if (nx < 0) { this.paintSlots(); return this.checkTones(); }
      R.cur = nx;
      this.paintSlots();
    },
    undoTone: function () {
      var R = this.round;
      if (!R || R.answered) return;
      for (var k = R.picks.length - 1; k >= 0; k--) if (R.picks[k]) { R.picks[k] = 0; R.cur = k; break; }
      this.paintSlots();
    },
    checkTones: function () {
      var R = this.round, it = R.items[R.i], strict = R.lv === "sandhi";
      var r = G.toneCheck(it.sy, R.picks, strict);
      R.answered = true;
      var score = r.ok ? 1 : 0;
      this.record(it, score, { picks: R.picks.slice(), want: r.want, alt: r.alt });
      var card = $("#gm-card");
      card.classList.add(r.ok ? "is-ok" : "is-bad");
      // slots become the answer: character, pinyin as said, the contour (yours dashed when wrong)
      var slots = it.sy.map(function (s, i) {
        var want = r.want[i], got = R.picks[i], ok = r.each[i];
        return '<div class="gm-res' + (ok ? " is-ok" : " is-bad") + '">' + (s.h ? '<span class="gm-res-h" lang="zh-CN">' + esc(s.h) + "</span>" : "") +
          '<span class="gm-res-py">' + esc(G.markSyl(s.b, want)) + "</span>" + chart(want, ok ? 0 : got, r.want[i - 1] || 1) +
          '<span class="gm-res-t">' + (ok ? ic("check") + G.TONE_NAMES[got] : "You: " + G.TONE_NAMES[got]) + "</span></div>";
      }).join("");
      $("#gm-slots").outerHTML = '<div class="gm-slots gm-slots-res" id="gm-slots">' + slots + "</div>";
      var note = "";
      if (r.note && (!r.ok || strict)) note = '<div class="gm-note-box' + (r.ok ? "" : " is-miss") + '">' + ic("lightbulb") + "<div><b>" + esc(r.note.title) + "</b><p>" + esc(r.note.text) + "</p></div></div>";
      else if (r.ok && r.alt && !strict) note = '<div class="gm-note-box">' + ic("info") + "<div><b>Heads-up</b><p>" + esc((r.note && r.note.text) || "") + "</p></div></div>";
      var head = r.ok ? '<span class="gm-verdict is-ok">' + ic("circle-check") + (R.combo >= 3 ? "Correct — " + R.combo + " in a row!" : "Correct!") + "</span>"
        : '<span class="gm-verdict is-bad">' + ic("circle-x") + "Not quite — it’s " + esc(it.sy.map(function (s, i) { return G.markSyl(s.b, r.want[i]); }).join(" ")) + "</span>";
      this.feedback(it, head + this.meaning(it) + note);
      if (r.ok && !note) {
        var self = this;
        this.autoT = setTimeout(function () { if (self.round === R && R.answered) self.next(); }, 1300);
      }
    },
    meaning: function (it) {
      if (it.py) return '<p class="gm-mean">A syllable from the pinyin chart.</p>';
      return '<p class="gm-mean"><span lang="zh-CN">' + esc(it.z) + "</span> " + esc(pyLine(it.sy)) +
        (it.e ? ' · <i>' + esc(it.e) + "</i>" : "") + "</p>";
    },
    /** The answer area after checking: verdict, notes, star (words), replay, Next. */
    feedback: function (it, html) {
      var R = this.round, self = this, last = R.i === R.items.length - 1;
      var star = it.py || it.sent ? "" : this.starBtn(it);
      var act = $("#gm-act");
      act.className = "gm-act is-fb";
      act.innerHTML = '<div class="gm-fb" role="status">' + html + "</div>" +
        '<div class="gm-fb-a">' + star + '<button class="cl-btn cl-btn--primary cl-btn--lg gm-next" id="gm-next">' + (last ? "See results" : "Next") + ic("arrow-right") + "</button></div>";
      this.bindStars(act);
      $("#gm-next").addEventListener("click", function () { self.next(); });
      $("#gm-next").focus({ preventScroll: true });
      $(".gm-listen-l").textContent = "Hear it again";
    },
    starBtn: function (it) {
      var on = inWb(it.z);
      return '<button type="button" class="cl-btn gm-star' + (on ? " is-on" : "") + '" data-star="' + esc(it.z) + '" aria-pressed="' + on + '">' + ic("star") +
        "<span>" + (on ? "In your review" : "Add to review") + "</span></button>";
    },
    bindStars: function (el) {
      var self = this;
      $$("[data-star]", el).forEach(function (b) {
        b.addEventListener("click", function () {
          var z = b.getAttribute("data-star"), it = self.findItem(z);
          if (!it) return;
          var on = toggleWb(it);
          $$('[data-star="' + z + '"]', self.root).forEach(function (x) {
            x.classList.toggle("is-on", on); x.setAttribute("aria-pressed", String(on));
            var sp = $("span", x); if (sp) sp.textContent = on ? (x.classList.contains("gm-star-sm") ? "" : "In your review") : (x.classList.contains("gm-star-sm") ? "" : "Add to review");
            if (x.classList.contains("gm-star-sm")) x.setAttribute("aria-label", (on ? "Take " + z + " out of" : "Add " + z + " to") + " your word review");
          });
          toast(on ? z + " added to your word review" : z + " taken out of your word review");
          self.paintAllBtn();
        });
      });
    },
    findItem: function (z) {
      var R = this.round;
      for (var k = 0; R && k < R.items.length; k++) if (R.items[k].z === z) return R.items[k];
      return this.data.byZ[z] || null;
    },

    /* ---------- dictation answers ---------- */
    checkDict: function (skip) {
      var R = this.round, it = R.items[R.i], inp = $("#gm-in");
      if (R.answered) return;
      var val = skip ? "" : inp.value;
      if (!skip && !val.trim()) { inp.focus(); inp.classList.remove("is-shake"); void inp.offsetWidth; inp.classList.add("is-shake"); return; }
      var r = G.check(val, it, this.data.c);
      R.answered = true;
      inp.readOnly = true;
      this.record(it, r.score, { typed: val, r: r });
      $("#gm-card").classList.add(r.verdict === "ok" ? "is-ok" : r.verdict === "partial" ? "is-part" : "is-bad");
      var head = r.verdict === "ok" ? '<span class="gm-verdict is-ok">' + ic("circle-check") + (R.combo >= 3 ? "Correct — " + R.combo + " in a row!" : "Correct!") + "</span>"
        : r.verdict === "partial" ? '<span class="gm-verdict is-part">' + ic("circle-half") + "Almost — half a point</span>"
        : '<span class="gm-verdict is-bad">' + ic("circle-x") + (skip ? "Here’s the answer" : "Not quite") + "</span>";
      var diff = this.diffHtml(r, it, val);
      this.feedback(it, head + diff + (r.note ? '<p class="gm-why">' + esc(r.note) + "</p>" : "") + (it.e ? '<p class="gm-mean"><i>' + esc(it.e) + "</i></p>" : "") +
        (it.sent ? '<p class="gm-from">' + ic("book-open") + '<a href="texts/' + esc(it.s) + '">From the reading “' + esc(this.titleOf(it.s)) + "”</a></p>" : ""));
    },
    titleOf: function (slug) { var r = this.data.r.filter(function (x) { return x[0] === slug; })[0]; return r ? r[3] : slug; },
    /** Answer row (each character with its pinyin, coloured) and, when something was typed, the learner's row. */
    diffHtml: function (r, it, typed) {
      var ans = r.ans.map(function (a) {
        return '<span class="gm-u st-' + a.st + '"><b lang="zh-CN">' + esc(a.h || "") + "</b><i>" + esc(a.py) + "</i></span>";
      }).join("");
      var you = r.you.length ? r.you.map(function (y) { return '<span class="gm-y st-' + y.st + '">' + esc(y.txt) + "</span>"; }).join(r.mode === "py" ? " " : "") : "";
      return '<div class="gm-diff"><div class="gm-drow"><span class="gm-dl">Answer</span><div class="gm-units">' + ans + "</div></div>" +
        (typed && typed.trim() ? '<div class="gm-drow"><span class="gm-dl">You</span><div class="gm-yous' + (r.mode === "han" ? " is-han" : "") + '" lang="zh-CN">' + you + "</div></div>" : "") + "</div>";
    },

    /* ---------- scoring ---------- */
    record: function (it, score, extra) {
      var R = this.round;
      if (score === 1) { R.combo++; R.best = Math.max(R.best, R.combo); }
      else R.combo = 0;
      R.res[R.i] = Object.assign({ it: it, score: score }, extra);
      var li = $$(".gm-dots li", this.root)[R.i];
      if (li) li.className = score === 1 ? "is-ok" : score > 0 ? "is-part" : "is-bad";
      var c = $("#gm-combo");
      if (R.combo >= 2) {
        c.hidden = false;
        c.innerHTML = ic("flame") + "<b>" + R.combo + "</b><span>in a row</span>";
        if (!reduced) { c.classList.remove("is-pop"); void c.offsetWidth; c.classList.add("is-pop"); }
      } else c.hidden = true;
    },
    end: function () {
      var R = this.round, self = this;
      if (!R) return;
      var done = R.res.filter(Boolean).length;
      if (!done) return this.setup();
      confirmDlg({ title: "End this round?", body: "You’ve answered " + done + " of " + R.items.length + ". You’ll see how those went.", ok: "End round", cancel: "Keep playing", icon: "flag" })
        .then(function (yes) { if (yes && self.round === R) self.summary(); });
    },

    /* ---------- summary ---------- */
    summary: function () {
      var R = this.round, self = this;
      clearTimeout(this.autoT);
      this.state = "done";
      var res = R.res.filter(Boolean), n = res.length;
      var pts = res.reduce(function (a, x) { return a + x.score; }, 0), pct = n ? Math.round(pts * 100 / n) : 0;
      var right = res.filter(function (x) { return x.score === 1; }).length;
      var secs = Math.round((Date.now() - R.t0) / 1000), time = Math.floor(secs / 60) + ":" + pad(secs % 60);
      // stats (this device only)
      var s = store(), g = GK[this.kind], st = statsOf(s, g), newBest = n >= 5 && pct > 0 && (st.best == null || pct > st.best);
      s[g] = { n: st.n + 1, q: st.q + n, ok: st.ok + pts, best: n >= 5 ? Math.max(st.best == null ? 0 : st.best, pct) : st.best, combo: Math.max(st.combo, R.best), last: today() };
      s.days = s.days || {}; s.days[today()] = (s.days[today()] | 0) + 1;
      var keys = Object.keys(s.days).sort();
      if (keys.length > 120) keys.slice(0, keys.length - 120).forEach(function (k) { delete s.days[k]; });
      LS.set(KEY, s);
      var newCombo = R.best > st.combo && R.best >= 3;
      var misses = res.filter(function (x) { return x.score < 1; });
      this.missItems = misses.map(function (x) { return x.it; });
      var perfect = n && right === n;
      var ring = 2 * Math.PI * 52, off = ring * (1 - pct / 100);
      var h = '<div class="rv-done gm-done">' +
        '<div class="gm-done-h"><div class="gm-score' + (perfect ? " is-perfect" : "") + (pct >= 80 ? " sc-ok" : pct >= 50 ? " sc-warn" : " sc-bad") + '" role="img" aria-label="Score ' + pct + ' percent">' +
        '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="gm-sc-bg" cx="60" cy="60" r="52"/><circle class="gm-sc-fg" cx="60" cy="60" r="52" ' +
        'stroke-dasharray="' + ring.toFixed(1) + '" stroke-dashoffset="' + (reduced ? off : ring).toFixed(1) + '" data-off="' + off.toFixed(1) + '"/></svg>' +
        "<b>" + pct + "<small>%</small></b>" + (perfect ? '<span class="gm-burst" aria-hidden="true">' + "<i></i>".repeat(10) + "</span>" : "") + "</div>" +
        "<div><h2>" + (perfect ? "Perfect round" : pct >= 80 ? "Great listening" : pct >= 50 ? "Round complete" : "Keep at it") +
        ' <span class="zh">' + (perfect ? "满分" : pct >= 80 ? "很好" : pct >= 50 ? "完成" : "加油") + "</span></h2>" +
        "<p>" + right + " of " + n + " right" + (pts > right ? " · " + (pts - right) * 2 + ((pts - right) * 2 === 1 ? " half point" : " half points") : "") + " · " + time + "</p>" +
        (newBest || newCombo ? '<p class="gm-rec">' + ic("trophy") + (newBest ? "New best score" : "") + (newBest && newCombo ? " · " : "") + (newCombo ? "New best combo: " + R.best : "") + "</p>" : "") +
        "</div></div>" +
        '<div class="cl-tiles cl-tiles3">' +
        tTile("target", "Score", pts + "<small>/ " + n + "</small>", pct + "% this round", pct >= 80 ? "ok" : pct >= 50 ? "warn" : "bad") +
        tTile("flame", "Best combo", R.best, R.best ? "Right in a row" : "Get two right in a row", R.best >= 5 ? "warn" : "") +
        tTile("trophy", "Rounds played", st.n + 1, s[g].best == null ? "Best score after 5+ items" : "Best score " + s[g].best + "%", "") + "</div>" +
        '<ol class="gm-strip" aria-label="Each item">' + res.map(function (x) { return '<li class="' + (x.score === 1 ? "is-ok" : x.score ? "is-part" : "is-bad") + '"></li>'; }).join("") + "</ol>";
      if (misses.length) {
        var starrable = misses.filter(function (x) { return !x.it.py && !x.it.sent; });
        h += '<section class="cl-panel gm-miss"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Worth another listen <span class="zh">再听听</span></h2>' +
          '<span class="cl-sub">' + misses.length + (misses.length === 1 ? " item" : " items") + " to practise</span></div>" +
          (starrable.length ? '<div class="cl-panel-tools"><button class="cl-btn cl-btn--sm" id="gm-starall">' + ic("star") + "<span></span></button></div>" : "") + "</header>" +
          '<ul class="gm-mlist">' + misses.map(function (x, k) { return self.missRow(x, k); }).join("") + "</ul></section>";
      } else {
        h += '<section class="cl-panel gm-allright">' + blank("sparkles", "Nothing missed", "Every item right" + (n < ROUND ? "." : " — try a harder level or another source next.")) + "</section>";
      }
      h += '<div class="rv-done-a gm-done-a"><button class="cl-btn cl-btn--primary cl-btn--lg" id="gm-again">' + ic("rotate-ccw") + "Play again</button>" +
        (misses.length ? '<button class="cl-btn cl-btn--lg" id="gm-redo">' + ic("repeat") + "Practise the " + misses.length + (misses.length === 1 ? " miss" : " misses") + "</button>" : "") +
        '<button class="cl-btn cl-btn--ghost cl-btn--lg" id="gm-set">' + ic("sliders-horizontal") + "Change settings</button>" +
        '<a class="cl-btn cl-btn--ghost cl-btn--lg" href="' + (this.kind === "tones" ? "dictation" : "tones") + '.html">' + ic("ear") + (this.kind === "tones" ? "Try dictation" : "Try the tone game") + "</a></div></div>";
      this.root.innerHTML = h;
      var fg = $(".gm-sc-fg", this.root);
      if (fg && !reduced) requestAnimationFrame(function () { requestAnimationFrame(function () { fg.style.strokeDashoffset = fg.getAttribute("data-off"); }); });
      $$("[data-replay]", this.root).forEach(function (b) {
        b.addEventListener("click", function () { play(misses[+b.getAttribute("data-replay")].it, 1, b); });
      });
      this.bindStars(this.root);
      var all = $("#gm-starall");
      if (all) all.addEventListener("click", function () {
        var add = misses.map(function (x) { return x.it; }).filter(function (it) { return !it.py && !it.sent && !inWb(it.z); });
        add.forEach(function (it) { toggleWb(it); });
        $$("[data-star]", self.root).forEach(function (x) { x.classList.add("is-on"); x.setAttribute("aria-pressed", "true"); });
        toast(add.length + (add.length === 1 ? " word" : " words") + " added to your word review");
        self.paintAllBtn();
      });
      this.paintAllBtn();
      $("#gm-again").addEventListener("click", function () { self.start(); });
      var redo = $("#gm-redo");
      if (redo) redo.addEventListener("click", function () { self.start(shuffle(self.missItems)); });
      $("#gm-set").addEventListener("click", function () { self.setup(); window.scrollTo({ top: 0 }); });
      $("#gm-again").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "auto" });
    },
    paintAllBtn: function () {
      var b = $("#gm-starall");
      if (!b || !this.missItems) return;
      var left = this.missItems.filter(function (it) { return !it.py && !it.sent && !inWb(it.z); }).length;
      $("span", b).textContent = left ? "Add " + (left === 1 ? "it" : "all " + left) + " to my review" : "All in your review";
      b.disabled = !left;
    },
    missRow: function (x, k) {
      var it = x.it, you;
      if (this.kind === "tones") you = x.picks.map(function (t, i) { return G.markSyl(it.sy[i].b, t); }).join(" ");
      else you = x.typed && x.typed.trim() ? x.typed.trim() : "—";
      var py = pyLine(it.sy, this.kind === "tones" ? x.want : null);
      var star = it.py || it.sent ? "" : (function (on) {
        return '<button type="button" class="cl-btn cl-btn--ghost cl-ibtn gm-star gm-star-sm' + (on ? " is-on" : "") + '" data-star="' + esc(it.z) + '" aria-pressed="' + on + '" aria-label="' +
          esc((on ? "Take " + it.z + " out of" : "Add " + it.z + " to") + " your word review") + '">' + ic("star") + "<span></span></button>";
      })(inWb(it.z));
      return '<li class="gm-mrow' + (x.score ? " is-part" : "") + '">' +
        '<button type="button" class="gm-mplay" data-replay="' + k + '" aria-label="Play ' + esc(it.z || py) + '">' + ic("volume-2") + "</button>" +
        '<div class="gm-mb"><div class="gm-mz">' + (it.z ? '<b lang="zh-CN">' + esc(it.z) + "</b>" : "") + '<span class="gm-mpy">' + esc(py) + "</span></div>" +
        '<div class="gm-myou"><span>You:</span> <s lang="zh-CN">' + esc(you) + "</s>" + (x.score ? ' <em class="gm-half">½</em>' : "") +
        (it.e ? '<i class="gm-me">' + esc(it.e) + "</i>" : "") + "</div></div>" + star + "</li>";
    },

    /* ---------- keys ---------- */
    onKey: function (e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (dialogOpen()) return;
      var t = e.target, k = e.key;
      if (t && t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
      if (this.state === "setup") {
        if (k === "Enter" && (!t || !t.closest || !t.closest("a, button, select") || t.id === "gm-go")) {
          var go = $("#gm-go");
          if (go && !go.disabled) { e.preventDefault(); this.start(); }
        }
        return;
      }
      if (this.state !== "play") return;
      var R = this.round, it = R.items[R.i];
      if (k === "Escape") { e.preventDefault(); return this.end(); }
      if (k === " " || k === "Spacebar") { e.preventDefault(); return play(it, 1); }
      if (k === "s" || k === "S") { e.preventDefault(); return play(it, 0.7, $("#gm-slow")); }
      if (R.answered) { if (k === "Enter") { e.preventDefault(); this.next(); } return; }
      if (this.kind === "tones") {
        if (k >= "0" && k <= "5") { e.preventDefault(); return this.pickTone(k === "0" ? 5 : +k); }
        if (k === "Backspace") { e.preventDefault(); return this.undoTone(); }
        return;
      }
      if (k === "Enter") { e.preventDefault(); var inp = $("#gm-in"); if (inp) inp.focus(); }
    }
  };

  ICONS.flag = '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>';

  /* the tone-combination pages (assets/tone-combos.js, window.RCD_GAME = "kit") reuse these instead of copying them */
  window.RCD_GAME_KIT = {
    esc: esc, $: $, $$: $$, pad: pad, today: today, shuffle: shuffle, LS: LS, reduced: reduced, ICONS: ICONS, ic: ic, tip: tip,
    tTile: tTile, blank: blank, toast: toast, confirmDlg: confirmDlg, dialogOpen: dialogOpen, KEY: KEY, store: store, statsOf: statsOf,
    wbList: wbList, inWb: inWb, toggleWb: toggleWb, loadWords: loadWords, play: play, contourD: contourD, miniContour: miniContour,
    chart: chart, pyLine: pyLine
  };

  function boot() {
    if (!G || KIND === "kit") return;
    if (KIND === "hub") return hub();
    Game.boot();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
  window.RCD_GAME_UI = Game;   // tests drive it through the page; nothing else uses this
})();
