/* speak.js — "Read after me" practice.
 *
 * Every sentence gets a 🎤 button. The learner records themselves, and we
 * compare that recording with the native audio, character by character:
 *   - tone:  pitch contour of each syllable vs the native contour
 *   - sound: spectral distance after aligning the two recordings (DTW), plus
 *            the browser's own speech recognition when it has one
 * The audio analysis runs entirely in the browser; nothing is uploaded by us.
 * (Chrome's speech recognition does send audio to Google — see the note in the
 * panel.)
 *
 * The first half of the file is pure computation (no DOM) and is exported as
 * RCDSpeakCore, so it can be tested in Node.
 */
(function (root) {
  "use strict";

  var SR = 16000;          // analysis sample rate
  var HOP = 160;           // 10 ms
  var WIN = 400;           // 25 ms
  var NFFT = 512;
  var NMEL = 26;
  var NCEP = 13;
  var F0_MIN = 50, F0_MAX = 500;

  /* ======================= DSP ======================= */

  function fft(re, im) {   // in-place radix-2
    var n = re.length, i, j, k, len;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (k = 0; k < len / 2; k++) {
          var a = i + k, b = a + len / 2;
          var xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  var HAMM = (function () {
    var w = new Float32Array(WIN);
    for (var i = 0; i < WIN; i++) w[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (WIN - 1));
    return w;
  })();

  var MELB = (function () {   // triangular filters 60–7600 Hz
    function hz2mel(h) { return 2595 * Math.log10(1 + h / 700); }
    function mel2hz(m) { return 700 * (Math.pow(10, m / 2595) - 1); }
    var lo = hz2mel(60), hi = hz2mel(7600), pts = [];
    for (var i = 0; i < NMEL + 2; i++)
      pts.push(Math.floor((NFFT + 1) * mel2hz(lo + (hi - lo) * i / (NMEL + 1)) / SR));
    var bank = [];
    for (var m = 1; m <= NMEL; m++) {
      var f = new Float32Array(NFFT / 2 + 1);
      for (var k = pts[m - 1]; k < pts[m]; k++) f[k] = (k - pts[m - 1]) / Math.max(1, pts[m] - pts[m - 1]);
      for (k = pts[m]; k < pts[m + 1]; k++) f[k] = (pts[m + 1] - k) / Math.max(1, pts[m + 1] - pts[m]);
      bank.push(f);
    }
    return bank;
  })();

  var DCT = (function () {
    var d = [];
    for (var c = 0; c < NCEP; c++) {
      var row = new Float32Array(NMEL);
      for (var m = 0; m < NMEL; m++) row[m] = Math.cos(Math.PI * c * (m + 0.5) / NMEL);
      d.push(row);
    }
    return d;
  })();

  function yinFrame(x, center) {
    var W = 640, tMin = Math.floor(SR / F0_MAX), tMax = Math.ceil(SR / F0_MIN);
    var start = center - (W >> 1);
    if (start < 0) start = 0;
    if (start + W > x.length) start = x.length - W;
    if (start < 0) return 0;
    var L = W - tMax, d = new Float32Array(tMax + 1), tau, j;
    for (tau = 1; tau <= tMax; tau++) {
      var s = 0;
      for (j = 0; j < L; j++) { var df = x[start + j] - x[start + j + tau]; s += df * df; }
      d[tau] = s;
    }
    // cumulative mean normalised difference
    var run = 0, cm = new Float32Array(tMax + 1);
    cm[0] = 1;
    for (tau = 1; tau <= tMax; tau++) {
      run += d[tau];
      cm[tau] = run > 0 ? d[tau] * tau / run : 1;
    }
    var best = -1;
    for (tau = tMin; tau < tMax; tau++) {
      if (cm[tau] < 0.15) {
        while (tau + 1 < tMax && cm[tau + 1] < cm[tau]) tau++;
        best = tau; break;
      }
    }
    if (best < 0) {
      var mv = 1e9;
      for (tau = tMin; tau < tMax; tau++) if (cm[tau] < mv) { mv = cm[tau]; best = tau; }
      if (mv > 0.5) return 0;
    }
    var a = cm[best - 1], b = cm[best], c = cm[best + 1] !== undefined ? cm[best + 1] : b;
    var den = a - 2 * b + c, shift = den !== 0 ? 0.5 * (a - c) / den : 0;
    if (Math.abs(shift) > 1) shift = 0;
    return SR / (best + shift);
  }

  function pct(arr, p) {
    var a = Array.prototype.slice.call(arr).sort(function (x, y) { return x - y; });
    if (!a.length) return 0;
    var i = Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))));
    return a[i];
  }
  function median(arr) { return pct(arr, 0.5); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* Per-frame features of a 16 kHz mono signal. */
  function analyze(x) {
    var n = Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
    var energy = new Float32Array(n), f0 = new Float32Array(n), flux = new Float32Array(n);
    var mfcc = [], prevLm = null;
    var pre = new Float32Array(x.length);
    pre[0] = x[0] || 0;
    for (var i = 1; i < x.length; i++) pre[i] = x[i] - 0.97 * x[i - 1];
    var re = new Float32Array(NFFT), im = new Float32Array(NFFT);
    for (var t = 0; t < n; t++) {
      var off = t * HOP, e = 0;
      re.fill(0); im.fill(0);
      for (i = 0; i < WIN; i++) {
        var v = x[off + i]; e += v * v;
        re[i] = pre[off + i] * HAMM[i];
      }
      energy[t] = 10 * Math.log10(e / WIN + 1e-10);
      fft(re, im);
      var pw = new Float32Array(NFFT / 2 + 1);
      for (i = 0; i <= NFFT / 2; i++) pw[i] = re[i] * re[i] + im[i] * im[i];
      var lm = new Float32Array(NMEL);
      for (var m = 0; m < NMEL; m++) {
        var s = 0, f = MELB[m];
        for (i = 0; i <= NFFT / 2; i++) if (f[i]) s += f[i] * pw[i];
        lm[m] = Math.log(s + 1e-8);
      }
      var c = new Float32Array(NCEP - 1);
      for (var k = 1; k < NCEP; k++) {
        var acc = 0;
        for (m = 0; m < NMEL; m++) acc += DCT[k][m] * lm[m];
        c[k - 1] = acc;
      }
      mfcc.push(c);
      if (prevLm) {
        var fl = 0;
        for (m = 0; m < NMEL; m++) { var dd = lm[m] - prevLm[m]; if (dd > 0) fl += dd; }
        flux[t] = fl;
      }
      prevLm = lm;
      f0[t] = yinFrame(x, off + (WIN >> 1));
    }
    // speech region
    var hi = pct(energy, 0.98), floor = pct(energy, 0.1);
    var thr = Math.max(floor + 8, hi - 38);
    var s0 = -1, s1 = -1;
    for (t = 0; t < n; t++) if (energy[t] > thr) { if (s0 < 0) s0 = t; s1 = t; }
    if (s0 < 0) { s0 = 0; s1 = -1; }
    s0 = Math.max(0, s0 - 4); s1 = Math.min(n - 1, s1 + 4);
    // voicing: pitch found + loud enough
    var vthr = Math.max(floor + 10, hi - 30);
    for (t = 0; t < n; t++) if (energy[t] < vthr || t < s0 || t > s1) f0[t] = 0;
    cleanPitch(f0);
    // CMVN over speech frames
    var dim = NCEP - 1, mean = new Float32Array(dim), sd = new Float32Array(dim), cnt = 0;
    for (t = s0; t <= s1; t++) { for (k = 0; k < dim; k++) mean[k] += mfcc[t][k]; cnt++; }
    for (k = 0; k < dim; k++) mean[k] /= Math.max(1, cnt);
    for (t = s0; t <= s1; t++) for (k = 0; k < dim; k++) { var q = mfcc[t][k] - mean[k]; sd[k] += q * q; }
    for (k = 0; k < dim; k++) sd[k] = Math.sqrt(sd[k] / Math.max(1, cnt)) || 1;
    for (t = 0; t < n; t++) for (k = 0; k < dim; k++) mfcc[t][k] = (mfcc[t][k] - mean[k]) / sd[k];
    // semitones relative to the speaker's own median pitch
    var voiced = [];
    for (t = 0; t < n; t++) if (f0[t] > 0) voiced.push(f0[t]);
    var med = voiced.length ? median(voiced) : 0;
    var st = new Float32Array(n);
    for (t = 0; t < n; t++) st[t] = f0[t] > 0 && med > 0 ? 12 * Math.log2(f0[t] / med) : NaN;
    var stv = [];
    for (t = 0; t < n; t++) if (!isNaN(st[t])) stv.push(st[t]);
    return {
      n: n, energy: energy, f0: f0, st: st, mfcc: mfcc, flux: flux,
      start: s0, end: s1, floor: floor, peak: hi, medF0: med,
      range: stv.length > 10 ? pct(stv, 0.9) - pct(stv, 0.1) : 0,
      voicedFrames: voiced.length
    };
  }

  function cleanPitch(f0) {
    var n = f0.length, t, out = new Float32Array(n);
    var v = [];
    for (t = 0; t < n; t++) if (f0[t] > 0) v.push(f0[t]);
    if (!v.length) return;
    var med = median(v);
    for (t = 0; t < n; t++) {          // octave errors
      var f = f0[t];
      if (f > 0) {
        if (f > med * 1.8) f /= 2;
        else if (f < med * 0.55) f *= 2;
        if (f > med * 2.2 || f < med * 0.4) f = 0;
      }
      f0[t] = f;
    }
    for (t = 0; t < n; t++) {          // 5-point median over voiced neighbours
      if (!f0[t]) { out[t] = 0; continue; }
      var w = [];
      for (var k = -2; k <= 2; k++) if (f0[t + k] > 0) w.push(f0[t + k]);
      out[t] = median(w);
    }
    for (t = 0; t < n; t++) f0[t] = out[t];
    for (t = 0; t < n; t++) {          // drop frames far from their local median (tracking jumps)
      if (!f0[t]) { out[t] = 0; continue; }
      var loc = [];
      for (k = -7; k <= 7; k++) if (f0[t + k] > 0) loc.push(f0[t + k]);
      out[t] = Math.abs(12 * Math.log2(f0[t] / median(loc))) > 6 ? 0 : f0[t];
    }
    for (t = 0; t < n; t++) f0[t] = out[t];
    for (t = 0; t < n;) {              // drop voiced blips < 3 frames
      if (!f0[t]) { t++; continue; }
      var e = t;
      while (e < n && f0[e]) e++;
      if (e - t < 3) for (k = t; k < e; k++) f0[k] = 0;
      t = e;
    }
  }

  /* ======================= alignment ======================= */

  // DTW between ref frames [a0,a1] and user frames [b0,b1]. Returns, for every
  // ref frame, the first/last aligned user frame and the local distance.
  function dtw(A, a0, a1, B, b0, b1) {
    var n = a1 - a0 + 1, m = b1 - b0 + 1;
    if (n < 2 || m < 2) return null;
    var band = Math.max(Math.abs(n - m) + 10, Math.round(0.4 * Math.max(n, m)));
    var D = new Float32Array(n * m).fill(Infinity), C = new Float32Array(n * m);
    var dim = A.mfcc[0].length;
    for (var i = 0; i < n; i++) {
      var jc = Math.round(i * (m - 1) / Math.max(1, n - 1));
      var j0 = Math.max(0, jc - band), j1 = Math.min(m - 1, jc + band);
      var ra = A.mfcc[a0 + i];
      for (var j = j0; j <= j1; j++) {
        var rb = B.mfcc[b0 + j], s = 0;
        for (var k = 0; k < dim; k++) { var d = ra[k] - rb[k]; s += d * d; }
        var c = Math.sqrt(s / dim);
        C[i * m + j] = c;
        var best;
        if (i === 0 && j === 0) best = 0;
        else {
          best = Infinity;
          if (i > 0 && j > 0) best = D[(i - 1) * m + j - 1];
          if (i > 0 && D[(i - 1) * m + j] + 0.2 < best) best = D[(i - 1) * m + j] + 0.2;
          if (j > 0 && D[i * m + j - 1] + 0.2 < best) best = D[i * m + j - 1] + 0.2;
        }
        D[i * m + j] = c + best;
      }
    }
    var uFirst = new Int32Array(n).fill(-1), uLast = new Int32Array(n).fill(-1);
    var cost = new Float32Array(n), cnt = new Int32Array(n);
    i = n - 1; j = m - 1;
    while (true) {
      if (uFirst[i] < 0 || j < uFirst[i]) uFirst[i] = j;
      if (j > uLast[i]) uLast[i] = j;
      cost[i] += C[i * m + j]; cnt[i]++;
      if (i === 0 && j === 0) break;
      var dg = i > 0 && j > 0 ? D[(i - 1) * m + j - 1] : Infinity;
      var up = i > 0 ? D[(i - 1) * m + j] + 0.2 : Infinity;
      var lf = j > 0 ? D[i * m + j - 1] + 0.2 : Infinity;
      if (dg <= up && dg <= lf) { i--; j--; }
      else if (up <= lf) i--;
      else j--;
    }
    for (i = 0; i < n; i++) {
      cost[i] /= Math.max(1, cnt[i]);
      uFirst[i] += b0; uLast[i] += b0;
    }
    return { a0: a0, uFirst: uFirst, uLast: uLast, cost: cost };
  }

  /* ======================= syllables ======================= */

  // Split ref frames [s,e] into nSyl syllables. marks (optional) are the TTS
  // word boundaries: [{f0, f1, n}] in frames — they pin the word edges and we
  // only have to place boundaries inside multi-character words.
  function segmentRef(R, s, e, nSyl, marks) {
    if (marks && marks.length) {
      var out = [], used = 0;
      for (var w = 0; w < marks.length; w++) {
        var mk = marks[w];
        var a = clamp(mk.f0, s, e), b = clamp(mk.f1, a + 1, e);
        var sub = mk.n > 1 ? dpSegments(R, a, b, mk.n) : [[a, b]];
        out = out.concat(sub);
        used += mk.n;
      }
      if (used === nSyl) return out;
    }
    return dpSegments(R, s, e, nSyl);
  }

  function dpSegments(R, s, e, N) {
    var T = e - s + 1;
    if (N <= 1 || T < N * 3) {
      var even = [];
      for (var q = 0; q < N; q++)
        even.push([s + Math.floor(q * T / N), s + Math.floor((q + 1) * T / N) - 1]);
      return even;
    }
    var en = [], fl = [];
    for (var t = s; t <= e; t++) {
      var m3 = (R.energy[Math.max(s, t - 1)] + R.energy[t] + R.energy[Math.min(e, t + 1)]) / 3;
      en.push(m3); fl.push(R.flux[t]);
    }
    var eLo = pct(en, 0.1), eHi = pct(en, 0.9), fHi = pct(fl, 0.9) || 1;
    var bc = new Float32Array(T);
    for (t = 0; t < T; t++) {
      var voiced = R.f0[s + t] > 0 ? 1 : 0;
      bc[t] = (en[t] - eLo) / Math.max(1, eHi - eLo) + 0.5 * voiced - 0.4 * Math.min(1, fl[t] / fHi);
    }
    var M = T / N, minL = Math.max(3, Math.floor(M * 0.3)), maxL = Math.ceil(M * 3);
    var lam = 0.6;
    function lenPen(L) { var r = (L - M) / M; return lam * r * r; }
    // dp[k][t]: k-th boundary (1..N-1) placed at frame offset t (start of syllable k)
    var INF = 1e18, dp = [], bp = [];
    dp.push(new Float64Array(T + 1).fill(INF)); bp.push(new Int32Array(T + 1).fill(-1));
    dp[0][0] = 0;
    for (var k = 1; k < N; k++) {
      var row = new Float64Array(T + 1).fill(INF), brow = new Int32Array(T + 1).fill(-1);
      for (t = k * minL; t <= T - (N - k) * minL; t++) {
        for (var L = minL; L <= maxL && t - L >= 0; L++) {
          var p = dp[k - 1][t - L];
          if (p >= INF) continue;
          var v = p + lenPen(L) + bc[t];
          if (v < row[t]) { row[t] = v; brow[t] = t - L; }
        }
      }
      dp.push(row); bp.push(brow);
    }
    var bestT = -1, bestV = INF;
    for (t = 0; t < T; t++) {
      if (dp[N - 1][t] >= INF) continue;
      var L2 = T - t;
      if (L2 < minL) continue;
      var v2 = dp[N - 1][t] + lenPen(L2);
      if (v2 < bestV) { bestV = v2; bestT = t; }
    }
    if (bestT < 0) return evenSplit(s, e, N);
    var cuts = [bestT];
    for (k = N - 1; k > 1; k--) cuts.push(bp[k][cuts[cuts.length - 1]]);
    cuts.reverse();
    var segs = [], prev = 0;
    for (var c = 0; c < cuts.length; c++) { segs.push([s + prev, s + cuts[c] - 1]); prev = cuts[c]; }
    segs.push([s + prev, e]);
    return segs;
  }
  function evenSplit(s, e, N) {
    var T = e - s + 1, out = [];
    for (var q = 0; q < N; q++) out.push([s + Math.floor(q * T / N), s + Math.floor((q + 1) * T / N) - 1]);
    return out;
  }

  /* ======================= scoring ======================= */

  function contour(st, a, b, K) {   // voiced semitone values in [a,b] resampled to K points
    var v = [];
    for (var t = a; t <= b; t++) if (!isNaN(st[t])) v.push(st[t]);
    if (v.length < 3) return null;
    var out = [];
    for (var k = 0; k < K; k++) {
      var pos = k * (v.length - 1) / (K - 1), i = Math.floor(pos), f = pos - i;
      out.push(i + 1 < v.length ? v[i] * (1 - f) + v[i + 1] * f : v[i]);
    }
    return { pts: out, voicedRatio: v.length / Math.max(1, b - a + 1) };
  }

  function slope(idx, arr) {   // least-squares slope, semitones per 10 frames
    var n = idx.length, mx = 0, my = 0, sxx = 0, sxy = 0, i;
    for (i = 0; i < n; i++) { mx += idx[i]; my += arr[idx[i]]; }
    mx /= n; my /= n;
    for (i = 0; i < n; i++) { var dx = idx[i] - mx; sxx += dx * dx; sxy += dx * (arr[idx[i]] - my); }
    return sxx > 0 ? sxy / sxx * 10 : 0;
  }

  function shape(c) {
    var p = c, K = p.length;
    var lvl = p.reduce(function (s, x) { return s + x; }, 0) / K;
    var first = (p[0] + p[1]) / 2, last = (p[K - 1] + p[K - 2]) / 2;
    var midv = Math.min.apply(null, p.slice(1, K - 1));
    return { lvl: lvl, slope: last - first, dip: midv - Math.min(first, last) };
  }

  function shapeLabel(sh) {
    if (sh.dip < -1.5 && sh.lvl < 0.5) return "dipping ↘↗";
    if (sh.slope >= 2.5) return "rising ↗";
    if (sh.slope <= -3) return "falling ↘";
    if (sh.lvl >= 1) return "high and level →";
    if (sh.lvl <= -2) return "low ↓";
    return "level →";
  }

  // syl: [{tone}] for the sentence. Returns per-syllable results.
  function compare(R, U, syl, opts) {
    opts = opts || {};
    var N = syl.length;
    var res = { ok: true, syllables: [], segs: null, align: null, problems: [] };
    var uDur = U.end - U.start + 1, rDur = R.end - R.start + 1;
    if (U.end <= U.start || U.voicedFrames < 8) {
      res.ok = false; res.problems.push("no-voice"); return res;
    }
    if (uDur < rDur * 0.35) res.problems.push("too-short");
    var segs = segmentRef(R, R.start, R.end, N, opts.marks);
    var al = dtw(R, R.start, R.end, U, U.start, U.end);
    if (!al) { res.ok = false; res.problems.push("no-voice"); return res; }
    res.segs = segs; res.align = al;
    // user pitch mapped onto the ref timeline (for the chart)
    var scale = U.range > 0.5 && R.range > 0.5 ? clamp(Math.sqrt(R.range / U.range), 0.8, 1.25) : 1;
    var uOnR = new Float32Array(R.n).fill(NaN);
    for (var i = 0; i < al.uFirst.length; i++) {
      var s = 0, c = 0;
      for (var j = al.uFirst[i]; j <= al.uLast[i]; j++) if (!isNaN(U.st[j])) { s += U.st[j]; c++; }
      if (c) uOnR[al.a0 + i] = s / c * scale;
    }
    res.uOnR = uOnR;
    var costs = [];
    for (var q = 0; q < N; q++) {
      var a = segs[q][0], b = segs[q][1], cs = 0, cc = 0;
      for (i = a; i <= b; i++) { cs += al.cost[i - al.a0]; cc++; }
      costs.push(cc ? cs / cc : 0);
    }
    var medCost = median(costs) || 1;
    for (q = 0; q < N; q++) {
      a = segs[q][0]; b = segs[q][1];
      var ua = al.uFirst[a - al.a0], ub = al.uLast[b - al.a0];
      var r = { i: q, ref: [a, b], user: [ua, ub], tone: null, sound: null, notes: [] };
      var neutral = syl[q].tone === 5;
      var L = b - a + 1, from = a + Math.floor(L * 0.15);
      var rv = 0, both = [];
      for (i = a; i <= b; i++) if (!isNaN(R.st[i])) rv++;
      for (i = from; i <= b; i++) if (!isNaN(R.st[i]) && !isNaN(uOnR[i])) both.push(i);
      var rc = contour(R.st, a, b, 6);
      if (rc) r.refShape = shapeLabel(shape(rc.pts));
      if (rv >= 3 && both.length >= Math.max(3, Math.round(rv * 0.35))) {
        var dif = both.map(function (t) { return uOnR[t] - R.st[t]; });
        var off = median(dif), se = 0;
        dif.forEach(function (x) { se += (x - off) * (x - off); });
        var shapeErr = Math.sqrt(se / dif.length);
        var slR = slope(both, R.st), slU = slope(both, uOnR);
        var span = (both[both.length - 1] - both[0] + 1) / 10;     // in 100 ms
        var d = shapeErr + 0.35 * Math.abs(off) + 0.3 * Math.abs(slU - slR) * span;
        var tone = Math.round(100 * Math.exp(-Math.max(0, d - 1.3) / 3.2));
        if (neutral) tone = Math.max(tone, 70);
        r.tone = tone;
        var uvals = both.map(function (t) { return uOnR[t]; }), rvals = both.map(function (t) { return R.st[t]; });
        if (uvals.length >= 3) {
          var uc = contour(Float32Array.from(uvals), 0, uvals.length - 1, 6);
          var rc2 = contour(Float32Array.from(rvals), 0, rvals.length - 1, 6);
          if (uc && rc2) { r.userShape = shapeLabel(shape(uc.pts)); r.refShape = shapeLabel(shape(rc2.pts)); }
        }
        r.dLevel = off;
        // 3rd tone has several correct forms (full dip, "half third" low
        // fall, sandhi). The TTS sometimes picks a different one than the
        // learner, so a low, non-rising syllable counts as a good 3rd tone.
        if (syl[q].tone === 3) {
          var umean = uvals.reduce(function (s2, x) { return s2 + x; }, 0) / uvals.length;
          var rmean = rvals.reduce(function (s2, x) { return s2 + x; }, 0) / rvals.length;
          var refRising = slR * span > 2.5 && rmean > -1;   // sandhi: 3rd tone sung as 2nd
          if (!refRising && umean <= -1.5 && slU * span < 2) r.tone = Math.max(r.tone, 78);
        }
      } else if (rv >= 3) {
        // the user's syllable has (almost) no measurable pitch here: quiet,
        // whispered, creaky, or the alignment drifted. Only complain if it is
        // actually quiet.
        var ua2 = Math.max(0, ua), ub2 = Math.max(ua2, ub), loud = 0;
        for (i = ua2; i <= ub2; i++) if (U.energy[i] > U.peak - 30) loud++;
        if (loud < (ub2 - ua2 + 1) * 0.3) { r.tone = neutral ? 60 : 45; r.notes.push("unvoiced"); }
      }
      var rel = costs[q] / medCost;
      r.sound = Math.max(60, Math.round(100 * Math.exp(-Math.max(0, rel - 1.25) * 1.5)));
      if (rel > 2.2) r.sound = 45;    // very different from the native sound
      if (ub - ua + 1 < (b - a + 1) * 0.3) { r.sound = Math.min(r.sound, 45); r.notes.push("rushed"); }
      res.syllables.push(r);
    }
    return res;
  }

  function finalScore(r, tone5) {
    var t = r.tone == null ? 70 : r.tone, s = r.sound == null ? 70 : r.sound;
    var mix = tone5 ? 0.25 * t + 0.75 * s : 0.55 * t + 0.45 * s;
    // a clearly wrong tone (or sound) makes the character wrong, however good the other half is
    var worst = tone5 ? s : Math.min(t, s);
    return Math.round(Math.min(mix, worst + 25));
  }

  // Align expected chars with recognised text (edit distance). Returns, for
  // each expected char, the recognised char at that position or "" if deleted.
  function alignText(exp, got, same) {
    var n = exp.length, m = got.length, D = [], i, j;
    for (i = 0; i <= n; i++) { D.push(new Int32Array(m + 1)); D[i][0] = i; }
    for (j = 0; j <= m; j++) D[0][j] = j;
    for (i = 1; i <= n; i++)
      for (j = 1; j <= m; j++)
        D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1,
          D[i - 1][j - 1] + (same(i - 1, got[j - 1]) ? 0 : 1));
    var out = new Array(n).fill("");
    i = n; j = m;
    while (i > 0 && j > 0) {
      if (D[i][j] === D[i - 1][j - 1] + (same(i - 1, got[j - 1]) ? 0 : 1)) { out[i - 1] = got[j - 1]; i--; j--; }
      else if (D[i][j] === D[i - 1][j] + 1) i--;
      else j--;
    }
    return out;
  }

  function toneOf(py) {
    var m = { "ā": 1, "á": 2, "ǎ": 3, "à": 4, "ē": 1, "é": 2, "ě": 3, "è": 4, "ī": 1, "í": 2, "ǐ": 3, "ì": 4,
      "ō": 1, "ó": 2, "ǒ": 3, "ò": 4, "ū": 1, "ú": 2, "ǔ": 3, "ù": 4, "ǖ": 1, "ǘ": 2, "ǚ": 3, "ǜ": 4 };
    for (var i = 0; i < py.length; i++) if (m[py[i]]) return m[py[i]];
    return 5;
  }
  function toneless(py) {
    return py.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ü/g, "ü").toLowerCase()
      .replace(/ü/g, "v");
  }

  var Core = {
    SR: SR, HOP: HOP, analyze: analyze, dtw: dtw, segmentRef: segmentRef, compare: compare,
    finalScore: finalScore, alignText: alignText, toneOf: toneOf, toneless: toneless,
    shapeLabel: shapeLabel, _yin: yinFrame
  };
  root.RCDSpeakCore = Core;
  if (typeof document === "undefined") return;

  /* ======================= browser UI ======================= */

  // sentences + the vocabulary list
  // data-si: a sentence with no recorded audio (a teacher's own text) — scored all the same, just no native recording to compare
  var LINE_SEL = ".zh-line[data-audio], .zh-line[data-si], .vitem[data-audio]";
  var lines = document.querySelectorAll(LINE_SEL);
  var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
    (window.AudioContext || window.webkitAudioContext));
  // classroom.js draws a teacher's text after load and calls this to add the mic buttons
  root.RCD_SPEAK_BIND = function (box) {
    if (!canRecord) return;
    (box || document).querySelectorAll(LINE_SEL).forEach(function (l) { bindLine(l); });
  };
  if (!canRecord) return;

  var ctx = null, busy = false;

  function audioCtx() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  function toMono16k(buf) {
    var len = Math.ceil(buf.duration * SR);
    var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    var oc = new OAC(1, Math.max(1, len), SR);
    var src = oc.createBufferSource();
    src.buffer = buf; src.connect(oc.destination); src.start(0);
    return new Promise(function (res, rej) {
      var p = oc.startRendering();
      if (p && p.then) p.then(function (b) { res(b.getChannelData(0).slice()); }, rej);
      else oc.oncomplete = function (e) { res(e.renderedBuffer.getChannelData(0).slice()); };
    });
  }
  function decode(ab) {
    var c = audioCtx();
    return new Promise(function (res, rej) { c.decodeAudioData(ab, res, rej); });
  }

  var refCache = {};
  function loadRef(url) {
    if (!url) return Promise.reject(new Error("no audio"));
    if (refCache[url]) return refCache[url];
    var marksUrl = url.replace(/\.mp3$/, ".json");
    var isWord = /\/audio\/w\//.test(url);    // single words have no timing file
    refCache[url] = Promise.all([
      fetch(url).then(function (r) { if (!r.ok) throw new Error("audio"); return r.arrayBuffer(); })
        .then(decode).then(toMono16k),
      isWord ? Promise.resolve(null)
        : fetch(marksUrl).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    ]).then(function (v) {
      return { x: v[0], feat: analyze(v[0]), marks: v[1] };
    });
    return refCache[url];
  }

  function playSamples(x, t0, t1) {
    var c = audioCtx();
    var a = Math.max(0, Math.floor((t0 || 0) * SR)), b = t1 ? Math.min(x.length, Math.ceil(t1 * SR)) : x.length;
    if (b <= a) return;
    var buf = c.createBuffer(1, b - a, SR);
    var d = buf.getChannelData(0), fade = Math.min(Math.floor(0.02 * SR), (b - a) >> 2);
    d.set(x.subarray(a, b));
    for (var i = 0; i < fade; i++) { var g = i / fade; d[i] *= g; d[d.length - 1 - i] *= g; }   // no clicks at the cut
    var s = c.createBufferSource();
    s.buffer = buf; s.connect(c.destination); s.start();
    return new Promise(function (res) { s.onended = res; });
  }

  // Record from the mic until the speaker goes quiet (or maxMs).
  function record(maxMs, onLevel, stopper) {
    var c = audioCtx();
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
    }).then(function (stream) {
      return new Promise(function (resolve) {
        var src = c.createMediaStreamSource(stream);
        var proc = c.createScriptProcessor(2048, 1, 1);
        var mute = c.createGain(); mute.gain.value = 0;
        var chunks = [], t0 = Date.now(), floor = null, started = false, lastLoud = 0, done = false;
        var floorSamples = [];
        function finish() {
          if (done) return; done = true;
          try { proc.disconnect(); src.disconnect(); mute.disconnect(); } catch (e) {}
          stream.getTracks().forEach(function (tr) { tr.stop(); });
          var len = chunks.reduce(function (s, ch) { return s + ch.length; }, 0);
          var all = new Float32Array(len), off = 0;
          chunks.forEach(function (ch) { all.set(ch, off); off += ch.length; });
          resolve({ samples: all, rate: c.sampleRate });
        }
        stopper.stop = finish;
        proc.onaudioprocess = function (e) {
          if (done) return;
          var d = e.inputBuffer.getChannelData(0);
          chunks.push(new Float32Array(d));
          var s = 0;
          for (var i = 0; i < d.length; i++) s += d[i] * d[i];
          var db = 10 * Math.log10(s / d.length + 1e-10), now = Date.now() - t0;
          if (onLevel) onLevel(db);
          if (now < 300) { floorSamples.push(db); return; }
          if (floor === null) floor = Math.min(-50, median(floorSamples));
          var loud = db > Math.max(floor + 14, -48);
          if (loud) { started = true; lastLoud = now; }
          if ((started && now - lastLoud > 1400) || now > maxMs) finish();
        };
        src.connect(proc); proc.connect(mute); mute.connect(c.destination);
      });
    });
  }

  function resampleTo16k(rec) {
    var c = audioCtx();
    var buf = c.createBuffer(1, Math.max(1, rec.samples.length), rec.rate);
    buf.getChannelData(0).set(rec.samples);
    return toMono16k(buf);
  }

  // expected syllables for a sentence line
  function expected(line) {
    var units = [], syl = [];
    var words = line.classList.contains("vitem") ? [line] : Array.from(line.querySelectorAll(".w"));
    words.forEach(function (w, wi) {
      var zh = w.getAttribute("data-zh") || "", py = w.getAttribute("data-py") || "";
      var parts = (w.getAttribute("data-syl") || "").split(" ").filter(Boolean);
      var chars = Array.from(zh);
      if (parts.length && parts.length === chars.length) {
        chars.forEach(function (ch, k) {
          units.push({ label: ch, py: parts[k], syl: [syl.length], word: wi });
          syl.push({ ch: ch, py: parts[k], tone: toneOf(parts[k]), unit: units.length - 1 });
        });
      } else {   // numbers etc.: one box, syllables from the spaced pinyin
        var ps = py.split(/\s+/).filter(Boolean);
        if (!ps.length) return;
        var u = { label: zh, py: py, syl: [], word: wi };
        units.push(u);
        ps.forEach(function (p) {
          u.syl.push(syl.length);
          syl.push({ ch: "", py: p, tone: toneOf(p), unit: units.length - 1 });
        });
      }
    });
    return { units: units, syl: syl };
  }

  var ICON = {
    mic: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 14.5a3.5 3.5 0 0 0 3.5-3.5V5.5a3.5 3.5 0 0 0-7 0V11a3.5 3.5 0 0 0 3.5 3.5zm6-3.5a6 6 0 0 1-12 0H4.2a7.8 7.8 0 0 0 6.9 7.7V21h1.8v-2.3a7.8 7.8 0 0 0 6.9-7.7H18z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
    again: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>',
    ear: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 10v4M7 7v10M11 4v16M15 8v8M19 11v2"/></svg>'
  };

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function grade(s) { return s >= 75 ? "good" : s >= 55 ? "ok" : "bad"; }

  lines.forEach(function (line) { bindLine(line); });
  function bindLine(line) {
    if (line._spb) return;
    line._spb = 1;
    var play = line.querySelector(".s-play");
    var mic = el("button", "s-mic", ICON.mic);
    mic.title = "Record yourself and compare";
    mic.setAttribute("aria-label", "Record yourself");
    if (play && play.nextSibling) line.insertBefore(mic, play.nextSibling);
    else line.appendChild(mic);
    var isVocab = line.classList.contains("vitem");
    var sent = isVocab ? null : (line.closest(".sent") || line.parentNode);
    var panel = null, state = { user: null, ref: null };

    mic.addEventListener("click", function (e) {
      e.stopPropagation();
      if (mic.classList.contains("rec")) { if (state.stopper && state.stopper.stop) state.stopper.stop(); return; }
      if (busy) return;
      run();
    });

    function ensurePanel() {
      if (!panel) {
        panel = el("div", "sp-panel" + (isVocab ? " sp-vocab" : ""));
        panel._mic = mic;
        panel._line = line;
        if (isVocab) line.parentNode.insertBefore(panel, line.nextSibling);   // full-width row under the word
        else sent.appendChild(panel);
      }
      return panel;
    }

    function run() {
      busy = true;
      token().then(function (tok) {
        if (!tok) { showGate(ensurePanel(), "signin"); busy = false; return; }
        run2();
      });
    }
    function run2() {
      var url = line.getAttribute("data-audio");
      var exp = expected(line);
      if (!exp.syl.length) { busy = false; return; }
      var text = isVocab ? (line.getAttribute("data-zh") || "") : (line.getAttribute("data-say") || "");
      var p = ensurePanel();
      var what = isVocab ? "the word" : "the sentence";
      var bars = "";
      for (var bi = 0; bi < 18; bi++) bars += "<i></i>";
      p.innerHTML = '<div class="sp-listen"><div class="sp-orb">' + ICON.mic + '</div>' +
        '<div class="sp-listen-t"><div class="sp-title">Listening…</div>' +
        '<div class="sp-sub">Read ' + what + ' aloud — we stop when you pause.</div></div>' +
        '<div class="sp-bars">' + bars + '</div>' +
        '<button class="sp-btn sp-primary sp-stop">' + ICON.stop + 'Done</button></div>';
      var barEls = p.querySelectorAll(".sp-bars i"), levels = [];
      state.stopper = {};
      p.querySelector(".sp-stop").onclick = function (ev) { ev.stopPropagation(); if (state.stopper.stop) state.stopper.stop(); };
      mic.classList.add("rec"); mic.innerHTML = ICON.stop;
      var refP = loadRef(url);
      var maxMs = 15000;
      refP.then(function (r) { maxMs = Math.max(6000, r.x.length / SR * 2.5 * 1000 + 2000); }, function () {});
      record(maxMs, function (db) {
        levels.push(clamp((db + 62) / 45, 0.06, 1));
        if (levels.length > barEls.length) levels.shift();
        for (var k = 0; k < barEls.length; k++) {
          var lv = levels[levels.length - 1 - k] || 0.06;
          barEls[barEls.length - 1 - k].style.transform = "scaleY(" + lv.toFixed(2) + ")";
        }
      }, state.stopper).then(function (rec) {
        mic.classList.remove("rec"); mic.innerHTML = ICON.mic;
        p.innerHTML = '<div class="sp-busy"><span class="sp-spin"></span><div><div class="sp-title">Checking your pronunciation…</div>' +
          '<div class="sp-sub">Every initial, final and tone, character by character</div></div></div>';
        return resampleTo16k(rec);
      }).then(function (ux) {
        state.user = ux;
        return Promise.all([ux, assess(text, ux), refP.catch(function () { return null; })]);
      }).then(function (v) {
        var ux = v[0], ise = v[1], ref = v[2];
        render(p, scoreIse(ise, exp), exp, ref, ux);
      }).catch(function (err) {
        mic.classList.remove("rec"); mic.innerHTML = ICON.mic;
        if (err && err.gate) { showGate(p, err.gate); return; }
        var msg = err && err.name === "NotAllowedError"
          ? "Microphone access was blocked. Allow the microphone for this site and try again."
          : err && err.quiet ? "We couldn’t hear you clearly. Check your microphone and read a little louder."
          : "Scoring isn’t available right now. Please try again in a moment.";
        p.innerHTML = '<div class="sp-alert">' + msg + '</div>' +
          '<div class="sp-actions"><button class="sp-btn sp-primary sp-again">' + ICON.again + 'Try again</button></div>';
        bindAgain(p);
      }).then(function () { busy = false; });
    }
  }

  /* ---------- scoring: iFlytek speech assessment via /api/ise ---------- */
  function pcmB64(x) {
    var n = x.length, bytes = new Uint8Array(n * 2);
    for (var i = 0; i < n; i++) {
      var v = Math.max(-1, Math.min(1, x[i])) * 32767 | 0;
      bytes[2 * i] = v & 255; bytes[2 * i + 1] = (v >> 8) & 255;
    }
    var s = "";
    for (i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  // Scoring is for signed-in students of the site's teacher only (it's paid per use).
  function token() { return window.RCD_TOKEN ? window.RCD_TOKEN().catch(function () { return null; }) : Promise.resolve(null); }
  function gateErr(kind) { var e = new Error(kind); e.gate = kind; return e; }
  function gateHtml(kind) {
    var msg = kind === "signin"
      ? "Pronunciation scoring is for students in a teacher’s class. Sign in to use it."
      : "Pronunciation scoring is only for students in Teacher Fei’s classes. Ask your teacher for a class invite to unlock it.";
    return '<div class="sp-alert">' + msg + '</div>' + (kind === "signin" && window.RCD_SIGNIN
      ? '<div class="sp-actions"><button class="sp-btn sp-primary sp-signin">Sign in</button></div>' : "");
  }
  function showGate(p, kind) {
    p.innerHTML = gateHtml(kind);
    var b = p.querySelector(".sp-signin");
    if (b) b.onclick = function (ev) { ev.stopPropagation(); window.RCD_SIGNIN(); };
  }

  function assess(text, ux) {
    var peak = 0;
    for (var i = 0; i < ux.length; i++) { var a = Math.abs(ux[i]); if (a > peak) peak = a; }
    if (peak < 0.02) { var e = new Error("quiet"); e.quiet = true; return Promise.reject(e); }
    var base = (document.body.getAttribute("data-audio-base") || "../audio/").replace(/audio\/$/, "");
    return token().then(function (tok) {
      if (!tok) throw gateErr("signin");
      return fetch(base + "api/ise", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok },
        body: JSON.stringify({ text: text, audio: pcmB64(ux) })
      });
    }).then(function (r) {
      if (r.status === 401) throw gateErr("signin");
      if (r.status === 403) throw gateErr("students");
      if (!r.ok) throw new Error("ise " + r.status);
      return r.json();
    });
  }

  var TONE_SHAPE = { 1: "high and level →", 2: "rising ↗", 3: "low, dipping ↘↗", 4: "falling sharply ↘", 0: "short and light" };

  // Map iFlytek's syllables onto our characters and turn its error codes
  // into a score + human feedback per character.
  function scoreIse(ise, exp) {
    if (!ise || !ise.sylls) throw new Error("no result");
    var out = { ise: ise, per: [], rejected: !!ise.rejected };
    var k = 0, list = ise.sylls;
    exp.syl.forEach(function (s, i) {
      var hit = null;
      if (s.ch) {
        for (var j = k; j < list.length && j < k + 4; j++) if (list[j].ch === s.ch) { hit = list[j]; k = j + 1; break; }
      }
      var r = { i: i, isy: hit, score: hit ? 100 : null, issues: [] };
      if (hit) {
        var ini = hit.phones.filter(function (ph) { return !ph.yun; })[0];
        var fin = hit.phones.filter(function (ph) { return ph.yun; })[0];
        var tone = +((fin && fin.tone || "").replace(/\D/g, "") || (hit.py.match(/\d$/) || ["0"])[0]);
        var mouth = window.RCDMouth ? window.RCDMouth.parse(s.py || hit.py) : null;
        var ph = function (x) { return x ? x.ph.replace(/^_/, "") : ""; };
        if (hit.dp === 16) { r.score = 15; r.issues.push({ kind: "missed", text: "Skipped — we didn’t hear this one" }); }
        else if (hit.dp === 128) { r.score = 30; r.issues.push({ kind: "sound", text: "Read as a different syllable" }); }
        else {
          var iniBad = ini && ini.perr && ph(ini) && !/^[iuv]$/.test(ph(ini));
          var finPerr = fin ? fin.perr : 0;
          var finBad = finPerr === 1 || finPerr === 3 || finPerr > 3;
          var toneBad = finPerr === 2 || finPerr === 3;
          if (iniBad) {
            r.score -= 45;
            r.issues.push({ kind: "sound", text: "The initial <b>" + esc(ph(ini)) + "</b> doesn’t sound right",
              help: mouth && mouth.iniTip });
          }
          if (finBad) {
            r.score -= 45;
            r.issues.push({ kind: "sound", text: "The final <b>" + esc(ph(fin)) + "</b> doesn’t sound right",
              help: mouth && mouth.finTip });
          }
          if (toneBad) {
            r.score -= 50;
            var nxt = exp.syl[i + 1], shapeTxt = TONE_SHAPE[tone];
            if (tone === 3) {   // 3rd-tone sandhi: what it should actually sound like here
              if (nxt && nxt.tone === 3) shapeTxt = "rising ↗</b> — a 3rd tone before another 3rd tone is said like a 2nd tone<b>";
              else if (nxt && nxt.tone !== 5 && nxt.ch) shapeTxt = "low ↘</b> — keep it low, don’t rise back up (half 3rd tone)<b>";
            }
            r.issues.push({ kind: "tone", tone: tone, text: (tone ? "Tone " + tone : "Neutral tone") + " should be <b>" + shapeTxt + "</b>" });
          }
          r.score = Math.max(10, r.score);
        }
      }
      out.per.push(r);
    });
    return out;
  }

  var GRADE_TXT = { good: "Good", ok: "Close", bad: "Wrong", na: "—" };

  function ring(score) {
    var C = 2 * Math.PI * 30, off = C * (1 - clamp(score, 0, 100) / 100);
    return '<div class="sp-ring sp-' + grade(score) + '"><svg viewBox="0 0 72 72" aria-hidden="true">' +
      '<circle cx="36" cy="36" r="30" class="sp-ring-bg"/>' +
      '<circle cx="36" cy="36" r="30" class="sp-ring-fg" stroke-dasharray="' + C.toFixed(1) +
      '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg><b>' + score + "</b></div>";
  }

  function refSegments(ref, n) {
    if (!ref) return null;
    var marks = null;
    if (ref.marks && ref.marks.length) {
      marks = ref.marks.map(function (m) {
        return { f0: Math.round(m[1] / 10), f1: Math.round((m[1] + m[2]) / 10) - 1,
          n: Array.from(m[0]).filter(function (c) { return /[㐀-鿿]/.test(c); }).length };
      }).filter(function (m) { return m.n > 0; });
    }
    return segmentRef(ref.feat, ref.feat.start, ref.feat.end, n, marks);
  }

  function render(p, sc, exp, ref, ux) {
    var ise = sc.ise, S = ise.scores || {};
    if (sc.rejected || !ise.sylls.length) {
      p.innerHTML = '<div class="sp-alert">That didn’t match the text. Read exactly what’s written and try again.</div>' +
        '<div class="sp-actions"><button class="sp-btn sp-primary sp-again">' + ICON.again + 'Try again</button></div>';
      bindAgain(p);
      return;
    }
    var unitRes = exp.units.map(function (u) {
      var worst = null;
      u.syl.forEach(function (i) {
        var r = sc.per[i];
        if (r && r.score != null && (worst === null || r.score < worst.score)) worst = r;
      });
      return worst;
    });
    var scored = unitRes.filter(Boolean);
    var nBad = scored.filter(function (r) { return r.score < 55; }).length;
    var nGood = scored.length - nBad;
    var overall = Math.round(S.total != null ? S.total : 0);
    var title = nBad ? (overall >= 70 ? "Almost there" : "Keep practising")
      : overall >= 85 ? "Excellent!" : overall >= 70 ? "Good job" : "Getting there";
    var sub = nBad ? "Fix the character" + (nBad > 1 ? "s" : "") + " marked in red, then try again."
      : "Every initial, final and tone came out right.";
    function stat(label, v) {
      var g = v == null ? "na" : grade(v);
      return '<span class="sp-stat sp-' + g + '"><b>' + (v == null ? "–" : Math.round(v)) + "</b>" + label + "</span>";
    }
    var h = '<div class="sp-top">' + ring(overall) +
      '<div class="sp-headline"><div class="sp-kicker">Your pronunciation</div>' +
      '<div class="sp-title">' + title + '</div><div class="sp-sub">' + sub + '</div></div>' +
      '<div class="sp-stats">' + stat("sounds", S.phone) + stat("tones", S.tone) + stat("fluency", S.fluency) + "</div></div>";

    h += '<div class="sp-sec">Character by character <span>tap one to compare</span></div><div class="sp-chars">';
    exp.units.forEach(function (u, k) {
      var r = unitRes[k], g = r ? grade(r.score) : "na";
      h += '<button class="sp-ch sp-' + g + '" data-u="' + k + '" title="' + GRADE_TXT[g] + '">' +
        '<span class="sp-py">' + esc(u.py) + '</span><span class="sp-zh">' + esc(u.label) + '</span>' +
        '<span class="sp-bar"></span></button>';
    });
    h += "</div>";

    var tips = [];
    exp.units.forEach(function (u, k) {
      var r = unitRes[k];
      if (!r || !r.issues.length) return;
      var kinds = r.issues.map(function (x) { return x.kind; });
      var tag = kinds.indexOf("missed") >= 0 ? ["missed", "Skipped"]
        : kinds.indexOf("sound") >= 0 && kinds.indexOf("tone") >= 0 ? ["sound", "Sound + tone"]
        : kinds.indexOf("sound") >= 0 ? ["sound", "Sound"] : ["tone", "Tone"];
      var helps = r.issues.map(function (x) { return x.help; }).filter(Boolean);
      tips.push('<div class="sp-tip sp-' + grade(r.score) + '"><div class="sp-tip-ch"><span class="sp-tip-zh">' + esc(u.label) +
        '</span><span class="sp-tip-py">' + esc(u.py) + '</span></div><div class="sp-tip-body"><span class="sp-tag sp-tag-' + tag[0] + '">' +
        tag[1] + "</span>" + r.issues.map(function (x) { return x.text; }).join(" · ") +
        (helps.length ? '<div class="sp-help">' + helps.map(esc).join(" ") + "</div>" : "") +
        '</div><button class="sp-tip-play" data-u="' + k + '" title="Native, then you">' + ICON.play + "</button></div>");
    });
    if (tips.length) h += '<div class="sp-tips">' + tips.join("") + "</div>";
    h += '<div class="sp-actions"><div class="sp-seg">' +
      '<button class="sp-btn sp-pref"' + (ref ? "" : " disabled") + '>' + ICON.play + 'Native</button>' +
      '<button class="sp-btn sp-puser">' + ICON.play + 'You</button>' +
      '<button class="sp-btn sp-pboth"' + (ref ? "" : " disabled") + '>' + ICON.play + 'Both</button></div>' +
      '<button class="sp-btn sp-primary sp-again">' + ICON.again + 'Try again</button></div>';
    h += '<div class="sp-note">Scored by iFlytek speech assessment. Your recording is sent only for scoring and isn’t stored by us.</div>';
    p.innerHTML = h;
    p.classList.remove("sp-in"); void p.offsetWidth; p.classList.add("sp-in");
    // 作业模块(classroom.js)在这里收跟读成绩 + 录音
    try {
      var bad = [];
      exp.units.forEach(function (u, k) {
        var r = unitRes[k];
        if (r && r.score < 55) bad.push({ zh: u.label, py: u.py,
          kind: r.issues.map(function (x) { return x.kind; }).join("+") });
      });
      var au = p._line ? p._line.getAttribute("data-audio") || "" : "";
      var m = /\/(\d+)\.mp3$/.exec(au);
      var si = p._line ? p._line.getAttribute("data-si") : null;
      if (si != null && /^\d+$/.test(si)) m = [si, si];
      document.dispatchEvent(new CustomEvent("rcd-speak", { detail: {
        sent: m && !(p._line && p._line.classList.contains("vitem")) ? +m[1] : null,
        word: p._line && p._line.classList.contains("vitem") ? p._line.getAttribute("data-zh") : null,
        score: overall, tone: S.tone, phone: S.phone, fluency: S.fluency, bad: bad,
        audio: ux, panel: p } }));
    } catch (e) {}

    var hop = HOP / SR;
    var segs = refSegments(ref, exp.syl.length);
    var heard = ise.sylls.filter(function (y) { return y.end > y.beg; });
    var uStart = heard.length ? heard[0].beg / 100 : 0, uEnd = heard.length ? heard[heard.length - 1].end / 100 : ux.length / SR;
    function compareUnit(k) {
      var u = exp.units[k];
      // a lone syllable is too short to hear: play the whole word, with some air around it
      var same = exp.units.filter(function (x) { return x.word === u.word && x.syl.length; });
      var i0 = same[0].syl[0], i1 = same[same.length - 1].syl.slice(-1)[0];
      var PAD0 = 0.12, PAD1 = 0.18;
      var tile = p.querySelector('.sp-ch[data-u="' + k + '"]');
      tile.classList.add("on");
      var chain = Promise.resolve();
      if (segs && segs[i0] && segs[i1])
        chain = playSamples(ref.x, Math.max(0, segs[i0][0] * hop - PAD0), (segs[i1][1] + 1) * hop + PAD1)
          .then(function () { return new Promise(function (r) { setTimeout(r, 350); }); });
      var a = sc.per[i0] && sc.per[i0].isy, b = sc.per[i1] && sc.per[i1].isy;
      chain.then(function () {
        if (a && b && b.end > a.beg) return playSamples(ux, Math.max(0, a.beg / 100 - PAD0), b.end / 100 + PAD1);
      }).then(function () { tile.classList.remove("on"); });
    }
    p.querySelectorAll(".sp-ch, .sp-tip-play").forEach(function (b) {
      b.addEventListener("click", function (ev) { ev.stopPropagation(); compareUnit(+b.getAttribute("data-u")); });
    });
    function playMe() { return playSamples(ux, Math.max(0, uStart - 0.15), uEnd + 0.25); }
    p.querySelector(".sp-pref").onclick = function (ev) { ev.stopPropagation(); if (ref) playSamples(ref.x); };
    p.querySelector(".sp-puser").onclick = function (ev) { ev.stopPropagation(); playMe(); };
    p.querySelector(".sp-pboth").onclick = function (ev) {
      ev.stopPropagation();
      if (!ref) return;
      playSamples(ref.x).then(function () { return new Promise(function (r) { setTimeout(r, 300); }); }).then(playMe);
    };
    bindAgain(p);
  }

  function bindAgain(p) {
    var b = p.querySelector(".sp-again");
    if (b) b.onclick = function (ev) {
      ev.stopPropagation();
      if (p._mic) p._mic.click();
    };
  }

})(typeof window !== "undefined" ? window : globalThis);
