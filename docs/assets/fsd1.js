/* Firestore 同名接口的替身 —— 数据改存 Cloudflare D1(服务器端 functions/api/db.js,权限 functions/_db/rules.js)。
 * 2026-12 从 Firestore 搬过来:免费额度 5 万读/天被作业系统用爆,D1 免费 500 万读/天,而且不用绑卡。
 * classroom.js / auth.js 只把 import 地址换成这里,其余代码不动。登录仍然是 Firebase Auth。
 *
 * 只实现了站里用到的那部分:doc/collection/getDoc/getDocs/setDoc(merge)/updateDoc(点路径)/deleteDoc/
 * writeBatch/query/where(==)/orderBy/limit/limitToLast/serverTimestamp/increment/onSnapshot。
 * onSnapshot 是轮询:先问服务器"这个集合的版本号变了没有"(几乎不花钱),变了才重新读。
 * 标签页在后台时暂停;自己写入后立刻刷新一次。 */
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const BASE = (document.body.getAttribute("data-audio-base") || "audio/").replace(/audio\/$/, "");
const API = BASE + "api/db";

/* ---------- 值:时间戳与特殊值 ---------- */
export class Timestamp {
  constructor(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds || 0; }
  static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
  static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
  static now() { return Timestamp.fromMillis(Date.now()); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o) { return o instanceof Timestamp && o.toMillis() === this.toMillis(); }
  valueOf() { return String(this.toMillis()).padStart(16, "0"); }
  toJSON() { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; }
}
export const serverTimestamp = () => ({ __sv: "ts" });
export const increment = (n) => ({ __sv: "inc", n });

function enc(v) {
  if (v instanceof Timestamp) return { __ts: v.toMillis() };
  if (v instanceof Date) return { __ts: v.getTime() };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") {
    if ("__sv" in v) return v;
    const o = {};
    for (const k of Object.keys(v)) if (v[k] !== undefined) o[k] = enc(v[k]);
    return o;
  }
  return v;
}
function dec(v) {
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === "object") {
    if (typeof v.__ts === "number" && Object.keys(v).length === 1) return Timestamp.fromMillis(v.__ts);
    const o = {};
    for (const k of Object.keys(v)) o[k] = dec(v[k]);
    return o;
  }
  return v;
}

/* ---------- 引用 ---------- */
class Ref {
  constructor(db, path) { this.firestore = db; this.path = path; this.id = path.slice(path.lastIndexOf("/") + 1); }
}
class DocumentReference extends Ref {
  get type() { return "document"; }
  get parent() { return new CollectionReference(this.firestore, this.path.slice(0, this.path.lastIndexOf("/"))); }
}
class CollectionReference extends Ref {
  get type() { return "collection"; }
}
const AUTO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
function autoId() {
  const b = crypto.getRandomValues(new Uint8Array(20));
  let s = "";
  for (let i = 0; i < 20; i++) s += AUTO[b[i] % 62];
  return s;
}
const join = (segs) => segs.map(String).join("/");

export function getFirestore(app) { return { app, auth: getAuth(app), type: "firestore-d1" }; }
export function connectFirestoreEmulator() { /* 本地用 dev_server.mjs 的 /api/db */ }

export function collection(parent, ...segs) {
  const db = parent.firestore || parent;
  const base = parent instanceof Ref ? parent.path + "/" : "";
  return new CollectionReference(db, base + join(segs));
}
export function doc(parent, ...segs) {
  const db = parent.firestore || parent;
  if (parent instanceof CollectionReference) return new DocumentReference(db, parent.path + "/" + (segs.length ? join(segs) : autoId()));
  const base = parent instanceof DocumentReference ? parent.path + "/" : "";
  return new DocumentReference(db, base + join(segs));
}

