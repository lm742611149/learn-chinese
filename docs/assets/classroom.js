/* Read Mandarin —— 师生作业系统(classroom)。由 auth.js 按需加载,三种模式:
 *   window.RCD_CLASSROOM = "student"  /homework  学生:进班、作业列表、做作业、生词测验
 *   window.RCD_CLASSROOM = "teacher"  /teacher   老师:班级与邀请码、作业库、排期布置、完成情况
 *   window.RCD_CLASSROOM = "inbox"    /inbox     站内信:通知(作业布置/完成/评语/到期…)+ 师生私信
 *   window.RCD_CLASSROOM = "review"   /review    生词复习:生词本上的间隔重复(排期见 assets/srs.js),老师能看到计数摘要
 *   课后笔记:老师在 /teacher 的 Notes 写,学生在 /homework?note=<id> 看;生词由学生端导入复习(见 LESSON NOTES 一节)
 *   window.RCD_CLASSROOM = "text"     /text      老师自己出的课文(?id=<textId>[&hw=<assignmentId>]),见 TEACHER TEXTS 一节
 *   课文页带 ?hw=<assignmentId>                   做作业:顶部作业条 + 收测验/跟读成绩 + 存录音
 *   /tone-drill、/tone-pairs 带 ?hw=<id>&t=<第几项>   声调练习作业(task type "tones"),见 TONE DRILL HOMEWORK 一节
 * 数据存 Cloudflare D1(assets/fsd1.js -> functions/api/db.js,2026-12 从 Firestore 搬来);数据结构见 firestore.rules 的注释,
 * 权限在 functions/_db/rules.js(照搬 firestore.rules);录音存 Workers KV 见 functions/api/rec.js。 */
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, writeBatch, onSnapshot, orderBy, limit, limitToLast, serverTimestamp, increment
} from "./fsd1.js?v=b306d9abb4";   // 数据存 Cloudflare D1(2026-12 从 Firestore 搬过来),接口同名

let C = null;            // { app, auth, db, openSignin }
let user = null;
const ROOT = (document.body.getAttribute("data-audio-base") || "audio/").replace(/audio\/$/, "");

export function start(ctx) {
  C = ctx;
  const mode = window.RCD_CLASSROOM || "reading";
  // the account menu's "Sign out?" (auth.js) uses the in-page dialog here instead of the browser's confirm()
  if (mode !== "reading") window.RCD_CONFIRM = (o) => Dlg.confirmDlg(Object.assign({ icon: "log-out" }, o));
  let first = true;
  onAuthStateChanged(C.auth, (u) => {
    const was = user && user.uid;
    user = u;
    if (!first && was === (u && u.uid)) return;
    first = false;
    if (mode === "student") Student.boot();
    else if (mode === "teacher") Teacher.boot();
    else if (mode === "inbox") Inbox.boot();
    else if (mode === "review") Review.boot();
    else if (mode === "text") Own.boot();
    else if (window.RCD_TC) ToneHW.boot();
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
  "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  "audio-lines": '<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>',
  "award": '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
  "bell": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  "book-a": '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="m8 13 4-7 4 7"/><path d="M9.1 11h5.7"/>',
  "book-open": '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
  "brain": '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 01-3-4 4.17 4.17 0 01-3 4"/><path d="M17.707 6.294A3 3 0 1012 5a3 3 0 10-5.707 1.294"/><path d="M17.996 5.125a4 4 0 012.526 5.77"/><path d="M18 18a4 4 0 002-7.465"/><path d="M19.967 17.482a4 4 0 11-7.967.517 4 4 0 11-7.967-.517"/><path d="M6 18a4 4 0 01-2-7.465"/><path d="M6.004 5.125a4 4 0 00-2.526 5.77"/>',
  "calendar": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>',
  "calendar-check": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="m9 15 2 2 4-4"/>',
  "calendar-clock": '<path d="M16 14v2.2l1.6 1"/><path d="M16 2v3"/><path d="M21 7.338V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h2.338"/><path d="M3 9h5.859"/><path d="M8 2v3"/><circle cx="16" cy="16" r="6"/>',
  "calendar-days": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M8 13h.01"/><path d="M12 13h.01"/><path d="M16 13h.01"/><path d="M8 17h.01"/><path d="M12 17h.01"/><path d="M16 17h.01"/>',
  "calendar-plus": '<path d="M16 18h6"/><path d="M16 2v3"/><path d="M19 15v6"/><path d="M21 11.5V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h8.3"/><path d="M3 9h18"/><path d="M8 2v3"/>',
  "calendar-x": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="m14 13-4 4"/><path d="m10 13 4 4"/>',
  "chart-column": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  "check": '<path d="M20 6 9 17l-5-5"/>',
  "check-check": '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  "circle-alert": '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
  "circle-dashed": '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
  "circle-x": '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  "clipboard-list": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  "clipboard-pen": '<path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M21.34 15.664a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/><path d="M8 22H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  "clock": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  "external-link": '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  "eye": '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  "flame": '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  "graduation-cap": '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  "history": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  "hourglass": '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  "inbox": '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  "key-round": '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  "keyboard": '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
  "layers": '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  "library": '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  "link": '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  "log-in": '<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
  "log-out": '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  "message-square": '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  "mic": '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  "notebook-pen": '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
  "notebook-text": '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9.5 8h5"/><path d="M9.5 12H16"/><path d="M9.5 16H14"/>',
  "pause": '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  "play": '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "quote": '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  "refresh-cw": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  "repeat": '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  "rotate-ccw": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  "search": '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  "send": '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  "sparkles": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
  "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  "target": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  "trash-2": '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  "trending-up": '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
  "trophy": '<path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/>',
  "user-minus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="22" x2="16" y1="11" y2="11"/>',
  "user-plus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  "volume-2": '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
  "wand-sparkles": '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
  "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
};
function ic(name, cls) {
  return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || "") + "</svg>";
}
/** Shoelace (loaded on /teacher and /homework, never on readings) — true once that custom element is registered. */
const hasSL = (tag) => !!(window.customElements && customElements.get(tag));
const SL_TAGS = ["sl-dialog", "sl-tooltip", "sl-alert", "sl-input", "sl-select", "sl-option", "sl-switch", "sl-spinner"];
let slP = null;
/** Shoelace is imported in <head> alongside Firebase; give it a moment so the first paint already uses it.
 *  Resolves after 2.5 s at most (CDN blocked → plain HTML fallbacks), and at once on pages that don't load it. */
function slReady() {
  if (!slP) slP = !document.querySelector('script[data-sl]') || !window.customElements ? Promise.resolve()
    : Promise.race([Promise.all(SL_TAGS.map((t) => customElements.whenDefined(t))), new Promise((r) => setTimeout(r, 2500))]);
  return slP;
}
/** Tooltip around an icon-only control (sl-tooltip where Shoelace loaded; a plain title attribute otherwise). */
function tip(text, html) {
  return hasSL("sl-tooltip") ? '<sl-tooltip content="' + esc(text) + '" hoist>' + html + "</sl-tooltip>"
    : html.replace(/^<(\w+) /, '<$1 title="' + esc(text) + '" ');
}
/** Icon-only link (same look as iconBtn). */
function iconLink(icon, label, href, extra) {
  return tip(label, '<a class="cl-btn cl-btn--ghost cl-ibtn' + (extra ? " " + extra : "") + '" aria-label="' + esc(label) + '" href="' + esc(href) + '">' + ic(icon) + "</a>");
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
  t.innerHTML = ic(bad ? "circle-alert" : "circle-check") + "<span>" + esc(String(msg).replace(/\s*✓$/, "")) + "</span>";
  t.setAttribute("role", "status");
  t.className = "show" + (bad ? " bad" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.className = ""; }, bad ? 6000 : 2800);
}
function fail(e) { console.warn(e); toast("Something went wrong — " + (e && e.code || e && e.message || e), true); }
const spinHtml = () => hasSL("sl-spinner") ? '<sl-spinner class="cl-slspin" aria-hidden="true"></sl-spinner>' : '<span class="cl-spin" aria-hidden="true"></span>';
/** Run an async action from a button: disabled with a spinner (and an optional label) until it settles,
 *  so a slow save shows progress and can't be sent twice. */
async function busy(btn, label, fn) {
  if (!btn) return fn();
  if (btn.getAttribute("aria-busy") === "true") return;
  const html = btn.innerHTML;
  btn.style.minWidth = btn.offsetWidth + "px";
  btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.classList.add("is-busy");
  btn.innerHTML = spinHtml() + (btn.classList.contains("cl-ibtn") || btn.classList.contains("fo-play") ? "" : label ? esc(label) : html);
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
/* teacher: tabs, four metric tiles, then the students panel (name · homework chips · streak/done/avg) */
function skTiles(n = 4) {
  return '<div class="cl-tiles' + (n === 3 ? " cl-tiles3" : "") + '">' + Array.from({ length: n }, () => '<div class="cl-tile sk-tile"><div class="cl-tile-top">' + skLn("84px", 10) +
    '<span class="sk sk-ic"></span></div>' + skLn("58px", 28) + skLn("64%", 10) + "</div>").join("") + "</div>";
}
function skStudents(n) {
  return '<div class="cl-panel sk-panel"><div class="cl-panel-h">' + skLn("150px", 20) + skLn("240px", 10) + "</div>" +
    Array.from({ length: n }, (_, i) => '<div class="cl-srow sk-srow"><div class="cl-sid"><span class="sk sk-ava"></span><div class="sk-grow">' +
      skLn(40 + (i * 17) % 30 + "%", 13) + skLn(58 + (i * 11) % 24 + "%", 10) + '</div></div><div class="cl-chips">' +
      '<span class="sk sk-chip"></span>'.repeat(3 - (i % 2)) + '</div><div class="sk-meta">' + skLn("100%", 12) + "</div></div>").join("") + "</div>";
}
function skHw(i) {
  return '<div class="cl-hw sk-hw"><div class="cl-hw-top"><span class="sk sk-badge"></span></div>' + skLn(62 + (i * 13) % 25 + "%", 18) + skLn("45%", 10) +
    '<div class="cl-hw-tasks">' + skLn(70 - (i * 9) % 20 + "%", 11) + skLn(52 + (i * 7) % 20 + "%", 11) + "</div>" +
    '<div class="cl-hw-f"><span class="cl-hw-prog">' + skLn("100%", 6) + '</span><span class="sk sk-btn"></span></div></div>';
}
function skNote(i) {
  return '<div class="ib-note sk-note"><span class="sk ib-note-i"></span><div class="ib-note-b">' + skLn(48 + (i * 17) % 34 + "%", 13) +
    skLn(26 + (i * 13) % 22 + "%", 10) + "</div></div>";
}
const SK = {
  /* inbox: two tabs, then the notifications panel (icon · two lines) */
  inbox: () => '<div class="sk-tabs">' + [132, 112].map((w) => skLn(w + "px", 16)).join("") + "</div>" +
    '<div class="cl-panel sk-panel"><div class="cl-panel-h">' + skLn("150px", 20) + '</div><div class="ib-day">' + skLn("60px", 9) + "</div>" +
    Array.from({ length: 6 }, (_, i) => skNote(i)).join("") + "</div>",
  teacher: () => '<div class="sk-tabs">' + [92, 66, 74, 76, 90].map((w) => skLn(w + "px", 16)).join("") + "</div>" + skTiles() + skStudents(5),
  /* one lesson note: date leaf + title + meta, summary lines, then word rows */
  note: () => skLn("110px", 14) + '<div class="cl-panel nt-head sk-dh"><span class="sk nt-date nt-date--lg"></span><div class="nt-head-b">' + skLn("90px", 10) +
    skLn("55%", 24) + skLn("220px", 12) + "</div></div>" + '<div class="cl-panel nt-words"><div class="cl-panel-h">' + skLn("90px", 20) + "</div>" +
    Array.from({ length: 4 }, (_, i) => '<div class="nt-wi">' + '<span class="sk sk-ic"></span>' + skLn(40 + (i * 9) % 20 + "px", 22) + skLn("70px", 12) + skLn(30 + (i * 13) % 30 + "%", 12) + "</div>").join("") + "</div>",
  /* student: greeting, three tiles, then homework cards (badge · title · dates · tasks · progress + button) */
  student: () => '<div class="cl-hello sk-hello">' + skLn("150px", 26) + skLn("230px", 12) + "</div>" + skTiles(3) +
    '<div class="cl-sec">' + skLn("110px", 20) + '</div><div class="cl-hwgrid">' + Array.from({ length: 3 }, (_, i) => skHw(i)).join("") + "</div>",
  detail: () => skLn("110px", 14) + '<div class="cl-panel cl-dh sk-dh"><span class="sk sk-badge"></span>' + skLn("58%", 26) + skLn("210px", 12) +
    skLn("100%", 6) + '</div><div class="cl-panel cl-tlist"><div class="cl-panel-h">' + skLn("90px", 20) + "</div>" +
    Array.from({ length: 3 }, (_, i) => '<div class="cl-trow"><span class="sk sk-ti"></span><div class="cl-trow-b">' + skLn(46 + (i * 13) % 26 + "%", 14) +
      skLn(30 + (i * 11) % 20 + "%", 10) + '</div><div class="cl-trow-a"><span class="sk sk-btn"></span></div></div>').join("") + "</div>",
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
const TASK_IC = { read: "book-open", speak: "mic", words: "book-a", tones: "audio-lines" };
const ST_IC = { done: "circle-check", part: "hourglass", todo: "circle-dashed", late: "alarm-clock", future: "calendar-clock" };
const ST_LABEL = { done: "Done", late: "Overdue", part: "In progress", todo: "Not started", future: "Upcoming" };
function taskLabel(t) {
  if (t.type === "read") return "Read " + t.title_zh + (t.quiz && t.quiz.length ? " + quiz" : "");
  if (t.type === "speak") return "Read aloud " + t.sents.length + " sentence" + (t.sents.length > 1 ? "s" : "") + " · " + t.title_zh;
  if (t.type === "tones") return t.mode === "pairs" ? "Minimal pairs · " + t.n + " items" + (t.syl === 1 ? " · one syllable" : t.syl === 2 ? " · two syllables" : "")
    : "Tone drill · " + (t.pats || []).map(patLabel).join(", ") + " · " + t.n + " items";
  return "Word quiz · " + t.words.length + " words" + (t.title_zh ? " · " + t.title_zh : "");
}
/** "2-3" -> "2+3" (neutral tone shown as 0, like the tone pages) */
function patLabel(k) { return String(k).split("-").map((x) => (x === "5" ? "0" : x)).join("+"); }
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
/** A recording's blob URL (fetched once per page; the Worker checks the key belongs to this teacher or student). */
async function recUrl(key) {
  if (!recCache[key]) {
    const tok = await user.getIdToken();
    const r = await fetch(ROOT + "api/rec?key=" + encodeURIComponent(key), { headers: { authorization: "Bearer " + tok } });
    if (!r.ok) throw new Error("rec " + r.status);
    recCache[key] = URL.createObjectURL(await r.blob());
  }
  return recCache[key];
}
async function playRec(key, btn) {
  try {
    if (btn) btn.classList.add("busy");
    new Audio(await recUrl(key)).play();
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
  const justDone = st.st === "done" && !sub.completedAt;
  if (justDone) { data.completedAt = data.updated; sub.completedAt = data.updated; }
  await setDoc(doc(db(), "submissions", a.id), data, { merge: true });
  // 刚做完 -> 通知老师(谁、哪份、多少分);同 id 只发一次
  if (justDone) notify([{ to: a.teacherId, id: "done_" + a.id, data: { type: "done", cid: a.classId || "", aid: a.id, title: clip(a.title, 200), score: st.score == null ? null : st.score } }]);
  return sub;
}

/* ---------- inbox: automatic notifications ----------
 * No Cloud Functions: whoever does the thing writes the notification, with a deterministic id so a retry
 * can't send it twice (the rules only allow creating, never overwriting). Each one goes in a batch with the
 * recipient's badge counter (+1), which the rules tie to that new notification. Data model: firestore.rules. */
function clip(s, n) { s = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
function hash36(s) { let h = 5381; for (const c of String(s)) h = (h * 33 + c.charCodeAt(0)) >>> 0; return h.toString(36); }
/** list = [{ to, id, data }]. Never throws: a notification already sent (retry) or a lost connection only logs. */
async function notify(list, fromName) {
  if (!user || !list.length) return;
  // a batch holds one notification per recipient (both bump the same counter doc) and at most 4 —
  // the rules read 2–3 documents per notification and a batch may read 20
  const batches = [];
  list.forEach((x) => {
    let b = batches.find((g) => g.length < 4 && !g.some((y) => y.to === x.to));
    if (!b) batches.push(b = []);
    b.push(x);
  });
  const name = clip(fromName || nameOf(user), 80);
  const write = async (group) => {
    const b = writeBatch(db());
    group.forEach(({ to, id, data }) => {
      b.set(doc(db(), "inbox", to, "items", id), Object.assign({ from: user.uid, fromName: name, read: false, at: serverTimestamp() }, data));
      b.set(doc(db(), "inbox", to), { n: increment(1), nk: id }, { merge: true });
    });
    await b.commit();
  };
  for (const g of batches) {
    try { await write(g); }
    catch (e) {
      // one already-sent id fails the whole batch: send the others one by one
      if (g.length > 1) for (const x of g) { try { await write([x]); } catch (e2) { console.info("notification not sent", x.id, e2 && e2.code); } }
      else console.info("notification not sent", g[0].id, e && e.code);
    }
  }
}
/** Due-soon / overdue reminders a student writes into their own inbox when their homework loads:
 *  one per homework and kind (due_<aid>, late_<aid>), so reloading never repeats them. */
async function remind(asgs, subs) {
  const t = today(), soon = addDays(t, 1), week = addDays(t, -7);
  const want = [];
  asgs.forEach((a) => {
    if (!a.due || a.date > t || status(a, subs[a.id]).st === "done") return;
    if (a.due === t || a.due === soon) want.push(["due", a]);
    else if (a.due < t && a.due >= week) want.push(["late", a]);
  });
  let seen = {};
  const KEY = "cl-remind-" + user.uid;
  try { seen = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  for (const [type, a] of want.slice(0, 12)) {
    const id = type + "_" + a.id;
    if (seen[id]) continue;
    try {
      const ref = doc(db(), "inbox", user.uid, "items", id);
      if (!(await getDoc(ref)).exists()) {
        const b = writeBatch(db());
        b.set(ref, { type, from: user.uid, read: false, at: serverTimestamp(), aid: a.id, cid: a.classId || "", title: clip(a.title, 200), due: a.due });
        b.set(doc(db(), "inbox", user.uid), { n: increment(1), nk: id }, { merge: true });
        await b.commit();
      }
      seen[id] = 1;
    } catch (e) { console.info("reminder not saved", id, e && e.code); }
  }
  try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch (e) {}
}

/* ---------- catalog of readings (teacher) ---------- */
let catalogP = null;
function catalog() {
  if (!catalogP) catalogP = fetch(ROOT + "assets/classroom-texts.json").then((r) => r.json());
  return catalogP;
}

/* ---------- dialogs (teacher + student pages) ---------- */
const Dlg = {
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
  }
};

/* ---------- gate (not signed in) ---------- */
function signedOut(root, what, line) {
  root.innerHTML = '<div class="gate"><div class="gate-seal">读</div>' +
    "<h2>Sign in to " + what + "</h2>" +
    "<p>" + (line || "Your teacher sees your homework as soon as you finish it.") + "</p>" +
    '<button class="gate-btn" id="cl-signin">Sign in — it\'s free</button></div>';
  $("#cl-signin").addEventListener("click", () => C.openSignin());
}

/* ================= STUDENT (/homework) ================= */
const stBadge = (st) => '<span class="cl-badge st-' + st + '">' + ic(ST_IC[st]) + (st === "todo" ? "New" : ST_LABEL[st]) + "</span>";
/** "today" / "tomorrow" / "on Wed, Dec 3" — for the middle of a sentence. */
function whenTxt(d) { const n = nice(d, true); return /^(Today|Tomorrow|Yesterday)$/.test(n) ? n.toLowerCase() : "on " + n; }
function dueTxt(a, st, long) {
  if (!a.due || st === "done" || st === "future") return "";
  return st === "late" ? '<span class="cl-hw-due is-late">' + ic("alarm-clock") + "Was due " + nice(a.due, long) + "</span>"
    : '<span class="cl-hw-due">' + ic("clock") + "Due " + nice(a.due, long) + "</span>";
}
const SEAL = '<div class="cl-join-seal" aria-hidden="true">师</div>';
const Student = {
  async boot() {
    const root = $("#cl-root");
    if (!root) return;
    const P = new URLSearchParams(location.search);
    if (!user) return signedOut(root, P.get("join") ? "join your teacher's class" : "see your homework");
    // the HTML ships the list skeleton; a homework page (?a=) swaps in its own shape
    const one = P.get("a") ? "detail" : P.get("note") ? "note" : P.get("rec") ? "folio" : "";
    if (!root.querySelector(".sk") || (one && !root.querySelector(one === "folio" ? ".sk-fo" : ".sk-dh"))) skeleton(root, one || "student");
    try {
      // a teacher who lands here (old link, menu) is sent on to their dashboard instead of a student's empty page
      const isTeacher = !P.get("join") && !P.get("a") && !P.get("note")
        ? getDoc(doc(db(), "teachers", user.uid)).then((d) => d.exists()).catch(() => false) : false;
      const [teacher] = await Promise.all([isTeacher, slReady(), C.synced ? C.synced().catch(() => {}) : null]);
      if (teacher) { root.innerHTML = this.teacherCard(); return; }
      if (P.get("join")) return await this.join(root, P.get("join"));
      await this.load();
      remind(this.asg, this.subs);
      // words from lesson notes -> wordbook (= review), before drawing so the review strip counts them
      try { importedToast(await importNoteWords(this.notes)); } catch (e) { console.warn("lesson words not imported", e); }
      // keep the word-review summary the teacher sees up to date (no write if nothing changed)
      pushReviewSummary(this.enr).catch((e) => console.warn("review summary failed", e));
      if (P.get("a")) return this.detail(root, P.get("a"));
      if (P.get("note")) return this.noteDetail(root, P.get("note"));
      if (P.get("notes")) return this.notesAll(root);
      if (P.get("rec")) return this.folio(root);
      this.list(root);
    } catch (e) {
      fail(e);
      root.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "Couldn't load your homework", "Check your connection, then try again.",
        '<a class="cl-btn" href="">' + ic("refresh-cw") + "Try again</a>") + "</div>";
    } finally { root.removeAttribute("aria-busy"); }
  },
  async load() {
    const [enr, asg, subs, notes] = await Promise.all([
      qAll("enrollments", "studentId", user.uid),
      qAll("assignments", "studentId", user.uid),
      qAll("submissions", "studentId", user.uid),
      qAll("notes", "studentId", user.uid)]);
    this.enr = enr;
    this.asg = asg;
    this.notes = notes.sort(noteSort);
    this.subs = {};
    subs.forEach((s) => { this.subs[s.id] = s; });
  },
  teacherCard() {
    return '<div class="cl-card cl-join">' + SEAL + "<h2>You're signed in as a teacher</h2>" +
      "<p>This page is where students see the homework you assign. Your classes, homework library and progress are on the teacher dashboard.</p>" +
      '<a class="cl-btn cl-btn--primary cl-btn--lg" href="./teacher">' + ic("graduation-cap") + "Open teacher dashboard" + ic("arrow-right") + "</a></div>";
  },

  /* ---------- joining a class: ?join=CODE or the code form ---------- */
  async join(root, raw) {
    const code = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
    const inv = code ? await getDoc(doc(db(), "invites", code)) : null;
    if (!inv || !inv.exists()) {
      root.innerHTML = '<div class="cl-card cl-join"><span class="cl-join-ic is-bad">' + ic("circle-alert") + "</span>" +
        "<h2>Invite code not found</h2><p>There’s no class with the code <code class=\"cl-code\">" + esc(code || raw) + "</code>. " +
        "Check it with your teacher, or type it again.</p>" + this.joinForm() + "</div>";
      this.bindJoin(root);
      return;
    }
    const v = inv.data();
    const eid = v.classId + "_" + user.uid;
    const mine = await getDoc(doc(db(), "enrollments", eid));
    if (mine.exists()) { history.replaceState(null, "", location.pathname); toast("You’re already in this class"); return this.boot(); }
    const tn = esc(v.teacherName || "your teacher");
    root.innerHTML = '<div class="cl-card cl-join">' + SEAL + '<p class="cl-join-k">Class invite</p>' +
      "<h2>Join <span>" + tn + "</span>'s class</h2>" +
      (v.className ? '<p class="cl-join-class">' + esc(v.className) + "</p>" : "") +
      '<ul class="cl-join-list"><li>' + ic("clipboard-list") + "<span>Homework from " + tn + " shows up on this page</span></li>" +
      "<li>" + ic("users") + "<span>Your teacher sees your name (<b>" + esc(nameOf(user)) + "</b>), email and results</span></li></ul>" +
      '<button class="cl-btn cl-btn--primary cl-btn--lg" id="cl-join-go">' + ic("log-in") + "Join class</button>" +
      '<a class="cl-join-skip" href="./homework">Not now</a></div>';
    const go = $("#cl-join-go");
    go.addEventListener("click", () => busy(go, "Joining…", async () => {
      try {
        const joined = new Date().toISOString();
        await setDoc(doc(db(), "enrollments", eid), {
          classId: v.classId, teacherId: v.teacherId, studentId: user.uid, teacherName: clip(v.teacherName || "", 80),
          name: nameOf(user), email: user.email || "", joined });
        await notify([{ to: v.teacherId, id: "join_" + eid + "_" + hash36(joined), data: { type: "joined", cid: v.classId, title: clip(v.className || "", 200) } }]);
        history.replaceState(null, "", location.pathname);
        toast("You joined " + (v.teacherName || "the") + "’s class");
        skeleton(root, "student");
        this.boot();
      } catch (err) { fail(err); }
    }));
  },
  joinForm() {
    return '<form class="cl-joinf" id="cl-joinf" novalidate><label class="sr-only" for="cl-code">Invite code</label>' +
      '<span class="cl-joinf-in">' + ic("key-round") + '<input class="cl-in" id="cl-code" placeholder="Invite code, e.g. K7P2QM" ' +
      'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" enterkeyhint="go"></span>' +
      '<button class="cl-btn cl-btn--primary" type="submit">Join</button></form>';
  },
  bindJoin(root) {
    const f = $("#cl-joinf", root);
    if (!f) return;
    const inp = $("#cl-code", f);
    inp.addEventListener("input", () => inp.classList.remove("is-invalid"));
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const c = inp.value.trim().toUpperCase();
      if (!c) { inp.classList.add("is-invalid"); inp.focus(); return; }
      history.replaceState(null, "", "?join=" + encodeURIComponent(c));
      skeleton(root, "student");
      this.boot();
    });
  },

  /* ---------- homework list ---------- */
  sec(title, zh, n) {
    return '<div class="cl-sec"><h2 class="cl-h">' + title + ' <span class="zh">' + zh + "</span></h2>" + (n ? '<span class="cl-count">' + n + "</span>" : "") + "</div>";
  },
  list(root) {
    const t = today();
    const all = this.asg.map((a) => Object.assign({ s: status(a, this.subs[a.id]) }, a));
    const vis = all.filter((a) => a.date <= t);
    const later = all.filter((a) => a.date > t).sort((x, y) => x.date.localeCompare(y.date));
    const todo = vis.filter((a) => a.s.st !== "done")
      .sort((x, y) => (x.s.st === "late" ? 0 : 1) - (y.s.st === "late" ? 0 : 1) || x.date.localeCompare(y.date));
    const done = vis.filter((a) => a.s.st === "done").sort((x, y) => y.date.localeCompare(x.date));
    const nLate = todo.filter((a) => a.s.st === "late").length;
    const scs = done.map((a) => a.s.score).filter((x) => x != null);
    const avg = scs.length ? Math.round(scs.reduce((x, y) => x + y, 0) / scs.length) : null;
    const streak = hwStreak(this.asg, this.subs);
    if (!this.enr.length) {
      root.innerHTML = '<div class="cl-card cl-join">' + SEAL + "<h2>Join your teacher's class</h2>" +
        "<p>Ask your teacher for an invite link or code. Then your homework shows up right here.</p>" + this.joinForm() + "</div>";
      return this.bindJoin(root);
    }
    const tids = Array.from(new Set(this.enr.map((e) => e.teacherId)));
    const msgHref = tids.length === 1 ? "./inbox?with=" + encodeURIComponent(tids[0]) : "./inbox#messages";
    let h = '<div class="cl-hello"><div><h2>Hi ' + esc(nameOf(user).split(" ")[0]) + "</h2><p>" +
      (todo.length ? "You have <b>" + todo.length + "</b> homework to do" + (nLate ? ' · <span class="is-late">' + nLate + " overdue</span>" : "") + "."
        : "You’re all caught up.") + "</p></div>" +
      '<a class="cl-btn cl-hello-msg" href="' + esc(msgHref) + '">' + ic("message-square") + "Message " + (tids.length === 1 ? "teacher" : "teachers") + "</a></div>";
    h += '<div class="cl-tiles cl-tiles3">' +
      tTile("clipboard-list", "To do", todo.length, nLate ? nLate + " overdue" : todo.length ? "Nothing overdue" : "All caught up", nLate ? "bad" : "") +
      tTile("circle-check", "Finished", done.length, avg != null ? "Average " + avg + "%" : "None yet", done.length ? "ok" : "") +
      tTile("flame", "Streak", streak + "<small>" + (streak === 1 ? "day" : "days") + "</small>",
        streak ? "In a row, all done" : "Finish today’s to start", streak ? "warn" : "") + "</div>";
    h += this.reviewStrip() + this.folioStrip();
    h += this.sec("To do", "待完成", todo.length);
    h += todo.length ? '<div class="cl-hwgrid">' + todo.map((a) => this.card(a)).join("") + "</div>"
      : '<div class="cl-panel">' + blank("sparkles", "All done!", later.length ? "Your next homework opens " + whenTxt(later[0].date) + "." : "Nothing left for now — nice work.") + "</div>";
    if (later.length) {
      h += this.sec("Coming up", "即将布置", later.length) + '<div class="cl-panel cl-uplist">' + later.map((a) =>
        '<div class="cl-uprow"><span class="cl-ti">' + ic("calendar-clock") + '</span><div class="cl-uprow-b"><b>' + esc(a.title) + "</b>" +
        '<span class="cl-uprow-t">' + a.tasks.map((x) => ic(TASK_IC[x.type])).join("") + a.tasks.length + " task" + (a.tasks.length > 1 ? "s" : "") + "</span></div>" +
        '<span class="cl-badge st-future">Opens ' + nice(a.date, true) + "</span></div>").join("") + "</div>";
    }
    h += this.notesSec();
    if (done.length) h += this.sec("Done", "已完成", done.length) + '<div class="cl-hwgrid">' + done.slice(0, 30).map((a) => this.card(a)).join("") + "</div>";
    h += '<details class="cl-more"><summary>' + ic("user-plus") + "<span>Join another class</span>" + ic("chevron-down", "cl-more-chev") + "</summary>" +
      '<div class="cl-more-b"><p>Got an invite code from another teacher? Type it here.</p>' + this.joinForm() + "</div></details>";
    root.innerHTML = h;
    this.bindJoin(root);
  },
  /** "N words to review today" — the wordbook's daily review, between the tiles and the homework. */
  reviewStrip() {
    const S = SRS(), ws = wbWords();
    if (!S || !ws.length) return "";
    const q = S.queue(ws, srsCardsLocal(), today());
    const nx = q.total ? null : S.nextDue(ws, srsCardsLocal(), today());
    return '<a class="rv-strip' + (q.total ? "" : " is-done") + '" href="./review"><span class="rv-strip-i">' + ic(q.total ? "repeat" : "check-check") + "</span>" +
      '<span class="rv-strip-b"><b>' + (q.total ? q.total + (q.total === 1 ? " word" : " words") + " to review today" : "Word review: all caught up") + "</b>" +
      "<span>" + (q.total ? "From your wordbook · about " + Math.max(1, Math.round(q.total * MIN_PER_CARD)) + " min" : nx ? "Next review " + whenTxt(nx.day) : "From your wordbook") + "</span></span>" +
      '<span class="cl-btn' + (q.total ? " cl-btn--primary" : "") + '">' + (q.total ? "Review now" : "Open") + ic("arrow-right") + "</span></a>";
  },
  card(a) {
    const s = a.s, st = s.st;
    const res = (this.subs[a.id] || {}).tasks || {};
    const fb = a.feedback ? tip("Your teacher left a comment", '<span class="cl-hw-fb" role="img" aria-label="Your teacher left a comment">' + ic("message-square") + "</span>") : "";
    const go = st === "done" ? ["Review", ""] : Object.keys(res).length ? ["Continue", "cl-btn--primary"] : ["Start", "cl-btn--primary"];
    return '<a class="cl-hw st-' + st + '" href="?a=' + esc(a.id) + '">' +
      '<div class="cl-hw-top">' + stBadge(st) + fb + "</div>" +
      '<h3 class="cl-hw-t">' + esc(a.title) + "</h3>" +
      '<div class="cl-hw-meta"><span>' + ic("calendar") + nice(a.date, true) + "</span>" + dueTxt(a, st) + "</div>" +
      '<ul class="cl-hw-tasks">' + a.tasks.map((t, i) => {
        const ok = taskDone(t, res[i]);
        return "<li" + (ok ? ' class="ok"' : "") + ">" + ic(ok ? "circle-check" : TASK_IC[t.type]) + "<span>" + esc(taskLabel(t)) + "</span></li>";
      }).join("") + "</ul>" +
      '<div class="cl-hw-f"><span class="cl-hw-prog" title="' + s.nDone + " of " + s.n + ' tasks done"><span><b>' + s.nDone + "</b>/" + s.n + "</span>" +
      '<i class="cl-mbar"><i style="width:' + s.pct + '%"></i></i></span>' +
      (s.score != null ? '<span class="cl-score sc-' + scoreCls(s.score) + '">' + s.score + "%</span>" : "") +
      '<span class="cl-btn ' + go[1] + '">' + go[0] + ic("arrow-right") + "</span></div></a>";
  },

  /* ---------- one homework ---------- */
  detail(root, aid) {
    const a = this.asg.find((x) => x.id === aid);
    if (!a) {
      root.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "This homework isn't available", "Your teacher may have removed it.",
        '<a class="cl-btn" href="./homework">' + ic("arrow-left") + "My homework</a>") + "</div>";
      return;
    }
    const sub = this.subs[aid] || { tasks: {} };
    const res = sub.tasks || {};
    const s = status(a, sub);
    let h = '<a class="cl-back" href="./homework">' + ic("arrow-left") + "My homework</a>" +
      '<section class="cl-panel cl-dh st-' + s.st + '"><div class="cl-hw-top">' + stBadge(s.st) + "</div>" +
      '<h2 class="cl-dh-t">' + esc(a.title) + "</h2>" +
      '<div class="cl-hw-meta"><span>' + ic("calendar") + "Set " + nice(a.date, true) + "</span>" + dueTxt(a, s.st, true) +
      (a.due && (s.st === "done" || s.st === "future") ? '<span class="cl-hw-due">' + ic("clock") + "Due " + nice(a.due, true) + "</span>" : "") +
      (sub.completedAt ? '<span class="cl-hw-fin">' + ic("circle-check") + "Finished " + nice(sub.completedAt.slice(0, 10)) + "</span>" : "") + "</div>" +
      (a.note ? '<p class="cl-dh-note">' + esc(a.note) + "</p>" : "") +
      '<div class="cl-dh-prog"><i class="cl-mbar"><i style="width:' + s.pct + '%"></i></i><span><b>' + s.nDone + "</b> of " + s.n + " tasks done</span>" +
      (s.score != null ? '<span class="cl-score sc-' + scoreCls(s.score) + '">Score ' + s.score + "%</span>" : "") + "</div></section>";
    if (a.feedback) {
      h += '<section class="cl-panel cl-tfb"><span class="cl-ti">' + ic("message-square") + '</span><div class="cl-tfb-b"><b>Your teacher says</b>' +
        "<p>" + esc(a.feedback) + "</p></div>" +
        '<a class="cl-btn cl-btn--sm cl-tfb-reply" href="./inbox?with=' + encodeURIComponent(a.teacherId) + '">' + ic("send") + "Reply</a></section>";
    }
    h += '<section class="cl-panel cl-tlist"><header class="cl-panel-h"><h2 class="cl-h">Tasks <span class="zh">任务</span></h2>' +
      '<span class="cl-muted">' + (s.st === "done" ? "All done — you can redo any task" : "Do them in any order") + "</span></header>";
    let lead = true;
    a.tasks.forEach((t, i) => {
      const r = res[i];
      const ok = taskDone(t, r), sc = taskScore(t, r);
      let sub2;
      if (t.type === "speak") {
        const n = t.sents.filter((j) => r && r.items && r.items[j]).length;
        sub2 = n + " of " + t.sents.length + " sentences recorded";
      } else if (t.type === "read") sub2 = t.quiz && t.quiz.length ? (r && r.total ? "Quiz " + r.correct + " / " + r.total + " correct" : "Read, then answer " + t.quiz.length + " questions") : (ok ? "Read" : "Read the whole text");
      else if (t.type === "tones") sub2 = r && r.total ? r.correct + " / " + r.total + " correct" + (r.tries > 1 ? " · best of " + r.tries + " tries" : "")
        : t.mode === "pairs" ? "Hear a word, pick which of two it was" : "Hear a word, " + (t.ans === "tap" ? "tap the tone of each syllable" : "pick its tone pattern");
      else sub2 = r && r.total ? r.correct + " / " + r.total + " correct" + (r.tries > 1 ? " · best of " + r.tries + " tries" : "") : "Pick the right meaning for each word";
      const cls = ok ? "cl-btn--ghost" : lead ? "cl-btn--primary" : "";
      if (!ok) lead = false;
      const btn = t.type === "tones"
        ? '<a class="cl-btn ' + cls + '" href="' + (t.mode === "pairs" ? "tone-pairs" : "tone-drill") + "?hw=" + encodeURIComponent(a.id) + "&t=" + i + '">' +
          ic(ok ? "rotate-ccw" : "audio-lines") + (ok ? "Do it again" : "Start tone drill") + "</a>"
        : t.type === "words"
        ? '<button class="cl-btn ' + cls + '" data-quiz="' + i + '">' + ic(ok ? "rotate-ccw" : "book-a") + (ok ? "Redo quiz" : "Start word quiz") + "</button>"
        : '<a class="cl-btn ' + cls + '" href="' + esc(t.tx ? "text?id=" + encodeURIComponent(t.tx) + "&hw=" + encodeURIComponent(a.id) : "texts/" + t.slug + "?hw=" + a.id) +
          (t.type === "speak" ? "#hw-speak" : "#hw-read") + '">' +
          ic(t.type === "speak" ? "mic" : "book-open") + (ok ? "Open again" : "Open reading") + "</a>";
      h += '<div class="cl-trow' + (ok ? " ok" : "") + '"><span class="cl-ti' + (ok ? " ok" : "") + '">' + ic(ok ? "check" : TASK_IC[t.type]) + "</span>" +
        '<div class="cl-trow-b"><b>' + esc(taskLabel(t)) + "</b><small>" + esc(sub2) + "</small></div>" +
        '<div class="cl-trow-a">' + (sc != null ? '<span class="cl-score sc-' + scoreCls(sc) + '">' + sc + "%</span>" : "") + btn + "</div></div>";
    });
    h += "</section>";
    root.innerHTML = h;
    $$("[data-quiz]", root).forEach((el) => el.addEventListener("click", () => this.words(root, a, +el.getAttribute("data-quiz"))));
    if (s.st === "done" && !sessionStorage.getItem("cl-cele-" + a.id)) {
      sessionStorage.setItem("cl-cele-" + a.id, "1");
      toast("Homework complete — great work!");
    }
  },

  /* ---------- word quiz: hanzi + pinyin (tap to listen), pick the English meaning from four ---------- */
  words(root, a, i) {
    const t = a.tasks[i];
    const pool = (t.pool || []).concat(t.words.map((w) => w.e));
    const items = shuffle(t.words);
    let k = 0, correct = 0, finished = false, left = false;
    const wrong = [];
    const self = this;
    const top = () => window.scrollTo({ top: Math.max(0, root.getBoundingClientRect().top + window.scrollY - 90) });
    const leave = () => { left = true; self.detail(root, a.id); top(); };
    const back = '<a class="cl-back" href="?a=' + esc(a.id) + '" id="cl-wq-back">' + ic("arrow-left") + esc(a.title) + "</a>";
    function bindBack() {
      $("#cl-wq-back", root).addEventListener("click", async (e) => {
        e.preventDefault();
        if (!finished && k > 0 && !(await Dlg.confirmDlg({ title: "Leave the quiz?", ok: "Leave quiz", icon: "log-out",
          body: "You’re on word " + Math.min(k + 1, items.length) + " of " + items.length + ". Your answers so far won’t be saved." }))) return;
        leave();
      });
    }
    function opts(w) {
      const others = shuffle(Array.from(new Set(pool.filter((e) => e !== w.e)))).slice(0, 3);
      return shuffle([w.e].concat(others));
    }
    function show() {
      if (left) return;
      if (k >= items.length) return finish();
      const w = items[k];
      root.innerHTML = back + '<section class="cl-panel cl-wq"><header class="cl-wq-h"><span class="cl-wq-k">' + ic("book-a") + "Word quiz</span>" +
        '<span class="cl-wq-n"><b>' + (k + 1) + "</b> / " + items.length + "</span></header>" +
        '<i class="cl-mbar cl-wq-bar"><i style="width:' + Math.round(100 * k / items.length) + '%"></i></i>' +
        '<div class="cl-wq-word">' + tip("Listen again", '<button class="cl-wq-zh" id="cl-wq-say" aria-label="Listen: ' + esc(w.z) + " " + esc(w.p) + '">' +
          '<span class="cl-wq-han" lang="zh-CN">' + esc(w.z) + '</span><span class="cl-wq-py">' + esc(w.p) + ic("volume-2") + "</span></button>") + "</div>" +
        '<p class="cl-wq-q">What does it mean?</p><div class="cl-wq-opts">' +
        opts(w).map((e, j) => '<button class="cl-wq-opt" data-e="' + esc(e) + '"><span class="cl-wq-key">' + "ABCD"[j] + "</span>" +
          '<span class="cl-wq-e">' + esc(e) + '</span><span class="cl-wq-mark"></span></button>').join("") +
        '</div><p class="cl-wq-fb" aria-live="polite"></p></section>';
      bindBack();
      const say = () => playUrl(ROOT + "audio/w/" + encodeURIComponent(w.z) + ".mp3", w.z);
      $("#cl-wq-say", root).addEventListener("click", say);
      say();
      $$(".cl-wq-opt", root).forEach((b) => b.addEventListener("click", () => {
        const box = b.parentNode;
        if (box.classList.contains("ans")) return;
        box.classList.add("ans");
        const fbEl = $(".cl-wq-fb", root);
        const right = b.getAttribute("data-e") === w.e;
        const mark = (x, name) => { $(".cl-wq-mark", x).innerHTML = ic(name); };
        if (right) {
          b.classList.add("ok"); mark(b, "check"); correct++;
          fbEl.className = "cl-wq-fb ok"; fbEl.innerHTML = ic("circle-check") + "<span>Correct!</span>";
        } else {
          b.classList.add("bad"); mark(b, "x"); wrong.push(w);
          $$(".cl-wq-opt", root).forEach((x) => { if (x.getAttribute("data-e") === w.e) { x.classList.add("ok"); mark(x, "check"); } });
          fbEl.className = "cl-wq-fb bad";
          fbEl.innerHTML = ic("circle-x") + '<span><b lang="zh-CN">' + esc(w.z) + "</b> means “" + esc(w.e) + "”</span>";
        }
        setTimeout(() => { k++; show(); }, right ? 900 : 1700);
      }));
    }
    function finish() {
      finished = true;
      const prev = ((self.subs[a.id] || {}).tasks || {})[i];
      const res = { done: true, correct, total: items.length, wrong: wrong.map((w) => w.z), at: new Date().toISOString(),
        tries: ((prev && prev.tries) || 0) + 1 };
      const pct = Math.round(100 * correct / items.length);
      root.innerHTML = back + '<section class="cl-panel cl-wq cl-wq-res">' +
        '<span class="cl-wq-medal sc-' + scoreCls(pct) + '">' + ic(pct === 100 ? "trophy" : pct >= 60 ? "circle-check" : "target") + "</span>" +
        '<p class="cl-wq-k">Word quiz result</p>' +
        '<div class="cl-wq-score"><b>' + correct + "</b><span>/ " + items.length + "</span></div>" +
        '<p class="cl-wq-msg">' + (pct === 100 ? "Perfect — every word right!" : pct >= 80 ? "Great work!" : pct >= 60 ? "Good effort — a few to review." : "Keep practising — try it again.") + "</p>" +
        (wrong.length ? '<div class="cl-wq-miss"><span class="cl-wq-miss-h">Words to review</span><ul>' + wrong.map((w) =>
          '<li><b lang="zh-CN">' + esc(w.z) + "</b><span>" + esc(w.p) + "</span><i>" + esc(w.e) + "</i></li>").join("") + "</ul></div>" : "") +
        '<p class="cl-wq-save" aria-live="polite"></p>' +
        '<div class="cl-wq-act"><button class="cl-btn" id="cl-wq-again">' + ic("rotate-ccw") + "Try again</button>" +
        '<a class="cl-btn cl-btn--primary" id="cl-wq-done" href="?a=' + esc(a.id) + '">Back to homework' + ic("arrow-right") + "</a></div></section>";
      bindBack();
      const again = $("#cl-wq-again", root), doneBtn = $("#cl-wq-done", root), line = $(".cl-wq-save", root);
      again.addEventListener("click", () => { left = true; self.words(root, a, i); });
      doneBtn.addEventListener("click", (e) => { e.preventDefault(); leave(); });
      const save = () => {
        line.className = "cl-wq-save";
        line.innerHTML = spinHtml() + "Saving your result…";
        again.disabled = true;
        return busy(doneBtn, "Saving…", async () => {
          try {
            // 多次做只留最好的一次
            const keep = prev && prev.total && correct / items.length < prev.correct / prev.total;
            if (keep) prev.tries = res.tries;
            self.subs[a.id] = await saveResult(a, i, keep ? prev : res, self.subs[a.id]);
            line.className = "cl-wq-save ok";
            line.innerHTML = ic("circle-check") + (keep ? "Saved — your homework keeps your best score (" + prev.correct + " / " + prev.total + ")" : "Saved to your homework");
          } catch (e) {
            console.warn(e);
            line.className = "cl-wq-save bad";
            line.innerHTML = ic("circle-alert") + "Couldn’t save your result. " + '<button class="cl-linkbtn" id="cl-wq-retry">Try again</button>';
            $("#cl-wq-retry", root).addEventListener("click", save);
          } finally { again.disabled = false; }
        });
      };
      save();
    }
    show();
    top();
  }
};

