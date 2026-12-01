/* Read Mandarin —— 生词复习的排期(spaced repetition)。纯函数,不碰 DOM / 存储 / 时钟:
 * 「今天」由调用方传进来(本地日期 "YYYY-MM-DD"),同样的输入永远得到同样的输出。
 * 浏览器里是 window.RCD_SRS(每页在 reader.js 之前加载);node 里 require / import 得到同一个对象。
 * 单元测试: node tests/srs.test.mjs
 *
 * 算法:SM-2(SuperMemo 2),按 Anki 的四个按钮改过,以「天」为单位:
 *   新词 / 忘了重学(r = 0):Again 本轮再来一次;Hard 1 天;Good 2 天;Easy 4 天。不改难度系数。
 *   已在复习(r ≥ 1):   Hard  = max(i+1, i×1.2)
 *                        Good  = max(Hard+1, (i + 迟到天数/2) × e)
 *                        Easy  = max(Good+1, (i + 迟到天数) × e × 1.3)
 *                        难度系数 e:Again −0.20(并记一次遗忘,r 归零)、Hard −0.15、Good 不变、Easy +0.15,下限 1.30。
 *   间隔上限 365 天;每天最多引入 20 个新词(Anki 默认值)。
 *
 * 一张卡 = { d: 到期日, i: 间隔天数, e: 难度系数×100, r: 连续答对次数, l: 遗忘次数, t: 上次复习日, f: 第一次复习日 }
 * 生词本里有、但还没有卡(或卡没有 t)的词 = 新词。
 * 复习日志 rv = { "YYYY-MM-DD": [当天打分次数, 其中复习期(r≥1)的次数, 其中没按 Again 的次数] },存在 rcd-progress 里
 * (和阅读打卡一起同步),记忆保持率 = 复习期通过数 / 复习期次数。 */
