// 作业系统权限测试 —— D1 版(functions/api/db.js + functions/_db/rules.js)。
// 断言照搬 tests/rules.test.mjs(Firestore 模拟器版),只把读写辅助函数换成直接调 /api/db 的处理函数。
// 不用起任何服务器,不碰线上:node tests/db.rules.test.mjs
import { onRequestPost } from "../functions/api/db.js";
import { d1 } from "./d1/d1shim.mjs";

const P = "daily-chinese-34493";
const env = { DB: d1(), FB_EMULATOR: "1" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let seq = 0;
async function user(email) {
  const uid = "u" + (++seq) + email.replace(/[^a-z0-9]/g, "");
  const t = Math.floor(Date.now() / 1000);
  return { uid, tok: b64({ alg: "none" }) + "." + b64({ aud: P, iss: "https://securetoken.google.com/" + P, sub: uid, iat: t, exp: t + 3600 }) + ".x" };
}
async function api(u, body) {
  const headers = { "content-type": "application/json" };
  if (u) headers.authorization = "Bearer " + u.tok;
  const r = await onRequestPost({ request: new Request("http://localhost/api/db", { method: "POST", headers, body: JSON.stringify(body) }), env });
  const j = await r.json();
  return { status: r.status === 401 ? 403 : r.status, j };
}
// 管理员直接写库(相当于原来的 owner token / classroom_admin.mjs)
function adminSet(path, o) {
  env.DB.raw.prepare("INSERT OR REPLACE INTO docs (path, coll, data, v) VALUES (?, ?, ?, ?)")
    .run(path, path.slice(0, path.lastIndexOf("/")), JSON.stringify(o), Date.now());
}
const exists = (path) => !!env.DB.raw.prepare("SELECT 1 FROM docs WHERE path = ?").get(path);
// "fav.`t0-s2`" -> "fav.t0-s2"(我们的点路径)
const unq = (m) => m.replace(/`/g, "");
function pick(o, mask) {
  const out = {};
  for (const m of mask) {
    const parts = unq(m).split(".");
    let v = o;
    for (const p of parts) v = v == null ? undefined : v[p];
    if (v !== undefined) out[unq(m)] = v;
  }
  return out;
}

const create = (u, path, o) => (u === null ? (adminSet(path, o), 200) : api(u, { op: "commit", writes: [{ t: "set", path, data: o }] }).then((r) => r.status));
function patch(u, path, o, mask) {
  if (u === null) { adminSet(path, o); return 200; }
  let wr;
  if (!mask) wr = { t: "set", path, data: o };
  else if (exists(path)) wr = { t: "update", path, data: pick(o, mask) };
  else wr = { t: "set", path, data: o, merge: true };
  return api(u, { op: "commit", writes: [wr] }).then((r) => r.status);
}
const get = (u, path) => api(u, { op: "get", paths: [path] }).then((r) => (r.status === 200 && !r.j.docs[path] ? 404 : r.status));
const del = (u, path) => u === null ? (env.DB.raw.prepare("DELETE FROM docs WHERE path = ?").run(path), 200) : api(u, { op: "commit", writes: [{ t: "delete", path }] }).then((r) => r.status);
const list = (u, coll, field, val) => api(u, { op: "query", q: { coll, where: field ? [[field, "==", val]] : [] } }).then((r) => r.status);
const listSub = (u, parent, coll) => api(u, { op: "query", q: { coll: parent + "/" + coll, where: [] } }).then((r) => r.status);

// 一条写入:at = 服务器时间,inc = {字段: n} 自增,和网站发的一样
function w(path, o, { create = false, mask = null, at = false, inc = null } = {}) {
  const data = Object.assign({}, mask ? pick(o, mask) : o);
  if (at) data.at = { __sv: "ts" };
  for (const [k, v] of Object.entries(inc || {})) data[k] = { __sv: "inc", n: v };
  if (mask && exists(path)) return { t: "update", path, data };
  return mask ? { t: "set", path, data, merge: true } : { t: "set", path, data };
}
const commit = (u, writes) => api(u, { op: "commit", writes }).then((r) => r.status);
const note = (u, to, nid, o) => commit(u, [w(`inbox/${to}/items/${nid}`, Object.assign({ from: u.uid, read: false }, o), { create: true, at: true }),
  w(`inbox/${to}`, { nk: nid }, { mask: ["nk"], inc: { n: 1 } })]);

let fails = 0;
function expect(name, got, ok) {
  const pass = ok ? got === 200 : got === 403;
  if (!pass) fails++;
  console.log((pass ? "  ✓ " : "  ✗ ") + name + " -> " + got);
}

const T = await user("t@x.dev"), T2 = await user("t2@x.dev"), A = await user("a@x.dev"), B = await user("b@x.dev");
await patch(null, `teachers/${T.uid}`, { name: "T" });
await patch(null, `teachers/${T2.uid}`, { name: "T2" });
const now = "2026-11-30T00:00:00Z";

console.log("teachers");
expect("student cannot make self a teacher", await create(A, `teachers/${A.uid}`, { name: "x" }), false);
expect("teacher reads own teacher doc", await get(T, `teachers/${T.uid}`), true);

console.log("classes / invites");
expect("student cannot create class", await create(A, "classes/c0", { teacherId: A.uid, name: "x", code: "X", created: now }), false);
expect("teacher creates class", await create(T, "classes/c1", { teacherId: T.uid, name: "C1", code: "AAAAAA", created: now }), true);
expect("teacher cannot create class for another teacher", await create(T, "classes/c9", { teacherId: T2.uid, name: "x", code: "x", created: now }), false);
expect("teacher creates invite", await create(T, "invites/AAAAAA", { classId: "c1", teacherId: T.uid, className: "C1", teacherName: "T" }), true);
expect("other teacher cannot hijack invite to own class", await create(T2, "invites/BBBBBB", { classId: "c1", teacherId: T2.uid, className: "x", teacherName: "x" }), false);
expect("invite cannot be overwritten", await patch(T, "invites/AAAAAA", { classId: "c1", teacherId: T.uid, className: "Z", teacherName: "T" }), false);
expect("teacher creates class + invite in one batch (first visit)", await commit(T, [w("classes/c5", { teacherId: T.uid, name: "C5", code: "EEEEEE", created: now }, { create: true }),
  w("invites/EEEEEE", { classId: "c5", teacherId: T.uid, className: "C5", teacherName: "T" }, { create: true })]), true);
expect("other teacher cannot batch an invite onto someone else's class", await commit(T2, [w("invites/FFFFFF", { classId: "c5", teacherId: T2.uid, className: "x", teacherName: "x" }, { create: true })]), false);
expect("teacher repairs a class's invite code (new code + class update in one batch)", await commit(T, [w("classes/c5", { code: "GGGGGG" }, { mask: ["code"] }),
  w("invites/GGGGGG", { classId: "c5", teacherId: T.uid, className: "C5", teacherName: "T" }, { create: true })]), true);
expect("student reads invite by code", await get(A, "invites/AAAAAA"), true);
expect("student cannot list all invites", await list(A, "invites"), false);

console.log("enrollments");
expect("student joins with correct teacherId", await create(A, `enrollments/c1_${A.uid}`, { classId: "c1", teacherId: T.uid, studentId: A.uid, name: "A", email: "a@x.dev", joined: now }), true);
expect("student cannot enroll someone else", await create(A, `enrollments/c1_${B.uid}`, { classId: "c1", teacherId: T.uid, studentId: B.uid, name: "B", email: "", joined: now }), false);
expect("student cannot forge teacherId", await create(B, `enrollments/c1_${B.uid}`, { classId: "c1", teacherId: T2.uid, studentId: B.uid, name: "B", email: "", joined: now }), false);
expect("student cannot rename self", await patch(A, `enrollments/c1_${A.uid}`, { name: "Boss" }, ["name"]), false);
expect("teacher renames student", await patch(T, `enrollments/c1_${A.uid}`, { name: "Anna" }, ["name"]), true);
expect("teacher cannot move student to another teacher", await patch(T, `enrollments/c1_${A.uid}`, { teacherId: T2.uid }, ["teacherId"]), false);
expect("other teacher cannot read enrollment", await get(T2, `enrollments/c1_${A.uid}`), false);
expect("other student cannot read enrollment", await get(B, `enrollments/c1_${A.uid}`), false);

console.log("templates");
expect("teacher creates template", await create(T, "templates/p1", { teacherId: T.uid, title: "H1", tasks: [] }), true);
expect("student cannot read template", await get(A, "templates/p1"), false);
expect("other teacher cannot read template", await get(T2, "templates/p1"), false);

console.log("assignments");
const asg = { teacherId: T.uid, studentId: A.uid, classId: "c1", title: "H1", tasks: [], date: "2026-11-30", feedback: "" };
expect("teacher assigns to enrolled student", await create(T, "assignments/a1", asg), true);
expect("teacher cannot assign to non-enrolled student", await create(T, "assignments/a2", Object.assign({}, asg, { studentId: B.uid })), false);
expect("other teacher cannot assign via someone else's class", await create(T2, "assignments/a3", Object.assign({}, asg, { teacherId: T2.uid })), false);
expect("student cannot create assignment", await create(A, "assignments/a4", Object.assign({}, asg)), false);
expect("student reads own assignment", await get(A, "assignments/a1"), true);
expect("other student cannot read it", await get(B, "assignments/a1"), false);
expect("student lists own assignments", await list(A, "assignments", "studentId", A.uid), true);
expect("student cannot list another's assignments", await list(B, "assignments", "studentId", A.uid), false);
expect("student cannot edit assignment (e.g. feedback)", await patch(A, "assignments/a1", { feedback: "great" }, ["feedback"]), false);
expect("teacher writes feedback", await patch(T, "assignments/a1", { feedback: "great" }, ["feedback"]), true);
expect("teacher cannot reassign to another student", await patch(T, "assignments/a1", { studentId: B.uid }, ["studentId"]), false);

console.log("submissions");
const sub = { assignmentId: "a1", studentId: A.uid, teacherId: T.uid, updated: now, completed: false };
expect("other student cannot submit for a1", await create(B, "submissions/a1", Object.assign({}, sub, { studentId: B.uid })), false);
expect("student cannot submit with wrong teacherId", await create(A, "submissions/a1", Object.assign({}, sub, { teacherId: T2.uid })), false);
expect("student submits", await create(A, "submissions/a1", sub), true);
expect("student updates own results", await patch(A, "submissions/a1", { completed: true }, ["completed"]), true);
expect("student cannot change teacherId", await patch(A, "submissions/a1", { teacherId: T2.uid }, ["teacherId"]), false);
expect("teacher reads submission", await get(T, "submissions/a1"), true);
expect("teacher cannot edit results", await patch(T, "submissions/a1", { completed: false }, ["completed"]), false);
expect("other teacher cannot read submission", await get(T2, "submissions/a1"), false);
console.log("tone drill homework (task type \"tones\": no new collections, same rules as the other tasks)");
const toneTasks = [{ type: "tones", mode: "combos", pats: ["2-3", "3-2", "3-3"], ans: "pick", n: 10, title_zh: "声调组合" },
  { type: "tones", mode: "pairs", syl: 1, n: 10, title_zh: "最小对立词" }];
expect("teacher saves a tone drill template", await create(T, "templates/pt", { teacherId: T.uid, title: "Tones", tasks: toneTasks }), true);
expect("student cannot read the tone drill template", await get(A, "templates/pt"), false);
expect("teacher assigns a tone drill", await create(T, "assignments/at", Object.assign({}, asg, { title: "Tones", tasks: toneTasks })), true);
expect("tone drill can't go to a student outside the class", await create(T, "assignments/at2", Object.assign({}, asg, { studentId: B.uid, tasks: toneTasks })), false);
expect("student reads the tone drill", await get(A, "assignments/at"), true);
const toneRes = { done: true, correct: 7, total: 10, per: { "2-3": [3, 3], "3-3": [2, 4], "3-2": [2, 3] }, wrong: ["雨伞", "以前"], tries: 1, at: now };
const toneSub = { assignmentId: "at", studentId: A.uid, teacherId: T.uid, updated: now, tasks: { 0: toneRes }, completed: false, pct: 50, score: 70 };
expect("other student cannot save a tone result for it", await create(B, "submissions/at", Object.assign({}, toneSub, { studentId: B.uid })), false);
expect("student saves the tone drill result", await create(A, "submissions/at", toneSub), true);
expect("student adds the minimal-pairs result", await patch(A, "submissions/at", { tasks: { 1: { done: true, correct: 6, total: 10, per: { "3|4": [2, 4] }, wrong: [], tries: 1, at: now } },
  completed: true, pct: 100 }, ["tasks.1", "completed", "pct"]), true);
expect("teacher reads the tone result", await get(T, "submissions/at"), true);
expect("teacher cannot change the tone result", await patch(T, "submissions/at", { tasks: { 0: Object.assign({}, toneRes, { correct: 10 }) } }, ["tasks.0"]), false);
expect("other teacher cannot read the tone result", await get(T2, "submissions/at"), false);
expect("other student cannot read the tone result", await get(B, "submissions/at"), false);
console.log("recording portfolio (submissions: read-aloud recordings + stars)");
const favMask = (k) => ["fav.`" + k + "`"];
expect("student reads own recordings (own submission)", await get(A, "submissions/a1"), true);
expect("student lists own submissions (portfolio)", await list(A, "submissions", "studentId", A.uid), true);
expect("other student cannot read the recordings", await get(B, "submissions/a1"), false);
expect("other student cannot list them", await list(B, "submissions", "studentId", A.uid), false);
expect("other teacher cannot list them", await list(T2, "submissions", "studentId", A.uid), false);
expect("signed-out visitor cannot read the recordings", await get(null, "submissions/a1"), false);
expect("student stars a recording", await patch(A, "submissions/a1", { fav: { "t0-s1": true } }, favMask("t0-s1")), true);
expect("student unstars it", await patch(A, "submissions/a1", { fav: { "t0-s1": false } }, favMask("t0-s1")), true);
expect("teacher cannot star the student's recording", await patch(T, "submissions/a1", { fav: { "t0-s2": true } }, favMask("t0-s2")), false);
expect("other student cannot star it", await patch(B, "submissions/a1", { fav: { "t0-s2": true } }, favMask("t0-s2")), false);
expect("other teacher cannot star it", await patch(T2, "submissions/a1", { fav: { "t0-s2": true } }, favMask("t0-s2")), false);
expect("signed-out visitor cannot star it", await patch(undefined, "submissions/a1", { fav: { "t0-s0": true } }, ["fav"]), false);
expect("stars: fav must be a map", await patch(A, "submissions/a1", { fav: ["t0-s1"] }, ["fav"]), false);
expect("stars: 300 entries accepted", await patch(A, "submissions/a1", { fav: Object.fromEntries(Array.from({ length: 300 }, (_, i) => ["t0-s" + i, true])) }, ["fav"]), true);
expect("stars: over 300 entries refused", await patch(A, "submissions/a1", { fav: Object.fromEntries(Array.from({ length: 301 }, (_, i) => ["t0-s" + i, true])) }, ["fav"]), false);
expect("teacher lists own submissions", await list(T, "submissions", "teacherId", T.uid), true);
expect("teacher deletes submission", await del(T, "submissions/a1"), true);


console.log("inbox: notifications");
expect("teacher notifies enrolled student (assigned) + badge +1", await note(T, A.uid, "asg_a1", { type: "assigned", fromName: "T", title: "H1", aid: "a1", cid: "c1", date: "2026-11-30" }), true);
expect("same notification id again is refused (no duplicates)", await note(T, A.uid, "asg_a1", { type: "assigned", title: "H1", cid: "c1" }), false);
expect("teacher cannot notify a student outside their classes", await note(T, B.uid, "asg_x", { type: "assigned", title: "H", cid: "c1" }), false);
expect("other teacher cannot notify via someone else's class", await note(T2, A.uid, "asg_y", { type: "assigned", title: "H", cid: "c1" }), false);
expect("stranger cannot forge from = teacher", await commit(B, [w(`inbox/${A.uid}/items/fake1`, { type: "assigned", from: T.uid, read: false, cid: "c1" }, { create: true, at: true })]), false);
expect("student notifies own teacher (done, score)", await note(A, T.uid, "done_a1", { type: "done", fromName: "A", title: "H1", aid: "a1", cid: "c1", score: 92 }), true);
expect("student cannot notify another student", await note(A, B.uid, "done_x", { type: "done", title: "H1", cid: "c1" }), false);
expect("student cannot send a teacher-only type", await note(A, T.uid, "asg_z", { type: "assigned", title: "H1", cid: "c1" }), false);
expect("unknown notification type is refused", await note(T, A.uid, "spam_1", { type: "spam", title: "x", cid: "c1" }), false);
expect("oversized notification text is refused", await note(T, A.uid, "fb_long", { type: "feedback", title: "H1", text: "x".repeat(501), cid: "c1" }), false);
expect("forged timestamp is refused", await commit(T, [w(`inbox/${A.uid}/items/asg_t`, { type: "assigned", from: T.uid, read: false, cid: "c1", at: now }, { create: true })]), false);
expect("student makes own due-soon reminder", await commit(A, [w(`inbox/${A.uid}/items/due_a1`, { type: "due", from: A.uid, read: false, title: "H1", aid: "a1", due: "2026-12-01" }, { create: true, at: true })]), true);
expect("student cannot put a reminder in someone else's inbox", await commit(A, [w(`inbox/${B.uid}/items/due_a1`, { type: "due", from: A.uid, read: false, title: "H1" }, { create: true, at: true })]), false);
expect("badge +1 without a new notification is refused", await commit(T, [w(`inbox/${A.uid}`, { nk: "asg_a1" }, { mask: ["nk"], inc: { n: 1 } })]), false);
expect("badge +5 is refused", await commit(T, [w(`inbox/${A.uid}/items/asg_b`, { type: "assigned", from: T.uid, read: false, cid: "c1" }, { create: true, at: true }),
  w(`inbox/${A.uid}`, { nk: "asg_b" }, { mask: ["nk"], inc: { n: 5 } })]), false);
expect("student reads own notifications", await listSub(A, `inbox/${A.uid}`, "items"), true);
expect("student reads own badge doc", await get(A, `inbox/${A.uid}`), true);
expect("others cannot list someone's notifications", await listSub(B, `inbox/${A.uid}`, "items"), false);
expect("teacher cannot read the student's inbox", await get(T, `inbox/${A.uid}/items/asg_a1`), false);
expect("teacher cannot read the student's badge doc", await get(T, `inbox/${A.uid}`), false);
expect("student marks own notification read", await patch(A, `inbox/${A.uid}/items/asg_a1`, { read: true }, ["read"]), true);
expect("student cannot edit a notification's text", await patch(A, `inbox/${A.uid}/items/asg_a1`, { title: "x" }, ["title"]), false);
expect("sender cannot mark the recipient's notification read", await patch(T, `inbox/${A.uid}/items/asg_a1`, { read: true }, ["read"]), false);
expect("student resets own badge", await patch(A, `inbox/${A.uid}`, { n: 0, m: 0 }, ["n", "m"]), true);

console.log("inbox: messages");
const tid = `${T.uid}_${A.uid}`;
const msg = (u, t, mid, text, thread, to, opts) => commit(u, [w(`threads/${t}/msgs/${mid}`, { from: u.uid, text }, { create: true, at: true }),
  w(`threads/${t}`, Object.assign({ last: text.slice(0, 200), lf: u.uid, lm: mid }, thread), Object.assign({ at: true }, opts || {})),
  w(`inbox/${to}`, { mt: t, mm: mid }, { mask: ["mt", "mm"], inc: { m: 1 } })]);
expect("teacher starts a conversation with own student", await msg(T, tid, "m1", "Hi Anna!", { t: T.uid, s: A.uid, c: "c1", tn: "T", sn: "Anna", tu: 0, su: 1 }, A.uid, { create: true }), true);
expect("student replies (teacher unread +1)", await commit(A, [w(`threads/${tid}/msgs/m2`, { from: A.uid, text: "Hello!" }, { create: true, at: true }),
  w(`threads/${tid}`, { last: "Hello!", lf: A.uid, lm: "m2", su: 0 }, { mask: ["last", "lf", "lm", "su", "at"], at: true, inc: { tu: 1 } }),
  w(`inbox/${T.uid}`, { mt: tid, mm: "m2" }, { mask: ["mt", "mm"], inc: { m: 1 } })]), true);
expect("student reads the conversation", await listSub(A, `threads/${tid}`, "msgs"), true);
expect("student lists own threads", await list(A, "threads", "s", A.uid), true);
expect("another student cannot read the conversation", await listSub(B, `threads/${tid}`, "msgs"), false);
expect("another student cannot read the thread", await get(B, `threads/${tid}`), false);
expect("another teacher cannot read the conversation", await listSub(T2, `threads/${tid}`, "msgs"), false);
expect("stranger cannot start a thread with a teacher", await msg(B, `${T.uid}_${B.uid}`, "m1", "hey", { t: T.uid, s: B.uid, c: "c1", tn: "T", sn: "B", tu: 1, su: 0 }, T.uid, { create: true }), false);
expect("teacher cannot message a student outside their classes", await msg(T, `${T.uid}_${B.uid}`, "m1", "hey", { t: T.uid, s: B.uid, c: "c1", tn: "T", sn: "B", tu: 0, su: 1 }, B.uid, { create: true }), false);
expect("student cannot message another student", await msg(A, `${B.uid}_${A.uid}`, "m1", "hey", { t: B.uid, s: A.uid, c: "c1", tn: "B", sn: "A", tu: 1, su: 0 }, B.uid, { create: true }), false);
expect("cannot forge the sender of a message", await commit(A, [w(`threads/${tid}/msgs/m3`, { from: T.uid, text: "I am the teacher" }, { create: true, at: true }),
  w(`threads/${tid}`, { last: "x", lf: A.uid, lm: "m3", su: 0 }, { mask: ["last", "lf", "lm", "su", "at"], at: true, inc: { tu: 1 } })]), false);
expect("a message without the thread update is refused", await commit(A, [w(`threads/${tid}/msgs/m4`, { from: A.uid, text: "sneaky" }, { create: true, at: true })]), false);
expect("a 2001-character message is refused", await commit(A, [w(`threads/${tid}/msgs/m5`, { from: A.uid, text: "x".repeat(2001) }, { create: true, at: true }),
  w(`threads/${tid}`, { last: "x", lf: A.uid, lm: "m5", su: 0 }, { mask: ["last", "lf", "lm", "su", "at"], at: true, inc: { tu: 1 } })]), false);
expect("student cannot edit a message", await patch(A, `threads/${tid}/msgs/m2`, { text: "edited" }, ["text"]), false);
expect("student cannot delete a message", await del(A, `threads/${tid}/msgs/m2`), false);
expect("student marks the thread read (own unread = 0)", await patch(A, `threads/${tid}`, { su: 0 }, ["su"]), true);
expect("student cannot clear the teacher's unread", await patch(A, `threads/${tid}`, { tu: 0 }, ["tu"]), false);
expect("student cannot rename the teacher", await patch(A, `threads/${tid}`, { tn: "Bob" }, ["tn"]), false);
expect("message badge +1 without a new message is refused", await commit(T, [w(`inbox/${A.uid}`, { mt: tid, mm: "m1" }, { mask: ["mt", "mm"], inc: { m: 1 } })]), false);

console.log("word review: cards (srs/{uid}) + teacher summary (enrollments.rv)");
const anon = (path) => get(null, path);
const card = { d: "2026-12-04", i: 2, e: 250, r: 1, l: 0, t: "2026-12-02", f: "2026-12-02" };
expect("student writes own review cards", await patch(A, `srs/${A.uid}`, { c: { "苹果": card }, upd: now }), true);
expect("student reads own review cards", await get(A, `srs/${A.uid}`), true);
expect("teacher cannot read the student's cards", await get(T, `srs/${A.uid}`), false);
expect("other student cannot read them", await get(B, `srs/${A.uid}`), false);
expect("other student cannot write them", await patch(B, `srs/${A.uid}`, { c: {} }), false);
expect("signed-out visitor cannot read them", await anon(`srs/${A.uid}`), false);
expect("review cards: unknown fields refused", await patch(A, `srs/${A.uid}`, { c: {}, admin: true }), false);
const rv = { d: "2026-12-02", n: 6, o: 3, h: { "2026-12-09": 1 }, nw: 2, nt: 0, log: { "2026-12-02": [8, 6, 5] }, st: 2, sd: "2026-12-02" };
expect("student writes own review summary on the enrollment", await patch(A, `enrollments/c1_${A.uid}`, { rv }, ["rv"]), true);
expect("student reads own summary", await get(A, `enrollments/c1_${A.uid}`), true);
expect("teacher of the enrolled student reads the summary", await get(T, `enrollments/c1_${A.uid}`), true);
expect("teacher lists own students (summaries included)", await list(T, "enrollments", "teacherId", T.uid), true);
expect("other teacher cannot read the summary", await get(T2, `enrollments/c1_${A.uid}`), false);
expect("other teacher cannot list another teacher's students", await list(T2, "enrollments", "teacherId", T.uid), false);
expect("other student cannot read the summary", await get(B, `enrollments/c1_${A.uid}`), false);
expect("signed-out visitor cannot read the summary", await anon(`enrollments/c1_${A.uid}`), false);
expect("teacher cannot write the student's summary", await patch(T, `enrollments/c1_${A.uid}`, { rv: Object.assign({}, rv, { st: 99 }) }, ["rv"]), false);
expect("other student cannot write the summary", await patch(B, `enrollments/c1_${A.uid}`, { rv }, ["rv"]), false);
expect("other teacher cannot write the summary", await patch(T2, `enrollments/c1_${A.uid}`, { rv }, ["rv"]), false);
expect("student cannot change teacherId along with rv", await patch(A, `enrollments/c1_${A.uid}`, { rv, teacherId: T2.uid }, ["rv", "teacherId"]), false);
expect("summary with unknown fields refused", await patch(A, `enrollments/c1_${A.uid}`, { rv: Object.assign({ words: ["苹果"] }, rv) }, ["rv"]), false);
expect("summary with a non-number count refused", await patch(A, `enrollments/c1_${A.uid}`, { rv: Object.assign({}, rv, { o: "3" }) }, ["rv"]), false);
expect("summary with more than 31 log days refused", await patch(A, `enrollments/c1_${A.uid}`,
  { rv: Object.assign({}, rv, { log: Object.fromEntries(Array.from({ length: 32 }, (_, i) => ["2026-10-" + String(i).padStart(2, "0"), [1, 1, 1]])) }) }, ["rv"]), false);

console.log("lesson notes (notes/{nid})");
const nt = { teacherId: T.uid, studentId: A.uid, classId: "c1", tn: "T", date: "2026-12-02", title: "Ordering food", summary: "We practised ordering.",
  homework: "Read the menu aloud.", words: [{ z: "菜单", p: "càidān", e: "menu" }], sents: [{ z: "我要一碗米饭。", e: "I'd like a bowl of rice." }], created: now, updated: now };
const N = (o) => Object.assign({}, nt, o);
expect("teacher writes a note for an enrolled student", await create(T, "notes/n1", nt), true);
expect("student reads the note", await get(A, "notes/n1"), true);
expect("student lists own notes", await list(A, "notes", "studentId", A.uid), true);
expect("teacher reads own note", await get(T, "notes/n1"), true);
expect("teacher lists own notes", await list(T, "notes", "teacherId", T.uid), true);
expect("other teacher cannot read the note", await get(T2, "notes/n1"), false);
expect("other student cannot read the note", await get(B, "notes/n1"), false);
expect("signed-out visitor cannot read the note", await anon("notes/n1"), false);
expect("other student cannot list someone's notes", await list(B, "notes", "studentId", A.uid), false);
expect("other teacher cannot list a teacher's notes", await list(T2, "notes", "teacherId", T.uid), false);
expect("nobody can list all notes", await list(B, "notes"), false);
expect("teacher cannot write a note for a student outside their classes", await create(T, "notes/n2", N({ studentId: B.uid })), false);
expect("other teacher cannot write via someone else's class", await create(T2, "notes/n3", N({ teacherId: T2.uid })), false);
expect("cannot forge teacherId (note in another teacher's name)", await create(T2, "notes/n4", nt), false);
expect("student cannot write a note", await create(A, "notes/n5", N({ teacherId: A.uid })), false);
expect("stranger cannot write a note", await create(B, "notes/n6", N({ teacherId: B.uid, studentId: B.uid })), false);
expect("student cannot edit the note", await patch(A, "notes/n1", { summary: "I did great" }, ["summary"]), false);
expect("student cannot delete the note", await del(A, "notes/n1"), false);
expect("teacher edits the note (adds a word)", await patch(T, "notes/n1", N({ words: nt.words.concat([{ z: "饺子", p: "jiǎozi", e: "dumplings" }]), updated: "2026-12-02T10:00:00Z" })), true);
expect("teacher cannot move the note to another student", await patch(T, "notes/n1", { studentId: B.uid }, ["studentId"]), false);
expect("teacher cannot change created", await patch(T, "notes/n1", { created: "2020-01-01" }, ["created"]), false);
expect("other teacher cannot edit the note", await patch(T2, "notes/n1", { title: "x" }, ["title"]), false);
expect("other teacher cannot delete the note", await del(T2, "notes/n1"), false);
expect("note: unknown field refused", await create(T, "notes/n7", N({ admin: true })), false);
expect("note: title over 120 characters refused", await create(T, "notes/n8", N({ title: "x".repeat(121) })), false);
expect("note: summary over 4000 characters refused", await create(T, "notes/n9", N({ summary: "x".repeat(4001) })), false);
expect("note: homework over 2000 characters refused", await create(T, "notes/n10", N({ homework: "x".repeat(2001) })), false);
expect("note: more than 60 words refused", await create(T, "notes/n11", N({ words: Array.from({ length: 61 }, (_, i) => ({ z: "字" + i, p: "zì", e: "x" })) })), false);
expect("note: more than 20 sentences refused", await create(T, "notes/n12", N({ sents: Array.from({ length: 21 }, () => ({ z: "好。", e: "Good." })) })), false);
expect("note: words must be a list", await create(T, "notes/n13", N({ words: "菜单" })), false);
expect("note: bad date refused", await create(T, "notes/n14", N({ date: "tomorrow" })), false);
expect("note: empty note (no summary, words or sentences) refused", await create(T, "notes/n15", N({ summary: "", words: [], sents: [] })), false);
expect("note: missing required field refused", await create(T, "notes/n16", Object.fromEntries(Object.entries(nt).filter(([k]) => k !== "words"))), false);
expect("note: 60 words at the limit accepted", await create(T, "notes/n17", N({ words: Array.from({ length: 60 }, (_, i) => ({ z: "字" + i, p: "zì", e: "x" })) })), true);
expect("teacher notifies the student about the note + badge +1", await note(T, A.uid, "note_n1", { type: "note", fromName: "T", nid: "n1", cid: "c1", date: "2026-12-02", n: 2, title: "Ordering food" }), true);
expect("note notification for a student outside the class refused", await note(T, B.uid, "note_n2", { type: "note", nid: "n2", cid: "c1", n: 1 }), false);
expect("student cannot send a note notification", await note(A, T.uid, "note_x", { type: "note", nid: "n1", cid: "c1" }), false);
expect("note notification with an oversized note id refused", await note(T, A.uid, "note_long", { type: "noteup", nid: "x".repeat(61), cid: "c1" }), false);
expect("teacher deletes the note", await del(T, "notes/n1"), true);
expect("teacher of a student who left cannot edit an old note", await (async () => {
  await patch(null, "enrollments/c1_gone", { classId: "c1", teacherId: T.uid, studentId: "gone", name: "G", email: "", joined: now });
  await create(T, "notes/n20", N({ studentId: "gone" }));
  await del(null, "enrollments/c1_gone");
  return patch(T, "notes/n20", N({ studentId: "gone", title: "edited" }));
})(), false);
expect("…but can still delete it", await del(T, "notes/n20"), true);

console.log("teacher texts (texts/{tid})");
const tx = { teacherId: T.uid, tn: "T", title: "周末去爬山", level: 2, body: "上个周末，我和朋友去爬山。山不高，可是风景很美。", en: "Last weekend I went hiking.",
  words: [{ z: "爬山", p: "páshān", e: "to climb a mountain" }, { z: "风景", p: "fēngjǐng", e: "scenery", g: true }], sids: {}, created: now, updated: now };
const X = (o) => Object.assign({}, tx, o);
expect("teacher writes a text", await create(T, "texts/x1", tx), true);
expect("teacher reads own text", await get(T, "texts/x1"), true);
expect("teacher lists own texts", await list(T, "texts", "teacherId", T.uid), true);
expect("student not assigned cannot read the text", await get(A, "texts/x1"), false);
expect("other teacher cannot read the text", await get(T2, "texts/x1"), false);
expect("signed-out visitor cannot read the text", await anon("texts/x1"), false);
expect("other teacher cannot list a teacher's texts", await list(T2, "texts", "teacherId", T.uid), false);
expect("student cannot list a teacher's texts", await list(A, "texts", "teacherId", T.uid), false);
expect("nobody can list all texts", await list(T, "texts"), false);
expect("teacher lets an assigned student read it (sids.<uid> = class)", await patch(T, "texts/x1", { sids: { [A.uid]: "c1" } }, ["sids.`" + A.uid + "`"]), true);
expect("assigned student in the class reads the text", await get(A, "texts/x1"), true);
expect("assigned student still cannot list the teacher's texts", await list(A, "texts", "teacherId", T.uid), false);
expect("student cannot edit the text", await patch(A, "texts/x1", { title: "mine now" }, ["title"]), false);
expect("student cannot delete the text", await del(A, "texts/x1"), false);
expect("student cannot add a friend to the readers", await patch(A, "texts/x1", { sids: { [B.uid]: "c1" } }, ["sids.`" + B.uid + "`"]), false);
expect("listed in sids but not in the teacher's class: cannot read", await (async () => {
  await patch(T, "texts/x1", { sids: { [B.uid]: "c1" } }, ["sids.`" + B.uid + "`"]);
  return get(B, "texts/x1");
})(), false);
expect("listed under another teacher's class id: cannot read", await (async () => {
  await create(T2, "classes/k2", { teacherId: T2.uid, name: "K2", code: "KKKKKK", created: now });
  await create(B, `enrollments/k2_${B.uid}`, { classId: "k2", teacherId: T2.uid, studentId: B.uid, name: "B", email: "", joined: now });
  await patch(T, "texts/x1", { sids: { [B.uid]: "k2" } }, ["sids.`" + B.uid + "`"]);
  return get(B, "texts/x1");
})(), false);
const C = await user("c@x.dev");
expect("a student who left the class can no longer read it", await (async () => {
  await create(C, `enrollments/c1_${C.uid}`, { classId: "c1", teacherId: T.uid, studentId: C.uid, name: "C", email: "", joined: now });
  await patch(T, "texts/x1", { sids: { [C.uid]: "c1" } }, ["sids.`" + C.uid + "`"]);
  const before = await get(C, "texts/x1");
  await del(C, `enrollments/c1_${C.uid}`);
  return before === 200 ? get(C, "texts/x1") : 500;
})(), false);
expect("other teacher cannot edit the text", await patch(T2, "texts/x1", { title: "x" }, ["title"]), false);
expect("other teacher cannot add readers", await patch(T2, "texts/x1", { sids: { [B.uid]: "k2" } }, ["sids.`" + B.uid + "`"]), false);
expect("other teacher cannot delete the text", await del(T2, "texts/x1"), false);
expect("cannot forge teacherId (text in another teacher's name)", await create(T2, "texts/x2", tx), false);
expect("student cannot write a text", await create(A, "texts/x3", X({ teacherId: A.uid })), false);
expect("stranger cannot write a text", await create(B, "texts/x4", X({ teacherId: B.uid })), false);
expect("signed-out visitor cannot write a text", await create(undefined, "texts/x5", tx), false);
expect("a new text can't come with readers already in it", await create(T, "texts/x6", X({ sids: { [A.uid]: "c1" } })), false);
expect("teacher edits the text", await patch(T, "texts/x1", { title: "周末爬山", body: "我们去爬山。", updated: "2026-12-02T10:00:00Z" }, ["title", "body", "updated"]), true);
expect("teacher cannot hand the text to another teacher", await patch(T, "texts/x1", { teacherId: T2.uid }, ["teacherId"]), false);
expect("teacher cannot change created", await patch(T, "texts/x1", { created: "2020-01-01" }, ["created"]), false);
expect("text: unknown field refused", await create(T, "texts/x7", X({ admin: true })), false);
expect("text: title over 80 characters refused", await create(T, "texts/x8", X({ title: "题".repeat(81) })), false);
expect("text: empty title refused", await create(T, "texts/x9", X({ title: "" })), false);
expect("text: body over 3000 characters refused", await create(T, "texts/x10", X({ body: "字".repeat(3001) })), false);
expect("text: empty body refused", await create(T, "texts/x11", X({ body: "" })), false);
expect("text: translation over 5000 characters refused", await create(T, "texts/x12", X({ en: "x".repeat(5001) })), false);
expect("text: more than 60 words refused", await create(T, "texts/x13", X({ words: Array.from({ length: 61 }, (_, i) => ({ z: "字" + i, p: "zì", e: "x" })) })), false);
expect("text: words must be a list", await create(T, "texts/x14", X({ words: "爬山" })), false);
expect("text: level 7 refused", await create(T, "texts/x15", X({ level: 7 })), false);
expect("text: level as text refused", await create(T, "texts/x16", X({ level: "2" })), false);
expect("text: teacher name over 80 characters refused", await create(T, "texts/x17", X({ tn: "x".repeat(81) })), false);
expect("text: missing body refused", await create(T, "texts/x18", Object.fromEntries(Object.entries(tx).filter(([k]) => k !== "body"))), false);
expect("text: sids must be a map", await create(T, "texts/x19", X({ sids: [A.uid] })), false);
expect("text: more than 500 readers refused", await patch(T, "texts/x1", X({ sids: Object.fromEntries(Array.from({ length: 501 }, (_, i) => ["s" + i, "c1"])) })), false);
expect("text: body of 3000 and 60 words at the limit accepted", await create(T, "texts/x20", X({ body: "字".repeat(3000), words: Array.from({ length: 60 }, (_, i) => ({ z: "字" + i, p: "zì", e: "x" })) })), true);
expect("text: level 0 (no level) and no translation accepted", await create(T, "texts/x21", Object.fromEntries(Object.entries(X({ level: 0 })).filter(([k]) => k !== "en"))), true);
expect("teacher deletes the text", await del(T, "texts/x20"), true);
expect("assigned student reading a deleted text sees 'not found' (not an error)", await get(A, "texts/x20").then((s) => (s === 404 ? 200 : s)), true);

console.log("users (wordbook)");
expect("student reads own users doc", await patch(A, `users/${A.uid}`, { plan: "free" }), true);
expect("teacher cannot read student's wordbook", await get(T, `users/${A.uid}`), false);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