/* ================= TONE DRILL HOMEWORK =================
 * Task { type: "tones", mode: "combos", pats: ["2-3", "3-2"], ans: "pick" | "tap", n } (hear a word, pick its tone pattern)
 *   or { type: "tones", mode: "pairs", syl: 0 | 1 | 2, n } (minimal pairs: 买 / 卖). Made in the homework editor (Tone drill tab).
 * The student does it on /tone-drill or /tone-pairs ?hw=<aid>&t=<task index>: assets/tone-combos.js runs the round and hands
 * the result back through window.RCD_TC_UI; we keep the best try in submissions/{aid}.tasks[i] =
 *   { done, correct, total, per: {"2-3": [right, asked]}, wrong: [词…], tries, at } — the same shape as the word quiz plus per. */
let tonesP = null;
/** The patterns there are words for, from tone-combos.json (built by build.py): ["1", …, "1-1", …, "4-5-4"]. */
function toneKeys() {
  if (!tonesP) tonesP = fetch(ROOT + "assets/tone-combos.json").then((r) => { if (!r.ok) throw new Error("tone-combos " + r.status); return r.json(); })
    .then((d) => d.p.map((p) => p[0]));
  return tonesP;
}
function toneEdHtml(td, keys) {
  let h = '<div class="tc-ed"><p class="cl-muted tc-ed-lead">Students hear real words from the readings and pick what they heard. Their accuracy per pattern shows on their result.</p>' +
    '<div class="tx-src tc-ed-mode" role="group" aria-label="Kind of drill">' +
    '<button class="tx-src-b' + (td.mode === "combos" ? " on" : "") + '" data-tdm="combos" aria-pressed="' + (td.mode === "combos") + '">Tone patterns</button>' +
    '<button class="tx-src-b' + (td.mode === "pairs" ? " on" : "") + '" data-tdm="pairs" aria-pressed="' + (td.mode === "pairs") + '">Minimal pairs 买 / 卖</button></div>';
  if (td.mode === "combos") {
    if (!keys) return h + '<p class="cl-muted">' + spinHtml() + "Loading the patterns…</p></div>";
    const on = new Set(td.pats);
    h += '<div class="cl-lbl">Patterns <span class="cl-count">' + td.pats.length + "</span></div>" +
      '<div class="tc-quick">' + [["3", "Has a 3rd tone"], ["33", "3 + 3"], ["2", "All two-syllable"], ["none", "Clear"]]
        .map((q) => '<button type="button" class="cl-lvc" data-tdq="' + q[0] + '">' + q[1] + "</button>").join("") + "</div>";
    [1, 2, 3].forEach((n) => {
      const ks = keys.filter((k) => k.split("-").length === n);
      h += '<div class="tc-pg"><div class="tc-pg-h"><span>' + ["One syllable", "Two syllables", "Three syllables"][n - 1] + "</span></div>" +
        '<div class="tc-pcs tc-pcs-' + n + ' tc-pcs-ed">' + ks.map((k) => '<button type="button" class="tc-pc' + (on.has(k) ? " is-on" : "") + '" data-tdk="' + k + '" aria-pressed="' + on.has(k) + '"><b>' +
          patLabel(k) + "</b></button>").join("") + "</div></div>";
    });
    h += '<label class="cl-lbl" for="tc-ed-ans">Answer by</label><select class="cl-in" id="tc-ed-ans">' +
      '<option value="pick"' + (td.ans === "pick" ? " selected" : "") + ">Picking the pattern (four choices)</option>" +
      '<option value="tap"' + (td.ans === "tap" ? " selected" : "") + ">Tapping the tone of each syllable</option></select>";
  } else {
    h += '<div class="cl-lbl">Words</div><div class="tc-quick">' + [[0, "Both"], [1, "One syllable"], [2, "Two syllables"]]
      .map((o) => '<button type="button" class="cl-lvc' + (td.syl === o[0] ? " on" : "") + '" data-tds="' + o[0] + '">' + o[1] + "</button>").join("") + "</div>";
  }
  h += '<label class="cl-lbl" for="tc-ed-n">Items</label><select class="cl-in" id="tc-ed-n">' +
    [10, 15, 20].map((n) => '<option value="' + n + '"' + (td.n === n ? " selected" : "") + ">" + n + " words</option>").join("") + "</select>" +
    '<button class="cl-btn cl-btn--primary" id="cl-addtone">' + ic("plus") + "Add to homework</button></div>";
  return h;
}
function bindToneEd(td, keys, redraw, add) {
  const btn = $("#cl-addtone");
  if (!btn) return;
  $$("[data-tdm]").forEach((b) => b.addEventListener("click", () => { td.mode = b.getAttribute("data-tdm"); redraw(); }));
  $$("[data-tdk]").forEach((b) => b.addEventListener("click", () => {
    const k = b.getAttribute("data-tdk"), i = td.pats.indexOf(k);
    if (i >= 0) td.pats.splice(i, 1); else td.pats.push(k);
    redraw();
    const again = $('[data-tdk="' + k + '"]'); if (again) again.focus();
  }));
  $$("[data-tdq]").forEach((b) => b.addEventListener("click", () => {
    const q = b.getAttribute("data-tdq");
    td.pats = q === "none" ? [] : q === "3" ? keys.filter((k) => k.split("-").includes("3") && !k.includes("3-3"))
      : q === "33" ? keys.filter((k) => k.includes("3-3")).concat(["2-3"]) : keys.filter((k) => k.split("-").length === 2);
    redraw();
  }));
  $$("[data-tds]").forEach((b) => b.addEventListener("click", () => { td.syl = +b.getAttribute("data-tds"); redraw(); }));
  const ans = $("#tc-ed-ans"), n = $("#tc-ed-n");
  if (ans) ans.addEventListener("change", () => { td.ans = ans.value; });
  n.addEventListener("change", () => { td.n = +n.value; });
  btn.addEventListener("click", add);
}
/** Teacher's view of a tone drill result: score line, then each pattern / contrast with its accuracy, then the missed words. */
function toneResultHtml(t, r) {
  const per = Object.keys(r.per || {}).map((k) => ({ k, ok: r.per[k][0], n: r.per[k][1] })).sort((a, b) => a.ok / a.n - b.ok / b.n || (a.k < b.k ? -1 : 1));
  const lbl = (k) => (t.mode === "pairs" ? k.split(" ").map((x) => x.replace("|", " vs ").replace(/5/g, "0")).join(", ") : patLabel(k));
  return '<p class="cl-dline">' + r.correct + " / " + r.total + " correct" + (r.tries > 1 ? " · " + r.tries + " tries" : "") + "</p>" +
    (per.length ? '<div class="tc-tres">' + per.map((x) => {
      const p = Math.round(100 * x.ok / x.n);
      return '<span class="tc-tres-i sc-' + scoreCls(p) + '"><b>' + esc(lbl(x.k)) + "</b>" + x.ok + "/" + x.n + "</span>";
    }).join("") + "</div>" : "") +
    (r.wrong && r.wrong.length ? '<p class="cl-dline">Missed <b lang="zh-CN">' + r.wrong.map(esc).join("、") + "</b></p>" : "");
}
const ToneHW = {
  async boot() {
    const P = new URLSearchParams(location.search), aid = P.get("hw"), ti = +P.get("t") || 0;
    if (!aid) return;
    // tone-combos.js may still be loading (both are deferred / async)
    let ui = window.RCD_TC_UI;
    for (let k = 0; !ui && k < 100; k++) { await new Promise((r) => setTimeout(r, 50)); ui = window.RCD_TC_UI; }
    if (!ui) return;
    if (!user) return ui.hwGate({ signin: () => C.openSignin() });
    let a, sub;
    try {
      const [as, ss] = await Promise.all([getDoc(doc(db(), "assignments", aid)), getDoc(doc(db(), "submissions", aid))]);
      if (!as.exists()) return ui.hwGate({ missing: true });
      a = Object.assign({ id: aid }, as.data());
      sub = ss.exists() ? ss.data() : { tasks: {} };
    } catch (e) { console.warn(e); return ui.hwGate({ error: true }); }
    const t = (a.tasks || [])[ti];
    if (a.studentId !== user.uid || !t || t.type !== "tones") return ui.hwGate({ missing: true });
    ui.homework({
      title: a.title, task: t, prev: (sub.tasks || {})[ti] || null, back: ROOT + "homework?a=" + encodeURIComponent(aid),
      save: async (res) => {
        const prev = (sub.tasks || {})[ti];
        res.tries = ((prev && prev.tries) || 0) + 1;
        // 多次做只留最好的一次(和生词测验一样)
        const kept = !!(prev && prev.total && res.correct / res.total < prev.correct / prev.total);
        const best = kept ? Object.assign({}, prev, { tries: res.tries }) : res;
        sub = await saveResult(a, ti, best, sub);
        return { kept, best };
      }
    });
  }
};

/* ================= READING PAGE (?hw=) =================
 * Readings are the SEO pages: no Shoelace here, so everything below must look right as plain HTML + style.css. */
const Reading = {
  /** pre = { a, sub, tx } when the page already loaded the homework (a teacher's own text, /text) */
  async boot(pre) {
    const aid = new URLSearchParams(location.search).get("hw");
    const art = $("article.reading");
    if (!aid || !art) return;
    let bar = $("#hw-bar");
    if (!bar) {
      bar = document.createElement("div"); bar.id = "hw-bar"; bar.className = "hw-bar";
      bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Homework");
      art.insertBefore(bar, art.firstChild);
      document.body.classList.add("has-hw");
    }
    if (!user) {
      bar.innerHTML = '<div class="hw-row"><span class="hw-ic">' + ic("clipboard-list") + '</span><div class="hw-head"><span class="hw-k">Homework</span>' +
        '<span class="hw-t">Sign in to save your homework</span></div>' +
        '<button class="cl-btn cl-btn--sm cl-btn--primary" id="hw-signin">' + ic("log-in") + "Sign in</button></div>";
      $("#hw-signin").addEventListener("click", () => C.openSignin());
      return;
    }
    if (pre) {
      if (!pre.a) { bar.remove(); document.body.classList.remove("has-hw"); return; }
      this.a = pre.a; this.sub = pre.sub || { tasks: {} };
    } else {
      try {
        const [as, ss] = await Promise.all([getDoc(doc(db(), "assignments", aid)), getDoc(doc(db(), "submissions", aid))]);
        if (!as.exists()) { bar.remove(); return; }
        this.a = Object.assign({ id: aid }, as.data());
        this.sub = ss.exists() ? ss.data() : { tasks: {} };
      } catch (e) { bar.remove(); return; }
    }
    if (this.a.studentId !== user.uid) { bar.remove(); document.body.classList.remove("has-hw"); return; }
    this.tx = (pre && pre.tx) || "";
    this.slug = location.pathname.split("/").pop().replace(/\.html$/, "");
    // a reading page's tasks are the ones for its slug; a teacher's own text (/text) matches by text id
    this.mine = this.a.tasks.map((t, i) => ({ t, i })).filter((x) => (this.tx ? x.t.tx === this.tx : !x.t.tx && x.t.slug === this.slug) && x.t.type !== "words");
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
        b.innerHTML = it ? ic("circle-check") + "<span>Recorded · <b>" + it.score + "</b>" + (it.tries > 1 ? " · " + it.tries + " tries" : "") + "</span>"
          : ic("mic") + "<span>Homework — tap the mic and read this aloud</span>";
      });
    });
  },
  render() {
    const a = this.a, s = status(a, this.sub);
    const items = this.mine.map(({ t, i }) => {
      const r = (this.sub.tasks || {})[i];
      const ok = taskDone(t, r);
      let txt;
      if (t.type === "read") txt = t.quiz && t.quiz.length ? (r && r.total ? "Quiz " + r.correct + "/" + r.total : "Read, then do the quiz") : (ok ? "Read" : "Read the text");
      else {
        const n = t.sents.filter((j) => r && r.items && r.items[j]).length;
        txt = "Read aloud " + n + "/" + t.sents.length;
      }
      const btn = t.type === "read" && !(t.quiz && t.quiz.length) && !ok
        ? '<button class="cl-btn cl-btn--sm cl-btn--primary hw-mark" data-mark="' + i + '">' + ic("check") + "Mark as read</button>" : "";
      return '<button class="hw-item' + (ok ? " ok" : "") + '" data-go="' + t.type + '">' + ic(ok ? "circle-check" : TASK_IC[t.type]) +
        "<span>" + esc(txt) + "</span></button>" + btn;
    }).join("");
    const done = s.st === "done";
    this.bar.classList.toggle("done", done);
    this.bar.innerHTML = '<div class="hw-row"><span class="hw-ic">' + ic(done ? "circle-check" : "clipboard-list") + "</span>" +
      '<div class="hw-head"><span class="hw-k">' + (done ? "Homework done" : "Homework") + '</span><span class="hw-t">' + esc(a.title) + "</span></div>" +
      '<span class="hw-p" title="' + s.nDone + " of " + s.n + ' tasks done"><b>' + s.nDone + "</b>/" + s.n + "</span>" +
      '<a class="cl-btn cl-btn--sm hw-all" href="' + ROOT + "homework?a=" + esc(a.id) + '">' + (done ? "See results" : "All tasks") + ic("arrow-right") + "</a></div>" +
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
      toast(status(this.a, this.sub).st === "done" ? "Homework complete — great work!" : "Saved to your homework");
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

/* ================= WORD REVIEW (/review) =================
 * Spaced repetition over the wordbook. Scheduling is assets/srs.js (window.RCD_SRS, pure, unit-tested).
 * Storage: localStorage is the working copy for everyone (rcd-srs = {uid, c, dirty}; the day log is rcd-progress.rv,
 * so the streak on /progress counts review days). Signed in, each grade also writes its one card to srs/{uid}
 * (setDoc merge) and auth.js merges local ↔ cloud on sign-in. The teacher sees only counts: enrollments/{id}.rv. */
const SRS = () => window.RCD_SRS;
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const wbWords = () => LS.get("rcd-words", []).filter((w) => w && w.z);
const srsCardsLocal = () => LS.get("rcd-srs", {}).c || {};
const progLocal = () => LS.get("rcd-progress", { done: {} });
/** JSON with sorted keys, to compare a summary with the one already stored. */
function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
/** Write the review summary to each of the student's enrollments whose copy is out of date (one batch). */
async function pushReviewSummary(enr) {
  const S = SRS();
  if (!user || !S || !enr || !enr.length) return;
  const ws = wbWords();
  if (!ws.length && enr.every((e) => !e.rv)) return;
  const rv = S.summary(ws, srsCardsLocal(), progLocal(), today());
  const stale = enr.filter((e) => canon(e.rv || null) !== canon(rv));
  if (!stale.length) return;
  const b = writeBatch(db());
  stale.forEach((e) => b.update(doc(db(), "enrollments", e.id), { rv }));
  await b.commit();
  stale.forEach((e) => { e.rv = rv; });
}
const MIN_PER_CARD = 8 / 60;
const GRADES = [[1, "Again", "rv-g1"], [2, "Hard", "rv-g2"], [3, "Good", "rv-g3"], [4, "Easy", "rv-g4"]];
/** "hsk1-apples-and-rice" → "Apples and rice · HSK 1" */
function slugTitle(s) {
  const m = String(s || "").match(/^hsk(\d)-(.+)$/);
  if (!m) return "";
  const t = m[2].replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1) + " · HSK " + m[1];
}
let wexP = null;
/** word-examples.json (1.5 MB) — only fetched when a card has no sentence of its own. */
function wordExamples() {
  if (!wexP) wexP = fetch(ROOT + "assets/word-examples.json").then((r) => r.json()).catch(() => null);
  return wexP;
}
function markWord(sent, z) {
  const i = sent.indexOf(z);
  return i < 0 ? esc(sent) : esc(sent.slice(0, i)) + "<mark>" + esc(z) + "</mark>" + esc(sent.slice(i + z.length));
}
const SESS_KEY = "rcd-rv-sess";

