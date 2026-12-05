/**
 * /api/db —— 师生作业系统 / 站内信 / 生词本的数据接口,存 Cloudflare D1(binding DB,数据库 readmandarin-db)。
 * 前端 assets/fsd1.js 是 Firestore 的同名接口替身,classroom.js / auth.js 调它,不直接调这里。
 * 权限:functions/_db/rules.js(照搬原 firestore.rules)。登录:Firebase ID token(Authorization: Bearer)。
 *
 * POST body:
 *   {op: "get",    paths: ["classes/abc", ...]}                  -> {docs: {path: {data, v} | null}}
 *   {op: "query",  q: {coll, where, orderBy, limit, last}}       -> {docs: [{path, data, v}], cv}
 *   {op: "poll",   colls: ["threads", ...]}                      -> {cv: {coll: 版本号}}
 *   {op: "commit", writes: [{t: set|update|delete, path, data, merge}]} -> {ok: true, t}
 * 出错:{error, code}(code 和 Firestore 一样:permission-denied / not-found / invalid-argument / aborted)
 */
import { verifyToken } from "./rec.js";
import * as S from "../_db/store.js";
import { canRead, canWrite } from "../_db/rules.js";

const json = (o, status = 200) => new Response(JSON.stringify(o), {
	status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const STATUS = { "permission-denied": 403, "not-found": 404, "invalid-argument": 400, aborted: 409, unauthenticated: 401 };

export async function onRequestPost({ request, env }) {
	if (!env.DB) return json({ error: "not configured", code: "unavailable" }, 501);
	const origin = request.headers.get("origin");
	if (origin) { try { if (new URL(origin).hostname !== new URL(request.url).hostname) return json({ error: "forbidden", code: "permission-denied" }, 403); } catch (e) { return json({ error: "forbidden" }, 403); } }
	const h = request.headers.get("authorization") || "";
	const uid = h.startsWith("Bearer ") ? await verifyToken(h.slice(7).trim(), env) : null;
	if (!uid) return json({ error: "Not signed in", code: "unauthenticated" }, 401);
	let body;
	try { body = await request.json(); } catch (e) { return json({ error: "bad json", code: "invalid-argument" }, 400); }
	try {
		switch (body && body.op) {
			case "get": return json(await opGet(env, uid, body.paths));
			case "query": return json(await opQuery(env, uid, body.q));
			case "poll": return json(await opPoll(env, body.colls));
			case "commit": return json(await opCommit(env, uid, body.writes));
		}
		return json({ error: "bad op", code: "invalid-argument" }, 400);
	} catch (e) {
		const code = e && e.code;
		if (STATUS[code]) return json({ error: e.message, code }, STATUS[code]);
		console.error("api/db", e && (e.stack || e.message || e));
		return json({ error: "internal", code: "internal" }, 500);
	}
}

/** rules 里的 get() / getAfter():同一次请求里缓存,一个文档只读一次 */
function ctx(env, t, afterMap) {
	const cache = new Map();
	const get = async (path) => {
		if (!cache.has(path)) { const d = await S.getDoc(env, path); cache.set(path, d ? d.data : null); }
		return cache.get(path);
	};
	return {
		t, get, cache,
		getAfter: async (path) => (afterMap && afterMap.has(path) ? afterMap.get(path) : get(path)),
	};
}

async function opGet(env, uid, paths) {
	if (!Array.isArray(paths) || !paths.length || paths.length > 100) throw S.bad("bad paths");
	const segs = paths.map((p) => S.parsePath(p));
	if (segs.some((s) => !S.isDocPath(s))) throw S.bad("bad path");
	const found = await S.getMany(env, paths);
	const x = ctx(env, S.now());
	for (const [p, d] of found) x.cache.set(p, d.data);
	const out = {};
	for (let i = 0; i < paths.length; i++) {
		const d = found.get(paths[i]) || null;
		if (!(await canRead(uid, segs[i], d && d.data, "get", x))) throw S.denied(paths[i]);
		out[paths[i]] = d;
	}
	return { docs: out };
}

async function opQuery(env, uid, q) {
	if (!q || !S.isCollPath(S.parsePath(q.coll))) throw S.bad("bad query");
	if (!(await queryAllowed(uid, S.parsePath(q.coll), q.where || []))) throw S.denied(q.coll);
	const [rows, cv] = await Promise.all([S.runQuery(env, q), S.collVersions(env, [q.coll])]);
	const x = ctx(env, S.now());
	for (const r of rows) {
		if (!(await canRead(uid, S.parsePath(r.path), r.data, "list", x))) throw S.denied(q.coll);
	}
	return { docs: rows, cv: cv[q.coll] };
}

/** 和 Firestore 一样:列表查询必须自己带上"只要我的"那个过滤条件,不能靠结果碰巧都是自己的 */
async function queryAllowed(uid, p, where) {
	const has = (f) => where.some(([wf, op, v]) => wf === f && op === "==" && v === uid);
	if (p.length === 1) {
		switch (p[0]) {
			case "classes": case "invites": case "texts": case "templates": return has("teacherId");
			case "enrollments": case "assignments": case "submissions": case "notes": return has("teacherId") || has("studentId");
			case "threads": return has("t") || has("s");
		}
		return false;
	}
	if (p.length === 3 && p[0] === "inbox" && p[2] === "items") return p[1] === uid;
	if (p.length === 3 && p[0] === "threads" && p[2] === "msgs") return true;   // 逐条按会话检查(canRead)
	return false;
}

async function opPoll(env, colls) {
	if (!Array.isArray(colls) || !colls.length || colls.length > 20 || colls.some((c) => !S.isCollPath(S.parsePath(c)))) throw S.bad("bad colls");
	return { cv: await S.collVersions(env, colls) };
}

async function opCommit(env, uid, writes) {
	if (!Array.isArray(writes) || !writes.length || writes.length > 500) throw S.bad("bad writes");
	for (const w of writes) {
		if (!w || !S.isDocPath(S.parsePath(w.path)) || !["set", "update", "delete"].includes(w.t)) throw S.bad("bad write");
	}
	const body = JSON.stringify(writes);
	if (body.length > 900_000) throw S.bad("too large");
	for (let attempt = 0; ; attempt++) {
		try { return await tryCommit(env, uid, writes); }
		catch (e) { if (e.code !== "aborted" || attempt >= 3) throw e; }
	}
}

async function tryCommit(env, uid, writes) {
	const t = S.now();
	const paths = [...new Set(writes.map((w) => w.path))];
	const before = await S.getMany(env, paths);
	const afterMap = new Map();
	for (const w of writes) {
		const cur = afterMap.has(w.path) ? afterMap.get(w.path) : (before.get(w.path) || { data: null }).data;
		afterMap.set(w.path, S.applyWrite(w, cur, t));
	}
	const x = ctx(env, t, afterMap);
	for (const p of paths) x.cache.set(p, (before.get(p) || { data: null }).data);
	for (const p of paths) {
		const b = (before.get(p) || { data: null }).data;
		const a = afterMap.get(p);
		if (b === null && a === null) continue;   // 删一个本来就没有的文档:什么也不做
		if (!(await canWrite(uid, S.parsePath(p), b, a, x))) throw S.denied(p);
	}
	const expect = new Map(paths.map((p) => [p, (before.get(p) || { v: 0 }).v]));
	const out = paths.filter((p) => !(before.get(p) == null && afterMap.get(p) === null)).map((p) => ({ path: p, after: afterMap.get(p) }));
	if (out.length) await S.commit(env, out, expect, t);
	return { ok: true, t };
}
