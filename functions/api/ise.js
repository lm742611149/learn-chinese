/**
 * POST /api/ise —— 跟读评分:把学生录音转给讯飞语音评测(ISE 流式版),
 * 返回逐字的时间、声母/韵母/声调错误。assets/speak.js 调用。
 *
 * 请求: { text: "我喜欢苹果。", audio: "<base64, 16 kHz 单声道 16-bit PCM>" }
 * 返回: { scores:{total,phone,tone,fluency,integrity}, rejected, sylls:[
 *          { ch, py, beg, end, dp, phones:[{ ph, yun, perr, tone }] } ] }
 *   beg/end 单位 10 ms,和录音同一时间轴;dp: 0 正常 16 漏读 32 增读 64 回读 128 替换;
 *   perr: 0 对;声母 1 = 错;韵母 1 = 韵母错 2 = 调型错 3 = 都错。
 *
 * 密钥只在服务端: Pages 项目 secret XF_APPID / XF_KEY / XF_SECRET
 * (本地 wrangler pages dev 读 .dev.vars,不进库)。没配置时返回 501,前端退回本地分析。
 * 录音只转发给讯飞做评测,本函数不落盘、不记日志。
 *
 * 谁能用(讯飞按次计费,别让陌生人刷额度):必须登录(Authorization: Bearer <Firebase ID token>),
 * 并且是名单里老师本人,或在这些老师的班上(enrollments 里有 studentId=本人、teacherId 在名单里)。
 * 名单 = Pages 变量 ISE_TEACHERS(逗号分隔 uid),没设时默认 Fei 老师。
 * 没登录 401 {error:"signin"};登录了但不是学生 403 {error:"students only"}。
 */
import { verifyToken } from "./rec.js";

const HOST = "ise-api.xfyun.cn";
const PATH = "/v2/open-ise";
const MAX_TEXT = 300;
const MAX_AUDIO_B64 = 1400000;      // ≈ 30 s of 16 kHz PCM
const PROJECT = "daily-chinese-34493";
const DEFAULT_TEACHERS = "LqpHbnIYc1VeJzQ8beMszWJnBWv1";   // Fei
const allowCache = new Map();          // uid -> { ok, at }(同一个 isolate 里 10 分钟内不重复查)
const json = (o, status = 200) => new Response(JSON.stringify(o), {
	status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

export async function onRequestPost({ request, env }) {
	const origin = request.headers.get("origin");
	if (origin) {
		let ok = false;
		try { ok = new URL(origin).hostname === new URL(request.url).hostname; } catch (err) { ok = false; }
		if (!ok) return json({ error: "forbidden" }, 403);
	}
	if (!env.XF_APPID || !env.XF_KEY || !env.XF_SECRET) return json({ error: "not configured" }, 501);
	const h = request.headers.get("authorization") || "";
	const tok = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
	const uid = await verifyToken(tok, env);
	if (!uid) return json({ error: "signin" }, 401);
	if (!(await allowed(uid, tok, env))) return json({ error: "students only" }, 403);
	let body;
	try { body = await request.json(); } catch (err) { return json({ error: "bad json" }, 400); }
	const text = String(body && body.text || "").trim();
	const audio = String(body && body.audio || "");
	if (!text || text.length > MAX_TEXT || !audio || audio.length > MAX_AUDIO_B64)
		return json({ error: "bad input" }, 400);
	try {
		const xml = await runIse(env, text, b64ToBytes(audio));
		return json(parseIse(xml));
	} catch (err) {
		return json({ error: String(err && err.message || err) }, 502);
	}
}

async function signedUrl(env) {
	const date = new Date().toUTCString();
	const origin = `host: ${HOST}\ndate: ${date}\nGET ${PATH} HTTP/1.1`;
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.XF_SECRET),
		{ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const sig = bytesToB64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(origin))));
	const auth = btoa(`api_key="${env.XF_KEY}", algorithm="hmac-sha256", headers="host date request-line", signature="${sig}"`);
	return `wss://${HOST}${PATH}?authorization=${encodeURIComponent(auth)}&date=${encodeURIComponent(date)}&host=${HOST}`;
}

// Workers open outgoing sockets with fetch + Upgrade; plain runtimes (Node) have WebSocket.
async function openSocket(url) {
	if (typeof WebSocketPair !== "undefined") {
		const resp = await fetch(url.replace(/^wss:/, "https:"), { headers: { Upgrade: "websocket" } });
		const ws = resp.webSocket;
		if (!ws) throw new Error("upgrade failed: " + resp.status);
		ws.accept();
		return ws;
	}
	const ws = new WebSocket(url);
	await new Promise((res, rej) => {
		ws.addEventListener("open", res, { once: true });
		ws.addEventListener("error", () => rej(new Error("socket error")), { once: true });
	});
	return ws;
}