const Review = {
  async boot() {
    const root = $("#cl-root");
    if (!root) return;
    this.root = root;
    if (!SRS()) {
      root.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "Review couldn't load", "Refresh the page to try again.") + "</div>";
      return;
    }
    // signed in: wait for auth.js to merge the wordbook, progress and cards into localStorage first
    try { await Promise.all([slReady(), C.synced ? C.synced() : null]); } catch (e) { /* offline: local copy */ }
    root.removeAttribute("aria-busy");
    if (!this.bound) {
      this.bound = true;
      document.addEventListener("keydown", (e) => this.onKey(e));
      window.addEventListener("pagehide", () => this.flush());
      document.addEventListener("rcd-srs-synced", () => { if (!this.sess) this.overview(); });
    }
    this.enr = null;
    const saved = this.loadSession();
    if (saved) this.start(saved); else this.overview();
    // words from lesson notes join the wordbook in the background; the overview repaints if any came in
    importNotesQuietly().then((r) => { if (r && r.added && !this.sess) this.overview(); });
  },

  /* ---------- overview: today's numbers + start ---------- */
  overview() {
    this.sess = null;
    document.body.classList.remove("rv-on");
    const S = SRS(), ws = wbWords(), cs = srsCardsLocal(), td = today(), p = progLocal();
    const root = this.root;
    const note = user ? "" : '<p class="rv-note">' + ic("info") + "<span>Your reviews are saved on this device. " +
      '<button class="cl-linkbtn" id="rv-signin">Sign in</button> to keep them on every device.</span></p>';
    if (!ws.length) {
      root.innerHTML = '<div class="cl-panel">' + blank("star", "Your wordbook is empty",
        "Tap any word while you read and press ☆ — it comes back here the next day, then again just before you’d forget it.",
        '<a class="cl-btn cl-btn--primary" href="./hsk1">' + ic("book-open") + "Start reading</a>") + "</div>" + note;
      return this.bindNote();
    }
    const q = S.queue(ws, cs, td), log = (p.rv || {})[td] || [0, 0, 0];
    const w30 = S.logStats(p.rv, td, 30), st = S.streak(S.studyDays(p), td);
    const retTone = w30.ret == null ? "" : w30.ret >= 85 ? "ok" : w30.ret >= 70 ? "warn" : "bad";
    const rest = q.review + q.relearn;
    let h = '<div class="cl-tiles">' +
      tTile("layers", "Due today", q.total, q.total ? [q.fresh ? q.fresh + " new" : "", rest ? rest + " to review" : ""].filter(Boolean).join(" · ") : "All caught up", q.total ? "" : "ok") +
      tTile("check-check", "Done today", log[0], log[1] ? Math.round(log[2] * 100 / log[1]) + "% remembered" : log[0] ? "New words so far" : "Not yet today", log[0] ? "ok" : "") +
      tTile("brain", "Remembered", w30.ret == null ? "—" : w30.ret + "<small>%</small>",
        w30.r ? "Last 30 days · " + w30.r + " review" + (w30.r === 1 ? "" : "s") : "Shows after your first reviews", retTone) +
      tTile("flame", "Streak", st + "<small>" + (st === 1 ? "day" : "days") + "</small>", st ? "Read or review daily" : "Review today to start", st ? "warn" : "") +
      "</div>";
    if (q.total) {
      const mins = Math.max(1, Math.round(q.total * MIN_PER_CARD));
      h += '<section class="rv-start"><div class="rv-start-b"><span class="rv-k">Today’s review</span>' +
        '<h2><b>' + q.total + "</b> " + (q.total === 1 ? "word" : "words") + " due</h2>" +
        "<p>About " + mins + " min" + (q.fresh ? " · " + q.fresh + " new " + (q.fresh === 1 ? "word" : "words") + " from your wordbook" : "") + "</p></div>" +
        '<div class="rv-start-a"><button class="cl-btn cl-btn--primary cl-btn--lg" id="rv-go">' + ic("play") + "Start review</button>" +
        '<span class="rv-hint"><kbd>Space</kbd> to start</span></div></section>';
    } else {
      const nx = S.nextDue(ws, cs, td);
      h += '<section class="rv-start is-done"><span class="rv-start-i">' + ic("sparkles") + '</span><div class="rv-start-b"><span class="rv-k">Today’s review</span>' +
        "<h2>All caught up</h2><p>" + (nx ? "Next review " + whenTxt(nx.day) + " · " + nx.n + " " + (nx.n === 1 ? "word" : "words") : "Nothing scheduled yet") + "</p></div>" +
        '<div class="rv-start-a"><a class="cl-btn" href="./wordbook">' + ic("star") + "My wordbook</a>" +
        '<a class="cl-btn cl-btn--primary" href="./hsk1">' + ic("book-open") + "Keep reading</a></div></section>";
    }
    const fc = S.forecast(ws, cs, td, 7), mx = Math.max(1, ...fc);
    h += '<section class="cl-panel"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Coming up <span class="zh">接下来</span></h2>' +
      '<span class="cl-sub">' + ws.length + " words in your wordbook · " + Object.keys(cs).filter((z) => ws.some((w) => w.z === z)).length + " started</span></div></header>" +
      '<div class="rv-fc" role="list">' + fc.map((n, i) => {
        const d = addDays(td, i), lbl = i === 0 ? "Today" : i === 1 ? "Tmrw" : WD[parseDay(d).getDay()];
        return '<div class="rv-fc-d' + (i === 0 ? " is-today" : "") + '" role="listitem" aria-label="' + esc((i === 0 ? "Today" : nice(d, true)) + ": " + n) + '">' +
          '<span class="rv-fc-n">' + (n || "") + '</span><span class="rv-fc-bar"><i style="height:' + (n ? Math.max(14, Math.round(n * 100 / mx)) : 0) + '%"></i></span>' +
          '<span class="rv-fc-l">' + lbl + "</span></div>";
      }).join("") + "</div></section>" + note;
    root.innerHTML = h;
    const go = $("#rv-go", root);
    if (go) go.addEventListener("click", () => this.start());
    this.bindNote();
  },
  bindNote() {
    const b = $("#rv-signin", this.root);
    if (b) b.addEventListener("click", () => C.openSignin());
  },

  /* ---------- session ---------- */
  start(saved) {
    const S = SRS(), q = S.queue(wbWords(), srsCardsLocal(), today());
    const base = saved || { day: today(), uid: user ? user.uid : "", done: 0, first: {}, grades: { 1: 0, 2: 0, 3: 0, 4: 0 }, t0: Date.now() };
    this.sess = Object.assign(base, { order: q.order.slice(), total: base.done + q.order.length });
    document.body.classList.add("rv-on");
    if (!this.sess.order.length) return this.summary();
    this.root.innerHTML = '<div class="rv-sess">' +
      '<div class="rv-bar">' + tip("End the session (Esc)", '<button class="cl-btn cl-btn--ghost cl-btn--sm rv-exit" id="rv-exit">' + ic("x") + "<span>End</span></button>") +
      '<div class="rv-prog" role="progressbar" aria-label="Words done" aria-valuemin="0"><i></i></div>' +
      '<span class="rv-count" id="rv-count"></span></div>' +
      '<article class="rv-card" id="rv-card"></article>' +
      '<div class="rv-act" id="rv-act"></div>' +
      '<p class="rv-keys">' + ic("keyboard") + "<span><kbd>Space</kbd> show answer, then Good</span><span><kbd>1</kbd>–<kbd>4</kbd> grade</span>" +
      "<span><kbd>R</kbd> play again</span><span><kbd>Esc</kbd> end</span></p></div>";
    $("#rv-exit").addEventListener("click", () => this.end());
    this.next();
    window.scrollTo({ top: 0, behavior: "auto" });
  },
  next() {
    const s = this.sess;
    this.saveSession();
    if (!s.order.length) return this.summary();
    const z = s.order.shift();
    s.cur = z; s.open = false;
    const w = wbWords().find((x) => x.z === z) || { z, p: "", e: "" };
    s.w = w;
    const c = srsCardsLocal()[z];
    const tag = !c || !c.t ? ["New", "rv-tag-new"] : c.r === 0 ? ["Again", "rv-tag-again"] : ["Review", "rv-tag-rev"];
    const pr = $(".rv-prog", this.root);
    pr.setAttribute("aria-valuemax", s.total); pr.setAttribute("aria-valuenow", s.done);
    $("i", pr).style.width = (s.total ? Math.round(s.done * 100 / s.total) : 0) + "%";
    $("#rv-count").innerHTML = "<b>" + s.done + "</b> / " + s.total;
    const card = $("#rv-card");
    card.className = "rv-card";
    card.innerHTML = '<div class="rv-card-top"><span class="cl-badge rv-tag ' + tag[1] + '">' + tag[0] + "</span>" +
      tip("Play (R)", '<button class="rv-say" id="rv-say" aria-label="Play the word">' + ic("volume-2") + "</button>") + "</div>" +
      '<div class="rv-z" lang="zh-CN">' + esc(z) + "</div>" +
      '<div class="rv-ans" id="rv-ans" aria-hidden="true"><div class="rv-ans-in">' +
      '<div class="rv-py">' + esc(w.p || "") + '</div><div class="rv-en">' + esc(w.e || "") + "</div>" +
      (w.n && !w.x ? this.lessonSrc(w, "rv-lesson") : "") +
      '<div class="rv-exslot" id="rv-exslot">' + this.exHtml(w) + "</div></div></div>";
    void card.offsetWidth; card.classList.add("is-in");
    $("#rv-say").addEventListener("click", () => this.say());
    this.bindEx();
    const act = $("#rv-act");
    act.className = "rv-act";
    act.innerHTML = '<button class="rv-show" id="rv-show">' + ic("eye") + "Show answer<kbd>Space</kbd></button>";
    $("#rv-show").addEventListener("click", () => this.reveal());
    $("#rv-show").focus({ preventScroll: true });
    if (!w.x) this.lazyEx(w);
  },
  /** "From your lesson on Dec 2" — a word that came from a teacher's lesson notes links back to the note. */
  lessonSrc(w, cls) {
    return '<a class="' + cls + '" href="./homework?note=' + encodeURIComponent(w.n) + '">' + ic("notebook-text") + "From your lesson " + esc(w.nd ? onDay(w.nd) : "notes") + "</a>";
  },
  exHtml(w, borrowed) {
    if (!w.x) return "";
    if (w.n && !borrowed) {
      return '<figure class="rv-ex"><p class="rv-ex-zh" lang="zh-CN">' + markWord(w.x, w.z) + "</p>" + (w.xe ? '<p class="rv-ex-en">' + esc(w.xe) + "</p>" : "") +
        '<figcaption><span class="rv-ex-src">' + this.lessonSrc(w, "rv-ex-lesson") + "</span></figcaption></figure>";
    }
    const from = slugTitle(w.s);
    return '<figure class="rv-ex"><p class="rv-ex-zh" lang="zh-CN">' + markWord(w.x, w.z) + "</p>" +
      (w.xe ? '<p class="rv-ex-en">' + esc(w.xe) + "</p>" : "") +
      '<figcaption><span class="rv-ex-src">' + ic("book-open") + (w.s && from ? (borrowed ? "Example from " : "Saved from ") + '<a href="./texts/' + esc(w.s) + '">' + esc(from) + "</a>" : "Example") + "</span>" +
      (w.s && w.k != null ? '<button class="cl-btn cl-btn--ghost cl-btn--sm" data-sent="' + esc(w.s + "/" + w.k) + '" aria-label="Play the sentence">' + ic("volume-2") + '<span class="rv-sent-l">Sentence</span></button>' : "") +
      "</figcaption></figure>";
  },
  bindEx() {
    const b = $("[data-sent]", this.root);
    if (b) b.addEventListener("click", () => playUrl(ROOT + "audio/" + b.getAttribute("data-sent") + ".mp3", this.sess && this.sess.w && this.sess.w.x));
  },
  /** Words starred before sentences were kept: borrow the first example sentence from the site's corpus. */
  async lazyEx(w) {
    const d = await wordExamples();
    const e = d && d.w && d.w[w.z];
    if (!e || !e.ex || !e.ex.length || !this.sess || this.sess.cur !== w.z) return;
    const s = d.s[e.ex[0]];
    if (!s) return;
    const ex = { z: w.z, x: s[0].map((t) => t[0]).join(""), xe: s[1], s: s[2] };
    const slot = $("#rv-exslot");
    if (slot) { slot.innerHTML = this.exHtml(ex, true); this.bindEx(); }
  },
  say() { if (this.sess && this.sess.cur) playUrl(ROOT + "audio/w/" + encodeURIComponent(this.sess.cur) + ".mp3", this.sess.cur); },
  reveal() {
    const s = this.sess;
    if (!s || s.open || !s.cur) return;
    s.open = true;
    $("#rv-card").classList.add("is-open");
    $("#rv-ans").setAttribute("aria-hidden", "false");
    const S = SRS(), pv = S.preview(srsCardsLocal()[s.cur], today());
    const act = $("#rv-act");
    act.classList.add("is-open");
    act.innerHTML = '<div class="rv-grades" role="group" aria-label="How well did you know it?">' + GRADES.map(([g, l, cls]) =>
      '<button class="rv-g ' + cls + '" data-g="' + g + '"><b>' + l + "</b><span>" + S.fmtIvl(pv[g - 1]) + "</span><kbd>" + g + "</kbd></button>").join("") + "</div>";
    $$("[data-g]", act).forEach((b) => b.addEventListener("click", () => this.rate(+b.getAttribute("data-g"))));
    $("[data-g='3']", act).focus({ preventScroll: true });
    this.say();
  },
  rate(g) {
    const s = this.sess;
    if (!s || !s.open || !s.cur || this.busy) return;
    this.busy = true;
    const S = SRS(), td = today(), z = s.cur;
    const loc = LS.get("rcd-srs", {}), cs = loc.c || {};
    const before = cs[z], wasReview = !!(before && before.t && before.r > 0);
    const nc = S.grade(before, g, td);
    cs[z] = nc;
    LS.set("rcd-srs", Object.assign(loc, { c: cs }, user ? { uid: user.uid } : { dirty: 1 }));
    const p = progLocal();
    p.rv = S.logGrade(p.rv, td, wasReview, g);
    LS.set("rcd-progress", p);
    document.dispatchEvent(new CustomEvent("rcd-changed"));   // auth.js pushes the log; the menu count repaints
    if (user) this.saveCard(z, nc);
    if (!(z in s.first)) s.first[z] = g;
    s.grades[g] = (s.grades[g] || 0) + 1;
    if (g === 1) s.order.splice(Math.min(3, s.order.length), 0, z);
    else s.done++;
    this.queueSummary();
    const btn = $("[data-g='" + g + "']", this.root);
    if (btn) btn.classList.add("is-hit");
    setTimeout(() => { this.busy = false; this.next(); }, 140);
  },
  saveCard(z, nc) {
    const uid = user.uid;
    setDoc(doc(db(), "srs", uid), { c: { [z]: nc }, upd: new Date().toISOString() }, { merge: true }).catch((e) => {
      console.warn("review save failed", e);
      // kept locally and marked: auth.js merges it into the account on the next page load
      const l = LS.get("rcd-srs", {}); l.dirty = 1; LS.set("rcd-srs", l);
      if (!this.warned) { this.warned = true; toast("Couldn't reach your account — reviews are kept on this device for now", true); }
    });
  },
  queueSummary() {
    if (!user) return;
    clearTimeout(this.sumT);
    this.sumT = setTimeout(() => this.flush(), 4000);
  },
  async flush() {
    clearTimeout(this.sumT);
    if (!user) return;
    try {
      if (!this.enr) this.enr = await qAll("enrollments", "studentId", user.uid);
      await pushReviewSummary(this.enr);
    } catch (e) { console.warn("review summary failed", e); }
  },
  end() {
    const s = this.sess;
    if (!s) return;
    if (s.done || Object.keys(s.first).length) return this.summary();
    this.clearSession();
    this.overview();
  },
  saveSession() {
    const s = this.sess;
    if (!s) return;
    try {
      sessionStorage.setItem(SESS_KEY, JSON.stringify({ day: s.day, uid: s.uid, done: s.done, first: s.first, grades: s.grades, t0: s.t0 }));
    } catch (e) {}
  },
  loadSession() {
    try {
      const v = JSON.parse(sessionStorage.getItem(SESS_KEY));
      if (v && v.day === today() && v.uid === (user ? user.uid : "")) return v;
    } catch (e) {}
    this.clearSession();
    return null;
  },
  clearSession() { try { sessionStorage.removeItem(SESS_KEY); } catch (e) {} },

  /* ---------- summary ---------- */
  summary() {
    const s = this.sess, S = SRS();
    this.saveSession();
    this.flush();
    document.body.classList.add("rv-on");
    const zs = Object.keys(s.first), n = zs.length;
    const right = zs.filter((z) => s.first[z] !== 1).length;
    const acc = n ? Math.round(right * 100 / n) : 0;
    const ws = wbWords(), cs = srsCardsLocal(), td = today();
    const left = S.queue(ws, cs, td).total, nx = S.nextDue(ws, cs, td);
    const st = S.streak(S.studyDays(progLocal()), td);
    const mins = Math.max(1, Math.round((Date.now() - (s.t0 || Date.now())) / 60000));
    const tot = GRADES.reduce((a, [g]) => a + (s.grades[g] || 0), 0) || 1;
    const missed = zs.filter((z) => s.first[z] === 1).map((z) => ws.find((w) => w.z === z) || { z });
    let h = '<div class="rv-done"><div class="rv-done-h"><span class="rv-done-i">' + ic("circle-check") + "</span>" +
      "<div><h2>" + (left ? "Good stopping point" : "Session complete") + ' <span class="zh">' + (left ? "休息一下" : "完成") + "</span></h2>" +
      "<p>" + n + " " + (n === 1 ? "word" : "words") + " reviewed · " + mins + " min" + (left ? " · " + left + " still due today" : "") + "</p></div></div>" +
      '<div class="cl-tiles cl-tiles3">' +
      tTile("check-check", "Reviewed", n + "<small>" + (n === 1 ? "word" : "words") + "</small>", tot > n ? tot + " answers, repeats included" : "One answer each", "ok") +
      tTile("target", "Accuracy", acc + "<small>%</small>", right + " of " + n + " right first time", acc >= 85 ? "ok" : acc >= 60 ? "warn" : "bad") +
      tTile("calendar-clock", "Next review", left ? "Today" : nx ? nice(nx.day) : "—",
        left ? left + " more " + (left === 1 ? "word" : "words") + " waiting" : nx ? nx.n + " " + (nx.n === 1 ? "word" : "words") : "Nothing scheduled", "") + "</div>" +
      '<section class="cl-panel cl-pad rv-mix"><h3 class="cl-h3">How it went</h3><div class="rv-mixbar" aria-hidden="true">' +
      GRADES.map(([g, , cls]) => s.grades[g] ? '<i class="' + cls + '" style="flex:' + s.grades[g] + '"></i>' : "").join("") + "</div>" +
      '<ul class="rv-legend">' + GRADES.map(([g, l, cls]) => '<li class="' + cls + '"><i></i>' + l + " <b>" + (s.grades[g] || 0) + "</b></li>").join("") + "</ul></section>";
    if (missed.length) {
      h += '<section class="cl-panel cl-pad"><h3 class="cl-h3">Worth another look</h3><div class="rv-missed">' + missed.map((w) =>
        '<button class="rv-mw" data-say="' + esc(w.z) + '"><b lang="zh-CN">' + esc(w.z) + "</b><span>" + esc(w.p || "") + "</span><i>" + esc(w.e || "") + "</i></button>").join("") + "</div></section>";
    }
    h += '<p class="rv-streak' + (st ? " on" : "") + '">' + ic("flame") + "<span>" + (st ? "<b>" + st + "-day streak.</b> Reviewing counts, just like reading." : "Review or read tomorrow to start a streak.") + "</span></p>" +
      // a listening game over the same wordbook words (assets/games.js)
      '<div class="gm-strip-link">' + ic("audio-lines") + "<span><b>Still warm?</b> Hear your wordbook words in a quick listening game.</span>" +
      '<a class="cl-btn cl-btn--sm" href="./tones?src=wb&level=word">Tone game</a><a class="cl-btn cl-btn--sm" href="./dictation?src=wb">Dictation</a></div>' +
      '<div class="rv-done-a">' + (left ? '<button class="cl-btn cl-btn--primary cl-btn--lg" id="rv-more">' + ic("repeat") + "Keep going (" + left + ")</button>" : "") +
      '<button class="cl-btn ' + (left ? "" : "cl-btn--primary ") + 'cl-btn--lg" id="rv-fin">' + ic("check") + "Done</button>" +
      '<a class="cl-btn cl-btn--ghost cl-btn--lg" href="./wordbook">' + ic("star") + "Wordbook</a></div></div>";
    this.root.innerHTML = h;
    $$("[data-say]", this.root).forEach((b) => b.addEventListener("click", () => playUrl(ROOT + "audio/w/" + encodeURIComponent(b.getAttribute("data-say")) + ".mp3", b.getAttribute("data-say"))));
    $("#rv-fin").addEventListener("click", () => { this.clearSession(); this.overview(); window.scrollTo({ top: 0 }); });
    const more = $("#rv-more");
    if (more) more.addEventListener("click", () => { this.clearSession(); this.start(); });
    this.sess = Object.assign(s, { finished: true });
    (more || $("#rv-fin")).focus({ preventScroll: true });
  },

  onKey(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t && (t.closest("input, textarea, select, [contenteditable], sl-dialog, .cl-modal") )) return;
    if (document.querySelector("sl-dialog[open], .cl-modal, #auth-modal.show")) return;
    const s = this.sess, k = e.key;
    if (!s) {
      if ((k === " " || k === "Enter") && $("#rv-go")) { if (t && t.closest && t.closest("a, button") && t.id !== "rv-go") return; e.preventDefault(); this.start(); }
      return;
    }
    if (s.finished) return;
    if (k === "Escape") { e.preventDefault(); return this.end(); }
    if (k === "r" || k === "R") { e.preventDefault(); return this.say(); }
    if (!s.open) {
      if (k === " " || k === "Enter") { e.preventDefault(); this.reveal(); }
      return;
    }
    if (k >= "1" && k <= "4") { e.preventDefault(); return this.rate(+k); }
    if (k === " ") { e.preventDefault(); this.rate(3); }
  },
};

