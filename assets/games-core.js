/* Read Mandarin —— 听写和声调小游戏的判分(/tones, /dictation)。纯函数,不碰 DOM / 存储 / 音频。
 * 浏览器里是 window.RCD_GAMES(games.js 之前加载);node 里 import 得到同一个对象。
 * 单元测试: node tests/games.test.mjs
 *
 * 一个音节 = { h: 汉字, b: 无调拼音(ü 写成 ü), t: 声调 1–4,轻声 5 }。目标音节来自 build.py 切好的
 * 「nǐ hǎo」(带调、空格分开),和汉字一一对应;一、不 在数据里已经写成变调(yí ge、bú shì),3+3 写本调(nǐ hǎo)。
 *
 * 听写的答案可以是:
 *   汉字     —— 只比汉字(标点、空格不算);同音字(读音和目标字一样)给一半分,单字词算对。
 *   拼音     —— 声调符号(nǐ hǎo)、数字(ni3 hao3,轻声 5 或 0 或不写)、v / u: 代替 ü、全角字母都行;
 *              不分音节、乱加空格都不影响。先把字母(去掉声调)和目标整串比,一样了再按位置把声调分给音节:
 *              全对 = 对;一个声调都没写 = 一半分;写了但有错 / 漏 = 错。
 *              变调两种写法都算对:3+3 写成 2+3、一 / 不 写本调(yī / bù);轻声音节写什么调都不扣分。
 *   字母不一样 → 错,给出逐音节 / 逐字的对比(最长公共子序列对齐)。
 * 声调游戏(toneCheck)要的是「听到的」声调:词语关两种写法都算,变调关只认实际读出来的(你好 = 2 3)。 */