/* ---------- 查询 ---------- */
class Query {
  constructor(coll, c) { this.firestore = coll.firestore; this.coll = coll.path; this.c = c || { where: [] }; this.type = "query"; }
}
export function where(f, op, v) { return { k: "where", v: [f, op, v] }; }
export function orderBy(f, dir) { return { k: "orderBy", v: [f, dir || "asc"] }; }
export function limit(n) { return { k: "limit", v: n }; }
export function limitToLast(n) { return { k: "last", v: n }; }
export function query(base, ...cs) {
  const q = new Query(base instanceof Query ? { firestore: base.firestore, path: base.coll } : base,
    base instanceof Query ? JSON.parse(JSON.stringify(base.c)) : null);
  for (const c of cs) {
    if (c.k === "where") q.c.where.push(c.v);
    else if (c.k === "orderBy") q.c.orderBy = c.v;
    else if (c.k === "limit") { q.c.limit = c.v; q.c.last = false; }
    else if (c.k === "last") { q.c.limit = c.v; q.c.last = true; }
  }
  return q;
}
const toQuery = (r) => (r instanceof Query ? r : new Query(r));

/* ---------- 快照 ---------- */
const META = Object.freeze({ hasPendingWrites: false, fromCache: false });
class DocumentSnapshot {
  constructor(ref, raw) { this.ref = ref; this.id = ref.id; this._raw = raw; this.metadata = META; }
  exists() { return !!this._raw; }
  data() { return this._raw ? dec(this._raw) : undefined; }
  get(f) { const d = this.data(); return d ? f.split(".").reduce((o, k) => (o == null ? undefined : o[k]), d) : undefined; }
}
class QuerySnapshot {
  constructor(q, docs) { this.query = q; this.docs = docs; this.size = docs.length; this.empty = !docs.length; this.metadata = META; }
  forEach(fn) { this.docs.forEach(fn); }
}

/* ---------- 网络 ---------- */
class FirestoreError extends Error {
  constructor(code, msg) { super(msg || code); this.code = code; this.name = "FirebaseError"; }
}
async function call(db, body) {
  const u = db.auth.currentUser;
  if (!u) throw new FirestoreError("permission-denied", "Missing or insufficient permissions.");
  let r;
  for (let i = 0; i < 2; i++) {
    const tok = await u.getIdToken(i > 0);
    try {
      r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify(body) });
    } catch (e) { throw new FirestoreError("unavailable", "Network error: " + (e && e.message)); }
    if (r.status !== 401) break;        // token 过期:强制刷新再试一次
  }
  let j = null;
  try { j = await r.json(); } catch (e) { /* 非 JSON */ }
  if (!r.ok) throw new FirestoreError((j && j.code) || (r.status >= 500 ? "unavailable" : "unknown"), (j && j.error) || "HTTP " + r.status);
  return j;
}

// 同一轮事件循环里的多个 getDoc 合成一次请求
let pendingGets = null;
function batchedGet(db, path) {
  if (!pendingGets) {
    pendingGets = { db, items: [] };
    setTimeout(flushGets, 0);
  }
  return new Promise((res, rej) => pendingGets.items.push({ path, res, rej }));
}
async function flushGets() {
  const { db, items } = pendingGets;
  pendingGets = null;
  for (let i = 0; i < items.length; i += 100) {
    const part = items.slice(i, i + 100);
    const paths = [...new Set(part.map((x) => x.path))];
    try {
      const j = await call(db, { op: "get", paths });
      part.forEach((x) => x.res(j.docs[x.path] ? j.docs[x.path].data : null));
    } catch (e) {
      // 一批里有一个没权限会连累整批:逐个重试,让各自拿到自己的结果
      if (e.code === "permission-denied" && paths.length > 1) {
        await Promise.all(part.map((x) => call(db, { op: "get", paths: [x.path] })
          .then((j) => x.res(j.docs[x.path] ? j.docs[x.path].data : null), x.rej)));
      } else part.forEach((x) => x.rej(e));
    }
  }
}

export async function getDoc(ref) {
  return new DocumentSnapshot(ref, await batchedGet(ref.firestore, ref.path));
}
async function runQ(q) {
  const j = await call(q.firestore, { op: "query", q: Object.assign({ coll: q.coll }, q.c) });
  return { snap: new QuerySnapshot(q, j.docs.map((d) => new DocumentSnapshot(new DocumentReference(q.firestore, d.path), d.data))), cv: j.cv, raw: j.docs };
}
export async function getDocs(q) { return (await runQ(toQuery(q))).snap; }