/* ================= TEACHER (/teacher) ================= */
const ST_ORDER = [["done", "Done"], ["part", "In progress"], ["todo", "Not started"], ["late", "Overdue"], ["future", "Upcoming"]];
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
      await Promise.all([slReady(), this.load()]);
    } catch (e) { fail(e); root.innerHTML = '<p class="cl-empty">Couldn\'t load. Please refresh.</p>'; return; }
    finally { root.removeAttribute("aria-busy"); }
    const tabs = [["progress", "chart-column", "Progress"], ["notes", "notebook-text", "Notes"], ["assign", "calendar-plus", "Assign"], ["library", "library", "Library"], ["students", "users", "Students"]];
    root.innerHTML = '<nav class="cl-tabs" id="cl-tabs" aria-label="Teacher dashboard">' +
      tabs.map(([k, i, l]) => '<button data-tab="' + k + '">' + ic(i) + "<span>" + l + "</span>" +
        (k === "library" || k === "students" || k === "notes" ? '<span class="cl-count" data-count="' + k + '"></span>' : "") + "</button>").join("") + "</nav>" +
      '<div id="cl-pane"></div>';
    $$("#cl-tabs button").forEach((b) => b.addEventListener("click", () => this.show(b.getAttribute("data-tab"))));
    const h = location.hash.replace("#", "");
    this.show(tabs.some((t) => t[0] === h) ? h : (this.students.length ? "progress" : "students"));
    // from an inbox notification: /teacher?a=<assignmentId> opens that homework
    const qa = new URLSearchParams(location.search).get("a");
    if (qa) {
      history.replaceState(null, "", location.pathname + location.hash);
      if (this.asg.some((x) => x.id === qa)) this.detail(qa);
      else toast("That homework was deleted", true);
    }
  },
  tName() { return clip(this.me.name || nameOf(user), 80); },
  /** notifications to students, from this teacher */
  notify(list) { return notify(list, this.tName()); },
  async load() {
    const uid = user.uid;
    const [cls, inv, enr, tpl, asg, subs, notes, texts] = await Promise.all([
      qAll("classes", "teacherId", uid), qAll("invites", "teacherId", uid), qAll("enrollments", "teacherId", uid),
      qAll("templates", "teacherId", uid), qAll("assignments", "teacherId", uid), qAll("submissions", "teacherId", uid),
      qAll("notes", "teacherId", uid), qAll("texts", "teacherId", uid)]);
    if (!cls.length) {
      // 第一次进来:自动建一个班 + 邀请码。同一批写入:登录后页面会自动刷新一次,
      // 分两次写的话刷新可能正好打断在中间,留下一个没有邀请码的班
      const ref = doc(col("classes"));
      const c = { teacherId: uid, name: "My students", code: rid(6), created: new Date().toISOString() };
      const b = writeBatch(db());
      b.set(ref, c);
      b.set(doc(db(), "invites", c.code), this.inviteData(ref.id, c.name));
      await b.commit();
      cls.push(Object.assign({ id: ref.id }, c));
      inv.push({ id: c.code, classId: ref.id, teacherId: uid });
    }
    // 自愈:以前被打断过(或邀请码文档丢了)的班,补一个能用的邀请码
    await this.repairInvites(cls, inv);
    this.classes = cls.sort((a, b) => a.created.localeCompare(b.created));
    this.invites = inv;
    this.students = enr.sort((a, b) => a.name.localeCompare(b.name));
    this.templates = tpl.sort((a, b) => (a.order || 0) - (b.order || 0) || a.created.localeCompare(b.created));
    this.asg = asg;
    this.notes = notes;
    this.texts = texts.sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    this.subs = {};
    subs.forEach((s) => { this.subs[s.id] = s; });
  },
  inviteData(classId, className) {
    return { classId, teacherId: user.uid, className, teacherName: this.me.name || nameOf(user) };
  },
  /** A class whose invites/{code} doc is missing gets one: the same code if it's still free, else a new code
   *  (written together with the class's new code). Errors are logged, never block the dashboard. */
  async repairInvites(cls, inv) {
    for (const c of cls) {
      if (c.code && inv.some((i) => i.id === c.code && i.classId === c.id)) continue;
      try {
        let code = c.code;
        const taken = code ? (await getDoc(doc(db(), "invites", code))).exists() : true;
        const b = writeBatch(db());
        if (taken) { code = rid(6); b.update(doc(db(), "classes", c.id), { code }); }
        b.set(doc(db(), "invites", code), this.inviteData(c.id, c.name));
        await b.commit();
        c.code = code;
        inv.push({ id: code, classId: c.id, teacherId: user.uid });
      } catch (e) { console.warn("invite repair failed", c.id, e); }
    }
  },
  show(tab) {
    Folio.stop();
    this.tab = tab;
    history.replaceState(null, "", "#" + tab);
    $$("#cl-tabs button").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    const cnt = { library: this.templates.length, students: this.students.length, notes: (this.notes || []).length };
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
          '<div class="cl-sname"><a class="cl-sname-a" href="./inbox?with=' + encodeURIComponent(s.studentId) + '" title="Message ' + esc(s.name) + '">' +
          "<b>" + esc(s.name) + "</b>" + ic("message-square", "cl-sname-ic") + "</a><span>" + (s.email ? esc(s.email) : "") + "</span></div>" +
          iconBtn("audio-lines", "Recordings — " + s.name, 'data-folio="' + esc(s.studentId) + '"', "fo-open") + "</div>" +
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
    if (studs.length) h += this.reviewPanel(studs);
    pane.innerHTML = h;
    this.bindClassSelect(pane, () => this.tab_progress(pane));
    const fut = $("#cl-fut", pane);
    onChange(fut, () => { this.showFuture = fut.checked; this.tab_progress(pane); });
    $$("[data-a]", pane).forEach((b) => b.addEventListener("click", () => this.detail(b.getAttribute("data-a"))));
    $$("[data-folio]", pane).forEach((b) => b.addEventListener("click", () => this.folio(b.getAttribute("data-folio"))));
    this.bindTabLinks(pane);
  },
  /* ---------- word review: one row per student, from the summary the student keeps on their enrollment ---------- */
  reviewPanel(studs) {
    const S = SRS(), td = today();
    const days = Array.from({ length: 7 }, (_, i) => addDays(td, i - 6));
    let h = '<section class="cl-panel rv-tp"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Word review <span class="zh">复习</span></h2>' +
      '<span class="cl-sub">Daily review of each student’s wordbook — counts only, never the words</span></div></header>' +
      '<div class="rv-trow rv-thdr" aria-hidden="true"><span>Student</span><span>Due today</span><span>Reviewed · 7 days</span><span>Remembered</span><span>Streak</span><span>Last review</span></div>';
    studs.forEach((st) => {
      const v = S && st.rv ? S.fromSummary(st.rv, td) : null;
      const log = (st.rv && st.rv.log) || {};
      const who = '<div class="cl-sid">' + avatar(st.name) + '<div class="cl-sname"><b>' + esc(st.name) + "</b><span>" +
        (v ? v.words + (v.words === 1 ? " word" : " words") + " in wordbook" : esc(st.email || "")) + "</span></div></div>";
      if (!v) {
        h += '<div class="rv-trow is-empty">' + who + '<span class="rv-tnone">' + ic("history") + "Hasn’t reviewed words yet</span></div>";
        return;
      }
      const mx = Math.max(1, ...days.map((d) => (log[d] || [0])[0]));
      const spark = '<span class="rv-spark" aria-hidden="true">' + days.map((d) => {
        const n = (log[d] || [0])[0];
        return '<i style="height:' + (n ? Math.max(18, Math.round(n * 100 / mx)) : 6) + '%"' + (n ? "" : ' class="z"') + "></i>";
      }).join("") + "</span>";
      const ret = v.ret == null ? '<span class="cl-dash">—</span>'
        : tip(v.retN + " review" + (v.retN === 1 ? "" : "s") + " in the last 30 days", '<span class="cl-score sc-' + scoreCls(v.ret) + '">' + v.ret + "%</span>");
      h += '<div class="rv-trow">' + who +
        '<span class="rv-tc" data-l="Due today"><b class="' + (v.due ? "" : "is-zero") + '">' + v.due + "</b></span>" +
        '<span class="rv-tc" data-l="Reviewed · 7 days">' + spark + "<b>" + v.r7 + "</b></span>" +
        '<span class="rv-tc" data-l="Remembered">' + ret + "</span>" +
        '<span class="rv-tc" data-l="Streak"><span class="cl-m cl-m-streak' + (v.streak ? " on" : "") + '">' + ic("flame") + "<b>" + v.streak + "</b></span></span>" +
        '<span class="rv-tc rv-tlast" data-l="Last review">' + (v.last ? nice(v.last) : "—") + "</span></div>";
    });
    return h + "</section>";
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
      if (t.type === "tones" && r) h += toneResultHtml(t, r);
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
            '<div class="cl-sent-a">' + (t.tx ? '<button class="cl-play" data-tts="' + esc(t.lines[k] || "") + '">' : '<button class="cl-play" data-ref="' + esc(t.slug + "/" + si) + '">') + ic("volume-2") + "Model</button>" +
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
    $$("[data-tts]", m).forEach((b) => b.addEventListener("click", () => ttsSay(b.getAttribute("data-tts"))));
    $$("[data-rec]", m).forEach((b) => b.addEventListener("click", () => playRec(b.getAttribute("data-rec"), b)));
    const fbBtn = $("#cl-fb-save", m);
    fbBtn.addEventListener("click", () => busy(fbBtn, "Saving…", async () => {
      try {
        const fb = $("#cl-fb", m).value.trim();
        const changedFb = fb !== (a.feedback || "");
        await updateDoc(doc(db(), "assignments", aid), { feedback: fb, feedbackAt: new Date().toISOString() });
        a.feedback = fb; toast("Comment saved");
        // a new comment (not a re-save of the same text) -> the student hears about it
        if (fb && changedFb) await this.notify([{ to: a.studentId, id: "fb_" + aid + "_" + hash36(fb),
          data: { type: "feedback", cid: a.classId, aid, title: clip(a.title, 200), text: clip(fb, 300) } }]);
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
        this.notify([{ to: a.studentId, id: "mv_" + aid + "_" + a.date, data: { type: "moved", cid: a.classId, aid, title: clip(a.title, 200), date: a.date } }]);
      } catch (err) { fail(err); }
      finally { el.disabled = false; el.classList.remove("is-busy"); }
    });
    const delBtn = $("#cl-del", m);
    delBtn.addEventListener("click", async () => {
      if (!(await this.confirmDlg({ title: "Delete this homework?", danger: true, ok: "Delete",
        body: "“" + esc(a.title) + "” for " + esc(this.studentName(a.studentId)) + " is removed, and so are their results for it." }))) return;
      return busy(delBtn, "Deleting…", async () => {
        try {
          // tell the student first (only if they could already see it)
          if (a.date <= today()) await this.notify([{ to: a.studentId, id: "del_" + aid, data: { type: "deleted", cid: a.classId, title: clip(a.title, 200) } }]);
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
  modal(...x) { return Dlg.modal(...x); },
  confirmDlg(o) { return Dlg.confirmDlg(o); },
  promptDlg(o) { return Dlg.promptDlg(o); },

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
          const rv = SRS() && s.rv ? SRS().fromSummary(s.rv, today()) : null;
          return '<div class="cl-rrow"><div class="cl-sid">' + avatar(s.name) + '<div class="cl-sname"><b>' + esc(s.name) + "</b><span>" + esc(s.email) + "</span></div></div>" +
            '<div class="cl-rmeta"><span>' + ic("book-open") + all.length + " homework</span>" +
            (rv ? '<span title="Word review: due today · remembered (30 days)">' + ic("repeat") + rv.due + " due" + (rv.ret != null ? " · " + rv.ret + "%" : "") + "</span>" : "") +
            "<span>" + ic("clock") +
            (last ? "Active " + nice(last.slice(0, 10)) : "Joined " + nice(s.joined.slice(0, 10))) + "</span></div>" +
            '<div class="cl-rbtn">' + iconBtn("audio-lines", "Recordings — " + s.name, 'data-folio="' + esc(s.studentId) + '"') + iconBtn("notebook-pen", "Write a lesson note for " + s.name, 'data-snote="' + s.id + '"') +
            iconLink("message-square", "Message " + s.name, "./inbox?with=" + encodeURIComponent(s.studentId)) +
            iconBtn("pencil", "Rename " + s.name, 'data-sname="' + s.id + '"') +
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
          const b = writeBatch(db());
          b.set(doc(db(), "invites", code), this.inviteData(c.id, c.name));
          b.update(doc(db(), "classes", c.id), { code });
          if (c.code) b.delete(doc(db(), "invites", c.code));
          await b.commit();
          c.code = code; this.tab_students(pane); toast("New code: " + code);
        } catch (e) { fail(e); }
      });
    }));
    $$("[data-snote]", pane).forEach((b) => b.addEventListener("click", () => this.noteEditor(null, b.getAttribute("data-snote"))));
    $$("[data-folio]", pane).forEach((b) => b.addEventListener("click", () => this.folio(b.getAttribute("data-folio"))));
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
        try {
          // the notification needs the enrollment (rules check the class), so it goes first
          const cn = this.className(s.classId);
          await this.notify([{ to: s.studentId, id: "rm_" + s.id + "_" + hash36(s.joined || ""), data: { type: "removed", cid: s.classId, title: clip(cn, 200) } }]);
          await deleteDoc(doc(db(), "enrollments", s.id)); this.students = this.students.filter((x) => x !== s); this.show("students");
        }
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
          const b = writeBatch(db());
          b.set(ref, c);
          b.set(doc(db(), "invites", c.code), this.inviteData(ref.id, c.name));
          await b.commit();
          this.classes.push(Object.assign({ id: ref.id }, c)); this.tab_students(pane);
        } catch (e) { fail(e); }
      });
    });
  },

  /* ---------- Library (templates) ---------- */
  tab_library(pane) {
    let h = '<div class="cl-pagebar"><div><h2 class="cl-h">Homework library <span class="zh">作业库</span></h2>' +
      '<p class="cl-muted">Build homework once, assign it to anyone, any day.</p></div>' +
      '<div class="cl-pagebar-a"><button class="cl-btn" data-txnew>' + ic("pencil") + "Write your own text</button>" +
      '<button class="cl-btn cl-btn--primary" id="cl-newtpl">' + ic("plus") + "New homework</button></div></div>";
    if (!this.templates.length) {
      h += '<div class="cl-panel">' + blank("library", "Your library is empty",
        "Make your first homework: pick a reading — the site’s or one you wrote — then choose reading, read-aloud sentences and a word quiz.") + "</div>";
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
    h += this.textsSec();
    pane.innerHTML = h;
    this.bindTexts(pane);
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
  /** Homework editor. opts.tx = start on that text of the teacher's own (Library → "Make homework"). */
  async editor(tpl, opts) {
    opts = opts || {};
    const pane = $("#cl-pane");
    const own0 = opts.tx && (this.texts || []).find((x) => x.id === opts.tx);
    const draft = tpl ? JSON.parse(JSON.stringify(tpl)) : { title: own0 ? own0.title : "Homework " + (this.templates.length + 1), note: "", tasks: [] };
    this.markTab("library");
    skeleton(pane, "editor");
    const cat = await catalog();
    pane.removeAttribute("aria-busy");
    const bySlug = {};
    cat.forEach((t) => { bySlug[t.s] = t; });
    let level = 0, q = "", pick = null;
    // src: "site" readings, the teacher's "own" texts, or a "tones" drill; pickT = the own text being added
    let src = own0 ? "own" : "site", pickT = own0 ? own0.id : null;
    // the tone drill being set up (Tone drill tab); tkeys = the patterns there are words for (tone-combos.json)
    const td = { mode: "combos", pats: ["2-3", "3-2"], ans: "pick", n: 10, syl: 0 };
    let tkeys = null;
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
      const nOwn = (self.texts || []).length;
      if (!pick && !pickT) {
        h += '<div class="tx-src" role="group" aria-label="Readings">' +
          '<button class="tx-src-b' + (src === "site" ? " on" : "") + '" data-src="site" aria-pressed="' + (src === "site") + '">' + ic("library") + "Site readings</button>" +
          '<button class="tx-src-b' + (src === "own" ? " on" : "") + '" data-src="own" aria-pressed="' + (src === "own") + '">' + ic("pencil") + "My texts" +
          (nOwn ? '<span class="tx-src-n">' + nOwn + "</span>" : "") + "</button>" +
          '<button class="tx-src-b' + (src === "tones" ? " on" : "") + '" data-src="tones" aria-pressed="' + (src === "tones") + '">' + ic("audio-lines") + "Tone drill</button></div>";
      }
      if (pickT) h += self.ownPickHtml(pickT);
      else if (src === "own") h += self.ownListHtml();
      else if (src === "tones") h += toneEdHtml(td, tkeys);
      else if (!pick) {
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
      if (up) up.addEventListener("click", () => { keep(); pick = null; pickT = null; draw(); });
      $$("[data-src]").forEach((b) => b.addEventListener("click", () => {
        keep(); src = b.getAttribute("data-src"); draw();
        if (src === "tones" && !tkeys) toneKeys().then((k) => { tkeys = k; if (src === "tones") draw(); }).catch(fail);
      }));
      bindToneEd(td, tkeys, () => { keep(); draw(); }, () => {
        keep();
        if (td.mode === "combos" && !td.pats.length) return toast("Tick at least one pattern", true);
        draft.tasks.push(td.mode === "pairs" ? { type: "tones", mode: "pairs", syl: td.syl, n: td.n, title_zh: "最小对立词" }
          : { type: "tones", mode: "combos", pats: td.pats.slice(), ans: td.ans, n: td.n, title_zh: "声调组合" });
        draw();
        toast("Added to the homework");
      });
      $$("[data-pickt]").forEach((b) => b.addEventListener("click", () => { keep(); pickT = b.getAttribute("data-pickt"); draw(); }));
      const wr = $("[data-txnew-ed]");
      if (wr) wr.addEventListener("click", () => self.textEditor(null));
      const addT = $("#cl-addt");
      if (addT) addT.addEventListener("click", () => {
        keep();
        const r = self.ownTasks(pickT, cat);
        if (!r.length) return toast("Tick at least one task", true);
        draft.tasks.push(...r);
        pickT = null; draw();
        toast("Added to the homework");
      });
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
    if (go) go.addEventListener("click", () => {
      const lost = this.lostTexts(plan);
      if (lost.length) return toast("“" + lost.join("”, “") + "” uses a text you deleted — edit it in the library first", true);
      return busy(go, "Assigning " + plan.length + "…", async () => {
      try {
        // texts of the teacher's own in this homework: let these students read them (before the homework appears)
        await this.grantTexts(plan);
        const now = new Date().toISOString();
        const made = [];
        for (let i = 0; i < plan.length; i += 400) {
          const b = writeBatch(db());
          plan.slice(i, i + 400).forEach((p) => {
            const ref = doc(col("assignments"));
            const a = { teacherId: user.uid, studentId: p.stud.studentId, classId: p.stud.classId, templateId: p.tpl.id,
              title: p.tpl.title, note: p.tpl.note || "", tasks: p.tpl.tasks, date: p.date,
              due: S.due === "" ? null : addDays(p.date, +S.due), created: now, feedback: "" };
            b.set(ref, a);
            const full = Object.assign({ id: ref.id }, a);
            this.asg.push(full); made.push(full);
          });
          await b.commit();
        }
        // one notification per student for this whole assignment run (asg_<their first assignment id>)
        const per = {};
        made.forEach((a) => { (per[a.studentId] = per[a.studentId] || []).push(a); });
        await this.notify(Object.values(per).map((arr) => {
          arr.sort((x, y) => x.date.localeCompare(y.date));
          const f = arr[0];
          return { to: f.studentId, id: "asg_" + f.id, data: { type: "assigned", cid: f.classId, aid: arr.length === 1 ? f.id : "", n: arr.length,
            title: clip(f.title, 200), text: arr.length > 1 ? clip(arr.map((x) => x.title).join(" · "), 500) : "", date: f.date, due: f.due || null } };
        }));
        toast("Assigned " + plan.length + " homework");
        S.tpls = []; S.studs = [];
        this.show("progress");
      } catch (e) { fail(e); }
      });
    });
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


/* ================= LESSON NOTES (课后笔记) =================
 * notes/{nid} = { teacherId, studentId, classId, tn, date, title, summary, homework, words: [{z,p,e}], sents: [{z,e}], created, updated }
 * The teacher writes them on /teacher (Notes tab, or the pen on a student's row); the student reads them on /homework (?note=<id>).
 * Words reach the student's review without the teacher touching the student's documents (the rules keep srs/ and users/
 * owner-only): the student's own client imports them into the wordbook — new wordbook words are new review cards — on
 * /homework, /review and /inbox, and remembers per note which words it already took (users/{uid}.ln = {nid: [z…]}, cached
 * in rcd-ln). So a reload never adds twice, a word added to the note later still arrives, and a word the student took out
 * of the wordbook stays out. Each imported word keeps its lesson: {z, p, e, n: noteId, nd: lesson date, x?/xe?: a note
 * sentence with the word} — the review card shows "From your lesson on Dec 2". */
const NOTE_MAX = { words: 60, sents: 20, z: 12, p: 60, e: 120, sz: 200, se: 300, title: 120, summary: 4000, homework: 2000 };
const HAN_RE = /[㐀-䶿一-鿿豈-﫿]/;
/** Only Chinese characters (and the name dot) — a word is hanzi, nothing else gets into a wordbook. */
function cleanZ(s) { return Array.from(String(s == null ? "" : s)).filter((c) => HAN_RE.test(c) || c === "·").join("").slice(0, NOTE_MAX.z); }
/** One line of plain text: no markup characters (the wordbook page renders words as HTML), whitespace collapsed, clipped. */
function cleanTxt(s, n) { return clip(String(s == null ? "" : s).replace(/[<>\u0000-\u001f\u007f]/g, " "), n); }
/** A note's words / sentences as the student's client trusts them (the rules can't check inside a list). */
function noteWords(n) {
  const out = [], seen = new Set();
  (Array.isArray(n && n.words) ? n.words : []).slice(0, NOTE_MAX.words).forEach((w) => {
    const z = cleanZ(w && w.z);
    if (!z || seen.has(z)) return;
    seen.add(z);
    out.push({ z, p: cleanTxt(w.p, NOTE_MAX.p), e: cleanTxt(w.e, NOTE_MAX.e) });
  });
  return out;
}
function noteSents(n) {
  return (Array.isArray(n && n.sents) ? n.sents : []).slice(0, NOTE_MAX.sents)
    .map((x) => ({ z: cleanTxt(x && x.z, NOTE_MAX.sz), e: cleanTxt(x && x.e, NOTE_MAX.se) })).filter((x) => x.z);
}
const yearOf = (d) => d && d.slice(0, 4) !== today().slice(0, 4) ? ", " + d.slice(0, 4) : "";
/** "today" · "yesterday" · "on Dec 2" (· ", 2025" in another year) — for the middle of a sentence. */
function onDay(d) {
  if (!d) return "";
  const n = nice(d);
  return /^(Today|Yesterday|Tomorrow)$/.test(n) ? n.toLowerCase() : "on " + n + yearOf(d);
}
const noteTitle = (n) => n.title || "Lesson " + onDay(n.date);
const noteSort = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.created || "").localeCompare(a.created || "");
/** Calendar-leaf date: big day number over the month. */
function dateTile(d, cls) {
  const x = parseDay(d || today());
  return '<span class="nt-date' + (cls ? " " + cls : "") + '" aria-hidden="true"><b>' + x.getDate() + "</b><span>" + MO[x.getMonth()] + "</span></span>";
}
/** Word chips for a note row: the first few words, then "+N". */
function wordChips(ws, max) {
  if (!ws.length) return "";
  return '<span class="nt-chips" lang="zh-CN">' + ws.slice(0, max).map((w) => '<span class="nt-chip">' + esc(w.z) + "</span>").join("") +
    (ws.length > max ? '<span class="nt-chip nt-chip--more" lang="en">+' + (ws.length - max) + "</span>" : "") + "</span>";
}
/** Highlight the note's words inside a sentence (longest first, so 服务员 wins over 服务). */
function markWords(sent, zs) {
  const ws = zs.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!ws.length) return esc(sent);
  const re = new RegExp("(" + ws.map((z) => z.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g");
  return String(sent).split(re).map((part, i) => i % 2 ? "<mark>" + esc(part) + "</mark>" : esc(part)).join("");
}
/** Device text-to-speech for note sentences (they have no recorded audio). */
function ttsSay(text) {
  if (!window.speechSynthesis || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN"; u.rate = 0.9;
  speechSynthesis.speak(u);
}
const sayWord = (z) => playUrl(ROOT + "audio/w/" + encodeURIComponent(z) + ".mp3", z);

/** Lesson words → the student's wordbook (= new review cards). Idempotent; see the comment at the top of this section.
 *  Costs nothing when the cached list of imported words already covers every note. Returns { added, notes }. */
async function importNoteWords(notes) {
  const res = { added: 0, notes: [] };
  if (!user || !notes || !notes.length) return res;
  const uid = user.uid;
  const pending = (ln) => notes.some((n) => { const d = new Set(ln[n.id] || []); return noteWords(n).some((w) => !d.has(w.z)); });
  const cached = LS.get("rcd-ln", {});
  if (cached.uid === uid && !pending(cached.ln || {})) return res;
  const uref = doc(db(), "users", uid);
  const snap = await getDoc(uref);
  const ln = (snap.exists() && snap.data().ln) || {};
  if (!pending(ln)) { LS.set("rcd-ln", { uid, ln }); return res; }
  const list = LS.get("rcd-words", []);
  const have = new Set(list.map((w) => w && w.z));
  const upd = {};
  // oldest lesson first, so the wordbook (and the order new cards come in) follows the lessons
  notes.slice().sort((a, b) => -noteSort(a, b)).forEach((n) => {
    const done = new Set(Array.isArray(ln[n.id]) ? ln[n.id] : []);
    const fresh = noteWords(n).filter((w) => !done.has(w.z));
    if (!fresh.length) return;
    const sents = noteSents(n);
    fresh.forEach((w) => {
      done.add(w.z);
      if (have.has(w.z)) return;           // already in the wordbook (starred before): keep the student's own entry
      have.add(w.z);
      const it = { z: w.z, p: w.p, e: w.e, n: n.id, nd: /^\d{4}-\d{2}-\d{2}$/.test(n.date || "") ? n.date : "" };
      const s = sents.find((x) => x.z.indexOf(w.z) >= 0);
      if (s) { it.x = s.z; if (s.e) it.xe = s.e; }
      list.push(it);
      res.added++;
    });
    upd[n.id] = Array.from(done).slice(-2 * NOTE_MAX.words);
    res.notes.push(n);
  });
  LS.set("rcd-words", list);
  await setDoc(uref, { words: list, ln: upd, updated: new Date().toISOString() }, { merge: true });
  LS.set("rcd-ln", { uid, ln: Object.assign({}, ln, upd) });
  document.dispatchEvent(new CustomEvent("rcd-changed"));   // the account menu's review count repaints
  return res;
}
function importedToast(r) {
  if (r && r.added) toast(r.added + (r.added === 1 ? " word" : " words") + " from your lesson notes added to your review");
}
/** /review and /inbox: import in the background (after auth.js merged the wordbook); never blocks the page. */
async function importNotesQuietly() {
  if (!user) return null;
  try {
    if (C.synced) await C.synced();
    const notes = await qAll("notes", "studentId", user.uid);
    const r = await importNoteWords(notes);
    importedToast(r);
    return r;
  } catch (e) { console.info("lesson words not imported", e && e.code); return null; }
}

/* ---------- student: the notes section on /homework, the list (?notes=all) and one note (?note=<id>) ---------- */
Object.assign(Student, {
  seenKey() { return "rcd-nseen-" + user.uid; },
  isNew(n) { return !LS.get(this.seenKey(), {})[n.id]; },
  markSeen(n) { const s = LS.get(this.seenKey(), {}); s[n.id] = 1; LS.set(this.seenKey(), s); },
  noteRow(n) {
    const ws = noteWords(n), fresh = this.isNew(n);
    return '<a class="nt-row' + (fresh ? " is-new" : "") + '" href="?note=' + encodeURIComponent(n.id) + '">' + dateTile(n.date) +
      '<span class="nt-row-b"><span class="nt-row-t"><b>' + esc(noteTitle(n)) + "</b>" + (fresh ? '<span class="cl-badge nt-new">New</span>' : "") + "</span>" +
      '<span class="nt-row-m">' + esc(n.tn || "Your teacher") + '<span class="cl-dot"></span>' + nice(n.date, true) + yearOf(n.date) +
      (ws.length ? '<span class="cl-dot"></span>' + ws.length + (ws.length === 1 ? " word" : " words") : "") + "</span>" +
      (n.summary ? '<span class="nt-row-s">' + esc(clip(n.summary, 220)) + "</span>" : "") + wordChips(ws, 6) + "</span>" +
      ic("chevron-right", "nt-row-go") + "</a>";
  },
  notesSec() {
    const ns = this.notes || [];
    if (!ns.length) return "";
    return this.sec("Lesson notes", "课后笔记", ns.length) + '<div class="cl-panel nt-list">' + ns.slice(0, 3).map((n) => this.noteRow(n)).join("") +
      (ns.length > 3 ? '<a class="nt-more" href="?notes=all">See all ' + ns.length + " lesson notes" + ic("arrow-right") + "</a>" : "") + "</div>";
  },
  notesAll(root) {
    const ns = this.notes || [];
    let h = '<a class="cl-back" href="./homework">' + ic("arrow-left") + "My homework</a>" +
      '<div class="cl-sec nt-sec-top"><h2 class="cl-h">Lesson notes <span class="zh">课后笔记</span></h2>' + (ns.length ? '<span class="cl-count">' + ns.length + "</span>" : "") + "</div>";
    h += ns.length ? '<div class="cl-panel nt-list">' + ns.map((n) => this.noteRow(n)).join("") + "</div>"
      : '<div class="cl-panel">' + blank("notebook-text", "No lesson notes yet", "After a lesson, your teacher’s recap and the new words show up here.") + "</div>";
    root.innerHTML = h;
  },
  noteDetail(root, nid) {
    const n = (this.notes || []).find((x) => x.id === nid);
    if (!n) {
      root.innerHTML = '<a class="cl-back" href="./homework">' + ic("arrow-left") + "My homework</a>" + '<div class="cl-panel">' +
        blank("notebook-text", "This lesson note isn’t available", "Your teacher may have deleted it. Words from it that are already in your review stay there.",
          '<a class="cl-btn" href="./homework">' + ic("arrow-left") + "My homework</a>") + "</div>";
      return;
    }
    this.markSeen(n);
    const ws = noteWords(n), ss = noteSents(n), tn = n.tn || "your teacher";
    const inBook = () => new Set(wbWords().map((w) => w.z));
    const book = inBook();
    const nIn = ws.filter((w) => book.has(w.z)).length;
    let h = '<a class="cl-back" href="./homework">' + ic("arrow-left") + "My homework</a>" +
      '<section class="cl-panel nt-head">' + dateTile(n.date, "nt-date--lg") + '<div class="nt-head-b"><span class="nt-k">' + ic("notebook-text") + "Lesson notes</span>" +
      '<h2 class="nt-h">' + esc(noteTitle(n)) + "</h2>" +
      '<div class="cl-hw-meta"><span>' + ic("calendar") + nice(n.date, true) + yearOf(n.date) + "</span><span>" + ic("graduation-cap") + esc(n.tn || "Your teacher") + "</span>" +
      (ws.length ? "<span>" + ic("book-a") + ws.length + (ws.length === 1 ? " word" : " words") + "</span>" : "") + "</div></div>" +
      (n.summary ? '<div class="nt-sum"><h3 class="nt-lbl">What we covered</h3><p>' + esc(n.summary) + "</p></div>" : "") + "</section>";
    if (n.homework) {
      h += '<section class="cl-panel cl-tfb nt-hw"><span class="cl-ti">' + ic("clipboard-pen") + '</span><div class="cl-tfb-b"><b>For next time</b><p>' + esc(n.homework) + "</p></div></section>";
    }
    if (ws.length) {
      h += '<section class="cl-panel nt-words"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Words <span class="zh">生词</span></h2>' +
        '<span class="cl-sub nt-words-sub">' + (nIn ? ic("check") + (nIn === ws.length ? "All in your word review" : nIn + " of " + ws.length + " in your word review") : "Tap ☆ to add a word to your review") + "</span></div>" +
        '<div class="cl-panel-tools"><a class="cl-btn cl-btn--sm" href="./review">' + ic("repeat") + "Review</a></div></header>" +
        '<ul class="nt-wl">' + ws.map((w) => '<li class="nt-wi">' +
          tip("Listen", '<button class="nt-say" data-say="' + esc(w.z) + '" aria-label="Listen: ' + esc(w.z) + '">' + ic("volume-2") + "</button>") +
          '<span class="nt-wzp"><span class="nt-wz" lang="zh-CN">' + esc(w.z) + '</span><span class="nt-wp">' + esc(w.p) + '</span></span><span class="nt-we">' + esc(w.e) + "</span>" +
          this.starBtn(w, book.has(w.z)) + "</li>").join("") + "</ul></section>";
    }
    if (ss.length) {
      const zs = ws.map((w) => w.z);
      h += '<section class="cl-panel nt-sents"><header class="cl-panel-h"><h2 class="cl-h">Sentences <span class="zh">例句</span></h2></header><ol class="nt-sl">' +
        ss.map((x, i) => '<li class="nt-si"><span class="nt-sn">' + (i + 1) + '</span><div class="nt-sb"><p class="nt-sz" lang="zh-CN">' + markWords(x.z, zs) + "</p>" +
          (x.e ? '<p class="nt-se">' + esc(x.e) + "</p>" : "") + "</div>" +
          (window.speechSynthesis ? tip("Listen", '<button class="nt-say nt-say--sm" data-tts="' + i + '" aria-label="Listen to sentence ' + (i + 1) + '">' + ic("volume-2") + "</button>") : "") +
          "</li>").join("") + "</ol></section>";
    }
    h += '<div class="nt-foot"><a class="cl-btn" href="./inbox?with=' + encodeURIComponent(n.teacherId) + '">' + ic("message-square") + "Reply to " + esc(clip(tn, 40)) + "</a>" +
      (ws.length ? '<a class="cl-btn cl-btn--primary" href="./review">' + ic("repeat") + "Review words</a>" : "") + "</div>";
    root.innerHTML = h;
    $$("[data-say]", root).forEach((b) => b.addEventListener("click", () => sayWord(b.getAttribute("data-say"))));
    $$("[data-tts]", root).forEach((b) => b.addEventListener("click", () => ttsSay(ss[+b.getAttribute("data-tts")].z)));
    // stars are re-rendered on toggle: one delegated listener on the list
    const wl = $(".nt-wl", root);
    if (wl) wl.addEventListener("click", (e) => {
      const b = e.target.closest("[data-star]");
      if (!b) return;
      const w = ws.find((x) => x.z === b.getAttribute("data-star"));
      const list = LS.get("rcd-words", []);
      const i = list.findIndex((x) => x && x.z === w.z);
      if (i >= 0) list.splice(i, 1);
      else {
        const it = { z: w.z, p: w.p, e: w.e, n: n.id, nd: n.date };
        const s = ss.find((x) => x.z.indexOf(w.z) >= 0);
        if (s) { it.x = s.z; if (s.e) it.xe = s.e; }
        list.push(it);
      }
      LS.set("rcd-words", list);
      document.dispatchEvent(new CustomEvent("rcd-changed"));   // auth.js saves the wordbook to the account
      b.outerHTML = this.starBtn(w, i < 0);
      toast(i < 0 ? w.z + " is back in your word review" : w.z + " taken out of your word review");
      const now = inBook(), k = ws.filter((x) => now.has(x.z)).length, sub = $(".nt-words-sub", root);
      if (sub) sub.innerHTML = k ? ic("check") + (k === ws.length ? "All in your word review" : k + " of " + ws.length + " in your word review") : "Tap ☆ to add a word to your review";
      const nb = $('[data-star="' + CSS.escape(w.z) + '"]', root);
      if (nb) nb.focus({ preventScroll: true });
    });
  },
  starBtn(w, on) {
    return '<button class="nt-star' + (on ? " on" : "") + '" data-star="' + esc(w.z) + '" aria-pressed="' + on + '" aria-label="' +
      esc((on ? "Take " : "Add ") + w.z + (on ? " out of" : " to") + " your word review") + '" title="' + (on ? "In your word review — tap to take it out" : "Add to your word review") + '">' + ic("star") + "</button>";
  },
});

/* ---------- teacher: dictionary for auto-fill, paste parsing ---------- */
let ndictP = null;
/** note-dict.json (build.py): w = word -> [pinyin, meaning] (the words that have audio/w/), c = char -> usual pinyin. */
function noteDict() {
  if (!ndictP) ndictP = fetch(ROOT + "assets/note-dict.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch((e) => { ndictP = null; console.warn("dictionary", e); return null; });
  return ndictP;
}
const TONE_V = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ" };
/** "cai4dan1" -> "càidān" (tone numbers, as many people type pinyin, to tone marks). */
function numPinyin(s) {
  return String(s || "").replace(/([a-zA-ZüÜvV]+)([1-5])/g, (m, syl, t) => {
    syl = syl.replace(/v/g, "ü").replace(/V/g, "Ü");
    t = +t;
    if (t === 5) return syl;
    const low = syl.toLowerCase();
    let i = low.indexOf("a");
    if (i < 0) i = low.indexOf("e");
    if (i < 0 && low.indexOf("ou") >= 0) i = low.indexOf("o");
    if (i < 0) for (let k = low.length - 1; k >= 0; k--) if ("iouü".indexOf(low[k]) >= 0) { i = k; break; }
    if (i < 0) return syl;
    return syl.slice(0, i) + TONE_V[low[i]][t - 1] + syl.slice(i + 1);
  });
}
const PY_TOK = /^(?=.*[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ1-5])[a-zA-ZüÜvāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ'’1-5]+$/;
/** Pasted text -> [{z, p, e}]. One word per line, or comma / 、 separated on one line; a line may carry its pinyin and
 *  meaning ("菜单 càidān menu", "菜单 - menu", "菜单<tab>càidān<tab>menu" from a spreadsheet). bad = lines with no Chinese. */
function parseWords(text) {
  const raw = String(text || "").replace(/\r/g, "");
  const parts = raw.indexOf("\n") >= 0 ? raw.split("\n") : raw.split(/[,，、;；]+/);
  const items = [], bad = [];
  parts.forEach((line) => {
    line = line.trim();
    if (!line) return;
    if (line.indexOf("\t") >= 0) {
      const f = line.split("\t").map((x) => x.trim());
      const z = cleanZ(f[0]);
      if (z) items.push({ z, p: numPinyin(f[1] || ""), e: f.slice(2).filter(Boolean).join("; ") }); else bad.push(line);
      return;
    }
    const m = line.match(/^[^㐀-鿿豈-﫿]*([㐀-鿿豈-﫿·]+)(.*)$/);
    if (!m) { bad.push(line); return; }
    const rest = m[2].trim();
    if (rest && !/[A-Za-z]/.test(rest) && HAN_RE.test(rest)) {
      // several words on one line: 菜单 饺子 服务员
      line.split(/[\s　]+/).forEach((x) => { const z = cleanZ(x); if (z) items.push({ z, p: "", e: "" }); });
      return;
    }
    const toks = rest.replace(/^[\s\-–—:=：|]+/, "").split(/\s+/).filter(Boolean), py = [];
    while (toks.length && PY_TOK.test(toks[0])) py.push(toks.shift());
    items.push({ z: cleanZ(m[1]), p: numPinyin(py.join(" ")), e: toks.join(" ").replace(/^[\-–—:=：|]+\s*/, "").trim() });
  });
  return { items, bad };
}

/* ---------- teacher: Notes tab (timeline per student), editor ---------- */
Object.assign(Teacher, {
  /** One entry per student (a student can be in two of the teacher's classes). */
  noteStudents() {
    const by = {};
    this.students.forEach((s) => { if (!by[s.studentId]) by[s.studentId] = s; });
    return Object.values(by).sort((a, b) => a.name.localeCompare(b.name));
  },
  markTab(tab) {
    this.tab = tab;
    history.replaceState(null, "", "#" + tab);
    $$("#cl-tabs button").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
  },
  tab_notes(pane) {
    const studs = this.noteStudents();
    const sid = studs.some((s) => s.studentId === this.noteFor) ? this.noteFor : "";
    this.noteFor = sid;
    const cur = studs.find((s) => s.studentId === sid);
    const all = (this.notes || []).slice().sort(noteSort);
    const list = sid ? all.filter((n) => n.studentId === sid) : all;
    let h = '<div class="cl-pagebar"><div><h2 class="cl-h">Lesson notes <span class="zh">课后笔记</span></h2>' +
      '<p class="cl-muted">A short recap after each lesson. Its words go straight into the student’s word review.</p></div>' +
      (studs.length ? '<button class="cl-btn cl-btn--primary" data-nnew="' + esc(cur ? cur.id : "") + '">' + ic("notebook-pen") + "New lesson note</button>" : "") + "</div>";
    if (!studs.length) {
      pane.innerHTML = h + '<div class="cl-panel">' + blank("user-plus", "No students yet", "Lesson notes are written for a student in your class — send your invite link first.",
        '<a class="cl-btn" href="#students" data-tab-go="students">' + ic("link") + "Get the invite link</a>") + "</div>";
      return this.bindTabLinks(pane);
    }
    const cnt = (id) => all.filter((n) => n.studentId === id).length;
    h += '<div class="nt-filter" role="group" aria-label="Show notes for">' +
      '<button class="cl-pill' + (sid ? "" : " on") + '" data-nfor="" aria-pressed="' + !sid + '">All students<span class="nt-fc">' + all.length + "</span></button>" +
      studs.map((s) => '<button class="cl-pill' + (s.studentId === sid ? " on" : "") + '" data-nfor="' + esc(s.studentId) + '" aria-pressed="' + (s.studentId === sid) + '">' +
        avatar(s.name, "sm") + esc(s.name) + '<span class="nt-fc">' + cnt(s.studentId) + "</span></button>").join("") + "</div>";
    if (!list.length) {
      h += '<div class="cl-panel">' + blank("notebook-pen", cur ? "No notes for " + esc(cur.name) + " yet" : "No lesson notes yet",
        "After a lesson, jot down what you covered and the new words — they go straight into " + (cur ? esc(cur.name) + "’s" : "the student’s") + " word review.",
        '<button class="cl-btn cl-btn--primary" data-nnew="' + esc(cur ? cur.id : "") + '">' + ic("notebook-pen") + "Write a lesson note</button>") + "</div>";
    } else {
      let month = "";
      h += '<div class="nt-tl">';
      list.forEach((n) => {
        const m = n.date.slice(0, 7);
        if (m !== month) { month = m; const d = parseDay(n.date); h += '<div class="nt-month">' + ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()] + " " + d.getFullYear() + "</div>"; }
        h += this.noteCard(n, !sid);
      });
      h += "</div>";
    }
    pane.innerHTML = h;
    $$("[data-nfor]", pane).forEach((b) => b.addEventListener("click", () => { this.noteFor = b.getAttribute("data-nfor"); this.tab_notes(pane); }));
    $$("[data-nnew]", pane).forEach((b) => b.addEventListener("click", () => this.noteEditor(null, b.getAttribute("data-nnew"))));
    $$("[data-nedit]", pane).forEach((b) => b.addEventListener("click", () => this.noteEditor((this.notes || []).find((n) => n.id === b.getAttribute("data-nedit")))));
    $$("[data-ndel]", pane).forEach((b) => b.addEventListener("click", () => this.deleteNote(b.getAttribute("data-ndel"), b, pane)));
  },
  noteCard(n, showWho) {
    const ws = noteWords(n), ss = noteSents(n), who = this.studentName(n.studentId);
    const facts = [ws.length ? ws.length + (ws.length === 1 ? " word" : " words") : "", ss.length ? ss.length + (ss.length === 1 ? " sentence" : " sentences") : "",
      n.homework ? "Homework set" : ""].filter(Boolean);
    return '<article class="cl-panel nt-tc">' + dateTile(n.date) + '<div class="nt-tc-b"><div class="nt-tc-h"><h3 class="nt-tc-t">' + esc(noteTitle(n)) + "</h3>" +
      (showWho ? '<span class="nt-who">' + avatar(who, "xs") + esc(who) + "</span>" : "") + "</div>" +
      '<div class="nt-tc-m">' + nice(n.date, true) + yearOf(n.date) + facts.map((f) => '<span class="cl-dot"></span>' + f).join("") + "</div>" +
      (n.summary ? '<p class="nt-tc-s">' + esc(clip(n.summary, 320)) + "</p>" : "") + wordChips(ws, 10) + "</div>" +
      '<div class="nt-tc-a"><button class="cl-btn cl-btn--sm" data-nedit="' + esc(n.id) + '">' + ic("pencil") + "Edit</button>" +
      iconBtn("trash-2", "Delete note", 'data-ndel="' + esc(n.id) + '"', "cl-btn--danger") + "</div></article>";
  },
  async deleteNote(nid, btn, pane) {
    const n = (this.notes || []).find((x) => x.id === nid);
    if (!n) return;
    const who = this.studentName(n.studentId);
    if (!(await this.confirmDlg({ title: "Delete this lesson note?", danger: true, ok: "Delete note",
      body: esc(who) + " won’t see “" + esc(noteTitle(n)) + "” any more. Words already added to " + esc(who) + "’s word review stay there." }))) return;
    return busy(btn, "", async () => {
      try {
        await deleteDoc(doc(db(), "notes", nid));
        this.notes = this.notes.filter((x) => x !== n);
        toast("Note deleted");
        this.show("notes");
      } catch (e) { fail(e); }
    });
  },
  /** Editor for a new note (eid = the enrollment it's for, may be empty) or an existing one. */
  async noteEditor(note, eid) {
    const pane = $("#cl-pane");
    this.markTab("notes");
    skeleton(pane, "editor");
    const D = (await noteDict()) || { w: {}, c: {} };
    pane.removeAttribute("aria-busy");
    const self = this, studs = this.students;
    const enr = note ? studs.find((s) => s.studentId === note.studentId && s.classId === note.classId) || studs.find((s) => s.studentId === note.studentId) : studs.find((s) => s.id === eid);
    const who = () => { const s = studs.find((x) => x.id === draft.eid); return s ? s.name : note ? this.studentName(note.studentId) : "the student"; };
    const lookup = (z) => {
      const hit = D.w[z];
      if (hit) return { p: hit[0], e: hit[1], sp: "dict", se: "dict" };
      const syl = Array.from(z).filter((c) => c !== "·").map((c) => D.c[c]);
      const p = syl.length && syl.every(Boolean) ? syl.map((x, i) => (i && /^[aeoāáǎàēéěèōóǒò]/.test(x) ? "'" : "") + x).join("") : "";
      return { p, e: "", sp: p ? "guess" : "", se: "" };
    };
    const draft = note ? {
      eid: enr ? enr.id : "", date: note.date, title: note.title || "", summary: note.summary || "", homework: note.homework || "",
      words: noteWords(note).map((w) => Object.assign({}, w, { sp: "hand", se: "hand" })), sents: noteSents(note),
    } : { eid: enr ? enr.id : (this.noteFor && (studs.find((s) => s.studentId === this.noteFor) || {}).id) || (studs.length === 1 ? studs[0].id : ""),
      date: today(), title: "", summary: "", homework: "", words: [], sents: [] };
    const collect = () => JSON.stringify([draft.eid, draft.date, draft.title, draft.summary, draft.homework,
      draft.words.map((w) => [w.z, w.p, w.e]), draft.sents.map((x) => [x.z, x.e])]);
    let saved = null;
    const names = {};
    studs.forEach((s) => { names[s.studentId] = (names[s.studentId] || 0) + 1; });
    const opts = studs.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => [s.id, s.name + (names[s.studentId] > 1 || this.classes.length > 1 ? " · " + this.className(s.classId) : "")]);
    function draw() {
      const stSel = note
        ? '<label class="cl-field"><span>Student</span><span class="nt-ed-who">' + avatar(who(), "sm") + esc(who()) + "</span></label>"
        : hasSL("sl-select") ? '<sl-select size="small" id="nt-stud" label="Student" placeholder="Choose a student…" value="' + esc(draft.eid || "") + '">' +
          opts.map(([v, l]) => '<sl-option value="' + esc(v) + '">' + esc(l) + "</sl-option>").join("") + "</sl-select>"
          : selectIn("nt-stud", draft.eid || "", [["", "Choose a student…"]].concat(opts), "Student");
      pane.innerHTML = '<a class="cl-back" href="#notes" id="nt-back">' + ic("arrow-left") + "Lesson notes</a>" +
        '<div class="nt-ed"><section class="cl-panel cl-pad nt-ed-main"><h2 class="cl-h">' + (note ? "Edit lesson note" : "New lesson note") + "</h2>" +
        '<div class="nt-ed-row">' + stSel + dateIn("nt-date", draft.date, "Lesson date") + "</div>" +
        '<label class="cl-lbl" for="nt-title">Title <span class="cl-opt-l">optional</span></label>' +
        '<input class="cl-in" id="nt-title" maxlength="' + NOTE_MAX.title + '" placeholder="e.g. Ordering food at a restaurant" value="' + esc(draft.title) + '">' +
        '<label class="cl-lbl" for="nt-sum">What we covered</label>' +
        '<textarea class="cl-in" id="nt-sum" rows="5" maxlength="' + NOTE_MAX.summary + '" placeholder="We practised ordering in a restaurant: asking for the menu, 我要…, and paying. Your tones on 菜单 got much better!">' + esc(draft.summary) + "</textarea>" +
        '<label class="cl-lbl" for="nt-hw">For next time <span class="cl-opt-l">optional</span></label>' +
        '<textarea class="cl-in" id="nt-hw" rows="2" maxlength="' + NOTE_MAX.homework + '" placeholder="Read the menu dialogue aloud twice.">' + esc(draft.homework) + "</textarea></section>" +
        '<section class="cl-panel cl-pad nt-ed-words"><div class="nt-ed-h"><h3 class="cl-h3">Words <span class="cl-count" id="nt-wn"></span></h3>' +
        '<span class="cl-muted">Pinyin and meaning fill in from the site’s dictionary</span></div>' +
        '<div class="nt-add"><label class="sr-only" for="nt-add-in">Add words</label><span class="nt-add-in">' + ic("plus") +
        '<input class="cl-in" id="nt-add-in" lang="zh-CN" autocomplete="off" spellcheck="false" enterkeyhint="done" placeholder="Type a word, or paste a list"></span>' +
        '<button class="cl-btn" id="nt-add-go">Add</button></div>' +
        '<p class="nt-add-hint">One per line or separated by commas — “菜单, 饺子, 服务员”. Lines like “菜单 càidān menu” keep your pinyin and meaning.</p>' +
        '<div class="nt-wl-ed" id="nt-wl"></div><p class="nt-wsum" id="nt-wsum" aria-live="polite"></p></section>' +
        '<section class="cl-panel cl-pad nt-ed-sents"><div class="nt-ed-h"><h3 class="cl-h3">Sentences <span class="cl-opt-l">optional</span></h3>' +
        '<span class="cl-muted">Useful lines from the lesson</span></div><div id="nt-sl"></div>' +
        '<button class="cl-btn cl-btn--sm" id="nt-s-add">' + ic("plus") + "Add sentence</button></section>" +
        '<div class="nt-ed-bar"><p class="nt-ed-info">' + ic("info") + '<span id="nt-info"></span></p>' +
        '<button class="cl-btn cl-btn--ghost" id="nt-cancel">Cancel</button><button class="cl-btn cl-btn--primary" id="nt-save">' + ic("check") + (note ? "Save changes" : "Save note") + "</button></div></div>";
      drawWords(); drawSents(); info(); bind();
    }
    function info() {
      const el = $("#nt-info");
      if (!el) return;
      const n = draft.words.length, w = esc(draft.eid || note ? who() : "the student");
      el.innerHTML = note ? "Words you add go into " + w + "’s review. Words already there stay, even if you remove them here."
        : n ? "Saving adds " + n + (n === 1 ? " word" : " words") + " to " + w + "’s review and lets " + w + " know."
          : "Saving lets " + w + " know there are notes for this lesson.";
    }
    function rowHtml(w, i) {
      const known = !!D.w[w.z];
      return '<div class="nt-w" data-i="' + i + '"><input class="cl-in nt-w-z" lang="zh-CN" maxlength="' + NOTE_MAX.z + '" value="' + esc(w.z) + '" aria-label="Word ' + (i + 1) + ', Chinese">' +
        '<input class="cl-in nt-w-p' + (w.sp === "guess" ? " is-guess" : "") + (w.p ? "" : " is-missing") + '" maxlength="' + NOTE_MAX.p + '" value="' + esc(w.p) + '" placeholder="pinyin"' +
        ' aria-label="Pinyin of ' + esc(w.z) + '" autocapitalize="off" autocomplete="off" spellcheck="false"' + (w.sp === "guess" ? ' title="Pieced together from the single characters — check it"' : "") + ">" +
        '<input class="cl-in nt-w-e' + (w.e ? "" : " is-missing") + '" maxlength="' + NOTE_MAX.e + '" value="' + esc(w.e) + '" placeholder="' + (known ? "meaning" : "meaning — not in the dictionary") + '" aria-label="Meaning of ' + esc(w.z) + '">' +
        '<span class="nt-w-a">' + (known ? iconBtn("volume-2", "Listen", 'data-wplay="' + i + '"') : '<span class="nt-w-gap"></span>') +
        iconBtn("x", "Remove " + w.z, 'data-wrm="' + i + '"') + "</span></div>";
    }
    function wsum() {
      const el = $("#nt-wsum");
      if (!el) return;
      const ws = draft.words, d = ws.filter((w) => w.sp === "dict" && w.se === "dict" && w.p && w.e).length;
      const chk = ws.filter((w) => w.sp === "guess" || !w.p || !w.e).length;
      $("#nt-wn").textContent = ws.length || "";
      el.innerHTML = !ws.length ? "" : (d ? '<span class="nt-ok">' + ic("wand-sparkles") + d + " filled in from the dictionary</span>" : "") +
        (chk ? '<span class="nt-chk">' + ic("circle-alert") + chk + " to check" + "</span>" : "") +
        (ws.length >= NOTE_MAX.words ? '<span class="nt-chk">' + NOTE_MAX.words + " words is the limit</span>" : "");
    }
    function drawWords() {
      const el = $("#nt-wl");
      el.innerHTML = draft.words.length ? '<div class="nt-wh" aria-hidden="true"><span>Word</span><span>Pinyin</span><span>Meaning</span></div>' + draft.words.map(rowHtml).join("")
        : '<div class="cl-ed-none nt-wnone">' + ic("book-a") + "No words yet — they become new cards in the student’s word review.</div>";
      wsum(); info();
    }
    function sentHtml(x, i) {
      return '<div class="nt-s" data-i="' + i + '"><span class="nt-sn">' + (i + 1) + '</span><div class="nt-s-f">' +
        '<input class="cl-in nt-s-z" lang="zh-CN" maxlength="' + NOTE_MAX.sz + '" value="' + esc(x.z) + '" placeholder="我想要一碗牛肉面。" aria-label="Sentence ' + (i + 1) + ', Chinese">' +
        '<input class="cl-in nt-s-e" maxlength="' + NOTE_MAX.se + '" value="' + esc(x.e) + '" placeholder="I’d like a bowl of beef noodles. (optional)" aria-label="Sentence ' + (i + 1) + ', English"></div>' +
        iconBtn("x", "Remove sentence " + (i + 1), 'data-srm="' + i + '"') + "</div>";
    }
    function drawSents() {
      $("#nt-sl").innerHTML = draft.sents.map(sentHtml).join("");
      const add = $("#nt-s-add");
      if (add) add.disabled = draft.sents.length >= NOTE_MAX.sents;
    }
    function keep() {
      const g = (id) => { const el = $("#" + id); return el ? el.value : ""; };
      if (!note && $("#nt-stud")) draft.eid = g("nt-stud");
      draft.date = g("nt-date") || draft.date;
      draft.title = g("nt-title"); draft.summary = g("nt-sum"); draft.homework = g("nt-hw");
    }
    function addItems(items, bad) {
      const dup = [];
      let added = 0, full = false, last = -1;
      items.forEach((it) => {
        if (!it.z) return;
        const k = draft.words.findIndex((w) => w.z === it.z);
        if (k >= 0) { dup.push(it.z); last = k; return; }
        if (draft.words.length >= NOTE_MAX.words) { full = true; return; }
        const L = lookup(it.z);
        draft.words.push({ z: it.z, p: it.p || L.p, e: it.e || L.e, sp: it.p ? "hand" : L.sp, se: it.e ? "hand" : L.se });
        added++; last = draft.words.length - 1;
      });
      drawWords();
      const row = last >= 0 && $('.nt-w[data-i="' + last + '"]');
      if (row) { row.classList.remove("is-flash"); void row.offsetWidth; row.classList.add("is-flash"); if (added > 1 || dup.length) row.scrollIntoView({ block: "nearest" }); }
      const msg = [];
      if (dup.length) msg.push("Already in the list: " + dup.join("、"));
      if (full) msg.push("A note holds up to " + NOTE_MAX.words + " words");
      if (bad && bad.length) msg.push("Skipped (no Chinese): " + clip(bad.join(" · "), 60));
      if (msg.length) toast(msg.join(" — "), !added);
      return added;
    }
    function bind() {
      const back = async (e) => {
        if (e) e.preventDefault();
        keep();
        if (collect() !== start && saved === null && !(await self.confirmDlg({ title: "Discard this note?", icon: "circle-alert", ok: "Discard",
          body: "Your changes to the note for " + esc(who()) + " aren’t saved." }))) return;
        self.show("notes");
      };
      $("#nt-back").addEventListener("click", back);
      $("#nt-cancel").addEventListener("click", () => back());
      const st = $("#nt-stud");
      if (st) onChange(st, () => { draft.eid = st.value; info(); });
      const addIn = $("#nt-add-in");
      const addNow = () => {
        const v = addIn.value;
        if (!v.trim()) { addIn.focus(); return; }
        const r = parseWords(v);
        if (!r.items.length) { toast("Type a word in Chinese characters", true); return; }
        addItems(r.items, r.bad);
        addIn.value = "";
        addIn.focus();
      };
      addIn.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addNow(); } });
      addIn.addEventListener("paste", (e) => {
        const t = (e.clipboardData || window.clipboardData).getData("text");
        // a pasted list goes straight in; a single word is pasted into the box as usual
        if (!/[\n,，、;；\t]/.test(t.trim())) return;
        e.preventDefault();
        const r = parseWords(t);
        if (r.items.length) { const n = addItems(r.items, r.bad); if (n) toast("Added " + n + (n === 1 ? " word" : " words")); }
        else toast("Nothing to add — paste words in Chinese characters", true);
      });
      $("#nt-add-go").addEventListener("click", addNow);
      const wl = $("#nt-wl");
      wl.addEventListener("input", (e) => {
        const row = e.target.closest(".nt-w");
        if (!row) return;
        const w = draft.words[+row.getAttribute("data-i")];
        if (e.target.classList.contains("nt-w-p")) { w.p = e.target.value; w.sp = "hand"; e.target.classList.remove("is-guess"); e.target.removeAttribute("title"); }
        else if (e.target.classList.contains("nt-w-e")) { w.e = e.target.value; w.se = "hand"; }
        else return;
        e.target.classList.toggle("is-missing", !e.target.value.trim());
        wsum();
      });
      wl.addEventListener("change", (e) => {
        if (!e.target.classList.contains("nt-w-z")) return;
        const i = +e.target.closest(".nt-w").getAttribute("data-i"), w = draft.words[i];
        const z = cleanZ(e.target.value);
        if (!z || z === w.z) { e.target.value = w.z; if (!z) toast("A word needs Chinese characters", true); return; }
        if (draft.words.some((x, k) => k !== i && x.z === z)) { e.target.value = w.z; toast("Already in the list: " + z, true); return; }
        const L = lookup(z);
        w.z = z;
        if (w.sp !== "hand" || !w.p) { w.p = L.p; w.sp = L.sp; }
        if (w.se !== "hand" || !w.e) { w.e = L.e; w.se = L.se; }
        drawWords();
        const nz = $('.nt-w[data-i="' + i + '"] .nt-w-p');
        if (nz) nz.focus();
      });
      wl.addEventListener("click", (e) => {
        const rm = e.target.closest("[data-wrm]"), pl = e.target.closest("[data-wplay]");
        if (rm) { draft.words.splice(+rm.getAttribute("data-wrm"), 1); drawWords(); addIn.focus({ preventScroll: true }); }
        if (pl) sayWord(draft.words[+pl.getAttribute("data-wplay")].z);
      });
      const sl = $("#nt-sl");
      sl.addEventListener("input", (e) => {
        const row = e.target.closest(".nt-s");
        if (!row) return;
        const x = draft.sents[+row.getAttribute("data-i")];
        if (e.target.classList.contains("nt-s-z")) x.z = e.target.value; else x.e = e.target.value;
      });
      sl.addEventListener("click", (e) => {
        const rm = e.target.closest("[data-srm]");
        if (rm) { draft.sents.splice(+rm.getAttribute("data-srm"), 1); drawSents(); }
      });
      $("#nt-s-add").addEventListener("click", () => {
        if (draft.sents.length >= NOTE_MAX.sents) return;
        draft.sents.push({ z: "", e: "" }); drawSents();
        const ins = $$(".nt-s-z"); if (ins.length) ins[ins.length - 1].focus();
      });
      const save = $("#nt-save");
      save.addEventListener("click", () => self.saveNote(note, draft, keep, save, (v) => { saved = v; }));
    }
    draw();
    const start = collect();
    if (!note && !draft.eid && $("#nt-stud")) { /* the teacher picks the student first */ }
    else { const t = $("#nt-sum"); if (t && !note) t.focus({ preventScroll: true }); }
    window.scrollTo({ top: Math.max(0, $("#cl-root").getBoundingClientRect().top + window.scrollY - 90) });
  },
  async saveNote(note, draft, keep, btn, done) {
    keep();
    const s = this.students.find((x) => x.id === draft.eid) || (note && this.students.find((x) => x.studentId === note.studentId));
    if (!note && !s) { toast("Choose the student this note is for", true); const el = $("#nt-stud"); if (el) el.focus(); return; }
    if (note && !s) { toast(this.studentName(note.studentId) + " isn’t in your class any more — the note can’t be changed", true); return; }
    const words = draft.words.map((w) => ({ z: cleanZ(w.z), p: cleanTxt(w.p, NOTE_MAX.p), e: cleanTxt(w.e, NOTE_MAX.e) })).filter((w) => w.z);
    const miss = words.filter((w) => !w.p || !w.e);
    if (miss.length) {
      $$(".nt-w").forEach((row) => {
        const w = draft.words[+row.getAttribute("data-i")];
        $(".nt-w-p", row).classList.toggle("is-missing", !String(w.p).trim());
        $(".nt-w-e", row).classList.toggle("is-missing", !String(w.e).trim());
      });
      const first = $(".nt-w .is-missing");
      if (first) first.focus();
      return toast("Add the pinyin and meaning for " + miss.map((w) => w.z).join("、"), true);
    }
    const sents = draft.sents.map((x) => ({ z: cleanTxt(x.z, NOTE_MAX.sz), e: cleanTxt(x.e, NOTE_MAX.se) })).filter((x) => x.z || x.e);
    if (sents.some((x) => !x.z)) return toast("A sentence has English but no Chinese", true);
    const summary = draft.summary.trim().slice(0, NOTE_MAX.summary), homework = draft.homework.trim().slice(0, NOTE_MAX.homework);
    if (!summary && !words.length && !sents.length) { const el = $("#nt-sum"); if (el) el.focus(); return toast("Write what you covered, or add some words", true); }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return toast("Pick the lesson date", true);
    const now = new Date().toISOString();
    const data = { teacherId: user.uid, studentId: s.studentId, classId: note ? note.classId : s.classId, tn: this.tName(), date: draft.date,
      title: cleanTxt(draft.title, NOTE_MAX.title), summary, homework, words, sents, created: note ? note.created : now, updated: now };
    return busy(btn, "Saving…", async () => {
      try {
        const ref = note ? doc(db(), "notes", note.id) : doc(col("notes"));
        await setDoc(ref, data);
        const full = Object.assign({ id: ref.id }, data);
        const base = { cid: data.classId, nid: ref.id, date: data.date, title: clip(noteTitle(data), 200) };
        if (!note) {
          this.notes.push(full);
          await this.notify([{ to: s.studentId, id: "note_" + ref.id, data: Object.assign({ type: "note", n: words.length, text: clip(summary, 300) }, base) }]);
          toast("Note saved — " + s.name + " can read it now");
        } else {
          const old = new Set(noteWords(note).map((w) => w.z)), added = words.filter((w) => !old.has(w.z));
          Object.assign(note, data);
          if (added.length) await this.notify([{ to: s.studentId, id: "noteup_" + ref.id + "_" + hash36(added.map((w) => w.z).join(",")),
            data: Object.assign({ type: "noteup", n: added.length, text: clip(added.map((w) => w.z).join("、"), 300) }, base) }]);
          toast(added.length ? "Saved — " + added.length + (added.length === 1 ? " new word goes" : " new words go") + " to " + s.name + "’s review" : "Changes saved");
        }
        done(true);
        this.noteFor = s.studentId;
        this.show("notes");
      } catch (e) { fail(e); }
    });
  },
});

/* ================= TEACHER TEXTS (老师自己出课文) =================
 * texts/{tid} = { teacherId, tn, title, level (0 = no level, 1–6 = HSK), body (Chinese), en (translation), words: [{z,p,e,g?}],
 *                 sids: {studentUid: classId}, created, updated }   — rules + who can read: firestore.rules.
 * Written in Library → "Write your own text"; it goes into homework like a site reading (template tasks carry tx = text id
 * instead of slug: read = mark as read, speak = sentences by index + their text, words = a word quiz from its vocab).
 * Assigning adds the students to sids (so they, and only they while still in that class, can read it).
 * Students read it on /text?id=<tid>&hw=<aid>: same banner / toolbar / tap-a-word / read-aloud scoring as a site reading,
 * drawn here from the text: words cut by longest match on note-dict.json (the teacher's own word list first), pinyin from the
 * dictionary (a character on its own gets its usual reading — the teacher preview marks those), device voice for audio.
 * Everything the teacher typed is stripped of < > and control characters before it is stored or drawn (the wordbook page
 * renders words as HTML, and reader.js's popover builds HTML from data-* attributes). */
const TX_MAX = { title: 80, body: 3000, en: 5000, words: 60, sents: 120, speak: 100 };
const TX_END = "。！？!?", TX_CLOSE = "”’」』）)】》\"'", TX_OPEN = "“‘(（《【〈「『";
/** Body text as stored: no markup characters, no control characters except newlines. */
function cleanBody(s, n) {
  return String(s == null ? "" : s).replace(/\r\n?/g, "\n").replace(/[<>\u0000-\u0009\u000b-\u001f\u007f]/g, "").slice(0, n || TX_MAX.body);
}
/** Sentences, in order, each { z, pb } (pb = first sentence of a paragraph). A very long run with no full stop is cut at a comma. */
function splitSents(body, all) {
  const out = [];
  cleanBody(body).split(/\n+/).forEach((par) => {
    par = par.trim();
    if (!par) return;
    const cs = Array.from(par);
    let buf = "", first = true;
    const push = () => { const z = buf.trim(); if (z) { out.push({ z, pb: first }); first = false; } buf = ""; };
    for (let i = 0; i < cs.length; i++) {
      buf += cs[i];
      if (TX_END.indexOf(cs[i]) >= 0) {
        while (i + 1 < cs.length && (TX_END.indexOf(cs[i + 1]) >= 0 || TX_CLOSE.indexOf(cs[i + 1]) >= 0)) buf += cs[++i];
        push();
      } else if ("，,；;".indexOf(cs[i]) >= 0 && Array.from(buf).length >= 80) push();
    }
    push();
  });
  return all ? out : out.slice(0, TX_MAX.sents);
}
const hanCount = (s) => Array.from(String(s || "")).filter((c) => HAN_RE.test(c)).length;
/** A text's words as the reader trusts them (rules can't look inside the list). g = pinyin pieced from characters, unchecked. */
function textWords(t) {
  const out = [], seen = new Set();
  (Array.isArray(t && t.words) ? t.words : []).slice(0, TX_MAX.words).forEach((w) => {
    const z = cleanZ(w && w.z);
    if (!z || seen.has(z)) return;
    seen.add(z);
    out.push({ z, p: cleanTxt(w.p, NOTE_MAX.p), e: cleanTxt(w.e, NOTE_MAX.e), g: !!(w && w.g) });
  });
  return out;
}
const txLevel = (l) => (l >= 1 && l <= 6 ? "HSK " + l : "");
const txGlyph = (t) => (Array.from(t.title || "").find((c) => HAN_RE.test(c)) || Array.from(cleanBody(t.body)).find((c) => HAN_RE.test(c)) || "文");
const txColor = (l) => (l >= 1 && l <= 6 ? "var(--lvl" + l + ")" : "var(--red)");
/* pinyin → one syllable per character (speak.js scores character by character), as build.py's split_pinyin */
const PY_T = {};
["aāáǎà", "eēéěè", "iīíǐì", "oōóǒò", "uūúǔù", "üǖǘǚǜ"].forEach((g) => Array.from(g).slice(1).forEach((m, i) => { PY_T[m] = [g[0], i + 1]; }));
function splitPy(py, n, S) {
  if (!S || !py || !n) return null;
  const s = String(py).normalize("NFC").toLowerCase().replace(/v/g, "ü");
  const hard = new Set(), chars = [];
  for (const ch of s) { if (" '’-".indexOf(ch) >= 0) { hard.add(chars.length); continue; } chars.push(ch); }
  const base = chars.map((c) => (PY_T[c] ? PY_T[c][0] : c));
  const L = base.length;
  const best = Array.from({ length: L + 1 }, () => new Array(n + 1).fill(null));
  best[0][0] = [0, -1];
  for (let i = 0; i < L; i++) for (let k = 0; k < n; k++) {
    if (!best[i][k]) continue;
    for (let j = i + 1; j <= Math.min(L, i + 6); j++) {
      let cut = false;
      for (let h = i + 1; h < j; h++) if (hard.has(h)) cut = true;
      if (cut) break;
      const syl = base.slice(i, j).join("");
      if (!S.has(syl)) continue;
      let pen = chars.slice(i, j).filter((c) => PY_T[c]).length > 1 ? 5 : 0;
      if (i > 0 && !hard.has(i) && "aoe".indexOf(syl[0]) >= 0) pen += 1;
      if (syl === "r") pen += 2;
      const v = best[i][k][0] + pen;
      if (!best[j][k + 1] || v < best[j][k + 1][0]) best[j][k + 1] = [v, i];
    }
  }
  if (!best[L][n]) return null;
  const cuts = [];
  for (let j = L, k = n; k > 0; k--) { const i = best[j][k][1]; cuts.push(chars.slice(i, j).join("")); j = i; }
  return cuts.reverse();
}
function toneOf(syl) { for (const c of String(syl || "")) if (PY_T[c]) return PY_T[c][1]; return 5; }
/** Word cutter for one text: longest match, the teacher's own words first, then the site dictionary, then one character
 *  (its usual pinyin, no meaning: src "c"). Tokens: { k: "w", z, p, e, syl, src } or { k: "p", z } (punctuation, Latin, digits). */
function txSegmenter(D, own) {
  const W = D.w || {}, Cc = D.c || {};
  if (!D._S) { D._S = new Set(D.s || []); D._ml = Math.min(8, Math.max(1, ...Object.keys(W).map((k) => k.length))); }
  const X = {};
  (own || []).forEach((w) => { if (w.z && w.p) X[w.z] = w; });
  const ml = Math.max(D._ml, ...Object.keys(X).map((k) => Array.from(k).length), 1);
  return (s) => {
    const cs = Array.from(s), out = [];
    for (let i = 0; i < cs.length;) {
      if (!HAN_RE.test(cs[i])) {
        // a run of Latin letters / digits stays one token; Chinese punctuation one each
        let j = i + 1;
        if (/[A-Za-z0-9]/.test(cs[i])) while (j < cs.length && /[A-Za-z0-9 .'%-]/.test(cs[j]) && !HAN_RE.test(cs[j])) j++;
        out.push({ k: "p", z: cs.slice(i, j).join("") });
        i = j;
        continue;
      }
      let hit = null;
      for (let L = Math.min(ml, cs.length - i); L >= 1 && !hit; L--) {
        const part = cs.slice(i, i + L);
        if (!part.every((c) => HAN_RE.test(c))) continue;
        const z = part.join("");
        if (X[z]) hit = { z, p: X[z].p, e: X[z].e || "", src: "t", n: L };
        else if (W[z]) hit = { z, p: W[z][0], e: W[z][1] || "", src: "d", n: L };
      }
      if (!hit) hit = { z: cs[i], p: Cc[cs[i]] || "", e: "", src: "c", n: 1 };
      out.push(Object.assign({ k: "w" }, hit));
      i += hit.n;
    }
    const ws = out.filter((t) => t.k === "w");
    ws.forEach((t) => {
      const parts = t.n > 1 ? splitPy(t.p, t.n, D._S) : (/\s/.test(t.p.trim()) ? null : [t.p]);
      t.syl = parts ? parts.join(" ") : "";
    });
    // 一 / 不 on their own: tone change before the next syllable (the dictionary keeps one reading for each)
    out.forEach((t, i) => {
      if (t.k !== "w" || t.src === "t" || (t.z !== "一" && t.z !== "不")) return;
      const nx = out[i + 1] && out[i + 1].k === "w" ? out[i + 1] : null;
      const tn = nx ? toneOf((nx.syl || nx.p).split(" ")[0]) : 0;
      t.p = t.z === "不" ? (tn === 4 ? "bú" : "bù") : (tn === 4 ? "yí" : tn >= 1 && tn <= 3 ? "yì" : "yī");
      t.syl = t.p;
    });
    return out;
  };
}
/** One sentence as a reading draws it (build.py sentence_html): words with ruby pinyin grouped with their punctuation so a
 *  line never starts with a full stop; data-si = sentence number for read-aloud homework; data-tts = no recording, device voice. */
function txSentHtml(toks, si, en, o) {
  o = o || {};
  const units = [];
  let prefix = "", say = "";
  toks.forEach((t) => {
    say += t.z;
    if (t.k === "p") {
      const h = '<span class="punct">' + esc(t.z) + "</span>";
      if (TX_OPEN.indexOf(t.z) >= 0) prefix += h;
      else if (units.length) units[units.length - 1] += h;
      else prefix += h;
      return;
    }
    units.push(prefix + '<span class="w' + (o.guess && t.src === "c" ? " tx-guess" : "") + '" data-zh="' + esc(t.z) + '" data-py="' + esc(t.p) + '" data-en="' + esc(t.e) + '"' +
      (t.syl ? ' data-syl="' + esc(t.syl) + '"' : "") + "><ruby>" + esc(t.z) + "<rt>" + esc(t.p) + "</rt></ruby></span>");
    prefix = "";
  });
  if (prefix) units.push(prefix);
  const sayA = esc(say.trim());
  return '<div class="sent' + (o.pb ? " tx-pb" : "") + '"><div class="zh-line" data-say="' + sayA + '"' + (si != null ? ' data-si="' + esc(si) + '"' : "") + ">" +
    units.map((u) => '<span class="nb">' + u + "</span>").join("") +
    (o.noPlay ? "" : '<button class="s-play" data-say="' + sayA + '" data-tts title="Play sentence">🔊</button>') + "</div>" +
    (en ? '<div class="en-line">' + esc(en) + "</div>" : "") + "</div>";
}
/** English lines under their sentences when the translation has exactly one line per sentence; otherwise one block. */
function txEnglish(t, n) {
  const en = cleanBody(t.en, TX_MAX.en).trim();
  if (!en) return { lines: null, block: "" };
  const ls = en.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  return ls.length === n ? { lines: ls, block: "" } : { lines: null, block: en };
}

/* ---------- teacher: My texts (Library tab), the text editor, adding a text to homework ---------- */
Object.assign(Teacher, {
  textUse(id) {
    return { tpls: this.templates.filter((t) => t.tasks.some((x) => x.tx === id)), asg: this.asg.filter((a) => (a.tasks || []).some((x) => x.tx === id)) };
  },
  textsSec() {
    const ts = this.texts || [];
    let h = '<div class="cl-pagebar tx-bar"><div><h2 class="cl-h">My texts <span class="zh">我的课文</span>' + (ts.length ? ' <span class="cl-count">' + ts.length + "</span>" : "") + "</h2>" +
      '<p class="cl-muted">Write a short text of your own — students read it with pinyin, tap words, read it aloud and quiz its words.</p></div>' +
      (ts.length ? '<button class="cl-btn" data-txnew>' + ic("plus") + "New text</button>" : "") + "</div>";
    if (!ts.length) {
      return h + '<div class="cl-panel">' + blank("pencil", "No texts of your own yet",
        "Paste a dialogue or a short story in Chinese. Pinyin and word meanings fill in from the site’s dictionary.",
        '<button class="cl-btn cl-btn--primary" data-txnew>' + ic("pencil") + "Write your own text</button>") + "</div>";
    }
    return h + '<div class="cl-tpls tx-cards">' + ts.map((t) => {
      const n = splitSents(t.body).length, ws = textWords(t), u = this.textUse(t.id);
      const facts = [hanCount(t.body) + " characters", n + (n === 1 ? " sentence" : " sentences"), ws.length ? ws.length + (ws.length === 1 ? " word" : " words") : ""].filter(Boolean);
      return '<article class="cl-tpl tx-card" id="tx-' + esc(t.id) + '"><header class="cl-tpl-h"><span class="tx-glyph" style="--tc:' + txColor(t.level) + '" aria-hidden="true">' + esc(txGlyph(t)) + "</span>" +
        '<div class="cl-tpl-hb"><b class="cl-tpl-t">' + esc(t.title) + "</b>" +
        '<span class="cl-tpl-m">' + (t.level ? '<span class="cl-lvb l' + t.level + '">HSK ' + t.level + "</span>" : '<span class="tx-lv0">No level</span>') + facts.join(" · ") + "</span></div></header>" +
        '<p class="tx-snip" lang="zh-CN">' + esc(clip(cleanBody(t.body).replace(/\s*\n+\s*/g, ""), 90)) + "</p>" +
        '<span class="cl-used' + (u.tpls.length ? "" : " none") + '">' + ic("library") + (u.tpls.length ? "In " + u.tpls.length + " homework" + (u.asg.length ? " · assigned " + u.asg.length + "×" : "") : "Not in any homework yet") + "</span>" +
        '<footer class="cl-tpl-f"><button class="cl-btn cl-btn--sm cl-btn--primary" data-txhw="' + esc(t.id) + '">' + ic("calendar-plus") + "Make homework</button>" +
        '<div class="cl-tpl-btn"><button class="cl-btn cl-btn--sm" data-txedit="' + esc(t.id) + '">' + ic("pencil") + "Edit</button>" +
        iconLink("eye", "Preview as a student", "./text?id=" + encodeURIComponent(t.id), "tx-prevlink") +
        iconBtn("trash-2", "Delete text", 'data-txdel="' + esc(t.id) + '"', "cl-btn--danger") + "</div></footer></article>";
    }).join("") + "</div>";
  },
  bindTexts(pane) {
    $$("[data-txnew]", pane).forEach((b) => b.addEventListener("click", () => this.textEditor(null)));
    $$("[data-txedit]", pane).forEach((b) => b.addEventListener("click", () => this.textEditor(this.texts.find((t) => t.id === b.getAttribute("data-txedit")))));
    $$("[data-txhw]", pane).forEach((b) => b.addEventListener("click", () => this.editor(null, { tx: b.getAttribute("data-txhw") })));
    $$("[data-txdel]", pane).forEach((b) => b.addEventListener("click", () => this.deleteText(b.getAttribute("data-txdel"), b)));
    $$(".tx-prevlink", pane).forEach((a) => a.setAttribute("target", "_blank"));
  },
  async deleteText(id, btn) {
    const t = this.texts.find((x) => x.id === id);
    if (!t) return;
    const u = this.textUse(id);
    const used = u.asg.length ? " It’s in " + u.asg.length + " assigned homework — students won’t be able to open it any more." :
      u.tpls.length ? " " + u.tpls.length + " homework in your library use it." : "";
    if (!(await this.confirmDlg({ title: "Delete this text?", danger: true, ok: "Delete text", body: "“" + esc(t.title) + "” is deleted for good." + esc(used) }))) return;
    return busy(btn, "", async () => {
      try {
        await deleteDoc(doc(db(), "texts", id));
        this.texts = this.texts.filter((x) => x !== t);
        toast("Text deleted");
        this.show("library");
      } catch (e) { fail(e); }
    });
  },
  /* homework editor, right panel, "My texts" */
  ownListHtml() {
    const ts = this.texts || [];
    if (!ts.length) {
      return '<div class="tx-none">' + ic("pencil") + "<div><b>No texts of your own yet</b><p>Write one — a dialogue, a story, anything — then add it here like a site reading.</p>" +
        '<button class="cl-btn cl-btn--sm cl-btn--primary" data-txnew-ed>' + ic("pencil") + "Write your own text</button></div></div>";
    }
    return '<div class="cl-res tx-res">' + ts.map((t) => '<button class="cl-resi" data-pickt="' + esc(t.id) + '"><span class="tx-glyph tx-glyph--sm" style="--tc:' + txColor(t.level) + '" aria-hidden="true">' + esc(txGlyph(t)) + "</span>" +
      "<b>" + esc(t.title) + "</b><span>" + (t.level ? "HSK " + t.level + " · " : "") + splitSents(t.body).length + " sentences" + (textWords(t).length ? " · " + textWords(t).length + " words" : "") + "</span>" + ic("chevron-right") + "</button>").join("") + "</div>";
  },
  ownPickHtml(id) {
    const t = (this.texts || []).find((x) => x.id === id);
    if (!t) return '<p class="cl-muted">This text was deleted.</p>';
    const ss = splitSents(t.body), ws = textWords(t).filter((w) => w.p && w.e);
    return '<div class="cl-pickh">' + iconBtn("arrow-left", "Back to readings", 'id="cl-unpick"') +
      '<div class="cl-pickh-b">' + (t.level ? '<span class="cl-lvb l' + t.level + '">HSK ' + t.level + "</span>" : "") + "<b>" + esc(t.title) + "</b><span>Your text</span></div>" +
      '<a class="cl-btn cl-btn--ghost cl-btn--sm" href="./text?id=' + encodeURIComponent(t.id) + '" target="_blank" rel="noopener">Preview' + ic("external-link") + "</a></div>" +
      '<label class="cl-opt"><input type="checkbox" id="cl-t-read" checked><span class="cl-ti">' + ic("book-open") + "</span><span><b>Read</b><small>With pinyin and tap-a-word — the student marks it read</small></span></label>" +
      '<label class="cl-opt"><input type="checkbox" id="cl-t-speak" checked><span class="cl-ti">' + ic("mic") + "</span><span><b>Read aloud</b><small>Pick sentences — scored and recorded</small></span></label>" +
      '<div class="cl-optl" id="cl-t-sents">' + ss.map((x, i) => {
        const long = Array.from(x.z).length > TX_MAX.speak || hanCount(x.z) < 1;
        return '<label' + (long ? ' class="is-off" title="Too long to score — split it with a full stop"' : "") + '><input type="checkbox" value="' + i + '"' + (i < 3 && !long ? " checked" : "") + (long ? " disabled" : "") + "> <span>" + esc(x.z) + "</span></label>";
      }).join("") + "</div>" +
      '<label class="cl-opt' + (ws.length ? "" : " is-off") + '"><input type="checkbox" id="cl-t-words"' + (ws.length ? " checked" : " disabled") + '><span class="cl-ti">' + ic("book-a") + "</span><span><b>Word quiz</b><small>" +
      (ws.length ? "Pick words — four-choice meanings" : "Add words to the text first (Edit → Words)") + "</small></span></label>" +
      (ws.length ? '<div class="cl-optl cl-optw" id="cl-t-words-l">' + ws.map((w, i) => '<label><input type="checkbox" value="' + i + '" checked> <span>' + esc(w.z) + " <i>" + esc(w.p) + "</i></span></label>").join("") + "</div>" : "") +
      '<button class="cl-btn cl-btn--primary" id="cl-addt">' + ic("plus") + "Add to homework</button>";
  },
  ownTasks(id, cat) {
    const t = this.texts.find((x) => x.id === id);
    if (!t) return [];
    const ss = splitSents(t.body), ws = textWords(t).filter((w) => w.p && w.e);
    const base = { tx: t.id, title_zh: t.title, title_en: "", level: t.level || 0 };
    const out = [];
    if ($("#cl-t-read").checked) out.push(Object.assign({ type: "read", quiz: [] }, base));
    const sents = $$("#cl-t-sents input:checked").map((x) => +x.value);
    if ($("#cl-t-speak").checked && sents.length) out.push(Object.assign({ type: "speak", sents, lines: sents.map((i) => ss[i].z) }, base));
    const pickW = $$("#cl-t-words-l input:checked").map((x) => ws[+x.value]).map((w) => ({ z: w.z, p: w.p, e: w.e }));
    const wq = $("#cl-t-words");
    if (wq && wq.checked && pickW.length) {
      // wrong answers: meanings of other words at about the same level (the text's own other words first)
      const lv = t.level || 2;
      const near = [].concat.apply([], cat.filter((c) => Math.abs(c.l - lv) <= 1).slice(0, 80).map((c) => c.v)).map((w) => w[2]);
      const pool = Array.from(new Set(ws.map((w) => w.e).concat(shuffle(near)))).filter((e) => pickW.every((w) => w.e !== e)).slice(0, 12);
      out.push(Object.assign({ type: "words", words: pickW, pool }, base));
    }
    return out;
  },

  /** Write / edit a text. Layout as the lesson-note editor: the form, the word list (auto-filled), a live preview, a sticky save bar. */
  async textEditor(tx) {
    const pane = $("#cl-pane");
    this.markTab("library");
    skeleton(pane, "editor");
    const D = (await noteDict()) || { w: {}, c: {}, s: [] };
    pane.removeAttribute("aria-busy");
    const self = this;
    const lookup = (z) => {
      const hit = D.w[z];
      if (hit) return { p: hit[0], e: hit[1], sp: "dict", se: "dict" };
      const syl = Array.from(z).filter((c) => c !== "·").map((c) => D.c[c]);
      const p = syl.length && syl.every(Boolean) ? syl.map((x, i) => (i && /^[aeoāáǎàēéěèōóǒò]/.test(x) ? "'" : "") + x).join("") : "";
      return { p, e: "", sp: p ? "guess" : "", se: "" };
    };
    const draft = tx ? { title: tx.title || "", level: tx.level || 0, body: cleanBody(tx.body), en: cleanBody(tx.en, TX_MAX.en),
      words: textWords(tx).map((w) => ({ z: w.z, p: w.p, e: w.e, sp: w.g ? "guess" : "hand", se: "hand" })) }
      : { title: "", level: 0, body: "", en: "", words: [] };
    const collect = () => JSON.stringify([draft.title, draft.level, draft.body, draft.en, draft.words.map((w) => [w.z, w.p, w.e, w.sp === "guess"])]);
    let saved = false;
    const lvOpts = [["0", "No level"]].concat([1, 2, 3, 4, 5, 6].map((l) => [String(l), "HSK " + l]));
    function draw() {
      pane.innerHTML = '<a class="cl-back" href="#library" id="tx-back">' + ic("arrow-left") + "Homework library</a>" +
        '<div class="nt-ed tx-ed"><section class="cl-panel cl-pad nt-ed-main"><h2 class="cl-h">' + (tx ? "Edit text" : "Write your own text") + "</h2>" +
        '<div class="tx-ed-row"><div><label class="cl-lbl" for="tx-title">Title</label>' +
        '<input class="cl-in" id="tx-title" maxlength="' + TX_MAX.title + '" placeholder="e.g. 周末去爬山 · A weekend hike" value="' + esc(draft.title) + '"></div>' +
        selectIn("tx-level", String(draft.level || 0), lvOpts, "Level") + "</div>" +
        '<div class="tx-lblrow"><label class="cl-lbl" for="tx-body">Chinese text</label><span class="tx-count" id="tx-count" aria-live="polite"></span></div>' +
        '<textarea class="cl-in tx-body-in" id="tx-body" lang="zh-CN" rows="9" maxlength="' + TX_MAX.body + '" placeholder="上个周末，我和朋友去爬山。山不高，可是风景很美。我们在山上吃了午饭，下午三点才回家。">' + esc(draft.body) + "</textarea>" +
        '<p class="nt-add-hint">Paste or type it. A new line starts a new paragraph; sentences end at 。！？</p>' +
        '<label class="cl-lbl" for="tx-en">English translation <span class="cl-opt-l">optional</span></label>' +
        '<textarea class="cl-in" id="tx-en" rows="4" maxlength="' + TX_MAX.en + '" placeholder="Last weekend my friend and I went hiking…">' + esc(draft.en) + "</textarea>" +
        '<p class="nt-add-hint">One line per sentence puts each line under its sentence; otherwise students see it as one block.</p></section>' +
        '<section class="cl-panel cl-pad nt-ed-words"><div class="nt-ed-h"><h3 class="cl-h3">Words <span class="cl-count" id="nt-wn"></span> <span class="cl-opt-l">optional</span></h3>' +
        '<span class="cl-muted">Glossed for students, and the word quiz</span></div>' +
        '<div class="nt-add"><label class="sr-only" for="nt-add-in">Add words</label><span class="nt-add-in">' + ic("plus") +
        '<input class="cl-in" id="nt-add-in" lang="zh-CN" autocomplete="off" spellcheck="false" enterkeyhint="done" placeholder="Type a word, or paste a list"></span>' +
        '<button class="cl-btn" id="nt-add-go">Add</button></div>' +
        '<div class="tx-suggest"><button class="cl-btn cl-btn--sm" id="tx-pick">' + ic("wand-sparkles") + "Pick words from the text</button>" +
        '<span class="nt-add-hint">Pinyin and meaning fill in from the site’s dictionary. A word’s pinyin here also fixes it in the text.</span></div>' +
        '<div class="nt-wl-ed" id="nt-wl"></div><p class="nt-wsum" id="nt-wsum" aria-live="polite"></p></section>' +
        '<section class="cl-panel cl-pad tx-prev-p"><div class="nt-ed-h"><h3 class="cl-h3">' + ic("eye") + "How students see it</h3>" +
        '<span class="cl-muted" id="tx-prev-m"></span></div><div class="tx-prev text-body" id="tx-prev" lang="zh-CN"></div></section>' +
        '<div class="nt-ed-bar"><p class="nt-ed-info">' + ic("info") + '<span id="nt-info"></span></p>' +
        '<button class="cl-btn cl-btn--ghost" id="tx-cancel">Cancel</button><button class="cl-btn cl-btn--primary" id="tx-save">' + ic("check") + (tx ? "Save changes" : "Save text") + "</button></div></div>";
      drawWords(); preview(); bind();
    }
    function info() {
      const el = $("#nt-info");
      if (!el) return;
      const u = tx ? self.textUse(tx.id) : null;
      el.textContent = u && u.asg.length ? "Students with this text in their homework see your changes. Read-aloud sentences you change or remove stay in their homework as they were."
        : tx ? "Changes show the next time a student opens it." : "Saved texts go in your library — add one to a homework to assign it.";
    }
    let pT = 0;
    function preview() {
      clearTimeout(pT);
      const el = $("#tx-prev"), m = $("#tx-prev-m"), cnt = $("#tx-count");
      if (!el) return;
      const ss = splitSents(draft.body), n = hanCount(draft.body), len = Array.from(draft.body).length;
      cnt.textContent = len ? n + " characters · " + ss.length + (ss.length === 1 ? " sentence" : " sentences") + (len > TX_MAX.body * 0.9 ? " · " + (TX_MAX.body - len) + " left" : "") : "";
      if (!ss.length) { el.innerHTML = '<div class="cl-ed-none">' + ic("book-open") + "Your text shows here with pinyin, the way students read it.</div>"; m.textContent = ""; return; }
      const seg = txSegmenter(D, draft.words.filter((w) => w.p));
      let guess = 0;
      el.innerHTML = ss.map((x, i) => { const tk = seg(x.z); guess += tk.filter((t) => t.src === "c").length; return txSentHtml(tk, null, "", { pb: x.pb && i > 0, guess: true, noPlay: true }); }).join("");
      m.innerHTML = guess ? '<span class="tx-guess-k">' + ic("circle-alert") + guess + " character" + (guess === 1 ? "" : "s") + " with a guessed reading</span>" : "";
    }
    const previewSoon = () => { clearTimeout(pT); pT = setTimeout(preview, 250); };
    function rowHtml(w, i) {
      const known = !!D.w[w.z], g = w.sp === "guess";
      return '<div class="nt-w" data-i="' + i + '"><input class="cl-in nt-w-z" lang="zh-CN" maxlength="' + NOTE_MAX.z + '" value="' + esc(w.z) + '" aria-label="Word ' + (i + 1) + ', Chinese">' +
        '<span class="tx-pyc"><input class="cl-in nt-w-p' + (g ? " is-guess" : "") + (w.p ? "" : " is-missing") + '" maxlength="' + NOTE_MAX.p + '" value="' + esc(w.p) + '" placeholder="pinyin"' +
        ' aria-label="Pinyin of ' + esc(w.z) + '" autocapitalize="off" autocomplete="off" spellcheck="false">' +
        (g ? '<button class="tx-chk" data-wok="' + i + '" title="Pieced together from the single characters — check it, then tap to confirm" aria-label="Pinyin of ' + esc(w.z) + ' to check — tap to confirm">待核对</button>' : "") + "</span>" +
        '<input class="cl-in nt-w-e' + (w.e ? "" : " is-missing") + '" maxlength="' + NOTE_MAX.e + '" value="' + esc(w.e) + '" placeholder="' + (known ? "meaning" : "meaning — not in the dictionary") + '" aria-label="Meaning of ' + esc(w.z) + '">' +
        '<span class="nt-w-a">' + (known ? iconBtn("volume-2", "Listen", 'data-wplay="' + i + '"') : '<span class="nt-w-gap"></span>') +
        iconBtn("x", "Remove " + w.z, 'data-wrm="' + i + '"') + "</span></div>";
    }
    function wsum() {
      const el = $("#nt-wsum");
      if (!el) return;
      const ws = draft.words, d = ws.filter((w) => w.sp === "dict" && w.se === "dict" && w.p && w.e).length;
      const chk = ws.filter((w) => w.sp === "guess").length, miss = ws.filter((w) => !w.p || !w.e).length;
      $("#nt-wn").textContent = ws.length || "";
      el.innerHTML = !ws.length ? "" : (d ? '<span class="nt-ok">' + ic("wand-sparkles") + d + " filled in from the dictionary</span>" : "") +
        (chk ? '<span class="nt-chk">' + ic("circle-alert") + chk + " pinyin 待核对 (to check)</span>" : "") +
        (miss ? '<span class="nt-chk">' + ic("circle-alert") + miss + " missing pinyin or meaning</span>" : "") +
        (ws.length >= TX_MAX.words ? '<span class="nt-chk">' + TX_MAX.words + " words is the limit</span>" : "");
    }
    function drawWords() {
      const el = $("#nt-wl");
      el.innerHTML = draft.words.length ? '<div class="nt-wh" aria-hidden="true"><span>Word</span><span>Pinyin</span><span>Meaning</span></div>' + draft.words.map(rowHtml).join("")
        : '<div class="cl-ed-none nt-wnone">' + ic("book-a") + "No words yet — they get a gloss, a star for the student’s review, and the word quiz.</div>";
      wsum(); info();
    }
    function keep() {
      const g = (id) => { const el = $("#" + id); return el ? el.value : ""; };
      draft.title = g("tx-title"); draft.body = g("tx-body"); draft.en = g("tx-en");
      const lv = parseInt(g("tx-level"), 10);
      draft.level = lv >= 1 && lv <= 6 ? lv : 0;
    }
    function addItems(items, bad, quiet) {
      const dup = [];
      let added = 0, full = false, last = -1;
      items.forEach((it) => {
        if (!it.z) return;
        const k = draft.words.findIndex((w) => w.z === it.z);
        if (k >= 0) { dup.push(it.z); last = k; return; }
        if (draft.words.length >= TX_MAX.words) { full = true; return; }
        const L = lookup(it.z);
        draft.words.push({ z: it.z, p: it.p || L.p, e: it.e || L.e, sp: it.p ? "hand" : L.sp, se: it.e ? "hand" : L.se });
        added++; last = draft.words.length - 1;
      });
      drawWords(); previewSoon();
      const row = last >= 0 && $('.nt-w[data-i="' + last + '"]');
      if (row) { row.classList.remove("is-flash"); void row.offsetWidth; row.classList.add("is-flash"); if (added > 1 || dup.length) row.scrollIntoView({ block: "nearest" }); }
      const msg = [];
      if (dup.length && !quiet) msg.push("Already in the list: " + dup.join("、"));
      if (full) msg.push("A text holds up to " + TX_MAX.words + " words");
      if (bad && bad.length) msg.push("Skipped (no Chinese): " + clip(bad.join(" · "), 60));
      if (msg.length) toast(msg.join(" — "), !added);
      return added;
    }
    function bind() {
      const back = async (e) => {
        if (e) e.preventDefault();
        keep();
        if (collect() !== start && !saved && !(await self.confirmDlg({ title: "Discard this text?", icon: "circle-alert", ok: "Discard",
          body: "Your changes to “" + esc(draft.title || "this text") + "” aren’t saved." }))) return;
        self.show("library");
      };
      $("#tx-back").addEventListener("click", back);
      $("#tx-cancel").addEventListener("click", () => back());
      const body = $("#tx-body");
      let composing = false;
      body.addEventListener("compositionstart", () => { composing = true; });
      body.addEventListener("compositionend", () => { composing = false; draft.body = body.value; previewSoon(); });
      body.addEventListener("input", (e) => { draft.body = body.value; if (!composing && !e.isComposing) previewSoon(); });
      const addIn = $("#nt-add-in");
      const addNow = () => {
        const v = addIn.value;
        if (!v.trim()) { addIn.focus(); return; }
        const r = parseWords(v);
        if (!r.items.length) { toast("Type a word in Chinese characters", true); return; }
        addItems(r.items, r.bad);
        addIn.value = "";
        addIn.focus();
      };
      addIn.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addNow(); } });
      addIn.addEventListener("paste", (e) => {
        const t = (e.clipboardData || window.clipboardData).getData("text");
        if (!/[\n,，、;；\t]/.test(t.trim())) return;
        e.preventDefault();
        const r = parseWords(t);
        if (r.items.length) { const n = addItems(r.items, r.bad); if (n) toast("Added " + n + (n === 1 ? " word" : " words")); }
        else toast("Nothing to add — paste words in Chinese characters", true);
      });
      $("#nt-add-go").addEventListener("click", addNow);
      $("#tx-pick").addEventListener("click", () => {
        keep();
        const seg = txSegmenter(D, []), seen = new Set(draft.words.map((w) => w.z)), found = [];
        splitSents(draft.body).forEach((x) => seg(x.z).forEach((t) => {
          if (t.k === "w" && t.src === "d" && t.n > 1 && t.e && !seen.has(t.z)) { seen.add(t.z); found.push({ z: t.z, p: "", e: "" }); }
        }));
        if (!draft.body.trim()) return toast("Write the text first", true);
        if (!found.length) return toast("No more dictionary words in the text — type any others above", true);
        const room = Math.max(0, TX_MAX.words - draft.words.length);
        const n = addItems(found.slice(0, Math.min(12, room)), null, true);
        if (n) toast("Added " + n + (n === 1 ? " word" : " words") + " from the text" + (found.length > n ? " — tap again for more" : ""));
      });
      const wl = $("#nt-wl");
      wl.addEventListener("input", (e) => {
        const row = e.target.closest(".nt-w");
        if (!row) return;
        const w = draft.words[+row.getAttribute("data-i")];
        if (e.target.classList.contains("nt-w-p")) {
          w.p = e.target.value; w.sp = "hand"; e.target.classList.remove("is-guess");
          const chk = $(".tx-chk", row); if (chk) chk.remove();
          previewSoon();
        } else if (e.target.classList.contains("nt-w-e")) { w.e = e.target.value; w.se = "hand"; }
        else return;
        e.target.classList.toggle("is-missing", !e.target.value.trim());
        wsum();
      });
      wl.addEventListener("change", (e) => {
        if (!e.target.classList.contains("nt-w-z")) return;
        const i = +e.target.closest(".nt-w").getAttribute("data-i"), w = draft.words[i];
        const z = cleanZ(e.target.value);
        if (!z || z === w.z) { e.target.value = w.z; if (!z) toast("A word needs Chinese characters", true); return; }
        if (draft.words.some((x, k) => k !== i && x.z === z)) { e.target.value = w.z; toast("Already in the list: " + z, true); return; }
        const L = lookup(z);
        w.z = z;
        if (w.sp !== "hand" || !w.p) { w.p = L.p; w.sp = L.sp; }
        if (w.se !== "hand" || !w.e) { w.e = L.e; w.se = L.se; }
        drawWords(); previewSoon();
        const nz = $('.nt-w[data-i="' + i + '"] .nt-w-p');
        if (nz) nz.focus();
      });
      wl.addEventListener("click", (e) => {
        const rm = e.target.closest("[data-wrm]"), pl = e.target.closest("[data-wplay]"), okb = e.target.closest("[data-wok]");
        if (rm) { draft.words.splice(+rm.getAttribute("data-wrm"), 1); drawWords(); previewSoon(); addIn.focus({ preventScroll: true }); }
        if (pl) sayWord(draft.words[+pl.getAttribute("data-wplay")].z);
        if (okb) {
          const i = +okb.getAttribute("data-wok"), w = draft.words[i];
          if (!String(w.p).trim()) { toast("Type the pinyin first", true); return; }
          w.sp = "hand"; drawWords();
          const p2 = $('.nt-w[data-i="' + i + '"] .nt-w-p'); if (p2) p2.focus({ preventScroll: true });
        }
      });
      const save = $("#tx-save");
      save.addEventListener("click", () => self.saveText(tx, draft, keep, save, () => { saved = true; }));
    }
    draw();
    const start = collect();
    const tEl = $(tx ? "#tx-body" : "#tx-title");
    if (tEl && !tx) tEl.focus({ preventScroll: true });
    window.scrollTo({ top: Math.max(0, $("#cl-root").getBoundingClientRect().top + window.scrollY - 90) });
  },
  async saveText(tx, draft, keep, btn, done) {
    keep();
    const title = cleanTxt(draft.title, TX_MAX.title), body = cleanBody(draft.body).trim(), en = cleanBody(draft.en, TX_MAX.en).trim();
    if (!title) { const el = $("#tx-title"); if (el) el.focus(); return toast("Give the text a title", true); }
    if (hanCount(body) < 2) { const el = $("#tx-body"); if (el) el.focus(); return toast("Write the text in Chinese characters", true); }
    if (splitSents(body, true).length > TX_MAX.sents) return toast("A text holds up to " + TX_MAX.sents + " sentences — split it into two texts", true);
    const words = draft.words.map((w) => ({ z: cleanZ(w.z), p: cleanTxt(w.p, NOTE_MAX.p), e: cleanTxt(w.e, NOTE_MAX.e), g: w.sp === "guess" })).filter((w) => w.z);
    const miss = words.filter((w) => !w.p || !w.e);
    if (miss.length) {
      $$(".nt-w").forEach((row) => {
        const w = draft.words[+row.getAttribute("data-i")];
        $(".nt-w-p", row).classList.toggle("is-missing", !String(w.p).trim());
        $(".nt-w-e", row).classList.toggle("is-missing", !String(w.e).trim());
      });
      const first = $(".nt-w .is-missing");
      if (first) first.focus();
      return toast("Add the pinyin and meaning for " + miss.map((w) => w.z).join("、"), true);
    }
    const now = new Date().toISOString();
    const content = { tn: this.tName(), title, level: draft.level || 0, body, en, words: words.map((w) => (w.g ? w : { z: w.z, p: w.p, e: w.e })), updated: now };
    return busy(btn, "Saving…", async () => {
      try {
        let id;
        if (tx) {
          await updateDoc(doc(db(), "texts", tx.id), content);
          Object.assign(tx, content);
          id = tx.id;
        } else {
          const ref = doc(col("texts"));
          const data = Object.assign({ teacherId: user.uid, sids: {}, created: now }, content);
          await setDoc(ref, data);
          this.texts.unshift(Object.assign({ id: ref.id }, data));
          id = ref.id;
        }
        done();
        this.texts.sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
        toast(tx ? "Changes saved" : "Text saved — “Make homework” puts it in a homework");
        this.show("library");
        const card = $("#tx-" + CSS.escape(id));
        if (card) { card.scrollIntoView({ block: "center" }); card.classList.remove("is-flash"); void card.offsetWidth; card.classList.add("is-flash"); }
      } catch (e) { fail(e); }
    });
  },
  /** Before assigning: students who get a homework with a text of the teacher's own are added to that text's readers. */
  async grantTexts(plan) {
    const upd = {};
    plan.forEach((p) => p.tpl.tasks.forEach((t) => { if (t.tx) (upd[t.tx] = upd[t.tx] || {})[p.stud.studentId] = p.stud.classId; }));
    for (const id of Object.keys(upd)) {
      const t = (this.texts || []).find((x) => x.id === id);
      const ch = {};
      Object.entries(upd[id]).forEach(([sid, cid]) => { if (!t.sids || t.sids[sid] !== cid) ch["sids." + sid] = cid; });
      if (!Object.keys(ch).length) continue;
      await updateDoc(doc(db(), "texts", id), ch);
      t.sids = Object.assign({}, t.sids || {}, upd[id]);
    }
  },
  /** Homework in the plan that uses a text the teacher has since deleted (can't be assigned). */
  lostTexts(plan) {
    const have = new Set((this.texts || []).map((t) => t.id)), out = new Set();
    plan.forEach((p) => p.tpl.tasks.forEach((t) => { if (t.tx && !have.has(t.tx)) out.add(p.tpl.title); }));
    return Array.from(out);
  },
});

/* ---------- /text: a teacher's own text, read like a site reading (and done as homework with &hw=) ---------- */
const Own = {
  async boot() {
    const art = $("#tx-art");
    if (!art) return;
    const P = new URLSearchParams(location.search);
    const id = String(P.get("id") || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 64), hw = P.get("hw");
    if (!user) {
      art.removeAttribute("aria-busy");
      const g = document.createElement("div");
      art.innerHTML = "";
      art.appendChild(g);
      return signedOut(g, "read this text", "Your teacher wrote this reading for you — sign in with the account you use for homework.");
    }
    let t = null, D = null, a = null, sub = null;
    try {
      const [ts, d, as, ss] = await Promise.all([
        id ? getDoc(doc(db(), "texts", id)).catch((e) => { if (e && e.code === "permission-denied") return null; throw e; }) : null,
        noteDict(),
        hw ? getDoc(doc(db(), "assignments", hw)).catch(() => null) : null,
        hw ? getDoc(doc(db(), "submissions", hw)).catch(() => null) : null]);
      if (ts && ts.exists()) t = Object.assign({ id }, ts.data());
      D = d || { w: {}, c: {}, s: [] };
      if (as && as.exists()) a = Object.assign({ id: hw }, as.data());
      if (ss && ss.exists()) sub = ss.data();
    } catch (e) {
      console.warn(e);
      return this.gone(art, "circle-alert", "Couldn’t load this text", "Check your connection, then try again.", '<a class="cl-btn" href="">' + ic("refresh-cw") + "Try again</a>");
    }
    if (!t) {
      return this.gone(art, "book-open", "This text is not available", "Your teacher may have deleted it, or it isn’t part of your homework.",
        '<a class="cl-btn cl-btn--primary" href="./homework">' + ic("arrow-left") + "My homework</a>");
    }
    this.t = t; this.D = D;
    this.render(art, t, D, a && a.studentId === user.uid ? a : null);
    if (hw) Reading.boot({ a: a && a.studentId === user.uid ? a : null, sub, tx: id });
  },
  gone(art, icon, title, text, action) {
    art.removeAttribute("aria-busy");
    art.innerHTML = '<div class="cl-panel tx-gone">' + blank(icon, title, text, action) + "</div>";
  },
  render(art, t, D, a) {
    const mine = t.teacherId === user.uid;
    const ws = textWords(t), seg = txSegmenter(D, ws);
    const S = splitSents(t.body);
    // read-aloud homework: tasks keep each sentence's number and text. If the teacher has since edited the text, find the
    // sentence by its text; one that's gone is shown under the text so the homework can still be done.
    const want = {}, extra = [];
    ((a && a.tasks) || []).forEach((x) => {
      if (x.tx !== t.id || x.type !== "speak") return;
      x.sents.forEach((si, k) => {
        const L = cleanBody(x.lines[k] || "", 300).trim();
        if (S[si] && S[si].z === L && want[si] == null) { want[si] = si; return; }
        const j = S.findIndex((y, n) => y.z === L && want[n] == null);
        if (j >= 0) want[j] = si; else if (L) extra.push({ z: L, si });
      });
    });
    // numbers the homework uses (found or moved to the extra block) aren't free for another sentence
    const taken = new Set(Object.values(want).concat(extra.map((x) => x.si)).map(String));
    const siOf = (i) => (want[i] != null ? String(want[i]) : taken.has(String(i)) ? "x" + i : String(i));
    const E = txEnglish(t, S.length);
    const lv = t.level >= 1 && t.level <= 6 ? t.level : 0;
    art.style.setProperty("--sc", txColor(lv));
    const titleToks = HAN_RE.test(t.title) ? seg(t.title) : [];
    const titlePy = titleToks.filter((x) => x.k === "w").map((x) => x.p).filter(Boolean).join(" ");
    const n = hanCount(t.body);
    const head = $("#tx-head");
    head.innerHTML = (mine ? '<div class="tx-preview">' + ic("eye") + "<span><b>Preview</b> — this is how your students see this text.</span>" +
        '<a class="cl-btn cl-btn--sm" href="./teacher#library">' + ic("pencil") + "Edit in library</a></div>" : "") +
      '<div class="reader-banner" data-char="' + esc(txGlyph(t)) + '"><span class="feat-tag">' + (lv ? "HSK " + lv + " · " : "") + "From your teacher</span>" +
      "<h1>" + esc(t.title) + (titlePy ? '<span class="h1-py">' + esc(titlePy) + "</span>" : "") + "</h1>" +
      '<div class="b-en">Written by ' + esc(t.tn || "your teacher") + " · " + n + " characters · ~" + Math.max(1, Math.round(n / 150)) + " min</div></div>";
    const body = $("#tx-body");
    body.innerHTML = S.map((x, i) => txSentHtml(seg(x.z), siOf(i), E.lines ? E.lines[i] : "", { pb: x.pb && i > 0 })).join("") +
      (extra.length ? '<div class="tx-extra"><span class="tx-extra-k">' + ic("mic") + "Also in your homework</span>" +
        extra.map((x) => txSentHtml(seg(x.z), String(x.si), "", {})).join("") + "</div>" : "");
    const enBtn = $("#t-en");
    if (enBtn) enBtn.hidden = !cleanBody(t.en, TX_MAX.en).trim();
    $("#tx-cap").hidden = false;
    let more = "";
    if (E.block) more += '<section class="tx-en"><h2>Translation <span class="zh">翻译</span></h2><p>' + esc(E.block) + "</p></section>";
    if (ws.length) {
      more += '<section class="vocab tx-vocab"><div class="tx-vocab-h"><h2>Key words <span class="zh">生词</span></h2>' +
        '<button class="cl-btn cl-btn--sm" id="tx-starall">' + ic("star") + "<span>Add all to my review</span></button></div>" +
        '<div class="vgrid">' + ws.map((w) => {
          const syl = splitPy(w.p, Array.from(w.z).length, D._S);
          return '<div class="vitem" data-zh="' + esc(w.z) + '" data-py="' + esc(w.p) + '"' + (D.w[w.z] ? ' data-audio="' + ROOT + "audio/w/" + esc(w.z) + '.mp3"' : "") +
            (syl ? ' data-syl="' + esc(syl.join(" ")) + '"' : "") + '><button class="s-play" data-say="' + esc(w.z) + '">🔊</button>' +
            '<div class="vtext"><span class="vzh">' + esc(w.z) + '</span><span class="vpy">' + esc(w.p) + '</span><span class="ven">' + esc(w.e) + "</span></div>" +
            '<button class="wstar" data-wz="' + esc(w.z) + '" aria-pressed="false" title="Add to your word review">☆</button></div>';
        }).join("") + "</div></section>";
    }
    more += '<div class="reader-foot">' + (mine ? '<a class="tbtn" href="./teacher#library">← Teacher dashboard</a>' : '<a class="tbtn" href="./homework">← My homework</a>') + "</div>";
    $("#tx-more").innerHTML = more;
    art.removeAttribute("aria-busy");
    document.title = t.title + " — " + document.title.replace(/^.*\| /, "");
    const wire = () => {
      if (window.RCD_READER) window.RCD_READER.bind(art);
      if (window.RCD_SPEAK_BIND) window.RCD_SPEAK_BIND(art);
    };
    if (window.RCD_SPEAK_BIND || document.readyState === "complete") wire(); else window.addEventListener("load", wire, { once: true });
    this.stars(art, ws, S);
  },
  /** Key words ☆ → the wordbook (= word review), with the sentence of the text it's in for the back of the card. */
  stars(art, ws, S) {
    const inBook = () => new Set(wbWords().map((w) => w.z));
    const paint = () => {
      const b = inBook();
      $$(".wstar[data-wz]", art).forEach((el) => {
        const on = b.has(el.getAttribute("data-wz"));
        el.classList.toggle("saved", on); el.textContent = on ? "★" : "☆"; el.setAttribute("aria-pressed", String(on));
        el.title = on ? "In your word review — tap to take it out" : "Add to your word review";
      });
      const all = $("#tx-starall", art);
      if (all) {
        const left = ws.filter((w) => !b.has(w.z)).length;
        all.disabled = !left;
        all.querySelector("span").textContent = left ? "Add all to my review" : "All in your review";
      }
    };
    const entry = (w) => {
      const it = { z: w.z, p: w.p, e: w.e };
      const s = S.find((x) => x.z.indexOf(w.z) >= 0);
      if (s) it.x = cleanTxt(s.z, NOTE_MAX.sz);
      return it;
    };
    const save = (list) => { LS.set("rcd-words", list); document.dispatchEvent(new CustomEvent("rcd-changed")); paint(); };
    $$(".wstar[data-wz]", art).forEach((el) => el.addEventListener("click", (e) => {
      e.stopPropagation();
      const w = ws.find((x) => x.z === el.getAttribute("data-wz"));
      const list = LS.get("rcd-words", []);
      const i = list.findIndex((x) => x && x.z === w.z);
      if (i >= 0) list.splice(i, 1); else list.push(entry(w));
      save(list);
      toast(i < 0 ? w.z + " added to your word review" : w.z + " taken out of your word review");
    }));
    const all = $("#tx-starall", art);
    if (all) all.addEventListener("click", () => {
      const list = LS.get("rcd-words", []), have = new Set(list.map((x) => x && x.z));
      const add = ws.filter((w) => !have.has(w.z));
      add.forEach((w) => list.push(entry(w)));
      save(list);
      toast(add.length + (add.length === 1 ? " word" : " words") + " added to your word review");
    });
    paint();
  },
};


/* ================= INBOX (/inbox) =================
 * Notifications (written by whoever caused them, see notify()) and teacher <-> student messages.
 * Realtime: one listener on the notifications, one per role on the threads, one on the open conversation.
 * The header badge (auth.js) listens to inbox/{uid} only; this page keeps that counter honest. */
const NOTE = {
  // type: [icon, tone]
  assigned: ["clipboard-list", "accent"], feedback: ["message-square", "accent"], done: ["circle-check", "ok"],
  joined: ["user-plus", "ok"], due: ["clock", "warn"], late: ["alarm-clock", "bad"], moved: ["calendar-clock", "mute"],
  deleted: ["calendar-x", "mute"], removed: ["user-minus", "mute"], note: ["notebook-text", "accent"], noteup: ["notebook-pen", "accent"]
};
const tsDate = (v) => v && v.toDate ? v.toDate() : v ? new Date(v) : new Date();
const hm = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function shortWhen(d) {
  const s = day(d), t = today();
  if (s === t) return hm(d);
  if (s === addDays(t, -1)) return "Yesterday";
  if (Date.now() - d.getTime() < 6 * 864e5) return WD[d.getDay()];
  return MO[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ", " + d.getFullYear() : "");
}
function dayLabel(d) { const s = day(d); return nice(s, true) + (d.getFullYear() !== new Date().getFullYear() ? ", " + d.getFullYear() : ""); }
const MSG_MAX = 2000;
const MSG_PAGE = 60;

const Inbox = {
  view: "notes",
  offs: [],
  stop() { this.offs.forEach((f) => { try { f(); } catch (e) {} }); this.offs = []; this.stopConv(); },
  stopConv() { if (this.convOff) { try { this.convOff(); } catch (e) {} } this.convOff = null; this.convTid = null; },
  async boot() {
    this.stop();
    const root = $("#cl-root");
    if (!root) return;
    if (!user) return signedOut(root, "see your inbox", "Homework updates and messages with your teacher show up here.");
    if (!root.querySelector(".sk")) skeleton(root, "inbox");
    try {
      const [t] = await Promise.all([getDoc(doc(db(), "teachers", user.uid)).then((d) => d.exists() ? d.data() : null).catch(() => null), slReady()]);
      this.teacher = t;
      await this.loadContacts();
    } catch (e) {
      fail(e);
      root.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "Couldn't load your inbox", "Check your connection, then try again.",
        '<a class="cl-btn" href="">' + ic("refresh-cw") + "Try again</a>") + "</div>";
      return;
    } finally { root.removeAttribute("aria-busy"); }
    this.notes = null; this.threads = null; this.thrA = null; this.thrB = null; this.healed = false; this.failed = false;
    this.known = new Set();
    root.innerHTML = '<nav class="cl-tabs ib-tabs" aria-label="Inbox">' +
      '<a href="#notes" data-v="notes">' + ic("bell") + '<span>Notifications</span><span class="cl-count" data-cnt="notes" hidden></span></a>' +
      '<a href="#messages" data-v="msgs">' + ic("message-square") + '<span>Messages</span><span class="cl-count" data-cnt="msgs" hidden></span></a></nav>' +
      '<div id="ib-pane"></div>';
    this.listen();
    // students: words from lesson notes -> their word review (also on /homework and /review)
    importNotesQuietly();
    // students: due-soon / overdue reminders (also made on /homework)
    if (this.contacts.some((c) => c.role === "teacher")) {
      Promise.all([qAll("assignments", "studentId", user.uid), qAll("submissions", "studentId", user.uid)]).then(([asg, subs]) => {
        const m = {}; subs.forEach((x) => { m[x.id] = x; });
        return remind(asg, m);
      }).catch((e) => console.info("reminders skipped", e && e.code));
    }
    const w = new URLSearchParams(location.search).get("with");
    if (w) {
      const c = this.contacts.find((x) => x.uid === w);
      const tid = c ? this.tidOf(c) : null;
      history.replaceState(null, "", location.pathname + (tid ? "#t=" + tid : "#x=" + encodeURIComponent(w)));
    }
    if (!this.onHash) {
      this.onHash = () => this.route();
      window.addEventListener("hashchange", this.onHash);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") this.readOpen(); });
    }
    this.route();
  },
  /** People I may message: my students (enrollments where I'm the teacher) and my teachers. */
  async loadContacts() {
    const [mine, asStudent] = await Promise.all([
      this.teacher ? qAll("enrollments", "teacherId", user.uid) : Promise.resolve([]),
      qAll("enrollments", "studentId", user.uid)]);
    const by = {};
    mine.forEach((e) => {
      const c = by["s" + e.studentId] = by["s" + e.studentId] || { role: "student", uid: e.studentId, name: e.name, cid: e.classId, cids: [] };
      c.cids.push(e.classId);
    });
    asStudent.forEach((e) => {
      const c = by["t" + e.teacherId] = by["t" + e.teacherId] || { role: "teacher", uid: e.teacherId, name: e.teacherName || "", cid: e.classId, cids: [] };
      c.cids.push(e.classId);
    });
    this.contacts = Object.values(by).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    // class names, for the line under a name (classes are readable by any signed-in user)
    const cids = Array.from(new Set(this.contacts.flatMap((c) => c.cids)));
    this.classNames = {};
    await Promise.all(cids.slice(0, 30).map((id) => getDoc(doc(db(), "classes", id)).then((d) => { if (d.exists()) this.classNames[id] = d.data().name; }).catch(() => {})));
  },
  tidOf(c) { return c.role === "student" ? user.uid + "_" + c.uid : c.uid + "_" + user.uid; },
  contactOf(th) {
    const other = th.t === user.uid ? th.s : th.t;
    return this.contacts.find((c) => c.uid === other && (c.role === "student") === (th.t === user.uid)) || null;
  },
  nameOfThread(th) {
    const c = this.contactOf(th);
    if (th.t === user.uid) return (c && c.name) || th.sn || "Student";
    return th.tn || (c && c.name) || "Your teacher";
  },
  subOfContact(c) {
    const cn = c.cids.map((id) => this.classNames[id]).filter(Boolean);
    return (c.role === "teacher" ? "Your teacher" : "Student") + (cn.length ? " · " + cn.join(", ") : "");
  },
  myUnread(th) { return Math.max(0, (th.t === user.uid ? th.tu : th.su) || 0); },

  /* ---------- realtime ---------- */
  listen() {
    const q = query(collection(C.db, "inbox", user.uid, "items"), orderBy("at", "desc"), limit(100));
    this.offs.push(onSnapshot(q, (snap) => {
      this.notes = snap.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      this.notesFull = snap.size >= 100;
      this.counts();
      if (this.view === "notes") this.drawNotes();
      this.heal();
    }, (e) => this.listenFail(e)));
    const onThreads = (k) => (snap) => {
      this[k] = snap.docs.map((d) => {
        // a thread only I have (my first message still on its way) can't be listened to on the server yet
        if (!d.metadata.hasPendingWrites) this.known.add(d.id);
        return Object.assign({ id: d.id, exists: true }, d.data({ serverTimestamps: "estimate" }));
      });
      const all = {};
      (this.thrA || []).concat(this.thrB || []).forEach((t) => { all[t.id] = t; });
      this.threads = Object.values(all).sort((a, b) => tsDate(b.at) - tsDate(a.at));
      if (this.thrA === null || this.thrB === null) return;
      this.counts();
      if (this.view === "msgs") this.drawMsgs();
      this.heal();
    };
    if (this.teacher) this.offs.push(onSnapshot(query(col("threads"), where("t", "==", user.uid)), onThreads("thrA"), (e) => this.listenFail(e)));
    else this.thrA = [];
    this.offs.push(onSnapshot(query(col("threads"), where("s", "==", user.uid)), onThreads("thrB"), (e) => this.listenFail(e)));
  },
  listenFail(e) {
    console.warn("inbox listener", e);
    const pane = $("#ib-pane");
    if (pane && !this.failed) {
      this.failed = true;
      pane.innerHTML = '<div class="cl-panel">' + blank("circle-alert", "Couldn't load your inbox", "Check your connection, then try again.",
        '<a class="cl-btn" href="">' + ic("refresh-cw") + "Try again</a>") + "</div>";
    }
  },
  counts() {
    const n = (this.notes || []).filter((x) => !x.read).length;
    const m = (this.threads || []).reduce((a, t) => a + this.myUnread(t), 0);
    [["notes", n], ["msgs", m]].forEach(([k, v]) => {
      const el = $('[data-cnt="' + k + '"]');
      if (el) { el.textContent = v > 99 ? "99+" : v; el.hidden = !v; }
    });
    return { n, m };
  },
  /** Once both lists are in, make the badge counter match what's actually unread (it can drift: a lost
   *  write, two tabs). Only when the notification list is complete. */
  async heal() {
    if (this.healed || this.notes === null || this.thrA === null || this.thrB === null) return;
    this.healed = true;
    try {
      const { n, m } = this.counts();
      const ref = doc(db(), "inbox", user.uid);
      const cur = await getDoc(ref);
      const d = cur.exists() ? cur.data() : {};
      const fix = {};
      if (!this.notesFull && (d.n || 0) !== n) fix.n = n;
      if ((d.m || 0) !== m) fix.m = m;
      if (Object.keys(fix).length) await setDoc(ref, fix, { merge: true });
    } catch (e) { console.info("badge check skipped", e && e.code); }
  },

  /* ---------- routing: #notes · #messages · #t=<threadId> · #x=<uid> (not someone you can message) ---------- */
  route() {
    const h = location.hash.slice(1);
    let view = "notes", tid = null, stranger = null;
    if (h === "messages") view = "msgs";
    else if (h.startsWith("t=")) { view = "msgs"; tid = decodeURIComponent(h.slice(2)); }
    else if (h.startsWith("x=")) { view = "msgs"; stranger = decodeURIComponent(h.slice(2)); }
    this.view = view; this.openTid = tid; this.stranger = stranger;
    $$(".ib-tabs [data-v]").forEach((a) => {
      const on = a.getAttribute("data-v") === view;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.body.classList.toggle("ib-in-conv", !!(tid || stranger));
    if (tid !== this.convTid) this.stopConv();
    this.drawn = null;
    if (view === "notes") this.drawNotes(); else this.drawMsgs();
  },

  /* ---------- notifications ---------- */
  noteHref(x) {
    const a = x.aid ? "?a=" + encodeURIComponent(x.aid) : "";
    switch (x.type) {
      case "done": return "./teacher" + a + "#progress";
      case "joined": return "./teacher#students";
      case "deleted": case "removed": return "./homework";
      case "note": case "noteup": return "./homework" + (x.nid ? "?note=" + encodeURIComponent(x.nid) : "");
      default: return "./homework" + a;
    }
  },
  noteHtml(x) {
    const c = this.contacts.find((k) => k.uid === x.from);
    const who = "<b>" + esc((c && c.name) || x.fromName || "Your teacher") + "</b>";
    const t = "<b>" + esc(x.title || "homework") + "</b>";
    const tdy = today();
    const mid = (d) => { const n = nice(d, true); return /^(Today|Tomorrow|Yesterday)$/.test(n) ? n.toLowerCase() : n; };
    switch (x.type) {
      case "assigned":
        return x.n > 1 ? [who + " assigned " + x.n + " new homework", esc(x.text || "")]
          : [who + " assigned " + t, x.date > tdy ? "Opens " + mid(x.date) + (x.due ? " · due " + mid(x.due) : "") : x.due ? "Due " + mid(x.due) : "No due date"];
      case "done": return [who + " finished " + t + (x.score != null ? ' <span class="cl-score sc-' + scoreCls(x.score) + '">' + x.score + "%</span>" : ""), "Open it to see the answers and listen to the recordings"];
      case "feedback": return [who + " commented on " + t, x.text ? "“" + esc(x.text) + "”" : ""];
      case "due": return [t + " is due " + mid(x.due), "Finish it on time to keep your streak"];
      case "late": return [t + " is overdue", "It was due " + mid(x.due) + " — you can still do it"];
      case "joined": return [who + " joined " + (x.title ? t : "your class"), "Say hello, or assign their first homework"];
      case "moved": return [who + " moved " + t + " to " + mid(x.date), ""];
      case "deleted": return [who + " removed the homework " + t, ""];
      case "removed": return [who + " removed you from " + (x.title ? t : "their class"), "You won’t get new homework from this class"];
      case "note": return [who + " wrote notes for your lesson " + esc(onDay(x.date)) + (x.n ? " — " + x.n + " new " + (x.n === 1 ? "word" : "words") : ""),
        esc(x.title || "") + (x.n ? (x.title ? " · " : "") + (x.n === 1 ? "The word is" : "They’re") + " in your word review" : "")];
      case "noteup": return [who + " added " + (x.n || "") + " " + (x.n === 1 ? "word" : "words") + " to your notes for the lesson " + esc(onDay(x.date)),
        x.text ? '<span lang="zh-CN">' + esc(x.text) + "</span> · in your word review" : ""];
      default: return [t, ""];
    }
  },
  drawNotes() {
    const pane = $("#ib-pane");
    if (!pane || this.failed) return;
    if (this.notes === null) { pane.innerHTML = '<div class="cl-panel sk-panel">' + Array.from({ length: 5 }, (_, i) => skNote(i)).join("") + "</div>"; return; }
    const list = this.notes;
    const unread = list.filter((x) => !x.read).length;
    let h = '<section class="cl-panel ib-notes"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Notifications <span class="zh">通知</span></h2>' +
      '<span class="cl-sub">' + (unread ? unread + " unread" : list.length ? "All read" : "") + "</span></div>" +
      (unread ? '<div class="cl-panel-tools"><button class="cl-btn cl-btn--sm" id="ib-allread">' + ic("check-check") + "Mark all read</button></div>" : "") + "</header>";
    if (!list.length) {
      h += blank("bell", "No notifications yet", this.teacher
        ? "You’ll hear here when students join your class and finish their homework."
        : "When your teacher assigns homework or leaves a comment, it shows up here.");
    } else {
      let cur = "";
      list.forEach((x) => {
        const d = tsDate(x.at), k = day(d);
        if (k !== cur) { cur = k; h += '<div class="ib-day">' + dayLabel(d) + "</div>"; }
        const [ic1, tone] = NOTE[x.type] || ["bell", "mute"];
        const [main, sub] = this.noteHtml(x);
        h += '<a class="ib-note' + (x.read ? "" : " is-unread") + '" href="' + esc(this.noteHref(x)) + '" data-n="' + esc(x.id) + '">' +
          '<span class="ib-note-i tone-' + tone + '">' + ic(ic1) + "</span>" +
          '<span class="ib-note-b"><span class="ib-note-t">' + main + "</span>" + (sub ? '<span class="ib-note-s">' + sub + "</span>" : "") + "</span>" +
          '<span class="ib-note-m"><time datetime="' + d.toISOString() + '">' + hm(d) + "</time>" +
          (x.read ? "" : '<span class="ib-dot" role="img" aria-label="Unread"></span>') + "</span></a>";
      });
    }
    pane.innerHTML = h + "</section>";
    $$("[data-n]", pane).forEach((a) => a.addEventListener("click", async (e) => {
      const x = this.notes.find((y) => y.id === a.getAttribute("data-n"));
      if (!x || x.read || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      a.classList.remove("is-unread");
      // mark read, but don't hold the click hostage to a slow network
      await Promise.race([this.markRead([x]), new Promise((r) => setTimeout(r, 1200))]);
      location.href = a.getAttribute("href");
    }));
    const all = $("#ib-allread", pane);
    if (all) all.addEventListener("click", () => busy(all, "Marking…", async () => {
      try { await this.markRead(this.notes.filter((x) => !x.read), true); toast("All marked as read"); }
      catch (e) { fail(e); }
    }));
  },
  async markRead(items, all) {
    if (!items.length) return;
    for (let i = 0; i < items.length; i += 400) {
      const b = writeBatch(db());
      items.slice(i, i + 400).forEach((x) => b.update(doc(db(), "inbox", user.uid, "items", x.id), { read: true }));
      if (i === 0) b.set(doc(db(), "inbox", user.uid), all ? { n: 0 } : { n: increment(-items.length) }, { merge: true });
      await b.commit();
    }
  },

  /* ---------- messages ---------- */
  drawMsgs() {
    const pane = $("#ib-pane");
    if (!pane || this.failed) return;
    if (this.threads === null || this.thrA === null || this.thrB === null) {
      pane.innerHTML = '<div class="cl-panel sk-panel">' + Array.from({ length: 4 }, (_, i) => skNote(i)).join("") + "</div>"; return;
    }
    const open = !!(this.openTid || this.stranger);
    if (!this.drawn || !$(".ib-msgs", pane)) {
      pane.innerHTML = '<div class="ib-msgs' + (open ? " is-conv" : "") + '"><section class="cl-panel ib-list" id="ib-list"></section>' +
        '<section class="cl-panel ib-conv" id="ib-conv" aria-label="Conversation"></section></div>';
      this.drawn = {};
    }
    $(".ib-msgs", pane).classList.toggle("is-conv", open);
    this.drawList();
    this.drawConv();
  },
  drawList() {
    const el = $("#ib-list");
    const ths = this.threads;
    const withThread = new Set(ths.map((t) => t.id));
    const fresh = this.contacts.filter((c) => !withThread.has(this.tidOf(c)));
    let h = '<header class="cl-panel-h"><h2 class="cl-h">Messages <span class="zh">私信</span></h2></header>';
    if (!ths.length && !this.contacts.length) {
      h += this.teacher
        ? blank("users", "No students yet", "Students can message you once they join one of your classes.", '<a class="cl-btn" href="./teacher#students">' + ic("link") + "Get the invite link</a>")
        : blank("message-square", "No teacher yet", "Join your teacher’s class, then you can message them here.", '<a class="cl-btn" href="./homework">' + ic("user-plus") + "Join a class</a>");
    }
    h += ths.map((th) => {
      const name = this.nameOfThread(th), un = this.myUnread(th), d = tsDate(th.at);
      return '<a class="ib-thr' + (th.id === this.openTid ? " is-on" : "") + (un ? " is-unread" : "") + '" href="#t=' + esc(th.id) + '"' +
        (th.id === this.openTid ? ' aria-current="true"' : "") + ">" + avatar(name) +
        '<span class="ib-thr-b"><span class="ib-thr-top"><b>' + esc(name) + '</b><time datetime="' + d.toISOString() + '">' + shortWhen(d) + "</time></span>" +
        '<span class="ib-thr-bot"><span class="ib-thr-last">' + (th.lf === user.uid ? '<span class="ib-you">You: </span>' : "") + esc(th.last || "") + "</span>" +
        (un ? '<span class="ib-pill" aria-label="' + un + ' unread">' + (un > 99 ? "99+" : un) + "</span>" : "") + "</span></span></a>";
    }).join("");
    if (fresh.length) {
      h += '<div class="ib-day">' + (ths.length ? "Start a conversation" : this.teacher ? "Your students" : "Your teacher") + "</div>" +
        fresh.map((c) => {
          const tid = this.tidOf(c), nm = c.name || (c.role === "teacher" ? "Your teacher" : "Student");
          return '<a class="ib-thr ib-thr-new' + (tid === this.openTid ? " is-on" : "") + '" href="#t=' + esc(tid) + '">' + avatar(nm) +
            '<span class="ib-thr-b"><span class="ib-thr-top"><b>' + esc(nm) + "</b></span>" +
            '<span class="ib-thr-bot"><span class="ib-thr-last">' + esc(this.subOfContact(c)) + "</span></span></span>" + ic("chevron-right", "ib-chev") + "</a>";
        }).join("");
    }
    el.innerHTML = h;
  },
  drawConv() {
    const el = $("#ib-conv");
    if (this.stranger || (this.openTid && !this.threads.find((t) => t.id === this.openTid) && !this.contactForTid(this.openTid))) {
      this.stopConv();
      el.innerHTML = this.convHead(null, "Not available") + blank("circle-alert", "You can’t message this person",
        "Messages are only between a teacher and the students in their classes.", '<a class="cl-btn" href="#messages">' + ic("arrow-left") + "Back to messages</a>");
      this.drawn.conv = null;
      return;
    }
    if (!this.openTid) {
      this.stopConv();
      el.innerHTML = blank("message-square", "Pick a conversation", this.teacher ? "Choose a student on the left to see your messages." : "Choose a conversation on the left.");
      this.drawn.conv = null;
      return;
    }
    const tid = this.openTid;
    const th = this.threads.find((t) => t.id === tid) || this.newThread(tid);
    const c = th.exists ? this.contactOf(th) : this.contactForTid(tid);
    const canSend = !!c;
    // build the frame once per conversation; later snapshots only refresh the header line and the messages
    if (this.drawn.conv !== tid) {
      this.drawn.conv = tid;
      el.innerHTML = this.convHead(th, c ? this.subOfContact(c) : "Not in your classes any more") +
        '<div class="ib-log" id="ib-log" aria-live="polite"></div>' +
        (canSend
          ? '<form class="ib-compose" id="ib-compose"><label class="sr-only" for="ib-text">Message</label>' +
            '<textarea class="cl-in ib-text" id="ib-text" rows="1" maxlength="' + MSG_MAX + '" placeholder="Write a message…" enterkeyhint="send"></textarea>' +
            tip("Send (Enter)", '<button class="cl-btn cl-btn--primary ib-send" type="submit" aria-label="Send">' + ic("send") + "</button>") + "</form>" +
            '<p class="ib-hint">Enter to send · Shift + Enter for a new line</p>'
          : '<p class="ib-closed">' + ic("info") + "<span>You can’t send messages here — " + esc(this.nameOfThread(th)) + " isn’t in your classes any more.</span></p>");
      this.bindCompose(th);
      this.msgs = th.exists ? null : [];
      this.shown = null;   // ids already on screen in this conversation (null = nothing drawn yet)
      this.limitN = MSG_PAGE;
      this.drawLog(true);
    } else {
      const nm = $(".ib-conv-h b", el);
      if (nm) nm.textContent = this.nameOfThread(th);
    }
    if (th.exists && this.known.has(tid) && this.convTid !== tid) this.subscribe(tid);
    this.readOpen();
  },
  contactForTid(tid) { return this.contacts.find((c) => this.tidOf(c) === tid) || null; },
  newThread(tid) {
    const c = this.contactForTid(tid);
    const iT = c && c.role === "student";
    return { id: tid, exists: false, t: iT ? user.uid : c ? c.uid : "", s: iT ? c.uid : user.uid, tu: 0, su: 0,
      tn: iT ? (this.teacher && this.teacher.name) || nameOf(user) : (c && c.name) || "", sn: iT ? c.name : nameOf(user) };
  },
  convHead(th, sub) {
    const name = th ? this.nameOfThread(th) : "Messages";
    return '<header class="ib-conv-h"><a class="cl-btn cl-btn--ghost cl-ibtn ib-back" href="#messages" aria-label="All messages">' + ic("arrow-left") + "</a>" +
      (th ? avatar(name) : "") + '<div class="ib-conv-who"><b>' + esc(name) + "</b><span>" + esc(sub || "") + "</span></div></header>";
  },
  subscribe(tid) {
    this.stopConv();
    this.convTid = tid;
    const q = query(collection(C.db, "threads", tid, "msgs"), orderBy("at"), limitToLast(this.limitN));
    this.convOff = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      if (this.convTid !== tid) return;
      const mine0 = this.msgs && this.msgs.length;
      this.msgs = snap.docs.map((d) => Object.assign({ id: d.id, pending: d.metadata.hasPendingWrites }, d.data({ serverTimestamps: "estimate" })));
      this.more = snap.size >= this.limitN;
      const last = this.msgs[this.msgs.length - 1];
      this.drawLog(!mine0 || (last && last.from === user.uid && last.pending));
    }, (e) => {
      console.warn("conversation listener", e);
      const log = $("#ib-log");
      if (log) log.innerHTML = blank("circle-alert", "Couldn't load this conversation", "Check your connection, then try again.");
    });
  },
  drawLog(toBottom) {
    const log = $("#ib-log");
    if (!log) return;
    const conv = $("#ib-conv");
    const atBottom = conv && conv.getBoundingClientRect().bottom <= window.innerHeight + 160;
    // until the first snapshot: a skeleton of bubbles, so the whole conversation replaces it in one paint
    if (this.msgs === null) {
      log.innerHTML = '<div class="ib-sk" aria-hidden="true">' + [[0, 46], [0, 30], [1, 38], [0, 58], [1, 24], [1, 44], [0, 34]].map(([mine, w]) =>
        '<div class="ib-b' + (mine ? " is-mine" : "") + ' is-first is-last"><span class="sk ib-sk-b" style="width:' + w + '%"></span></div>').join("") + "</div>";
      return;
    }
    const th = this.threads.find((t) => t.id === this.openTid);
    if (!this.msgs.length) {
      const nm = th ? this.nameOfThread(th) : (this.contactForTid(this.openTid) || {}).name || "them";
      log.innerHTML = '<div class="ib-hello"><span class="cl-blank-i">' + ic("message-square") + "</span><b>Say hello to " + esc(nm) + "</b>" +
        "<p>Messages are private between the two of you.</p></div>";
      return;
    }
    let h = this.more ? '<div class="ib-more"><button class="cl-btn cl-btn--sm" id="ib-more">Show earlier messages</button></div>' : "";
    let curDay = "", prev = null;
    // the first draw shows the whole conversation at once with no animation; afterwards only messages that arrive
    // below the last one already shown get .is-new (older ones loaded by "Show earlier messages" don't)
    const first = this.shown === null, shown = this.shown || new Set();
    let lastShown = -1;
    if (!first) this.msgs.forEach((m, i) => { if (shown.has(m.id)) lastShown = i; });
    this.msgs.forEach((m, i) => {
      const d = tsDate(m.at), k = day(d);
      if (k !== curDay) { curDay = k; prev = null; h += '<div class="ib-sep"><span>' + dayLabel(d) + "</span></div>"; }
      const next = this.msgs[i + 1];
      const same = (a, b) => a && b && a.from === b.from && day(tsDate(a.at)) === day(tsDate(b.at)) && Math.abs(tsDate(b.at) - tsDate(a.at)) < 5 * 60e3;
      const mine = m.from === user.uid;
      const firstOfGroup = !same(prev, m), lastOfGroup = !same(m, next);
      const fresh = !first && i > lastShown && !shown.has(m.id);
      h += '<div class="ib-b' + (mine ? " is-mine" : "") + (firstOfGroup ? " is-first" : "") + (lastOfGroup ? " is-last" : "") + (m.pending ? " is-pending" : "") +
        (fresh ? " is-new" : "") + '">' +
        '<div class="ib-bt">' + esc(m.text) + "</div>" +
        (lastOfGroup ? '<span class="ib-bm">' + (m.pending ? "Sending…" : '<time datetime="' + d.toISOString() + '">' + hm(d) + "</time>") + "</span>" : "") + "</div>";
      prev = m;
    });
    log.innerHTML = h;
    this.shown = new Set(this.msgs.map((m) => m.id));
    const more = $("#ib-more", log);
    if (more) more.addEventListener("click", () => {
      const y = document.documentElement.scrollHeight - window.scrollY;
      this.limitN += MSG_PAGE; const tid = this.convTid; this.convTid = null; this.subscribe(tid);
      // keep the reader's place when older messages are added on top
      requestAnimationFrame(() => setTimeout(() => window.scrollTo({ top: document.documentElement.scrollHeight - y, behavior: "instant" }), 250));
    });
    // the first time, jump straight to the end before the browser paints (no smooth scroll through every message);
    // later, a new message glides into view
    if (first) { this.toEnd(true); requestAnimationFrame(() => this.toEnd(true)); }
    else if (toBottom || atBottom) requestAnimationFrame(() => this.toEnd());
  },
  /** Scroll the page so the end of the conversation (the composer) sits at the bottom of the window —
   *  the page scrolls, not an inner box, so the header and the list stay in place above. */
  toEnd(instant) {
    const conv = $("#ib-conv");
    if (!conv) return;
    const y = window.scrollY + conv.getBoundingClientRect().bottom - window.innerHeight + 16;
    // html has scroll-behavior: smooth; "instant" overrides it
    if (y > window.scrollY || conv.getBoundingClientRect().bottom > window.innerHeight)
      window.scrollTo({ top: Math.max(0, y), behavior: instant ? "instant" : "auto" });
  },
  bindCompose(th0) {
    const f = $("#ib-compose");
    if (!f) return;
    const ta = $("#ib-text", f);
    // scrollHeight is rounded down, so a 43.2px line reads as 43: give it a pixel of slack, and only
    // show a scrollbar once the text is really taller than the 200px cap (an empty box never gets one).
    const grow = () => {
      ta.style.height = "auto";
      const need = ta.scrollHeight + 3;
      ta.style.height = Math.min(need, 200) + "px";
      ta.style.overflowY = need > 200 ? "auto" : "hidden";
    };
    ta.addEventListener("input", grow);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); f.requestSubmit(); }
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = ta.value.replace(/\r/g, "").trim();
      if (!text) { ta.focus(); return; }
      if (text.length > MSG_MAX) { toast("That message is too long (" + MSG_MAX + " characters at most)", true); return; }
      const th = this.threads.find((t) => t.id === th0.id) || this.newThread(th0.id);
      ta.value = ""; grow(); ta.focus();
      const btn = $(".ib-send", f);
      btn.disabled = true;
      try {
        await this.send(th, text);
        if (!th.exists || !this.known.has(th.id)) { this.known.add(th.id); this.convTid = null; this.subscribe(th.id); }
      } catch (err) {
        console.warn(err);
        if (!ta.value) { ta.value = text; grow(); }
        toast("Couldn’t send your message — try again", true);
      } finally { btn.disabled = false; }
    });
    // preventScroll: focusing the box mustn't scroll the page before the messages are in (drawLog scrolls to the end)
    if (window.matchMedia("(min-width: 720px)").matches) setTimeout(() => ta.focus({ preventScroll: true }), 50);
  },
  async send(th, text) {
    const iT = th.t === user.uid;
    const c = th.exists ? this.contactOf(th) : this.contactForTid(th.id);
    if (!c) throw new Error("not a contact");
    const tid = th.id, other = iT ? th.s : th.t;
    const mref = doc(collection(C.db, "threads", tid, "msgs"));
    const tref = doc(db(), "threads", tid);
    const cid = c.cids.indexOf(th.c) >= 0 ? th.c : c.cid;
    const last = clip(text, 200);
    const myName = clip(iT ? (this.teacher && this.teacher.name) || nameOf(user) : nameOf(user), 80);
    const b = writeBatch(db());
    b.set(mref, { from: user.uid, text, at: serverTimestamp() });
    if (!th.exists) {
      b.set(tref, { t: th.t, s: th.s, c: cid, tn: clip(iT ? myName : th.tn || "", 80), sn: clip(iT ? th.sn || "" : myName, 80),
        last, lf: user.uid, lm: mref.id, at: serverTimestamp(), tu: iT ? 0 : 1, su: iT ? 1 : 0 });
    } else {
      const upd = { last, lf: user.uid, lm: mref.id, at: serverTimestamp() };
      if (cid !== th.c) upd.c = cid;
      if (iT) { upd.su = increment(1); if (th.tu) upd.tu = 0; if (th.tn !== myName) upd.tn = myName; }
      else { upd.tu = increment(1); if (th.su) upd.su = 0; if (th.sn !== myName) upd.sn = myName; }
      b.update(tref, upd);
    }
    b.set(doc(db(), "inbox", other), { m: increment(1), mt: tid, mm: mref.id }, { merge: true });
    await b.commit();
  },
  /** The open conversation is read while it's on screen: clear my unread count on it (and on the badge). */
  async readOpen() {
    if (this.view !== "msgs" || !this.openTid || document.visibilityState !== "visible" || this.reading) return;
    const th = (this.threads || []).find((t) => t.id === this.openTid);
    const n = th ? this.myUnread(th) : 0;
    if (!n) return;
    this.reading = true;
    try {
      const b = writeBatch(db());
      b.update(doc(db(), "threads", th.id), th.t === user.uid ? { tu: 0 } : { su: 0 });
      b.set(doc(db(), "inbox", user.uid), { m: increment(-n) }, { merge: true });
      await b.commit();
    } catch (e) { console.info("mark read skipped", e && e.code); }
    finally { this.reading = false; }
  }
};

