// Supabase Edge Function: tvx — تشغيل فيديوات قناة التلي داخل التطبيق (Claude)
// • يجيب الفيديو من القناة، يعيد إرساله كفيديو حتى يطلع غلاف وأبعاد، ينقل فهرسه لأول الملف حتى يشتغل فوراً، ويخزّنه
// • GET ?tvs=<قناة/رقم>[&q=<ارتفاع>][&t=1 للغلاف]   • POST {action:"tv", src}
import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).then((r) => r.json()).catch(() => null);
}
// بس قنوات التطبيق نفسه
async function allowed(chat: string) {
  const { data } = await db.from("settings").select("key, value").in("key", ["files_channel", "chat_channel"]);
  const ok = (data || []).map((x: any) => String(x.value || "").trim().replace(/^@/, "").toLowerCase());
  return ok.includes(chat.replace(/^@/, "").toLowerCase());
}
// ===== تسريع تشغيل الفيديو: نقل فهرس الفيديو (moov) لأول الملف حتى يبدي يشتغل قبل ما ينزل كله =====
// فيديوات الآيفون (.mov) فهرسها بآخر الملف، فالمتصفح ينتظر ينزّل الفيديو كامل قبل ما يشغّل
const CONT = new Set(["moov", "trak", "mdia", "minf", "stbl", "dinf", "edts", "mvex", "udta"]);
function atoms(b: Uint8Array, s: number, e: number) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out: any[] = [];
  let p = s;
  while (p + 8 <= e) {
    let size = dv.getUint32(p), hdr = 8; const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); hdr = 16; } else if (size === 0) size = e - p;
    if (size < hdr || p + size > e) break;
    out.push({ type, start: p, size, hdr }); p += size;
  }
  return out;
}
function mp4Info(b: Uint8Array) {
  const top = atoms(b, 0, b.length), moov = top.find((a) => a.type === "moov"), mdat = top.find((a) => a.type === "mdat");
  const tracks: string[] = [];
  const walk = (s: number, e: number, fn: (a: any) => void) => { for (const a of atoms(b, s, e)) { fn(a); if (CONT.has(a.type)) walk(a.start + a.hdr, a.start + a.size, fn); } };
  if (moov) walk(moov.start + moov.hdr, moov.start + moov.size, (a) => {
    if (a.type === "stsd") { const q = a.start + a.hdr + 8 + 4; tracks.push(String.fromCharCode(b[q], b[q + 1], b[q + 2], b[q + 3])); } });
  return { top, moov, mdat, tracks, fast: !!(moov && mdat && moov.start < mdat.start) };
}
function faststart(b: Uint8Array) {
  const { top, moov, mdat, fast } = mp4Info(b);
  if (!moov || !mdat || fast) return b;
  const delta = moov.size, mv = b.slice(moov.start, moov.start + moov.size), dv = new DataView(mv.buffer);
  const fix = (s: number, e: number) => { for (const a of atoms(mv, s, e)) {
    if (CONT.has(a.type)) fix(a.start + a.hdr, a.start + a.size);
    else if (a.type === "stco") { const n = dv.getUint32(a.start + a.hdr + 4); for (let i = 0; i < n; i++) { const o = a.start + a.hdr + 8 + i * 4; dv.setUint32(o, dv.getUint32(o) + delta); } }
    else if (a.type === "co64") { const n = dv.getUint32(a.start + a.hdr + 4); for (let i = 0; i < n; i++) { const o = a.start + a.hdr + 8 + i * 8; dv.setBigUint64(o, dv.getBigUint64(o) + BigInt(delta)); } } } };
  fix(moov.hdr, moov.size);
  const out = new Uint8Array(b.length); let p = 0;
  for (const a of top) {
    if (a.type === "moov") continue;
    if (a === mdat) { out.set(mv, p); p += mv.length; }
    out.set(b.subarray(a.start, a.start + a.size), p); p += a.size;
  }
  return p === b.length ? out : b;
}

