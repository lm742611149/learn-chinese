/* D1 文档存储 —— 替代 Firestore(2026-12 起,Firestore 免费额度 5 万读/天不够用,D1 免费 500 万读/天)。
 *
 * 表 docs:一行一个文档。path = "classes/abc" / "inbox/<uid>/items/<nid>",coll = 去掉最后一段的路径。
 * data 是 JSON;时间戳存成 {"__ts": 毫秒}(客户端 assets/fsd1.js 还原成 Timestamp)。
 * 表 colv:每个集合最后一次被写的版本号,客户端轮询(onSnapshot 的替身)先比这个,没变就不重查。
 * 表 g:乐观锁用。提交时对每个碰过的文档插一行 CHECK(x = 1),版本对不上就整批回滚。
 *
 * 写入的特殊值(sentinel),客户端这样传:
 *   {"__sv": "ts"}           serverTimestamp()
 *   {"__sv": "inc", "n": 1}  increment(n)
 */

export const now = () => Date.now();

export function parsePath(path) {
	if (typeof path !== "string" || !path || path.length > 400) return null;
	const segs = path.split("/");
	if (segs.some((s) => !s || s.length > 200 || s === "." || s === "..")) return null;
	return segs;
}
export const collOf = (path) => path.slice(0, path.lastIndexOf("/"));
export const isDocPath = (segs) => segs && segs.length % 2 === 0;
export const isCollPath = (segs) => segs && segs.length % 2 === 1;

export async function getDoc(env, path) {
	const r = await env.DB.prepare("SELECT data, v FROM docs WHERE path = ?").bind(path).first();
	return r ? { data: JSON.parse(r.data), v: r.v } : null;
}

export async function getMany(env, paths) {
	const out = new Map();
	const uniq = [...new Set(paths)];
	for (let i = 0; i < uniq.length; i += 50) {
		const part = uniq.slice(i, i + 50);
		const rs = await env.DB.prepare(`SELECT path, data, v FROM docs WHERE path IN (${part.map(() => "?").join(",")})`)
			.bind(...part).all();
		for (const r of rs.results) out.set(r.path, { data: JSON.parse(r.data), v: r.v });
	}
	return out;
}

const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
/** q = {coll, where: [[field, "==", value]], orderBy: [field, "asc"|"desc"], limit, last} */
export async function runQuery(env, q) {
	const args = [q.coll];
	let sql = "SELECT path, data, v FROM docs WHERE coll = ?";
	for (const [f, op, val] of q.where || []) {
		if (!FIELD_RE.test(f) || op !== "==" || (typeof val !== "string" && typeof val !== "number" && typeof val !== "boolean")) throw bad("unsupported query");
		sql += ` AND json_extract(data, '$.${f}') = ?`;
		args.push(typeof val === "boolean" ? (val ? 1 : 0) : val);
	}
	let desc = false;
	if (q.orderBy) {
		const [f, dir] = q.orderBy;
		if (!FIELD_RE.test(f)) throw bad("unsupported query");
		desc = dir === "desc";
		// limitToLast:反着排取前 n 条,再翻回来
		const flip = q.last ? !desc : desc;
		sql += ` ORDER BY coalesce(json_extract(data, '$.${f}.__ts'), json_extract(data, '$.${f}')) ${flip ? "DESC" : "ASC"}, path ${flip ? "DESC" : "ASC"}`;
	}
	let rows;
	if (Number(q.limit) > 0) {
		sql += " LIMIT ?";
		args.push(Math.min(Number(q.limit), 1000));
		rows = (await env.DB.prepare(sql).bind(...args).all()).results;
	} else {
		// 没写 limit = 要全部(和 Firestore 一样)。以前这里也截在 1000 条,老师的 assignments 超过 1000 后
		// 最新加入的学生(Wynn)整个看不到。按页取完;无 orderBy 时按 path 排,保证翻页稳定。
		const page = env.QUERY_PAGE || 1000;
		if (!q.orderBy) sql += " ORDER BY path";
		sql += " LIMIT ? OFFSET ?";
		rows = [];
		for (let off = 0; off < 50000; off += page) {
			const part = (await env.DB.prepare(sql).bind(...args, page, off).all()).results;
			rows.push(...part);
			if (part.length < page) break;
		}
	}
	rows = rows.map((r) => ({ path: r.path, data: JSON.parse(r.data), v: r.v }));
	if (q.last && q.orderBy) rows.reverse();
	return rows;
}

