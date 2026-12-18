// Supabase Edge Function: chatx — إضافات المحادثات (Claude)
// • إشعارات تلقائية لرسائل محادثات الشعب وللتفاعل على رسالتك (إشعار الموبايل بس، مو التلي) حتى لو التطبيق مسكّر
// • صور الأعضاء بالمحادثة = صورهم بالتلي
// • علامات الوصول: ✓ وصلت للسيرفر • ✓✓ وصلت لأجهزتهم • ✓✓ خضرة شافوها + «منو شافها»
// • ملصقات يسحبها الطالب من التلي (رابط الحزمة)
// • قنوات البث الفوري للمحادثات (rt)
// • المحادثات الخاصة (dm_*)
// • تشغيل فيديو الإعلانات بث مباشر (tv) + فيديوات قناة التلي بعدة جودات (tvs)
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
// كاش قصير (10 ثواني) لقراءات الجداول اللي تنقرا بكل طلب — يخفف الضغط على السيرفر الصغير
const TTL: Record<string, number> = { students: 25000, admins: 60000, chat_cfg: 60000, chat_topics: 60000, subjects: 60000, settings: 60000, chat_mods: 60000, chat_bans: 5000, chat_mutes: 5000 };
const CC = new Map<string, { t: number; st: number; h: [string, string][]; b: ArrayBuffer }>();
const ctab = (u: string) => (u.match(/\/rest\/v1\/([a-z_]+)/) || [])[1] || "";
const cfetch: typeof fetch = async (input, init) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const m = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase(), tb = ctab(u);
  const ttl = TTL[tb]; if (ttl === undefined) return fetch(input, init);
  if (m !== "GET" && m !== "HEAD") { for (const k of CC.keys()) if (ctab(k) === tb) CC.delete(k); return fetch(input, init); }
  const hd = new Headers(init?.headers); const key = u + "|" + (hd.get("accept") || "") + "|" + (hd.get("prefer") || "") + "|" + (hd.get("range") || "");
  const c = CC.get(key); if (c && Date.now() - c.t < ttl) return new Response(c.b.slice(0), { status: c.st, headers: c.h });
  const r = await fetch(input, init); if (!r.ok) return r;
  const b = await r.arrayBuffer(), h = [...r.headers.entries()] as [string, string][];
  if (CC.size > 800) CC.clear(); CC.set(key, { t: Date.now(), st: r.status, h, b });
  return new Response(b.slice(0), { status: r.status, headers: h });
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { global: { fetch: cfetch } });
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
// البث المباشر للمحادثات صار بالسيرفر 2؟ (يتفعّل وي سر S2_SERVICE_KEY)
const RT2 = !!Deno.env.get("S2_SERVICE_KEY");
const APP_LINK = "https://husseinsalnajjar-web.github.io/shoba/";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "💬 فتح المحادثة", url: APP_LINK }]] };
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const SECG: Record<number, string[]> = { 1: ["A", "B"], 2: ["C", "D"], 3: ["E", "F"] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch (_) { /* */ } }

// ===== التحقق =====
const enc = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
async function verifyTelegram(initData: string) {
  if (!initData || !BOT_TOKEN) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get("hash"); p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), BOT_TOKEN);
  const hex = [...new Uint8Array(await hmac(secret, dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > 7 * 86400) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch { return null; }
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
async function verifyWebToken(t: string) {
  try {
    if (!t || !BOT_TOKEN) return null;
    const [p, sig] = String(t).split(".");
    if (!p || !sig) return null;
    if (b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p))) !== sig) return null;
    const d = JSON.parse(new TextDecoder().decode(unb64u(p)));
    if (!d.id || d.exp < Date.now() / 1000) return null;
    return { id: d.id };
  } catch { return null; }
}
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
async function pushTo(sub: any, text: string) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "البوصلة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}

// من يگدر يدخل هالمحادثة؟ (مالك/إدارة/طلاب الشعبة/المضافين)
async function canRoom(uid: number, room: string) {
  const [{ data: st }, { data: ad }, { data: mem }] = await Promise.all([
    db.from("students").select("grp").eq("tg_id", uid).maybeSingle(), db.from("admins").select("role, section").eq("tg_id", uid).maybeSingle(),
    db.from("chat_members").select("room").eq("tg_id", uid).eq("room", room).maybeSingle()]);
  const s = room.match(/^sec:([123])$/);
  // محادثات الشعب: المالك كلها، الممثل شعبته، والباقي حسب كروبه كطالب. إدارة القسم والدكاترة ممنوعين
  if (s) { const n = +s[1]; if (["head", "coord", "doctor"].includes(ad?.role || "")) return false;
    return ad?.role === "owner" || (ad?.role === "rep" && +ad.section === n) || (!!st?.grp && SEC[st.grp] === n) || !!mem; }
  return /^s:[0-9a-f-]{36}$/i.test(room);
}
async function markDeliv(uid: number, room: string, id: number) {
  const { data: cur } = await db.from("chat_deliv").select("last_id").eq("tg_id", uid).eq("room", room).maybeSingle();
  if (!cur || cur.last_id < id) await db.from("chat_deliv").upsert({ tg_id: uid, room, last_id: id, updated_at: new Date().toISOString() });
}

// ===== إشعار تلقائي: كل أعضاء محادثة الشعبة اللي ما غيّروا إعداد الإشعارات =====
async function notifyDefault(id: number) {
  const { data: m } = await db.from("chat_messages").select("id, room, tg_id, name, body, media, kind, reply_to, mentions, deleted, topic").eq("id", id).maybeSingle();
  if (!m || m.deleted || m.kind === "ann") return { skip: "kind" };
  const s = String(m.room).match(/^sec:([123])$/); if (!s) return { skip: "room" };
  const n = +s[1];
  const [{ data: st }, { data: mem }, { data: rows }, { data: bans }, { data: nl }, { data: rd }] = await Promise.all([
    db.from("students").select("tg_id").in("grp", SECG[n]), db.from("chat_members").select("tg_id").eq("room", m.room),
    db.from("chat_notif").select("tg_id").eq("room", m.room), db.from("chat_bans").select("tg_id, kind, until").eq("room", m.room),
    db.from("chat_nlast").select("tg_id, at").eq("room", m.room), db.from("chat_reads").select("tg_id, last_id").eq("room", m.room).gte("last_id", m.id)]);
  const skip = new Set<number>([m.tg_id, ...(rows || []).map((r: any) => r.tg_id), ...(rd || []).map((r: any) => r.tg_id)]); // اللي ضبط إشعاراته يتكفّل بيه نظام المحادثات
  for (const b of bans || []) if (b.kind === "ban" && (!b.until || new Date(b.until) > new Date())) skip.add(b.tg_id);
  for (const x of Array.isArray(m.mentions) ? m.mentions : []) skip.add(+(x?.id ?? x)); // المنشن والرد يوصلهم إشعار خاص أصلاً
  if (m.reply_to) { const { data: r } = await db.from("chat_messages").select("tg_id").eq("id", m.reply_to).maybeSingle(); if (r) skip.add(r.tg_id); }
  const cut = Date.now() - 5 * 60e3, recent = new Set((nl || []).filter((x: any) => new Date(x.at).getTime() > cut).map((x: any) => x.tg_id));
  const ids = [...new Set([...(st || []).map((x: any) => x.tg_id), ...(mem || []).map((x: any) => x.tg_id)])].filter((x) => !skip.has(x) && !recent.has(x));
  if (!ids.length) return { sent: 0 };
  // الطالب اللي عنده أكثر من جهاز: يوصل لكل أجهزته
  const { data: ps } = await db.from("push_subs").select("endpoint, p256dh, auth, tg_id").in("tg_id", ids);
  const what = m.body ? (m.body.length > 140 ? m.body.slice(0, 140) + "…" : m.body)
    : m.media ? (/^sticker\./.test(m.media.name || "") ? "🎨 ملصق" : ({ image: "🖼️ صورة", video: "🎬 فيديو", audio: "🎵 ملف صوتي" } as any)[m.media.t] || "📎 " + (m.media.name || "ملف")) : m.kind === "poll" ? "📊 تصويت" : "";
  const text = `💬 ${m.name} في محادثة «شعبة ${n}»\n${what}`;
  let sent = 0; const now = new Date().toISOString(), done: any[] = [];
  for (const id2 of ids) {
    let ok = false;
    for (const p of (ps || []).filter((x: any) => x.tg_id === id2)) if (await pushTo(p, text)) ok = true;
    if (ok) { sent++; done.push(id2); }
  }
  if (done.length) {
    await db.from("chat_nlast").upsert(done.map((t) => ({ tg_id: t, room: m.room, at: now })));
    const { data: dv } = await db.from("chat_deliv").select("tg_id, last_id").eq("room", m.room).in("tg_id", done);
    const have = new Map((dv || []).map((x: any) => [x.tg_id, x.last_id]));
    const up = done.filter((t) => (have.get(t) || 0) < m.id).map((t) => ({ tg_id: t, room: m.room, last_id: m.id, updated_at: now }));
    if (up.length) await db.from("chat_deliv").upsert(up);
  }
  return { sent };
}