/* ================= RECORDING PORTFOLIO 录音成长档案 =================
 * Student: /homework?rec=1 (linked from the homework list). Teacher: Progress / Students → a current student's recordings.
 * No new upload path and no new collection: each read-aloud homework already keeps the best try of every sentence in
 * submissions/{aid}.tasks[i].items[si] = {score, tone, phone, fluency, tries, rec (Workers KV key), at}; this gathers them
 * over time. Only the best try per homework sentence is stored, so "then vs now" compares the same sentence across
 * different homework. The Worker (functions/api/rec.js) serves a recording only to the student or the teacher in its key.
 * The one write: the student can star a recording — submissions/{aid}.fav = {"t<i>-s<j>": bool} (firestore.rules: own
 * submission only, ≤ 300 entries). KV drops audio 180 days after upload, so older entries keep their score, not the audio. */
const REC_DAYS = 180;
const FOLIO_MONTHS = 3;   // months drawn before "Show earlier months"
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Monday of the week that `ds` (YYYY-MM-DD) falls in. */
function weekOf(ds) { const d = parseDay(ds); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return day(d); }
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const shortDay = (ds) => { const d = parseDay(ds); return MO[d.getMonth()] + " " + d.getDate(); };

/** Every scored read-aloud sentence in these assignments, oldest first. */
function folioItems(asgs, subs) {
  const out = [], now = Date.now();
  asgs.forEach((a) => {
    const sub = subs[a.id];
    if (!sub || !sub.tasks) return;
    const fav = sub.fav || {};
    (a.tasks || []).forEach((t, ti) => {
      const r = t.type === "speak" ? sub.tasks[ti] : null;
      if (!r || !r.items) return;
      (t.sents || []).forEach((si, k) => {
        const it = r.items[si];
        if (!it || typeof it.score !== "number") return;
        const at = it.at || sub.updated || a.date + "T12:00:00.000Z";
        const when = new Date(at);
        if (isNaN(when.getTime())) return;
        const key = "t" + ti + "-s" + si, line = (t.lines || [])[k] || "";
        out.push({ aid: a.id, key, line, title: t.title_zh || a.title || "", hw: a.title || "",
          // the same sentence = the same words (a teacher's text can be edited and its sentences renumbered)
          sid: line ? "z:" + line.replace(/\s+/g, "") : (t.tx ? "x:" + t.tx : "s:" + t.slug) + "#" + si,
          score: Math.round(it.score), tries: it.tries || 1, rec: it.rec || null, at, d: day(when), fav: fav[key] === true,
          old: now - when.getTime() > REC_DAYS * 864e5, tts: t.tx ? line : "", ref: t.tx ? "" : t.slug + "/" + si });
      });
    });
  });
  return out.sort((x, y) => x.at.localeCompare(y.at));
}

