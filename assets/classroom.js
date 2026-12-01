/* Read Mandarin —— 师生作业系统(classroom)。由 auth.js 按需加载,三种模式:
 *   window.RCD_CLASSROOM = "student"  /homework  学生:进班、作业列表、做作业、生词测验
 *   window.RCD_CLASSROOM = "teacher"  /teacher   老师:班级与邀请码、作业库、排期布置、完成情况
 *   课文页带 ?hw=<assignmentId>                   做作业:顶部作业条 + 收测验/跟读成绩 + 存录音
 * 数据结构和权限见 firestore.rules;录音存 Workers KV 见 functions/api/rec.js。 */
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let C = null;            // { app, auth, db, openSignin }
let user = null;
const ROOT = (document.body.getAttribute("data-audio-base") || "audio/").replace(/audio\/$/, "");

export function start(ctx) {
  C = ctx;
  const mode = window.RCD_CLASSROOM || "reading";
  let first = true;
  onAuthStateChanged(C.auth, (u) => {
    const was = user && user.uid;
    user = u;
    if (!first && was === (u && u.uid)) return;
    first = false;
    if (mode === "student") Student.boot();
    else if (mode === "teacher") Teacher.boot();
    else Reading.boot();
  });
}

/* ================= helpers ================= */
const db = () => C.db;
const col = (n) => collection(C.db, n);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, el) => (el || document).querySelector(sel);
const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
function day(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
const today = () => day(new Date());
function parseDay(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = parseDay(s); d.setDate(d.getDate() + n); return day(d); }
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function nice(s, withWd) {
  if (!s) return "";
  const t = today();
  if (s === t) return "Today";
  if (s === addDays(t, -1)) return "Yesterday";
  if (s === addDays(t, 1)) return "Tomorrow";
  const d = parseDay(s);
  return (withWd ? WD[d.getDay()] + ", " : "") + MO[d.getMonth()] + " " + d.getDate();
}
function rid(n) {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => A[x % A.length]).join("");
}
/** A metric tile: icon, big value, label. tone = ok | warn | bad | "" */
function statTile(icon, value, label, tone) {
  return '<div class="cl-stat' + (tone ? " tone-" + tone : "") + '"><span class="cl-stat-i">' + icon + "</span>" +
    "<div><b>" + value + "</b><span>" + label + "</span></div></div>";
}
/** Initial-letter avatar, colour picked from the name so each student keeps theirs. */
function avatar(name) {
  const n = (name || "?").trim();
  let h = 0;
  for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360;
  return '<span class="cl-ava" style="--h:' + h + '">' + esc(n.charAt(0).toUpperCase()) + "</span>";
}
function nameOf(u) { return (u.displayName || (u.email || "Student").split("@")[0]).trim(); }
function toast(msg, bad) {
  let t = $("#cl-toast");
  if (!t) { t = document.createElement("div"); t.id = "cl-toast"; document.body.appendChild(t); }
  t.textContent = msg;
  t.className = "show" + (bad ? " bad" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.className = ""; }, 2600);
}
function fail(e) { console.warn(e); toast("Something went wrong — " + (e && e.code || e && e.message || e), true); }
/** Run an async action from a button: disabled with a spinner (and an optional label) until it settles,
 *  so a slow save shows progress and can't be sent twice. */
async function busy(btn, label, fn) {
  if (!btn) return fn();
  if (btn.getAttribute("aria-busy") === "true") return;
  const html = btn.innerHTML;
  btn.style.minWidth = btn.offsetWidth + "px";
  btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.classList.add("is-busy");
  btn.innerHTML = '<span class="cl-spin" aria-hidden="true"></span>' + (label ? esc(label) : html);
  try { return await fn(); }
  finally {
    if (btn.isConnected) {
      btn.disabled = false; btn.removeAttribute("aria-busy"); btn.classList.remove("is-busy");
      btn.style.minWidth = ""; btn.innerHTML = html;
    }
  }
}
/* Loading skeletons in the shape of the loaded page (build.py puts the same markup in the HTML,
 * so it shows before any script runs). */
const skLn = (w, h) => '<span class="sk sk-ln" style="width:' + w + (h ? ";height:" + h + "px" : "") + '"></span>';
function skStats(n) {
  return '<div class="cl-stats' + (n === 4 ? " cl-stats4" : "") + '">' + Array.from({ length: n }, () =>
    '<div class="cl-stat sk-stat"><span class="sk sk-ic"></span><div>' + skLn("46px", 22) + skLn("86px", 10) + "</div></div>").join("") + "</div>";
}
function skRows(n) {
  return '<div class="cl-card sk-list">' + Array.from({ length: n }, (_, i) =>
    '<div class="sk-row"><span class="sk sk-ava"></span><div class="sk-grow">' + skLn(38 + (i * 17) % 28 + "%", 13) +
    skLn(22 + (i * 11) % 20 + "%", 10) + "</div>" + skLn("64px", 12) + "</div>").join("") + "</div>";
}
const SK = {
  teacher: () => '<div class="sk-tabs">' + [104, 84, 150, 98].map((w) => skLn(w + "px", 16)).join("") + "</div>" + skStats(4) + skRows(5),
  student: () => '<div class="sk-hi">' + skLn("190px", 22) + "</div>" + skStats(3) + '<div class="sk-grid">' +
    Array.from({ length: 3 }, () => '<div class="cl-card sk-cardh">' + skLn("72%", 16) + skLn("48%", 10) + skLn("60%", 10) +
      '<span class="sk sk-btn" style="display:block"></span></div>').join("") + "</div>",
  detail: () => '<div class="sk-hi">' + skLn("120px", 12) + skLn("260px", 24) + "</div>" + skRows(3),
  editor: () => '<div class="cl-card">' + skLn("60px", 10) + skLn("100%", 36) + skLn("140px", 10) + skLn("100%", 52) + "</div>" +
    '<div class="cl-card">' + skLn("200px", 16) + skLn("100%", 36) + skRows(4) + "</div>",
};
function skeleton(root, kind) {
  root.setAttribute("aria-busy", "true");
  root.innerHTML = '<span class="sr-only">Loading…</span>' + SK[kind]();
}
async function qAll(name, field, val) {
  const s = await getDocs(query(col(name), where(field, "==", val)));
  return s.docs.map((d) => Object.assign({ id: d.id }, d.data()));
}
function playUrl(url, fallbackText) {
  const a = new Audio(url);
  a.play().catch(() => {
    if (fallbackText && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(fallbackText); u.lang = "zh-CN"; speechSynthesis.speak(u);
    }
  });
  return a;
}
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- tasks, results, status ---------- */
const TASK_ICON = { read: "📖", speak: "🎙️", words: "🃏" };
const ST_LABEL = { done: "Done", late: "Overdue", part: "In progress", todo: "Not started", future: "Upcoming" };
function taskLabel(t) {
  if (t.type === "read") return "Read " + t.title_zh + (t.quiz && t.quiz.length ? " + quiz" : "");
  if (t.type === "speak") return "Read aloud " + t.sents.length + " sentence" + (t.sents.length > 1 ? "s" : "") + " · " + t.title_zh;
  return "Word quiz · " + t.words.length + " words" + (t.title_zh ? " · " + t.title_zh : "");
}
function taskScore(t, r) {
  if (!r) return null;
  if (t.type === "speak") {
    const v = t.sents.map((i) => r.items && r.items[i] && r.items[i].score).filter((x) => x != null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  }
  return r.total ? Math.round(100 * r.correct / r.total) : (r.done ? 100 : null);
}
function taskDone(t, r) {
  if (!r) return false;
  if (t.type === "speak") return t.sents.every((i) => r.items && r.items[i] && r.items[i].score != null);
  return !!r.done;
}
function status(a, sub) {
  const tasks = a.tasks || [];
  const res = (sub && sub.tasks) || {};
  const nDone = tasks.filter((t, i) => taskDone(t, res[i])).length;
  const scores = tasks.map((t, i) => taskScore(t, res[i])).filter((x) => x != null);
  const score = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const t = today();
  let st = "todo";
  if (tasks.length && nDone === tasks.length) st = "done";
  else if (a.date > t) st = "future";
  else if (a.due && a.due < t) st = "late";
  else if (nDone || Object.keys(res).length) st = "part";
  return { st, nDone, n: tasks.length, pct: tasks.length ? Math.round(100 * nDone / tasks.length) : 0, score };
}
// 作业连续天数:按布置日期,当天所有作业都做完算一天;今天还没做完不打断
function hwStreak(asgs, subs) {
  const byDay = {};
  asgs.forEach((a) => {
    if (a.date > today()) return;
    const s = status(a, subs[a.id]).st === "done";
    byDay[a.date] = byDay[a.date] === undefined ? s : byDay[a.date] && s;
  });
  const days = Object.keys(byDay).sort().reverse();
  let n = 0;
  for (const d of days) {
    if (byDay[d]) n++;
    else if (d === today()) continue;
    else break;
  }
  return n;
}
function scoreCls(s) { return s == null ? "" : s >= 80 ? "good" : s >= 60 ? "ok" : "bad"; }

/* ---------- recordings (Workers KV via /api/rec) ---------- */
function wav16k(x) {
  const n = x.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767 | 0, true);
  return buf;
}
async function uploadRec(aid, key, samples) {
  const tok = await user.getIdToken();
  const r = await fetch(ROOT + "api/rec?a=" + encodeURIComponent(aid) + "&k=" + encodeURIComponent(key), {
    method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "audio/wav" },
    body: wav16k(samples.length > 16000 * 36 ? samples.subarray(0, 16000 * 36) : samples)
  });
  if (!r.ok) throw new Error("rec " + r.status);
  return (await r.json()).key;
}
const recCache = {};
async function playRec(key, btn) {
  try {
    if (btn) btn.classList.add("busy");
    if (!recCache[key]) {
      const tok = await user.getIdToken();
      const r = await fetch(ROOT + "api/rec?key=" + encodeURIComponent(key), { headers: { authorization: "Bearer " + tok } });
      if (!r.ok) throw new Error("rec " + r.status);
      recCache[key] = URL.createObjectURL(await r.blob());
    }
    new Audio(recCache[key]).play();
  } catch (e) { toast("Couldn't load the recording", true); }
  finally { if (btn) btn.classList.remove("busy"); }
}

