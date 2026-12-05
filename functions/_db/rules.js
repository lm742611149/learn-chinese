/* 权限规则 —— 逐条照搬 firestore.rules(那边的注释说明了每条为什么这样写,这里不重复)。
 * 每个函数拿到:
 *   uid       当前登录用户(null = 没登录)
 *   p         路径各段,如 ["inbox", "<uid>", "items", "<nid>"]
 *   before    写之前的数据(null = 不存在)
 *   after     写之后的数据(null = 删除)
 *   x         上下文:x.get(path) 写之前的数据,x.getAfter(path) 整批写完之后的数据,x.t 本次提交的服务器时间(毫秒)
 * 返回 true = 允许。 */

const str = (v, max) => typeof v === "string" && v.length <= max;
const isInt = (v) => Number.isInteger(v);
const isMap = (v) => v && typeof v === "object" && !Array.isArray(v) && !("__ts" in v);
const keys = (d) => Object.keys(d || {});
const hasOnly = (ks, allowed) => ks.every((k) => allowed.includes(k));
const hasAll = (ks, need) => need.every((k) => ks.includes(k));
const get = (d, k, dflt) => (d && k in d ? d[k] : dflt);
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v) {
	if (Array.isArray(v)) return v.map(sortKeys);
	if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]); return o; }
	return v;
}
/** 哪些顶层字段变了(含新增、删除) */
function changed(before, after) {
	const ks = new Set([...keys(before), ...keys(after)]);
	return [...ks].filter((k) => !(k in (before || {})) || !(k in (after || {})) || !same(before[k], after[k]));
}
const isNow = (v, x) => v && typeof v === "object" && v.__ts === x.t;

async function isTeacher(uid, x) { return !!uid && !!(await x.get("teachers/" + uid)); }
async function inClass(c, t, s, x) {
	if (typeof c !== "string" || typeof t !== "string" || typeof s !== "string" || !c || !s) return false;
	const e = await x.get("enrollments/" + c + "_" + s);
	return !!e && e.teacherId === t && e.studentId === s;
}

/* ================= 读 ================= */
export async function canRead(uid, p, d, kind, x) {
	if (!uid) return false;
	const [c0, id0] = p;
	const me = uid;
	if (p.length === 2) {
		switch (c0) {
			case "users": case "srs": case "teachers": case "inbox": return id0 === me;
			case "classes": case "invites": return kind === "get" ? true : !!d && d.teacherId === me;
			case "enrollments": case "assignments": case "submissions":
				return !d || d.studentId === me || d.teacherId === me;
			case "notes":
				return kind === "get" ? (!d || d.teacherId === me || d.studentId === me) : !!d && (d.teacherId === me || d.studentId === me);
			case "texts":
				if (kind === "list") return !!d && d.teacherId === me;
				if (!d || d.teacherId === me) return true;
				return typeof get(d.sids, me, null) === "string" && inClass(d.sids[me], d.teacherId, me, x);
			case "templates": return (await isTeacher(me, x)) && (!d || d.teacherId === me);
			case "threads": return !d || d.t === me || d.s === me;
		}
		return false;
	}
	if (p.length === 4 && c0 === "inbox" && p[2] === "items") return id0 === me;
	if (p.length === 4 && c0 === "threads" && p[2] === "msgs") {
		const th = await x.get("threads/" + id0);
		return !!th && (th.t === me || th.s === me);
	}
	return false;
}

