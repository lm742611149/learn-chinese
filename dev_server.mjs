// 本地预览:静态托管 docs/ + 跑 functions/api/ise.js(和线上同一份代码)。
//   node dev_server.mjs [port]      默认 8765
// 讯飞密钥读 ~/.config/readmandarin/xfyun.json(不进库)。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { onRequestPost as ise } from "./functions/api/ise.js";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "docs");
const PORT = +(process.argv[2] || 8765);
const C = JSON.parse(fs.readFileSync(path.join(process.env.HOME, ".config/readmandarin/xfyun.json"), "utf8"));
const env = { XF_APPID: C.appid, XF_KEY: C.apiKey, XF_SECRET: C.apiSecret };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".glb": "model/gltf-binary", ".webp": "image/webp", ".css": "text/css", ".json": "application/json",
  ".mp3": "audio/mpeg", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".xml": "application/xml", ".webmanifest": "application/manifest+json" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/api/ise" && req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: "POST", headers: req.headers, body: Buffer.concat(chunks) });
    const r = await ise({ request, env });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  let p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
