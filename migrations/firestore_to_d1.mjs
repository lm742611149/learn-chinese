// 一次性迁移:Firestore 全部文档 -> D1(readmandarin-db)。2026-12 搬家用,之后留着备查。
//   NODE_USE_ENV_PROXY=1 https_proxy=http://127.0.0.1:7897 node migrations/firestore_to_d1.mjs <out.sql> [--since <毫秒>]
//   npx wrangler d1 execute readmandarin-db --remote --file <out.sql>
// 用 firebase CLI 登录的项目所有者账号读(绕过安全规则)。输出的 SQL 含用户数据,别放进仓库。
// --since:只导出这个时间之后改过的文档(切换后补一遍切换窗口里写进 Firestore 的数据)。
// 时间戳转成 {"__ts": 毫秒},和 functions/_db/store.js 一致。
import fs from "node:fs";
import os from "node:os";

const P = "daily-chinese-34493";
const ROOT = `projects/${P}/databases/(default)/documents`;
// FS_EMU=1:读本地 Firestore 模拟器(测试这个脚本用)
const EMU = !!process.env.FS_EMU;
const API = EMU ? "http://127.0.0.1:8085/v1/" : "https://firestore.googleapis.com/v1/";
const CID = "563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com";
const CSEC = "j9iVZfS8kkCEFUPaAeJV0sAi";
const SUBCOLLECTIONS = ["items", "msgs"];   // inbox/{uid}/items、threads/{tid}/msgs

const [out, flag, sinceArg] = process.argv.slice(2);
if (!out) { console.log("usage: node migrations/firestore_to_d1.mjs <out.sql> [--since <ms>]"); process.exit(1); }
const since = flag === "--since" ? Number(sinceArg) : 0;

async function token() {
  const c = JSON.parse(fs.readFileSync(os.homedir() + "/.config/configstore/firebase-tools.json", "utf8"));
  const r = await fetch("https://www.googleapis.com/oauth2/v3/token", { method: "POST",
    body: new URLSearchParams({ refresh_token: c.tokens.refresh_token, client_id: CID, client_secret: CSEC, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("no token — run `firebase login` first");
  return j.access_token;
}
const H = { authorization: "Bearer " + (EMU ? "owner" : await token()), "content-type": "application/json", "x-goog-user-project": P };
async function post(url, body) {
  const r = await fetch(API + url, { method: "POST", headers: H, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok || j.error || (Array.isArray(j) && j[0] && j[0].error)) throw new Error(JSON.stringify(j).slice(0, 400));
  return j;
}

function val(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return { __ts: Date.parse(v.timestampValue) };
  if ("mapValue" in v) return fields(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  throw new Error("unsupported value " + JSON.stringify(v).slice(0, 100));
}
function fields(f) { const o = {}; for (const k of Object.keys(f)) o[k] = val(f[k]); return o; }

// 一个集合(或集合组)里的全部文档,按 __name__ 分页
async function all(collectionId, allDescendants) {
  const docs = [];
  let after = null;
  for (;;) {
    const sq = { from: [{ collectionId, allDescendants }], orderBy: [{ field: { fieldPath: "__name__" } }], limit: 500 };
    if (after) sq.startAt = { values: [{ referenceValue: after }], before: false };
    const rows = (await post(ROOT + ":runQuery", { structuredQuery: sq })).filter((x) => x.document);
    docs.push(...rows.map((x) => x.document));
    if (rows.length < 500) return docs;
    after = rows[rows.length - 1].document.name;
  }
}

const tops = (await post(ROOT + ":listCollectionIds", { pageSize: 100 })).collectionIds || [];
console.log("top-level collections:", tops.join(", "));
let docs = [];
for (const c of tops) { const d = await all(c, false); console.log(`  ${c}: ${d.length}`); docs.push(...d); }
for (const c of SUBCOLLECTIONS) { const d = await all(c, true); console.log(`  */${c}: ${d.length}`); docs.push(...d); }

const prefix = ROOT + "/";
const sq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const lines = [];
const colls = new Set();
let n = 0;
for (const d of docs) {
  const upd = Date.parse(d.updateTime);
  if (since && upd <= since) continue;
  const path = d.name.slice(d.name.indexOf(prefix) + prefix.length);
  const coll = path.slice(0, path.lastIndexOf("/"));
  colls.add(coll);
  lines.push(`INSERT OR REPLACE INTO docs (path, coll, data, v) VALUES (${sq(path)}, ${sq(coll)}, ${sq(JSON.stringify(fields(d.fields || {})))}, ${upd});`);
  n++;
}
const now = Date.now();
for (const c of colls) lines.push(`INSERT INTO colv (coll, v) VALUES (${sq(c)}, ${now}) ON CONFLICT(coll) DO UPDATE SET v = max(colv.v + 1, excluded.v);`);
fs.writeFileSync(out, lines.join("\n") + "\n");
console.log(`\n${n} docs (${colls.size} collections) -> ${out}${since ? " (changed since " + new Date(since).toISOString() + ")" : ""}`);
console.log("export finished at", now);
