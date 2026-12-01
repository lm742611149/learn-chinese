// 作业系统 Firestore 规则的越权测试(跑在本地模拟器上,不碰线上数据)。
//   firebase emulators:start --only auth,firestore   (另开一个终端)
//   node tests/rules.test.mjs
const P = "daily-chinese-34493";
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const FS = `http://127.0.0.1:8085/v1/projects/${P}/databases/(default)/documents`;

async function user(email) {
  const r = await fetch(`${AUTH}/accounts:signUp?key=x`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "secret123", returnSecureToken: true }) });
  const j = await r.json();
  return { uid: j.localId, tok: j.idToken };
}
const enc = (v) => typeof v === "string" ? { stringValue: v } : v === null ? { nullValue: null }
  : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } }
  : typeof v === "object" ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } }
  : typeof v === "boolean" ? { booleanValue: v } : { integerValue: String(v) };
const body = (o) => JSON.stringify({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)])) });
const H = (u) => ({ authorization: "Bearer " + (u ? u.tok : "owner"), "content-type": "application/json" });
// create = PATCH with currentDocument.exists=false
const create = (u, path, o) => fetch(`${FS}/${path}?currentDocument.exists=false`, { method: "PATCH", headers: H(u), body: body(o) }).then((r) => r.status);
const patch = (u, path, o, mask) => fetch(`${FS}/${path}${mask ? "?" + mask.map((m) => "updateMask.fieldPaths=" + m).join("&") : ""}`,
  { method: "PATCH", headers: H(u), body: body(o) }).then((r) => r.status);
const get = (u, path) => fetch(`${FS}/${path}`, { headers: H(u) }).then((r) => r.status);
const del = (u, path) => fetch(`${FS}/${path}`, { method: "DELETE", headers: H(u) }).then((r) => r.status);
const list = (u, coll, field, val) => fetch(`${FS}:runQuery`, { method: "POST", headers: H(u), body: JSON.stringify({ structuredQuery: {
  from: [{ collectionId: coll }], where: field ? { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: val } } } : undefined } }) })
  .then((r) => r.status);

let fails = 0;
function expect(name, got, ok) {
  const pass = ok ? got === 200 : got === 403;
  if (!pass) fails++;
  console.log((pass ? "  ✓ " : "  ✗ ") + name + " -> " + got);
}

await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${P}/accounts`, { method: "DELETE" });
await fetch(`http://127.0.0.1:8085/emulator/v1/projects/${P}/databases/(default)/documents`, { method: "DELETE" });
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
expect("teacher lists own submissions", await list(T, "submissions", "teacherId", T.uid), true);
expect("teacher deletes submission", await del(T, "submissions/a1"), true);

console.log("users (wordbook)");
expect("student reads own users doc", await patch(A, `users/${A.uid}`, { plan: "free" }), true);
expect("teacher cannot read student's wordbook", await get(T, `users/${A.uid}`), false);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