// ===== إشعار التفاعل على رسالتك (الموبايل بس) =====
async function notifyReact(msgId: number, who: number, emoji: string) {
  const { data: m } = await db.from("chat_messages").select("id, room, tg_id, body, media, kind, deleted").eq("id", msgId).maybeSingle();
  if (!m || m.deleted || m.tg_id === who) return { skip: 1 };
  const { data: mute } = await db.from("chat_notif").select("level, until").eq("tg_id", m.tg_id).eq("room", m.room).eq("topic", "").maybeSingle();
  if (mute?.level === "mute" && (!mute.until || new Date(mute.until) > new Date())) return { skip: "mute" };
  const { data: ps } = await db.from("push_subs").select("endpoint, p256dh, auth, tg_id").eq("tg_id", m.tg_id);
  if (!ps?.length) return { sent: 0 };
  const { data: st } = await db.from("students").select("full_name, first_name").eq("tg_id", who).maybeSingle();
  const s = String(m.room).match(/^sec:(\d)$/), j = String(m.room).match(/^s:(.+)$/);
  let rn = s ? "شعبة " + s[1] : "محادثة"; if (j) { const { data } = await db.from("subjects").select("name").eq("id", j[1]).maybeSingle(); rn = data?.name || "مادة"; }
  const what = m.body ? (m.body.length > 80 ? m.body.slice(0, 80) + "…" : m.body) : m.media ? (/^sticker\./.test(m.media.name || "") ? "ملصقك" : "ملفك") : "رسالتك";
  const text = `${emoji} ${st?.full_name || st?.first_name || "واحد"} تفاعل مع رسالتك في«${rn}»\n${what}`;
  let sent = 0; for (const p of ps) if (await pushTo(p, text)) sent++;
  return { sent };
}

// ===== صور الأعضاء: صورة حسابه بالتلي (نجيبها برقم الرسالة حتى ما ينكشف رقم حسابه) =====
let AVH: { at: number; m: Map<string, number> } | null = null;
async function serveAvatarDm(h: string) {
  if (!/^[0-9a-f]{8,64}$/.test(h)) return new Response("none", { status: 404, headers: cors });
  if (!AVH || Date.now() - AVH.at > 30 * 60e3) AVH = { at: Date.now(), m: new Map((await dmPeople()).map((x) => [x.h, x.id])) };
  return serveAvatarTid(AVH.m.get(h) || 0);
}
async function serveAvatar(mid: number) {
  const { data: m } = await db.from("chat_messages").select("tg_id").eq("id", mid).maybeSingle();
  return serveAvatarTid(m ? Number(m.tg_id) : 0);
}
async function serveAvatarTid(tid0: number) {
  const none = () => new Response("none", { status: 404, headers: { ...cors, "Cache-Control": "public, max-age=21600" } });
  if (!tid0) return none();
  let tid = tid0;
  if (tid < -1e13) { const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", tid).maybeSingle(); if (!lk?.tg_id) return none(); tid = Number(lk.tg_id); }
  if (!(tid > 0)) return none();
  const wk = Math.floor(Date.now() / (7 * 864e5)); // نحدّثها كل أسبوع
  const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("av:" + tid + ":" + BOT_TOKEN.slice(-8))))].slice(0, 10).map((x) => x.toString(16).padStart(2, "0")).join("");
  const key = `av:${h}:${wk}`, path = `av/${h}-${wk}.jpg`;
  const go = (p: string) => new Response(null, { status: 302, headers: { ...cors, Location: db.storage.from("files").getPublicUrl(p).data.publicUrl, "Cache-Control": "public, max-age=86400" } });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", key).maybeSingle();
  if (c) return c.path === "-" ? none() : go(c.path);
  const ph: any = await tgApi("getUserProfilePhotos", { user_id: tid, limit: 1 });
  const sizes = ph?.ok && ph.result?.photos?.[0];
  if (!sizes?.length) { await db.from("file_cache").upsert({ tg_file: key, path: "-", size: 0, last_access: new Date().toISOString() }); return none(); }
  const small = sizes.find((x: any) => x.width >= 120) || sizes[sizes.length - 1];
  const f: any = await tgApi("getFile", { file_id: small.file_id });
  if (!f?.ok) return none();
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) return none();
  const bytes = new Uint8Array(await r.arrayBuffer());
  const { error } = await db.storage.from("files").upload(path, bytes, { contentType: "image/jpeg", upsert: true, cacheControl: "604800" });
  if (error) return none();
  await db.from("file_cache").upsert({ tg_file: key, path, size: bytes.length, last_access: new Date().toISOString() });
  return go(path);
}