/* ---------- submissions ---------- */
async function saveResult(a, idx, result, subCache) {
  const sub = subCache || { tasks: {} };
  sub.tasks = sub.tasks || {};
  sub.tasks[idx] = result;
  const st = status(a, sub);
  const data = {
    assignmentId: a.id, studentId: a.studentId, teacherId: a.teacherId,
    updated: new Date().toISOString(), tasks: { [idx]: result },
    completed: st.st === "done", pct: st.pct, score: st.score
  };
  if (!sub.started) { data.started = data.updated; sub.started = data.updated; }
  if (st.st === "done" && !sub.completedAt) { data.completedAt = data.updated; sub.completedAt = data.updated; }
  await setDoc(doc(db(), "submissions", a.id), data, { merge: true });
  return sub;
}

/* ---------- catalog of readings (teacher) ---------- */
let catalogP = null;
function catalog() {
  if (!catalogP) catalogP = fetch(ROOT + "assets/classroom-texts.json").then((r) => r.json());
  return catalogP;
}

/* ---------- gate (not signed in) ---------- */
function signedOut(root, what) {
  root.innerHTML = '<div class="gate"><div class="gate-seal">读</div>' +
    "<h2>Sign in to " + what + "</h2>" +
    "<p>Your teacher sees your homework as soon as you finish it.</p>" +
    '<button class="gate-btn" id="cl-signin">Sign in — it\'s free</button></div>';
  $("#cl-signin").addEventListener("click", () => C.openSignin());
}

