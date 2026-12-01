/**
 * /api/rec —— 作业跟读录音(存 Workers KV,给老师回放)。assets/classroom.js 调用。
 *
 * POST /api/rec?a=<assignmentId>&k=<t0-s3>   body = audio/wav(16 kHz 单声道 16-bit)
 *   Authorization: Bearer <Firebase ID token>
 *   用学生自己的 token 去 Firestore 读这份作业(安全规则会保证只有本人读得到),
 *   确认 studentId 是本人,拿到 teacherId,存到
 *   rec/<teacherId>/<studentId>/<assignmentId>/<k>.wav  -> { key }
 *
 * GET /api/rec?key=<key>   Authorization: Bearer <token>
 *   只有 key 里的老师或学生本人能取。
 *
 * 绑定: KV namespace readmandarin-recordings -> env.REC(wrangler.jsonc)。没绑定时返回 501,前端只是不存录音。
 * 用 KV 不用 R2:R2 要绑卡,KV 在免费套餐里(1 GB、每天 1000 次写)。录音存 180 天后自动过期,免得占满。
 * 本地 dev_server.mjs 用 FB_EMULATOR=1 接 Firebase 模拟器(无签名 token)。
 */

const PROJECT = "daily-chinese-34493";
const MAX_BYTES = 1_200_000;          // ≈ 37 s of 16 kHz 16-bit mono
const KEEP_SECONDS = 180 * 24 * 3600; // recordings expire after 180 days
const KEY_RE = /^rec\/([A-Za-z0-9]{1,128})\/([A-Za-z0-9]{1,128})\/([A-Za-z0-9]{1,64})\/(t\d{1,2}-s\d{1,3})\.wav$/;
const json = (o, status = 200) => new Response(JSON.stringify(o), {
	status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

export async function onRequestPost({ request, env }) {
	if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
	if (!env.REC) return json({ error: "not configured" }, 501);
	const tok = bearer(request);
	const uid = await verifyToken(tok, env);
	if (!uid) return json({ error: "unauthorized" }, 401);
	const url = new URL(request.url);
	const aid = url.searchParams.get("a") || "";
	const k = url.searchParams.get("k") || "";
	if (!/^[A-Za-z0-9]{1,64}$/.test(aid) || !/^t\d{1,2}-s\d{1,3}$/.test(k)) return json({ error: "bad input" }, 400);

	const asg = await readAssignment(aid, tok, env);
	if (!asg || asg.studentId !== uid || !asg.teacherId) return json({ error: "forbidden" }, 403);

	const body = await request.arrayBuffer();
	if (body.byteLength < 44 || body.byteLength > MAX_BYTES) return json({ error: "bad audio" }, 400);
	const head = new Uint8Array(body, 0, 12);
	if (String.fromCharCode(...head.slice(0, 4)) !== "RIFF" || String.fromCharCode(...head.slice(8, 12)) !== "WAVE")
		return json({ error: "bad audio" }, 400);

	const key = `rec/${asg.teacherId}/${uid}/${aid}/${k}.wav`;
	await env.REC.put(key, body, { expirationTtl: KEEP_SECONDS });
	return json({ key });
}

export async function onRequestGet({ request, env }) {
	if (!env.REC) return json({ error: "not configured" }, 501);
	const uid = await verifyToken(bearer(request), env);
	if (!uid) return json({ error: "unauthorized" }, 401);
	const key = new URL(request.url).searchParams.get("key") || "";
	const m = KEY_RE.exec(key);
	if (!m) return json({ error: "bad key" }, 400);
	if (uid !== m[1] && uid !== m[2]) return json({ error: "forbidden" }, 403);
	const buf = await env.REC.get(key, "arrayBuffer");
	if (!buf) return json({ error: "not found" }, 404);
	return new Response(buf, {
		headers: { "content-type": "audio/wav", "cache-control": "private, max-age=3600" },
	});
}

function sameOrigin(request) {
	const origin = request.headers.get("origin");
	if (!origin) return true;
	try { return new URL(origin).hostname === new URL(request.url).hostname; } catch (err) { return false; }
}

function bearer(request) {
	const h = request.headers.get("authorization") || "";
	return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

async function readAssignment(aid, tok, env) {
	const base = env.FB_EMULATOR
		? `http://${env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"}`
		: "https://firestore.googleapis.com";
	const r = await fetch(`${base}/v1/projects/${PROJECT}/databases/(default)/documents/assignments/${aid}`,
		{ headers: { authorization: `Bearer ${tok}` } });
	if (!r.ok) return null;
	const d = await r.json();
	const f = d.fields || {};
	return { studentId: f.studentId && f.studentId.stringValue, teacherId: f.teacherId && f.teacherId.stringValue };
}

/* ---------- Firebase ID token (RS256 JWT) 校验 ---------- */
let jwks = null, jwksAt = 0;
async function keys() {
	if (jwks && Date.now() - jwksAt < 3600_000) return jwks;
	const r = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
	if (!r.ok) throw new Error("jwks");
	jwks = (await r.json()).keys; jwksAt = Date.now();
	return jwks;
}
function b64url(s) {
	s = s.replace(/-/g, "+").replace(/_/g, "/");
	while (s.length % 4) s += "=";
	return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
export async function verifyToken(tok, env = {}) {
	if (!tok) return null;
	const parts = tok.split(".");
	if (parts.length !== 3) return null;
	let header, payload;
	try {
		header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
		payload = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
	} catch (err) { return null; }
	const now = Math.floor(Date.now() / 1000);
	if (payload.aud !== PROJECT || payload.iss !== `https://securetoken.google.com/${PROJECT}`) return null;
	if (!payload.sub || typeof payload.sub !== "string" || payload.exp < now || payload.iat > now + 300) return null;
	if (env.FB_EMULATOR) return payload.sub;          // 模拟器的 token 不签名
	if (header.alg !== "RS256") return null;
	try {
		const jwk = (await keys()).find((k) => k.kid === header.kid);
		if (!jwk) return null;
		const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
		const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]),
			new TextEncoder().encode(parts[0] + "." + parts[1]));
		return ok ? payload.sub : null;
	} catch (err) { return null; }
}