/** Only what the stored data supports: counts, best, weekly averages, a weekly streak, repeated sentences. */
function folioStats(items) {
  const wk = {};
  items.forEach((x) => { (wk[weekOf(x.d)] = wk[weekOf(x.d)] || []).push(x.score); });
  const weeks = Object.keys(wk).sort().map((w) => ({ w, n: wk[w].length, avg: Math.round(mean(wk[w])) }));
  let streak = 0, w = weekOf(today());
  if (!wk[w]) w = addDays(w, -7);          // this week isn't over: an empty one doesn't break the streak
  while (wk[w]) { streak++; w = addDays(w, -7); }
  const by = {};
  items.forEach((x) => { (by[x.sid] = by[x.sid] || []).push(x); });
  const pairs = Object.values(by).map((l) => {
    const first = l[0], last = l[l.length - 1];
    return first.aid === last.aid ? null : { first, last, n: new Set(l.map((x) => x.aid)).size, delta: last.score - first.score };
  }).filter(Boolean).sort((p, q) => q.delta - p.delta || q.last.at.localeCompare(p.last.at));
  const best = items.reduce((b, x) => (!b || x.score > b.score || (x.score === b.score && x.at > b.at) ? x : b), null);
  return { n: items.length, sents: Object.keys(by).length, tries: items.reduce((s, x) => s + x.tries, 0), best, weeks, streak, pairs };
}