(function (root) {
  "use strict";
  var SYLS = {};
  ("a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cei cen ceng cha chai chan " +
   "chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao " +
   "de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fo fou fu ga gai gan " +
   "gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng hm hong hou hu hua huai huan " +
   "huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai " +
   "kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lü lüe m ma " +
   "mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu n na nai nan nang nao ne nei nen neng ng ni nian niang niao nie " +
   "nin ning niu nong nou nu nuan nuo nü nüe o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pu qi qia qian qiang qiao " +
   "qie qin qing qiong qiu qu quan que qun r ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sei sen " +
   "seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ta " +
   "tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang " +
   "xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen " +
   "zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun " +
   "zuo ê").split(" ").forEach(function (s) { SYLS[s] = 1; });

  /* ---------- tone marks ---------- */
  var MARKS = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ" };
  var TM = {};   // marked vowel -> [base, tone]
  Object.keys(MARKS).forEach(function (v) { for (var k = 0; k < 4; k++) TM[MARKS[v][k]] = [v, k + 1]; });
  // breve (ă) is the usual slip for the caron (ǎ); syllabic n / m with a mark
  "ăĕĭŏŭ".split("").forEach(function (c, k) { TM[c] = ["aeiou"[k], 3]; });
  TM["ń"] = ["n", 2]; TM["ň"] = ["n", 3]; TM["ǹ"] = ["n", 4]; TM["ḿ"] = ["m", 2];
  var COMB = { "\u0304": 1, "\u0301": 2, "\u030c": 3, "\u0306": 3, "\u0300": 4 };
  var HAN = /[\u3400-\u9fff\uf900-\ufaff]/;

  /** "hao", 3 -> "hǎo" (a / e take the mark, then the o of ou, else the last of i o u ü). */
  function markSyl(b, t) {
    b = String(b || "");
    if (!(t >= 1 && t <= 4)) return b;
    var i = b.indexOf("a");
    if (i < 0) i = b.indexOf("e");
    if (i < 0 && b.indexOf("ou") >= 0) i = b.indexOf("o");
    if (i < 0) for (var k = b.length - 1; k >= 0; k--) if ("iouü".indexOf(b[k]) >= 0) { i = k; break; }
    if (i < 0) return b;
    return b.slice(0, i) + MARKS[b[i]][t - 1] + b.slice(i + 1);
  }
  /** "hǎo" -> { b: "hao", t: 3 }; no mark = neutral (5). */
  function unmark(s) {
    var b = "", t = 5;
    String(s || "").normalize("NFC").toLowerCase().split("").forEach(function (c) {
      if (TM[c]) { b += TM[c][0]; t = TM[c][1]; } else b += c;
    });
    return { b: b.replace(/v/g, "ü"), t: t };
  }
  /** Learner input -> lower case NFC; full-width letters / digits -> ASCII; v and u: -> ü. */
  function norm(s) {
    return String(s == null ? "" : s).normalize("NFC")
      .replace(/[\uff01-\uff5e]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
      .replace(/\u3000/g, " ").toLowerCase().replace(/u:/g, "ü").replace(/v/g, "ü").normalize("NFC");
  }

  /** Target syllables: "你好" + "nǐ hǎo" -> [{h:"你", b:"ni", t:3}, {h:"好", b:"hao", t:3}]. h is "" when the counts differ. */
  function sylls(zh, spaced) {
    var hs = Array.from(String(zh || "")).filter(function (c) { return HAN.test(c); });
    var ps = String(spaced || "").trim().split(/\s+/).filter(Boolean);
    return ps.map(function (p, i) { var u = unmark(p); return { h: hs.length === ps.length ? hs[i] : "", b: u.b, t: u.t }; });
  }

  /** Typed text -> { letters, tones: [{pos, t, num}], bounds: [positions], han, junk }.
   *  A mark belongs to the letter it sits on; a digit ends the syllable before it (pos = letters so far). */
  function parse(input) {
    var s = norm(input), letters = "", tones = [], bounds = { 0: 1 }, han = "", junk = false;
    for (var k = 0; k < s.length; k++) {
      var c = s[k];
      if (HAN.test(c)) { han += c; bounds[letters.length] = 1; }
      else if (/[a-zü]/.test(c)) letters += c;
      else if (TM[c]) { letters += TM[c][0]; tones.push({ pos: letters.length - 1, t: TM[c][1] }); }
      else if (/[0-5]/.test(c)) { tones.push({ pos: letters.length, t: c === "0" ? 5 : +c, num: 1 }); bounds[letters.length] = 1; }
      else if (COMB[c] && letters) tones.push({ pos: letters.length - 1, t: COMB[c] });
      else { bounds[letters.length] = 1; if (/[6-9]/.test(c)) junk = true; }
    }
    bounds[letters.length] = 1;
    return { letters: letters, tones: tones, bounds: Object.keys(bounds).map(Number).sort(function (a, b) { return a - b; }), han: han, junk: junk };
  }

  /** Cost of reading letters[i..j) as one syllable (null = not a syllable). Same scoring as build.py's split_pinyin. */
  function sylCost(chunk, i, j) {
    var syl = chunk.slice(i, j);
    if (!SYLS[syl]) return null;
    var pen = 0;
    if (i > 0 && "aoeê".indexOf(syl[0]) >= 0) pen += 1;          // should have had an apostrophe
    if (syl === "r") pen += 2;
    if (syl === "m" || syl === "n" || syl === "ng" || syl === "hm") pen += 2;
    return pen;
  }
  /** One run of letters -> syllables [{b, s, e}] (positions in the chunk), fewest penalties then fewest syllables;
   *  n = exact number wanted (or undefined). null if it can't be cut. */
  function cutChunk(chunk, n) {
    var L = chunk.length, INF = 1e9, best = [];
    for (var i = 0; i <= L; i++) best.push({});
    best[0][0] = [0, -1];
    for (i = 0; i < L; i++) {
      for (var kk in best[i]) {
        var k = +kk, cur = best[i][k][0];
        if (n != null && k >= n) continue;
        for (var j = i + 1; j <= Math.min(L, i + 6); j++) {
          var pen = sylCost(chunk, i, j);
          if (pen == null) continue;
          var v = cur + pen, nx = best[j][k + 1];
          if (!nx || v < nx[0]) best[j][k + 1] = [v, i];
        }
      }
    }
    var end = best[L], pick = null;
    if (n != null) pick = end[n] ? n : null;
    else Object.keys(end).forEach(function (kk) {
      var k = +kk;
      if (pick === null || end[k][0] < end[pick][0] || (end[k][0] === end[pick][0] && k < pick)) pick = k;
    });
    if (pick === null || !end[pick] || end[pick][0] >= INF) return null;
    var out = [], j2 = L, k2 = pick;
    while (k2 > 0) { var i2 = best[j2][k2][1]; out.push({ b: chunk.slice(i2, j2), s: i2, e: j2 }); j2 = i2; k2--; }
    return out.reverse();
  }
  /** Parsed input -> syllables [{b, t (0 = none given), s, e, junk}] in typed order (no target needed). */
  function segment(P) {
    var out = [];
    for (var q = 0; q + 1 < P.bounds.length; q++) {
      var a = P.bounds[q], z = P.bounds[q + 1];
      if (z <= a) continue;
      var cut = cutChunk(P.letters.slice(a, z));
      if (!cut) out.push({ b: P.letters.slice(a, z), s: a, e: z, junk: true, t: 0 });
      else cut.forEach(function (c) { out.push({ b: c.b, s: a + c.s, e: a + c.e, t: 0 }); });
    }
    assignTones(P.tones, out);
    return out;
  }
  /** Give each typed tone to a syllable: a mark to the one it sits in, a digit to the one that ends there.
   *  Two different tones on one syllable -> t = -1 (counts as wrong). */
  function assignTones(tones, segs) {
    tones.forEach(function (x) {
      var hit = null;
      for (var k = 0; k < segs.length; k++) {
        var g = segs[k];
        if (x.num ? g.e === x.pos : g.s <= x.pos && x.pos < g.e) { hit = g; break; }
      }
      if (!hit && x.num) for (k = 0; k < segs.length; k++) if (segs[k].s <= x.pos - 1 && x.pos - 1 < segs[k].e) { hit = segs[k]; break; }
      if (!hit) return;
      hit.t = hit.t && hit.t !== x.t ? -1 : x.t;
    });
  }
  /** A word's pinyin cut into exactly n syllables ("nǐhǎo", 2 -> nǐ hǎo), for wordbook words the site has no data for. */
  function splitPinyin(py, n) {
    var P = parse(py);
    if (P.han || !P.letters) return null;
    var chunks = [];
    for (var q = 0; q + 1 < P.bounds.length; q++) if (P.bounds[q + 1] > P.bounds[q]) chunks.push([P.bounds[q], P.bounds[q + 1]]);
    // one run of letters: cut it into exactly n; several (měi ge rén): each run on its own, and they must add up to n
    var counts = chunks.length === 1 ? [n] : chunks.map(function (c) { var x = cutChunk(P.letters.slice(c[0], c[1])); return x ? x.length : 0; });
    var segs = [];
    for (var k = 0; k < chunks.length; k++) {
      var c = chunks[k], cut = cutChunk(P.letters.slice(c[0], c[1]), counts[k]);
      if (!cut) return null;
      cut.forEach(function (x) { segs.push({ b: x.b, s: c[0] + x.s, e: c[0] + x.e, t: 0 }); });
    }
    if (segs.length !== n) return null;
    assignTones(P.tones, segs);
    return segs.map(function (g) { return markSyl(g.b, g.t > 0 ? g.t : 5); }).join(" ");
  }

  /* ---------- tones as spoken ---------- */
  /** Tones as said: a 3rd tone before another 3rd rises (nǐ hǎo -> ní hǎo; 3-3-3 -> 2-2-3). 一 / 不 are already
   *  written as said in the site's data. */
  function spoken(sy) {
    return sy.map(function (s, i) { return s.t === 3 && sy[i + 1] && sy[i + 1].t === 3 ? 2 : s.t; });
  }
  /** Dictionary (citation) tones: 一 = yī, 不 = bù, whatever they turn into. */
  function citation(sy) {
    return sy.map(function (s) {
      if (s.h === "一" && s.b === "yi") return 1;
      if (s.h === "不" && s.b === "bu") return 4;
      return s.t;
    });
  }
  /** Tones accepted for syllable i: as written, as said and the dictionary tone. */
  function accepted(sy, i) {
    var a = {};
    a[sy[i].t] = 1; a[spoken(sy)[i]] = 1; a[citation(sy)[i]] = 1;
    return a;
  }

  /** Which tone change a word shows, with the line a learner gets when they miss it. null = none. */
  function sandhi(sy) {
    for (var i = 0; i < sy.length; i++) {
      var s = sy[i], nx = sy[i + 1];
      if (s.h === "一" && s.b === "yi" && nx) {
        if (s.t === 2) return { k: "yi4", title: "一 before a 4th tone", text: "一 is yī on its own, but before a 4th tone it rises: " + markSyl("yi", 2) + " " + markSyl(nx.b, nx.t) + "." + (nx.t === 5 ? " (" + (nx.h || "the next syllable") + " is light here, but it’s a 4th tone underneath.)" : "") };
        if (s.t === 4) return { k: "yi", title: "一 before tones 1, 2, 3", text: "Before a 1st, 2nd or 3rd tone, 一 falls: yì. So it’s yì " + markSyl(nx.b, nx.t) + ", not yī." };
        if (s.t === 1) return { k: "yi1", title: "一 as a number", text: "When 一 counts or orders things (dates, floors, “first”), it keeps yī: yī " + markSyl(nx.b, nx.t) + "." };
      }
      if (s.h === "不" && s.b === "bu" && nx) {
        if (s.t === 2) return { k: "bu4", title: "不 before a 4th tone", text: "不 is bù, but before another 4th tone it rises: bú " + markSyl(nx.b, nx.t) + "." };
        if (s.t === 4) return { k: "bu", title: "不 keeps bù", text: "Before tones 1, 2 and 3, 不 stays a falling bù: bù " + markSyl(nx.b, nx.t) + "." };
      }
      if (s.t === 3 && nx && nx.t === 3) {
        return { k: "33", title: "Two 3rd tones in a row", text: "Two 3rd tones together are hard to say, so the first one rises like a 2nd: " +
          markSyl(s.b, 3) + " " + markSyl(nx.b, 3) + " is said " + markSyl(s.b, 2) + " " + markSyl(nx.b, 3) + "." };
      }
    }
    return null;
  }

  /** Tone game. picks = [1..5] per syllable. strict = only the tones as said count (the tone-change level).
   *  -> { ok, each: [bool], want: spoken tones, alt: written tones (when different), note: sandhi() } */
  function toneCheck(sy, picks, strict) {
    var sp = spoken(sy), each = sy.map(function (s, i) {
      var p = +picks[i];
      if (strict) return p === sp[i];
      return !!accepted(sy, i)[p];
    });
    var cit = citation(sy);
    var alt = cit.join() !== sp.join() ? cit : null;
    return { ok: each.every(Boolean), each: each, want: sp, alt: alt, note: sandhi(sy) };
  }

  /** [{b, t}] -> "ni3 hao3 ma" (the neutral tone gets no number). */
  function numbered(sy) { return sy.map(function (s) { return s.b.replace(/ü/g, "v") + (s.t >= 1 && s.t <= 4 ? s.t : ""); }).join(" "); }

  /* ---------- alignment ---------- */
  /** Longest common subsequence of a and b under eq -> matched index pairs [[i, j]…]. */
  function lcs(a, b, eq) {
    var n = a.length, m = b.length, D = [];
    for (var i = 0; i <= n; i++) { D.push(new Array(m + 1).fill(0)); }
    for (i = n - 1; i >= 0; i--) for (var j = m - 1; j >= 0; j--)
      D[i][j] = eq(a[i], b[j]) ? D[i + 1][j + 1] + 1 : Math.max(D[i + 1][j], D[i][j + 1]);
    var out = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (eq(a[i], b[j]) && D[i][j] === D[i + 1][j + 1] + 1) { out.push([i, j]); i++; j++; }
      else if (D[i + 1][j] >= D[i][j + 1]) i++; else j++;
    }
    return out;
  }

  /* ---------- dictation ---------- */
  function res(verdict, mode, why, ans, you, note) {
    return { verdict: verdict, score: verdict === "ok" ? 1 : verdict === "partial" ? 0.5 : 0, mode: mode, why: why, ans: ans, you: you, note: note || "" };
  }
  var hanOf = function (s) { return Array.from(String(s || "")).filter(function (c) { return HAN.test(c); }); };

  /** Pinyin answer against target syllables sy. */
  function checkPinyin(P, sy) {
    var tl = sy.map(function (s) { return s.b; }).join("");
    var target = sy, uNote = false;
    if (P.letters !== tl) {
      var noR = sy.filter(function (s) { return s.b !== "r"; });           // 一点儿: "yidian" is fine without the r
      if (noR.length < sy.length && P.letters === noR.map(function (s) { return s.b; }).join("")) target = noR;
      else if (P.letters.replace(/ü/g, "u") === tl.replace(/ü/g, "u")) uNote = true;   // lu4 for lǜ
      else return pinyinDiff(P, sy);
    }
    // same letters: cut the input where the target's syllables are, then share out the tones
    var segs = [], pos = 0;
    target.forEach(function (s) { segs.push({ b: s.b, s: pos, e: pos + s.b.length, t: 0 }); pos += s.b.length; });
    assignTones(P.tones, segs);
    var anyTone = P.tones.length > 0, bad = 0, missing = 0;
    var ans = target.map(function (s, i) {
      var g = segs[i].t, st = "ok";
      if (s.t === 5 || !anyTone) st = "ok";
      else if (g === 0) { st = "notone"; missing++; }
      else if (!accepted(target, i)[g]) { st = "tone"; bad++; }
      return { h: s.h, py: markSyl(s.b, s.t), st: st, got: g > 0 ? markSyl(s.b, g) : g === -1 ? s.b + "?" : s.b };
    });
    var you = segs.map(function (g, i) { return { txt: g.t > 0 ? markSyl(g.b, g.t) : g.b, st: ans[i].st === "ok" ? "ok" : "bad" }; });
    if (uNote) {
      ans.forEach(function (a, i) { if (target[i].b.indexOf("ü") >= 0) { a.st = "u"; you[i].st = "bad"; } });
      return res("partial", "py", "u", ans, you, "Close — but that’s ü, not u. Type it as v (lv4) or ü.");
    }
    if (!anyTone && target.some(function (s) { return s.t !== 5; }))
      return res("partial", "py", "toneless", ans.map(function (a) { a.st = "notone"; return a; }), you, "Right sounds — add the tones for full marks: " + numbered(target) + " or " + target.map(function (s) { return markSyl(s.b, s.t); }).join(" ") + ".");
    if (bad || missing) return res("wrong", "py", "tones", ans, you, bad ? "Right sounds, " + (bad === 1 ? "one tone is" : bad + " tones are") + " off." : "Right sounds — a tone is missing.");
    var sh = sandhi(target), sp = spoken(target), saidAs = sp.some(function (t, i) { return t !== target[i].t; });
    return res("ok", "py", "", ans, you, saidAs && sh ? sh.text : "");
  }
  function pinyinDiff(P, sy) {
    var segs = segment(P);
    var pairs = lcs(sy, segs, function (a, b) { return !b.junk && a.b === b.b; });
    var ai = {}, yi = {};
    pairs.forEach(function (p) { ai[p[0]] = p[1]; yi[p[1]] = p[0]; });
    var ans = sy.map(function (s, i) {
      if (!(i in ai)) return { h: s.h, py: markSyl(s.b, s.t), st: "miss" };
      var g = segs[ai[i]].t;
      var st = s.t === 5 || g === 0 ? "ok" : accepted(sy, i)[g] ? "ok" : "tone";
      return { h: s.h, py: markSyl(s.b, s.t), st: st, got: g > 0 ? markSyl(s.b, g) : s.b };
    });
    var you = segs.map(function (g, j) {
      return { txt: g.t > 0 && !g.junk ? markSyl(g.b, g.t) : g.b, st: j in yi && ans[yi[j]].st === "ok" ? "ok" : "bad" };
    });
    var n = pairs.length;
    return res("wrong", "py", "letters", ans, you, n ? n + " of " + sy.length + " syllables heard right." : "Not quite — listen again and compare.");
  }

  /** Characters answer. cm = {字: "shì shi"} readings (marked, space separated) for the homophone check. */
  function checkHan(uh, sy, cm, oneChar) {
    var th = sy.map(function (s) { return s.h; });
    if (uh.join("") === th.join(""))
      return res("ok", "han", "", sy.map(function (s) { return { h: s.h, py: markSyl(s.b, s.t), st: "ok" }; }), uh.map(function (c) { return { txt: c, st: "ok" }; }));
    var reads = function (c) { return String((cm || {})[c] || "").split(" ").filter(Boolean).map(unmark); };
    var homo = function (c, s) { return reads(c).some(function (r) { return r.b === s.b && (r.t === s.t || r.t === 5 || s.t === 5); }); };
    if (uh.length === th.length) {
      var allHomo = true, ans = [], you = [];
      sy.forEach(function (s, i) {
        if (uh[i] === s.h) { ans.push({ h: s.h, py: markSyl(s.b, s.t), st: "ok" }); you.push({ txt: uh[i], st: "ok" }); return; }
        var hm = homo(uh[i], s);
        if (!hm) allHomo = false;
        ans.push({ h: s.h, py: markSyl(s.b, s.t), st: hm ? "homo" : "sub", got: uh[i] });
        you.push({ txt: uh[i], st: hm ? "homo" : "bad" });
      });
      if (allHomo) {
        var pairs = sy.map(function (s, i) { return uh[i] !== s.h ? uh[i] + " → " + s.h : ""; }).filter(Boolean).join(", ");
        if (oneChar) return res("ok", "han", "homophone", ans.map(function (a) { a.st = "ok"; return a; }), you.map(function (y) { y.st = "ok"; return y; }),
          "Also right — " + uh[0] + " sounds just the same. Here it was " + th[0] + ".");
        return res("partial", "han", "homophone", ans, you, "Sounds right, different character: " + pairs + ".");
      }
    }
    var pr = lcs(th, uh, function (a, b) { return a === b; });
    var ai = {}, yi = {};
    pr.forEach(function (p) { ai[p[0]] = 1; yi[p[1]] = 1; });
    var ans2 = sy.map(function (s, i) { return { h: s.h, py: markSyl(s.b, s.t), st: i in ai ? "ok" : "miss" }; });
    var you2 = uh.map(function (c, j) { return { txt: c, st: j in yi ? "ok" : "bad" }; });
    return res("wrong", "han", "chars", ans2, you2, pr.length ? pr.length + " of " + th.length + " characters right." : "Not quite — listen again and compare.");
  }

  /** Check a dictation answer. item = { z: "你好" (sentence text may hold punctuation), sy: sylls() }.
   *  -> { verdict: ok|partial|wrong|empty, score 1 | .5 | 0, mode: han|py, why, ans: [{h, py, st, got}], you: [{txt, st}], note } */
  function check(input, item, cm) {
    var P = parse(input), sy = item.sy || [];
    if (!P.letters && !P.han) return res("empty", "", "empty", sy.map(function (s) { return { h: s.h, py: markSyl(s.b, s.t), st: "miss" }; }), [], "");
    if (P.han) return checkHan(hanOf(P.han), sy, cm, sy.length === 1);
    return checkPinyin(P, sy);
  }

  /* ---------- tone contour (Chao pitch numbers 1 low – 5 high) ---------- */
  var CONTOUR = { 1: [5, 5], 2: [3, 5], 3: [2, 1, 1.2, 4], 4: [5, 1] };
  var NEUTRAL_AFTER = { 1: 2, 2: 3, 3: 4, 4: 1.5 };
  /** Pitch points for tone t (prev = the tone before it, for the neutral tone's height). Neutral = one short dot. */
  function contour(t, prev) {
    if (CONTOUR[t]) return CONTOUR[t].slice();
    var h = NEUTRAL_AFTER[prev] || 2.5;
    return [h];
  }
  /* ---------- tone combinations (/tone-combos, /tone-drill, /tone-pairs) ----------
   * A pattern key is the syllables' tones joined by "-" ("2-3", neutral = 5), as the site writes them: 一 / 不 already
   * as said (yí ge = "2-5"), 3+3 as written (nǐ hǎo = "3-3", heard as "2-3"). */
  function keyTones(k) { return String(k).split("-").map(Number); }
  function patternOf(sy) { return sy.map(function (s) { return s.t; }).join("-"); }
  /** What the ear hears: 3+3 -> 2+3. */
  function heardKey(k) { return spoken(keyTones(k).map(function (t) { return { t: t }; })).join("-"); }
  /** Pitch points per syllable as said: 3+3 -> 2+3, and a 3rd tone with another syllable after it only dips (half third). */
  function shapes(k) {
    var sp = heardKey(k).split("-").map(Number);
    return sp.map(function (t, i) { return t === 3 && i < sp.length - 1 ? [2, 1, 1] : contour(t, sp[i - 1]); });
  }
  /** Pattern answer for an item: right = its own key, or any key that sounds the same (3-3 for a 2-3 word and back). */
  function patOk(sy, k) { return k === patternOf(sy) || heardKey(k) === heardKey(patternOf(sy)); }
  /** Choices for an item: its key + up to n-1 others of the same length — the learner's chosen ones first, then the
   *  nearest (fewest syllables different) — never one that sounds the same as the answer. rnd: () => [0, 1). */
  function patOptions(sy, chosen, all, n, rnd) {
    rnd = rnd || Math.random;
    var me = patternOf(sy), len = sy.length, heard = heardKey(me);
    var fits = function (k) { return k !== me && keyTones(k).length === len && heardKey(k) !== heard; };
    var mix = function (a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)); var x = a[i]; a[i] = a[j]; a[j] = x; } return a; };
    var dist = function (k) { var a = keyTones(k), b = keyTones(me), d = 0; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; };
    var out = [], seen = {}, heardSeen = {};
    heardSeen[heard] = 1;
    var take = function (k) { var h = heardKey(k); if (out.length >= n - 1 || seen[k] || heardSeen[h]) return; seen[k] = 1; heardSeen[h] = 1; out.push(k); };
    mix((chosen || []).filter(fits)).forEach(take);
    var rest = mix((all || []).filter(fits)).sort(function (a, b) { return dist(a) - dist(b); });
    rest.forEach(take);
    return mix(out.concat([me]));
  }
  /** Add one answer to per-pattern stats {key: [right, asked, {picked key: times}]} (returns the same object). */
  function patStat(st, k, ok, picked) {
    var x = st[k] || (st[k] = [0, 0, {}]);
    x[1]++;
    if (ok) x[0]++;
    else if (picked) x[2][picked] = (x[2][picked] | 0) + 1;
    return st;
  }
  /** Patterns from stats, worst first: [{k, ok, n, pct, mix: [[picked, times]…]}] (only those asked at least min times). */
  function patWeak(st, min) {
    return Object.keys(st || {}).map(function (k) {
      var x = st[k], mix = Object.keys(x[2] || {}).map(function (p) { return [p, x[2][p]]; }).sort(function (a, b) { return b[1] - a[1]; });
      return { k: k, ok: x[0], n: x[1], pct: x[1] ? Math.round(100 * x[0] / x[1]) : 0, mix: mix };
    }).filter(function (r) { return r.n >= (min || 1); }).sort(function (a, b) { return a.pct - b.pct || b.n - a.n || (a.k < b.k ? -1 : 1); });
  }
  /** Minimal pair contrast: the tones that differ, lower first ("3|4" for 买 / 卖, "1|3 2|5" when two differ). */
  function pairKey(a, b) {
    var out = [];
    for (var i = 0; i < a.length; i++) if (a[i].t !== b[i].t) out.push(Math.min(a[i].t, b[i].t) + "|" + Math.max(a[i].t, b[i].t));
    return out.join(" ");
  }

  var TONE_NAMES = { 1: "High", 2: "Rising", 3: "Dipping", 4: "Falling", 5: "Neutral" };

  var G = {
    SYLS: SYLS, HAN: HAN, TONE_NAMES: TONE_NAMES,
    markSyl: markSyl, unmark: unmark, norm: norm, sylls: sylls, parse: parse, segment: segment, splitPinyin: splitPinyin,
    spoken: spoken, citation: citation, accepted: accepted, sandhi: sandhi, toneCheck: toneCheck,
    lcs: lcs, check: check, contour: contour, numbered: numbered,
    keyTones: keyTones, patternOf: patternOf, heardKey: heardKey, shapes: shapes, patOk: patOk, patOptions: patOptions,
    patStat: patStat, patWeak: patWeak, pairKey: pairKey
  };
  if (typeof module === "object" && module.exports) module.exports = G;
  root.RCD_GAMES = G;
})(typeof self !== "undefined" ? self : this);