/* ================= STUDENT (/homework) ================= */
const Student = {
  async boot() {
    const root = $("#cl-root");
    if (!root) return;
    const P = new URLSearchParams(location.search);
    if (!user) return signedOut(root, P.get("join") ? "join your teacher's class" : "see your homework");
    if (!root.querySelector(".sk")) skeleton(root, P.get("a") ? "detail" : "student");
    try {
      // a teacher who lands here (old link, menu) is sent on to their dashboard instead of a student's empty page
      if (!P.get("join") && !P.get("a") && (await getDoc(doc(db(), "teachers", user.uid)).catch(() => null))?.exists()) {
        root.innerHTML = '<div class="cl-card cl-join"><div class="cl-join-seal">师</div><h2>You’re signed in as a teacher</h2>' +
          "<p>This page is where students see the homework you assign. Your classes, homework library and progress are on the teacher dashboard.</p>" +
          '<div style="margin-top:18px"><a class="gate-btn" href="./teacher">Open teacher dashboard →</a></div></div>';
        return;
      }
      if (P.get("join")) return await this.join(root, P.get("join").trim().toUpperCase());
      await this.load();
      if (P.get("a")) return this.detail(root, P.get("a"));
      this.list(root);
    } catch (e) { fail(e); root.innerHTML = '<p class="cl-empty">Couldn\'t load your homework. Please refresh.</p>'; }
    finally { root.removeAttribute("aria-busy"); }
  },
  async load() {
    const [enr, asg, subs] = await Promise.all([
      qAll("enrollments", "studentId", user.uid),
      qAll("assignments", "studentId", user.uid),
      qAll("submissions", "studentId", user.uid)]);
    this.enr = enr;
    this.asg = asg;
    this.subs = {};
    subs.forEach((s) => { this.subs[s.id] = s; });
  },
  async join(root, code) {
    const inv = await getDoc(doc(db(), "invites", code));
    if (!inv.exists()) {
      root.innerHTML = '<div class="cl-card cl-join"><h2>Invite code not found</h2>' +
        "<p>Check the code <b>" + esc(code) + "</b> with your teacher, or type it again:</p>" + this.joinForm() + "</div>";
      return this.bindJoin(root);
    }
    const v = inv.data();
    const eid = v.classId + "_" + user.uid;
    const mine = await getDoc(doc(db(), "enrollments", eid));
    if (mine.exists()) { history.replaceState(null, "", location.pathname); toast("You're already in this class"); return this.boot(); }
    root.innerHTML = '<div class="cl-card cl-join"><div class="cl-join-seal">师</div>' +
      "<h2>Join <span>" + esc(v.teacherName || "your teacher") + "</span>’s class</h2>" +
      '<p class="cl-join-class">' + esc(v.className || "") + "</p>" +
      "<p>You’ll get homework here, and your teacher will see your name (<b>" + esc(nameOf(user)) +
      "</b>), email and results.</p>" +
      '<button class="gate-btn" id="cl-join-go">Join class</button></div>';
    const go = $("#cl-join-go");
    go.addEventListener("click", () => busy(go, "Joining…", async () => {
      try {
        await setDoc(doc(db(), "enrollments", eid), {
          classId: v.classId, teacherId: v.teacherId, studentId: user.uid,
          name: nameOf(user), email: user.email || "", joined: new Date().toISOString() });
        history.replaceState(null, "", location.pathname);
        toast("Joined! 🎉");
        skeleton(root, "student");
        this.boot();
      } catch (err) { fail(err); }
    }));
  },
  joinForm() {
    return '<form class="cl-joinf" id="cl-joinf"><input class="cl-in" id="cl-code" placeholder="Invite code, e.g. K7P2QM" ' +
      'autocomplete="off" maxlength="12"><button class="tb-play" type="submit">Join</button></form>';
  },
  bindJoin(root) {
    const f = $("#cl-joinf", root);
    if (f) f.addEventListener("submit", (e) => {
      e.preventDefault();
      const c = $("#cl-code", root).value.trim().toUpperCase();
      if (c) { history.replaceState(null, "", "?join=" + encodeURIComponent(c)); this.boot(); }
    });
  },
  list(root) {
    const t = today();
    const vis = this.asg.filter((a) => a.date <= t);
    const later = this.asg.filter((a) => a.date > t).length;
    const withSt = vis.map((a) => Object.assign({ s: status(a, this.subs[a.id]) }, a));
    const todo = withSt.filter((a) => a.s.st !== "done")
      .sort((x, y) => (x.s.st === "late" ? 0 : 1) - (y.s.st === "late" ? 0 : 1) || x.date.localeCompare(y.date));
    const done = withSt.filter((a) => a.s.st === "done").sort((x, y) => y.date.localeCompare(x.date));
    const streak = hwStreak(this.asg, this.subs);
    let h = "";
    if (!this.enr.length) {
      h += '<div class="cl-card cl-join"><div class="cl-join-seal">师</div><h2>Join your teacher’s class</h2>' +
        "<p>Ask your teacher for an invite link or code. Then your homework shows up right here.</p>" +
        this.joinForm() + "</div>";
      root.innerHTML = h;
      return this.bindJoin(root);
    }
    h += '<div class="cl-hi">Hi ' + esc(nameOf(user).split(" ")[0]) + " 👋 <span>" +
      (todo.length ? "You have " + todo.length + " homework to do." : "You’re all caught up.") + "</span></div>";
    h += '<div class="cl-stats">' +
      statTile("📝", todo.length, "to do", todo.some((a) => a.s.st === "late") ? "bad" : "") +
      statTile("✅", done.length, "finished", "ok") +
      statTile("🔥", streak, "day streak", streak ? "warn" : "") + "</div>";
    h += '<h2 class="cl-h">To do <span class="zh">待完成</span></h2>';
    h += todo.length ? '<div class="cl-list">' + todo.map((a) => this.card(a)).join("") + "</div>"
      : '<div class="cl-empty">🎉 All done! ' + (later ? "Your next homework arrives soon." : "Nothing left for now.") + "</div>";
    if (done.length) {
      h += '<h2 class="cl-h">Finished <span class="zh">已完成</span></h2><div class="cl-list">' +
        done.slice(0, 30).map((a) => this.card(a)).join("") + "</div>";
    }
    h += '<details class="cl-more"><summary>Join another class</summary>' + this.joinForm() + "</details>";
    root.innerHTML = h;
    this.bindJoin(root);
  },
  card(a) {
    const s = a.s;
    const tag = { done: "Done", late: "Overdue", part: "In progress", todo: "New" }[s.st];
    const fb = a.feedback ? '<span class="cl-fb-dot" title="Your teacher left a comment">💬</span>' : "";
    return '<a class="cl-acard st-' + s.st + '" href="?a=' + esc(a.id) + '">' +
      '<div class="cl-acard-top"><span class="cl-tag t-' + s.st + '">' + tag + "</span>" +
      '<span class="cl-date">' + nice(a.date, true) + (a.due && s.st !== "done" ? " · due " + nice(a.due) : "") + "</span>" + fb + "</div>" +
      '<div class="cl-acard-t">' + esc(a.title) + "</div>" +
      '<div class="cl-acard-tasks">' + a.tasks.map((t) => TASK_ICON[t.type]).join(" ") + " · " + a.tasks.length + " task" + (a.tasks.length > 1 ? "s" : "") +
      (s.score != null ? ' · <b class="sc-' + scoreCls(s.score) + '">' + s.score + "%</b>" : "") + "</div>" +
      '<div class="cl-bar"><i style="width:' + s.pct + '%"></i></div>' +
      '<div class="cl-acard-go">' + (s.st === "done" ? "Review" : s.pct ? "Continue" : "Start") + " →</div></a>";
  },
  detail(root, aid) {
    const a = this.asg.find((x) => x.id === aid);
    if (!a) { root.innerHTML = '<p class="cl-empty">This homework isn’t available. <a href="./homework">Back to my homework</a></p>'; return; }
    const sub = this.subs[aid] || { tasks: {} };
    const s = status(a, sub);
    let h = '<a class="cl-back" href="./homework">← My homework</a>' +
      '<div class="cl-card cl-dhead"><div class="cl-acard-top"><span class="cl-tag t-' + s.st + '">' +
      { done: "Done", late: "Overdue", part: "In progress", todo: "New", future: "Upcoming" }[s.st] + "</span>" +
      '<span class="cl-date">' + nice(a.date, true) + (a.due ? " · due " + nice(a.due, true) : "") + "</span></div>" +
      "<h1>" + esc(a.title) + "</h1>" +
      (a.note ? '<p class="cl-note">' + esc(a.note) + "</p>" : "") +
      '<div class="cl-bar"><i style="width:' + s.pct + '%"></i></div>' +
      '<div class="cl-dsub">' + s.nDone + " of " + s.n + " done" + (s.score != null ? " · score " + s.score + "%" : "") + "</div></div>";
    if (a.feedback) h += '<div class="cl-card cl-feedback"><div class="cl-fb-k">💬 Your teacher says</div><p>' + esc(a.feedback) + "</p></div>";
    h += '<div class="cl-tasks">';
    a.tasks.forEach((t, i) => {
      const r = (sub.tasks || {})[i];
      const ok = taskDone(t, r), sc = taskScore(t, r);
      const href = t.type === "words" ? "#" : "texts/" + t.slug + "?hw=" + a.id + (t.type === "speak" ? "#hw-speak" : "#hw-read");
      let sub2 = "";
      if (t.type === "speak") {
        const n = t.sents.filter((j) => r && r.items && r.items[j]).length;
        sub2 = n + " / " + t.sents.length + " sentences recorded";
      } else if (t.type === "read") sub2 = t.quiz && t.quiz.length ? (r ? "Quiz " + r.correct + " / " + r.total : t.quiz.length + " quiz questions") : (ok ? "Read" : "Read the whole text");
      else sub2 = r ? r.correct + " / " + r.total + " correct" : "Pick the right meaning";
      h += '<a class="cl-task' + (ok ? " ok" : "") + '" href="' + href + '" data-i="' + i + '">' +
        '<span class="cl-task-i">' + (ok ? "✓" : TASK_ICON[t.type]) + "</span>" +
        '<span class="cl-task-b"><b>' + esc(taskLabel(t)) + "</b><small>" + esc(sub2) + "</small></span>" +
        (sc != null ? '<span class="cl-score sc-' + scoreCls(sc) + '">' + sc + "%</span>" : "") +
        '<span class="cl-task-go">' + (ok ? "Redo" : "Start") + " →</span></a>";
    });
    h += "</div>";
    root.innerHTML = h;
    $$('.cl-task[href="#"]', root).forEach((el) => el.addEventListener("click", (e) => {
      e.preventDefault();
      this.words(root, a, +el.getAttribute("data-i"));
    }));
    if (s.st === "done" && !sessionStorage.getItem("cl-cele-" + a.id)) {
      sessionStorage.setItem("cl-cele-" + a.id, "1");
      toast("🎉 Homework complete — great work!");
    }
  },
  /* 生词测验:看汉字+拼音(可听),四选一选英文意思 */
  words(root, a, i) {
    const t = a.tasks[i];
    const pool = (t.pool || []).concat(t.words.map((w) => w.e));
    const items = shuffle(t.words);
    let k = 0, correct = 0;
    const wrong = [];
    const self = this;
    function opts(w) {
      const others = shuffle(Array.from(new Set(pool.filter((e) => e !== w.e)))).slice(0, 3);
      return shuffle([w.e].concat(others));
    }
    function show() {
      if (k >= items.length) return finish();
      const w = items[k];
      root.innerHTML = '<a class="cl-back" href="?a=' + esc(a.id) + '">← ' + esc(a.title) + "</a>" +
        '<div class="cl-card cl-wq"><div class="cl-wq-n">' + (k + 1) + " / " + items.length + "</div>" +
        '<div class="cl-bar"><i style="width:' + Math.round(100 * k / items.length) + '%"></i></div>' +
        '<button class="cl-wq-zh" id="cl-wq-say" title="Listen">' + esc(w.z) + '<span class="cl-wq-py">' + esc(w.p) + " 🔊</span></button>" +
        '<p class="cl-wq-q">What does it mean?</p><div class="cl-wq-opts">' +
        opts(w).map((e) => '<button class="qopt" data-e="' + esc(e) + '">' + esc(e) + "</button>").join("") + "</div></div>";
      const say = () => playUrl(ROOT + "audio/w/" + encodeURIComponent(w.z) + ".mp3", w.z);
      $("#cl-wq-say").addEventListener("click", say);
      say();
      $$(".cl-wq-opts .qopt", root).forEach((b) => b.addEventListener("click", () => {
        if (b.parentNode.classList.contains("ans")) return;
        b.parentNode.classList.add("ans");
        if (b.getAttribute("data-e") === w.e) { b.classList.add("ok"); correct++; }
        else {
          b.classList.add("bad"); wrong.push(w.z);
          $$(".cl-wq-opts .qopt", root).forEach((x) => { if (x.getAttribute("data-e") === w.e) x.classList.add("ok"); });
        }
        setTimeout(() => { k++; show(); }, 900);
      }));
    }
    async function finish() {
      const prev = ((self.subs[a.id] || {}).tasks || {})[i];
      const res = { done: true, correct, total: items.length, wrong, at: new Date().toISOString(),
        tries: ((prev && prev.tries) || 0) + 1 };
      root.innerHTML = '<div class="cl-card cl-wq"><div class="cl-wq-done">' + correct + " / " + items.length + "</div>" +
        "<p>" + (wrong.length ? "Words to review: <b>" + wrong.map(esc).join("、") + "</b>" : "Perfect — every word right!") + "</p>" +
        '<p class="cl-saving" aria-live="polite"><span class="cl-spin" aria-hidden="true"></span>Saving your result…</p></div>';
      try {
        // 多次做只留最好的一次
        if (!prev || !prev.total || correct / items.length >= prev.correct / prev.total) {
          self.subs[a.id] = await saveResult(a, i, res, self.subs[a.id]);
        } else {
          prev.tries = res.tries;
          self.subs[a.id] = await saveResult(a, i, prev, self.subs[a.id]);
        }
        toast("Saved ✓");
        self.detail(root, a.id);
      } catch (e) { fail(e); }
    }
    show();
  }
};