const Folio = {
  /** o = { mine: bool (the student's own page: can star), name: first name for the empty texts } */
  html(items, o) {
    if (!items.length) {
      return '<div class="cl-panel fo-empty">' + blank("mic", o.mine ? "No recordings yet" : esc(o.name) + " hasn’t recorded anything yet",
        o.mine ? "When you read sentences aloud for homework, each one is saved here with its score — so later you can hear how much you’ve improved."
          : "Read-aloud homework is recorded and scored. Each sentence " + esc(o.name) + " reads shows up here, so you can listen back over the weeks.",
        o.action || "") + "</div>";
    }
    const S = folioStats(items);
    const w0 = S.weeks[0], wN = S.weeks[S.weeks.length - 1];
    const gain = S.weeks.length > 1 ? wN.avg - w0.avg : null;
    let h = '<div class="cl-tiles fo-tiles">' +
      tTile("audio-lines", "Read aloud", S.n + "<small>" + (S.n === 1 ? "sentence" : "sentences") + "</small>",
        S.sents + " different · " + S.tries + (S.tries === 1 ? " try" : " tries"), "") +
      tTile("award", "Best score", S.best.score, esc(clip(S.best.line || S.best.title, 22)), scoreCls(S.best.score) === "good" ? "ok" : "") +
      tTile("trending-up", "Progress", gain == null ? "—" : (gain > 0 ? "+" : gain < 0 ? "−" : "") + Math.abs(gain) + "<small>pts</small>",
        gain == null ? "Shows after a second week" : "Weekly average " + w0.avg + " → " + wN.avg, gain > 0 ? "ok" : gain < 0 ? "warn" : "") +
      tTile("flame", "Week streak", S.streak + "<small>" + (S.streak === 1 ? "week" : "weeks") + "</small>",
        S.streak ? "In a row with a recording" : o.mine ? "Record this week to start" : "No recording last week", S.streak ? "warn" : "") + "</div>";
    // trend: drawn by draw() once the box has a width
    h += '<section class="cl-panel fo-trend"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Score over time <span class="zh">成绩</span></h2>' +
      '<span class="cl-sub">' + (S.weeks.length > 1 ? "Weekly average, " + shortDay(w0.w) + " – " + shortDay(addDays(wN.w, 6)) : "Week of " + shortDay(w0.w)) + "</span></div>" +
      '<div class="fo-legend" aria-hidden="true"><span><i class="fo-lg-line"></i>Weekly average</span><span><i class="fo-lg-dot"></i>One recording</span>' +
      '<span><i class="fo-lg-band"></i>80+</span></div></header><div class="fo-chart" data-fo-chart></div></section>';
    h += this.pairsHtml(S.pairs, o);
    const nFav = items.filter((x) => x.fav).length;
    h += '<section class="cl-panel fo-list"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">All recordings <span class="zh">录音</span></h2>' +
      '<span class="cl-sub">Newest first' + (items.some((x) => x.old) ? " · audio is kept " + REC_DAYS + " days, scores forever" : "") + "</span></div>" +
      (o.mine || nFav ? '<div class="cl-panel-tools fo-filt" role="group" aria-label="Show">' +
        '<button class="cl-pill fo-pill on" data-fo-f="all" aria-pressed="true">All<span class="nt-fc">' + items.length + "</span></button>" +
        '<button class="cl-pill fo-pill" data-fo-f="fav" aria-pressed="false">' + ic("star") + 'Starred<span class="nt-fc" data-fo-nfav>' + nFav + "</span></button></div>" : "") +
      '</header><div class="fo-tl" data-fo-tl></div></section>';
    return h;
  },
  pairsHtml(pairs, o) {
    let h = '<section class="cl-panel fo-tvn"><header class="cl-panel-h"><div class="cl-panel-t"><h2 class="cl-h">Then vs now <span class="zh">前后对比</span></h2>' +
      '<span class="cl-sub">The same sentence in different homework — first try and latest</span></div></header>';
    if (!pairs.length) {
      return h + '<div class="fo-tvn-none"><span class="cl-ti">' + ic("repeat") + "</span><p>" +
        (o.mine ? "No sentence recorded twice yet. When a sentence comes back in later homework, you can play your first and latest recording side by side here."
          : "No sentence recorded twice yet. Assign a text again in a few weeks and both recordings show up here side by side.") + "</p></div></section>";
    }
    const side = (x, k) => {
      const can = x.rec && !x.old;
      return '<div class="fo-ab' + (k === "Now" ? " is-now" : "") + '"><span class="fo-ab-k">' + k + "</span>" +
        this.playBtn(x, "fo-play--sm") + '<span class="fo-ab-d">' + shortDay(x.d) + yearOf(x.d) + (can ? "" : '<small>' + (x.old ? "audio expired" : "no audio") + "</small>") + "</span>" +
        '<span class="cl-score sc-' + scoreCls(x.score) + '">' + x.score + "</span></div>";
    };
    h += '<div class="fo-pairs">' + pairs.map((p, i) => {
      const both = p.first.rec && !p.first.old && p.last.rec && !p.last.old;
      const d = p.delta;
      return '<div class="fo-pair' + (i >= 4 ? " is-more" : "") + '"' + (i >= 4 ? " hidden" : "") + '><div class="fo-pair-h"><span class="fo-z" lang="zh-CN">' + esc(p.first.line || p.first.title) + "</span>" +
        '<span class="fo-delta ' + (d > 0 ? "up" : d < 0 ? "down" : "same") + '">' + (d > 0 ? ic("arrow-up") + "+" + d : d < 0 ? ic("arrow-down") + "−" + -d : "Same score") + "</span></div>" +
        '<div class="fo-ab-row">' + side(p.first, "Then") + side(p.last, "Now") +
        (both ? '<button class="cl-btn cl-btn--sm fo-both" data-rec="' + esc(p.first.rec + " " + p.last.rec) + '" aria-label="Play then and now, one after the other">' + ic("play") + "Play both</button>" : "") +
        "</div>" + (p.n > 2 ? '<span class="fo-pair-n">Recorded in ' + p.n + " homework</span>" : "") + "</div>";
    }).join("") + "</div>";
    if (pairs.length > 4) h += '<button class="nt-more fo-more" data-fo-pairs>Show all ' + pairs.length + " sentences" + ic("chevron-down") + "</button>";
    return h + "</section>";
  },
  playBtn(x, cls) {
    const can = x.rec && !x.old;
    const what = x.line ? ": " + x.line : "";
    return can ? '<button class="fo-play' + (cls ? " " + cls : "") + '" data-rec="' + esc(x.rec) + '" aria-label="Play recording' + esc(what) + '">' + ic("play") + "</button>"
      : tip(x.old ? "Audio expired — recordings are kept " + REC_DAYS + " days" : "No audio was saved for this one",
        '<button class="fo-play is-off' + (cls ? " " + cls : "") + '" disabled aria-label="' + (x.old ? "Audio expired" : "No audio saved") + '">' + ic(x.old ? "clock" : "mic") + "</button>");
  },
  row(x, o) {
    const sc = scoreCls(x.score);
    return '<div class="fo-row' + (x.fav ? " is-fav" : "") + '">' + this.playBtn(x) +
      '<div class="fo-row-b"><span class="fo-z" lang="zh-CN">' + esc(x.line || x.title) + "</span>" +
      '<span class="fo-m"><span lang="zh-CN">' + esc(x.title) + '</span><span class="cl-dot"></span>' + nice(x.d, true) + yearOf(x.d) +
      (x.tries > 1 ? '<span class="cl-dot"></span>best of ' + x.tries : "") +
      (x.rec && !x.old ? "" : '<span class="cl-dot"></span><span class="fo-noaudio">' + (x.old ? "audio expired" : "no audio") + "</span>") + "</span></div>" +
      '<span class="cl-score sc-' + sc + '">' + x.score + "</span>" +
      '<div class="fo-row-a">' + iconBtn("volume-2", "Listen to the model", x.tts ? 'data-tts="' + esc(x.tts) + '"' : 'data-ref="' + esc(x.ref) + '"') +
      (o.mine ? iconBtn("star", x.fav ? "Unstar" : "Star this recording", 'data-fav="' + esc(x.aid + "|" + x.key) + '" aria-pressed="' + x.fav + '"', "fo-star" + (x.fav ? " on" : ""))
        : x.fav ? tip((o.name || "The student") + " starred this", '<span class="fo-star on fo-star-ro" role="img" aria-label="Starred">' + ic("star") + "</span>") : "") +
      "</div></div>";
  },
  /** timeline: months (newest first) → weeks → recordings; "Starred" is one flat list */
  drawList(root, st) {
    const box = $("[data-fo-tl]", root);
    if (!box) return;
    const items = st.items.slice().reverse();
    if (st.filter === "fav") {
      const fav = items.filter((x) => x.fav);
      box.innerHTML = fav.length ? '<div class="fo-week">' + fav.map((x) => this.row(x, st.o)).join("") + "</div>"
        : blank("star", "No starred recordings yet", st.o.mine ? "Tap the star on a recording you’re proud of. It stays here for you — and your teacher can hear it too."
          : esc(st.o.name) + " hasn’t starred any recordings.");
      return this.bindRows(box, st);
    }
    const months = [];
    items.forEach((x) => {
      const m = x.d.slice(0, 7);
      let M = months[months.length - 1];
      if (!M || M.m !== m) months.push(M = { m, weeks: [] });
      const w = weekOf(x.d);
      let W = M.weeks[M.weeks.length - 1];
      if (!W || W.w !== w) M.weeks.push(W = { w, xs: [] });
      W.xs.push(x);
    });
    const show = months.slice(0, st.months);
    box.innerHTML = show.map((M) => {
      const [y, mo] = M.m.split("-").map(Number);
      const n = M.weeks.reduce((s, W) => s + W.xs.length, 0);
      return '<div class="fo-month"><h3 class="fo-month-h">' + MONTHS_LONG[mo - 1] + (y !== new Date().getFullYear() ? " " + y : "") +
        '<span>' + n + (n === 1 ? " recording" : " recordings") + "</span></h3>" +
        M.weeks.map((W) => {
          const avg = Math.round(mean(W.xs.map((x) => x.score)));
          return '<div class="fo-week"><div class="fo-week-h"><span>' + (W.w === weekOf(today()) ? "This week" : "Week of " + shortDay(W.w)) + "</span>" +
            '<span class="fo-week-s">' + W.xs.length + (W.xs.length === 1 ? " recording" : " recordings") + ' · average <b class="sc-' + scoreCls(avg) + '">' + avg + "</b></span></div>" +
            W.xs.map((x) => this.row(x, st.o)).join("") + "</div>";
        }).join("") + "</div>";
    }).join("") +
      (months.length > st.months ? '<button class="nt-more fo-more" data-fo-older>Show earlier months (' + (months.length - st.months) + ")" + ic("chevron-down") + "</button>" : "");
    const older = $("[data-fo-older]", box);
    if (older) older.addEventListener("click", () => { st.months += FOLIO_MONTHS; this.drawList(root, st); });
    this.bindRows(box, st);
  },
  bindRows(box, st) {
    this.bindPlay(box);
    $$("[data-ref]", box).forEach((b) => b.addEventListener("click", () => playUrl(ROOT + "audio/" + b.getAttribute("data-ref") + ".mp3")));
    $$("[data-tts]", box).forEach((b) => b.addEventListener("click", () => ttsSay(b.getAttribute("data-tts"))));
    $$("[data-fav]", box).forEach((b) => b.addEventListener("click", () => this.star(b, st)));
  },
  bindPlay(el) {
    $$("button[data-rec]", el).forEach((b) => b.addEventListener("click", () => this.play(b)));
  },
  /* one recording at a time; "Play both" plays then → now. The button shows a spinner while loading, pause while playing. */
  cur: null,
  stop() {
    const c = this.cur;
    if (!c) return;
    this.cur = null;
    c.audio.pause();
    c.btn.classList.remove("is-playing");
    if (c.btn.isConnected) c.btn.innerHTML = c.html;
    if (c.label != null) c.btn.setAttribute("aria-label", c.label);
  },
  async play(btn) {
    const mine = this.cur && this.cur.btn === btn;
    this.stop();
    if (mine || btn.getAttribute("aria-busy") === "true") return;
    const keys = btn.getAttribute("data-rec").split(" ").filter(Boolean);
    let urls;
    await busy(btn, btn.classList.contains("fo-both") ? "Loading…" : "", async () => {
      try { urls = await Promise.all(keys.map(recUrl)); } catch (e) { toast("Couldn’t load the recording — check your connection", true); }
    });
    if (!urls || !btn.isConnected) return;
    const c = { btn, html: btn.innerHTML, label: btn.getAttribute("aria-label"), audio: new Audio() };
    this.cur = c;
    btn.classList.add("is-playing");
    btn.innerHTML = ic("pause") + (btn.classList.contains("fo-both") ? "Stop" : "");
    btn.setAttribute("aria-label", "Stop");
    let i = 0;
    const next = () => {
      if (this.cur !== c) return;
      if (i >= urls.length) return this.stop();
      c.audio.src = urls[i++];
      c.audio.play().catch(() => this.stop());
    };
    c.audio.addEventListener("ended", () => setTimeout(next, i < urls.length ? 450 : 0));
    next();
  },
  async star(btn, st) {
    const [aid, key] = btn.getAttribute("data-fav").split("|");
    const x = st.items.find((y) => y.aid === aid && y.key === key);
    if (!x) return;
    const on = !x.fav;
    await busy(btn, "", async () => {
      try {
        await updateDoc(doc(db(), "submissions", aid), { ["fav." + key]: on });
        x.fav = on;
        const sub = st.subs[aid];
        if (sub) sub.fav = Object.assign({}, sub.fav, { [key]: on });
      } catch (e) { fail(e); }
    });
    if (x.fav !== on) return;
    const row = btn.closest(".fo-row");
    if (row) row.classList.toggle("is-fav", on);
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? "Unstar" : "Star this recording");
    const tt = btn.closest("sl-tooltip");
    if (tt) tt.setAttribute("content", on ? "Unstar" : "Star this recording");
    const n = $("[data-fo-nfav]", st.root);
    if (n) n.textContent = st.items.filter((y) => y.fav).length;
    toast(on ? "Starred — it’s in your Starred list" : "Unstarred");
    if (st.filter === "fav" && !on) this.drawList(st.root, st);
  },
  /** Inline SVG trend: weekly average line over each recording's score, 80+ band, real dates on the x axis. */
  drawChart(root, st) {
    const box = $("[data-fo-chart]", root);
    if (!box || !st.items.length) return;
    const S = st.stats || (st.stats = folioStats(st.items));
    const W = Math.max(260, Math.round(box.clientWidth || 600)), H = W < 520 ? 190 : 230;
    if (box._w === W) return;
    box._w = W;
    const P = { l: 34, r: 14, t: 12, b: 28 };
    const t0 = parseDay(S.weeks[0].w).getTime(), DAY = 864e5;
    const span = Math.max(7, Math.round((parseDay(S.weeks[S.weeks.length - 1].w).getTime() - t0) / DAY) + 7);
    const lo = Math.min(40, Math.floor(Math.min(...st.items.map((x) => x.score)) / 20) * 20);
    const X = (ds, off) => P.l + (W - P.l - P.r) * ((parseDay(ds).getTime() - t0) / DAY + off) / span;
    const Y = (v) => P.t + (H - P.t - P.b) * (1 - (v - lo) / (100 - lo));
    const f = (n) => Math.round(n * 10) / 10;
    let g = '<rect class="fo-band" x="' + P.l + '" y="' + f(Y(100)) + '" width="' + (W - P.l - P.r) + '" height="' + f(Y(80) - Y(100)) + '" rx="4"/>';
    for (let v = lo; v <= 100; v += 20) {
      g += '<line class="fo-grid" x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + f(Y(v)) + '" y2="' + f(Y(v)) + '"/>' +
        '<text class="fo-ax" x="' + (P.l - 8) + '" y="' + f(Y(v) + 4) + '" text-anchor="end">' + v + "</text>";
    }
    // x ticks: at most ~one label per 90px, on week starts
    const step = Math.max(1, Math.ceil((span / 7) / Math.max(1, Math.floor((W - P.l - P.r) / 90))));
    for (let k = 0; k * 7 < span; k += step) {
      const ds = addDays(S.weeks[0].w, k * 7), x = X(ds, 0);
      g += '<line class="fo-tick" x1="' + f(x) + '" x2="' + f(x) + '" y1="' + (H - P.b) + '" y2="' + (H - P.b + 4) + '"/>' +
        '<text class="fo-ax" x="' + f(x) + '" y="' + (H - P.b + 17) + '" text-anchor="' + (k === 0 ? "start" : "middle") + '">' + shortDay(ds) + "</text>";
    }
    st.items.forEach((x) => {
      g += '<circle class="fo-dot" cx="' + f(X(x.d, .5)) + '" cy="' + f(Y(x.score)) + '" r="3"><title>' + esc(shortDay(x.d) + " · " + x.score + (x.line ? " · " + x.line : "")) + "</title></circle>";
    });
    const pts = S.weeks.map((wk) => [f(X(wk.w, 3.5)), f(Y(wk.avg)), wk]);
    if (pts.length > 1) {
      const line = pts.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1]).join(" ");
      g += '<path class="fo-area" d="' + line + " L" + pts[pts.length - 1][0] + " " + (H - P.b) + " L" + pts[0][0] + " " + (H - P.b) + ' Z"/>' +
        '<path class="fo-line" d="' + line + '"/>';
    }
    pts.forEach((p) => {
      g += '<circle class="fo-pt" cx="' + p[0] + '" cy="' + p[1] + '" r="5"><title>Week of ' + shortDay(p[2].w) + ": average " + p[2].avg +
        " (" + p[2].n + (p[2].n === 1 ? " recording" : " recordings") + ")</title></circle>";
    });
    const id = "fo-c" + (++this.uid);
    const first = S.weeks[0], last = S.weeks[S.weeks.length - 1];
    const desc = S.weeks.length > 1 ? "Weekly average read-aloud score went from " + first.avg + " in the week of " + shortDay(first.w) +
      " to " + last.avg + " in the week of " + shortDay(last.w) + ", over " + S.n + " recordings in " + S.weeks.length + " weeks."
      : S.n + (S.n === 1 ? " recording" : " recordings") + " in the week of " + shortDay(first.w) + ", average " + first.avg + ".";
    box.innerHTML = '<svg class="fo-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="' + id + "t " + id + 'd">' +
      '<title id="' + id + 't">Read-aloud score over time</title><desc id="' + id + 'd">' + esc(desc) + "</desc>" + g + "</svg>" +
      '<ul class="sr-only">' + S.weeks.map((wk) => "<li>Week of " + shortDay(wk.w) + ": average " + wk.avg + ", " + wk.n + " recordings</li>").join("") + "</ul>";
  },
  uid: 0,
  /** draw the dynamic parts and wire everything up; `subs` lets a star update the cached submission */
  bind(root, items, subs, o) {
    const st = { root, items, subs, o, filter: "all", months: FOLIO_MONTHS };
    if (!items.length) return st;
    this.drawChart(root, st);
    this.drawList(root, st);
    this.bindPlay($(".fo-tvn", root));
    const more = $("[data-fo-pairs]", root);
    if (more) more.addEventListener("click", () => { $$(".fo-pair.is-more", root).forEach((el) => { el.hidden = false; }); more.remove(); });
    $$("[data-fo-f]", root).forEach((b) => b.addEventListener("click", () => {
      st.filter = b.getAttribute("data-fo-f");
      $$("[data-fo-f]", root).forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
      this.drawList(root, st);
    }));
    const box = $("[data-fo-chart]", root);
    if (box && window.ResizeObserver) {
      let raf = 0;
      const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!box.isConnected) return ro.disconnect(); this.drawChart(root, st); }); });
      ro.observe(box);
    }
    return st;
  },
  skeleton() {
    return '<div class="sk-fo">' + skLn("110px", 14) + '<div class="cl-sec nt-sec-top">' + skLn("220px", 22) + "</div>" + skTiles(4) +
      '<div class="cl-panel"><div class="cl-panel-h">' + skLn("160px", 20) + '</div><div class="fo-chart"><span class="sk fo-sk-chart"></span></div></div>' +
      '<div class="cl-panel"><div class="cl-panel-h">' + skLn("140px", 20) + "</div>" +
      Array.from({ length: 4 }, (_, i) => '<div class="fo-row"><span class="sk fo-play"></span><div class="fo-row-b">' + skLn(50 + (i * 17) % 35 + "%", 16) +
        skLn(30 + (i * 11) % 20 + "%", 10) + '</div><span class="sk sk-btn fo-sk-sc"></span></div>').join("") + "</div></div>";
  },
};
SK.folio = () => Folio.skeleton();