export async function collVersions(env, colls) {
	if (!colls.length) return {};
	const rs = await env.DB.prepare(`SELECT coll, v FROM colv WHERE coll IN (${colls.map(() => "?").join(",")})`).bind(...colls).all();
	const out = {};
	for (const c of colls) out[c] = 0;
	for (const r of rs.results) out[r.coll] = r.v;
	return out;
}

/* ---------- 写入:把 set / update / delete 套到旧数据上,算出新数据 ---------- */
const isMap = (v) => v && typeof v === "object" && !Array.isArray(v) && !("__ts" in v) && !("__sv" in v);

function resolve(v, old, t) {
	if (v && typeof v === "object" && v.__sv === "ts") return { __ts: t };
	if (v && typeof v === "object" && v.__sv === "inc") return (typeof old === "number" ? old : 0) + Number(v.n || 0);
	if (Array.isArray(v)) return v.map((x) => resolve(x, undefined, t));
	if (isMap(v)) {
		const o = {};
		for (const k of Object.keys(v)) o[k] = resolve(v[k], undefined, t);
		return o;
	}
	return v;
}
// merge: true = 嵌套 map 逐层合并(和 Firestore 一样)
function mergeInto(base, patch, t) {
	const out = Object.assign({}, base);
	for (const k of Object.keys(patch)) {
		const pv = patch[k];
		if (isMap(pv) && isMap(out[k])) out[k] = mergeInto(out[k], pv, t);
		else out[k] = resolve(pv, out[k], t);
	}
	return out;
}
// update:键可以是 "sids.<uid>" 这种点路径;值整体替换(不合并)
function applyUpdate(base, patch, t) {
	const out = structuredClone(base);
	for (const key of Object.keys(patch)) {
		const parts = key.split(".");
		let o = out;
		for (let i = 0; i < parts.length - 1; i++) {
			if (!isMap(o[parts[i]])) o[parts[i]] = {};
			o = o[parts[i]];
		}
		const last = parts[parts.length - 1];
		o[last] = resolve(patch[key], o[last], t);
	}
	return out;
}

/** 返回写入后的数据(null = 删除)。update 一个不存在的文档 -> not-found */
export function applyWrite(w, before, t) {
	if (w.t === "delete") return null;
	if (!isMap(w.data)) throw bad("bad data");
	if (w.t === "set") return w.merge ? mergeInto(before || {}, w.data, t) : resolve(w.data, undefined, t);
	if (w.t === "update") {
		if (!before) { const e = new Error("No document to update: " + w.path); e.code = "not-found"; throw e; }
		return applyUpdate(before, w.data, t);
	}
	throw bad("bad write");
}

/** 一批写入原子提交;expect = Map(path -> 读的时候的版本 v,0 = 当时不存在)。有人抢先改了 -> 抛 conflict */
export async function commit(env, writes, expect, t) {
	const stmts = [];
	for (const [path, v] of expect) {
		stmts.push(env.DB.prepare(
			"INSERT INTO g (x) VALUES (CASE WHEN coalesce((SELECT v FROM docs WHERE path = ?), 0) = ? THEN 1 ELSE 0 END)").bind(path, v));
	}
	stmts.push(env.DB.prepare("DELETE FROM g"));
	const colls = new Set();
	for (const w of writes) {
		colls.add(collOf(w.path));
		if (w.after === null) stmts.push(env.DB.prepare("DELETE FROM docs WHERE path = ?").bind(w.path));
		else stmts.push(env.DB.prepare(
			"INSERT INTO docs (path, coll, data, v) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, v = excluded.v")
			.bind(w.path, collOf(w.path), JSON.stringify(w.after), t));
	}
	for (const c of colls) {
		stmts.push(env.DB.prepare("INSERT INTO colv (coll, v) VALUES (?, ?) ON CONFLICT(coll) DO UPDATE SET v = max(colv.v + 1, excluded.v)").bind(c, t));
	}
	try {
		await env.DB.batch(stmts);
	} catch (e) {
		if (/CHECK constraint/i.test(String(e && (e.message || e.cause)))) { const c = new Error("conflict"); c.code = "aborted"; throw c; }
		throw e;
	}
}

export function bad(msg) { const e = new Error(msg); e.code = "invalid-argument"; return e; }
export function denied(msg) { const e = new Error("Missing or insufficient permissions." + (msg ? " (" + msg + ")" : "")); e.code = "permission-denied"; return e; }