/* ================= 写 ================= */
export async function canWrite(uid, p, before, after, x) {
	if (!uid) return false;
	const me = uid;
	const op = after === null ? "delete" : before === null ? "create" : "update";
	const ch = () => changed(before, after);
	const [c0, id0] = p;

	if (p.length === 2) switch (c0) {
		case "users": return id0 === me;
		case "teachers": return false;

		case "classes":
			if (op === "create") return (await isTeacher(me, x)) && after.teacherId === me;
			if (op === "update") return (await isTeacher(me, x)) && before.teacherId === me && after.teacherId === me;
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "invites":
			if (op === "create") {
				if (!(await isTeacher(me, x)) || after.teacherId !== me) return false;
				const cls = await x.getAfter("classes/" + after.classId);
				return !!cls && cls.teacherId === me;
			}
			if (op === "update") return false;
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "enrollments":
			if (op === "create") {
				if (after.studentId !== me || id0 !== after.classId + "_" + me || after.teacherId === me) return false;
				const cls = await x.get("classes/" + after.classId);
				return !!cls && cls.teacherId === after.teacherId;
			}
			if (op === "update") {
				const c = ch();
				return (before.teacherId === me && hasOnly(c, ["name"]))
					|| (before.studentId === me && hasOnly(c, ["rv"]) && validRv(after.rv));
			}
			return before.studentId === me || before.teacherId === me;

		case "srs":
			if (id0 !== me) return false;
			if (op === "delete") return true;
			return hasOnly(keys(after), ["c", "upd"]) && isMap(get(after, "c", {}));

		case "notes":
			if (op === "create") return (await isTeacher(me, x)) && validNote(after) && after.teacherId === me && after.studentId !== me
				&& inClass(after.classId, me, after.studentId, x);
			if (op === "update") return (await isTeacher(me, x)) && before.teacherId === me && validNote(after)
				&& !ch().some((k) => ["teacherId", "studentId", "classId", "created"].includes(k))
				&& inClass(before.classId, me, before.studentId, x);
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "texts":
			if (op === "create") return (await isTeacher(me, x)) && after.teacherId === me && validText(after) && keys(after.sids).length === 0;
			if (op === "update") return (await isTeacher(me, x)) && before.teacherId === me && validText(after)
				&& !ch().some((k) => ["teacherId", "created"].includes(k));
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "templates":
			if (op === "create") return (await isTeacher(me, x)) && after.teacherId === me;
			if (op === "update") return (await isTeacher(me, x)) && before.teacherId === me && after.teacherId === me;
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "assignments":
			if (op === "create") {
				if (!(await isTeacher(me, x)) || after.teacherId !== me) return false;
				const e = await x.get("enrollments/" + after.classId + "_" + after.studentId);
				return !!e && e.teacherId === me;
			}
			if (op === "update") return (await isTeacher(me, x)) && before.teacherId === me
				&& !ch().some((k) => ["teacherId", "studentId", "classId"].includes(k));
			return (await isTeacher(me, x)) && before.teacherId === me;

		case "submissions":
			if (op === "create") {
				if (after.studentId !== me || after.assignmentId !== id0) return false;
				const a = await x.get("assignments/" + id0);
				return !!a && a.studentId === me && a.teacherId === after.teacherId;
			}
			if (op === "update") return before.studentId === me
				&& !ch().some((k) => ["studentId", "teacherId", "assignmentId"].includes(k)) && validFav(after);
			return before.teacherId === me;

		case "inbox": return inboxBadge(me, id0, op, before, after, x);
		case "threads": return thread(me, id0, op, before, after, x);
	}

	if (p.length === 4 && c0 === "inbox" && p[2] === "items") {
		const uid0 = id0, nid = p[3];
		if (op === "create") {
			const d = after;
			if (nid.length > 120 || !validItem(d, x) || d.from !== me) return false;
			if (me === uid0 && ["due", "late"].includes(d.type)) return true;
			if (["assigned", "feedback", "moved", "deleted", "removed", "note", "noteup"].includes(d.type))
				return (await isTeacher(me, x)) && inClass(d.cid, me, uid0, x);
			if (["done", "joined"].includes(d.type)) return inClass(d.cid, uid0, me, x);
			return false;
		}
		if (op === "update") return me === uid0 && hasOnly(ch(), ["read"]) && typeof after.read === "boolean";
		return me === uid0;
	}
	if (p.length === 4 && c0 === "threads" && p[2] === "msgs") {
		if (op !== "create") return false;
		const d = after, mid = p[3];
		if (!hasOnly(keys(d), ["from", "text", "at"]) || d.from !== me || typeof d.text !== "string"
			|| d.text.length === 0 || d.text.length > 2000 || !isNow(d.at, x)) return false;
		const th = await x.getAfter("threads/" + id0);
		return !!th && th.lm === mid && (th.t === me || th.s === me);
	}
	return false;
}

function validRv(v) {
	return isMap(v) && hasOnly(keys(v), ["d", "n", "o", "h", "nw", "nt", "log", "st", "sd"])
		&& str(get(v, "d", ""), 10) && str(get(v, "sd", ""), 10)
		&& ["n", "o", "nw", "nt", "st"].every((k) => isInt(get(v, k, 0)))
		&& isMap(get(v, "h", {})) && keys(get(v, "h", {})).length <= 31
		&& isMap(get(v, "log", {})) && keys(get(v, "log", {})).length <= 31;
}
function validNote(d) {
	const ks = keys(d);
	return hasAll(ks, ["teacherId", "studentId", "classId", "date", "words", "sents", "created", "updated"])
		&& hasOnly(ks, ["teacherId", "studentId", "classId", "tn", "date", "title", "summary", "homework", "words", "sents", "created", "updated"])
		&& typeof d.teacherId === "string" && typeof d.studentId === "string" && typeof d.classId === "string"
		&& typeof d.date === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.date)
		&& str(get(d, "tn", ""), 80) && str(get(d, "title", ""), 120)
		&& str(get(d, "summary", ""), 4000) && str(get(d, "homework", ""), 2000)
		&& Array.isArray(d.words) && d.words.length <= 60 && Array.isArray(d.sents) && d.sents.length <= 20
		&& (d.words.length + d.sents.length > 0 || get(d, "summary", "").length > 0)
		&& str(d.created, 40) && str(d.updated, 40);
}
function validText(d) {
	const ks = keys(d);
	return hasAll(ks, ["teacherId", "title", "level", "body", "words", "sids", "created", "updated"])
		&& hasOnly(ks, ["teacherId", "tn", "title", "level", "body", "en", "words", "sids", "created", "updated"])
		&& typeof d.teacherId === "string" && str(get(d, "tn", ""), 80)
		&& typeof d.title === "string" && d.title.length > 0 && d.title.length <= 80
		&& isInt(d.level) && d.level >= 0 && d.level <= 6
		&& typeof d.body === "string" && d.body.length > 0 && d.body.length <= 3000
		&& str(get(d, "en", ""), 5000)
		&& Array.isArray(d.words) && d.words.length <= 60
		&& isMap(d.sids) && keys(d.sids).length <= 500
		&& str(d.created, 40) && str(d.updated, 40);
}
function validFav(d) { return !("fav" in d) || (isMap(d.fav) && keys(d.fav).length <= 300); }
function validItem(d, x) {
	const ks = keys(d);
	return hasAll(ks, ["type", "from", "at", "read"])
		&& hasOnly(ks, ["type", "from", "fromName", "title", "text", "aid", "nid", "cid", "n", "score", "date", "due", "at", "read"])
		&& typeof d.type === "string" && d.read === false && isNow(d.at, x)
		&& str(get(d, "fromName", ""), 80) && str(get(d, "title", ""), 200) && str(get(d, "text", ""), 500)
		&& str(get(d, "aid", ""), 60) && str(get(d, "nid", ""), 60) && typeof get(d, "cid", "") === "string"
		&& isInt(get(d, "n", 1)) && (get(d, "score", null) === null || isInt(d.score))
		&& str(get(d, "date", ""), 10) && (get(d, "due", null) === null || str(d.due, 10));
}

