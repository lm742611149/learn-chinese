// 作业系统管理员脚本:把某个已注册的账号设为老师 / 取消老师。
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs add-teacher <email> [显示名]
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs remove-teacher <email>
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs list-teachers
// 用 firebase CLI 已登录的 Google 账号(项目所有者)按邮箱查 uid;老师名单存在 D1(readmandarin-db 的 docs 表,
// 2026-12 从 Firestore 搬过来),用 wrangler 直接写库,所以绕过 /api/db 的权限规则。客户端永远不能自己写 teachers/。
// 对方必须先在网站上用这个邮箱登录过一次。
// 国内要走代理:NODE_USE_ENV_PROXY=1 + https_proxy(Node 24 起支持)。
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";

const P = "daily-chinese-34493";
// 在 D1(线上)上跑一条 SQL,返回结果行
function d1(sql) {
  const out = execFileSync("npx", ["-y", "wrangler@4", "d1", "execute", "readmandarin-db", "--remote", "--json", "--command", sql],
    { cwd: new URL(".", import.meta.url).pathname, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(out)[0].results || [];
}
const sq = (v) => "'" + String(v).replace(/'/g, "''") + "'";
// firebase-tools 自带的公开 OAuth client(和 `firebase login` 同一个)
const CID = "563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com";
const CSEC = "j9iVZfS8kkCEFUPaAeJV0sAi";

async function token() {
  const c = JSON.parse(fs.readFileSync(os.homedir() + "/.config/configstore/firebase-tools.json", "utf8"));
  const r = await fetch("https://www.googleapis.com/oauth2/v3/token", { method: "POST",
    body: new URLSearchParams({ refresh_token: c.tokens.refresh_token, client_id: CID, client_secret: CSEC, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("no token — run `firebase login` first");
  return j.access_token;
}
async function lookup(h, email) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${P}/accounts:lookup`, {
    method: "POST", headers: h, body: JSON.stringify({ email: [email] }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return (j.users || [])[0] || null;
}

const [cmd, email, name] = process.argv.slice(2);
const at = await token();
const h = { authorization: "Bearer " + at, "content-type": "application/json", "x-goog-user-project": P };

if (cmd === "list-teachers") {
  const rows = d1("SELECT path, data FROM docs WHERE coll = 'teachers'");
  for (const r of rows) console.log(r.path.split("/").pop(), r.data);
  if (!rows.length) console.log("(no teachers)");
} else if (cmd === "add-teacher" || cmd === "remove-teacher") {
  if (!email) throw new Error("email required");
  const u = await lookup(h, email);
  if (!u) { console.log(`No account for ${email}. Ask them to sign in on readmandarin.com once, then run this again.`); process.exit(1); }
  if (cmd === "add-teacher") {
    const nm = name || u.displayName || email.split("@")[0];
    const data = JSON.stringify({ name: nm, email, added: new Date().toISOString() });
    d1(`INSERT OR REPLACE INTO docs (path, coll, data, v) VALUES (${sq("teachers/" + u.localId)}, 'teachers', ${sq(data)}, ${Date.now()})`);
    console.log(`✓ ${email} (${u.localId}) is now a teacher, shown as "${nm}"`);
  } else {
    d1(`DELETE FROM docs WHERE path = ${sq("teachers/" + u.localId)}`);
    console.log(`✓ removed teacher ${email}`);
  }
} else {
  console.log("usage: node classroom_admin.mjs add-teacher <email> [name] | remove-teacher <email> | list-teachers");
}