/* ---------- 写 ---------- */
async function commit(db, writes) {
  await call(db, { op: "commit", writes });
  kick();
}
export function setDoc(ref, data, opts) {
  return commit(ref.firestore, [{ t: "set", path: ref.path, data: enc(data), merge: !!(opts && opts.merge) }]);
}
export function updateDoc(ref, data) { return commit(ref.firestore, [{ t: "update", path: ref.path, data: enc(data) }]); }
export function deleteDoc(ref) { return commit(ref.firestore, [{ t: "delete", path: ref.path }]); }
export function writeBatch(db) {
  const w = [];
  const b = {
    set(ref, data, opts) { w.push({ t: "set", path: ref.path, data: enc(data), merge: !!(opts && opts.merge) }); return b; },
    update(ref, data) { w.push({ t: "update", path: ref.path, data: enc(data) }); return b; },
    delete(ref) { w.push({ t: "delete", path: ref.path }); return b; },
    commit() { return w.length ? commit(db, w) : Promise.resolve(); },
  };
  return b;
}

/* ---------- onSnapshot:轮询 ---------- */
// 轮询间隔:打开的私信对话 5 秒;通知/会话列表 20 秒;单个文档(全站角标)60 秒
const listeners = new Set();
let timer = null, polling = false;
function periodOf(l) {
  if (l.kind === "doc") return 60000;
  return /\/msgs$/.test(l.coll) ? 5000 : 20000;
}
function schedule() {
  clearTimeout(timer);
  if (!listeners.size || document.hidden) return;
  const p = Math.min(...[...listeners].map(periodOf));
  timer = setTimeout(poll, p);
}
function kick() { if (listeners.size) { listeners.forEach((l) => { l.force = true; }); clearTimeout(timer); timer = setTimeout(poll, 50); } }
// 切回这个标签页:全部刷新一次
document.addEventListener("visibilitychange", () => { if (!document.hidden) kick(); else clearTimeout(timer); });

async function refresh(l) {
  try {
    if (l.kind === "doc") {
      const raw = await call(l.db, { op: "get", paths: [l.ref.path] }).then((j) => (j.docs[l.ref.path] ? j.docs[l.ref.path].data : null));
      const key = JSON.stringify(raw);
      if (key !== l.key) { l.key = key; if (l.live) l.next(new DocumentSnapshot(l.ref, raw)); }
    } else {
      const { snap, raw, cv } = await runQ(l.q);
      l.v = cv;
      const key = JSON.stringify(raw.map((d) => [d.path, d.v]));
      if (key !== l.key) { l.key = key; if (l.live) l.next(snap); }
    }
    l.failed = 0;
  } catch (e) {
    l.failed = (l.failed || 0) + 1;
    if (l.live && (e.code === "permission-denied" || l.failed === 3) && l.error) l.error(e);
  }
}
async function poll() {
  if (polling || !listeners.size) return schedule();
  polling = true;
  try {
    const all = [...listeners];
    const due = all.filter((l) => l.force || Date.now() - (l.at || 0) >= periodOf(l) - 100);
    const qs = due.filter((l) => l.kind === "query");
    let cv = {};
    if (qs.length) {
      const colls = [...new Set(qs.map((l) => l.coll))].slice(0, 20);
      try { cv = (await call(qs[0].db, { op: "poll", colls })).cv; } catch (e) { cv = {}; }
    }
    await Promise.all(due.map((l) => {
      l.at = Date.now();
      if (l.kind === "query" && !l.force && l.v != null && cv[l.coll] === l.v) return null;   // 集合没变,不重查
      l.force = false;
      return refresh(l);
    }));
  } finally {
    polling = false;
    schedule();
  }
}

export function onSnapshot(target, a, b, c) {
  let next, error;
  if (typeof a === "function") { next = a; error = b; }
  else if (a && typeof a.next === "function") { next = a.next; error = a.error; }
  else if (typeof b === "function") { next = b; error = c; }
  else { next = b && b.next; error = b && b.error; }
  const l = target instanceof DocumentReference
    ? { kind: "doc", ref: target, db: target.firestore, next, error, live: true }
    : (() => { const q = toQuery(target); return { kind: "query", q, coll: q.coll, db: q.firestore, next, error, live: true }; })();
  listeners.add(l);
  l.at = Date.now();
  refresh(l).then(schedule);
  return () => { l.live = false; listeners.delete(l); if (!listeners.size) clearTimeout(timer); };
}
