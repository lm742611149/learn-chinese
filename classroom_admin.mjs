// 作业系统管理员脚本:把某个已注册的账号设为老师 / 取消老师。
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs add-teacher <email> [显示名]
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs remove-teacher <email>
//   NODE_USE_ENV_PROXY=1 node classroom_admin.mjs list-teachers
// 用 firebase CLI 已登录的 Google 账号(项目所有者)直接调 Google API,所以绕过安全规则;
// 客户端永远不能自己写 teachers/。对方必须先在网站上用这个邮箱登录过一次。
// 国内要走代理:NODE_USE_ENV_PROXY=1 + https_proxy(Node 24 起支持)。
import fs from "node:fs";
import os from "node:os";

const P = "daily-chinese-34493";
const FS = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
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
  const j = await (await fetch(`${FS}/teachers?pageSize=100`, { headers: h })).json();
  for (const d of j.documents || []) console.log(d.name.split("/").pop(), JSON.stringify(Object.fromEntries(
    Object.entries(d.fields || {}).map(([k, v]) => [k, v.stringValue]))));
  if (!(j.documents || []).length) console.log("(no teachers)");
} else if (cmd === "add-teacher" || cmd === "remove-teacher") {
  if (!email) throw new Error("email required");
  const u = await lookup(h, email);
  if (!u) { console.log(`No account for ${email}. Ask them to sign in on readmandarin.com once, then run this again.`); process.exit(1); }
  if (cmd === "add-teacher") {
    const nm = name || u.displayName || email.split("@")[0];
    const r = await fetch(`${FS}/teachers/${u.localId}`, { method: "PATCH", headers: h, body: JSON.stringify({ fields: {
      name: { stringValue: nm }, email: { stringValue: email }, added: { stringValue: new Date().toISOString() } } }) });
    console.log(r.ok ? `✓ ${email} (${u.localId}) is now a teacher, shown as "${nm}"` : await r.text());
  } else {
    const r = await fetch(`${FS}/teachers/${u.localId}`, { method: "DELETE", headers: h });
    console.log(r.ok ? `✓ removed teacher ${email}` : await r.text());
  }
} else {
  console.log("usage: node classroom_admin.mjs add-teacher <email> [name] | remove-teacher <email> | list-teachers");
}