// ===== الملصقات =====
const STK_LIMIT = 30; // حزم لكل طالب
function packName(s: string) {
  const t = String(s || "").trim();
  // يقبل: t.me/addstickers/X • t.me/addemoji/X • tg://addstickers?set=X • اسم الحزمة بس
  const m = t.match(/add(?:stickers|emoji)\/([A-Za-z0-9_]{1,100})/i) || t.match(/[?&]set=([A-Za-z0-9_]{1,100})/i) || t.match(/^@?([A-Za-z0-9_]{1,100})$/);
  return m ? m[1] : null;
}
async function fetchPack(name: string) {
  const r: any = await tgApi("getStickerSet", { name });
  if (!r?.ok) { console.log("getStickerSet", name, JSON.stringify(r)?.slice(0, 200)); return null; }
  const set = r.result;
  const stickers = (set.stickers || []).slice(0, 120).map((x: any) => ({
    f: x.file_id, u: x.file_unique_id, e: x.emoji || "", fmt: x.is_animated ? "tgs" : x.is_video ? "webm" : "webp",
    th: x.thumbnail?.file_id || x.thumb?.file_id || null, thu: x.thumbnail?.file_unique_id || x.thumb?.file_unique_id || null }));
  const row = { name: set.name, title: String(set.title || set.name).slice(0, 80), stickers, updated_at: new Date().toISOString() };
  const { error } = await db.from("sticker_packs").upsert(row);
  if (error) throw new Error("حفظ الحزمة: " + error.message);
  return row;
}
// ملف الملصق للعرض (للمعاينة والإرسال): الأنيميشن tgs ناخذ صورته المصغّرة
function pick(s: any) { return s.fmt === "tgs" ? (s.th ? { f: s.th, ext: "webp", kind: "image" } : null) : { f: s.f, ext: s.fmt, kind: s.fmt === "webm" ? "video" : "image" }; }
async function serveSticker(req: Request) {
  const sp = new URL(req.url).searchParams, pack = sp.get("p") || "", u = sp.get("u") || "";
  if (!/^[A-Za-z0-9_]{1,100}$/.test(pack) || !/^[A-Za-z0-9_-]{4,40}$/.test(u)) return new Response("not found", { status: 404, headers: cors });
  const key = `stk:${pack}:${u}`;
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", key).maybeSingle();
  const go = (path: string) => new Response(null, { status: 302, headers: { ...cors, Location: db.storage.from("files").getPublicUrl(path).data.publicUrl, "Cache-Control": "public, max-age=86400" } });
  if (c) return go(c.path);
  const { data: p } = await db.from("sticker_packs").select("stickers").eq("name", pack).maybeSingle();
  const s = (p?.stickers || []).find((x: any) => x.u === u); const pk = s && pick(s);
  if (!pk) return new Response("not found", { status: 404, headers: cors });
  const f: any = await tgApi("getFile", { file_id: pk.f });
  if (!f?.ok) return new Response("not found", { status: 404, headers: cors });
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) return new Response("not found", { status: 404, headers: cors });
  const bytes = new Uint8Array(await r.arrayBuffer());
  const path = `stk/${pack}/${u}.${pk.ext}`;
  const { error } = await db.storage.from("files").upload(path, bytes, { contentType: pk.ext === "webm" ? "video/webm" : "image/webp", upsert: true, cacheControl: "31536000" });
  if (error) return new Response("error", { status: 500, headers: cors });
  await db.from("file_cache").upsert({ tg_file: key, path, size: bytes.length, last_access: new Date().toISOString() });
  return go(path);
}