Object.assign(Student, {
  /** "Your recordings" strip on the homework list (only once there is something to hear) */
  folioStrip() {
    const items = folioItems(this.asg, this.subs);
    if (!items.length) return "";
    const S = folioStats(items);
    const g = S.weeks.length > 1 ? S.weeks[S.weeks.length - 1].avg - S.weeks[0].avg : null;
    return '<a class="rv-strip fo-strip" href="?rec=1"><span class="rv-strip-i">' + ic("audio-lines") + "</span>" +
      '<span class="rv-strip-b"><b>My recordings</b><span>' + S.n + (S.n === 1 ? " sentence" : " sentences") + " read aloud" +
      (g != null && g > 0 ? " · up " + g + " points since " + shortDay(S.weeks[0].w) : " · best score " + S.best.score) + "</span></span>" +
      '<span class="cl-btn">Listen back' + ic("arrow-right") + "</span></a>";
  },
  folio(root) {
    const items = folioItems(this.asg, this.subs);
    const sp = this.asg.find((a) => a.date <= today() && (a.tasks || []).some((t) => t.type === "speak") && status(a, this.subs[a.id]).st !== "done");
    root.innerHTML = '<a class="cl-back" href="./homework">' + ic("arrow-left") + "My homework</a>" +
      '<div class="fo-top"><h2 class="cl-h">My recordings <span class="zh">录音成长档案</span></h2>' +
      "<p>Every sentence you’ve read aloud for homework. Listen back and hear how far you’ve come.</p></div>" +
      Folio.html(items, { mine: true, action: sp ? '<a class="cl-btn cl-btn--primary" href="?a=' + esc(sp.id) + '">' + ic("mic") + "Open your read-aloud homework</a>"
        : '<a class="cl-btn" href="./homework">' + ic("arrow-left") + "My homework</a>" });
    Folio.bind(root, items, this.subs, { mine: true });
  },
});

Object.assign(Teacher, {
  /** A current student's recordings, in the dashboard pane (back returns to the tab it was opened from). */
  folio(sid) {
    const s = this.students.find((x) => x.studentId === sid);
    if (!s) { toast("That student isn’t in your classes any more", true); return; }
    const pane = $("#cl-pane");
    const items = folioItems(this.asg.filter((a) => a.studentId === sid), this.subs);
    const first = s.name.split(" ")[0];
    const back = this.tab === "students" ? "Students" : "Progress";
    pane.innerHTML = '<button class="cl-back fo-back" type="button" data-fo-back>' + ic("arrow-left") + back + "</button>" +
      '<section class="cl-panel fo-who">' + avatar(s.name) + '<div class="fo-who-b"><span class="nt-k">' + ic("audio-lines") + "Recordings · 录音成长档案</span>" +
      '<h2 class="fo-who-n">' + esc(s.name) + "</h2><span class=\"fo-who-m\">" + esc(this.className(s.classId)) + (s.email ? '<span class="cl-dot"></span>' + esc(s.email) : "") + "</span></div>" +
      '<a class="cl-btn fo-who-msg" href="./inbox?with=' + encodeURIComponent(sid) + '">' + ic("message-square") + "Message</a></section>" +
      Folio.html(items, { mine: false, name: first, action: '<a class="cl-btn" href="#assign" data-tab-go="assign">' + ic("calendar-plus") + "Assign read-aloud homework</a>" });
    Folio.bind(pane, items, this.subs, { mine: false, name: first });
    $("[data-fo-back]", pane).addEventListener("click", () => { Folio.stop(); this.show(this.tab); });
    this.bindTabLinks(pane);
    const top = $("#cl-tabs");
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start" });
  },
});
