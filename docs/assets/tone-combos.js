/* Read Mandarin —— 声调组合练习。window.RCD_TC 决定页面:
 *   "grid"   /tone-combos  组合表(HTML 由 build.py 生成):点词听录音;🎤 弹窗里逐词跟读、讯飞逐字查声调(speak.js);🎯 去练这个组合
 *   "drill"  /tone-drill   专项练习:勾选组合 → 听词选组合(或逐字点声调),按组合记正确率和「听成了什么」
 *   "pairs"  /tone-pairs   最小对立词:听一个,选是哪一个(买 / 卖、九点 / 酒店),按「哪两个声调」记正确率
 * 题库 assets/tone-combos.json(build.py tone_combo_data,确定的);判分、选项、统计是 games-core.js 的纯函数(有单元测试);
 * 界面零件借 games.js 的 window.RCD_GAME_KIT(同一套样式、播放、生词本)。成绩只存本机 localStorage rcd-games:
 *   c / m = 两种练习的局数、最好成绩(和 /tones 的 t 一样),cp = {组合: [对, 题数, {听成的组合: 次数}]},mc = {"3|4": 同上}。
 * 作业:页面带 ?hw=<作业 id>&t=<第几项> 时 classroom.js(ToneHW)读作业,调 window.RCD_TC_UI.homework() 出题,
 * 做完通过 o.save(结果) 交回去存进 submissions(见 classroom.js)。 */
