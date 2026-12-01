// /api/rec(functions/api/rec.js)取录音的权限测试 —— 录音成长档案靠它保证"只有本人和 key 里的老师能听"。
// 纯本地:假 KV + 模拟器式(不签名)token,FB_EMULATOR=1 只跳过签名校验,aud/iss/exp 照样检查。
//   node tests/rec.test.mjs
import { onRequestGet } from "../functions/api/rec.js";

const P = "daily-chinese-34493";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const tok = (sub, over = {}) => b64({ alg: "none" }) + "." + b64(Object.assign({ aud: P, iss: "https://securetoken.google.com/" + P, sub, iat: now - 10, exp: now + 3600 }, over)) + ".";
const KEY = "rec/teacherT/studentA/asg1/t1-s0.wav";
const store = { [KEY]: new Uint8Array([82, 73, 70, 70]).buffer };
const env = { FB_EMULATOR: "1", REC: { async get(k) { return store[k] || null; } } };
const req = (t, key = KEY) => onRequestGet({ env, request: new Request("http://localhost/api/rec?key=" + encodeURIComponent(key),
  { headers: t == null ? {} : { authorization: "Bearer " + t } }) }).then((r) => r.status);

let fails = 0;
function expect(name, got, want) {
  const pass = got === want;
  if (!pass) fails++;
  console.log((pass ? "  ✓ " : "  ✗ ") + name + " -> " + got + (pass ? "" : " (want " + want + ")"));
}
console.log("recordings (/api/rec GET)");
expect("student plays own recording", await req(tok("studentA")), 200);
expect("the student's teacher (teacherId in the key) plays it", await req(tok("teacherT")), 200);
expect("other teacher cannot", await req(tok("teacherX")), 403);
expect("other student cannot", await req(tok("studentB")), 403);
expect("signed-out visitor cannot", await req(null), 401);
expect("expired token refused", await req(tok("studentA", { exp: now - 5 })), 401);
expect("token for another Firebase project refused", await req(tok("studentA", { aud: "other-project" })), 401);
expect("key outside rec/<teacher>/<student>/… refused", await req(tok("studentA"), "../secret"), 400);
expect("path tricks in the key refused", await req(tok("studentA"), "rec/teacherT/studentA/../x/t1-s0.wav"), 400);
expect("missing recording -> 404", await req(tok("studentA"), "rec/teacherT/studentA/asg2/t0-s0.wav"), 404);
const prod = { REC: env.REC };
expect("without the emulator flag an unsigned token is refused", await onRequestGet({ env: prod,
  request: new Request("http://localhost/api/rec?key=" + encodeURIComponent(KEY), { headers: { authorization: "Bearer " + tok("studentA") } }) })
  .then((r) => r.status).catch(() => 401), 401);
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
