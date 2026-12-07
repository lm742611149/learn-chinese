// D1 存储层语义测试(和 Firestore 行为对齐的部分):node tests/db.store.test.mjs
import * as S from "../functions/_db/store.js";
import { d1 } from "./d1/d1shim.mjs";
import assert from "node:assert/strict";

const env = { DB: d1() };
const t = 1700000000000;
// merge:嵌套 map 逐层合并
let d = S.applyWrite({ t: "set", path: "srs/u", data: { c: { 好: { d: 1 } }, upd: "x" }, merge: true }, { c: { 你: { d: 2 } }, upd: "a" }, t);
assert.deepEqual(d, { c: { 你: { d: 2 }, 好: { d: 1 } }, upd: "x" });
// 不 merge 的 set:整体替换
assert.deepEqual(S.applyWrite({ t: "set", path: "a/b", data: { x: 1 } }, { y: 2 }, t), { x: 1 });
// update 点路径
d = S.applyWrite({ t: "update", path: "texts/x", data: { "sids.u1": "c1", title: "t" } }, { sids: { u0: "c0" }, title: "o" }, t);
assert.deepEqual(d, { sids: { u0: "c0", u1: "c1" }, title: "t" });
// update 不存在 -> not-found
assert.throws(() => S.applyWrite({ t: "update", path: "a/b", data: { x: 1 } }, null, t), (e) => e.code === "not-found");
// increment + serverTimestamp(merge 进旧值)
d = S.applyWrite({ t: "set", path: "inbox/u", data: { n: { __sv: "inc", n: 1 }, nk: "k" }, merge: true }, { n: 4 }, t);
assert.deepEqual(d, { n: 5, nk: "k" });
d = S.applyWrite({ t: "set", path: "inbox/u", data: { n: { __sv: "inc", n: -2 } }, merge: true }, null, t);
assert.deepEqual(d, { n: -2 });
d = S.applyWrite({ t: "set", path: "x/y", data: { at: { __sv: "ts" } } }, null, t);
assert.deepEqual(d, { at: { __ts: t } });

// 提交 + 查询 + 排序 + limitToLast
await S.commit(env, [1, 2, 3].map((i) => ({ path: "threads/a_b/msgs/m" + i, after: { from: "a", text: "x" + i, at: { __ts: t + i } } })), new Map(), t);
let rows = await S.runQuery(env, { coll: "threads/a_b/msgs", orderBy: ["at", "asc"], limit: 2, last: true });
assert.deepEqual(rows.map((r) => r.data.text), ["x2", "x3"]);
rows = await S.runQuery(env, { coll: "threads/a_b/msgs", orderBy: ["at", "desc"], limit: 2 });
assert.deepEqual(rows.map((r) => r.data.text), ["x3", "x2"]);
await S.commit(env, [{ path: "subs/1", after: { teacherId: "T", studentId: "A" } }, { path: "subs/2", after: { teacherId: "T2", studentId: "A" } }], new Map(), t);
rows = await S.runQuery(env, { coll: "subs", where: [["teacherId", "==", "T"]] });
assert.deepEqual(rows.map((r) => r.path), ["subs/1"]);
// 没写 limit:超过一页也全部返回(老师 assignments 超 1000 条时最新学生丢失的回归)
{
	const penv = { DB: env.DB, QUERY_PAGE: 2 };
	await S.commit(penv, [1, 2, 3, 4, 5].map((i) => ({ path: "many/d" + i, after: { teacherId: "T" } })), new Map(), t);
	const all = await S.runQuery(penv, { coll: "many", where: [["teacherId", "==", "T"]] });
	assert.deepEqual(all.map((r) => r.path), ["many/d1", "many/d2", "many/d3", "many/d4", "many/d5"]);
	assert.equal((await S.runQuery(penv, { coll: "many", limit: 3 })).length, 3);
}
// 集合版本号随写入变
const v1 = (await S.collVersions(env, ["subs"])).subs;
await S.commit(env, [{ path: "subs/1", after: null }], new Map(), t + 5);
const v2 = (await S.collVersions(env, ["subs"])).subs;
assert.ok(v2 > v1, "colv bumps on delete");
// 乐观锁:版本对不上 -> aborted,整批不写
await assert.rejects(S.commit(env, [{ path: "subs/2", after: { teacherId: "X" } }, { path: "subs/9", after: { z: 1 } }], new Map([["subs/2", 123]]), t + 9),
  (e) => e.code === "aborted");
assert.equal((await S.getDoc(env, "subs/2")).data.teacherId, "T2");
assert.equal(await S.getDoc(env, "subs/9"), null);
console.log("store: all passed");