/* ================= READING PAGE (?hw=) ================= */
const Reading = {
  async boot() {
    const aid = new URLSearchParams(location.search).get("hw");
    const art = $("article.reading");
    if (!aid || !art) return;
    let bar = $("#hw-bar");
    if (!bar) {
      bar = document.createElement("div"); bar.id = "hw-bar"; bar.className = "hw-bar";
      art.insertBefore(bar, art.firstChild);
      document.body.classList.add("has-hw");
    }
    if (!user) {
      bar.innerHTML = '<div class="hw-row"><span class="hw-k">📝 Homework</span><span class="hw-t">Sign in to save your homework</span>' +
        '<button class="hw-btn" id="hw-signin">Sign in</button></div>';
      $("#hw-signin").addEventListener("click", () => C.openSignin());
      return;
    }
    try {
      const [as, ss] = await Promise.all([getDoc(doc(db(), "assignments", aid)), getDoc(doc(db(), "submissions", aid))]);
      if (!as.exists()) { bar.remove(); return; }
      this.a = Object.assign({ id: aid }, as.data());
      this.sub = ss.exists() ? ss.data() : { tasks: {} };
    } catch (e) { bar.remove(); return; }
    if (this.a.studentId !== user.uid) { bar.remove(); return; }
    this.slug = location.pathname.split("/").pop().replace(/\.html$/, "");
    this.mine = this.a.tasks.map((t, i) => ({ t, i })).filter((x) => x.t.slug === this.slug && x.t.type !== "words");
    this.bar = bar;
    this.mark();
    this.render();
    this.listen();
    const h = location.hash;
    if (h === "#hw-speak" || h === "#hw-read") setTimeout(() => this.go(h === "#hw-speak" ? "speak" : "read"), 400);
  },
  mark() {
    $$(".text-body .zh-line").forEach((el) => {
      const m = /\/(\d+)\.mp3$/.exec(el.getAttribute("data-audio") || "");
      if (m) el.setAttribute("data-si", m[1]);
    });
    this.mine.forEach(({ t, i }) => {
      if (t.type !== "speak") return;
      const r = (this.sub.tasks || {})[i] || {};
      t.sents.forEach((si) => {
        const el = $('.text-body .zh-line[data-si="' + si + '"]');
        if (!el) return;
        const sent = el.closest(".sent");
        sent.classList.add("hw-target");
        sent.classList.toggle("hw-ok", !!(r.items && r.items[si]));
        let b = $(".hw-badge", sent);
        if (!b) { b = document.createElement("div"); b.className = "hw-badge"; sent.insertBefore(b, sent.firstChild); }
        const it = r.items && r.items[si];
        b.innerHTML = it ? "✓ Recorded · <b>" + it.score + "</b>" + (it.tries > 1 ? " · " + it.tries + " tries" : "")
          : "🎙️ Homework — tap the mic and read this aloud";
      });
    });
  },
  render() {
    const a = this.a, s = status(a, this.sub);
    let items = this.mine.map(({ t, i }) => {
      const r = (this.sub.tasks || {})[i];
      const ok = taskDone(t, r);
      let txt;
      if (t.type === "read") txt = t.quiz && t.quiz.length ? (r ? "Quiz " + r.correct + "/" + r.total : "Read, then do the quiz") : (ok ? "Read ✓" : "Read the text");
      else {
        const n = t.sents.filter((j) => r && r.items && r.items[j]).length;
        txt = "Read aloud " + n + "/" + t.sents.length;
      }
      const btn = t.type === "read" && !(t.quiz && t.quiz.length) && !ok
        ? '<button class="hw-btn" data-mark="' + i + '">Mark as read</button>' : "";
      return '<button class="hw-item' + (ok ? " ok" : "") + '" data-go="' + t.type + '">' +
        (ok ? "✓" : TASK_ICON[t.type]) + " " + esc(txt) + "</button>" + btn;
    }).join("");
    const done = s.st === "done";
    this.bar.classList.toggle("done", done);
    this.bar.innerHTML = '<div class="hw-row"><span class="hw-k">📝 Homework</span>' +
      '<span class="hw-t">' + esc(a.title) + "</span>" +
      '<span class="hw-p">' + s.nDone + "/" + s.n + "</span>" +
      '<a class="hw-btn" href="../homework?a=' + esc(a.id) + '">' + (done ? "🎉 All done →" : "All tasks →") + "</a></div>" +
      (items ? '<div class="hw-items">' + items + "</div>" : "");
    $$("[data-go]", this.bar).forEach((b) => b.addEventListener("click", () => this.go(b.getAttribute("data-go"))));
    $$("[data-mark]", this.bar).forEach((b) => b.addEventListener("click", () => busy(b, "Saving…", () =>
      this.save(+b.getAttribute("data-mark"), { done: true, at: new Date().toISOString() }))));
  },
  go(type) {
    let el = null;
    if (type === "read") el = $("#quiz") || $(".text-body");
    else {
      const sp = this.mine.find((x) => x.t.type === "speak");
      if (sp) {
        const r = (this.sub.tasks || {})[sp.i] || {};
        const si = sp.t.sents.find((j) => !(r.items && r.items[j]));
        el = $('.text-body .zh-line[data-si="' + (si != null ? si : sp.t.sents[0]) + '"]');
        if (el) el = el.closest(".sent");
      }
    }
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("hw-flash"); void el.offsetWidth; el.classList.add("hw-flash");
    }
  },
  async save(i, res) {
    try {
      this.sub = await saveResult(this.a, i, res, this.sub);
      this.mark(); this.render();
      toast(status(this.a, this.sub).st === "done" ? "🎉 Homework complete!" : "Saved to your homework ✓");
    } catch (e) { fail(e); }
  },
  listen() {
    document.addEventListener("rcd-quiz", (e) => {
      const d = e.detail;
      const x = this.mine.find((m) => m.t.type === "read");
      if (!x || d.slug !== this.slug) return;
      const prev = (this.sub.tasks || {})[x.i];
      if (prev && prev.done) { toast("Your first quiz result was already saved"); return; }
      this.save(x.i, { done: true, correct: d.correct, total: d.total, picks: d.picks, at: new Date().toISOString() });
    });
    document.addEventListener("rcd-speak", async (e) => {
      const d = e.detail;
      if (d.sent == null) return;
      const x = this.mine.find((m) => m.t.type === "speak" && m.t.sents.indexOf(d.sent) >= 0);
      if (!x) return;
      const note = d.panel && $(".sp-note", d.panel);
      const prev = ((this.sub.tasks || {})[x.i] || {});
      const items = Object.assign({}, prev.items || {});
      const old = items[d.sent];
      const tries = ((old && old.tries) || 0) + 1;
      // 留最好的一次(含录音);分数没超过就只记次数
      if (old && old.score > d.score) {
        items[d.sent] = Object.assign({}, old, { tries });
        if (note) note.textContent = "Homework keeps your best try (" + old.score + "). Your teacher can listen to it.";
      } else {
        if (note) note.innerHTML = '<span class="cl-spin" aria-hidden="true"></span>Uploading your recording to your homework…';
        let rec = null;
        try { rec = await uploadRec(this.a.id, "t" + x.i + "-s" + d.sent, d.audio); } catch (err) { console.warn(err); }
        items[d.sent] = { score: d.score, tone: d.tone == null ? null : Math.round(d.tone),
          phone: d.phone == null ? null : Math.round(d.phone), fluency: d.fluency == null ? null : Math.round(d.fluency),
          bad: d.bad.slice(0, 20), rec, tries, at: new Date().toISOString() };
        if (note) note.textContent = rec ? "Saved to your homework — your teacher can listen to this recording."
          : "Score saved to your homework (the recording couldn’t be uploaded).";
      }
      const res = { items, done: x.t.sents.every((j) => items[j]) };
      await this.save(x.i, res);
    });
  }
};

