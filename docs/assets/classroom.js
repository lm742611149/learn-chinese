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
/* Icons: Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Contributors.
 * Paths copied from lucide-static@1.73.0 (only the ones used here); no runtime icon library. */
const ICONS = {
  "alarm-clock": '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/><path d="M6.38 18.7 4 21"/><path d="M17.64 18.67 20 21"/>',
  "arrow-down": '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  "book-a": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
  "book-open": '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
  "calendar-check": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="m9 15 2 2 4-4"/>',
  "calendar-plus": '<path d="M16 18h6"/><path d="M16 2v3"/><path d="M19 15v6"/><path d="M21 11.5V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h8.3"/><path d="M3 9h18"/><path d="M8 2v3"/>',
  "calendar": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>',
  "chart-column": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  "check": '<path d="M20 6 9 17l-5-5"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  "circle-alert": '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
  "clock": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  "external-link": '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  "flame": '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  "library": '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  "link": '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  "message-square": '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  "mic": '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  "play": '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "refresh-cw": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  "search": '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  "target": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  "trash-2": '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  "user-minus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="22" x2="16" y1="11" y2="11"/>',
  "user-plus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  "volume-2": '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
  "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
};
function ic(name, cls) {
  return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || "") + "</svg>";
}
/** Shoelace (loaded on /teacher only) — true once that custom element is registered. */
const hasSL = (tag) => !!(window.customElements && customElements.get(tag));
/** Tooltip around an icon-only button (sl-tooltip on /teacher; plain title attribute otherwise). */
function tip(text, btnHtml) {
  return hasSL("sl-tooltip") ? '<sl-tooltip content="' + esc(text) + '" hoist>' + btnHtml + "</sl-tooltip>"
    : btnHtml.replace("<button ", '<button title="' + esc(text) + '" ');
}
function iconBtn(icon, label, attrs, extra) {
  return tip(label, '<button class="cl-btn cl-btn--ghost cl-ibtn' + (extra ? " " + extra : "") + '" aria-label="' + esc(label) + '" ' + attrs + ">" + ic(icon) + "</button>");
}
/** Empty state: icon, title, one line of help, optional action. */
function blank(icon, title, text, action) {
  return '<div class="cl-blank"><span class="cl-blank-i">' + ic(icon) + "</span><b>" + title + "</b>" +
    (text ? "<p>" + text + "</p>" : "") + (action || "") + "</div>";
}
/** Teacher metric tile: label + icon on top, big number, one line of context. tone = ok | warn | bad | "" */
function tTile(icon, label, value, sub, tone) {
  return '<div class="cl-tile' + (tone ? " tone-" + tone : "") + '"><div class="cl-tile-top"><span class="cl-tile-l">' + label + "</span>" +
    '<span class="cl-tile-i">' + ic(icon) + '</span></div><b class="cl-tile-v">' + value + "</b>" +
    '<span class="cl-tile-s">' + sub + "</span></div>";
}
/** A metric tile: icon, big value, label. tone = ok | warn | bad | "" */
function statTile(icon, value, label, tone) {
  return '<div class="cl-stat' + (tone ? " tone-" + tone : "") + '"><span class="cl-stat-i">' + icon + "</span>" +
    "<div><b>" + value + "</b><span>" + label + "</span></div></div>";
}
/** Initial-letter avatar, colour picked from the name so each student keeps theirs. */
function avatar(name, cls) {
  const n = (name || "?").trim();
  let h = 0;
  for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360;
  return '<span class="cl-ava' + (cls ? " " + cls : "") + '" style="--h:' + h + '" aria-hidden="true">' + esc(n.charAt(0).toUpperCase()) + "</span>";
}
function nameOf(u) { return (u.displayName || (u.email || "Student").split("@")[0]).trim(); }
function toast(msg, bad) {
  if (hasSL("sl-alert")) {
    // /teacher: Shoelace toast stack (stacks, closable, pauses on hover)
    const a = Object.assign(document.createElement("sl-alert"), { variant: bad ? "danger" : "success", closable: true, duration: bad ? 7000 : 3000 });
    a.className = "cl-alert";
    a.innerHTML = '<span slot="icon">' + ic(bad ? "circle-alert" : "circle-check") + "</span>";
    a.append(String(msg).replace(/\s*✓$/, ""));
    document.body.appendChild(a);
    return a.toast();
  }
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
  const spin = hasSL("sl-spinner") ? '<sl-spinner class="cl-slspin" aria-hidden="true"></sl-spinner>' : '<span class="cl-spin" aria-hidden="true"></span>';
  btn.innerHTML = spin + (btn.classList.contains("cl-ibtn") ? "" : label ? esc(label) : html);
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
/* teacher: tabs, four metric tiles, then the students panel (name · homework chips · streak/done/avg) */
function skTiles() {
  return '<div class="cl-tiles">' + Array.from({ length: 4 }, () => '<div class="cl-tile sk-tile"><div class="cl-tile-top">' + skLn("84px", 10) +
    '<span class="sk sk-ic"></span></div>' + skLn("58px", 28) + skLn("64%", 10) + "</div>").join("") + "</div>";
}
function skStudents(n) {
  return '<div class="cl-panel sk-panel"><div class="cl-panel-h">' + skLn("150px", 20) + skLn("240px", 10) + "</div>" +
    Array.from({ length: n }, (_, i) => '<div class="cl-srow sk-srow"><div class="cl-sid"><span class="sk sk-ava"></span><div class="sk-grow">' +
      skLn(40 + (i * 17) % 30 + "%", 13) + skLn(58 + (i * 11) % 24 + "%", 10) + '</div></div><div class="cl-chips">' +
      '<span class="sk sk-chip"></span>'.repeat(3 - (i % 2)) + '</div><div class="sk-meta">' + skLn("100%", 12) + "</div></div>").join("") + "</div>";
}
const SK = {
  teacher: () => '<div class="sk-tabs">' + [92, 74, 76, 90].map((w) => skLn(w + "px", 16)).join("") + "</div>" + skTiles() + skStudents(5),
  student: () => '<div class="sk-hi">' + skLn("190px", 22) + "</div>" + skStats(3) + '<div class="sk-grid">' +
    Array.from({ length: 3 }, () => '<div class="cl-card sk-cardh">' + skLn("72%", 16) + skLn("48%", 10) + skLn("60%", 10) +
      '<span class="sk sk-btn" style="display:block"></span></div>').join("") + "</div>",
  detail: () => '<div class="sk-hi">' + skLn("120px", 12) + skLn("260px", 24) + "</div>" + skRows(3),
  editor: () => skLn("130px", 12) + '<div class="cl-edwrap"><div class="cl-panel cl-pad">' + skLn("180px", 22) + skLn("60px", 10) +
    skLn("100%", 38) + skLn("140px", 10) + skLn("100%", 62) + skLn("60px", 10) + skLn("100%", 52) + skLn("100%", 52) + "</div>" +
    '<div class="cl-panel cl-pad">' + skLn("200px", 18) + skLn("100%", 38) + skLn("80%", 28) +
    Array.from({ length: 6 }, (_, i) => skLn(60 + (i * 13) % 35 + "%", 14)).join("") + "</div></div>",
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
const TASK_IC = { read: "book-open", speak: "mic", words: "book-a" };
const ST_ORDER = [["done", "Done"], ["part", "In progress"], ["todo", "Not started"], ["late", "Overdue"], ["future", "Upcoming"]];
const SL_TAGS = ["sl-dialog", "sl-tooltip", "sl-alert", "sl-input", "sl-select", "sl-option", "sl-switch", "sl-spinner"];
/* Form controls: Shoelace when it loaded, plain inputs otherwise (CDN blocked) — same ids, same values. */
function dateIn(id, value, label) {
  if (hasSL("sl-input")) return '<sl-input type="date" size="small" id="' + id + '" value="' + esc(value) + '"' + (label ? ' label="' + esc(label) + '"' : "") + "></sl-input>";
  return '<label class="cl-field">' + (label ? "<span>" + esc(label) + "</span>" : "") + '<input type="date" class="cl-in" id="' + id + '" value="' + esc(value) + '"></label>';
}
function selectIn(id, value, opts, label) {
  if (hasSL("sl-select")) return '<sl-select size="small" id="' + id + '" value="' + esc(value) + '"' + (label ? ' label="' + esc(label) + '"' : "") + ">" +
    opts.map(([v, l]) => '<sl-option value="' + esc(v) + '">' + esc(l) + "</sl-option>").join("") + "</sl-select>";
  return '<label class="cl-field">' + (label ? "<span>" + esc(label) + "</span>" : "") + '<select class="cl-in" id="' + id + '">' +
    opts.map(([v, l]) => '<option value="' + esc(v) + '"' + (v === value ? " selected" : "") + ">" + esc(l) + "</option>").join("") + "</select></label>";
}
function switchIn(id, on, label) {
  if (hasSL("sl-switch")) return '<sl-switch size="small" id="' + id + '"' + (on ? " checked" : "") + ">" + esc(label) + "</sl-switch>";
  return '<label class="cl-chk"><input type="checkbox" id="' + id + '"' + (on ? " checked" : "") + "> " + esc(label) + "</label>";
}
const onChange = (el, fn) => { el.addEventListener(el.tagName.startsWith("SL-") ? "sl-change" : "change", fn); };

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
      // Shoelace is imported in <head> alongside Firebase; give it a moment so the first paint already uses it
      await Promise.race([Promise.all(SL_TAGS.map((t) => customElements.whenDefined(t))), new Promise((r) => setTimeout(r, 2500))]);
      await this.load();
    } catch (e) { fail(e); root.innerHTML = '<p class="cl-empty">Couldn\'t load. Please refresh.</p>'; return; }
    finally { root.removeAttribute("aria-busy"); }
    const tabs = [["progress", "chart-column", "Progress"], ["assign", "calendar-plus", "Assign"], ["library", "library", "Library"], ["students", "users", "Students"]];
    root.innerHTML = '<nav class="cl-tabs" id="cl-tabs" aria-label="Teacher dashboard">' +
      tabs.map(([k, i, l]) => '<button data-tab="' + k + '">' + ic(i) + "<span>" + l + "</span>" +
        (k === "library" || k === "students" ? '<span class="cl-count" data-count="' + k + '"></span>' : "") + "</button>").join("") + "</nav>" +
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
    $$("#cl-tabs button").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    const cnt = { library: this.templates.length, students: this.students.length };
    $$("[data-count]").forEach((el) => { const n = cnt[el.getAttribute("data-count")]; el.textContent = n || ""; el.hidden = !n; });
    const pane = $("#cl-pane");
    this["tab_" + tab](pane);
  },
  studentName(sid) { const s = this.students.find((x) => x.studentId === sid); return s ? s.name : "(left the class)"; },
  className(cid) { const c = this.classes.find((x) => x.id === cid); return c ? c.name : ""; },
  bindTabLinks(pane) {
    $$("[data-tab-go]", pane).forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); this.show(b.getAttribute("data-tab-go")); }));
  },

  /* ---------- Progress ---------- */
  tab_progress(pane) {
    const cf = this.filterClass || "";
    const studs = this.students.filter((s) => !cf || s.classId === cf);
    const mineAll = (sid) => this.asg.filter((a) => a.studentId === sid);
    const t = today();
    const inClass = this.asg.filter((a) => studs.some((s) => s.studentId === a.studentId));
    const todays = inClass.filter((a) => a.date === t);
    const todayDone = todays.filter((a) => status(a, this.subs[a.id]).st === "done").length;
    const late = inClass.filter((a) => status(a, this.subs[a.id]).st === "late").length;
    const allScores = inClass.map((a) => status(a, this.subs[a.id])).filter((x) => x.st === "done" && x.score != null).map((x) => x.score);
    const classAvg = allScores.length ? Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length) : null;
    const avgTone = classAvg == null ? "" : { good: "ok", ok: "warn", bad: "bad" }[scoreCls(classAvg)];
    const nCls = cf ? 1 : this.classes.length;
    let h = '<div class="cl-tiles">' +
      tTile("calendar-check", "Done today", todayDone + "<small>/" + todays.length + "</small>",
        !todays.length ? "Nothing due today" : todayDone === todays.length ? "All finished" : (todays.length - todayDone) + " still to go",
        todays.length && todayDone === todays.length ? "ok" : "") +
      tTile("alarm-clock", "Overdue", late, late ? "Past their due date" : "Everyone’s on time", late ? "bad" : "") +
      tTile("target", "Average score", classAvg != null ? classAvg + "<small>%</small>" : "—",
        allScores.length ? "Across " + allScores.length + " finished" : "No finished homework yet", avgTone) +
      tTile("users", "Students", studs.length, nCls === 1 ? esc(cf ? this.className(cf) : this.classes[0].name) : "In " + nCls + " classes", "") + "</div>";
    h += '<section class="cl-panel"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Students <span class="zh">学生</span></h2>' +
      '<div class="cl-legend">' + ST_ORDER.map(([k, l]) => '<span class="cl-lg st-' + k + '"><i></i>' + l + "</span>").join("") + "</div></div>" +
      '<div class="cl-panel-tools">' + this.classSelect(cf) + switchIn("cl-fut", this.showFuture, "Show upcoming") + "</div></header>";
    if (!studs.length) {
      h += blank("user-plus", "No students yet", "Send your invite link — students show up here as soon as they join.",
        '<a class="cl-btn" href="#students" data-tab-go="students">' + ic("link") + "Get the invite link</a>");
    } else {
      h += '<div class="cl-shdr" aria-hidden="true"><span>Student</span><span>Homework, newest first</span>' +
        '<span class="cl-smeta"><span>Streak</span><span>Done</span><span>Avg</span></span></div>';
      studs.forEach((s) => {
        const all = mineAll(s.studentId);
        const mine = all.filter((a) => this.showFuture || a.date <= t)
          .sort((x, y) => y.date.localeCompare(x.date) || (x.title || "").localeCompare(y.title || ""));
        const sts = all.map((a) => status(a, this.subs[a.id]));
        const scs = sts.filter((x) => x.st === "done" && x.score != null).map((x) => x.score);
        const avg = scs.length ? Math.round(scs.reduce((a, b) => a + b, 0) / scs.length) : null;
        const nDone = sts.filter((x) => x.st === "done").length;
        const nDue = all.filter((a) => a.date <= t).length;
        const streak = hwStreak(all, this.subs);
        h += '<div class="cl-srow"><div class="cl-sid">' + avatar(s.name) +
          '<div class="cl-sname"><b>' + esc(s.name) + "</b><span>" + (s.email ? esc(s.email) : "") + "</span></div></div>" +
          '<div class="cl-chips">' + (mine.length ? mine.slice(0, 40).map((a) => {
            const st = status(a, this.subs[a.id]);
            const v = st.st === "done" ? (st.score != null ? st.score + "%" : ic("check")) : st.st === "future" ? "—" : st.pct + "%";
            return '<button class="cl-chip st-' + st.st + '" data-a="' + a.id + '" title="' + esc(a.title + " · " + ST_LABEL[st.st]) + '">' +
              '<span class="cl-chip-d">' + nice(a.date) + '</span><span class="cl-chip-v">' + v + "</span></button>";
          }).join("") : '<span class="cl-muted">No homework yet</span>') + "</div>" +
          '<div class="cl-smeta">' +
          '<span class="cl-m cl-m-streak' + (streak ? " on" : "") + '" title="Homework streak: days in a row with everything done">' + ic("flame") + "<b>" + streak + "</b></span>" +
          '<span class="cl-m cl-m-done" title="Finished / assigned so far"><span><b>' + nDone + "</b>/" + nDue + "</span>" +
          '<i class="cl-mbar"><i style="width:' + (nDue ? Math.round(nDone * 100 / nDue) : 0) + '%"></i></i></span>' +
          '<span class="cl-m cl-m-avg" title="Average score">' + (avg != null ? '<span class="cl-score sc-' + scoreCls(avg) + '">' + avg + "%</span>" : '<span class="cl-dash">—</span>') + "</span>" +
          "</div></div>";
      });
    }
    h += "</section>";
    pane.innerHTML = h;
    this.bindClassSelect(pane, () => this.tab_progress(pane));
    const fut = $("#cl-fut", pane);
    onChange(fut, () => { this.showFuture = fut.checked; this.tab_progress(pane); });
    $$("[data-a]", pane).forEach((b) => b.addEventListener("click", () => this.detail(b.getAttribute("data-a"))));
    this.bindTabLinks(pane);
  },
  classSelect(cur) {
    if (this.classes.length < 2) return "";
    return selectIn("cl-cls", cur || "all", [["all", "All classes"]].concat(this.classes.map((c) => [c.id, c.name])));
  },
  bindClassSelect(pane, redraw) {
    const s = $("#cl-cls", pane);
    if (s) onChange(s, () => { this.filterClass = s.value === "all" ? "" : s.value; redraw(); });
  },

  /* ---------- assignment detail (dialog) ---------- */
  detail(aid) {
    const a = this.asg.find((x) => x.id === aid);
    const sub = this.subs[aid] || { tasks: {} };
    const st = status(a, sub);
    const label = '<span class="cl-dlg-k">' + avatar(this.studentName(a.studentId), "sm") + esc(this.studentName(a.studentId)) +
      '<span class="cl-dot"></span>' + nice(a.date, true) + (a.due ? '<span class="cl-dot"></span>due ' + nice(a.due) : "") + "</span>" +
      '<span class="cl-dlg-t">' + esc(a.title) + "</span>";
    let h = '<div class="cl-dsum"><span class="cl-badge st-' + st.st + '">' + ST_LABEL[st.st] + "</span>" +
      '<span class="cl-dsum-i"><span><b>' + st.nDone + "</b>/" + st.n + " tasks</span></span>" +
      (st.score != null ? '<span class="cl-dsum-i">Score <span class="cl-score sc-' + scoreCls(st.score) + '">' + st.score + "%</span></span>" : "") +
      (sub.completedAt ? '<span class="cl-dsum-i cl-muted">' + ic("clock") + "Finished " + nice(sub.completedAt.slice(0, 10)) + " " + sub.completedAt.slice(11, 16) + " UTC</span>" : "") + "</div>";
    a.tasks.forEach((t, i) => {
      const r = (sub.tasks || {})[i];
      const sc = taskScore(t, r);
      const ok = taskDone(t, r);
      const nRec = t.type === "speak" ? t.sents.filter((j) => r && r.items && r.items[j]).length : 0;
      h += '<section class="cl-dtask"><div class="cl-dtask-h"><span class="cl-ti' + (ok ? " ok" : "") + '">' + ic(ok ? "check" : TASK_IC[t.type]) + "</span>" +
        "<b>" + esc(taskLabel(t)) + "</b>" +
        (t.type === "speak" && nRec < t.sents.length ? '<span class="cl-muted">' + nRec + "/" + t.sents.length + " recorded</span>" : "") +
        (sc != null ? '<span class="cl-score sc-' + scoreCls(sc) + '">' + sc + "%</span>" : '<span class="cl-badge st-todo">Not done</span>') + "</div>";
      if (t.type === "read" && r && t.quiz && r.picks) {
        h += '<ol class="cl-qa">' + t.quiz.map((q, qi) => {
          const p = r.picks[qi], ok2 = p === q.c;
          return '<li class="' + (ok2 ? "ok" : "bad") + '"><span class="cl-qa-q">' + esc(q.q) + '</span><span class="cl-qa-a">' + ic(ok2 ? "check" : "x") +
            esc(q.a[p] != null ? q.a[p] : "—") + (ok2 ? "" : " <i>· answer: " + esc(q.a[q.c]) + "</i>") + "</span></li>";
        }).join("") + "</ol>";
      }
      if (t.type === "words" && r) {
        h += '<p class="cl-dline">' + r.correct + " / " + r.total + " correct" + (r.tries > 1 ? " · " + r.tries + " tries" : "") +
          (r.wrong && r.wrong.length ? " · missed <b>" + r.wrong.map(esc).join("、") + "</b>" : "") + "</p>";
      }
      if (t.type === "speak") {
        h += '<div class="cl-sents">' + t.sents.map((si, k) => {
          const it = r && r.items && r.items[si];
          const bad = it && it.bad && it.bad.length ? '<div class="cl-bad">' + it.bad.map((b) =>
            '<span title="' + esc(b.kind) + '">' + esc(b.zh) + " <i>" + esc(b.py) + "</i></span>").join("") + "</div>" : "";
          return '<div class="cl-sent"><div class="cl-sent-t">' + esc(t.lines[k] || "") + "</div>" +
            '<div class="cl-sent-a"><button class="cl-play" data-ref="' + esc(t.slug + "/" + si) + '">' + ic("volume-2") + "Model</button>" +
            (it && it.rec ? '<button class="cl-play cl-play-s" data-rec="' + esc(it.rec) + '">' + ic("play") + "Student</button>" : "") +
            (it ? '<span class="cl-score sc-' + scoreCls(it.score) + '">' + it.score + "</span>" +
              '<span class="cl-muted">tones ' + (it.tone != null ? it.tone : "–") + " · sounds " + (it.phone != null ? it.phone : "–") +
              (it.tries > 1 ? " · " + it.tries + " tries" : "") + "</span>" : '<span class="cl-muted">Not recorded</span>') +
            "</div>" + bad + "</div>";
        }).join("") + "</div>";
      }
      h += "</section>";
    });
    h += '<div class="cl-fbbox"><label class="cl-lbl" for="cl-fb">' + ic("message-square") + "Comment for the student</label>" +
      '<textarea class="cl-in" id="cl-fb" rows="3" placeholder="Great tones today! Watch out for 是 (shì)…">' + esc(a.feedback || "") + "</textarea>" +
      '<div class="cl-fbbtn"><span class="cl-muted">The student sees this on their homework.</span>' +
      '<button class="cl-btn cl-btn--primary" id="cl-fb-save">Save comment</button></div></div>';
    const foot = '<div class="cl-dlg-f">' + dateIn("cl-date", a.date, "") + '<span class="cl-muted cl-dlg-fh">Move to another day</span>' +
      '<button class="cl-btn cl-btn--ghost cl-btn--danger" id="cl-del">' + ic("trash-2") + 'Delete<span class="cl-hide-sm">&nbsp;homework</span></button></div>';
    const m = this.modal(label, h, foot);
    $$("[data-ref]", m).forEach((b) => b.addEventListener("click", () => playUrl(ROOT + "audio/" + b.getAttribute("data-ref") + ".mp3")));
    $$("[data-rec]", m).forEach((b) => b.addEventListener("click", () => playRec(b.getAttribute("data-rec"), b)));
    const fbBtn = $("#cl-fb-save", m);
    fbBtn.addEventListener("click", () => busy(fbBtn, "Saving…", async () => {
      try {
        const fb = $("#cl-fb", m).value.trim();
        await updateDoc(doc(db(), "assignments", aid), { feedback: fb, feedbackAt: new Date().toISOString() });
        a.feedback = fb; toast("Comment saved");
      } catch (e) { fail(e); }
    }));
    const dateEl = $("#cl-date", m);
    onChange(dateEl, async () => {
      const el = dateEl;
      if (!el.value || el.value === a.date) return;
      el.disabled = true; el.classList.add("is-busy");
      try {
        await updateDoc(doc(db(), "assignments", aid), { date: el.value });
        a.date = el.value; toast("Moved to " + nice(a.date, true)); this.show(this.tab);
      } catch (err) { fail(err); }
      finally { el.disabled = false; el.classList.remove("is-busy"); }
    });
    const delBtn = $("#cl-del", m);
    delBtn.addEventListener("click", async () => {
      if (!(await this.confirmDlg({ title: "Delete this homework?", danger: true, ok: "Delete",
        body: "“" + esc(a.title) + "” for " + esc(this.studentName(a.studentId)) + " is removed, and so are their results for it." }))) return;
      return busy(delBtn, "Deleting…", async () => {
        try {
          const b = writeBatch(db());
          b.delete(doc(db(), "assignments", aid));
          if (this.subs[aid]) b.delete(doc(db(), "submissions", aid));
          await b.commit();
          this.asg = this.asg.filter((x) => x.id !== aid);
          m.close(); toast("Deleted"); this.show(this.tab);
        } catch (e) { fail(e); }
      });
    });
  },
  /** Dialog: Shoelace sl-dialog (focus trap, Esc, overlay click); a plain overlay if Shoelace didn't load. */
  modal(labelHtml, bodyHtml, footHtml) {
    if (hasSL("sl-dialog")) {
      const d = document.createElement("sl-dialog");
      d.className = "cl-dialog";
      d.innerHTML = '<div slot="label" class="cl-dlg-h">' + labelHtml + "</div>" + bodyHtml + '<div slot="footer">' + footHtml + "</div>";
      document.body.appendChild(d);
      // nested Shoelace parts (tooltip, select, input) fire their own sl-after-hide — only remove on the dialog's
      d.addEventListener("sl-after-hide", (e) => { if (e.target === d) d.remove(); });
      d.close = () => d.hide();
      requestAnimationFrame(() => d.show());
      return d;
    }
    const m = document.createElement("div");
    m.className = "cl-modal";
    m.innerHTML = '<div class="cl-mbox" role="dialog" aria-modal="true"><div class="cl-mhead"><div class="cl-dlg-h">' + labelHtml + "</div>" +
      '<button class="cl-btn cl-btn--ghost cl-ibtn" data-close aria-label="Close">' + ic("x") + "</button></div>" +
      '<div class="cl-mbody">' + bodyHtml + '</div><div class="cl-mfoot">' + footHtml + "</div></div>";
    document.body.appendChild(m);
    const onKey = (e) => { if (e.key === "Escape") m.close(); };
    m.close = () => { m.remove(); document.removeEventListener("keydown", onKey); };
    document.addEventListener("keydown", onKey);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.close(); });
    return m;
  },
  /** In-page replacement for confirm(): resolves true / false. danger = red button + warning icon. */
  confirmDlg({ title, body, ok = "OK", danger = false, icon }) {
    return this.smallDlg({ title, body, ok, danger, icon: icon || (danger ? "trash-2" : "info") });
  },
  /** In-page replacement for prompt(): resolves the trimmed text, or null if cancelled / left empty.
   *  readonly = show a value to copy (selected on open), with a Copy button. */
  promptDlg({ title, label, value = "", ok = "Save", hint, maxlength = 80, readonly = false, icon = "pencil" }) {
    const field = '<label class="cl-ask-l" for="cl-ask-in">' + esc(label || "") + "</label>" +
      '<input class="cl-in cl-ask-in" id="cl-ask-in" autocomplete="off" maxlength="' + maxlength + '" value="' + esc(value) + '"' +
      (readonly ? " readonly" : "") + ">" + (hint ? '<p class="cl-ask-hint">' + esc(hint) + "</p>" : "");
    return this.smallDlg({ title, body: field, ok, icon, input: true, readonly });
  },
  smallDlg({ title, body, ok, danger, icon, input, readonly }) {
    return new Promise((resolve) => {
      let done = false;
      const head = '<div class="cl-ask-h"><span class="cl-ask-ic' + (danger ? " is-danger" : "") + '">' + ic(icon) + "</span>" +
        '<span class="cl-dlg-t">' + esc(title) + "</span></div>";
      const foot = '<div class="cl-ask-f"><button class="cl-btn cl-btn--ghost" data-ask="no">Cancel</button>' +
        '<button class="cl-btn ' + (danger ? "cl-btn--danger-solid" : "cl-btn--primary") + '" data-ask="ok">' + esc(ok) + "</button></div>";
      const m = this.modal(head, '<div class="cl-ask-b">' + (input ? body : "<p>" + body + "</p>") + "</div>", foot);
      m.classList.add("cl-dialog--sm");
      const inp = $("#cl-ask-in", m);
      const finish = (v) => {
        if (done) return; done = true;
        resolve(v); m.close();
      };
      const value = () => {
        if (!input) return true;
        const v = inp.value.trim();
        return v ? v : null;
      };
      $('[data-ask="ok"]', m).addEventListener("click", async () => {
        if (readonly) {
          try { await navigator.clipboard.writeText(inp.value); toast("Link copied ✓"); } catch (e) { inp.select(); document.execCommand("copy"); }
          return finish(inp.value);
        }
        finish(value());
      });
      $('[data-ask="no"]', m).addEventListener("click", () => finish(input ? null : false));
      if (inp) inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $('[data-ask="ok"]', m).click(); } });
      // Esc / overlay / ✕ closes = cancel
      m.addEventListener("sl-after-hide", (e) => { if (e.target === m && !done) { done = true; resolve(input ? null : false); } });
      const origClose = m.close;
      m.close = () => { if (!done) { done = true; resolve(input ? null : false); } origClose(); };
      const focus = () => { if (inp) { inp.focus(); inp.select(); } else $('[data-ask="ok"]', m).focus(); };
      m.addEventListener("sl-after-show", focus, { once: true });
      if (!m.tagName.toLowerCase().startsWith("sl-")) setTimeout(focus, 30);
    });
  },

  /* ---------- Students ---------- */
  tab_students(pane) {
    let h = "";
    this.classes.forEach((c) => {
      const code = c.code;
      const link = location.origin + "/homework?join=" + code;
      const studs = this.students.filter((s) => s.classId === c.id);
      h += '<section class="cl-panel cl-class"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">' + esc(c.name) + "</h2>" +
        '<span class="cl-sub">' + studs.length + " student" + (studs.length === 1 ? "" : "s") + "</span></div>" +
        '<div class="cl-panel-tools"><button class="cl-btn cl-btn--sm" data-rename="' + c.id + '">' + ic("pencil") + "Rename</button></div></header>" +
        '<div class="cl-invite"><div class="cl-invite-h"><span class="cl-ti">' + ic("link") + "</span><div><b>Invite link</b>" +
        "<span>Send it to your students — they sign in and join with one tap.</span></div></div>" +
        '<div class="cl-invite-row"><div class="cl-linkbox" title="' + esc(link) + '">' + esc(link) + "</div>" +
        '<button class="cl-btn cl-btn--primary" data-copy="' + esc(link) + '">' + ic("copy") + "Copy link</button></div>" +
        '<div class="cl-invite-code"><span>or share the code</span><b class="cl-code">' + esc(code) + "</b>" +
        tip("Make a new code — the old link and code stop working", '<button class="cl-btn cl-btn--ghost cl-btn--sm" data-newcode="' + c.id + '">' + ic("refresh-cw") + "New code</button>") +
        "</div></div>" +
        (studs.length ? '<div class="cl-roster">' + studs.map((s) => {
          const all = this.asg.filter((a) => a.studentId === s.studentId);
          const last = Object.values(this.subs).filter((x) => x.studentId === s.studentId).map((x) => x.updated).sort().pop();
          return '<div class="cl-rrow"><div class="cl-sid">' + avatar(s.name) + '<div class="cl-sname"><b>' + esc(s.name) + "</b><span>" + esc(s.email) + "</span></div></div>" +
            '<div class="cl-rmeta"><span>' + ic("book-open") + all.length + " homework</span><span>" + ic("clock") +
            (last ? "Active " + nice(last.slice(0, 10)) : "Joined " + nice(s.joined.slice(0, 10))) + "</span></div>" +
            '<div class="cl-rbtn">' + iconBtn("pencil", "Rename " + s.name, 'data-sname="' + s.id + '"') +
            iconBtn("user-minus", "Remove from class", 'data-remove="' + s.id + '"', "cl-btn--danger") + "</div></div>";
        }).join("") + "</div>" : blank("user-plus", "No students in this class yet", "Copy the invite link above and send it to them.")) + "</section>";
    });
    h += '<button class="cl-btn" id="cl-newclass">' + ic("plus") + "New class</button>";
    pane.innerHTML = h;
    $$("[data-copy]", pane).forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.getAttribute("data-copy")); toast("Link copied"); }
      catch (e) { this.promptDlg({ title: "Copy the invite link", label: "Select and copy:", value: b.getAttribute("data-copy"), ok: "Copy", readonly: true, icon: "link", maxlength: 500 }); }
    }));
    $$("[data-rename]", pane).forEach((b) => b.addEventListener("click", async () => {
      const c = this.classes.find((x) => x.id === b.getAttribute("data-rename"));
      const n = await this.promptDlg({ title: "Rename class", label: "Class name", value: c.name, ok: "Rename",
        hint: "Students who join see this name." });
      if (!n || n === c.name) return;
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
      if (!(await this.confirmDlg({ title: "Make a new invite code?", icon: "refresh-cw", ok: "Make new code",
        body: "The old link and code stop working. Students already in “" + esc(c.name) + "” stay in the class." }))) return;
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
      const n = await this.promptDlg({ title: "Rename student", label: "Name shown for this student", value: s.name, ok: "Save",
        hint: "Only you see this name." });
      if (!n || n === s.name) return;
      return busy(b, "Saving…", async () => {
        try { await updateDoc(doc(db(), "enrollments", s.id), { name: n.trim() }); s.name = n.trim(); this.tab_students(pane); }
        catch (e) { fail(e); }
      });
    }));
    $$("[data-remove]", pane).forEach((b) => b.addEventListener("click", async () => {
      const s = this.students.find((x) => x.id === b.getAttribute("data-remove"));
      if (!(await this.confirmDlg({ title: "Remove " + s.name + "?", danger: true, icon: "user-minus", ok: "Remove",
        body: esc(s.name) + " leaves the class and gets no new homework. Their past homework stays in your records." }))) return;
      return busy(b, "Removing…", async () => {
        try { await deleteDoc(doc(db(), "enrollments", s.id)); this.students = this.students.filter((x) => x !== s); this.show("students"); }
        catch (e) { fail(e); }
      });
    }));
    const nc = $("#cl-newclass", pane);
    nc.addEventListener("click", async () => {
      const n = await this.promptDlg({ title: "New class", label: "Class name", value: "Class " + (this.classes.length + 1), ok: "Create class",
        icon: "users", hint: "You get a new invite link for it." });
      if (!n) return;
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
    let h = '<div class="cl-pagebar"><div><h2 class="cl-h">Homework library <span class="zh">作业库</span></h2>' +
      '<p class="cl-muted">Build homework once, assign it to anyone, any day.</p></div>' +
      '<button class="cl-btn cl-btn--primary" id="cl-newtpl">' + ic("plus") + "New homework</button></div>";
    if (!this.templates.length) {
      h += '<div class="cl-panel">' + blank("library", "Your library is empty",
        "Make your first homework: pick a reading, then choose reading + quiz, read-aloud sentences and a word quiz.") + "</div>";
    }
    h += '<div class="cl-tpls">' + this.templates.map((t, i) => {
      const used = this.asg.filter((a) => a.templateId === t.id).length;
      const lv = Array.from(new Set(t.tasks.map((x) => x.level).filter(Boolean)));
      return '<article class="cl-tpl"><header class="cl-tpl-h"><span class="cl-tpl-n">' + (i + 1) + '</span><div class="cl-tpl-hb">' +
        '<b class="cl-tpl-t">' + esc(t.title) + "</b>" +
        '<span class="cl-tpl-m">' + lv.map((l) => '<span class="cl-lvb l' + l + '">HSK ' + l + "</span>").join("") +
        t.tasks.length + " task" + (t.tasks.length === 1 ? "" : "s") + "</span></div></header>" +
        (t.note ? '<p class="cl-tpl-note">' + esc(t.note) + "</p>" : "") +
        '<ul class="cl-tpl-tasks">' + t.tasks.map((x) => "<li>" + ic(TASK_IC[x.type]) + "<span>" + esc(taskLabel(x)) + "</span></li>").join("") + "</ul>" +
        '<footer class="cl-tpl-f"><span class="cl-used' + (used ? "" : " none") + '">' + ic("calendar") + (used ? "Assigned " + used + "×" : "Not assigned yet") + "</span>" +
        '<div class="cl-tpl-btn"><button class="cl-btn cl-btn--sm" data-edit="' + t.id + '">' + ic("pencil") + "Edit</button>" +
        iconBtn("copy", "Duplicate", 'data-dup="' + t.id + '"') +
        iconBtn("trash-2", "Delete", 'data-deltpl="' + t.id + '"', "cl-btn--danger") + "</div></footer></article>";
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
        try { await setDoc(ref, c); this.templates.push(Object.assign({ id: ref.id }, c)); this.show("library"); toast("Duplicated"); } catch (e) { fail(e); }
      });
    }));
    $$("[data-deltpl]", pane).forEach((b) => b.addEventListener("click", async () => {
      const t = this.templates.find((x) => x.id === b.getAttribute("data-deltpl"));
      if (!(await this.confirmDlg({ title: "Delete from your library?", danger: true, ok: "Delete",
        body: "“" + esc(t.title) + "” is removed from your library. Homework you already assigned stays." }))) return;
      return busy(b, "Deleting…", async () => {
        try { await deleteDoc(doc(db(), "templates", t.id)); this.templates = this.templates.filter((x) => x !== t); this.show("library"); }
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
      let h = '<a class="cl-back" href="#library" id="cl-ed-back">' + ic("arrow-left") + "Homework library</a>" +
        '<div class="cl-edwrap"><section class="cl-panel cl-pad cl-ed"><h2 class="cl-h">' + (tpl ? "Edit homework" : "New homework") + "</h2>" +
        '<label class="cl-lbl" for="cl-ed-title">Title</label><input class="cl-in" id="cl-ed-title" value="' + esc(draft.title) + '">' +
        '<label class="cl-lbl" for="cl-ed-note">Note to students <span class="cl-opt-l">optional</span></label>' +
        '<textarea class="cl-in" id="cl-ed-note" rows="2" placeholder="e.g. Focus on the tones of 是 and 十">' + esc(draft.note) + "</textarea>" +
        '<div class="cl-lbl">Tasks <span class="cl-count">' + draft.tasks.length + "</span></div>" + '<div class="cl-ed-tasks">' +
        (draft.tasks.length ? draft.tasks.map((t, i) => '<div class="cl-ed-task"><span class="cl-ti">' + ic(TASK_IC[t.type]) + "</span>" +
          '<span class="cl-ed-lbl">' + esc(taskLabel(t)) +
          (t.type === "speak" ? "<small>" + t.lines.map(esc).join(" / ") + "</small>" : "") +
          (t.type === "words" ? "<small>" + t.words.map((w) => esc(w.z)).join("、") + "</small>" : "") + "</span>" +
          '<span class="cl-ed-act">' + iconBtn("arrow-up", "Move up", 'data-up="' + i + '"' + (i ? "" : " disabled")) +
          iconBtn("x", "Remove task", 'data-rm="' + i + '"') + "</span></div>").join("")
          : '<div class="cl-ed-none">' + ic("book-open") + "No tasks yet — pick a reading on the " + '<span class="cl-only-wide">right</span><span class="cl-only-narrow">next panel</span>' + ".</div>") + "</div>" +
        '<div class="cl-ed-save"><button class="cl-btn cl-btn--primary" id="cl-ed-save">' + (tpl ? "Save changes" : "Save to library") + "</button>" +
        (tpl ? '<span class="cl-muted">Changes apply to homework you assign from now on.</span>' : "") + "</div></section>";
      h += '<section class="cl-panel cl-pad cl-pick"><h3 class="cl-h3">Add tasks from a reading</h3>';
      if (!pick) {
        h += '<div class="cl-search">' + ic("search") + '<input class="cl-in" id="cl-q" placeholder="Search readings (中文 or English)" value="' + esc(q) + '" autocomplete="off"></div>' +
          '<div class="cl-lv">' + [0, 1, 2, 3, 4, 5, 6].map((l) => '<button class="cl-lvc' + (l === level ? " on" : "") + '" data-lv="' + l + '">' +
            (l ? "HSK " + l : "All") + "</button>").join("") + "</div>";
        h += '<div class="cl-res">' + resHtml() + "</div>";
      } else {
        const t = bySlug[pick];
        h += '<div class="cl-pickh">' + iconBtn("arrow-left", "Back to readings", 'id="cl-unpick"') +
          '<div class="cl-pickh-b"><span class="cl-lvb l' + t.l + '">HSK ' + t.l + "</span><b>" + esc(t.z) + "</b><span>" + esc(t.e) + "</span></div>" +
          '<a class="cl-btn cl-btn--ghost cl-btn--sm" href="' + ROOT + "texts/" + t.s + '" target="_blank" rel="noopener">Open' + ic("external-link") + "</a></div>" +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-read" checked><span class="cl-ti">' + ic("book-open") + "</span><span><b>Read + quiz</b><small>" +
          (t.q.length ? t.q.length + " comprehension questions" : "No quiz — the student marks it read") + "</small></span></label>" +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-speak" checked><span class="cl-ti">' + ic("mic") + "</span><span><b>Read aloud</b><small>Pick sentences — scored and recorded</small></span></label>" +
          '<div class="cl-optl" id="cl-o-sents">' + t.x.map((z, i) => '<label><input type="checkbox" value="' + i + '"' + (i < 3 ? " checked" : "") + "> <span>" + esc(z) + "</span></label>").join("") + "</div>" +
          '<label class="cl-opt"><input type="checkbox" id="cl-o-words" checked><span class="cl-ti">' + ic("book-a") + "</span><span><b>Word quiz</b><small>Pick words — four-choice meanings</small></span></label>" +
          '<div class="cl-optl cl-optw" id="cl-o-words-l">' + t.v.map((w, i) => '<label><input type="checkbox" value="' + i + '" checked> <span>' + esc(w[0]) + " <i>" + esc(w[1]) + "</i></span></label>").join("") + "</div>" +
          '<button class="cl-btn cl-btn--primary" id="cl-add">' + ic("plus") + "Add to homework</button>";
      }
      h += "</section></div>";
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
        "<b>" + esc(t.z) + "</b><span>" + esc(t.e) + "</span>" + ic("chevron-right") + "</button>").join("") +
        (res.length ? "" : '<p class="cl-muted cl-res-none">No readings match.</p>');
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
        toast("Added to the homework");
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
            toast("Saved to your library"); self.show("library");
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
      pane.innerHTML = '<div class="cl-panel">' + (!this.templates.length
        ? blank("library", "Make some homework first", "Assigning picks from your homework library — it’s empty for now.",
          '<a class="cl-btn cl-btn--primary" href="#library" data-tab-go="library">' + ic("plus") + "Open the library</a>")
        : blank("user-plus", "No students yet", "Share your invite link — then you can assign homework to them here.",
          '<a class="cl-btn" href="#students" data-tab-go="students">' + ic("link") + "Get the invite link</a>")) + "</div>";
      this.bindTabLinks(pane);
      return;
    }
    const plan = this.plan();
    const step = (n, title, hint) => '<header class="cl-step-h"><span class="cl-sn">' + n + "</span><h3>" + title + "</h3>" + (hint ? '<span class="cl-muted">' + hint + "</span>" : "") + "</header>";
    let h = '<div class="cl-assign"><div class="cl-steps">';
    h += '<section class="cl-panel cl-pad cl-step">' + step(1, "Pick homework", "in the order they go out") + '<div class="cl-pkgrid">' +
      this.templates.map((t) => {
        const k = S.tpls.indexOf(t.id);
        return '<button class="cl-pk' + (k >= 0 ? " on" : "") + '" data-t="' + t.id + '" aria-pressed="' + (k >= 0) + '"><span class="cl-pk-c">' + (k >= 0 ? k + 1 : "") + "</span>" +
          '<span class="cl-pk-b"><b>' + esc(t.title) + '</b><span class="cl-pk-m">' + t.tasks.map((x) => ic(TASK_IC[x.type])).join("") +
          t.tasks.length + " task" + (t.tasks.length === 1 ? "" : "s") + "</span></span></button>";
      }).join("") + "</div></section>";
    h += '<section class="cl-panel cl-pad cl-step">' + step(2, "Pick students", "");
    this.classes.forEach((c) => {
      const studs = this.students.filter((s) => s.classId === c.id);
      if (!studs.length) return;
      const allOn = studs.every((s) => S.studs.indexOf(s.id) >= 0);
      h += '<div class="cl-grp"><span class="cl-grp-n">' + esc(c.name) + '</span><button class="cl-linkbtn" data-all="' + c.id + '">' + (allOn ? "Clear" : "Select all") + "</button></div>" +
        '<div class="cl-pills">' + studs.map((s) => {
          const on = S.studs.indexOf(s.id) >= 0;
          return '<button class="cl-pill' + (on ? " on" : "") + '" data-s="' + s.id + '" aria-pressed="' + on + '">' + avatar(s.name, "sm") + esc(s.name) + (on ? ic("check") : "") + "</button>";
        }).join("") + "</div>";
    });
    h += "</section>";
    h += '<section class="cl-panel cl-pad cl-step">' + step(3, "When", "") + '<div class="cl-when">' +
      dateIn("cl-start", S.start, "Start") +
      selectIn("cl-spread", S.spread, [["same", "All on the start day"], ["daily", "One per day"], ["weekdays", "One per weekday (skip Sat & Sun)"]], "Spread") +
      selectIn("cl-due", S.due === "" ? "none" : S.due, [["0", "Same day"], ["1", "Next day"], ["3", "In 3 days"], ["7", "In a week"], ["none", "No due date"]], "Due") +
      "</div></section></div>";
    h += '<aside class="cl-panel cl-pad cl-sum">' + step(4, "Check & assign", "");
    if (plan.length) {
      const nT = new Set(plan.map((p) => p.tpl.id)).size, nS = new Set(plan.map((p) => p.stud.id)).size;
      // one block per day + homework, with the students it goes to (a student who already had it is marked "again")
      const groups = [];
      plan.slice(0, 60).forEach((p) => {
        const g = groups.find((x) => x.date === p.date && x.tpl === p.tpl);
        if (g) g.rows.push(p); else groups.push({ date: p.date, tpl: p.tpl, rows: [p] });
      });
      const nDup = plan.filter((p) => p.dup).length;
      h += '<div class="cl-sum-n"><b>' + plan.length + '</b><span>homework · ' + nT + " × " + nS + " student" + (nS === 1 ? "" : "s") + "</span></div>" +
        (nDup ? '<p class="cl-sum-warn">' + ic("circle-alert") + nDup + " already had this homework before — they’d get it twice.</p>" : "") +
        '<div class="cl-plan">' + groups.map((g) => '<div class="cl-pgrp"><div class="cl-pgrp-d">' + ic("calendar") + nice(g.date, true) + "</div>" +
          '<div class="cl-pgrp-t">' + esc(g.tpl.title) + '</div><div class="cl-pgrp-s">' +
          g.rows.map((p) => '<span class="cl-ptag' + (p.dup ? " dup" : "") + '"' + (p.dup ? ' title="Already assigned to this student"' : "") + ">" +
            avatar(p.stud.name, "xs") + esc(p.stud.name) + (p.dup ? "<i>again</i>" : "") + "</span>").join("") + "</div></div>").join("") +
        (plan.length > 60 ? '<div class="cl-muted">…and ' + (plan.length - 60) + " more</div>" : "") + "</div>" +
        '<button class="cl-btn cl-btn--primary cl-btn--block" id="cl-go">' + ic("calendar-plus") + "Assign " + plan.length + " homework</button>";
    } else {
      h += '<div class="cl-sum-empty">' + ic("calendar-plus") + "<p>Pick at least one homework and one student — the schedule shows up here before anything is sent.</p></div>";
    }
    h += "</aside></div>";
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
    onChange($("#cl-start", pane), (e) => { S.start = e.target.value || today(); redraw(); });
    onChange($("#cl-spread", pane), (e) => { S.spread = e.target.value; redraw(); });
    onChange($("#cl-due", pane), (e) => { S.due = e.target.value === "none" ? "" : e.target.value; redraw(); });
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
        toast("Assigned " + plan.length + " homework");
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