(function (root) {
  "use strict";
  var NEW_PER_DAY = 20, MAX_IVL = 365, MIN_EF = 1.3, START_EF = 250;
  var AGAIN = 1, HARD = 2, GOOD = 3, EASY = 4;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  /** Local calendar day of a Date, "YYYY-MM-DD" (the site's streak uses local days too). */
  function day(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function utc(s) { var p = String(s).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) {
    var d = new Date(utc(s) + n * 864e5);
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }
  /** b − a in whole days. */
  function diffDays(a, b) { return Math.round((utc(b) - utc(a)) / 864e5); }
  function seen(c) { return !!(c && c.t); }

  /** Intervals (days) the four grades would give — the hints on the buttons. Again is 0 = "again this session". */
  function preview(card, today) {
    return [AGAIN, HARD, GOOD, EASY].map(function (g) { return grade(card, g, today).i; });
  }

  /** The card after grading it g (1 Again · 2 Hard · 3 Good · 4 Easy) on `today`. Never mutates `card`. */
  function grade(card, g, today) {
    var c = seen(card) ? { d: card.d, i: card.i | 0, e: card.e || START_EF, r: card.r | 0, l: card.l | 0, t: card.t, f: card.f || card.t }
      : { d: today, i: 0, e: START_EF, r: 0, l: 0, t: "", f: "" };
    var ef = c.e / 100, ivl;
    if (c.r === 0) {
      // learning (new, or relearning after a lapse): fixed steps, ease untouched
      ivl = g === AGAIN ? 0 : g === HARD ? 1 : g === GOOD ? 2 : 4;
      if (g !== AGAIN) c.r = 1;
    } else if (g === AGAIN) {
      ivl = 0; c.r = 0; c.l += 1; ef -= 0.2;
    } else {
      var late = c.d ? Math.max(0, diffDays(c.d, today)) : 0;
      var hard = Math.max(c.i + 1, Math.round(c.i * 1.2));
      var good = Math.max(hard + 1, Math.round((c.i + late / 2) * ef));
      var easy = Math.max(good + 1, Math.round((c.i + late) * ef * 1.3));
      ivl = g === HARD ? hard : g === GOOD ? good : easy;
      c.r += 1;
      if (g === HARD) ef -= 0.15;
      if (g === EASY) ef += 0.15;
    }
    c.e = Math.round(Math.max(MIN_EF, ef) * 100);
    c.i = Math.min(MAX_IVL, ivl);
    c.d = addDays(today, c.i);
    c.t = today;
    if (!c.f) c.f = today;
    return c;
  }

  /** "soon" · "1d" · "12d" · "1.5mo" · "1y" */
  function fmtIvl(n) {
    if (n < 1) return "soon";
    if (n < 30) return n + "d";
    if (n < 365) return String(Math.round(n / 3) / 10).replace(/\.0$/, "") + "mo";
    return String(Math.round(n / 36.5) / 10).replace(/\.0$/, "") + "y";
  }

  /** Today's queue over the wordbook. words = [{z,…}] (wordbook order = oldest first), cards = {z: card}.
   *  Reviews (due today or overdue, most overdue first) come before new words; new words are capped per day.
   *  New words from a teacher's lesson notes (w.n = note id) go first among the new ones, so a lesson's words
   *  show up the day after the lesson even with a long backlog of starred words.
   *  → { order: [z…], review, relearn, fresh, total, newToday } */
  function queue(words, cards, today, newLimit) {
    cards = cards || {};
    var lim = newLimit == null ? NEW_PER_DAY : newLimit;
    var due = [], fresh = [], lesson = [], newToday = 0, inBook = {};
    (words || []).forEach(function (w, k) {
      if (!w || !w.z || inBook[w.z]) return;
      inBook[w.z] = 1;
      var c = cards[w.z];
      if (!seen(c)) (w.n ? lesson : fresh).push(w.z);
      else if (c.d <= today) due.push({ z: w.z, c: c, k: k });
    });
    Object.keys(cards).forEach(function (z) { if (inBook[z] && cards[z] && cards[z].f === today) newToday++; });
    due.sort(function (a, b) { return a.c.d < b.c.d ? -1 : a.c.d > b.c.d ? 1 : (a.c.i - b.c.i) || (a.k - b.k); });
    fresh = lesson.concat(fresh).slice(0, Math.max(0, lim - newToday));
    var relearn = due.filter(function (x) { return x.c.r === 0; }).length;
    return { order: due.map(function (x) { return x.z; }).concat(fresh), review: due.length - relearn, relearn: relearn,
      fresh: fresh.length, total: due.length + fresh.length, newToday: newToday };
  }

  /** Reviews scheduled on each of the next n days (index 0 = today's whole queue, new words included). */
  function forecast(words, cards, today, n) {
    n = n || 7;
    var out = [queue(words, cards, today).total];
    for (var k = 1; k < n; k++) out.push(0);
    (words || []).forEach(function (w) {
      var c = (cards || {})[w.z];
      if (!seen(c)) return;
      var k2 = diffDays(today, c.d);
      if (k2 >= 1 && k2 < n) out[k2]++;
    });
    return out;
  }
  /** The first day after today with something due → { day, n } (null if nothing is scheduled). */
  function nextDue(words, cards, today) {
    var best = null, n = 0;
    (words || []).forEach(function (w) {
      var c = (cards || {})[w.z];
      if (!seen(c) || c.d <= today) return;
      if (best === null || c.d < best) { best = c.d; n = 1; } else if (c.d === best) n++;
    });
    var unseen = (words || []).filter(function (w) { return !seen((cards || {})[w.z]); }).length;
    if (unseen) {
      // words not started yet come in tomorrow (today's new-word quota is used up), with whatever is due then
      var tm = addDays(today, 1);
      return { day: tm, n: Math.min(unseen, NEW_PER_DAY) + (best === tm ? n : 0) };
    }
    return best === null ? null : { day: best, n: n };
  }

  /** Two card maps → one: per word the card reviewed last wins (then more reps, then the later due date). */
  function newer(a, b) {
    if (!seen(b)) return a; if (!seen(a)) return b;
    if (a.t !== b.t) return a.t > b.t ? a : b;
    if ((a.r | 0) !== (b.r | 0)) return (a.r | 0) > (b.r | 0) ? a : b;
    return a.d >= b.d ? a : b;
  }
  function merge(a, b) {
    var out = {}, k;
    a = a || {}; b = b || {};
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) out[k] = a[k];
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) out[k] = out[k] ? newer(out[k], b[k]) : b[k];
    return out;
  }
  /** Two review logs → one (per day, the larger counts; devices can't both have done the same reviews). */
  function mergeLog(a, b) {
    var out = {}, k;
    a = a || {}; b = b || {};
    for (k in a) out[k] = a[k];
    for (k in b) {
      var x = out[k], y = b[k];
      out[k] = !x ? y : [Math.max(x[0] | 0, y[0] | 0), Math.max(x[1] | 0, y[1] | 0), Math.max(x[2] | 0, y[2] | 0)];
    }
    return out;
  }
  /** Count one grade in the log. wasReview = the card had r ≥ 1 before this grade. Returns a new log. */
  function logGrade(log, today, wasReview, g) {
    var out = mergeLog(log, {}), x = (out[today] || [0, 0, 0]).slice();
    x[0]++;
    if (wasReview) { x[1]++; if (g !== AGAIN) x[2]++; }
    out[today] = x;
    return out;
  }

  /** Days with any study: finished readings (done = {slug: day}) or reviews (rv = {day: [n,…]}). */
  function studyDays(prog) {
    var s = {}, k;
    prog = prog || {};
    for (k in (prog.done || {})) s[prog.done[k]] = 1;
    for (k in (prog.rv || {})) if ((prog.rv[k] || [])[0] > 0) s[k] = 1;
    return s;
  }
  /** Current streak: consecutive days back from today (or from yesterday if today has nothing yet). */
  function streak(days, today) {
    var d = days[today] ? today : addDays(today, -1), n = 0;
    while (days[d]) { n++; d = addDays(d, -1); }
    return n;
  }
  function bestStreak(days) {
    var ks = Object.keys(days).sort(), best = 0, run = 0, prev = null;
    ks.forEach(function (d) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; });
    return best;
  }
  /** Reviews and retention over the window of `n` days ending today. ret = null with no review-phase grades. */
  function logStats(log, today, n) {
    var t = 0, r = 0, p = 0, from = addDays(today, -(n - 1)), k;
    for (k in (log || {})) {
      if (k < from || k > today) continue;
      t += log[k][0] | 0; r += log[k][1] | 0; p += log[k][2] | 0;
    }
    return { n: t, r: r, p: p, ret: r ? Math.round(p * 100 / r) : null };
  }

  /** What the student's teacher may see (written to the student's enrollment as `rv`): no words, just counts.
   *  Enough to recompute "due today" on a later day: o = due as of d, h = {day: n} scheduled within 30 days. */
  function summary(words, cards, prog, today) {
    var q = queue(words, cards, today), h = {}, end = addDays(today, 30), log = {}, from = addDays(today, -29), n = 0, nw = 0;
    var inBook = {};
    (words || []).forEach(function (w) {
      if (!w || !w.z || inBook[w.z]) return;
      inBook[w.z] = 1; n++;
      var c = (cards || {})[w.z];
      if (!seen(c)) { nw++; return; }
      if (c.d > today && c.d <= end) h[c.d] = (h[c.d] || 0) + 1;
    });
    var rv = (prog && prog.rv) || {};
    Object.keys(rv).forEach(function (k) { if (k >= from && k <= today) log[k] = [rv[k][0] | 0, rv[k][1] | 0, rv[k][2] | 0]; });
    var days = studyDays(prog), sd = days[today] ? today : Object.keys(days).filter(function (k) { return k <= today; }).sort().pop() || "";
    return { d: today, n: n, o: q.review + q.relearn, h: h, nw: nw, nt: q.newToday, log: log, st: streak(days, today), sd: sd };
  }
  /** A teacher's view of a summary on `today` → { due, r7, ret, retN, streak, last, words } */
  function fromSummary(s, today) {
    if (!s || !s.d) return null;
    var due = s.o | 0, k;
    if (s.d === today) due += Math.min(s.nw | 0, Math.max(0, NEW_PER_DAY - (s.nt | 0)));
    else {
      for (k in (s.h || {})) if (k <= today) due += s.h[k] | 0;
      due += Math.min(s.nw | 0, NEW_PER_DAY);
    }
    var w7 = logStats(s.log, today, 7), w30 = logStats(s.log, today, 30);
    var lastDay = Object.keys(s.log || {}).filter(function (x) { return (s.log[x] || [])[0] > 0; }).sort().pop() || "";
    var alive = s.sd && (s.sd === today || s.sd === addDays(today, -1));
    var st = !alive ? 0 : s.sd === s.d || s.sd === addDays(s.d, -1) ? s.st | 0 : 0;
    return { due: due, r7: w7.n, ret: w30.ret, retN: w30.r, streak: st, last: lastDay, words: s.n | 0 };
  }

  var S = {
    NEW_PER_DAY: NEW_PER_DAY, MAX_IVL: MAX_IVL, AGAIN: AGAIN, HARD: HARD, GOOD: GOOD, EASY: EASY,
    day: day, addDays: addDays, diffDays: diffDays, grade: grade, preview: preview, fmtIvl: fmtIvl,
    queue: queue, forecast: forecast, nextDue: nextDue, merge: merge, mergeLog: mergeLog, logGrade: logGrade,
    studyDays: studyDays, streak: streak, bestStreak: bestStreak, logStats: logStats, summary: summary, fromSummary: fromSummary
  };
  if (typeof module === "object" && module.exports) module.exports = S;
  root.RCD_SRS = S;
})(typeof self !== "undefined" ? self : this);