/* ================= TEACHER (/teacher) ================= */
const Teacher = {
  tab: "progress",
  async boot() {
    const root = $("#cl-root");
    if (!root) return;
    if (!user) return signedOut(root, "open the teacher dashboard");
    if (!root.querySelector(".sk")) skeleton(root, "teacher");
    try {
      const me = await getDoc(doc(db(), "teachers", user.uid));
      if (!me.exists()) {
        root.innerHTML = '<div class="cl-card cl-join"><div class="cl-join-seal">师</div><h2>This page is for teachers</h2>' +
          "<p>You’re signed in as <b>" + esc(user.email || nameOf(user)) + "</b>, which isn’t a teacher account.</p>" +
          '<p><a href="./homework">Go to my homework →</a></p></div>';
        return;
      }
      this.me = me.data();
      await this.load();
    } catch (e) { fail(e); root.innerHTML = '<p class="cl-empty">Couldn\'t load. Please refresh.</p>'; return; }
    finally { root.removeAttribute("aria-busy"); }
    const tabs = [["progress", "📊 Progress"], ["assign", "📅 Assign"], ["library", "📚 Homework library"], ["students", "👥 Students"]];
    root.innerHTML = '<nav class="cl-tabs" id="cl-tabs">' +
      tabs.map(([k, l]) => '<button data-tab="' + k + '">' + l + "</button>").join("") + "</nav>" +
      '<div id="cl-pane"></div>';
    $$("#cl-tabs button").forEach((b) => b.addEventListener("click", () => this.show(b.getAttribute("data-tab"))));
    const h = location.hash.replace("#", "");
    this.show(tabs.some((t) => t[0] === h) ? h : (this.students.length ? "progress" : "students"));
  },
  async load() {
    const uid = user.uid;
    const [cls, inv, enr, tpl, asg, subs] = await Promise.all([
      qAll("classes", "teacherId", uid), qAll("invites", "teacherId", uid), qAll("enrollments", "teacherId", uid),
      qAll("templates", "teacherId", uid), qAll("assignments", "teacherId", uid), qAll("submissions", "teacherId", uid)]);
    if (!cls.length) {
      // 第一次进来:自动建一个班 + 邀请码
      const ref = doc(col("classes"));
      const c = { teacherId: uid, name: "My students", code: rid(6), created: new Date().toISOString() };
      await setDoc(ref, c);
      await setDoc(doc(db(), "invites", c.code), { classId: ref.id, teacherId: uid, className: c.name, teacherName: this.me.name || nameOf(user) });
      cls.push(Object.assign({ id: ref.id }, c));
      inv.push({ id: c.code, classId: ref.id });
    }
    this.classes = cls.sort((a, b) => a.created.localeCompare(b.created));
    this.invites = inv;
    this.students = enr.sort((a, b) => a.name.localeCompare(b.name));
    this.templates = tpl.sort((a, b) => (a.order || 0) - (b.order || 0) || a.created.localeCompare(b.created));
    this.asg = asg;
    this.subs = {};
    subs.forEach((s) => { this.subs[s.id] = s; });
  },
  show(tab) {
    this.tab = tab;
    history.replaceState(null, "", "#" + tab);
    $$("#cl-tabs button").forEach((b) => b.classList.toggle("on", b.getAttribute("data-tab") === tab));
    const pane = $("#cl-pane");
    this["tab_" + tab](pane);
  },
  studentName(sid) { const s = this.students.find((x) => x.studentId === sid); return s ? s.name : "(left the class)"; },
  className(cid) { const c = this.classes.find((x) => x.id === cid); return c ? c.name : ""; },

  /* ---------- Progress ---------- */
  tab_progress(pane) {
    const cf = this.filterClass || "";
    const studs = this.students.filter((s) => !cf || s.classId === cf);
    const t = today();
    const todays = this.asg.filter((a) => a.date === t && studs.some((s) => s.studentId === a.studentId));
    const todayDone = todays.filter((a) => status(a, this.subs[a.id]).st === "done").length;
    const late = this.asg.filter((a) => studs.some((s) => s.studentId === a.studentId) && status(a, this.subs[a.id]).st === "late").length;
    let h = '<div class="cl-toolbar">' + this.classSelect(cf) +
      '<label class="cl-chk"><input type="checkbox" id="cl-fut"' + (this.showFuture ? " checked" : "") + "> Show upcoming</label></div>";
    const allScores = this.asg.filter((a) => studs.some((s) => s.studentId === a.studentId))
      .map((a) => status(a, this.subs[a.id])).filter((x) => x.st === "done" && x.score != null).map((x) => x.score);
    const classAvg = allScores.length ? Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length) : null;
    h += '<div class="cl-stats cl-stats4">' +
      statTile("📅", todayDone + '<small> / ' + todays.length + "</small>", "today’s homework done", todays.length && todayDone === todays.length ? "ok" : "") +
      statTile("⏰", late, "overdue", late ? "bad" : "") +
      statTile("🎯", classAvg != null ? classAvg + "%" : "—", "average score", classAvg != null ? scoreCls(classAvg) === "good" ? "ok" : scoreCls(classAvg) === "ok" ? "warn" : "bad" : "") +
      statTile("👥", studs.length, "students", "") + "</div>";
    if (!studs.length) {
      h += '<div class="cl-empty">No students yet. Share your invite link from the <a href="#students" data-tab-go="students">Students</a> tab.</div>';
    }
    h += '<div class="cl-sec"><h2 class="cl-h">Students <span class="zh">学生</span></h2><div class="cl-legend"><span class="cl-chip st-done">done</span><span class="cl-chip st-part">in progress</span>' +
      '<span class="cl-chip st-todo">not started</span><span class="cl-chip st-late">overdue</span><span class="cl-chip st-future">upcoming</span></div></div>';
    studs.forEach((s) => {
      const mine = this.asg.filter((a) => a.studentId === s.studentId && (this.showFuture || a.date <= t))
        .sort((x, y) => y.date.localeCompare(x.date) || (x.title || "").localeCompare(y.title || ""));
      const all = this.asg.filter((a) => a.studentId === s.studentId);
      const scs = all.map((a) => status(a, this.subs[a.id])).filter((x) => x.st === "done" && x.score != null).map((x) => x.score);
      const avg = scs.length ? Math.round(scs.reduce((a, b) => a + b, 0) / scs.length) : null;
      const nDone = all.filter((a) => status(a, this.subs[a.id]).st === "done").length;
      const nDue = all.filter((a) => a.date <= t).length;
      h += '<div class="cl-srow"><div class="cl-shead">' + avatar(s.name) +
        '<div class="cl-sname"><b>' + esc(s.name) + "</b><span>" + (s.email ? esc(s.email) : "") + "</span></div>" +
        '<div class="cl-smeta">' +
        '<span class="cl-mtile" title="Homework streak">🔥 <b>' + hwStreak(all, this.subs) + "</b></span>" +
        '<span class="cl-mtile" title="Finished / assigned so far"><span><b>' + nDone + "/" + nDue + "</b> done</span>" +
        '<i class="cl-mbar"><i style="width:' + (nDue ? Math.round(nDone * 100 / nDue) : 0) + '%"></i></i></span>' +
        (avg != null ? '<span class="cl-score sc-' + scoreCls(avg) + '" title="Average score">' + avg + "%</span>" : "") +
        "</div></div>" +
        '<div class="cl-chips">' + (mine.length ? mine.slice(0, 40).map((a) => {
          const st = status(a, this.subs[a.id]);
          return '<button class="cl-chip st-' + st.st + '" data-a="' + a.id + '" title="' + esc(a.title) + '">' +
            '<span class="cl-chip-d">' + nice(a.date) + "</span>" +
            '<span class="cl-chip-v">' + (st.st === "done" ? (st.score != null ? st.score + "%" : "✓") : st.st === "future" ? "—" : st.pct + "%") + "</span></button>";
        }).join("") : '<span class="cl-muted">No homework yet</span>') + "</div></div>";
    });
    pane.innerHTML = h;
    this.bindClassSelect(pane, () => this.tab_progress(pane));
    const fut = $("#cl-fut", pane);
    fut.addEventListener("change", () => { this.showFuture = fut.checked; this.tab_progress(pane); });
    $$("[data-a]", pane).forEach((b) => b.addEventListener("click", () => this.detail(b.getAttribute("data-a"))));
    $$("[data-tab-go]", pane).forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); this.show(b.getAttribute("data-tab-go")); }));
  },
  classSelect(cur) {
    if (this.classes.length < 2) return "";
    return '<select class="cl-in cl-sel" id="cl-cls"><option value="">All classes</option>' +
      this.classes.map((c) => '<option value="' + c.id + '"' + (c.id === cur ? " selected" : "") + ">" + esc(c.name) + "</option>").join("") + "</select>";
  },
  bindClassSelect(pane, redraw) {
    const s = $("#cl-cls", pane);
    if (s) s.addEventListener("change", () => { this.filterClass = s.value; redraw(); });
  },
  detail(aid) {
    const a = this.asg.find((x) => x.id === aid);
    const sub = this.subs[aid] || { tasks: {} };
    const st = status(a, sub);
    let h = '<div class="cl-mhead"><div><div class="cl-mk">' + esc(this.studentName(a.studentId)) + " · " + nice(a.date, true) +
      (a.due ? " · due " + nice(a.due) : "") + "</div><h2>" + esc(a.title) + "</h2></div>" +
      '<button class="cl-x" data-close>✕</button></div>' +
      '<div class="cl-dsub"><span class="cl-tag t-' + st.st + '">' + ST_LABEL[st.st] + "</span> " + st.nDone + "/" + st.n + " tasks" +
      (st.score != null ? " · score <b>" + st.score + "%</b>" : "") +
      (sub.completedAt ? " · finished " + nice(sub.completedAt.slice(0, 10)) + " " + sub.completedAt.slice(11, 16) + " UTC" : "") + "</div>";
    a.tasks.forEach((t, i) => {
      const r = (sub.tasks || {})[i];
      const sc = taskScore(t, r);
      const nRec = t.type === "speak" ? t.sents.filter((j) => r && r.items && r.items[j]).length : 0;
      h += '<div class="cl-dtask"><div class="cl-dtask-h">' + TASK_ICON[t.type] + " <b>" + esc(taskLabel(t)) + "</b>" +
        (t.type === "speak" && nRec < t.sents.length ? '<span class="cl-muted">' + nRec + "/" + t.sents.length + " recorded</span>" : "") +
        (sc != null ? '<span class="cl-score sc-' + scoreCls(sc) + '">' + sc + "%</span>" : '<span class="cl-muted">not done</span>') + "</div>";
      if (t.type === "read" && r && t.quiz && r.picks) {
        h += '<ol class="cl-qa">' + t.quiz.map((q, qi) => {
          const p = r.picks[qi], ok = p === q.c;
          return "<li class=\"" + (ok ? "ok" : "bad") + "\">" + esc(q.q) + " <span>" + (ok ? "✓ " : "✗ ") + esc(q.a[p] != null ? q.a[p] : "—") +
            (ok ? "" : " <i>(answer: " + esc(q.a[q.c]) + ")</i>") + "</span></li>";
        }).join("") + "</ol>";
      }
      if (t.type === "words" && r) {
        h += '<p class="cl-dline">' + r.correct + " / " + r.total + " correct" + (r.tries > 1 ? " · " + r.tries + " tries" : "") +
          (r.wrong && r.wrong.length ? " · missed: <b>" + r.wrong.map(esc).join("、") + "</b>" : "") + "</p>";
      }
      if (t.type === "speak") {
        h += '<div class="cl-sents">' + t.sents.map((si, k) => {
          const it = r && r.items && r.items[si];
          const bad = it && it.bad && it.bad.length ? '<div class="cl-bad">' + it.bad.map((b) =>
            '<span title="' + esc(b.kind) + '">' + esc(b.zh) + " <i>" + esc(b.py) + "</i></span>").join("") + "</div>" : "";
          return '<div class="cl-sent"><div class="cl-sent-t">' + esc(t.lines[k] || "") + "</div>" +
            '<div class="cl-sent-a"><button class="cl-play" data-ref="' + esc(t.slug + "/" + si) + '" title="Model audio">▶ model</button>' +
            (it && it.rec ? '<button class="cl-play cl-play-s" data-rec="' + esc(it.rec) + '">▶ student</button>' : "") +
            (it ? '<span class="cl-score sc-' + scoreCls(it.score) + '">' + it.score + "</span>" +
              '<span class="cl-muted">tones ' + (it.tone != null ? it.tone : "–") + " · sounds " + (it.phone != null ? it.phone : "–") +
              (it.tries > 1 ? " · " + it.tries + " tries" : "") + "</span>" : '<span class="cl-muted">not recorded</span>') +
            "</div>" + bad + "</div>";
        }).join("") + "</div>";
      }
      h += "</div>";
    });
    h += '<div class="cl-fbbox"><label>💬 Comment for the student</label>' +
      '<textarea class="cl-in" id="cl-fb" rows="3" placeholder="Great tones today! Watch out for 是 (shì)…">' + esc(a.feedback || "") + "</textarea>" +
      '<div class="cl-mbtns"><button class="tb-play" id="cl-fb-save">Save comment</button>' +
      '<label class="cl-inl">Date <input type="date" class="cl-in" id="cl-date" value="' + a.date + '"></label>' +
      '<button class="tbtn cl-danger" id="cl-del">Delete</button></div></div>';
    const m = this.modal(h);
    $$("[data-ref]", m).forEach((b) => b.addEventListener("click", () => playUrl(ROOT + "audio/" + b.getAttribute("data-ref") + ".mp3")));
    $$("[data-rec]", m).forEach((b) => b.addEventListener("click", () => playRec(b.getAttribute("data-rec"), b)));
    const fbBtn = $("#cl-fb-save", m);
    fbBtn.addEventListener("click", () => busy(fbBtn, "Saving…", async () => {
      try {
        const fb = $("#cl-fb", m).value.trim();
        await updateDoc(doc(db(), "assignments", aid), { feedback: fb, feedbackAt: new Date().toISOString() });
        a.feedback = fb; toast("Comment saved ✓");
      } catch (e) { fail(e); }
    }));
    $("#cl-date", m).addEventListener("change", async (e) => {
      const el = e.target;
      el.disabled = true; el.classList.add("is-busy");
      try {
        await updateDoc(doc(db(), "assignments", aid), { date: el.value });
        a.date = el.value; toast("Date changed ✓"); this.show(this.tab);
      } catch (err) { fail(err); }
      finally { el.disabled = false; el.classList.remove("is-busy"); }
    });
    const delBtn = $("#cl-del", m);
    delBtn.addEventListener("click", () => {
      if (!confirm("Delete this homework for " + this.studentName(a.studentId) + "? Their results for it are deleted too.")) return;
      return busy(delBtn, "Deleting…", async () => {
        try {
          const b = writeBatch(db());
          b.delete(doc(db(), "assignments", aid));
          if (this.subs[aid]) b.delete(doc(db(), "submissions", aid));
          await b.commit();
          this.asg = this.asg.filter((x) => x.id !== aid);
          m.remove(); toast("Deleted"); this.show(this.tab);
        } catch (e) { fail(e); }
      });
    });
  },
  modal(html) {
    const m = document.createElement("div");
    m.className = "cl-modal";
    m.innerHTML = '<div class="cl-mbox">' + html + "</div>";
    document.body.appendChild(m);
    const close = () => { m.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) close(); });
    return m;
  },

  /* ---------- Students ---------- */
  tab_students(pane) {
    let h = "";
    this.classes.forEach((c) => {
      const code = c.code;
      const link = location.origin + "/homework?join=" + code;
      const studs = this.students.filter((s) => s.classId === c.id);
      h += '<section class="cl-card cl-class"><div class="cl-class-h"><h2>' + esc(c.name) + "</h2>" +
        '<button class="tbtn" data-rename="' + c.id + '">Rename</button></div>' +
        '<div class="cl-invite"><div><div class="cl-mk">Invite link — send it to your students</div>' +
        '<div class="cl-link">' + esc(link) + "</div>" +
        '<div class="cl-mk">or code <b class="cl-code">' + esc(code) + "</b></div></div>" +
        '<div class="cl-invite-b"><button class="tb-play" data-copy="' + esc(link) + '">Copy link</button>' +
        '<button class="tbtn" data-newcode="' + c.id + '" title="The old link stops working">New code</button></div></div>' +
        (studs.length ? '<div class="cl-roster">' + studs.map((s) => {
          const all = this.asg.filter((a) => a.studentId === s.studentId);
          const last = Object.values(this.subs).filter((x) => x.studentId === s.studentId).map((x) => x.updated).sort().pop();
          return '<div class="cl-rrow"><div class="cl-rname"><b>' + esc(s.name) + "</b><small>" + esc(s.email) + "</small></div>" +
            '<div class="cl-rmeta">' + all.length + " homework · " + (last ? "active " + nice(last.slice(0, 10)) : "joined " + nice(s.joined.slice(0, 10))) + "</div>" +
            '<div class="cl-rbtn"><button class="tbtn" data-sname="' + s.id + '">Rename</button>' +
            '<button class="tbtn cl-danger" data-remove="' + s.id + '">Remove</button></div></div>';
        }).join("") + "</div>" : '<p class="cl-muted">No students in this class yet.</p>') + "</section>";
    });
    h += '<button class="tbtn" id="cl-newclass">+ New class</button>';
    pane.innerHTML = h;
    $$("[data-copy]", pane).forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.getAttribute("data-copy")); toast("Link copied ✓"); }
      catch (e) { prompt("Copy this link:", b.getAttribute("data-copy")); }
    }));
    $$("[data-rename]", pane).forEach((b) => b.addEventListener("click", async () => {
      const c = this.classes.find((x) => x.id === b.getAttribute("data-rename"));
      const n = prompt("Class name", c.name);
      if (!n || !n.trim()) return;
      return busy(b, "Saving…", async () => {
        try {
          await updateDoc(doc(db(), "classes", c.id), { name: n.trim() });
          // 邀请码不能改(规则不让 update),删了按原码重建
          await deleteDoc(doc(db(), "invites", c.code));
          await setDoc(doc(db(), "invites", c.code), { classId: c.id, teacherId: user.uid, className: n.trim(), teacherName: this.me.name || nameOf(user) });
          c.name = n.trim(); this.tab_students(pane);
        } catch (e) { fail(e); }
      });
    }));
    $$("[data-newcode]", pane).forEach((b) => b.addEventListener("click", async () => {
      const c = this.classes.find((x) => x.id === b.getAttribute("data-newcode"));
      if (!confirm("Make a new invite code? The old link and code stop working (students already in the class stay).")) return;
      return busy(b, "Making…", async () => {
        try {
          const code = rid(6);
          await setDoc(doc(db(), "invites", code), { classId: c.id, teacherId: user.uid, className: c.name, teacherName: this.me.name || nameOf(user) });
          await deleteDoc(doc(db(), "invites", c.code));
          await updateDoc(doc(db(), "classes", c.id), { code });
          c.code = code; this.tab_students(pane); toast("New code: " + code);
        } catch (e) { fail(e); }
      });
    }));
    $$("[data-sname]", pane).forEach((b) => b.addEventListener("click", async () => {
      const s = this.students.find((x) => x.id === b.getAttribute("data-sname"));
      const n = prompt("Name shown for this student (only you see it)", s.name);
      if (!n || !n.trim()) return;
      return busy(b, "Saving…", async () => {
        try { await updateDoc(doc(db(), "enrollments", s.id), { name: n.trim() }); s.name = n.trim(); this.tab_students(pane); }
        catch (e) { fail(e); }
      });
    }));
    $$("[data-remove]", pane).forEach((b) => b.addEventListener("click", async () => {
      const s = this.students.find((x) => x.id === b.getAttribute("data-remove"));
      if (!confirm("Remove " + s.name + " from the class? Their past homework stays in your records.")) return;
      return busy(b, "Removing…", async () => {
        try { await deleteDoc(doc(db(), "enrollments", s.id)); this.students = this.students.filter((x) => x !== s); this.tab_students(pane); }
        catch (e) { fail(e); }
      });
    }));
    const nc = $("#cl-newclass", pane);
    nc.addEventListener("click", async () => {
      const n = prompt("Name of the new class", "Class " + (this.classes.length + 1));
      if (!n || !n.trim()) return;
      return busy(nc, "Creating…", async () => {
        try {
          const ref = doc(col("classes"));
          const c = { teacherId: user.uid, name: n.trim(), code: rid(6), created: new Date().toISOString() };
          await setDoc(ref, c);
          await setDoc(doc(db(), "invites", c.code), { classId: ref.id, teacherId: user.uid, className: c.name, teacherName: this.me.name || nameOf(user) });
          this.classes.push(Object.assign({ id: ref.id }, c)); this.tab_students(pane);
        } catch (e) { fail(e); }
      });
    });
  },

  /* ---------- Library (templates) ---------- */
  tab_library(pane) {
    let h = '<div class="cl-toolbar"><button class="tb-play" id="cl-newtpl">+ New homework</button>' +
      '<span class="cl-muted">Build homework once, assign it to anyone, any day.</span></div>';
    if (!this.templates.length) h += '<div class="cl-empty">Your library is empty. Make your first homework — pick a reading, then choose reading + quiz, read-aloud sentences and a word quiz.</div>';
    h += '<div class="cl-tpls">' + this.templates.map((t, i) => {
      const used = this.asg.filter((a) => a.templateId === t.id).length;
      return '<div class="cl-card cl-tpl"><div class="cl-tpl-n">' + (i + 1) + "</div><div class=\"cl-tpl-b\"><b>" + esc(t.title) + "</b>" +
        '<div class="cl-tpl-tasks">' + t.tasks.map((x) => TASK_ICON[x.type] + " " + esc(taskLabel(x))).join("<br>") + "</div>" +
        '<div class="cl-muted">' + (used ? "Assigned " + used + "×" : "Not assigned yet") + "</div></div>" +
        '<div class="cl-tpl-btn"><button class="tbtn" data-edit="' + t.id + '">Edit</button>' +
        '<button class="tbtn" data-dup="' + t.id + '">Copy</button>' +
        '<button class="tbtn cl-danger" data-deltpl="' + t.id + '">Delete</button></div></div>';
    }).join("") + "</div>";
    pane.innerHTML = h;
    $("#cl-newtpl", pane).addEventListener("click", () => this.editor(null));
    $$("[data-edit]", pane).forEach((b) => b.addEventListener("click", () => this.editor(this.templates.find((t) => t.id === b.getAttribute("data-edit")))));
    $$("[data-dup]", pane).forEach((b) => b.addEventListener("click", async () => {
      const t = this.templates.find((x) => x.id === b.getAttribute("data-dup"));
      const ref = doc(col("templates"));
      const c = Object.assign({}, t, { title: t.title + " (copy)", created: new Date().toISOString(), order: this.templates.length + 1 });
      delete c.id;
      return busy(b, "Copying…", async () => {
        try { await setDoc(ref, c); this.templates.push(Object.assign({ id: ref.id }, c)); this.tab_library(pane); } catch (e) { fail(e); }
      });
    }));
    $$("[data-deltpl]", pane).forEach((b) => b.addEventListener("click", async () => {
      const t = this.templates.find((x) => x.id === b.getAttribute("data-deltpl"));
      if (!confirm("Delete “" + t.title + "” from your library? Homework already assigned stays.")) return;
      return busy(b, "Deleting…", async () => {
        try { await deleteDoc(doc(db(), "templates", t.id)); this.templates = this.templates.filter((x) => x !== t); this.tab_library(pane); }
        catch (e) { fail(e); }
      });
    }));
  },
  async editor(tpl) {
    const pane = $("#cl-pane");
    const draft = tpl ? JSON.parse(JSON.stringify(tpl)) : { title: "Homework " + (this.templates.length + 1), note: "", tasks: [] };
    skeleton(pane, "editor");
    const cat = await catalog();
    pane.removeAttribute("aria-busy");
    const bySlug = {};
    cat.forEach((t) => { bySlug[t.s] = t; });
    let level = 0, q = "", pick = null;
    const self = this;
    function draw() {
      let h = '<a class="cl-back" href="#library" id="cl-ed-back">← Homework library</a>' +
        '<div class="cl-card cl-ed"><label class="cl-lbl">Title</label><input class="cl-in" id="cl-ed-title" value="' + esc(draft.title) + '">' +
        '<label class="cl-lbl">Note to students <span class="cl-muted">(optional)</span></label>' +
        '<textarea class="cl-in" id="cl-ed-note" rows="2" placeholder="e.g. Focus on the tones of 是 and 十">' + esc(draft.note) + "</textarea>" +
        '<label class="cl-lbl">Tasks</label><div class="cl-ed-tasks">' +
        (draft.tasks.length ? draft.tasks.map((t, i) => '<div class="cl-ed-task"><span>' + TASK_ICON[t.type] + " " + esc(taskLabel(t)) +
          (t.type === "speak" ? '<small>' + t.lines.map(esc).join(" / ") + "</small>" : "") +
          (t.type === "words" ? "<small>" + t.words.map((w) => esc(w.z)).join("、") + "</small>" : "") + "</span>" +
          '<span class="cl-ed-tb"><button class="tbtn" data-up="' + i + '"' + (i ? "" : " disabled") + ">↑</button>" +
          '<button class="tbtn" data-rm="' + i + '">✕</button></span></div>').join("")
          : '<p class="cl-muted">No tasks yet — add some from a reading below.</p>') + "</div>" +
        '<div class="cl-mbtns"><button class="tb-play" id="cl-ed-save">' + (tpl ? "Save changes" : "Save to library") + "</button>" +
        (tpl ? '<span class="cl-muted">Changes apply to homework you assign from now on.</span>' : "") + "</div></div>";
      h += '<div class="cl-card cl-pick"><h3>Add tasks from a reading</h3>';
      if (!pick) {
        h += '<div class="cl-toolbar"><input class="cl-in" id="cl-q" placeholder="Search readings (中文 or English)" value="' + esc(q) + '">' +
          '<div class="cl-lv">' + [0, 1, 2, 3, 4, 5, 6].map((l) => '<button class="lvl-chip' + (l === level ? " on" : "") + '" data-lv="' + l + '">' +
            (l ? "HSK " + l : "All") + "</button>").join("") + "</div></div>";
        h += '<div class="cl-res">' + resHtml() + "</div>";
      } else {
        const t = bySlug[pick];
        h += '<div class="cl-pickh"><button class="tbtn" id="cl-unpick">← Back</button><b>' + esc(t.z) + "</b> " + esc(t.e) +
          ' <a href="' + ROOT + "texts/" + t.s + '" target="_blank" rel="noopener">Open ↗</a></div>' +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-read" checked> 📖 <b>Read + quiz</b> <span class="cl-muted">(' + (t.q.length ? t.q.length + " questions" : "no quiz — student marks it read") + ")</span></label>" +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-speak" checked> 🎙️ <b>Read aloud</b> <span class="cl-muted">— pick sentences (scored + recorded)</span></label>' +
          '<div class="cl-optl" id="cl-o-sents">' + t.x.map((z, i) => '<label><input type="checkbox" value="' + i + '"' + (i < 3 ? " checked" : "") + "> " + esc(z) + "</label>").join("") + "</div>" +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-words" checked> 🃏 <b>Word quiz</b> <span class="cl-muted">— pick words</span></label>' +
          '<div class="cl-optl cl-optw" id="cl-o-words-l">' + t.v.map((w, i) => '<label><input type="checkbox" value="' + i + '" checked> ' + esc(w[0]) + " <i>" + esc(w[1]) + "</i></label>").join("") + "</div>" +
          '<button class="tb-play" id="cl-add">Add to homework</button>';
      }
      h += "</div>";
      pane.innerHTML = h;
      bind();
    }
    // Search results render on their own: typing only swaps the result list and never rebuilds the
    // input, which would break a Chinese IME mid-composition and mobile keyboards.
    function resHtml() {
      const ql = q.trim().toLowerCase();
      const res = cat.filter((t) => (!level || t.l === level) &&
        (!ql || t.z.indexOf(q.trim()) >= 0 || t.e.toLowerCase().indexOf(ql) >= 0 || t.s.indexOf(ql) >= 0)).slice(0, 40);
      return res.map((t) => '<button class="cl-resi" data-pick="' + t.s + '"><span class="cl-lvb l' + t.l + '">HSK ' + t.l + "</span>" +
        "<b>" + esc(t.z) + "</b> <span>" + esc(t.e) + "</span></button>").join("") +
        (res.length ? "" : '<p class="cl-muted">No readings match.</p>');
    }
    function bindPicks() {
      $$("[data-pick]").forEach((b) => b.addEventListener("click", () => { keep(); pick = b.getAttribute("data-pick"); draw(); }));
    }
    function keep() {
      draft.title = $("#cl-ed-title").value;
      draft.note = $("#cl-ed-note").value;
    }
    function bind() {
      $("#cl-ed-back").addEventListener("click", (e) => { e.preventDefault(); self.show("library"); });
      $$("[data-up]").forEach((b) => b.addEventListener("click", () => {
        keep(); const i = +b.getAttribute("data-up");
        [draft.tasks[i - 1], draft.tasks[i]] = [draft.tasks[i], draft.tasks[i - 1]]; draw();
      }));
      $$("[data-rm]").forEach((b) => b.addEventListener("click", () => { keep(); draft.tasks.splice(+b.getAttribute("data-rm"), 1); draw(); }));
      const qi = $("#cl-q");
      if (qi) {
        const refresh = () => { q = qi.value; const r = $(".cl-res"); if (r) { r.innerHTML = resHtml(); bindPicks(); } };
        let composing = false;
        qi.addEventListener("compositionstart", () => { composing = true; });
        qi.addEventListener("compositionend", () => { composing = false; refresh(); });
        qi.addEventListener("input", (e) => { if (!composing && !e.isComposing) refresh(); });
      }
      $$("[data-lv]").forEach((b) => b.addEventListener("click", () => { keep(); level = +b.getAttribute("data-lv"); draw(); }));
      bindPicks();
      const up = $("#cl-unpick");
      if (up) up.addEventListener("click", () => { keep(); pick = null; draw(); });
      const add = $("#cl-add");
      if (add) add.addEventListener("click", () => {
        keep();
        const t = bySlug[pick];
        const base = { slug: t.s, title_zh: t.z, title_en: t.e, level: t.l };
        if ($("#cl-o-read").checked) draft.tasks.push(Object.assign({ type: "read", quiz: t.q }, base));
        const sents = $$("#cl-o-sents input:checked").map((x) => +x.value);
        if ($("#cl-o-speak").checked && sents.length) draft.tasks.push(Object.assign({ type: "speak", sents, lines: sents.map((i) => t.x[i]) }, base));
        const ws = $$("#cl-o-words-l input:checked").map((x) => t.v[+x.value]).map((w) => ({ z: w[0], p: w[1], e: w[2] }));
        if ($("#cl-o-words").checked && ws.length) {
          // 干扰项:同级别其他课文的生词意思
          const others = shuffle([].concat.apply([], cat.filter((c) => c.l === t.l && c.s !== t.s).slice(0, 60).map((c) => c.v)))
            .map((w) => w[2]).filter((e) => ws.every((w) => w.e !== e)).slice(0, 12);
          draft.tasks.push(Object.assign({ type: "words", words: ws, pool: others }, base));
        }
        pick = null; draw();
        toast("Added ✓");
      });
      const saveBtn = $("#cl-ed-save");
      saveBtn.addEventListener("click", () => {
        keep();
        if (!draft.title.trim()) return toast("Give it a title", true);
        if (!draft.tasks.length) return toast("Add at least one task", true);
        const data = { teacherId: user.uid, title: draft.title.trim(), note: draft.note.trim(), tasks: draft.tasks,
          updated: new Date().toISOString(), created: draft.created || new Date().toISOString(), order: draft.order || self.templates.length + 1 };
        return busy(saveBtn, "Saving…", async () => {
          try {
            if (tpl) {
              await setDoc(doc(db(), "templates", tpl.id), data);
              Object.assign(tpl, data);
            } else {
              const ref = doc(col("templates"));
              await setDoc(ref, data);
              self.templates.push(Object.assign({ id: ref.id }, data));
            }
            toast("Saved ✓"); self.show("library");
          } catch (e) { fail(e); }
        });
      });
    }
    draw();
  },

  /* ---------- Assign (schedule) ---------- */
  tab_assign(pane) {
    const S = this.sched = this.sched || { tpls: [], studs: [], start: today(), spread: "daily", due: "1" };
    if (!this.templates.length || !this.students.length) {
      pane.innerHTML = '<div class="cl-empty">' + (!this.templates.length ? 'First make some homework in your <a href="#library" data-tab-go="library">Homework library</a>.' :
        'No students yet — share your invite link from the <a href="#students" data-tab-go="students">Students</a> tab.') + "</div>";
      $$("[data-tab-go]", pane).forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); this.show(b.getAttribute("data-tab-go")); }));
      return;
    }
    const plan = this.plan();
    let h = '<div class="cl-steps">';
    h += '<section class="cl-card"><h3><span class="cl-sn">1</span> Pick homework <span class="cl-muted">(in order)</span></h3><div class="cl-pl">' +
      this.templates.map((t) => {
        const k = S.tpls.indexOf(t.id);
        return '<button class="cl-pli' + (k >= 0 ? " on" : "") + '" data-t="' + t.id + '"><span class="cl-ord">' + (k >= 0 ? k + 1 : "") + "</span>" + esc(t.title) +
          '<small>' + t.tasks.map((x) => TASK_ICON[x.type]).join("") + "</small></button>";
      }).join("") + "</div></section>";
    h += '<section class="cl-card"><h3><span class="cl-sn">2</span> Pick students</h3>';
    this.classes.forEach((c) => {
      const studs = this.students.filter((s) => s.classId === c.id);
      if (!studs.length) return;
      h += '<div class="cl-mk">' + esc(c.name) + ' · <button class="cl-linkbtn" data-all="' + c.id + '">select all</button></div><div class="cl-pl">' +
        studs.map((s) => '<button class="cl-pli' + (S.studs.indexOf(s.id) >= 0 ? " on" : "") + '" data-s="' + s.id + '">' + esc(s.name) + "</button>").join("") + "</div>";
    });
    h += "</section>";
    h += '<section class="cl-card"><h3><span class="cl-sn">3</span> When</h3><div class="cl-when">' +
      '<label class="cl-inl">Start <input type="date" class="cl-in" id="cl-start" value="' + S.start + '"></label>' +
      '<label class="cl-inl">Spread <select class="cl-in" id="cl-spread">' +
      [["same", "All on the start day"], ["daily", "One per day"], ["weekdays", "One per weekday (skip Sat & Sun)"]]
        .map(([v, l]) => '<option value="' + v + '"' + (S.spread === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>" +
      '<label class="cl-inl">Due <select class="cl-in" id="cl-due">' +
      [["0", "Same day"], ["1", "Next day"], ["3", "In 3 days"], ["7", "In a week"], ["", "No due date"]]
        .map(([v, l]) => '<option value="' + v + '"' + (S.due === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label></div></section>";
    h += '<section class="cl-card"><h3><span class="cl-sn">4</span> Check & assign</h3>';
    if (plan.length) {
      h += '<div class="cl-plan">' + plan.slice(0, 60).map((p) => '<div class="cl-planr"><span class="cl-date">' + nice(p.date, true) + "</span>" +
        "<b>" + esc(p.tpl.title) + "</b><span>→ " + esc(p.stud.name) + "</span>" +
        (p.dup ? '<span class="cl-warn" title="Already assigned to this student">already assigned</span>' : "") + "</div>").join("") +
        (plan.length > 60 ? '<div class="cl-muted">…and ' + (plan.length - 60) + " more</div>" : "") + "</div>" +
        '<button class="tb-play" id="cl-go">Assign ' + plan.length + " homework</button>";
    } else h += '<p class="cl-muted">Pick at least one homework and one student.</p>';
    h += "</section></div>";
    pane.innerHTML = h;
    const redraw = () => this.tab_assign(pane);
    $$("[data-t]", pane).forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-t"), k = S.tpls.indexOf(id);
      if (k >= 0) S.tpls.splice(k, 1); else S.tpls.push(id);
      redraw();
    }));
    $$("[data-s]", pane).forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-s"), k = S.studs.indexOf(id);
      if (k >= 0) S.studs.splice(k, 1); else S.studs.push(id);
      redraw();
    }));
    $$("[data-all]", pane).forEach((b) => b.addEventListener("click", () => {
      const ids = this.students.filter((s) => s.classId === b.getAttribute("data-all")).map((s) => s.id);
      const all = ids.every((id) => S.studs.indexOf(id) >= 0);
      S.studs = all ? S.studs.filter((id) => ids.indexOf(id) < 0) : Array.from(new Set(S.studs.concat(ids)));
      redraw();
    }));
    $("#cl-start", pane).addEventListener("change", (e) => { S.start = e.target.value || today(); redraw(); });
    $("#cl-spread", pane).addEventListener("change", (e) => { S.spread = e.target.value; redraw(); });
    $("#cl-due", pane).addEventListener("change", (e) => { S.due = e.target.value; redraw(); });
    const go = $("#cl-go", pane);
    if (go) go.addEventListener("click", () => busy(go, "Assigning " + plan.length + "…", async () => {
      try {
        const now = new Date().toISOString();
        for (let i = 0; i < plan.length; i += 400) {
          const b = writeBatch(db());
          plan.slice(i, i + 400).forEach((p) => {
            const ref = doc(col("assignments"));
            const a = { teacherId: user.uid, studentId: p.stud.studentId, classId: p.stud.classId, templateId: p.tpl.id,
              title: p.tpl.title, note: p.tpl.note || "", tasks: p.tpl.tasks, date: p.date,
              due: S.due === "" ? null : addDays(p.date, +S.due), created: now, feedback: "" };
            b.set(ref, a);
            this.asg.push(Object.assign({ id: ref.id }, a));
          });
          await b.commit();
        }
        toast("Assigned " + plan.length + " ✓");
        S.tpls = []; S.studs = [];
        this.show("progress");
      } catch (e) { fail(e); }
    }));
  },
  plan() {
    const S = this.sched;
    const tpls = S.tpls.map((id) => this.templates.find((t) => t.id === id)).filter(Boolean);
    const studs = S.studs.map((id) => this.students.find((s) => s.id === id)).filter(Boolean);
    const dates = [];
    let d = S.start || today();
    tpls.forEach((t, i) => {
      if (S.spread === "same") { dates.push(S.start); return; }
      if (i > 0) d = addDays(d, 1);
      if (S.spread === "weekdays") while ([0, 6].indexOf(parseDay(d).getDay()) >= 0) d = addDays(d, 1);
      dates.push(d);
    });
    const out = [];
    tpls.forEach((tpl, i) => studs.forEach((stud) => out.push({ tpl, stud, date: dates[i],
      dup: this.asg.some((a) => a.templateId === tpl.id && a.studentId === stud.studentId) })));
    return out.sort((x, y) => x.date.localeCompare(y.date));
  }
};