async function runIse(env, text, pcm) {
	const ws = await openSocket(await signedUrl(env));
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error("timeout")); }, 20000);
		ws.addEventListener("message", (e) => {
			let m;
			try { m = JSON.parse(typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data)); } catch (err) { return; }
			if (m.code) { clearTimeout(timer); try { ws.close(); } catch (e2) {} reject(new Error(`ise ${m.code}: ${m.message}`)); return; }
			if (m.data && m.data.status === 2) {
				clearTimeout(timer);
				try { ws.close(); } catch (e2) {}
				resolve(new TextDecoder().decode(b64ToBytes(m.data.data)));
			}
		});
		ws.addEventListener("close", () => { clearTimeout(timer); reject(new Error("closed")); });
		ws.send(JSON.stringify({
			common: { app_id: env.XF_APPID },
			business: {
				sub: "ise", ent: "cn_vip", category: "read_sentence", cmd: "ssb",
				text: "﻿" + text, tte: "utf-8", ttp_skip: true,
				aue: "raw", auf: "audio/L16;rate=16000", rstcd: "utf8",
				rst: "entirety", ise_unite: "1", extra_ability: "syll_phone_err_msg;multi_dimension",
			},
			data: { status: 0 },
		}));
		const CH = 1280;
		for (let i = 0; i < pcm.length; i += CH) {
			const last = i + CH >= pcm.length;
			ws.send(JSON.stringify({
				business: { cmd: "auw", aus: i === 0 ? 1 : last ? 4 : 2 },
				data: { status: last ? 2 : 1, data: bytesToB64(pcm.subarray(i, i + CH)) },
			}));
		}
	});
}

export async function allowed(uid, tok, env) {
	const teachers = String(env.ISE_TEACHERS || DEFAULT_TEACHERS).split(",").map((x) => x.trim()).filter(Boolean);
	if (teachers.includes(uid)) return true;
	const hit = allowCache.get(uid);
	if (hit && Date.now() - hit.at < 600_000) return hit.ok;
	const base = env.FB_EMULATOR
		? `http://${env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"}`
		: "https://firestore.googleapis.com";
	// 用学生自己的 token 查自己的进班记录(规则允许本人读);只按 studentId 查,老师在这里比对
	const r = await fetch(`${base}/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`, {
		method: "POST",
		headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
		body: JSON.stringify({ structuredQuery: {
			from: [{ collectionId: "enrollments" }],
			where: { fieldFilter: { field: { fieldPath: "studentId" }, op: "EQUAL", value: { stringValue: uid } } },
			limit: 50,
		} }),
	});
	if (!r.ok) return false;                 // 查不到就不放行,也不缓存
	const rows = await r.json();
	const ok = Array.isArray(rows) && rows.some((x) => {
		const f = x && x.document && x.document.fields;
		return f && f.teacherId && teachers.includes(f.teacherId.stringValue);
	});
	if (ok) allowCache.set(uid, { ok, at: Date.now() });   // 只缓存放行,刚进班的学生不用等
	return ok;
}

function attrs(s) {
	const o = {};
	for (const m of s.matchAll(/(\w+)="([^"]*)"/g)) o[m[1]] = m[2];
	return o;
}
const num = (v) => (v == null || v === "" ? null : Math.round(parseFloat(v) * 10) / 10);

export function parseIse(xml) {
	const head = attrs((xml.match(/<rec_paper>\s*<read_sentence ([^>]*)>/) || [])[1] || "");
	const sylls = [];
	for (const m of xml.matchAll(/<syll ([^>]*)>([\s\S]*?)<\/syll>/g)) {
		const a = attrs(m[1]);
		if (a.rec_node_type !== "paper") continue;
		const phones = [...m[2].matchAll(/<phone ([^>]*)>/g)].map((p) => {
			const b = attrs(p[1]);
			return { ph: b.content, yun: b.is_yun === "1", perr: +(b.perr_msg || 0), tone: b.mono_tone || "" };
		});
		sylls.push({ ch: a.content, py: a.symbol || "", beg: +a.beg_pos, end: +a.end_pos, dp: +(a.dp_message || 0), phones });
	}
	return {
		scores: { total: num(head.total_score), phone: num(head.phone_score), tone: num(head.tone_score),
			fluency: num(head.fluency_score), integrity: num(head.integrity_score) },
		rejected: head.is_rejected === "true",
		sylls,
	};
}

function b64ToBytes(b64) {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}
function bytesToB64(bytes) {
	let s = "";
	for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(s);
}