// ===== فيديوات الإعلانات والمحادثات: تشغيل مباشر من سيرفرنا بعدة جودات =====
// الفيديو محفوظ بقناة التلي. نجيب نسخه (الأصلية + الجودات اللي يسويها التلي) ونخزّن اللي ينطلب بالتخزين حتى يشتغل فوراً وبالتقديم
const TG_MAX = 20 * 1024 * 1024; // البوت يگدر ينزّل لحد 20MB
const bgw = (p: Promise<unknown>) => { const j = p.catch((e) => console.error(e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };
function tvSrc(s: string) {
  const t = String(s || "").trim();
  let m = t.match(/t\.me\/(?:c\/)?([A-Za-z0-9_]{3,64})\/(\d{1,9})/) || t.match(/^(-?\d{6,20}|[A-Za-z0-9_]{3,64})\/(\d{1,9})$/);
  if (!m) return null;
  const chat = /^\d+$/.test(m[1]) && t.includes("/c/") ? "-100" + m[1] : m[1];
  return { chat, id: +m[2], key: `${chat}/${m[2]}` };
}
async function tvChat(chat: string) { return /^-?\d+$/.test(chat) ? chat : "@" + chat; }
async function tvMeta(src: { chat: string; id: number; key: string }, fresh = false) {
  if (!fresh) { const { data } = await db.from("tg_videos").select("meta, updated_at").eq("src", src.key).maybeSingle();
    if (data && (data.meta.ok || Date.now() - new Date(data.updated_at).getTime() < 3600e3)) return data.meta.ok ? await tvRecheck(src, data.meta) : data.meta; }
  const { data: ch } = await db.from("settings").select("value").eq("key", "chat_channel").maybeSingle();
  const scratch = String(ch?.value || "").trim();
  if (!scratch) return { ok: false, why: "no scratch" };
  const fw: any = await tgApi("forwardMessage", { chat_id: scratch, from_chat_id: await tvChat(src.chat), message_id: src.id, disable_notification: true });
  if (!fw?.ok) { const meta = { ok: false, why: fw?.description || "forward failed" }; await db.from("tg_videos").upsert({ src: src.key, meta, updated_at: new Date().toISOString() }); return meta; }
  const m = fw.result; bgw(tgApi("deleteMessage", { chat_id: scratch, message_id: m.message_id }));
  const v = m.video || m.animation || (m.document && /^video\//.test(m.document.mime_type || "") ? m.document : null);
  if (!v) { const meta = { ok: false, why: "not a video" }; await db.from("tg_videos").upsert({ src: src.key, meta, updated_at: new Date().toISOString() }); return meta; }
  const codecOf = (mime: string) => /quicktime/.test(mime || "") ? "mov" : /webm/.test(mime || "") ? "webm" : "h264";
  const vars: any[] = [{ h: v.height || 0, w: v.width || 0, id: v.file_id, u: v.file_unique_id, size: v.file_size || 0, codec: codecOf(v.mime_type), orig: true, mime: v.mime_type || "video/mp4" }];
  for (const q of v.qualities || []) vars.push({ h: q.height, w: q.width, id: q.file_id, u: q.file_unique_id, size: q.file_size || 0, codec: q.codec || "h264", mime: "video/mp4" });
  const meta: any = { ok: true, kind: m.video ? "video" : m.animation ? "animation" : "document", dur: v.duration || 0, w: v.width || 0, h: v.height || 0,
    thumb: (v.thumbnail || v.thumb)?.file_id || (m.video?.cover?.slice?.(-1)?.[0]?.file_id) || null, vars, at: Date.now() };
  // انرفع كملف (مو كفيديو): نعيد إرساله للتلي كفيديو بقناة التخزين، والتلي يسوي منه جودات أقل وصورة غلاف
  if (meta.kind === "document" && v.file_size && v.file_size <= TG_MAX) { try { await tvResend(meta, v, scratch); } catch (e) { console.error("resend", e); } }
  await db.from("tg_videos").upsert({ src: src.key, meta, updated_at: new Date().toISOString() });
  return meta;
}
async function tvAddVideo(meta: any, vv: any) {
  if (!vv) return;
  const have = new Set(meta.vars.map((x: any) => x.u));
  const add = (x: any) => { if (!have.has(x.u)) { meta.vars.push(x); have.add(x.u); } };
  add({ h: vv.height || 0, w: vv.width || 0, id: vv.file_id, u: vv.file_unique_id, size: vv.file_size || 0, codec: /quicktime/.test(vv.mime_type || "") ? "mov" : "h264", mime: vv.mime_type || "video/mp4", rs: true });
  for (const q of vv.qualities || []) add({ h: q.height, w: q.width, id: q.file_id, u: q.file_unique_id, size: q.file_size || 0, codec: q.codec || "h264", mime: "video/mp4" });
  meta.dur = meta.dur || vv.duration || 0; meta.w = meta.w || vv.width || 0; meta.h = meta.h || vv.height || 0;
  meta.thumb = meta.thumb || (vv.thumbnail || vv.thumb)?.file_id || null;
}
async function tvResend(meta: any, v: any, scratch: string) {
  const f: any = await tgApi("getFile", { file_id: v.file_id }); if (!f?.ok) return;
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`); if (!r.ok) return;
  const fd = new FormData(); fd.append("chat_id", scratch); fd.append("supports_streaming", "true"); fd.append("disable_notification", "true");
  fd.append("caption", "🎬 نسخة تشغيل لفيديو إعلان"); fd.append("video", new Blob([await r.arrayBuffer()], { type: "video/mp4" }), "video.mp4");
  const sv: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendVideo`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  if (!sv?.ok) { meta.rs_err = sv?.description || "sendVideo"; return; }
  meta.rs = sv.result.message_id; meta.rs_kind = sv.result.video ? "video" : sv.result.document ? "document" : "?";
  await tvAddVideo(meta, sv.result.video);
}
// الجودات الأقل يسويها التلي بعد شوية: نرجع نفحص نسخة التشغيل
async function tvRecheck(src: any, meta: any) {
  if (!meta?.rs || meta.rq_n >= 6 || Date.now() - (meta.rq_at || meta.at || 0) < 90e3) return meta;
  const { data: ch } = await db.from("settings").select("value").eq("key", "chat_channel").maybeSingle();
  const scratch = String(ch?.value || "").trim();
  const fw: any = await tgApi("forwardMessage", { chat_id: scratch, from_chat_id: scratch, message_id: meta.rs, disable_notification: true });
  meta.rq_at = Date.now(); meta.rq_n = (meta.rq_n || 0) + 1;
  if (fw?.ok) { bgw(tgApi("deleteMessage", { chat_id: scratch, message_id: fw.result.message_id })); await tvAddVideo(meta, fw.result.video); }
  await db.from("tg_videos").upsert({ src: src.key, meta, updated_at: new Date().toISOString() });
  return meta;
}
// الجودات المتاحة للتشغيل (اللي البوت يگدر ينزّلها)
function tvList(meta: any) {
  const by = new Map<number, any>();
  for (const x of meta.vars || []) {
    if (!(x.size && x.size <= TG_MAX) && !(x.orig && !x.size)) continue;
    const k = x.h || 0, cur = by.get(k);
    const score = (y: any) => (y.codec === "h264" ? 0 : y.codec === "mov" ? 2 : 1) * 1e9 + (y.size || 0);
    if (!cur || score(x) < score(cur)) by.set(k, x);
  }
  return [...by.values()].sort((a, b) => a.h - b.h).map((x) => ({ h: x.h, size: x.size, codec: x.codec, orig: !!x.orig, u: x.u }));
}
async function serveTv(req: Request) {
  const sp = new URL(req.url).searchParams, src = tvSrc(sp.get("tvs") || "");
  const nf = (why = "") => new Response("not found " + why, { status: 404, headers: { ...cors, "Cache-Control": "no-store" } });
  if (!src) return nf();
  const meta: any = await tvMeta(src);
  if (!meta?.ok) return nf(meta?.why || "");
  const thumb = sp.get("t") === "1";
  let fid: string | null = null, mime = "video/mp4", key = "";
  if (thumb) { if (!meta.thumb) return nf("thumb"); fid = meta.thumb; mime = "image/jpeg"; key = `tvt:${src.key}`; }
  else {
    const want = +(sp.get("q") || 0), L = tvList(meta);
    if (!L.length) return nf("big");
    const pickd = (want ? L.filter((x) => x.h <= want).pop() : null) || (want ? L[0] : L[L.length - 1]);
    const full = (meta.vars || []).find((x: any) => x.u === pickd.u);
    fid = full.id; mime = full.codec === "mov" ? "video/quicktime" : full.codec === "webm" ? "video/webm" : "video/mp4"; key = `tv2:${full.u}`;
  }
  const go = (p: string) => new Response(null, { status: 302, headers: { ...cors, Location: db.storage.from("files").getPublicUrl(p).data.publicUrl, "Cache-Control": "public, max-age=86400" } });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", key).maybeSingle();
  if (c) { db.from("file_cache").update({ last_access: new Date().toISOString() }).eq("tg_file", key).then(() => {}); return go(c.path); }
  const f: any = await tgApi("getFile", { file_id: fid });
  if (!f?.ok) return nf(f?.description || "getFile");
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok || !r.body) return nf("download");
  let bytes = new Uint8Array(await r.arrayBuffer());
  if (!thumb) {
    try { const inf = mp4Info(bytes); meta.audio = inf.tracks.some((t) => /mp4a|ac-3|ec-3|lpcm|sowt|twos|alac|opus/i.test(t)); meta.tracks = inf.tracks;
      await db.from("tg_videos").upsert({ src: src.key, meta, updated_at: new Date().toISOString() }); } catch (e) { console.error("info", e); }
    try { bytes = faststart(bytes); } catch (e) { console.error("faststart", e); } }
  // ‎.mov‎ نخزّنه باسم mp4 حتى المتصفحات (الأندرويد) تشغّله
  const ext = thumb ? "jpg" : mime === "video/webm" ? "webm" : "mp4", ctype = thumb ? "image/jpeg" : mime === "video/webm" ? "video/webm" : "video/mp4";
  const path = `tv/${key.replace(/[^A-Za-z0-9_-]/g, "_")}.${ext}`;
  const { error } = await db.storage.from("files").upload(path, bytes, { contentType: ctype, upsert: true, cacheControl: "31536000" });
  if (error) return new Response(bytes, { status: 200, headers: { ...cors, "Content-Type": ctype, "Cache-Control": "public, max-age=3600" } });
  await db.from("file_cache").upsert({ tg_file: key, path, size: bytes.length, last_access: new Date().toISOString() });
  return go(path);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") { const src = tvSrc(new URL(req.url).searchParams.get("tvs") || ""); if (!src || !(await allowed(src.chat))) return new Response("not found", { status: 404, headers: cors }); return serveTv(req); }
  let body: any = {}; try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const P = body.payload || {};
  if (body.action === "tv_probe") {
    const { data: sec } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!sec?.value || body.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    const src = tvSrc(body.src); if (!src) return json({ error: "bad src" }, 400);
    const meta: any = await tvMeta(src, !body.cached);
    const L = meta.ok ? tvList(meta) : [], full = (meta.vars || []).find((x: any) => x.u === L[L.length - 1]?.u);
    let probe: any = null;
    if (body.tracks && full) { const f: any = await tgApi("getFile", { file_id: full.id }); const r = f?.ok ? await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`) : null;
      if (r?.ok) { const b = new Uint8Array(await r.arrayBuffer()), i = mp4Info(b), o = mp4Info(faststart(b)); probe = { tracks: i.tracks, fast: i.fast, top: i.top.map((a: any) => a.type + ":" + a.size), after: o.top.map((a: any) => a.type) }; } }
    return json({ ok: meta.ok, why: meta.why, vars: (meta.vars || []).map((x: any) => ({ h: x.h, size: x.size, codec: x.codec, orig: x.orig, rs: x.rs })), list: L.map(({ u, ...x }) => x), probe });
  }
  if (body.action === "tv") {
    const src = tvSrc(P.src); if (!src || !(await allowed(src.chat))) return json({ error: "رابط الفيديو مو مفهوم" }, 400);
    const meta: any = await tvMeta(src, !!P.fresh);
    if (!meta?.ok) return json({ ok: true, playable: false, why: meta?.why || "" });
    return json({ ok: true, playable: tvList(meta).length > 0, dur: meta.dur, w: meta.w, h: meta.h, thumb: !!meta.thumb, audio: meta.audio, list: tvList(meta).map(({ u, ...x }) => x),
      big: (meta.vars || []).filter((x: any) => x.size > TG_MAX).map((x: any) => ({ h: x.h, size: x.size })) });
  }
  return json({ error: "unknown action" }, 400);
});