// ===== فيديو الإعلانات: بث مباشر من التلي (يدعم التقديم والتأخير) بدون ما ينكشف توكن البوت =====
const TVP = new Map<string, { path: string; at: number }>();
async function serveAnnVideo(req: Request, fid: string) {
  const bad = (s: number, m: string) => new Response(m, { status: s, headers: cors });
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(fid)) return bad(404, "not found");
  let c = TVP.get(fid);
  if (!c || Date.now() - c.at > 50 * 60e3) {
    const { data: ok } = await db.from("announcements").select("id").contains("files", [{ fid }]).limit(1);
    if (!ok?.length) return bad(404, "not found");
    const f: any = await tgApi("getFile", { file_id: fid });
    if (!f?.ok) return bad(413, "too big");
    c = { path: f.result.file_path, at: Date.now() }; TVP.set(fid, c);
  }
  const h: Record<string, string> = {}; const rg = req.headers.get("range"); if (rg) h["Range"] = rg;
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${c.path}`, { headers: h });
  if (!r.ok && r.status !== 206) { TVP.delete(fid); return bad(502, "upstream"); }
  const out: Record<string, string> = { ...cors, "Content-Type": /\.(mov|qt)$/i.test(c.path) ? "video/mp4" : (r.headers.get("content-type") || "video/mp4"),
    "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=604800", "Access-Control-Expose-Headers": "content-length, content-range, accept-ranges" };
  for (const k of ["content-length", "content-range"]) { const v = r.headers.get(k); if (v) out[k] = v; }
  if (out["Content-Type"] === "application/octet-stream") out["Content-Type"] = "video/mp4";
  return new Response(r.body, { status: r.status, headers: out });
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
    fid = full.id; mime = full.codec === "mov" ? "video/quicktime" : full.codec === "webm" ? "video/webm" : "video/mp4"; key = `tv:${full.u}`;
  }
  const go = (p: string) => new Response(null, { status: 302, headers: { ...cors, Location: db.storage.from("files").getPublicUrl(p).data.publicUrl, "Cache-Control": "public, max-age=86400" } });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", key).maybeSingle();
  if (c) { db.from("file_cache").update({ last_access: new Date().toISOString() }).eq("tg_file", key).then(() => {}); return go(c.path); }
  const f: any = await tgApi("getFile", { file_id: fid });
  if (!f?.ok) return nf(f?.description || "getFile");
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok || !r.body) return nf("download");
  const ext = thumb ? "jpg" : mime === "video/quicktime" ? "mov" : mime === "video/webm" ? "webm" : "mp4";
  const path = `tv/${key.replace(/[^A-Za-z0-9_-]/g, "_")}.${ext}`;
  // أول مرة: نبث للطالب مباشرة وبنفس الوقت نخزّن نسخة، فالمرات الجاية تشتغل من التخزين فوراً
  const [a, b] = r.body.tee();
  bgw((async () => { const bytes = new Uint8Array(await new Response(b).arrayBuffer());
    const { error } = await db.storage.from("files").upload(path, bytes, { contentType: mime, upsert: true, cacheControl: "31536000" });
    if (!error) await db.from("file_cache").upsert({ tg_file: key, path, size: bytes.length, last_access: new Date().toISOString() }); })());
  const h: Record<string, string> = { ...cors, "Content-Type": mime, "Cache-Control": "public, max-age=3600" };
  const len = r.headers.get("content-length"); if (len) h["Content-Length"] = len;
  return new Response(a, { status: 200, headers: h });
}

// ===== المحادثات الخاصة =====
// القواعد: نفس الشعبة، أو الممثلين والإدارة. أول رسالة = طلب مراسلة يقبله أو يرفضه. حظر وبلاغ. المالك يراسل أي أحد بدون قيود.
const DM_MAX_PENDING = 3;
async function dmWho(uid: number) {
  const [{ data: st }, { data: ad }] = await Promise.all([db.from("students").select("tg_id, full_name, first_name, grp").eq("tg_id", uid).maybeSingle(), db.from("admins").select("role, section").eq("tg_id", uid).maybeSingle()]);
  return { owner: ad?.role === "owner", staff: !!ad, sec: st?.grp ? SEC[st.grp] : (ad?.section ? +ad.section : 0) };
}
async function dmPeople() {
  const [{ data: st }, { data: ad }] = await Promise.all([db.from("students").select("tg_id, full_name, first_name, grp").limit(3000), db.from("admins").select("tg_id, role, section").not("tg_id", "is", null)]);
  const am = new Map((ad || []).map((a: any) => [Number(a.tg_id), a]));
  const ids = [...new Set([...(st || []).map((x: any) => Number(x.tg_id)), ...am.keys()])];
  const { data: hs } = await db.rpc("dm_hashes", { ids });
  const sm = new Map((st || []).map((x: any) => [Number(x.tg_id), x]));
  return ids.map((id) => { const s: any = sm.get(id), a: any = am.get(id);
    return { id, h: (hs as any)?.[String(id)] as string, name: s?.full_name || s?.first_name || (a?.role === "owner" ? "المالك" : "مشرف"), grp: s?.grp || null, sec: s?.grp ? SEC[s.grp] : (a?.section ? +a.section : 0), role: a?.role || null }; });
}
async function dmCan(me: any, uid: number, other: any) {
  if (me.owner) return { ok: true };
  if (Number(other.id) === uid) return { ok: false, why: "ما تگدر تراسل نفسك" };
  const [{ data: b1 }, { data: b2 }, { data: pf }] = await Promise.all([
    db.from("dm_blocks").select("tg_id").eq("tg_id", other.id).eq("blocked", uid).maybeSingle(),
    db.from("dm_blocks").select("tg_id").eq("tg_id", uid).eq("blocked", other.id).maybeSingle(),
    db.from("dm_prefs").select("allow").eq("tg_id", other.id).maybeSingle()]);
  if (b2) return { ok: false, why: "إنت حاظره، شيل الحظر أول" };
  if (b1) return { ok: false, why: "ما يستقبل رسائل منك" };
  if (other.role === "owner") return { ok: true };
  const allow = pf?.allow || "all";
  if (allow === "none" && !me.staff) return { ok: false, why: "هالشخص مسكّر الخاص" };
  if (allow === "reps" && !me.staff) return { ok: false, why: "هالشخص يستقبل خاص من الممثلين بس" };
  if (!me.staff && !other.role && me.sec && other.sec && me.sec !== other.sec) return { ok: false, why: "الخاص بين طلاب نفس الشعبة" };
  return { ok: true };
}
async function dmThreadFor(uid: number, id: number) {
  const { data: t } = await db.from("dm_threads").select("*").eq("id", id).maybeSingle();
  if (!t || (Number(t.a) !== uid && Number(t.b) !== uid)) return null;
  return t;
}
async function notifyDm(id: number) {
  const { data: m } = await db.from("dm_messages").select("id, thread, sender, body, media").eq("id", id).maybeSingle(); if (!m) return { skip: 1 };
  if (!m.body && m.media) m.body = /^sticker\./.test(m.media.name || "") ? "🎨 ملصق" : (({ image: "🖼️ صورة", video: "🎬 فيديو", audio: "🎵 ملف صوتي" } as any)[m.media.t] || "📎 " + (m.media.name || "ملف"));
  const { data: t } = await db.from("dm_threads").select("a, b, status").eq("id", m.thread).maybeSingle(); if (!t) return { skip: 2 };
  const to = Number(t.a) === Number(m.sender) ? Number(t.b) : Number(t.a);
  // الإشعار يوصل فوراً، إلا إذا هو فاتح نفس المحادثة هسه (يحچي وياك)
  const { data: vw } = await db.from("dm_reads").select("viewing_at").eq("thread", m.thread).eq("tg_id", to).maybeSingle();
  if (vw?.viewing_at && Date.now() - new Date(vw.viewing_at).getTime() < 35e3) return { skip: "viewing" };
  const [{ data: ps }, { data: st }] = await Promise.all([db.from("push_subs").select("endpoint, p256dh, auth").eq("tg_id", to), db.from("students").select("full_name, first_name").eq("tg_id", m.sender).maybeSingle()]);
  const nm = st?.full_name || st?.first_name || "واحد";
  const text = t.status === "pending" ? `✉️ طلب مراسلة من ${nm}\n${String(m.body || "").slice(0, 140)}` : `💬 ${nm} (خاص)\n${String(m.body || "").slice(0, 140)}`;
  let sent = 0; for (const p of ps || []) if (await pushTo(p, text)) sent++;
  return { sent };
}

// رفع صورة/فيديو/ملف للخاص: ينحفظ بقناة التلي مثل ملفات المحادثات ويتخدم من نفس الرابط
async function dmUpload(req: Request) {
  let form: FormData; try { form = await req.formData(); } catch { return json({ error: "الملف كبير أو الاتصال انقطع", retry: true }, 400); }
  const user = (await verifyTelegram(String(form.get("initData") || ""))) || (await verifyWebToken(String(form.get("webToken") || "")));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);
  const uid = Number(user.id), t = await dmThreadFor(uid, +(form.get("thread") || 0));
  if (!t) return json({ error: "المحادثة مو موجودة" }, 404);
  const me = await dmWho(uid);
  if (!me.owner && t.status !== "open") return json({ error: "الصور والملفات بعد ما ينقبل طلب المراسلة" }, 403);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return json({ error: "ماكو ملف" }, 400);
  if (file.size > 20 * 1024 * 1024) return json({ error: "الحد الأقصى للملف 20MB" }, 400);
  const { count } = await db.from("chat_media").select("k", { count: "exact", head: true }).eq("tg_id", uid).gte("created_at", new Date(Date.now() - 3600e3).toISOString());
  if (!me.owner && (count || 0) >= 30) return json({ error: "وصلت حد الملفات لهالساعة، جرّب بعدين" }, 429);
  const type = String(file.type || "").toLowerCase();
  const fname = String(file.name || "file").replace(/[\\/\u0000-\u001f<>"]/g, "_").slice(-120) || "file";
  const ext = (fname.includes(".") ? fname.split(".").pop()! : "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6);
  const kind = type.startsWith("image/") && !/svg/.test(type) ? "image" : type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "audio" : "file";
  const { data: chs } = await db.from("settings").select("key, value").in("key", ["chat_channel", "files_channel"]);
  const ch = String((chs || []).find((x: any) => x.key === "chat_channel")?.value || (chs || []).find((x: any) => x.key === "files_channel")?.value || "").trim();
  if (!ch) return json({ error: "قناة التخزين مو مضبوطة" }, 400);
  const fd = new FormData(); fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
  fd.append("document", file, kind === "file" || kind === "audio" ? fname : `dm.${ext || (kind === "image" ? "jpg" : "mp4")}`);
  fd.append("caption", "🔒 ملف محادثة خاصة"); fd.append("disable_notification", "true");
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  if (!r?.ok) return json({ error: "فشل الرفع: " + (r?.description || "خطأ بالاتصال"), retry: true }, 502);
  const m = r.result, fid = m.document?.file_id || m.video?.file_id || m.audio?.file_id || m.animation?.file_id || (m.photo && m.photo[m.photo.length - 1]?.file_id);
  if (!fid) return json({ error: "فشل الرفع", retry: true }, 502);
  const k = Array.from(crypto.getRandomValues(new Uint8Array(12))).map((x) => x.toString(16).padStart(2, "0")).join("");
  const { error } = await db.from("chat_media").insert({ k, tg_file: fid, tg_id: uid, kind, ext: ext || null, size: file.size, ch, ch_msg: m.message_id || null, name: fname, mime: type || null });
  if (error) return json({ error: "فشل حفظ الملف", retry: true }, 500);
  return json({ ok: true, k, kind, ext, name: fname, size: file.size });
}
const dmMsg = (m: any, uid: number) => ({ id: m.id, mine: Number(m.sender) === uid, body: m.deleted ? "" : m.body, deleted: m.deleted, created_at: m.created_at,
  media: m.deleted ? null : m.media, reply_to: m.reply_to, edited: m.edited, reacts: m.reacts || {} });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") { const sp = new URL(req.url).searchParams, av = sp.get("avm"), tv = sp.get("tv");
    if (sp.has("tvs")) return serveTv(req);
    if (sp.get("avd")) return serveAvatarDm(String(sp.get("avd")));
    return tv ? serveAnnVideo(req, tv) : av ? serveAvatar(+av || 0) : serveSticker(req); }
  if ((req.headers.get("content-type") || "").includes("multipart/form-data")) return dmUpload(req);
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const A = String(body.action || ""), P = body.payload || {};

  // من قاعدة البيانات (رسالة جديدة) بالرمز السري
  if (A === "notify") {
    const { data: secs } = await db.from("settings").select("value").in("key", ["sync_secret", "s2_secret"]); const sec = { value: (secs || []).map((x: any) => x.value).find((v: string) => !!v && v === body.secret) || "" };
    if (!sec?.value || body.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    if (body.dm) { try { return json({ ok: true, ...(await notifyDm(+body.id || 0)) }); } catch (e: any) { return json({ error: String(e?.message || e) }, 500); } }
    try { return json({ ok: true, ...(body.react ? await notifyReact(+body.id || 0, +body.who || 0, String(body.emoji || "👍").slice(0, 8)) : (bgw(new Promise((r) => setTimeout(r, 4000)).then(() => notifyDefault(+body.id || 0))), { queued: true })) }); } catch (e: any) { return json({ error: String(e?.message || e) }, 500); }
  }

  if (A === "tv_probe") { // فحص من قاعدة البيانات بالرمز السري
    const { data: secs } = await db.from("settings").select("value").in("key", ["sync_secret", "s2_secret"]); const sec = { value: (secs || []).map((x: any) => x.value).find((v: string) => !!v && v === body.secret) || "" };
    if (!sec?.value || body.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    const src = tvSrc(body.src); if (!src) return json({ error: "bad src" }, 400);
    const meta: any = await tvMeta(src, !body.cached);
    const meta2 = body.recheck ? await tvRecheck(src, { ...meta, rq_at: 0 }) : meta;
    return json({ meta: { ...meta2, vars: (meta2.vars || []).map((x: any) => ({ h: x.h, size: x.size, codec: x.codec, orig: x.orig, rs: x.rs, mime: x.mime })), thumb: !!meta2.thumb }, list: meta2.ok ? tvList(meta2).map(({ u, ...x }) => x) : [] });
  }

  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);
  const uid = Number(user.id);

  switch (A) {
    // ===== الخاص =====
    case "dm_home": {
      const me = await dmWho(uid);
      const [{ data: th }, { data: rt }, { data: pf }, { data: bl }] = await Promise.all([
        db.from("dm_threads").select("*").or(`a.eq.${uid},b.eq.${uid}`).order("last_at", { ascending: false }).limit(200),
        db.rpc("dm_me", { uid }), db.from("dm_prefs").select("allow").eq("tg_id", uid).maybeSingle(), db.from("dm_blocks").select("blocked").eq("tg_id", uid)]);
      const T = th || [], tids = T.map((t: any) => t.id);
      const PP = await dmPeople(), pm = new Map(PP.map((x) => [x.id, x]));
      const [{ data: rd }, { data: last }] = await Promise.all([
        tids.length ? db.from("dm_reads").select("thread, last_id").eq("tg_id", uid).in("thread", tids) : Promise.resolve({ data: [] } as any),
        tids.length ? db.from("dm_messages").select("thread, id, sender").in("thread", tids).order("id", { ascending: false }).limit(800) : Promise.resolve({ data: [] } as any)]);
      const rm = new Map((rd || []).map((x: any) => [x.thread, x.last_id]));
      const unread: Record<string, number> = {}; for (const m of last || []) if (Number(m.sender) !== uid && m.id > (rm.get(m.thread) || 0)) unread[m.thread] = (unread[m.thread] || 0) + 1;
      const vis = PP.filter((x) => x.id !== uid && (me.owner || me.staff || x.role || !me.sec || !x.sec || x.sec === me.sec));
      return json({ ok: true, rt2: RT2, me: (rt as any)?.me, topic: (rt as any)?.topic, owner: me.owner, allow: pf?.allow || "all",
        threads: T.map((t: any) => { const o: any = pm.get(Number(t.a) === uid ? Number(t.b) : Number(t.a)) || {};
          return { id: t.id, status: t.status, mine_req: Number(t.requested_by) === uid, last_at: t.last_at, last: t.last_body, unread: unread[t.id] || 0, who: { h: o.h, name: o.name || "حساب محذوف", grp: o.grp, role: o.role } }; }),
        people: vis.map((x) => ({ h: x.h, name: x.name, grp: x.grp, role: x.role })).sort((a, b) => String(a.name).localeCompare(String(b.name), "ar")),
        blocked: (bl || []).map((b: any) => { const o: any = pm.get(Number(b.blocked)) || {}; return { h: o.h, name: o.name || "—" }; }) });
    }
    case "who_msg": { // الضغط على صورة واحد بالمحادثة: نرجّع شلون نگدر نراسله (بدون رقم حسابه)
      const { data: mm } = await db.from("chat_messages").select("tg_id, name").eq("id", +P.id || 0).maybeSingle();
      if (!mm) return json({ error: "الرسالة مو موجودة" }, 404);
      const oid = Number(mm.tg_id);
      if (oid === uid) return json({ ok: true, self: true });
      const [me, PP, { data: st }, { data: ad }, { data: au }] = await Promise.all([dmWho(uid), dmPeople(),
        db.from("students").select("username").eq("tg_id", oid).maybeSingle(), db.from("admins").select("username").eq("tg_id", oid).maybeSingle(),
        db.from("app_users").select("username").eq("tg_id", oid).maybeSingle()]);
      const o: any = PP.find((x) => x.id === oid);
      const un = String(st?.username || ad?.username || au?.username || "").replace(/^@/, "").trim();
      const can = o ? await dmCan(me, uid, o) : { ok: false, why: "ما يگدر يستقبل رسائل" };
      const { data: ex } = o ? await db.from("dm_threads").select("id").eq("a", Math.min(uid, oid)).eq("b", Math.max(uid, oid)).maybeSingle() : { data: null } as any;
      return json({ ok: true, name: o?.name || mm.name, grp: o?.grp || null, role: o?.role || null, h: o?.h || null,
        tg: /^[A-Za-z0-9_]{4,32}$/.test(un) ? un : null, dm: !!(ex || can.ok), why: ex || can.ok ? null : (can as any).why || null });
    }
    case "dm_open": {
      const me = await dmWho(uid), PP = await dmPeople(), o = PP.find((x) => x.h === String(P.to || ""));
      if (!o) return json({ error: "ما لگينا الشخص" }, 404);
      const a = Math.min(uid, o.id), b = Math.max(uid, o.id);
      const { data: ex } = await db.from("dm_threads").select("*").eq("a", a).eq("b", b).maybeSingle();
      if (ex) return json({ ok: true, thread: ex.id, status: ex.status });
      const can = await dmCan(me, uid, o); if (!can.ok) return json({ error: can.why }, 403);
      const { data: t, error } = await db.from("dm_threads").insert({ a, b, requested_by: uid, status: me.owner || me.staff || o.role === "owner" ? "open" : "pending" }).select().single();
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, thread: t.id, status: t.status });
    }
    case "dm_fetch": {
      const t = await dmThreadFor(uid, +P.thread || 0); if (!t) return json({ error: "المحادثة مو موجودة" }, 404);
      let q = db.from("dm_messages").select("id, sender, body, created_at, deleted, media, reply_to, edited, reacts").eq("thread", t.id).order("id", { ascending: false }).limit(60);
      if (P.after) q = q.gt("id", +P.after); if (P.before) q = q.lt("id", +P.before);
      const { data: ms } = await q; const L = (ms || []).reverse();
      const other = Number(t.a) === uid ? Number(t.b) : Number(t.a);
      const top = L.length ? L[L.length - 1].id : 0;
      if (top && !P.before) await db.from("dm_reads").upsert({ thread: t.id, tg_id: uid, last_id: top });
      const [{ data: rr0 }, { data: oad }] = await Promise.all([db.from("dm_reads").select("last_id").eq("thread", t.id).eq("tg_id", other).maybeSingle(), db.from("admins").select("role").eq("tg_id", other).maybeSingle()]);
      const rr = oad?.role === "owner" ? null : rr0; // المالك يقرا بدون ما يبين
      return json({ ok: true, status: t.status, mine_req: Number(t.requested_by) === uid, read: rr?.last_id || 0,
        msgs: L.map((m: any) => dmMsg(m, uid)) });
    }
    case "dm_seen": {
      const t = await dmThreadFor(uid, +P.thread || 0); if (!t) return json({ error: "no" }, 404);
      const row: any = { thread: t.id, tg_id: uid, viewing_at: P.off ? null : new Date().toISOString() };
      if (P.id) row.last_id = +P.id; else { const { data: cur } = await db.from("dm_reads").select("last_id").eq("thread", t.id).eq("tg_id", uid).maybeSingle(); row.last_id = cur?.last_id || 0; }
      await db.from("dm_reads").upsert(row); return json({ ok: true });
    }
    case "dm_send": {
      const t = await dmThreadFor(uid, +P.thread || 0); if (!t) return json({ error: "المحادثة مو موجودة" }, 404);
      const body2 = String(P.body || "").trim().slice(0, 4000);
      let media: any = null;
      if (P.media && P.media.k) { const { data: cm } = await db.from("chat_media").select("k, kind, name, size, tg_id").eq("k", String(P.media.k)).maybeSingle();
        if (!cm || Number(cm.tg_id) !== uid) return json({ error: "الملف مو موجود" }, 400);
        media = { k: cm.k, t: cm.kind, name: cm.name, size: cm.size, w: +P.media.w || undefined, h: +P.media.h || undefined, d: +P.media.d || undefined }; }
      if (!body2 && !media) return json({ error: "الرسالة فاضية" }, 400);
      const me = await dmWho(uid), other = Number(t.a) === uid ? Number(t.b) : Number(t.a);
      if (!me.owner) {
        const { data: bl } = await db.from("dm_blocks").select("tg_id").eq("tg_id", other).eq("blocked", uid).maybeSingle(); if (bl) return json({ error: "ما يستقبل رسائل منك" }, 403);
        if (t.status === "declined") return json({ error: "انرفض طلب المراسلة" }, 403);
        if (t.status === "pending") { if (Number(t.requested_by) !== uid) return json({ error: "اقبل الطلب أول حتى ترد" }, 403);
          const { count } = await db.from("dm_messages").select("id", { count: "exact", head: true }).eq("thread", t.id).eq("sender", uid);
          if ((count || 0) >= DM_MAX_PENDING) return json({ error: "انتظر لحد ما يقبل طلبك" }, 429);
          if (media && !/^sticker\./.test(media.name || "")) return json({ error: "الصور والملفات بعد ما ينقبل طلب المراسلة" }, 403); }
      }
      const { data: m, error } = await db.from("dm_messages").insert({ thread: t.id, sender: uid, body: body2 || null, media, reply_to: +P.reply_to || null }).select("id, created_at").single();
      if (error) return json({ error: error.message }, 500);
      await Promise.all([db.from("dm_threads").update({ last_at: m.created_at, last_body: (body2 || (media ? (/^sticker\./.test(media.name || "") ? "🎨 ملصق" : media.t === "image" ? "🖼️ صورة" : media.t === "video" ? "🎬 فيديو" : "📎 " + media.name) : "")).slice(0, 120), ...(me.owner && t.status !== "open" ? { status: "open" } : {}) }).eq("id", t.id), db.from("dm_reads").upsert({ thread: t.id, tg_id: uid, last_id: m.id })]);
      return json({ ok: true, id: m.id, created_at: m.created_at });
    }
    case "dm_answer": {
      const t = await dmThreadFor(uid, +P.thread || 0); if (!t) return json({ error: "المحادثة مو موجودة" }, 404);
      if (Number(t.requested_by) === uid) return json({ error: "الطرف الثاني هو اللي يقبل" }, 400);
      await db.from("dm_threads").update({ status: P.accept ? "open" : "declined" }).eq("id", t.id);
      return json({ ok: true, status: P.accept ? "open" : "declined" });
    }
    case "dm_del": {
      const { data: m } = await db.from("dm_messages").select("id, sender").eq("id", +P.id || 0).maybeSingle();
      if (!m || Number(m.sender) !== uid) return json({ error: "مو رسالتك" }, 403);
      await db.from("dm_messages").update({ deleted: true, body: null }).eq("id", m.id); return json({ ok: true });
    }
    case "dm_edit": {
      const { data: m } = await db.from("dm_messages").select("id, sender, deleted, media").eq("id", +P.id || 0).maybeSingle();
      if (!m || Number(m.sender) !== uid || m.deleted) return json({ error: "مو رسالتك" }, 403);
      const b = String(P.body || "").trim().slice(0, 4000); if (!b && !m.media) return json({ error: "الرسالة فاضية" }, 400);
      await db.from("dm_messages").update({ body: b || null, edited: true }).eq("id", m.id); return json({ ok: true });
    }
    case "dm_react": {
      const { data: m } = await db.from("dm_messages").select("id, thread, reacts, deleted").eq("id", +P.id || 0).maybeSingle();
      if (!m || m.deleted || !(await dmThreadFor(uid, m.thread))) return json({ error: "الرسالة مو موجودة" }, 404);
      const e = String(P.emoji || "").slice(0, 8); if (!e) return json({ error: "no" }, 400);
      const { data: rt } = await db.rpc("dm_me", { uid }); const h = String((rt as any)?.me || ""); if (!h) return json({ error: "no" }, 500);
      const R: Record<string, string[]> = {}; let had = false;
      for (const [k, v] of Object.entries(m.reacts || {})) { const L = (v as string[]).filter((x) => x !== h); if (k === e && L.length !== (v as string[]).length) had = true; if (L.length) R[k] = L; }
      if (!had) (R[e] = R[e] || []).push(h); // تفاعل واحد لكل شخص، والضغط مرة ثانية يشيله
      await db.from("dm_messages").update({ reacts: R }).eq("id", m.id); return json({ ok: true, reacts: R });
    }
    case "dm_block": {
      const PP = await dmPeople(), o = PP.find((x) => x.h === String(P.h || "")); if (!o) return json({ error: "ما لگينا الشخص" }, 404);
      if (o.role === "owner") return json({ error: "ما يصير" }, 400);
      if (P.on) await db.from("dm_blocks").upsert({ tg_id: uid, blocked: o.id }); else await db.from("dm_blocks").delete().eq("tg_id", uid).eq("blocked", o.id);
      return json({ ok: true });
    }
    case "dm_prefs": {
      const allow = ["all", "reps", "none"].includes(P.allow) ? P.allow : "all";
      await db.from("dm_prefs").upsert({ tg_id: uid, allow, updated_at: new Date().toISOString() }); return json({ ok: true, allow });
    }
    case "dm_report": {
      const { data: m } = await db.from("dm_messages").select("id, thread, sender, body").eq("id", +P.id || 0).maybeSingle(); if (!m) return json({ error: "الرسالة مو موجودة" }, 404);
      const t = await dmThreadFor(uid, m.thread); if (!t || Number(m.sender) === uid) return json({ error: "ما يصير" }, 403);
      await db.from("dm_reports").insert({ thread: m.thread, msg_id: m.id, reporter: uid, reason: String(P.reason || "").slice(0, 80), body: m.body });
      const [{ data: s1 }, { data: s2 }, { data: ads }] = await Promise.all([db.from("students").select("full_name, grp").eq("tg_id", m.sender).maybeSingle(), db.from("students").select("full_name").eq("tg_id", uid).maybeSingle(), db.from("admins").select("tg_id, role, section").in("role", ["owner", "rep"]).not("tg_id", "is", null)]);
      const sec = s1?.grp ? SEC[s1.grp] : 0;
      const to = (ads || []).filter((a: any) => a.role === "owner" || (sec && +a.section === sec)).map((a: any) => a.tg_id);
      const text = `🚩 بلاغ على رسالة خاصة\nمن: ${s1?.full_name || "—"}${s1?.grp ? ` (مجموعة ${s1.grp})` : ""}\nالمبلِّغ: ${s2?.full_name || "—"}\nالسبب: ${P.reason || "—"}\n\n«${String(m.body || "").slice(0, 600)}»`;
      for (const t2 of to) await tgApi("sendMessage", { chat_id: t2, text });
      return json({ ok: true });
    }
    // جودات فيديو (إعلان أو محادثة)
    case "tv": {
      const src = tvSrc(P.src); if (!src) return json({ error: "رابط الفيديو مو مفهوم" }, 400);
      const meta: any = await tvMeta(src, !!P.fresh);
      if (!meta?.ok) return json({ ok: true, playable: false, why: meta?.why || "" });
      return json({ ok: true, playable: tvList(meta).length > 0, dur: meta.dur, w: meta.w, h: meta.h, thumb: !!meta.thumb, list: tvList(meta).map(({ u, ...x }) => x),
        big: (meta.vars || []).filter((x: any) => x.size > TG_MAX).map((x: any) => ({ h: x.h, size: x.size })) });
    }
    // قنوات البث الفوري للمحادثات اللي يگدر يدخلها
    case "rt": {
      const want = (Array.isArray(P.rooms) ? P.rooms : []).map(String).filter((r: string) => /^(sec:[123]|s:[0-9a-f-]{36})$/i.test(r)).slice(0, 40);
      const [{ data: st }, { data: ad }, { data: mem }] = await Promise.all([
        db.from("students").select("grp").eq("tg_id", uid).maybeSingle(), db.from("admins").select("role, section").eq("tg_id", uid).maybeSingle(),
        db.from("chat_members").select("room").eq("tg_id", uid)]);
      const mine = new Set((mem || []).map((x: any) => x.room));
      const ok = want.filter((r: string) => { const s = r.match(/^sec:([123])$/); if (!s) return true; const n = +s[1];
        if (["head", "coord", "doctor"].includes(ad?.role || "")) return false;
        return ad?.role === "owner" || (ad?.role === "rep" && +ad.section === n) || (!!st?.grp && SEC[st.grp] === n) || mine.has(r); });
      const { data, error } = await db.rpc("cx_topics", { rooms: ok, uid });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, ...data, rt2: RT2 });
    }
    // الجهاز استلم قائمة المحادثات (آخر رسالة بكل وحدة) ← وصلت لجهازه
    case "got": {
      const pings = P.pings && typeof P.pings === "object" ? Object.entries(P.pings).slice(0, 60) : [];
      const rooms = pings.map(([r]) => r).filter((r) => /^(sec:[123]|s:[0-9a-f-]{36})$/i.test(r));
      if (!rooms.length) return json({ ok: true });
      const [{ data: cur }, { data: real }] = await Promise.all([db.from("chat_deliv").select("room, last_id").eq("tg_id", uid).in("room", rooms), db.from("chat_ping").select("room, last_id").in("room", rooms)]);
      const have = new Map((cur || []).map((x: any) => [x.room, x.last_id])), top = new Map((real || []).map((x: any) => [x.room, x.last_id]));
      const up: any[] = [];
      for (const [r, v] of pings) { if (!rooms.includes(r)) continue; const id = Math.min(+(v as any) || 0, top.get(r) || 0); if (id > (have.get(r) || 0)) up.push({ tg_id: uid, room: r, last_id: id, updated_at: new Date().toISOString() }); }
      if (up.length) await db.from("chat_deliv").upsert(up);
      return json({ ok: true, n: up.length });
    }
    // علامات رسائلي: أعلى رسالة وصلت لجهاز غيري، وأعلى رسالة شافها غيري
    case "rcpt": {
      const room = String(P.room || "");
      if (!(await canRoom(uid, room))) return json({ error: "ما عندك صلاحية" }, 403);
      if (P.upto) await markDeliv(uid, room, +P.upto || 0);
      const [{ data: r }, { data: d }] = await Promise.all([
        db.from("chat_reads").select("last_id").eq("room", room).neq("tg_id", uid).order("last_id", { ascending: false }).limit(1).maybeSingle(),
        db.from("chat_deliv").select("last_id").eq("room", room).neq("tg_id", uid).order("last_id", { ascending: false }).limit(1).maybeSingle()]);
      const read = r?.last_id || 0;
      return json({ ok: true, read, deliv: Math.max(read, d?.last_id || 0) });
    }
    // منو شاف رسالتي (ومنو وصلته بس ما فتحها)
    case "seen_by": {
      const { data: m } = await db.from("chat_messages").select("id, room, tg_id").eq("id", +P.id || 0).maybeSingle();
      if (!m) return json({ error: "الرسالة مو موجودة" }, 404);
      const { data: ad } = await db.from("admins").select("role").eq("tg_id", uid).maybeSingle();
      if (m.tg_id !== uid && (!ad || ["head", "coord", "doctor"].includes(ad.role) || !(await canRoom(uid, m.room)))) return json({ error: "تگدر تشوف هذا لرسائلك بس" }, 403);
      const [{ data: rs }, { data: ds }] = await Promise.all([
        db.from("chat_reads").select("tg_id, updated_at").eq("room", m.room).gte("last_id", m.id).neq("tg_id", m.tg_id).limit(500),
        db.from("chat_deliv").select("tg_id, updated_at").eq("room", m.room).gte("last_id", m.id).neq("tg_id", m.tg_id).limit(500)]);
      // المالك مخفي: ما يطلع بـ «منو شاف» ولا «وصلته» عند أي أحد
      const { data: own } = await db.from("admins").select("tg_id").eq("role", "owner"); const hide = new Set((own || []).map((x: any) => Number(x.tg_id)).filter((x: number) => x !== uid));
      const rs2 = (rs || []).filter((x: any) => !hide.has(Number(x.tg_id))), ds2 = (ds || []).filter((x: any) => !hide.has(Number(x.tg_id)));
      const seen = new Set(rs2.map((x: any) => x.tg_id)), dl = ds2.filter((x: any) => !seen.has(x.tg_id));
      const ids = [...seen, ...dl.map((x: any) => x.tg_id)];
      const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, first_name, grp").in("tg_id", ids) : { data: [] as any[] };
      const nm = new Map((st || []).map((x: any) => [x.tg_id, x]));
      const row = (x: any) => { const s = nm.get(x.tg_id); return { name: s?.full_name || s?.first_name || "عضو", grp: s?.grp || null, at: x.updated_at }; };
      return json({ ok: true, seen: (rs || []).map(row).sort((a: any, b: any) => (a.at < b.at ? 1 : -1)), delivered: dl.map(row) });
    }

    case "stickers": {
      const { data: mine } = await db.from("user_stickers").select("pack, added_at").eq("tg_id", uid).order("added_at");
      const names = (mine || []).map((x: any) => x.pack);
      const { data: packs } = names.length ? await db.from("sticker_packs").select("name, title, stickers").in("name", names) : { data: [] as any[] };
      const by = new Map((packs || []).map((p: any) => [p.name, p]));
      return json({ ok: true, packs: names.map((n) => by.get(n)).filter(Boolean).map((p: any) => ({ name: p.name, title: p.title,
        stickers: (p.stickers || []).filter((s: any) => pick(s)).map((s: any) => ({ u: s.u, e: s.e, v: s.fmt === "webm" })) })) });
    }
    case "sticker_add": try {
      const name = packName(P.link);
      console.log("sticker_add", uid, String(P.link || "").slice(0, 120), name);
      if (!name) return json({ error: "الصق رابط حزمة الملصقات من التلي (مثل t.me/addstickers/...)" }, 400);
      const { count } = await db.from("user_stickers").select("pack", { count: "exact", head: true }).eq("tg_id", uid);
      if ((count || 0) >= STK_LIMIT) return json({ error: `عندك ${STK_LIMIT} حزمة، شيل وحدة أول` }, 400);
      const { data: have } = await db.from("sticker_packs").select("name, title, updated_at").ilike("name", name).maybeSingle();
      const p = have && Date.now() - new Date(have.updated_at).getTime() < 7 * 864e5 ? have : await fetchPack(have?.name || name);
      if (!p) return json({ error: "ما لگينا هالحزمة بالتلي، تأكد من الرابط" }, 404);
      const { error: ue } = await db.from("user_stickers").upsert({ tg_id: uid, pack: p.name }, { onConflict: "tg_id,pack", ignoreDuplicates: true });
      if (ue) { console.log("user_stickers", ue.message); return json({ error: "ما انحفظت: " + ue.message }, 500); }
      return json({ ok: true, name: p.name, title: p.title });
    } catch (e: any) { console.log("sticker_add err", String(e?.message || e)); return json({ error: String(e?.message || e) }, 500); }
    // ملصق وصلك بالمحادثة وعجبك: نعرض حزمته وتگدر تضيفها
    case "sticker_info": {
      const { data: cm } = await db.from("chat_media").select("pack").eq("k", String(P.k || "")).maybeSingle();
      if (!cm?.pack) return json({ error: "ما نعرف حزمة هالملصق" }, 404);
      const { data: p } = await db.from("sticker_packs").select("name, title, stickers").eq("name", cm.pack).maybeSingle();
      if (!p) return json({ error: "الحزمة انحذفت" }, 404);
      const { data: own } = await db.from("user_stickers").select("pack").eq("tg_id", uid).eq("pack", p.name).maybeSingle();
      return json({ ok: true, name: p.name, title: p.title, have: !!own, stickers: (p.stickers || []).filter((s: any) => pick(s)).map((s: any) => ({ u: s.u, e: s.e, v: s.fmt === "webm" })) });
    }
    // يصنع ملصق من صورة الطالب: ينحط بحزمة تيليكرام حقيقية باسمه (تشتغل بالتطبيق وبالتلي)
    case "sticker_make": try {
      let owner = uid;
      if (owner < 0) { const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", uid).maybeSingle(); owner = Number(lk?.tg_id || 0); }
      if (!(owner > 0)) return json({ error: "صناعة الملصقات تحتاج حسابك بالتلي مربوط. افتح البوصلة من البوت مرة وحدة وبعدين جرّب" }, 400);
      const raw = String(P.img || "").replace(/^data:image\/(png|webp);base64,/, "");
      if (!raw || raw.length > 700000) return json({ error: "الصورة كبيرة، صغّرها شوية" }, 400);
      const bin = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
      const isPng = bin[0] === 0x89 && bin[1] === 0x50, isWebp = bin[8] === 0x57 && bin[9] === 0x45;
      if (!isPng && !isWebp) return json({ error: "صيغة الصورة مو مدعومة" }, 400);
      const emoji = (String(P.emoji || "😀").match(/\p{Extended_Pictographic}/u) || ["😀"])[0];
      const BOTU = "IT_AI_AB_bot", name = `u${owner}_by_${BOTU}`;
      const fd = new FormData(); fd.append("user_id", String(owner)); fd.append("sticker_format", "static");
      fd.append("sticker", new Blob([bin], { type: isPng ? "image/png" : "image/webp" }), isPng ? "s.png" : "s.webp");
      const up: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/uploadStickerFile`, { method: "POST", body: fd }).then((r) => r.json()).catch(() => null);
      if (!up?.ok) { const d = String(up?.description || "");
        return json({ error: /PEER_ID_INVALID|chat not found|user not found|bot was blocked/i.test(d) ? "افتح بوت البوصلة بالتلي واضغط Start مرة وحدة، وبعدين اصنع الملصق" : "ما گدرنا نرفع الملصق: " + d.slice(0, 120) }, 400); }
      const st = { sticker: up.result.file_id, format: "static", emoji_list: [emoji] };
      const have: any = await tgApi("getStickerSet", { name });
      let r: any;
      if (have?.ok) {
        if ((have.result.stickers || []).length >= 120) return json({ error: "حزمتك وصلت 120 ملصق، احذف شي من التلي أول" }, 400);
        r = await tgApi("addStickerToSet", { user_id: owner, name, sticker: st });
      } else {
        const { data: me } = await db.from("students").select("full_name, first_name").eq("tg_id", uid).maybeSingle();
        const nm = String(me?.full_name || me?.first_name || "طالب").split(" ").slice(0, 2).join(" ");
        r = await tgApi("createNewStickerSet", { user_id: owner, name, title: `ملصقات ${nm} • البوصلة`.slice(0, 64), stickers: [st] });
      }
      if (!r?.ok) return json({ error: "ما انضاف الملصق: " + String(r?.description || "").slice(0, 120) }, 400);
      await new Promise((x) => setTimeout(x, 700));
      const p = await fetchPack(name); if (!p) return json({ error: "انصنع الملصق بس ما گدرنا نجيبه، حدّث الملصقات" }, 500);
      await db.from("user_stickers").upsert({ tg_id: uid, pack: p.name }, { onConflict: "tg_id,pack", ignoreDuplicates: true });
      const last = (p.stickers || []).slice(-1)[0];
      return json({ ok: true, name: p.name, title: p.title, u: last?.u || null, link: "https://t.me/addstickers/" + p.name });
    } catch (e: any) { return json({ error: String(e?.message || e) }, 500); }
    case "sticker_remove": {
      await db.from("user_stickers").delete().eq("tg_id", uid).eq("pack", String(P.pack || ""));
      return json({ ok: true });
    }
    // يجهّز الملصق كملف محادثة، والتطبيق يرسله بالطريقة العادية
    case "sticker_use": {
      const { data: own } = await db.from("user_stickers").select("pack").eq("tg_id", uid).eq("pack", String(P.pack || "")).maybeSingle();
      if (!own) return json({ error: "أضف الحزمة أول" }, 403);
      const { data: p } = await db.from("sticker_packs").select("stickers").eq("name", own.pack).maybeSingle();
      const s = (p?.stickers || []).find((x: any) => x.u === String(P.u || "")); const pk = s && pick(s);
      if (!pk) return json({ error: "الملصق مو موجود" }, 404);
      const k = Array.from(crypto.getRandomValues(new Uint8Array(12))).map((x) => x.toString(16).padStart(2, "0")).join("");
      const { error } = await db.from("chat_media").insert({ k, tg_file: pk.f, tg_id: uid, kind: pk.kind, ext: pk.ext, size: 0, name: "sticker." + pk.ext, mime: pk.ext === "webm" ? "video/webm" : "image/webp", pack: own.pack });
      if (error) return json({ error: "ما گدرنا نجهّز الملصق" }, 500);
      return json({ ok: true, k, ext: pk.ext, kind: pk.kind });
    }
  }
  return json({ error: "unknown action" }, 400);
});
