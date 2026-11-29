/* mouth.js — mouth shapes for the tap-word popover.
 *
 * For every syllable of the tapped word we show
 *   - a front view of the lips that morphs initial → vowel(s) → ending
 *     while the word plays, and
 *   - a side view of where the tongue goes for the initial consonant
 *     (the j/q/x vs zh/ch/sh vs z/c/s distinctions learners mix up),
 * plus a one-line tip. Everything is drawn in SVG from the pinyin, so every
 * syllable is covered without image assets.
 */
(function () {
  "use strict";
  var pop = document.getElementById("pop");
  if (!pop) return;
  var AUDIO_BASE = document.body.getAttribute("data-audio-base") || "../audio/";

  /* ---------- lip shapes (visemes) ----------
     o: jaw opening 0..1, w: lip width 0..1, r: rounding 0..1,
     t: how much upper teeth show, tu: tongue tip raised, bite: teeth on lower lip */
  var V = {
    rest:  { o: .05, w: .55, r: 0,  t: 0,  tu: 0 },
    lips:  { o: 0,   w: .5,  r: .1, t: 0,  tu: 0 },
    bite:  { o: .1,  w: .55, r: 0,  t: 1,  tu: 0, bite: 1 },
    alv:   { o: .28, w: .55, r: 0,  t: .6, tu: 1 },
    dent:  { o: .07, w: .8,  r: 0,  t: 1,  tu: 0 },
    retro: { o: .24, w: .45, r: .35, t: .6, tu: .7 },
    pal:   { o: .1,  w: .85, r: 0,  t: 1,  tu: 0 },
    vel:   { o: .32, w: .5,  r: 0,  t: .4, tu: 0 },
    a:     { o: 1,   w: .72, r: 0,  t: .35, tu: 0 },
    o:     { o: .55, w: .28, r: 1,  t: 0,  tu: 0 },
    e:     { o: .45, w: .62, r: 0,  t: .4, tu: 0 },
    ee:    { o: .38, w: .8,  r: 0,  t: .6, tu: 0 },     // ê as in ie / üe
    i:     { o: .12, w: 1,   r: 0,  t: 1,  tu: 0 },
    u:     { o: .16, w: .16, r: 1,  t: 0,  tu: 0 },
    v:     { o: .13, w: .2,  r: 1,  t: .2, tu: 0 },     // ü
    n:     { o: .22, w: .55, r: 0,  t: .5, tu: 1 },
    ng:    { o: .34, w: .52, r: 0,  t: .3, tu: 0 },
    er:    { o: .34, w: .5,  r: .2, t: .4, tu: .7 },
    zi:    { o: .07, w: .78, r: 0,  t: 1,  tu: 0 },     // -i after z c s
    zhi:   { o: .2,  w: .5,  r: .3, t: .7, tu: .6 }     // -i after zh ch sh r
  };

  var INIT = {   // initial -> [lip shape, side view, tip]
    b: ["lips", "lips", "Lips together, then open — no puff of air."],
    p: ["lips", "lips", "Lips together, then open with a strong puff of air."],
    m: ["lips", "lips", "Lips together and hum through the nose."],
    f: ["bite", "bite", "Upper teeth rest lightly on the lower lip."],
    d: ["alv", "alv", "Tongue tip taps the ridge behind the upper teeth — no puff."],
    t: ["alv", "alv", "Tongue tip on the ridge behind the upper teeth, then a strong puff."],
    n: ["alv", "alv", "Tongue tip on the ridge behind the upper teeth; air through the nose."],
    l: ["alv", "alv", "Tongue tip on the ridge; let air flow around the sides."],
    g: ["vel", "vel", "Back of the tongue touches the soft palate — no puff."],
    k: ["vel", "vel", "Back of the tongue on the soft palate, then a strong puff."],
    h: ["vel", "vel", "Back of the tongue close to the soft palate; breathe out with friction."],
    j: ["pal", "pal", "Tongue tip down behind the lower teeth, middle of the tongue up — like a smile."],
    q: ["pal", "pal", "Like j (tongue tip down, middle up), plus a strong puff of air."],
    x: ["pal", "pal", "Like j but hiss: tongue tip down, middle of the tongue close to the palate."],
    zh: ["retro", "retro", "Curl the tongue tip up and back behind the ridge — no puff."],
    ch: ["retro", "retro", "Curl the tongue tip back, then release with a strong puff."],
    sh: ["retro", "retro", "Curl the tongue tip back and hiss."],
    r: ["retro", "retro", "Curl the tongue tip back and let it buzz softly."],
    z: ["dent", "dent", "Tongue tip just behind the upper front teeth; teeth almost closed — no puff."],
    c: ["dent", "dent", "Tongue tip behind the upper front teeth, then a strong puff, like 'ts'."],
    s: ["dent", "dent", "Tongue tip behind the upper front teeth; hiss like 's'."]
  };

  var FIN = {    // final (toneless, ü = v) -> lip shape sequence
    a: ["a"], o: ["o"], e: ["e"], ai: ["a", "i"], ei: ["ee", "i"], ao: ["a", "u"], ou: ["o", "u"],
    an: ["a", "n"], en: ["e", "n"], ang: ["a", "ng"], eng: ["e", "ng"], ong: ["o", "ng"], er: ["er"],
    i: ["i"], ia: ["i", "a"], ie: ["i", "ee"], iao: ["i", "a", "u"], iu: ["i", "o", "u"], iou: ["i", "o", "u"],
    ian: ["i", "ee", "n"], "in": ["i", "n"], iang: ["i", "a", "ng"], ing: ["i", "ng"], iong: ["i", "o", "ng"],
    u: ["u"], ua: ["u", "a"], uo: ["u", "o"], uai: ["u", "a", "i"], ui: ["u", "ee", "i"], uei: ["u", "ee", "i"],
    uan: ["u", "a", "n"], un: ["u", "e", "n"], uen: ["u", "e", "n"], uang: ["u", "a", "ng"], ueng: ["u", "e", "ng"],
    v: ["v"], ve: ["v", "ee"], van: ["v", "ee", "n"], vn: ["v", "n"],
    zi: ["zi"], zhi: ["zhi"], m: ["lips"], n: ["n"], ng: ["ng"], "ê": ["ee"]
  };

  var FIN_TIP = {
    a: "open wide", o: "round your lips", e: "relax, lips slightly spread, sound from the back",
    ee: "lips spread, mouth half open", i: "smile, lips spread", u: "round and push your lips forward",
    v: "say 'ee', then round your lips", er: "curl the tongue as you say 'e'",
    zi: "keep the tongue where it is — a buzzing 'zz'", zhi: "keep the tongue curled — a buzzing 'r'"
  };

  function toneless(py) {
    return py.normalize("NFD").replace(/ü/g, "v").replace(/[̀-ͯ]/g, "")
      .replace(/ü/g, "v").toLowerCase();
  }

  function parse(py) {
    var s = toneless(py).replace(/[^a-zv]/g, "");
    if (!s) return null;
    var ini = "", fin = s;
    var m = s.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])/);
    if (m && s.length > m[1].length) { ini = m[1]; fin = s.slice(ini.length); }
    else if (m && /^(m|n|ng)$/.test(s)) { ini = ""; fin = s; }
    if (ini === "y") {
      ini = "";
      fin = { i: "i", a: "ia", e: "ie", o: "io", ao: "iao", ou: "iou", an: "ian", "in": "in", ang: "iang",
        ing: "ing", ong: "iong", u: "v", ue: "ve", uan: "van", un: "vn" }[fin] || ("i" + fin);
    } else if (ini === "w") {
      ini = "";
      fin = { u: "u", a: "ua", o: "uo", ai: "uai", ei: "uei", an: "uan", en: "uen", ang: "uang", eng: "ueng" }[fin] || ("u" + fin);
    }
    if (/^[jqx]$/.test(ini) && fin[0] === "u") fin = "v" + fin.slice(1);
    if (fin === "ue") fin = "ve";
    if (fin === "i" && /^(z|c|s)$/.test(ini)) fin = "zi";
    if (fin === "i" && /^(zh|ch|sh|r)$/.test(ini)) fin = "zhi";
    var seq = FIN[fin];
    if (!seq) {               // unknown: fall back to its vowels
      seq = [];
      fin.split("").forEach(function (c) { if (V[c]) seq.push(c); });
      if (!seq.length) seq = ["rest"];
    }
    var tipBits = [];
    if (ini && INIT[ini]) tipBits.push(INIT[ini][2]);
    var cand = seq.filter(function (k) { return FIN_TIP[k]; });
    // i/u before another vowel is only a glide; describe the main vowel
    var mainVowel = cand.length > 1 && /^(i|u)$/.test(cand[0]) ? cand[1] : cand[0];
    if (mainVowel) {
      var ft = FIN_TIP[mainVowel];
      if (cand.length > 1 && mainVowel !== cand[0]) ft = "glide from " + cand[0] + " into " + (mainVowel === "ee" ? "ê" : mainVowel) + " — " + ft;
      tipBits.push(ini ? "Then " + ft + "." : ft.charAt(0).toUpperCase() + ft.slice(1) + ".");
    }
    if (seq.length > 1 && /^(n|ng)$/.test(seq[seq.length - 1]))
      tipBits.push(seq[seq.length - 1] === "n" ? "End with the tongue tip on the ridge (-n)." :
        "End with the back of the tongue raised, mouth still open (-ng).");
    var shapes = [];
    if (ini && INIT[ini]) shapes.push(INIT[ini][0]);
    shapes = shapes.concat(seq);
    return {
      ini: ini, fin: fin, shapes: shapes,
      side: ini && INIT[ini] ? INIT[ini][1] : (seq[0] === "lips" ? "lips" : "rest"),
      tip: tipBits.join(" "),
      iniTip: ini && INIT[ini] ? INIT[ini][2] : "",
      finTip: mainVowel ? FIN_TIP[mainVowel].charAt(0).toUpperCase() + FIN_TIP[mainVowel].slice(1) + "." : ""
    };
  }

  /* ---------- front view ---------- */
  var uid = 0;
  function frontSvg() {
    var id = "mclip" + (++uid);
    return '<svg class="pm-front" viewBox="0 0 100 70" aria-hidden="true">' +
      '<defs><clipPath id="' + id + '"><path class="pm-in-clip"/></clipPath>' +
      '<radialGradient id="' + id + 'g" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="#f7d7c0"/><stop offset="1" stop-color="#e9b896"/></radialGradient></defs>' +
      '<rect x="0" y="0" width="100" height="70" rx="14" fill="url(#' + id + 'g)"/>' +
      '<path class="pm-outer" fill="#c9545a"/>' +
      '<path class="pm-in" fill="#4a1c1f"/>' +
      '<g clip-path="url(#' + id + ')">' +
      '<ellipse class="pm-tongue" fill="#e07878"/>' +
      '<rect class="pm-teeth-u" fill="#fffaf2"/>' +
      '<rect class="pm-teeth-l" fill="#f3ece0"/></g>' +
      '<path class="pm-shine" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.6" stroke-linecap="round"/>' +
      '<rect class="pm-bite" fill="#fffaf2" rx="1.5"/>' +
      "</svg>";
  }
  function lipPath(cx, cy, w, h, bow) {
    // upper edge with a small cupid's bow, lower edge a smooth curve
    return "M" + (cx - w) + " " + cy +
      " C" + (cx - w * .7) + " " + (cy - h * 1.05) + " " + (cx - w * .25) + " " + (cy - h - bow) + " " + cx + " " + (cy - h + bow * .6) +
      " C" + (cx + w * .25) + " " + (cy - h - bow) + " " + (cx + w * .7) + " " + (cy - h * 1.05) + " " + (cx + w) + " " + cy +
      " C" + (cx + w * .7) + " " + (cy + h * 1.15) + " " + (cx - w * .7) + " " + (cy + h * 1.15) + " " + (cx - w) + " " + cy + "Z";
  }
  function drawFront(svg, p) {
    var cx = 50, cy = 36;
    var w = 16 + 18 * p.w - 3 * p.r;                // inner half-width
    var h = .6 + 15 * p.o;                          // inner half-height
    var th = 5 + 3.5 * p.r;                         // lip thickness
    var inner = lipPath(cx, cy, w * (1 - .3 * p.r), h, 1);
    var outer = lipPath(cx, cy, w + th * (1.1 - .4 * p.r), h + th, 2.5);
    svg.querySelector(".pm-outer").setAttribute("d", outer);
    svg.querySelector(".pm-in").setAttribute("d", inner);
    svg.querySelector(".pm-in-clip").setAttribute("d", inner);
    var tu = svg.querySelector(".pm-teeth-u"), tl = svg.querySelector(".pm-teeth-l");
    var tH = Math.min(5.5, h * .9) * p.t;
    tu.setAttribute("x", cx - w); tu.setAttribute("width", 2 * w);
    tu.setAttribute("y", cy - h - 1); tu.setAttribute("height", Math.max(0, tH + 1));
    tl.setAttribute("x", cx - w * .8); tl.setAttribute("width", 1.6 * w);
    tl.setAttribute("y", cy + h - tH * .55); tl.setAttribute("height", Math.max(0, tH * .55 + 1));
    var tg = svg.querySelector(".pm-tongue");
    var tongueY = cy + h * (.55 - .9 * p.tu);
    tg.setAttribute("cx", cx); tg.setAttribute("cy", tongueY);
    tg.setAttribute("rx", w * (.62 - .25 * p.tu)); tg.setAttribute("ry", Math.max(0, h * (.5 + .1 * p.tu)));
    svg.querySelector(".pm-shine").setAttribute("d",
      "M" + (cx - w * .45) + " " + (cy + h + th * .55) + " Q" + cx + " " + (cy + h + th * .85) + " " + (cx + w * .45) + " " + (cy + h + th * .55));
    var bite = svg.querySelector(".pm-bite");
    bite.setAttribute("x", cx - w * .7); bite.setAttribute("width", 1.4 * w * (p.bite || 0));
    bite.setAttribute("y", cy - 1.5); bite.setAttribute("height", 4.5 * (p.bite || 0));
  }
  function mix(a, b, f) {
    var o = {};
    ["o", "w", "r", "t", "tu", "bite"].forEach(function (k) { o[k] = (a[k] || 0) * (1 - f) + (b[k] || 0) * f; });
    return o;
  }

  /* ---------- side view (tongue position for the initial) ---------- */
  var TONGUE = {
    rest:  "M20 60 C22 50 30 44 44 43 C58 42 70 44 78 50 C82 54 84 58 84 62 Z",
    lips:  "M20 60 C22 50 30 44 44 43 C58 42 70 44 78 50 C82 54 84 58 84 62 Z",
    bite:  "M20 60 C22 50 30 44 44 43 C58 42 70 44 78 50 C82 54 84 58 84 62 Z",
    alv:   "M20 60 C20 48 22 36 26 30 C29 29 32 33 40 38 C52 43 68 44 78 50 C82 54 84 58 84 62 Z",
    dent:  "M20 60 C19 50 18 42 19 37 C22 36 26 38 34 41 C50 44 68 44 78 50 C82 54 84 58 84 62 Z",
    retro: "M22 60 C24 52 28 44 30 34 C31 29 33 27 35 28 C34 31 34 36 38 40 C50 45 68 45 78 50 C82 54 84 58 84 62 Z",
    pal:   "M20 60 C19 54 18 48 20 45 C24 40 32 30 44 28 C56 28 68 36 78 47 C82 53 84 58 84 62 Z",
    vel:   "M20 60 C22 52 30 47 42 46 C54 45 62 38 70 31 C76 31 80 38 82 46 C84 54 84 58 84 62 Z"
  };
  var CONTACT = { alv: [26, 29], dent: [19, 36], retro: [34, 27], pal: [42, 27], vel: [72, 30] };
  var SIDE_LABEL = { lips: "both lips", bite: "teeth + lip", alv: "tip → ridge", dent: "tip → teeth",
    retro: "tip curled back", pal: "middle → palate", vel: "back → soft palate", rest: "relaxed" };

  function sideSvg(kind) {
    var lipsClosed = kind === "lips", bite = kind === "bite";
    var c = CONTACT[kind];
    return '<svg class="pm-side" viewBox="0 0 100 70" aria-hidden="true">' +
      '<rect x="0" y="0" width="100" height="70" rx="14" fill="#efc6a6"/>' +
      // nose + chin profile (face looks left)
      '<path d="M0 2 C5 4 9 9 10 14 C10.5 17 8 19 4 19.5" fill="none" stroke="#c99476" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M3 56 C6 61 8 65 14 68" fill="none" stroke="#c99476" stroke-width="1.6" stroke-linecap="round"/>' +
      // oral cavity + throat
      '<path d="M12 29 L17 29 C21 27 24 25 28 24 C40 20 56 19 68 22 C76 24 82 30 86 40 C88 46 89 54 90 70 L80 70 C80 64 80 62 78 61 C60 66 30 64 14 54 C13 50 13 46 13 42 Z" fill="#fbeee4"/>' +
      // palate: upper lip -> teeth -> ridge -> hard palate -> soft palate
      '<path d="M4 30 C8 27 12 27 15 29 L17 29 C21 27 24 25 28 24 C40 20 56 19 68 22 C76 24 82 30 86 40" fill="none" stroke="#b9876b" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M86 40 C88 46 88 52 86 56" fill="none" stroke="#c99a7e" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 3"/>' +
      // upper lip / teeth
      '<path d="M2 25 C6 24 10 25 12 28 C12 31 9 ' + (lipsClosed ? 37 : 34) + " 4 " + (lipsClosed ? 37 : 34) + ' Z" fill="#c9545a"/>' +
      '<path d="M14 29 L18 29 L17.5 ' + (bite ? 39 : 37) + ' L14.6 ' + (bite ? 39 : 37) + ' Z" fill="#fffaf2" stroke="#d8c8b4" stroke-width=".6"/>' +
      // lower teeth / lip
      '<path d="M15 47 L18.5 47 L18 41 L15.4 41 Z" fill="#f3ece0" stroke="#d8c8b4" stroke-width=".6"/>' +
      '<path d="M3 ' + (lipsClosed ? 37.5 : bite ? 38 : 42) + ' C8 ' + (lipsClosed ? 37 : bite ? 37 : 41) + " 12 " +
      (bite ? 38 : 43) + ' 13 47 C12 52 8 53 3 52 Z" fill="#c9545a"/>' +
      // jaw floor
      '<path d="M8 53 C20 62 50 66 86 62" fill="none" stroke="#d6b79f" stroke-width="2"/>' +
      '<path d="' + TONGUE[kind] + '" fill="#e07878" stroke="#c45f5f" stroke-width="1"/>' +
      (c ? '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="3.2" fill="none" stroke="#2f7fa8" stroke-width="1.6"/>' +
        '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="1.2" fill="#2f7fa8"/>' : "") +
      (lipsClosed || bite ? '<circle cx="' + (bite ? 15 : 7) + '" cy="37.5" r="3.2" fill="none" stroke="#2f7fa8" stroke-width="1.6"/>' : "") +
      "</svg>";
  }

  /* ---------- popover hook ---------- */
  function cardsFor(d) {
    var syl = (d.syl || "").split(" ").filter(Boolean);
    if (!syl.length) syl = (d.py || "").split(/\s+/).filter(Boolean);
    var chars = Array.from(d.zh || "");
    return syl.map(function (py, i) {
      var info = parse(py);
      return info && { py: py, ch: chars.length === syl.length ? chars[i] : "", info: info };
    }).filter(Boolean);
  }
  function dataOf(el) {
    var q = function (sel) { var n = el.querySelector(sel); return n ? n.textContent.trim() : ""; };
    return { zh: el.getAttribute("data-zh") || q(".vzh"), py: el.getAttribute("data-py") || q(".vpy"),
      syl: el.getAttribute("data-syl") || "", en: el.getAttribute("data-en") || q(".ven") };
  }

  var anim = null;
  function animate(box, perSyl, lead) {
    if (anim) cancelAnimationFrame(anim.raf);
    var cards = box.querySelectorAll(".pm-card");
    var t0 = performance.now();
    lead = lead == null ? 120 : lead;
    anim = {};
    function frame(now) {
      var t = now - t0 - lead;
      var idx = Math.floor(t / perSyl), done = idx >= cards.length;
      cards.forEach(function (c, i) {
        var shapes = c._shapes, svg = c.querySelector(".pm-front");
        c.classList.toggle("on", i === idx);
        var p;
        if (t < 0 || i > idx) p = V.rest;
        else if (i < idx || done) p = V[shapes[shapes.length - 1]];
        else {
          // walk through the shapes of this syllable; initial gets a short slice
          var f = (t - idx * perSyl) / perSyl, n = shapes.length;
          var pos = Math.min(n - 1, f * (n - .3) * 1.05), k = Math.floor(pos), ff = pos - k;
          ff = ff < .5 ? 2 * ff * ff : 1 - 2 * (1 - ff) * (1 - ff);
          p = k + 1 < n ? mix(V[shapes[k]], V[shapes[k + 1]], ff) : V[shapes[k]];
        }
        if (done) p = mix(V[shapes[shapes.length - 1]], V.rest, Math.min(1, (t - cards.length * perSyl) / 300));
        drawFront(svg, p);
      });
      if (t < cards.length * perSyl + 320) anim.raf = requestAnimationFrame(frame);
      else cards.forEach(function (c) { c.classList.remove("on"); });
    }
    anim.raf = requestAnimationFrame(frame);
  }

  function playAndAnimate(box, zh, n) {
    var a = new Audio(AUDIO_BASE + "w/" + encodeURIComponent(zh) + ".mp3");
    var started = false;
    function go(dur) {
      if (started) return; started = true;
      animate(box, clamp(dur * 1000 * .82 / n, 260, 700));
    }
    a.addEventListener("loadedmetadata", function () { go(a.duration || n * .4); });
    a.play().catch(function () { go(n * .42); });
    setTimeout(function () { go(n * .42); }, 600);
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- 3D talking head (assets/mouth3d.mjs, loaded on first use) ---------- */
  var OCULUS = { rest: "sil", lips: "PP", bite: "FF", alv: "DD", dent: "SS", retro: "CH", pal: "SS", vel: "kk",
    a: "aa", o: "O", e: "E", ee: "E", i: "I", u: "U", v: "U", n: "nn", ng: "kk", er: "RR", zi: "SS", zhi: "RR" };
  var SITE_BASE = AUDIO_BASE.replace(/audio\/$/, "");
  var has3d = (function () {
    try { var c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); }
    catch (e) { return false; }
  })();
  var m3d = null, m3dReady = false;
  function load3d() {
    // absolute URL: "assets/x.mjs" without ./ would be read as a bare module name
    if (!m3d) m3d = import(new URL(SITE_BASE + "assets/mouth3d.mjs", location.href).href);
    return m3d;
  }
  // syllable timing inside the word audio: [lead, per-syllable] in ms
  function timing(durMs, n) {
    var lead = 90, tail = 140;
    return { lead: lead, per: Math.max(180, (durMs - lead - tail) / n) };
  }
  function visemesFor(cards) {
    return function (durMs) {
      var tm = timing(durMs, cards.length), out = [];
      cards.forEach(function (c, i) {
        var sh = c.info.shapes, t0 = tm.lead + i * tm.per, hasIni = c.info.ini && sh.length > 1;
        var iniD = hasIni ? tm.per * 0.3 : 0, rest = (tm.per - iniD) / Math.max(1, sh.length - (hasIni ? 1 : 0));
        sh.forEach(function (k, j) {
          var isIni = hasIni && j === 0;
          var t = isIni ? t0 : t0 + iniD + (j - (hasIni ? 1 : 0)) * rest;
          out.push({ v: OCULUS[k] || "sil", t: Math.round(t), d: Math.round(isIni ? iniD : rest) });
        });
      });
      return out;
    };
  }
  function play3d(box, zh, cards, muted) {
    var url = AUDIO_BASE + "w/" + encodeURIComponent(zh) + ".mp3";
    return load3d().then(function (mod) {
      return mod.speak(url, visemesFor(cards), muted);
    }).then(function (durMs) {
      var tm = timing(durMs, cards.length);
      animate(box, tm.per, tm.lead);
    });
  }

  // build the mouth section for one word inside #pop; autoplay = also play the audio
  function attach(d, autoplay) {
    var cards = cardsFor(d);
    if (!cards.length) return;
    var zh = d.zh;
    var box = document.createElement("div");
    box.className = "p-mouth";
    box.innerHTML = '<div class="pm-head"><span>Mouth &amp; tongue</span><button class="pm-play" title="Watch again">' +
      '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg> Watch</button></div>' +
      '<div class="pm-cards">' + cards.map(function (c) {
        return '<div class="pm-card"><div class="pm-syl"><b>' + c.py + "</b>" + (c.ch ? "<span>" + c.ch + "</span>" : "") + "</div>" +
          '<div class="pm-views"><figure>' + frontSvg() + "<figcaption>lips</figcaption></figure>" +
          "<figure>" + sideSvg(c.info.side) + "<figcaption>" + SIDE_LABEL[c.info.side] + "</figcaption></figure></div>" +
          '<p class="pm-tip">' + c.info.tip + "</p></div>";
      }).join("") + "</div>";
    if (has3d) {
      var host = document.createElement("div");
      host.className = "pm-3d" + (m3dReady ? " on" : "");
      host.innerHTML = '<div class="pm-3d-wait"><span class="pm-3d-spin"></span>Loading 3D face…</div>';
      box.insertBefore(host, box.querySelector(".pm-cards"));
      if (m3dReady) box.classList.add("has3d");
    }
    pop.appendChild(box);
    box.querySelectorAll(".pm-card").forEach(function (el, i) {
      el._shapes = cards[i].info.shapes;
      drawFront(el.querySelector(".pm-front"), V.rest);
    });
    box.addEventListener("click", function (e) { e.stopPropagation(); });
    function watch(muted) {
      if (has3d && m3dReady) play3d(box, zh, cards, muted).catch(function () { if (!muted) playAndAnimate(box, zh, cards.length); });
      else if (!muted) playAndAnimate(box, zh, cards.length);
      else animate(box, 420);
    }
    box.querySelector(".pm-play").addEventListener("click", function (e) { e.stopPropagation(); watch(false); });
    var say = document.getElementById("pop-say");
    if (say) say.addEventListener("click", function () { watch(true); });   // reader.js plays the sound
    if (has3d) {
      var wasReady = m3dReady;
      load3d().then(function (mod) { return mod.mount(box.querySelector(".pm-3d"), new URL(SITE_BASE + "assets/mouth/avatar.glb", location.href).href); })
        .then(function () {
          m3dReady = true;
          var h = box.querySelector(".pm-3d");
          if (h) h.classList.add("on");
          box.classList.add("has3d");
          // first time the face appears, show it speaking (with sound) once it has loaded
          if (!wasReady && box.isConnected) watch(false);
        }).catch(function () { var h = box.querySelector(".pm-3d"); if (h) h.remove(); has3d = false; });
    }
    if (!has3d || !m3dReady) { if (autoplay) playAndAnimate(box, zh, cards.length); else animate(box, 420); }
    else watch(!autoplay);     // reader.js already started the audio for words in the text
  }

  // words in a reading: reader.js fills #pop first (its handler was registered earlier)
  document.querySelectorAll(".w").forEach(function (w) {
    w.addEventListener("click", function () { attach(dataOf(w), false); });
  });

  // key-word lists (reading vocab + Words pages): a lips button opens the same popover
  var LIPS = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M12 7.2c-1.1 0-1.9.6-2.6.6C8 7.8 5.6 8.6 3 11.6c2.4 3.7 5.6 5.3 9 5.3s6.6-1.6 9-5.3c-2.6-3-5-3.8-6.4-3.8-.7 0-1.5-.6-2.6-.6zm0 2.6c1.4 0 2.6-.4 3.9-.4 1 0 2 .5 3 1.6-1.2.2-2.8.6-6.9.6s-5.7-.4-6.9-.6c1-1.1 2-1.6 3-1.6 1.3 0 2.5.4 3.9.4z"/></svg>';
  function escH(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  document.querySelectorAll(".vitem").forEach(function (it) {
    var d = dataOf(it);
    if (!d.zh || !cardsFor(d).length) return;
    var btn = document.createElement("button");
    btn.className = "s-lips";
    btn.title = "Mouth shape";
    btn.setAttribute("aria-label", "Show mouth shape");
    btn.innerHTML = LIPS;
    var after = it.querySelector(".s-mic") || it.querySelector(".s-play");
    if (after && after.nextSibling) it.insertBefore(btn, after.nextSibling); else it.appendChild(btn);
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      pop.innerHTML = '<div class="p-main"><div class="p-word"><span class="p-zh">' + escH(d.zh) + '</span>' +
        '<span class="p-py">' + escH(d.py) + '</span></div><div class="p-en">' + escH(d.en) + "</div></div>";
      pop.classList.add("show");
      attach(d, true);
    });
  });

  window.RCDMouth = { parse: parse };
})();