/* ---------- inbox/{uid} 角标 ---------- */
async function newItem(uid, nk, x) {
	return typeof nk === "string" && nk.length <= 120
		&& !(await x.get(`inbox/${uid}/items/${nk}`)) && !!(await x.getAfter(`inbox/${uid}/items/${nk}`));
}
async function newMsg(uid, mt, mm, x) {
	if (typeof mt !== "string" || typeof mm !== "string") return false;
	if (await x.get(`threads/${mt}/msgs/${mm}`)) return false;
	if (!(await x.getAfter(`threads/${mt}/msgs/${mm}`))) return false;
	const th = await x.getAfter("threads/" + mt);
	return !!th && (th.t === uid || th.s === uid);
}
async function inboxBadge(me, uid, op, before, after, x) {
	if (op === "delete") return false;
	const d = after;
	if (me === uid) return hasOnly(keys(d), ["n", "m", "nk", "mt", "mm"]) && isInt(get(d, "n", 0)) && isInt(get(d, "m", 0));
	if (op === "create") {
		if (hasOnly(keys(d), ["n", "nk"]) && d.n === 1) return newItem(uid, d.nk, x);
		if (hasOnly(keys(d), ["m", "mt", "mm"]) && d.m === 1) return newMsg(uid, d.mt, d.mm, x);
		return false;
	}
	const c = changed(before, after);
	if (hasOnly(c, ["n", "nk"]) && d.n === get(before, "n", 0) + 1) return newItem(uid, d.nk, x);
	if (hasOnly(c, ["m", "mt", "mm"]) && d.m === get(before, "m", 0) + 1) return newMsg(uid, d.mt, d.mm, x);
	return false;
}

/* ---------- threads/{t}_{s} 私信会话 ---------- */
function validThread(d) {
	return hasOnly(keys(d), ["t", "s", "c", "tn", "sn", "last", "lf", "lm", "at", "tu", "su"])
		&& typeof d.t === "string" && typeof d.s === "string" && typeof d.c === "string"
		&& str(d.tn, 80) && str(d.sn, 80) && str(d.last, 200) && isInt(d.tu) && isInt(d.su);
}
async function sent(me, tid, d, x) {
	return d.lf === me && isNow(d.at, x) && typeof d.lm === "string"
		&& !(await x.get(`threads/${tid}/msgs/${d.lm}`)) && !!(await x.getAfter(`threads/${tid}/msgs/${d.lm}`));
}
async function thread(me, tid, op, before, after, x) {
	if (op === "delete") return false;
	const d = after;
	if (op === "create") {
		return validThread(d) && tid === d.t + "_" + d.s && d.t !== d.s
			&& (await inClass(d.c, d.t, d.s, x)) && (await sent(me, tid, d, x))
			&& ((me === d.t && d.tu === 0 && d.su === 1) || (me === d.s && d.su === 0 && d.tu === 1));
	}
	const b = before;
	if (me !== b.t && me !== b.s) return false;
	const c = changed(b, d);
	if (c.includes("t") || c.includes("s")) return false;
	if (me === b.t && hasOnly(c, ["tu"]) && d.tu === 0) return true;
	if (me === b.s && hasOnly(c, ["su"]) && d.su === 0) return true;
	if (!validThread(d) || !(await sent(me, tid, d, x)) || !(await inClass(d.c, b.t, b.s, x))) return false;
	if (me === b.t) return hasOnly(c, ["last", "lf", "lm", "at", "c", "tn", "su", "tu"]) && d.su === b.su + 1 && d.tu === 0;
	return hasOnly(c, ["last", "lf", "lm", "at", "c", "sn", "tu", "su"]) && d.tu === b.tu + 1 && d.su === 0;
}