(function () {
  "use strict";
  var K = window.RCD_GAME_KIT, G = window.RCD_GAMES, MODE = window.RCD_TC || "grid";
  if (!K || !G) return;
  var esc = K.esc, $ = K.$, $$ = K.$$, ic = K.ic, LS = K.LS, shuffle = K.shuffle;
  var ROOT = (document.body.getAttribute("data-audio-base") || "audio/").replace(/audio\/$/, "");
  var ROUND = 10, NOPT = 4;

  /* Icons: Lucide (https://lucide.dev), ISC License — added to the game kit's set. */
  Object.assign(K.ICONS, {
    "mic": '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
    "clipboard-list": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
    "log-in": '<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
    "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    "chart-column": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    "grid": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/>'
  });

  /* ================= helpers ================= */
  function label(k) { return String(k).split("-").map(function (t) { return t === "5" ? "0" : t; }).join(" + "); }
  function names(k) { return String(k).split("-").map(function (t) { return G.TONE_NAMES[t]; }).join(" + "); }
  function saidAs(k) { var h = G.heardKey(k); return h !== k ? "said " + label(h) : ""; }
  /** The pattern's contours as said (3+3 drawn as 2+3, half 3rd before another syllable), one small chart per syllable. */
  function art(k) {
    var h = G.heardKey(k).split("-");
    return G.shapes(k).map(function (p, i) {
      return '<svg class="gm-mc gm-mc-' + h[i] + '" viewBox="0 0 36 24" aria-hidden="true"><path d="' + K.contourD(p, 36, 24, 5, 4) + '"/></svg>';
    }).join("");
  }
  var SYL_N = { 1: "One syllable", 2: "Two syllables", 3: "Three syllables" };
  var TONE_ORD = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "neutral" };
  function contrastLabel(c) {
    return c.split(" ").map(function (x) { var p = x.split("|"); return TONE_ORD[p[0]] + " vs " + TONE_ORD[p[1]]; }).join(", ");
  }
  function pctCls(p) { return p >= 80 ? "good" : p >= 50 ? "mid" : "low"; }
  function hasSL(tag) { return !!(window.customElements && customElements.get(tag)); }
  function store() { return K.store(); }
  function saveStore(s) { LS.set(K.KEY, s); }

  /** A word as a speak.js row (.vitem): 🔊 plays the recording, 🎤 records and scores it (speak.js adds the mic). */
  function vitem(it) {
    var py = it.sy.map(function (s) { return G.markSyl(s.b, s.t); }).join(" ");
    return '<div class="vitem tc-vi" data-zh="' + esc(it.z) + '" data-py="' + esc(py) + '" data-syl="' + esc(py) + '" data-audio="' +
      esc(ROOT + "audio/w/" + encodeURIComponent(it.z) + ".mp3") + '"><button class="s-play" type="button" data-play aria-label="Play ' + esc(it.z) + '">🔊</button>' +
      '<div class="vtext"><span class="vzh" lang="zh-CN">' + esc(it.z) + '</span><span class="vpy">' + esc(py) + "</span>" +
      (it.e ? '<span class="ven">' + esc(it.e) + "</span>" : "") + "</div></div>";
  }
  /** Turn .vitem rows in box into read-aloud rows (speak.js) — or say why there's no microphone. */
  function bindSpeak(box, words) {
    $$(".tc-vi .s-play", box).forEach(function (b, i) {
      b.addEventListener("click", function (e) { e.stopPropagation(); K.play(words[i], 1, b); });
    });
    if (window.RCD_SPEAK_BIND) window.RCD_SPEAK_BIND(box);
    var note = $(".tc-nomic", box);
    if (note) note.hidden = !!$(".s-mic", box);
  }
  var NOMIC = '<p class="tc-nomic" hidden>' + ic("info") + "<span>This browser can’t record here, so read-aloud scoring is off — you can still listen.</span></p>";

  /** A plain dialog (Shoelace when it loaded, else the classroom overlay). Returns the body element. */
  function modal(title, bodyHtml) {
    var m;
    if (hasSL("sl-dialog")) {
      m = document.createElement("sl-dialog");
      m.className = "cl-dialog tc-dialog";
      m.innerHTML = '<div slot="label" class="cl-dlg-h"><span class="cl-dlg-t">' + title + "</span></div>" + '<div class="tc-dlg-b">' + bodyHtml + "</div>";
      document.body.appendChild(m);
      m.addEventListener("sl-after-hide", function (e) { if (e.target === m) m.remove(); });
      requestAnimationFrame(function () { m.show(); });
    } else {
      m = document.createElement("div");
      m.className = "cl-modal tc-dialog";
      m.innerHTML = '<div class="cl-mbox" role="dialog" aria-modal="true"><div class="cl-mhead"><div class="cl-dlg-h"><span class="cl-dlg-t">' + title + "</span></div>" +
        '<button class="cl-btn cl-btn--ghost cl-ibtn" data-close aria-label="Close">' + ic("x") + '</button></div><div class="cl-mbody tc-dlg-b">' + bodyHtml + "</div></div>";
      document.body.appendChild(m);
      var onKey = function (e) { if (e.key === "Escape") close(); };
      var close = function () { m.remove(); document.removeEventListener("keydown", onKey); };
      document.addEventListener("keydown", onKey);
      m.addEventListener("click", function (e) { if (e.target === m || e.target.closest("[data-close]")) close(); });
    }
    return $(".tc-dlg-b", m);
  }

  /* ================= data ================= */
  var dataP = null;
  function loadData() {
    if (!dataP) dataP = fetch(ROOT + "assets/tone-combos.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
      d.words = d.w.map(function (r, i) { return { i: i, z: r[0], sy: G.sylls(r[0], r[1]), e: r[2], l: r[3], f: r[4] ? r[4].split(" ") : [] }; });
      d.pats = d.p.map(function (p) { return { k: p[0], n: p[0].split("-").length, ex: p[1], pool: p[2] }; });
      d.byK = {};
      d.pats.forEach(function (p) { d.byK[p.k] = p; });
      d.keys = d.pats.map(function (p) { return p.k; });
      d.pairs = d.mp.map(function (x) { return [d.words[x[0]], d.words[x[1]]]; });
      return d;
    });
    return dataP;
  }

  /* ================= grid page (/tone-combos) ================= */
  function grid() {
    document.addEventListener("click", function (e) {
      var w = e.target.closest(".tc-w");
      if (w) { K.play({ z: w.getAttribute("data-w") }, 1, w); return; }
      var s = e.target.closest("[data-speak]");
      if (s) speakDialog(s.closest(".tc-cell"));
    });
  }
  function speakDialog(cell) {
    var k = cell.getAttribute("data-k");
    var words = $$(".tc-w", cell).map(function (b) {
      var z = b.getAttribute("data-w");
      return { z: z, sy: G.sylls(z, b.getAttribute("data-py")), e: b.getAttribute("data-e") || "" };
    });
    var said = saidAs(k);
    var box = modal('<span class="tc-dlg-art">' + art(k) + "</span>Read aloud · " + esc(label(k)),
      '<p class="tc-dlg-lead">Tap ' + ic("mic") + " and read the word, then stop. Each syllable’s initial, final and tone is checked." +
      (said ? " Remember: " + esc(label(k)) + " is " + esc(said) + "." : "") + "</p>" + NOMIC +
      '<div class="tc-vlist">' + words.map(vitem).join("") + "</div>" +
      '<p class="tc-dlg-foot">' + ic("info") + "<span>Scoring is for students in a teacher’s class — you’ll be asked to sign in.</span></p>");
    bindSpeak(box, words);
  }

  /* ================= drill + pairs ================= */
  var HW = null;   // homework run: { title, task, prev, back, save(result) -> Promise<{kept}> } (set by classroom.js)
  var GATE = null; // homework link without a usable homework: { signin } | { missing } | { error }

  var App = {
    boot: function () {
      var root = $("#tc-root");
      if (!root) return;
      this.root = root;
      this.kind = MODE;               // "drill" | "pairs"
      this.sk = MODE === "drill" ? "c" : "m";
      var pref = (store().pref || {})[this.sk] || {};
      var q = new URLSearchParams(location.search), self = this;
      this.cfg = MODE === "drill"
        ? { pats: q.get("p") ? q.get("p").split(",") : pref.pats || ["2-3", "3-2"], ans: pref.ans === "tap" ? "tap" : "pick" }
        : { syl: pref.syl === 1 || pref.syl === 2 ? pref.syl : 0 };
      document.addEventListener("keydown", function (e) { self.onKey(e); });
      loadData().then(function (d) {
        self.data = d;
        if (self.cfg.pats) self.cfg.pats = self.cfg.pats.filter(function (k) { return d.byK[k]; });
        root.removeAttribute("aria-busy");
        self.setup();
      }).catch(function (e) {
        console.warn("tone data failed", e);
        root.removeAttribute("aria-busy");
        root.innerHTML = '<div class="cl-panel">' + K.blank("circle-alert", "The drill couldn’t load", "Check your connection and refresh the page.",
          '<button class="cl-btn cl-btn--primary" onclick="location.reload()">' + ic("rotate-ccw") + "Try again</button>") + "</div>";
      });
    },
    savePref: function () {
      var s = store(); s.pref = s.pref || {};
      s.pref[this.sk] = this.kind === "drill" ? { pats: this.cfg.pats, ans: this.cfg.ans } : { syl: this.cfg.syl };
      saveStore(s);
    },

    /* ---------- pools ---------- */
    drillItems: function (pats, n) {
      var d = this.data, lists = shuffle(pats).map(function (k) { return shuffle(d.byK[k].pool.map(function (i) { return d.words[i]; })); });
      var out = [], seen = {}, guard = 0;
      while (out.length < n && guard++ < n * 20) {      // round robin over the patterns so each gets its share
        var any = false;
        for (var j = 0; j < lists.length && out.length < n; j++) {
          var w = lists[j].shift();
          if (!w) continue;
          any = true;
          if (seen[w.z]) continue;
          seen[w.z] = 1; out.push(w);
        }
        if (!any) break;
      }
      return shuffle(out);
    },
    pairPool: function (syl) {
      return this.data.pairs.filter(function (p) { return !syl || p[0].sy.length === syl; });
    },
    pairItems: function (syl, n) {
      return shuffle(this.pairPool(syl)).slice(0, n).map(function (p) {
        var t = Math.random() < 0.5 ? 0 : 1;
        return { pair: shuffle(p), w: p[t] };
      });
    },

    /* ---------- setup ---------- */
    setup: function () {
      this.state = "setup";
      this.round = null;
      document.body.classList.remove("gm-on");
      var h = this.hwPanel();
      if (!HW) h += this.kind === "drill" ? this.drillSetup() : this.pairSetup();
      this.root.innerHTML = h;
      this.bindHw();
      if (!HW) { if (this.kind === "drill") this.bindDrillSetup(); else this.bindPairSetup(); }
    },
    hwPanel: function () {
      if (HW) {
        var t = HW.task, p = HW.prev;
        var what = t.mode === "pairs" ? "Minimal pairs · " + (t.syl === 1 ? "one-syllable words · " : t.syl === 2 ? "two-syllable words · " : "") + t.n + " items"
          : "Tone patterns " + t.pats.map(label).join(", ") + " · " + t.n + " items · " + (t.ans === "tap" ? "tap each tone" : "pick the pattern");
        return '<section class="cl-panel tc-hwp"><span class="tc-hwp-i">' + ic("clipboard-list") + '</span><div class="tc-hwp-b"><span class="tc-hwp-k">Homework</span>' +
          "<h2>" + esc(HW.title) + "</h2><p>" + esc(what) + "</p>" +
          (p && p.total ? '<p class="tc-hwp-prev">' + ic("circle-check") + "Saved: " + p.correct + " / " + p.total + " correct" + (p.tries > 1 ? " · best of " + p.tries + " tries" : "") + "</p>" : "") +
          (t.mode !== "pairs" ? '<div class="tc-hwp-pats">' + t.pats.map(function (k) { return '<span class="tc-pc is-static"><span class="tc-pc-art">' + art(k) + "</span><b>" + esc(label(k)) + "</b></span>"; }).join("") + "</div>" : "") +
          '</div><div class="tc-hwp-a"><a class="cl-btn" href="' + esc(HW.back) + '">' + ic("arrow-left") + "All tasks</a>" +
          '<button class="cl-btn cl-btn--primary cl-btn--lg" id="tc-hw-go">' + ic("play") + (p && p.total ? "Try again" : "Start") + "</button></div></section>";
      }
      if (!GATE) return "";
      var msg = GATE.signin ? ["Homework", "Sign in to do this homework and save your result."]
        : GATE.missing ? ["Homework", "This homework isn’t available — it may have been removed, or it’s for another student. You can still practise below."]
        : ["Homework", "Couldn’t load the homework — check your connection and refresh. You can still practise below."];
      return '<section class="cl-panel tc-hwp is-gate"><span class="tc-hwp-i">' + ic("clipboard-list") + '</span><div class="tc-hwp-b"><span class="tc-hwp-k">' + msg[0] + "</span>" +
        "<p>" + esc(msg[1]) + '</p></div><div class="tc-hwp-a">' + (GATE.signin ? '<button class="cl-btn cl-btn--primary" id="tc-hw-in">' + ic("log-in") + "Sign in</button>"
          : '<a class="cl-btn" href="' + ROOT + 'homework">' + ic("arrow-left") + "My homework</a>") + "</div></section>";
    },
    bindHw: function () {
      var self = this, go = $("#tc-hw-go"), si = $("#tc-hw-in");
      if (go) go.addEventListener("click", function () { self.startHw(); });
      if (si) si.addEventListener("click", function () { GATE.signin(); });
    },
    startHw: function () {
      var t = HW.task, n = Math.max(4, Math.min(30, t.n | 0 || ROUND));
      if (t.mode === "pairs") return this.begin(this.pairItems(t.syl || 0, n), { ans: "pair", hw: true });
      var pats = (t.pats || []).filter(function (k) { return this.data.byK[k]; }, this);
      if (!pats.length) return K.toast("This drill has no patterns left — ask your teacher", true);
      this.begin(this.drillItems(pats, n), { ans: t.ans === "tap" ? "tap" : "pick", pats: pats, hw: true });
    },

    drillSetup: function () {
      var d = this.data, cfg = this.cfg, s = store(), cp = s.cp || {};
      var on = {}; cfg.pats.forEach(function (k) { on[k] = 1; });
      var chip = function (k) {
        var x = cp[k], acc = x && x[1] >= 3 ? Math.round(100 * x[0] / x[1]) : null;
        var said = saidAs(k);
        return '<button type="button" class="tc-pc' + (on[k] ? " is-on" : "") + '" data-k="' + k + '" aria-pressed="' + !!on[k] + '" title="' + esc(names(k) + (said ? " — " + said : "")) + '">' +
          '<span class="tc-pc-art">' + art(k) + "</span><b>" + esc(label(k)) + "</b>" +
          (acc != null ? '<span class="tc-pc-acc is-' + pctCls(acc) + '">' + acc + "%</span>" : "") + "</button>";
      };
      var groups = [1, 2, 3].map(function (n) {
        var ks = d.keys.filter(function (k) { return d.byK[k].n === n; });
        return '<div class="tc-pg"><div class="tc-pg-h"><span>' + SYL_N[n] + '</span><button type="button" class="cl-linkbtn" data-all="' + n + '">' +
          (ks.every(function (k) { return on[k]; }) ? "None" : "All") + '</button></div><div class="tc-pcs tc-pcs-' + n + '">' + ks.map(chip).join("") + "</div></div>";
      }).join("");
      var weak = G.patWeak(cp, 3).filter(function (r) { return r.pct < 80 && d.byK[r.k]; });
      var quick = '<div class="tc-quick">' +
        '<button type="button" class="gm-chip" data-q="3">' + ic("target") + "Has a 3rd tone</button>" +
        '<button type="button" class="gm-chip" data-q="33">Two 3rd tones (3 + 3)</button>' +
        '<button type="button" class="gm-chip" data-q="5">Ends light (+ 0)</button>' +
        '<button type="button" class="gm-chip" data-q="weak"' + (weak.length ? "" : " disabled") + ">" + ic("flame") + "My weakest</button>" +
        '<button type="button" class="gm-chip" data-q="none">' + ic("x") + "Clear</button></div>";
      var ans = [["pick", "Pick the pattern", "Hear a word, choose from four patterns", "layers"], ["tap", "Tap each tone", "Pick 1–5 for every syllable", "keyboard"]]
        .map(function (a) {
          var sel = cfg.ans === a[0];
          return '<button type="button" class="gm-opt' + (sel ? " is-on" : "") + '" role="radio" aria-checked="' + sel + '" data-ans="' + a[0] + '">' +
            '<span class="gm-opt-art gm-opt-ic">' + ic(a[3]) + '</span><span class="gm-opt-b"><b>' + a[1] + "</b><span>" + a[2] + "</span></span>" +
            '<span class="gm-opt-tick">' + ic("check") + "</span></button>";
        }).join("");
      return '<section class="cl-panel gm-setup tc-setup"><div class="gm-setup-in">' +
        '<div class="gm-field"><div class="tc-lblrow"><span class="gm-lbl">Patterns to practise</span><span class="tc-count" id="tc-count"></span></div>' + quick + groups + "</div>" +
        '<div class="gm-field"><span class="gm-lbl" id="tc-ans-l">Answer by</span><div class="gm-opts gm-opts2" role="radiogroup" aria-labelledby="tc-ans-l">' + ans + "</div></div>" +
        '<div class="gm-go-row"><button class="cl-btn cl-btn--primary cl-btn--lg gm-go" id="gm-go">' + ic("play") + "Start round</button>" +
        '<span class="gm-go-meta" id="gm-meta"></span><span class="rv-hint"><kbd>Enter</kbd> to start</span></div>' +
        '<p class="gm-msg" id="gm-msg" hidden></p></div></section>' + this.tiles() + this.weakPanel(cp);
    },
    tiles: function () {
      var st = K.statsOf(null, this.sk), acc = st.q ? Math.round(st.ok * 100 / st.q) : null;
      return '<div class="cl-tiles">' +
        K.tTile("trophy", "Rounds", st.n, st.last ? "Last played " + (st.last === K.today() ? "today" : st.last) : "None yet", st.n ? "ok" : "") +
        K.tTile("target", "Best score", st.best == null ? "—" : st.best + "<small>%</small>", "Best round so far", st.best >= 90 ? "ok" : "") +
        K.tTile("flame", "Best combo", st.combo, st.combo ? "Right in a row" : "Answer right in a row", st.combo >= 5 ? "warn" : "") +
        K.tTile("layers", "Accuracy", acc == null ? "—" : acc + "<small>%</small>", st.q ? Math.round(st.q) + " items answered" : "All rounds together", "") + "</div>";
    },
    /** Per-pattern (or per-contrast) accuracy over all rounds on this device, worst first. */
    weakPanel: function (st) {
      var drill = this.kind === "drill", rows = G.patWeak(st, 1).slice(0, 10);
      var h = '<section class="cl-panel tc-weak"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">' +
        (drill ? "How you hear each pattern" : "How you hear each contrast") + ' <span class="zh">' + (drill ? "组合正确率" : "声调对比") + "</span></h2>" +
        '<span class="cl-sub">All rounds on this device · weakest first</span></div>' +
        (drill && rows.some(function (r) { return r.pct < 80; }) ? '<div class="cl-panel-tools"><button class="cl-btn cl-btn--sm" data-q="weak">' + ic("target") + "Drill the weakest</button></div>" : "") +
        "</header>";
      if (!rows.length) return h + K.blank("chart-column", "Nothing yet", drill ? "Play a round — your accuracy for every pattern, and what you took it for, shows up here."
        : "Play a round — you’ll see which tone contrasts (say 3rd vs 4th) trip you up.") + "</section>";
      return h + '<ul class="tc-wlist">' + rows.map(function (r) {
        var mix = r.mix.slice(0, 2).map(function (m) { return (drill ? label(m[0]) : m[0]) + (m[1] > 1 ? " ×" + m[1] : ""); });
        return '<li><span class="tc-wl-k">' + (drill ? '<span class="tc-pc-art">' + art(r.k) + "</span><b>" + esc(label(r.k)) + "</b>" : "<b>" + esc(contrastLabel(r.k)) + "</b>") + "</span>" +
          '<span class="tc-bar is-' + pctCls(r.pct) + '"><i style="width:' + r.pct + '%"></i></span>' +
          '<span class="tc-wl-n"><b>' + r.pct + "%</b> " + r.ok + "/" + r.n + "</span>" +
          '<span class="tc-wl-mix">' + (mix.length ? (drill ? "Heard as " : "Picked ") + esc(mix.join(", ")) : "") + "</span></li>";
      }).join("") + "</ul></section>";
    },
    bindDrillSetup: function () {
      var self = this, cfg = this.cfg, d = this.data;
      var redraw = function (focusSel) { self.savePref(); self.setup(); if (focusSel) { var el = $(focusSel, self.root); if (el) el.focus(); } };
      $$("[data-k]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.getAttribute("data-k"), i = cfg.pats.indexOf(k);
          if (i >= 0) cfg.pats.splice(i, 1); else cfg.pats.push(k);
          redraw('[data-k="' + k + '"]');
        });
      });
      $$("[data-all]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          var n = +b.getAttribute("data-all"), ks = d.keys.filter(function (k) { return d.byK[k].n === n; });
          var all = ks.every(function (k) { return cfg.pats.indexOf(k) >= 0; });
          cfg.pats = cfg.pats.filter(function (k) { return ks.indexOf(k) < 0; });
          if (!all) cfg.pats = cfg.pats.concat(ks);
          redraw('[data-all="' + n + '"]');
        });
      });
      $$("[data-q]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          var q = b.getAttribute("data-q");
          if (q === "none") cfg.pats = [];
          else if (q === "weak") cfg.pats = G.patWeak(store().cp || {}, 3).filter(function (r) { return r.pct < 80 && d.byK[r.k]; }).slice(0, 6).map(function (r) { return r.k; });
          else if (q === "3") cfg.pats = d.keys.filter(function (k) { return k.split("-").indexOf("3") >= 0 && k.indexOf("3-3") < 0; });
          else if (q === "33") cfg.pats = d.keys.filter(function (k) { return k.indexOf("3-3") >= 0; }).concat(["2-3"]);
          else if (q === "5") cfg.pats = d.keys.filter(function (k) { return /-5$/.test(k) && d.byK[k].n === 2; });
          redraw();
        });
      });
      $$("[data-ans]", this.root).forEach(function (b) {
        b.addEventListener("click", function () { cfg.ans = b.getAttribute("data-ans"); redraw('[data-ans="' + cfg.ans + '"]'); });
      });
      $("#gm-go").addEventListener("click", function () { self.start(); });
      var n = cfg.pats.length, words = 0;
      cfg.pats.forEach(function (k) { words += d.byK[k].pool.length; });
      $("#tc-count").textContent = n ? n + (n === 1 ? " pattern" : " patterns") + " · " + words + " words" : "";
      var go = $("#gm-go"), msg = $("#gm-msg");
      go.disabled = !n;
      $("#gm-meta").textContent = n ? Math.min(ROUND, words) + " items · about " + Math.max(1, Math.round(Math.min(ROUND, words) * 0.15)) + " min" : "";
      msg.hidden = !!n;
      msg.innerHTML = n ? "" : ic("info") + "<span>Tick at least one pattern above — or use a quick pick.</span>";
    },

    pairSetup: function () {
      var cfg = this.cfg, self = this, s = store();
      var opts = [[0, "Both", "One- and two-syllable words"], [1, "One syllable", "买 / 卖, 汤 / 糖"], [2, "Two syllables", "九点 / 酒店"]].map(function (o) {
        var sel = cfg.syl === o[0], n = self.pairPool(o[0]).length;
        return '<button type="button" class="gm-opt' + (sel ? " is-on" : "") + '" role="radio" aria-checked="' + sel + '" data-syl="' + o[0] + '">' +
          '<span class="gm-opt-art"><span class="gm-opt-zh2">' + (o[0] === 2 ? "九点" : o[0] === 1 ? "买卖" : "汤糖") + '</span></span><span class="gm-opt-b"><b>' + o[1] + "</b><span>" + o[2] + '</span><em class="gm-opt-n">' + n + " pairs</em></span>" +
          '<span class="gm-opt-tick">' + ic("check") + "</span></button>";
      }).join("");
      return '<section class="cl-panel gm-setup tc-setup"><div class="gm-setup-in">' +
        '<div class="gm-field"><span class="gm-lbl" id="tc-syl-l">Words</span><div class="gm-opts" role="radiogroup" aria-labelledby="tc-syl-l">' + opts + "</div></div>" +
        '<div class="gm-go-row"><button class="cl-btn cl-btn--primary cl-btn--lg gm-go" id="gm-go">' + ic("play") + "Start round</button>" +
        '<span class="gm-go-meta">' + ROUND + " pairs · about 1 min</span><span class=\"rv-hint\"><kbd>Enter</kbd> to start</span></div></div></section>" +
        this.tiles() + this.weakPanel(s.mc || {});
    },
    bindPairSetup: function () {
      var self = this;
      $$("[data-syl]", this.root).forEach(function (b) {
        b.addEventListener("click", function () {
          self.cfg.syl = +b.getAttribute("data-syl"); self.savePref(); self.setup();
          var el = $('[data-syl="' + self.cfg.syl + '"]', self.root); if (el) el.focus();
        });
      });
      $("#gm-go").addEventListener("click", function () { self.start(); });
    },

    /* ---------- round ---------- */
    start: function (items) {
      if (items) return this.begin(items, this.lastOpts);
      if (this.kind === "pairs") return this.begin(this.pairItems(this.cfg.syl, ROUND), { ans: "pair" });
      if (!this.cfg.pats.length) return;
      this.begin(this.drillItems(this.cfg.pats, ROUND), { ans: this.cfg.ans, pats: this.cfg.pats.slice() });
    },
    begin: function (items, opts) {
      if (!items.length) return this.setup();
      this.lastOpts = opts;
      this.state = "play";
      this.round = { items: items, i: -1, res: [], combo: 0, best: 0, t0: Date.now(), ans: opts.ans, pats: opts.pats || [], hw: !!opts.hw };
      document.body.classList.add("gm-on");
      var self = this;
      this.root.innerHTML = '<div class="gm-play">' +
        '<div class="gm-bar">' + K.tip("End the round (Esc)", '<button class="cl-btn cl-btn--ghost cl-btn--sm gm-exit" id="gm-exit">' + ic("x") + "<span>End</span></button>") +
        '<ol class="gm-dots" aria-label="Progress">' + items.map(function () { return "<li></li>"; }).join("") + "</ol>" +
        '<span class="gm-combo" id="gm-combo" aria-live="polite" hidden></span><span class="gm-count" id="gm-count"></span></div>' +
        '<article class="gm-card" id="gm-card"></article><p class="rv-keys gm-keys" id="gm-keys"></p></div>';
      $("#gm-exit").addEventListener("click", function () { self.end(); });
      this.next();
      window.scrollTo({ top: 0, behavior: "auto" });
    },
    cur: function () { var R = this.round; var x = R.items[R.i]; return x.w || x; },
    next: function () {
      var R = this.round, self = this;
      clearTimeout(this.autoT);
      R.i++;
      if (R.i >= R.items.length) return this.summary();
      R.answered = false; R.picks = []; R.at = 0;
      var x = R.items[R.i], it = this.cur();
      $("#gm-count").innerHTML = "<b>" + (R.i + 1) + "</b> / " + R.items.length;
      $$(".gm-dots li", this.root).forEach(function (li, k) { li.classList.toggle("is-cur", k === R.i); });
      var card = $("#gm-card");
      card.className = "gm-card";
      var badge = R.ans === "pair" ? "Which word?" : SYL_N[it.sy.length];
      var top = '<div class="gm-card-top"><span class="cl-badge gm-tag">' + esc(badge) + "</span>" +
        '<div class="gm-aud">' + K.tip("Slow (S)", '<button class="cl-btn cl-btn--sm gm-slow" id="gm-slow" aria-label="Play slowly">' + ic("snail") + "<span>Slow</span></button>") + "</div></div>" +
        '<button class="gm-listen" id="gm-listen" aria-label="Play again (Space)"><span class="gm-ring" aria-hidden="true"></span><span class="gm-ring gm-ring2" aria-hidden="true"></span>' + ic("volume-2") + "</button>" +
        '<span class="gm-listen-l">Tap to hear it again</span>';
      var body;
      if (R.ans === "pair") {
        body = '<div class="gm-act" id="gm-act"><div class="tc-pair" role="group" aria-label="Which did you hear?">' + x.pair.map(function (w, j) {
          return '<button type="button" class="tc-pw" data-pw="' + j + '"><b lang="zh-CN">' + esc(w.z) + "</b><i>" + esc(K.pyLine(w.sy)) + "</i>" +
            '<span class="tc-pw-e">' + esc(w.e) + "</span><kbd>" + (j + 1) + "</kbd></button>";
        }).join("") + "</div></div>";
      } else if (R.ans === "pick") {
        R.opts = G.patOptions(it.sy, R.pats, this.data.keys, NOPT);
        body = '<div class="gm-act" id="gm-act"><div class="tc-opts" role="group" aria-label="Which pattern did you hear?">' + R.opts.map(function (k, j) {
          var said = saidAs(k);
          return '<button type="button" class="tc-opt" data-o="' + esc(k) + '"><span class="tc-opt-art">' + art(k) + "</span><b>" + esc(label(k)) + "</b>" +
            "<span>" + esc(said ? said.charAt(0).toUpperCase() + said.slice(1) : names(k)) + "</span><kbd>" + (j + 1) + "</kbd></button>";
        }).join("") + "</div></div>";
      } else {
        var slots = it.sy.map(function (s, i) {
          return '<button type="button" class="gm-slot' + (i === 0 ? " is-act" : "") + '" data-slot="' + i + '" aria-label="Syllable ' + (i + 1) + '">' +
            '<span class="gm-slot-py">' + esc(s.b) + '</span><span class="gm-slot-t" aria-hidden="true">?</span></button>';
        }).join('<span class="gm-slot-sep" aria-hidden="true"></span>');
        var pick = [1, 2, 3, 4, 5].map(function (t) {
          return '<button type="button" class="gm-tb gm-tb' + t + '" data-t="' + t + '"><span class="gm-tb-c">' + K.miniContour(t, 1) + "</span>" +
            "<b>" + (t === 5 ? "0 / 5" : t) + "</b><span>" + G.TONE_NAMES[t] + "</span><kbd>" + t + "</kbd></button>";
        }).join("");
        body = '<div class="gm-slots" id="gm-slots">' + slots + '</div><div class="gm-act" id="gm-act"><div class="gm-tbs" role="group" aria-label="Pick the tone">' + pick + "</div></div>";
      }
      card.innerHTML = top + body;
      void card.offsetWidth; card.classList.add("is-in");
      $("#gm-listen").addEventListener("click", function () { K.play(it, 1, $("#gm-listen")); });
      $("#gm-slow").addEventListener("click", function () { K.play(it, 0.7, $("#gm-slow")); });
      $$("[data-pw]", card).forEach(function (b) { b.addEventListener("click", function () { self.answerPair(+b.getAttribute("data-pw")); }); });
      $$("[data-o]", card).forEach(function (b) { b.addEventListener("click", function () { self.answerPick(b.getAttribute("data-o")); }); });
      $$("[data-t]", card).forEach(function (b) { b.addEventListener("click", function () { self.pickTone(+b.getAttribute("data-t")); }); });
      $$("[data-slot]", card).forEach(function (b) {
        b.addEventListener("click", function () { if (R.answered) return; R.at = +b.getAttribute("data-slot"); self.paintSlots(); });
      });
      // a tap anywhere in the card after answering stops the auto "next" (they may want the mic or the star)
      card.addEventListener("pointerdown", function () { if (R.answered) clearTimeout(self.autoT); });
      $("#gm-keys").innerHTML = ic("keyboard") + (R.ans === "tap" ? "<span><kbd>1</kbd>–<kbd>5</kbd> pick tones</span><span><kbd>⌫</kbd> undo</span>"
        : "<span><kbd>1</kbd>–<kbd>" + (R.ans === "pair" ? 2 : NOPT) + "</kbd> choose</span>") +
        "<span><kbd>Space</kbd> play again</span><span><kbd>S</kbd> slow</span><span><kbd>Enter</kbd> next</span><span><kbd>Esc</kbd> end</span>";
      K.play(it, 1, $("#gm-listen"));
    },

    /* ---------- answers ---------- */
    answerPick: function (k) {
      var R = this.round, it = this.cur();
      if (!R || R.answered || this.state !== "play") return;
      var ok = G.patOk(it.sy, k), want = G.patternOf(it.sy);
      $$("[data-o]", this.root).forEach(function (b) {
        var o = b.getAttribute("data-o");
        b.disabled = true;
        if (o === want) b.classList.add("is-ok");
        else if (o === k) b.classList.add("is-bad");
      });
      this.record(it, ok, k, want);
      this.feedback(it, ok, ok ? "" : "You picked " + label(k) + ".");
    },
    paintSlots: function () {
      var R = this.round, it = this.cur();
      $$("[data-slot]", this.root).forEach(function (b, i) {
        var t = R.picks[i];
        b.classList.toggle("is-act", i === R.at && !R.answered);
        b.classList.toggle("is-set", !!t);
        $(".gm-slot-py", b).textContent = t ? G.markSyl(it.sy[i].b, t) : it.sy[i].b;
        $(".gm-slot-t", b).innerHTML = t ? K.miniContour(t, R.picks[i - 1] || 1) : "?";
      });
    },
    pickTone: function (t) {
      var R = this.round;
      if (!R || R.answered || this.state !== "play" || R.ans !== "tap") return;
      var it = this.cur();
      R.picks[R.at] = t;
      var nx = -1;
      for (var k = 0; k < it.sy.length; k++) if (!R.picks[k]) { nx = k; break; }
      if (nx >= 0) { R.at = nx; return this.paintSlots(); }
      this.paintSlots();
      var r = G.toneCheck(it.sy, R.picks, false), want = G.patternOf(it.sy);
      R.answered = true;
      $("#gm-slots").outerHTML = '<div class="gm-slots gm-slots-res" id="gm-slots">' + it.sy.map(function (s, i) {
        var got = R.picks[i], okI = r.each[i];
        return '<div class="gm-res' + (okI ? " is-ok" : " is-bad") + '"><span class="gm-res-h" lang="zh-CN">' + esc(s.h) + "</span>" +
          '<span class="gm-res-py">' + esc(G.markSyl(s.b, r.want[i])) + "</span>" + K.chart(r.want[i], okI ? 0 : got, r.want[i - 1] || 1) +
          '<span class="gm-res-t">' + (okI ? ic("check") + G.TONE_NAMES[got] : "You: " + G.TONE_NAMES[got]) + "</span></div>";
      }).join("") + "</div>";
      this.record(it, r.ok, R.picks.join("-"), want);
      this.feedback(it, r.ok, "");
    },
    undoTone: function () {
      var R = this.round;
      if (!R || R.answered || R.ans !== "tap") return;
      for (var k = R.picks.length - 1; k >= 0; k--) if (R.picks[k]) { R.picks[k] = 0; R.at = k; break; }
      this.paintSlots();
    },
    answerPair: function (j) {
      var R = this.round;
      if (!R || R.answered || this.state !== "play" || R.ans !== "pair") return;
      var x = R.items[R.i], pick = x.pair[j], ok = pick === x.w, self = this;
      $$("[data-pw]", this.root).forEach(function (b, i) {
        b.disabled = true;
        var w = x.pair[i];
        b.classList.add(w === x.w ? "is-ok" : i === j ? "is-bad" : "is-off");
        // after answering, each card plays its own word so the two can be compared
        var p = document.createElement("span");
        p.className = "tc-pw-play"; p.setAttribute("role", "button"); p.setAttribute("tabindex", "0"); p.setAttribute("data-play", "");
        p.setAttribute("aria-label", "Play " + w.z); p.innerHTML = ic("volume-2");
        b.appendChild(p);
        b.disabled = false;
        b.classList.add("is-done");
        b.addEventListener("click", function (e) { e.preventDefault(); clearTimeout(self.autoT); K.play(w, 1, p); });
      });
      this.record(x.w, ok, pick.z, G.pairKey(x.pair[0].sy, x.pair[1].sy), pick);
      var other = x.pair[0] === x.w ? x.pair[1] : x.pair[0];
      this.feedback(x.w, ok, ok ? "Not " + other.z + " " + K.pyLine(other.sy) + " — tap either card to compare." : "You picked " + pick.z + " " + K.pyLine(pick.sy) + ". Tap the cards to hear both.");
    },
    /** One answer: dots, combo, the per-pattern (drill) or per-contrast (pairs) tally for this round. */
    record: function (it, ok, picked, key, pickedWord) {
      var R = this.round;
      R.answered = true;
      if (ok) { R.combo++; R.best = Math.max(R.best, R.combo); } else R.combo = 0;
      R.res[R.i] = { it: it, score: ok ? 1 : 0, picked: picked, key: key, pw: pickedWord };
      var li = $$(".gm-dots li", this.root)[R.i];
      if (li) li.className = ok ? "is-ok" : "is-bad";
      var c = $("#gm-combo");
      if (R.combo >= 2) { c.hidden = false; c.innerHTML = ic("flame") + "<b>" + R.combo + "</b><span>in a row</span>"; }
      else c.hidden = true;
      $("#gm-card").classList.add(ok ? "is-ok" : "is-bad");
    },
    feedback: function (it, ok, line) {
      var R = this.round, self = this, last = R.i === R.items.length - 1;
      var note = G.sandhi(it.sy), py = K.pyLine(it.sy), heard = K.pyLine(it.sy, G.spoken(it.sy));
      var head = ok ? '<span class="gm-verdict is-ok">' + ic("circle-check") + (R.combo >= 3 ? "Correct — " + R.combo + " in a row!" : "Correct!") + "</span>"
        : '<span class="gm-verdict is-bad">' + ic("circle-x") + "Not quite — it’s " + (R.ans === "pair" ? esc(it.z) : esc(label(G.patternOf(it.sy)))) + "</span>";
      // the word itself is the read-aloud row below (play · mic · pinyin · meaning); only flag a tone change here
      var word = heard !== py ? '<p class="tc-saidas"><em class="tc-flag">said ' + esc(heard) + "</em></p>" : "";
      var nb = note ? '<div class="gm-note-box">' + ic("lightbulb") + "<div><b>" + esc(note.title) + "</b><p>" + esc(note.text) + "</p></div></div>" : "";
      var act = $("#gm-act");
      act.className = "gm-act is-fb";
      var keep = act.innerHTML;    // the options / pair cards stay, marked right and wrong
      act.innerHTML = (R.ans === "tap" ? "" : keep) + '<div class="gm-fb" role="status">' + head + (line ? '<p class="gm-why">' + esc(line) + "</p>" : "") + word + nb +
        '<div class="tc-say">' + NOMIC + vitem(it) + "</div></div>" +
        '<div class="gm-fb-a">' + this.starBtn(it) + '<button class="cl-btn cl-btn--primary cl-btn--lg gm-next" id="gm-next">' + (last ? "See results" : "Next") + ic("arrow-right") + "</button></div>";
      // re-bind the kept option buttons (innerHTML copy dropped their listeners)
      if (R.ans === "pair") {
        var x = R.items[R.i];
        $$("[data-pw]", act).forEach(function (b, i) {
          var p = $(".tc-pw-play", b);
          b.addEventListener("click", function (e) { e.preventDefault(); clearTimeout(self.autoT); K.play(x.pair[i], 1, p); });
        });
      }
      bindSpeak($(".tc-say", act), [it]);
      this.bindStars(act);
      $("#gm-next").addEventListener("click", function () { self.next(); });
      $("#gm-next").focus({ preventScroll: true });
      $(".gm-listen-l").textContent = "Hear it again";
      if (ok && !note) this.autoT = setTimeout(function () { if (self.round === R && R.answered && !document.querySelector(".sp-panel")) self.next(); }, 1500);
    },
    starBtn: function (it) {
      var on = K.inWb(it.z);
      return '<button type="button" class="cl-btn gm-star' + (on ? " is-on" : "") + '" data-star="' + esc(it.z) + '" aria-pressed="' + on + '">' + ic("star") +
        "<span>" + (on ? "In your review" : "Add to review") + "</span></button>";
    },
    bindStars: function (el) {
      var self = this;
      $$("[data-star]", el).forEach(function (b) {
        b.addEventListener("click", function () {
          clearTimeout(self.autoT);
          var z = b.getAttribute("data-star"), it = self.findItem(z);
          if (!it) return;
          var on = K.toggleWb(it);
          $$('[data-star="' + z + '"]', self.root).forEach(function (x) {
            x.classList.toggle("is-on", on); x.setAttribute("aria-pressed", String(on));
            var sp = $("span", x); if (sp && !x.classList.contains("gm-star-sm")) sp.textContent = on ? "In your review" : "Add to review";
          });
          K.toast(on ? z + " added to your word review" : z + " taken out of your word review");
          self.paintAllBtn();
        });
      });
    },
    findItem: function (z) {
      var R = this.round;
      for (var k = 0; R && k < R.items.length; k++) {
        var x = R.items[k];
        if (x.pair) { for (var j = 0; j < 2; j++) if (x.pair[j].z === z) return x.pair[j]; }
        else if (x.z === z) return x;
      }
      return null;
    },
    end: function () {
      var R = this.round, self = this;
      if (!R) return;
      var done = R.res.filter(Boolean).length;
      if (!done) return this.setup();
      K.confirmDlg({ title: "End this round?", body: "You’ve answered " + done + " of " + R.items.length + "." + (R.hw ? " Homework is only saved for a finished round." : " You’ll see how those went."),
        ok: "End round", cancel: "Keep going", icon: "flag" }).then(function (yes) { if (yes && self.round === R) self.summary(true); });
    },

    /* ---------- summary ---------- */
    summary: function (early) {
      var R = this.round, self = this, drill = this.kind === "drill";
      clearTimeout(this.autoT);
      this.state = "done";
      var res = R.res.filter(Boolean), n = res.length;
      var right = res.filter(function (x) { return x.score === 1; }).length, pct = n ? Math.round(right * 100 / n) : 0;
      var secs = Math.round((Date.now() - R.t0) / 1000), time = Math.floor(secs / 60) + ":" + K.pad(secs % 60);
      // this device's stats (homework rounds count too)
      var s = store(), g = this.sk, st = K.statsOf(s, g), newBest = n >= 5 && pct > 0 && (st.best == null || pct > st.best);
      s[g] = { n: st.n + 1, q: st.q + n, ok: st.ok + right, best: n >= 5 ? Math.max(st.best == null ? 0 : st.best, pct) : st.best, combo: Math.max(st.combo, R.best), last: K.today() };
      var tally = drill ? (s.cp = s.cp || {}) : (s.mc = s.mc || {}), round = {};
      res.forEach(function (x) { G.patStat(tally, x.key, !!x.score, x.picked); G.patStat(round, x.key, !!x.score, x.picked); });
      s.days = s.days || {}; s.days[K.today()] = (s.days[K.today()] | 0) + 1;
      saveStore(s);
      var misses = res.filter(function (x) { return !x.score; });
      this.missItems = misses.map(function (x) { return R.ans === "pair" ? R.items[R.res.indexOf(x)] : x.it; });
      var perfect = n && right === n, ring = 2 * Math.PI * 52, off = ring * (1 - pct / 100);
      var h = '<div class="rv-done gm-done">' +
        '<div class="gm-done-h"><div class="gm-score' + (perfect ? " is-perfect" : "") + (pct >= 80 ? " sc-ok" : pct >= 50 ? " sc-warn" : " sc-bad") + '" role="img" aria-label="Score ' + pct + ' percent">' +
        '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="gm-sc-bg" cx="60" cy="60" r="52"/><circle class="gm-sc-fg" cx="60" cy="60" r="52" ' +
        'stroke-dasharray="' + ring.toFixed(1) + '" stroke-dashoffset="' + (K.reduced ? off : ring).toFixed(1) + '" data-off="' + off.toFixed(1) + '"/></svg>' +
        "<b>" + pct + "<small>%</small></b></div>" +
        "<div><h2>" + (perfect ? "Perfect round" : pct >= 80 ? "Great listening" : pct >= 50 ? "Round complete" : "Keep at it") +
        ' <span class="zh">' + (perfect ? "满分" : pct >= 80 ? "很好" : pct >= 50 ? "完成" : "加油") + "</span></h2>" +
        "<p>" + right + " of " + n + " right · " + time + "</p>" +
        (newBest ? '<p class="gm-rec">' + ic("trophy") + "New best score</p>" : "") +
        (R.hw ? '<p class="tc-hwsave" id="tc-hwsave" aria-live="polite"></p>' : "") + "</div></div>";
      // what got mixed up with what, this round
      var rows = G.patWeak(round, 1);
      h += '<section class="cl-panel tc-weak"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">' + (drill ? "By pattern" : "By contrast") +
        ' <span class="zh">本局</span></h2><span class="cl-sub">This round, weakest first</span></div></header><ul class="tc-wlist">' + rows.map(function (r) {
          var mix = r.mix.map(function (m) { return (drill ? label(m[0]) : m[0]) + (m[1] > 1 ? " ×" + m[1] : ""); });
          return '<li><span class="tc-wl-k">' + (drill ? '<span class="tc-pc-art">' + art(r.k) + "</span><b>" + esc(label(r.k)) + "</b>" : "<b>" + esc(contrastLabel(r.k)) + "</b>") + "</span>" +
            '<span class="tc-bar is-' + pctCls(r.pct) + '"><i style="width:' + r.pct + '%"></i></span><span class="tc-wl-n"><b>' + r.ok + "/" + r.n + "</b></span>" +
            '<span class="tc-wl-mix">' + (mix.length ? (drill ? "Heard as " : "Picked ") + esc(mix.join(", ")) : "") + "</span></li>";
        }).join("") + "</ul></section>";
      if (misses.length) {
        h += '<section class="cl-panel gm-miss"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Worth another listen <span class="zh">再听听</span></h2>' +
          '<span class="cl-sub">' + misses.length + (misses.length === 1 ? " word" : " words") + ' to practise</span></div><div class="cl-panel-tools"><button class="cl-btn cl-btn--sm" id="gm-starall">' +
          ic("star") + "<span></span></button></div></header><ul class=\"gm-mlist\">" + misses.map(function (x, k) { return self.missRow(x, k); }).join("") + "</ul></section>";
      } else {
        h += '<section class="cl-panel gm-allright">' + K.blank("sparkles", "Nothing missed", "Every item right — try more patterns, or tap each tone instead.") + "</section>";
      }
      h += '<div class="rv-done-a gm-done-a">' + (R.hw ? '<a class="cl-btn cl-btn--primary cl-btn--lg" href="' + esc(HW.back) + '">' + ic("arrow-left") + "Back to homework</a>" +
          '<button class="cl-btn cl-btn--lg" id="gm-again">' + ic("rotate-ccw") + "Try again</button>"
        : '<button class="cl-btn cl-btn--primary cl-btn--lg" id="gm-again">' + ic("rotate-ccw") + "Play again</button>" +
          (misses.length ? '<button class="cl-btn cl-btn--lg" id="gm-redo">' + ic("repeat") + "Practise the " + misses.length + (misses.length === 1 ? " miss" : " misses") + "</button>" : "") +
          '<button class="cl-btn cl-btn--ghost cl-btn--lg" id="gm-set">' + ic("sliders-horizontal") + (drill ? "Change patterns" : "Change words") + "</button>") +
        '<a class="cl-btn cl-btn--ghost cl-btn--lg" href="' + (drill ? "tone-pairs" : "tone-drill") + '">' + ic("ear") + (drill ? "Minimal pairs" : "Pattern drill") + "</a></div></div>";
      this.root.innerHTML = h;
      var fg = $(".gm-sc-fg", this.root);
      if (fg && !K.reduced) requestAnimationFrame(function () { requestAnimationFrame(function () { fg.style.strokeDashoffset = fg.getAttribute("data-off"); }); });
      $$("[data-replay]", this.root).forEach(function (b) { b.addEventListener("click", function () { play1(misses[+b.getAttribute("data-replay")].it, b); }); });
      function play1(it, b) { K.play(it, 1, b); }
      this.bindStars(this.root);
      var all = $("#gm-starall");
      if (all) all.addEventListener("click", function () {
        var add = misses.map(function (x) { return x.it; }).filter(function (it) { return !K.inWb(it.z); });
        add.forEach(function (it) { K.toggleWb(it); });
        $$("[data-star]", self.root).forEach(function (x) { x.classList.add("is-on"); x.setAttribute("aria-pressed", "true"); });
        K.toast(add.length + (add.length === 1 ? " word" : " words") + " added to your word review");
        self.paintAllBtn();
      });
      this.paintAllBtn();
      $("#gm-again").addEventListener("click", function () { if (R.hw) self.startHw(); else self.start(); });
      var redo = $("#gm-redo");
      if (redo) redo.addEventListener("click", function () { self.start(shuffle(self.missItems)); });
      var set = $("#gm-set");
      if (set) set.addEventListener("click", function () { self.setup(); window.scrollTo({ top: 0 }); });
      $("#gm-again").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "auto" });
      if (R.hw) this.saveHw(res, round, n, right, early);
    },
    /** Homework: hand the round to classroom.js (which keeps the best try) and say what happened. */
    saveHw: function (res, round, n, right, early) {
      var line = $("#tc-hwsave");
      if (early) { line.className = "tc-hwsave bad"; line.innerHTML = ic("circle-alert") + "Round ended early — homework not saved. Try again to finish it."; return; }
      var per = {};
      Object.keys(round).forEach(function (k) { per[k] = [round[k][0], round[k][1]]; });
      var result = { done: true, correct: right, total: n, per: per,
        wrong: res.filter(function (x) { return !x.score; }).map(function (x) { return x.it.z; }).slice(0, 40), at: new Date().toISOString() };
      var save = function () {
        line.className = "tc-hwsave"; line.innerHTML = '<span class="cl-spin" aria-hidden="true"></span>Saving to your homework…';
        Promise.resolve().then(function () { return HW.save(result); }).then(function (r) {
          HW.prev = r && r.best;
          line.className = "tc-hwsave ok";
          line.innerHTML = ic("circle-check") + (r && r.kept ? "Saved — your homework keeps your best try (" + r.best.correct + " / " + r.best.total + ")" : "Saved to your homework — your teacher can see it");
        }).catch(function (e) {
          console.warn(e);
          line.className = "tc-hwsave bad";
          line.innerHTML = ic("circle-alert") + "Couldn’t save your result. <button class=\"cl-linkbtn\" id=\"tc-hwretry\">Try again</button>";
          $("#tc-hwretry").addEventListener("click", save);
        });
      };
      save();
    },
    paintAllBtn: function () {
      var b = $("#gm-starall");
      if (!b || !this.round) return;
      var left = this.round.res.filter(function (x) { return x && !x.score && !K.inWb(x.it.z); }).length;
      $("span", b).textContent = left ? "Add " + (left === 1 ? "it" : "all " + left) + " to my review" : "All in your review";
      b.disabled = !left;
    },
    missRow: function (x, k) {
      var it = x.it, on = K.inWb(it.z), pair = this.round.ans === "pair";
      var you = pair ? x.pw.z + " " + K.pyLine(x.pw.sy) : label(x.picked);
      return '<li class="gm-mrow"><button type="button" class="gm-mplay" data-replay="' + k + '" data-play aria-label="Play ' + esc(it.z) + '">' + ic("volume-2") + "</button>" +
        '<div class="gm-mb"><div class="gm-mz"><b lang="zh-CN">' + esc(it.z) + '</b><span class="gm-mpy">' + esc(K.pyLine(it.sy)) + "</span>" +
        (pair ? "" : '<span class="tc-mk">' + art(G.patternOf(it.sy)) + esc(label(G.patternOf(it.sy))) + "</span>") + "</div>" +
        '<div class="gm-myou"><span>You:</span> <s lang="zh-CN">' + esc(you) + "</s>" + (it.e ? '<i class="gm-me">' + esc(it.e) + "</i>" : "") + "</div></div>" +
        '<button type="button" class="cl-btn cl-btn--ghost cl-ibtn gm-star gm-star-sm' + (on ? " is-on" : "") + '" data-star="' + esc(it.z) + '" aria-pressed="' + on + '" aria-label="' +
        esc((on ? "Take " + it.z + " out of" : "Add " + it.z + " to") + " your word review") + '">' + ic("star") + "<span></span></button></li>";
    },

    /* ---------- keys ---------- */
    onKey: function (e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (K.dialogOpen()) return;
      var t = e.target, k = e.key;
      if (t && t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
      if (this.state === "setup") {
        if (k === "Enter" && (!t || !t.closest || !t.closest("a, button, select") || t.id === "gm-go")) {
          var go = $("#gm-go") || $("#tc-hw-go");
          if (go && !go.disabled) { e.preventDefault(); go.click(); }
        }
        return;
      }
      if (this.state !== "play") return;
      var R = this.round, it = this.cur();
      if (k === "Escape") { e.preventDefault(); return this.end(); }
      if (k === " " || k === "Spacebar") { e.preventDefault(); return K.play(it, 1, $("#gm-listen")); }
      if (k === "s" || k === "S") { e.preventDefault(); return K.play(it, 0.7, $("#gm-slow")); }
      if (R.answered) { if (k === "Enter") { e.preventDefault(); this.next(); } return; }
      if (R.ans === "tap") {
        if (k >= "0" && k <= "5") { e.preventDefault(); return this.pickTone(k === "0" ? 5 : +k); }
        if (k === "Backspace") { e.preventDefault(); return this.undoTone(); }
        return;
      }
      var n = +k;
      if (n >= 1) {
        if (R.ans === "pair" && n <= 2) { e.preventDefault(); return this.answerPair(n - 1); }
        if (R.ans === "pick" && R.opts && n <= R.opts.length) { e.preventDefault(); return this.answerPick(R.opts[n - 1]); }
      }
    }
  };

  /* ================= homework hook (classroom.js) ================= */
  window.RCD_TC_UI = {
    mode: MODE,
    /** o = { title, task: {type:"tones", mode:"combos"|"pairs", pats, ans, syl, n}, prev, back, save(result) -> Promise<{kept, best}> } */
    homework: function (o) {
      HW = o; GATE = null;
      if (App.data && App.state !== "play") App.setup();
    },
    /** o = { signin: fn } | { missing: true } | { error: true } */
    hwGate: function (o) {
      HW = null; GATE = o;
      if (App.data && App.state !== "play") App.setup();
    },
    loadData: loadData
  };

  function boot() {
    if (MODE === "grid") return grid();
    App.boot();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
  window.RCD_TC_APP = App;   // tests drive it through the page
})();
