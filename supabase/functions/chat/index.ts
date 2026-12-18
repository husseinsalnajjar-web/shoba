// Supabase Edge Function: chat — المحادثات الكاملة (رسائل، مواضيع، ملفات، بحث، إشراف، إشعارات، تصويت)
// كل شي ببيانات المشروع نفسه؛ الملفات تنحفظ بقناة التلي الخاصة وتنخدم من الكاش.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-length, content-type",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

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
const APP_LINK = "https://husseinsalnajjar-web.github.io/shoba/";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_LINK }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const bg = (p: Promise<unknown>) => { const j = p.catch((e) => console.error(e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };

// ===== التحقق من المستخدم (نفس طريقة api) =====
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
    return { id: d.id, username: d.u || undefined, first_name: d.f || undefined, last_name: d.l || undefined };
  } catch { return null; }
}

// ===== أدوات =====
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
async function setting(k: string) { const { data } = await db.from("settings").select("value").eq("key", k).maybeSingle(); return data?.value as string | undefined; }
async function pushTo(sub: any, text: string) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "ملخصات الشعبة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}
async function deliver(ids: number[], text: (id: number) => string) {
  if (!ids.length) return;
  // إشعارات المحادثة (رد، ذكر، إعلان...) على الموبايل بس — ما توصل رسالة من البوت
  const { data: ps } = await db.from("push_subs").select("endpoint, p256dh, auth, tg_id").in("tg_id", ids);
  for (const id of ids) {
    const t = text(id);
    for (const p of (ps || []).filter((x: any) => String(x.tg_id) === String(id))) await pushTo(p, t);
  }
}
const CACHE_LIMIT = 900 * 1024 * 1024;
const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", aac: "audio/aac", opus: "audio/ogg", txt: "text/plain; charset=utf-8", zip: "application/zip", rar: "application/vnd.rar",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
async function cachePut(tgFile: string, bytes: Uint8Array, ext: string) {
  const { data: u } = await db.rpc("storage_usage");
  let total = Number((u as any)?.total || 0);
  if (total + bytes.length > CACHE_LIMIT) {
    const { data: old } = await db.from("file_cache").select("tg_file, path, size").order("last_access").limit(200);
    for (const o of old || []) {
      if (total + bytes.length <= CACHE_LIMIT) break;
      await db.storage.from("files").remove([o.path]); await db.from("file_cache").delete().eq("tg_file", o.tg_file);
      total -= Number(o.size) || 0;
    }
  }
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(tgFile)))).slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");
  const path = `cache/${h}${ext ? "." + ext : ""}`;
  const { error } = await db.storage.from("files").upload(path, bytes, { contentType: MIME[ext] || "application/octet-stream", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  await db.from("file_cache").upsert({ tg_file: tgFile, path, size: bytes.length, last_access: new Date().toISOString() });
  return db.storage.from("files").getPublicUrl(path).data.publicUrl;
}
const rnd = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((x) => x.toString(16).padStart(2, "0")).join("");

// ===== الغرف والأدوار =====
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const SECG: Record<number, string[]> = { 1: ["A", "B"], 2: ["C", "D"], 3: ["E", "F"] };
const TOPICS = [{ slug: "", name: "عام", icon: "messages" }, { slug: "q", name: "أسئلة", icon: "help" }, { slug: "lec", name: "محاضرات", icon: "presentation" },
  { slug: "hw", name: "واجبات", icon: "clipboard-text" }, { slug: "ex", name: "امتحانات", icon: "calendar-due" }];
const EMOJI = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "👏", "✅", "🎉", "💯", "🤔"];
const MSG_COLS = "id, room, tg_id, name, grp, body, media, reply_to, is_admin, role, created_at, topic, edited_at, fwd, link, kind, mentions, ref, clr";
const active = (b: any) => b && (!b.until || new Date(b.until) > new Date());
async function roomName(room: string) {
  const s = room.match(/^sec:(\d)$/); if (s) return "شعبة " + s[1];
  const j = room.match(/^s:(.+)$/); if (j) { const { data } = await db.from("subjects").select("name").eq("id", j[1]).maybeSingle(); return data?.name || "مادة"; }
  return "محادثة";
}
async function context(user: any) {
  const [{ data: st }, { data: ad }, { data: gm }, { data: mods }, { data: guest }, { data: bans }] = await Promise.all([
    db.from("students").select("grp, full_name, clr").eq("tg_id", user.id).maybeSingle(),
    db.from("admins").select("role, section").eq("tg_id", user.id).maybeSingle(),
    db.from("chat_mutes").select("until").eq("tg_id", user.id).maybeSingle(),
    db.from("chat_mods").select("room").eq("tg_id", user.id),
    db.from("chat_members").select("room").eq("tg_id", user.id),
    db.from("chat_bans").select("room, kind, until").eq("tg_id", user.id),
  ]);
  const sec = st?.grp ? SEC[st.grp] : null;
  const owner = ad?.role === "owner";
  const mySec = ad?.role === "rep" && ad.section ? +ad.section : sec;
  const secs: number[] = owner ? [1, 2, 3] : mySec ? [mySec] : [];
  const modRooms = new Set((mods || []).map((x: any) => x.room));
  const guestRooms = new Set((guest || []).map((x: any) => x.room));
  const banMap = new Map((bans || []).filter(active).map((b: any) => [b.room, b]));
  const name = st?.full_name || (ad ? (user.first_name || "المشرف") : null);
  const ctx = {
    user, st, ad, owner, sec, secs, name, gmute: active(gm) ? (gm!.until || "forever") : null, modRooms, guestRooms, banMap,
    isMod: (room: string) => owner || !!ad || modRooms.has(room),
    async can(room: string) {
      const b = banMap.get(room); if (b && b.kind === "ban" && !ctx.isMod(room)) return false;
      const s = room.match(/^sec:([123])$/);
      // محادثات الشعب للطلاب بس: إدارة القسم والدكاترة ممنوعين حتى لو انضافوا بالغلط
      if (s && ["head", "coord", "doctor"].includes(ad?.role || "")) return false;
      if (s) return secs.includes(+s[1]) || guestRooms.has(room);
      const j = room.match(/^s:([0-9a-f-]{36})$/i);
      if (j) { const { data } = await db.from("subjects").select("id").eq("id", j[1]).maybeSingle(); return !!data; }
      return false;
    },
  };
  return ctx;
}
type Ctx = Awaited<ReturnType<typeof context>>;
async function cfgOf(room: string) {
  const { data } = await db.from("chat_cfg").select("*").eq("room", room).maybeSingle();
  return data || { room, write: "all", files: "all", links: "all", polls: "all", slow: 0, antispam: true };
}
async function topicsOf(room: string) {
  const { data } = await db.from("chat_topics").select("*").eq("room", room).order("pos");
  const rows = data || [];
  const out = TOPICS.map((t, i) => { const r = rows.find((x: any) => x.slug === t.slug); return { slug: t.slug, name: r?.name || t.name, icon: r?.icon || t.icon, closed: !!r?.closed, hidden: !!r?.hidden, pos: r ? r.pos : i, custom: false }; });
  for (const r of rows) if (!TOPICS.some((t) => t.slug === r.slug)) out.push({ slug: r.slug, name: r.name, icon: r.icon || "hash", closed: r.closed, hidden: r.hidden, pos: r.pos, custom: true });
  return out.sort((a, b) => a.pos - b.pos);
}
async function perms(ctx: Ctx, room: string) {
  const mod = ctx.isMod(room), cfg = await cfgOf(room), b = ctx.banMap.get(room);
  const blocked = !mod && (!!ctx.gmute || (b && (b.kind === "mute" || b.kind === "ban")));
  return { mod, owner: ctx.owner, cfg, write: !blocked && (mod || cfg.write === "all"), files: mod || cfg.files === "all", links: mod || cfg.links === "all",
    polls: mod || cfg.polls === "all", slow: mod ? 0 : cfg.slow, ban: !mod && b ? { kind: b.kind, until: b.until } : null, gmute: mod ? null : ctx.gmute };
}
async function chatLog(row: any) { try { await db.from("chat_log").insert(row); } catch { /* */ } }

// ===== تجهيز الرسائل للواجهة =====
async function enrich(rows: any[], ctx: Ctx, room: string) {
  if (!rows.length) return [];
  const ids = rows.map((m) => m.id), uid = ctx.user.id, mod = ctx.isMod(room);
  const rids = [...new Set(rows.map((m) => m.reply_to).filter((x) => x && !ids.includes(x)))];
  const pollIds = rows.filter((m) => m.kind === "poll" && !m.ref).map((m) => m.id);
  const appPolls = rows.filter((m) => m.kind === "poll" && m.ref?.t === "apoll").map((m) => m.ref.id);
  const [{ data: rx }, { data: sv }, { data: rq }, { data: pl }, { data: pv }, { data: ap }, { data: av }, { data: fl }] = await Promise.all([
    db.from("chat_reactions").select("msg_id, tg_id, emoji").in("msg_id", ids),
    db.from("chat_saved").select("msg_id").eq("tg_id", uid).in("msg_id", ids),
    rids.length ? db.from("chat_messages").select("id, name, body, media, kind, tg_id").in("id", rids) : Promise.resolve({ data: [] }),
    pollIds.length ? db.from("chat_polls").select("*").in("msg_id", pollIds) : Promise.resolve({ data: [] }),
    pollIds.length ? db.from("chat_poll_votes").select("msg_id, tg_id, choice").in("msg_id", pollIds) : Promise.resolve({ data: [] }),
    appPolls.length ? db.from("polls").select("*").in("id", appPolls) : Promise.resolve({ data: [] }),
    appPolls.length ? db.from("poll_votes").select("poll_id, tg_id, choice").in("poll_id", appPolls) : Promise.resolve({ data: [] }),
    mod ? db.from("chat_flags").select("msg_id").eq("status", "open").in("msg_id", ids) : Promise.resolve({ data: [] }),
  ] as any);
  const rqMap = new Map((rq || []).map((r: any) => [r.id, r]));
  const sids = [...new Set(rows.map((x: any) => x.tg_id))];
  const { data: sc } = sids.length ? await db.from("students").select("tg_id, clr").in("tg_id", sids).not("clr", "is", null) : { data: [] as any[] };
  const clrMap = new Map((sc || []).map((x: any) => [Number(x.tg_id), x.clr]));
  const now = new Date().toISOString();
  return rows.map((m) => {
    const rs = (rx || []).filter((r: any) => r.msg_id === m.id), agg: Record<string, { n: number; me: boolean }> = {};
    for (const r of rs) { const a = agg[r.emoji] = agg[r.emoji] || { n: 0, me: false }; a.n++; if (r.tg_id === uid) a.me = true; }
    let poll: any = null;
    if (m.kind === "poll" && !m.ref) {
      const p = (pl || []).find((x: any) => x.msg_id === m.id);
      if (p) {
        const v = (pv || []).filter((x: any) => x.msg_id === m.id), counts = (p.options || []).map(() => 0);
        for (const x of v) if (x.choice < counts.length) counts[x.choice]++;
        const mine = v.filter((x: any) => x.tg_id === uid).map((x: any) => x.choice);
        const closed = p.closed || (!!p.closes_at && p.closes_at < now);
        poll = { q: p.question, opts: p.options, multi: p.multi, anon: p.anon, closes_at: p.closes_at, closed, voters: new Set(v.map((x: any) => x.tg_id)).size,
          counts: mine.length || closed || mod ? counts : null, mine, can_close: !closed && (m.tg_id === uid || mod) };
      }
    } else if (m.kind === "poll" && m.ref?.t === "apoll") {
      const p = (ap || []).find((x: any) => x.id === m.ref.id);
      if (p) {
        const v = (av || []).filter((x: any) => x.poll_id === p.id), counts = (p.options || []).map(() => 0);
        for (const x of v) if (x.choice < counts.length) counts[x.choice]++;
        const mine = v.filter((x: any) => x.tg_id === uid).map((x: any) => x.choice);
        const closed = p.closed || (!!p.closes_at && p.closes_at < now);
        poll = { q: p.question, opts: p.options, multi: false, anon: true, closes_at: p.closes_at, closed, voters: v.length, app: true, locked: true,
          counts: mine.length || closed || mod ? counts : null, mine, can_close: false };
      } else poll = { q: m.body, opts: [], closed: true, gone: true, counts: null, mine: [] };
    }
    const r = m.reply_to ? (rows.find((x) => x.id === m.reply_to) || rqMap.get(m.reply_to)) : null;
    return { id: m.id, name: m.name, grp: m.grp, body: m.body, media: m.media || null, reply_to: m.reply_to,
      rq: m.reply_to ? (r ? { name: r.name, body: String(r.body || "").slice(0, 90), mt: r.media?.t || null, kind: r.kind } : { gone: true }) : null,
      is_admin: m.is_admin, role: m.role, created_at: m.created_at, topic: m.topic || "", edited: !!m.edited_at, fwd: m.fwd || null, link: m.link || null,
      kind: m.kind || "msg", mine: m.tg_id === uid, uid: mod ? m.tg_id : undefined, at_me: Array.isArray(m.mentions) && m.mentions.includes(uid), clr: clrMap.get(Number(m.tg_id)) || null, re_me: !!r && Number(r.tg_id) === uid && m.tg_id !== uid,
      reacts: Object.entries(agg).map(([e, a]) => ({ e, n: a.n, me: a.me })).sort((a, b) => b.n - a.n),
      saved: (sv || []).some((x: any) => x.msg_id === m.id), poll, flags: mod ? (fl || []).filter((x: any) => x.msg_id === m.id).length : undefined };
  });
}

// ===== معاينة الروابط =====
const URL_RE = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]»]/;
function ytId(u: string) { const m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/); return m ? m[1] : null; }
const dec = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
async function preview(text: string) {
  const m = String(text || "").match(URL_RE); if (!m) return null;
  const u = m[0]; let host = ""; try { host = new URL(u).hostname.replace(/^www\./, ""); } catch { return null; }
  const yt = ytId(u);
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 4500);
  try {
    if (yt) {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`, { signal: ctl.signal }).then((x) => x.ok ? x.json() : null).catch(() => null);
      return { u, site: "YouTube", kind: "yt", yt, title: r?.title || "فيديو YouTube", desc: r?.author_name || "", img: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` };
    }
    if (/classroom\.google\.com$/.test(host)) return { u, site: "Google Classroom", kind: "gc", title: "رابط من Google Classroom", desc: "يفتح بحسابك الجامعي" };
    if (/(drive|docs)\.google\.com$/.test(host)) return { u, site: "Google Drive", kind: "gd", title: /\/presentation\//.test(u) ? "عرض تقديمي على Google" : /\/document\//.test(u) ? "مستند Google" : /\/spreadsheets\//.test(u) ? "جدول Google" : "ملف على Google Drive", desc: "" };
    if (/^meet\.google\.com$/.test(host)) return { u, site: "Google Meet", kind: "gm", title: "رابط محاضرة Google Meet", desc: "" };
    if (/(^|\.)zoom\.us$/.test(host)) return { u, site: "Zoom", kind: "zm", title: "رابط محاضرة Zoom", desc: "" };
    const r = await fetch(u, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; ShobaBot/1.0)", Accept: "text/html" } });
    if (!r.ok || !/text\/html/.test(r.headers.get("content-type") || "")) return { u, site: host, kind: "web", title: host, desc: "" };
    const rd = r.body!.getReader(); let html = "", got = 0;
    while (got < 200000) { const { value, done } = await rd.read(); if (done) break; got += value.length; html += new TextDecoder().decode(value); if (/<\/head>/i.test(html)) break; }
    try { rd.cancel(); } catch { /* */ }
    const meta = (p: string) => { const x = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, "i")); return x ? dec(x[1]) : ""; };
    const title = meta("og:title") || meta("twitter:title") || dec((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "") || host;
    let img = meta("og:image") || meta("twitter:image"); if (img) { try { img = new URL(img, u).href; } catch { img = ""; } }
    return { u, site: meta("og:site_name") || host, kind: "web", title: title.slice(0, 160), desc: (meta("og:description") || meta("description")).slice(0, 220), img: /^https:/.test(img) ? img : "" };
  } catch { return { u, site: host, kind: "web", title: host, desc: "" }; }
  finally { clearTimeout(tm); }
}
async function attachPreview(id: number, text: string) {
  const p = await preview(text);
  await db.from("chat_messages").update({ link: p }).eq("id", id);
}

// ===== الإشعارات: كل الرسائل / المنشن بس / كتم، لكل محادثة ولكل موضوع =====
async function notify(m: any, mentioned: number[], replyTo: number | null) {
  const room = m.room, topic = m.topic || "";
  const { data: rows } = await db.from("chat_notif").select("tg_id, topic, level, until, last_notified").eq("room", room).in("topic", topic ? ["", topic] : [""]);
  const lvl = new Map<string, any>();
  for (const r of rows || []) {
    const expired = r.level === "mute" && r.until && new Date(r.until) < new Date();
    if (expired) continue;
    const k = String(r.tg_id), cur = lvl.get(k);
    if (!cur || (r.topic && !cur.topic)) lvl.set(k, r);
  }
  const levelOf = (id: number) => lvl.get(String(id))?.level || "mentions";
  const direct = new Set<number>(mentioned);
  let replyUser: number | null = null;
  if (replyTo) { const { data: r } = await db.from("chat_messages").select("tg_id").eq("id", replyTo).maybeSingle(); if (r) { replyUser = r.tg_id; direct.add(r.tg_id); } }
  const { data: bans } = await db.from("chat_bans").select("tg_id, kind, until").eq("room", room);
  const banned = new Set((bans || []).filter((b: any) => b.kind === "ban" && active(b)).map((b: any) => b.tg_id));
  const cutoff = Date.now() - 5 * 60e3;
  const all: number[] = [];
  for (const [k, r] of lvl) { const id = +k; if (r.level === "all" && !direct.has(id) && (!r.last_notified || new Date(r.last_notified).getTime() < cutoff)) all.push(id); }
  if (m.kind === "ann") { // إعلان الإدارة: يوصل للي كتبوا بالمحادثة آخر شهر كذلك، إلا اللي كاتمها
    const { data: act } = await db.from("chat_messages").select("tg_id").eq("room", room).gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString()).limit(1000);
    for (const a of act || []) if (!all.includes(a.tg_id) && !direct.has(a.tg_id)) all.push(a.tg_id);
  }
  let targets = [...new Set([...direct, ...all])].filter((id) => id !== m.tg_id && !banned.has(id) && levelOf(id) !== "mute");
  if (!targets.length) return;
  // اللي فاتح المحادثة هسه يشوف الرسالة بعينه: ننطي التطبيق 4 ثواني يعلّمها مقروءة، وما نرسله إشعار
  if (m.kind !== "ann") { await new Promise((r) => setTimeout(r, 4000));
    const { data: rd } = await db.from("chat_reads").select("tg_id").eq("room", room).gte("last_id", m.id).in("tg_id", targets);
    const seen = new Set((rd || []).map((x: any) => Number(x.tg_id))); targets = targets.filter((id) => !seen.has(Number(id))); if (!targets.length) return; }
  const allIds = targets.filter((id) => all.includes(id) && lvl.get(String(id))?.level === "all");
  if (allIds.length) await db.from("chat_notif").update({ last_notified: new Date().toISOString() }).eq("room", room).in("tg_id", allIds);
  const rn = await roomName(room), tn = topic ? (await topicsOf(room)).find((t) => t.slug === topic)?.name : "";
  const where = `«${rn}${tn ? " • " + tn : ""}»`;
  const what = m.body ? (m.body.length > 140 ? m.body.slice(0, 140) + "…" : m.body) : m.media ? ({ image: "🖼️ صورة", video: "🎬 فيديو", audio: "🎵 ملف صوتي" } as any)[m.media.t] || "📎 " + (m.media.name || "ملف") : "";
  await deliver(targets, (id) => m.kind === "ann" ? `📣 إعلان من الإدارة في محادثة ${where}\n${what}`
    : id === replyUser ? `↩️ ${m.name} ردّ عليك في محادثة ${where}\n${what}`
    : mentioned.includes(id) ? `📌 ${m.name} أشار إليك في محادثة ${where}\n${what}`
    : `💬 ${m.name} في محادثة ${where}\n${what}`);
}

// ===== رفع الملفات (صور، فيديو، PDF، صوت جاهز، أي ملف) لقناة المحادثات =====
async function upload(form: FormData, ctx: Ctx) {
  const room = String(form.get("room") || "").slice(0, 80);
  if (!(await ctx.can(room))) return json({ error: "ما عندك صلاحية لهذي المحادثة" }, 403);
  const pm = await perms(ctx, room);
  if (!pm.write) return json({ error: "ما تكدر تكتب بهذي المحادثة هسه" }, 403);
  if (!pm.files) return json({ error: "إرسال الملفات بهذي المحادثة للمشرفين بس" }, 403);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return json({ error: "ماكو ملف" }, 400);
  if (file.size > 20 * 1024 * 1024) return json({ error: "الحد الأقصى للملف 20MB" }, 400);
  if (!pm.mod) {
    const { count } = await db.from("chat_media").select("k", { count: "exact", head: true }).eq("tg_id", ctx.user.id).gte("created_at", new Date(Date.now() - 3600e3).toISOString());
    if ((count || 0) >= 30) return json({ error: "وصلت حد الملفات لهالساعة، جرّب بعدين" }, 429);
  }
  const type = String(file.type || "").toLowerCase();
  const fname = String(file.name || "file").replace(/[\\/\u0000-\u001f<>"]/g, "_").slice(-120) || "file";
  const ext = (fname.includes(".") ? fname.split(".").pop()! : "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6);
  const kind = type.startsWith("image/") && !/svg/.test(type) ? "image" : type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "audio" : "file";
  const ch = ((await setting("chat_channel")) || (await setting("files_channel")) || "").trim();
  if (!ch) return json({ error: "قناة التخزين مو مضبوطة" }, 400);
  const fd = new FormData();
  fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
  fd.append("document", file, kind === "file" || kind === "audio" ? fname : `chat.${ext || (kind === "image" ? "jpg" : "mp4")}`);
  fd.append("caption", `💬 محادثة التطبيق — ${await roomName(room)}${kind === "file" || kind === "audio" ? "\n📎 " + fname : ""}`);
  fd.append("disable_notification", "true");
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  if (!r?.ok) return json({ error: "فشل الرفع: " + (r?.description || "خطأ بالاتصال"), retry: true }, 502);
  const m = r.result, fid = m.document?.file_id || m.video?.file_id || m.audio?.file_id || m.animation?.file_id || (m.photo && m.photo[m.photo.length - 1]?.file_id);
  if (!fid) return json({ error: "فشل الرفع", retry: true }, 502);
  const k = rnd(12);
  const { error: ie } = await db.from("chat_media").insert({ k, tg_file: fid, tg_id: ctx.user.id, kind, ext: ext || null, size: file.size, ch, ch_msg: m.message_id || null, name: fname, mime: type || null });
  if (ie) return json({ error: "فشل حفظ الملف", retry: true }, 500);
  if (file.size <= 8 * 1024 * 1024) { const bytes = new Uint8Array(await file.arrayBuffer()); bg(cachePut(fid, bytes, ext)); }
  return json({ ok: true, k, kind, ext, name: fname, size: file.size });
}
async function serve(req: Request) {
  const sp = new URL(req.url).searchParams, k = sp.get("f") || "", dl = sp.get("dl") === "1";
  if (!/^[0-9a-f]{24}$/.test(k)) return new Response("not found", { status: 404, headers: cors });
  const { data: cm } = await db.from("chat_media").select("tg_file, ext, name").eq("k", k).maybeSingle();
  if (!cm) return new Response("not found", { status: 404, headers: cors });
  const go = (u: string) => new Response(null, { status: 302, headers: { ...cors, Location: dl ? `${u}?download=${encodeURIComponent(cm.name || "file." + (cm.ext || "bin"))}` : u, "Cache-Control": "private, max-age=300" } });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", cm.tg_file).maybeSingle();
  if (c) { db.from("file_cache").update({ last_access: new Date().toISOString() }).eq("tg_file", cm.tg_file).then(() => {}); return go(db.storage.from("files").getPublicUrl(c.path).data.publicUrl); }
  const f: any = await tgApi("getFile", { file_id: cm.tg_file });
  if (!f?.ok || !f.result?.file_path) return new Response("not found", { status: 404, headers: cors });
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) return new Response("not found", { status: 404, headers: cors });
  try { return go(await cachePut(cm.tg_file, new Uint8Array(await r.arrayBuffer()), cm.ext || "")); }
  catch { return new Response("error", { status: 500, headers: cors }); }
}

// ===== إرسال رسالة (مشترك بين الإرسال المباشر والمجدول) =====
async function resolveMentions(room: string, mids: any[]) {
  const ids = (Array.isArray(mids) ? mids : []).map((x) => +x).filter(Boolean).slice(0, 10);
  if (!ids.length) return [];
  const { data } = await db.from("chat_messages").select("tg_id").eq("room", room).in("id", ids);
  return [...new Set((data || []).map((x: any) => x.tg_id))];
}
async function mediaOf(k: string, uid: number, mod: boolean) {
  const { data: cm } = await db.from("chat_media").select("k, kind, ext, tg_id, name, size, mime").eq("k", k).maybeSingle();
  if (!cm || (cm.tg_id !== uid && !mod)) return null;
  return cm;
}
async function insertMsg(ctx: Ctx, room: string, o: any) {
  const row = { room, tg_id: ctx.user.id, name: ctx.name, grp: ctx.st?.grp || null, body: o.body || "", media: o.media || null, reply_to: o.reply_to || null,
    is_admin: !!ctx.ad || ctx.modRooms.has(room), role: ctx.ad?.role || (ctx.modRooms.has(room) ? "mod" : null), topic: o.topic || null, fwd: o.fwd || null,
    kind: o.kind || "msg", mentions: o.mentions?.length ? o.mentions : null, ref: o.ref || null, clr: (ctx.st as any)?.clr || null };
  const { data, error } = await db.from("chat_messages").insert(row).select("id, created_at").single();
  if (error) throw new Error(/محظور/.test(error.message) ? "محظور من الكتابة بهذي المحادثة" : error.message);
  if (row.body && URL_RE.test(row.body)) bg(attachPreview(data.id, row.body));
  if (o.notify !== false) bg(notify({ ...row, id: data.id }, row.mentions || [], row.reply_to));
  return data;
}

// ===== الطلبات =====
async function handle(action: string, ctx: Ctx, P: any) {
  const uid = ctx.user.id, room = String(P.room || "").slice(0, 80);
  const actorName = ctx.name || [ctx.user.first_name, ctx.user.last_name].filter(Boolean).join(" ") || ctx.user.username || "—";
  const needRoom = async () => { if (!(await ctx.can(room))) throw Object.assign(new Error("ما عندك صلاحية لهذي المحادثة"), { status: 403 }); };
  const msgById = async (id: number) => {
    const { data: m } = await db.from("chat_messages").select(MSG_COLS).eq("id", +id || 0).maybeSingle();
    if (!m || !(await ctx.can(m.room))) throw Object.assign(new Error("الرسالة مو موجودة"), { status: 404 });
    return m;
  };
  const needMod = (r: string) => { if (!ctx.isMod(r)) throw Object.assign(new Error("هذا للمشرفين بس"), { status: 403 }); };

  if (action === "rooms") {
    const { data: subs } = await db.from("subjects").select("id");
    const list = [...ctx.secs.map((n) => "sec:" + n), ...[...ctx.guestRooms].filter((r) => /^sec:/.test(r) && !ctx.secs.includes(+r.slice(4))), ...(subs || []).map((s: any) => "s:" + s.id)];
    const { count: nr } = await db.from("chat_reads").select("room", { count: "exact", head: true }).eq("tg_id", uid);
    if (!nr) { // أول مرة: نعتبر كل القديم مقروء
      const { data: pg } = await db.from("chat_ping").select("room, last_id").in("room", list);
      if (pg?.length) await db.from("chat_reads").upsert(pg.map((p: any) => ({ tg_id: uid, room: p.room, last_id: p.last_id })));
    }
    const [{ data: un }, { data: nt }, { data: pg }, { count: fc }, { count: sc }] = await Promise.all([
      db.rpc("chat_unread", { uid, rooms: list }), db.from("chat_notif").select("room, topic, level, until").eq("tg_id", uid),
      db.from("chat_ping").select("room, last_id, updated_at").in("room", list),
      ctx.ad || ctx.modRooms.size ? db.from("chat_flags").select("id", { count: "exact", head: true }).eq("status", "open") : Promise.resolve({ count: 0 } as any),
      db.from("chat_sched").select("id", { count: "exact", head: true }).eq("tg_id", uid),
    ] as any);
    return { ok: true, sec: ctx.sec, secs: ctx.secs, guest: [...ctx.guestRooms], admin: !!ctx.ad || ctx.modRooms.size > 0, owner: ctx.owner, mods: [...ctx.modRooms],
      name: ctx.name, grp: ctx.st?.grp || null, muted: ctx.gmute, unread: un || [], notif: nt || [], pings: pg || [], flags: fc || 0, sched: sc || 0 };
  }

  // لون رسائلي: الطالب يختار، والكل يشوفه (الرسائل الجديدة)
  if (action === "set_color") {
    const c = String(P.clr || ""); const OK = ["", "rose", "violet", "sky", "teal", "lime", "amber", "coral", "slate"];
    if (!OK.includes(c)) return { error: "لون مو موجود", status: 400 };
    await db.from("students").update({ clr: c || null }).eq("tg_id", uid);
    return { ok: true, clr: c || null };
  }
  if (action === "fetch") {
    await needRoom();
    const limit = 50;
    const topic = P.topic === undefined || P.topic === "*" ? null : String(P.topic);
    const base = () => { let q = db.from("chat_messages").select(MSG_COLS).eq("room", room).not("deleted", "is", true); if (topic !== null) q = topic ? q.eq("topic", topic) : q.is("topic", null); return q; };
    let rows: any[] = [];
    if (P.around) {
      const id = +P.around;
      const [{ data: a }, { data: b }] = await Promise.all([base().lte("id", id).order("id", { ascending: false }).limit(25), base().gt("id", id).order("id").limit(25)]);
      rows = [...(a || []).reverse(), ...(b || [])];
    } else {
      let q = base().order("id", { ascending: false }).limit(limit);
      if (P.before) q = q.lt("id", +P.before);
      if (P.after) q = q.gt("id", +P.after);
      if (P.who) { const { data: wm } = await db.from("chat_messages").select("tg_id").eq("id", +P.who || 0).eq("room", room).maybeSingle(); q = q.eq("tg_id", wm?.tg_id || -1); }
      const { data } = await q; rows = (data || []).reverse();
    }
    const [msgs, pm, topics, { data: pins }, { data: rd }, { data: nt }] = await Promise.all([
      enrich(rows, ctx, room), perms(ctx, room), topicsOf(room),
      db.from("chat_pins").select("msg_id, created_at").eq("room", room).order("created_at", { ascending: false }).limit(20),
      db.from("chat_reads").select("last_id").eq("tg_id", uid).eq("room", room).maybeSingle(),
      db.from("chat_notif").select("topic, level, until").eq("tg_id", uid).eq("room", room),
    ] as any);
    let pinMsgs: any[] = [];
    if (pins?.length) { const { data: pmm } = await db.from("chat_messages").select("id, name, body, media, kind, topic, created_at").in("id", pins.map((p: any) => p.msg_id)); pinMsgs = pins.map((p: any) => (pmm || []).find((x: any) => x.id === p.msg_id)).filter(Boolean).map((x: any) => ({ id: x.id, name: x.name, body: String(x.body || "").slice(0, 120), mt: x.media?.t || null, kind: x.kind, topic: x.topic || "" })); }
    const readBefore = rd?.last_id || 0;
    if (!P.before && !P.around && !P.who && rows.length) {
      const last = rows[rows.length - 1].id;
      if (last > readBefore && (topic === null)) await db.from("chat_reads").upsert({ tg_id: uid, room, last_id: last, updated_at: new Date().toISOString() });
    }
    // أقدم رسالة موجودة بالمحادثة: أي شي أقدم منها محفوظ بالموبايل انحذف من السيرفر
    const { data: mn } = await db.from("chat_messages").select("id").eq("room", room).order("id", { ascending: true }).limit(1).maybeSingle();
    return { ok: true, min_id: mn ? mn.id : 0, msgs, more: !P.after && rows.length >= (P.around ? 25 : limit), perm: { ...pm, cfg: pm.mod ? pm.cfg : { slow: pm.cfg.slow, write: pm.cfg.write, files: pm.cfg.files, links: pm.cfg.links, polls: pm.cfg.polls } },
      topics: topics.filter((t) => !t.hidden || pm.mod), pins: pinMsgs, read_before: readBefore, notif: nt || [] };
  }

  if (action === "read") { // تعليم مقروء لحد رسالة
    await needRoom(); const id = +P.id || 0;
    const { data: rd } = await db.from("chat_reads").select("last_id").eq("tg_id", uid).eq("room", room).maybeSingle();
    if (id > (rd?.last_id || 0)) await db.from("chat_reads").upsert({ tg_id: uid, room, last_id: id, updated_at: new Date().toISOString() });
    return { ok: true };
  }

  if (action === "send" || action === "poll_create") {
    await needRoom();
    if (!ctx.name) return { error: "اكتب اسمك الثلاثي أول", need_name: true, status: 400 };
    const pm = await perms(ctx, room);
    if (pm.gmute) return { error: pm.gmute === "forever" ? "المشرف مانعك من الكتابة" : "المشرف مانعك من الكتابة لحد " + new Date(pm.gmute).toLocaleString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", hour: "numeric", minute: "2-digit" }), status: 403 };
    if (pm.ban) return { error: pm.ban.kind === "ban" ? "انت محظور من هذي المحادثة" : "انت مقيّد بهذي المحادثة" + (pm.ban.until ? " لحد " + new Date(pm.ban.until).toLocaleString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", hour: "numeric", minute: "2-digit" }) : ""), status: 403 };
    if (!pm.write) return { error: "الكتابة بهذي المحادثة للمشرفين بس هسه", status: 403 };
    const topic = String(P.topic || "").slice(0, 24) || null;
    if (topic || !pm.mod) { const t = (await topicsOf(room)).find((x) => x.slug === (topic || "")); if (topic && !t) return { error: "الموضوع مو موجود", status: 400 }; if (t?.closed && !pm.mod) return { error: "هذا الموضوع مسكّر، بس المشرفين يكتبون بيه", status: 403 }; }
    const text = String(action === "poll_create" ? P.question || "" : P.body || "").replace(/\r/g, "").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, action === "poll_create" ? 300 : 4000);
    if (!pm.links && URL_RE.test(text)) return { error: "إرسال الروابط بهذي المحادثة للمشرفين بس", status: 403 };
    let media: any = null;
    if (P.media?.k) {
      if (!pm.files) return { error: "إرسال الملفات بهذي المحادثة للمشرفين بس", status: 403 };
      const cm = await mediaOf(String(P.media.k), uid, false);
      if (!cm) return { error: "الملف مو موجود، ارفعه مرة ثانية", status: 400 };
      media = { k: cm.k, t: cm.kind, ext: cm.ext, name: cm.name, size: cm.size, mime: cm.mime, w: Math.min(10000, +P.media.w || 0) || null, h: Math.min(10000, +P.media.h || 0) || null, d: Math.min(86400, +P.media.d || 0) || null };
    }
    if (!text && !media) return { error: "الرسالة فارغة", status: 400 };
    // ضد الإزعاج: سرعة، تكرار، وضع بطيء
    if (!pm.mod) {
      const since = new Date(Date.now() - 120e3).toISOString();
      const { data: recent } = await db.from("chat_messages").select("body, created_at, room").eq("tg_id", uid).gte("created_at", since).order("id", { ascending: false }).limit(20);
      const r = recent || [];
      if (r.filter((x: any) => Date.now() - new Date(x.created_at).getTime() < 60e3).length >= 8) return { error: "بطّئ شوية، جرّب بعد دقيقة", status: 429 };
      if (pm.slow) {
        const { data: lh } = await db.from("chat_messages").select("created_at").eq("tg_id", uid).eq("room", room).order("id", { ascending: false }).limit(1).maybeSingle();
        const left = lh ? Math.ceil((pm.slow * 1000 - (Date.now() - new Date(lh.created_at).getTime())) / 1000) : 0;
        if (left > 0) return { error: `الوضع البطيء شغّال: تكدر تكتب بعد ${left > 90 ? Math.ceil(left / 60) + " دقيقة" : left + " ثانية"}`, wait: left, status: 429 };
      }
      if (pm.cfg.antispam && text.length > 1 && r.filter((x: any) => x.body && x.body.trim() === text).length >= 2) return { error: "نفس الرسالة انرسلت أكثر من مرة، ما ينفع تكرارها", status: 429 };
    }
    const reply_to = P.reply_to ? +P.reply_to || null : null;
    const mentions = await resolveMentions(room, P.mentions);
    const kind = action === "poll_create" ? "poll" : P.ann && pm.mod ? "ann" : "msg";
    if (action === "send" && P.send_at) {
      const at = new Date(P.send_at);
      if (isNaN(+at) || +at < Date.now() + 30e3 || +at > Date.now() + 60 * 864e5) return { error: "اختار وقت بالمستقبل (خلال شهرين)", status: 400 };
      const { count } = await db.from("chat_sched").select("id", { count: "exact", head: true }).eq("tg_id", uid);
      if ((count || 0) >= 20) return { error: "عندك 20 رسالة مجدولة، احذف وحدة أول", status: 400 };
      const { data, error } = await db.from("chat_sched").insert({ room, topic, tg_id: uid, body: text, media: media ? { ...media, kind, mids: Array.isArray(P.mentions) ? P.mentions.slice(0, 10) : [] } : (kind !== "msg" || P.mentions?.length ? { none: true, kind, mids: Array.isArray(P.mentions) ? P.mentions.slice(0, 10) : [] } : null), reply_to, send_at: at.toISOString() }).select("id, send_at").single();
      if (error) return { error: error.message, status: 500 };
      return { ok: true, scheduled: data };
    }
    if (action === "poll_create") {
      if (!pm.polls) return { error: "التصويت بهذي المحادثة للمشرفين بس", status: 403 };
      const opts = (Array.isArray(P.options) ? P.options : []).map((x: any) => String(x || "").trim().slice(0, 100)).filter(Boolean).slice(0, 10);
      if (text.length < 3 || opts.length < 2) return { error: "اكتب سؤال وخيارين على الأقل", status: 400 };
      const hrs = Math.min(24 * 30, Math.max(0, +P.hours || 0));
      const d = await insertMsg(ctx, room, { body: text, topic, kind: "poll", notify: true });
      await db.from("chat_polls").insert({ msg_id: d.id, question: text, options: opts, multi: !!P.multi, anon: P.anon !== false, closes_at: hrs ? new Date(Date.now() + hrs * 3600e3).toISOString() : null });
      return { ok: true, id: d.id, created_at: d.created_at };
    }
    const d = await insertMsg(ctx, room, { body: text, media, reply_to, topic, kind, mentions });
    return { ok: true, id: d.id, created_at: d.created_at };
  }

  if (action === "edit") {
    const m = await msgById(P.id);
    if (m.tg_id !== uid) return { error: "تكدر تعدّل رسائلك بس", status: 403 };
    if (Date.now() - new Date(m.created_at).getTime() > 48 * 3600e3) return { error: "التعديل خلال 48 ساعة من الإرسال بس", status: 403 };
    if (m.kind === "poll") return { error: "التصويت ما يتعدّل", status: 400 };
    const text = String(P.body || "").replace(/\r/g, "").trim().slice(0, 4000);
    if (!text && !m.media) return { error: "الرسالة فارغة", status: 400 };
    const pm = await perms(ctx, m.room);
    if (!pm.links && URL_RE.test(text) && !URL_RE.test(m.body || "")) return { error: "إرسال الروابط بهذي المحادثة للمشرفين بس", status: 403 };
    await db.from("chat_messages").update({ body: text, edited_at: new Date().toISOString(), link: null }).eq("id", m.id);
    if (URL_RE.test(text)) bg(attachPreview(m.id, text));
    return { ok: true };
  }

  if (action === "delete") {
    const m = await msgById(P.id);
    const mod = ctx.isMod(m.room);
    if (m.tg_id !== uid && !mod) return { error: "حذف رسائل الآخرين للمشرفين بس", status: 403 };
    await chatLog({ room: m.room, action: m.tg_id === uid ? "delete_own" : "delete", actor_tg: uid, actor_name: actorName, target_tg: m.tg_id, target_name: m.name, body: m.body, media: m.media, msg_at: m.created_at, extra: P.reason ? String(P.reason).slice(0, 200) : null });
    await db.from("chat_messages").delete().eq("id", m.id);
    if (P.flag) await db.from("chat_flags").update({ status: "done", handled_by: uid, handled_at: new Date().toISOString() }).eq("msg_id", m.id);
    return { ok: true };
  }

  if (action === "react") {
    const m = await msgById(P.id);
    const e = String(P.emoji || "");
    if (!e) { await db.from("chat_reactions").delete().eq("msg_id", m.id).eq("tg_id", uid); return { ok: true }; }
    if (!EMOJI.includes(e)) return { error: "تفاعل غير مدعوم", status: 400 };
    const b = ctx.banMap.get(m.room); if (b && !ctx.isMod(m.room)) return { error: "انت مقيّد بهذي المحادثة", status: 403 };
    await db.from("chat_reactions").upsert({ msg_id: m.id, tg_id: uid, room: m.room, emoji: e, created_at: new Date().toISOString() });
    return { ok: true };
  }
  if (action === "reactors") {
    const m = await msgById(P.id);
    const { data } = await db.from("chat_reactions").select("tg_id, emoji, created_at").eq("msg_id", m.id).order("created_at", { ascending: false }).limit(200);
    const ids = [...new Set((data || []).map((x: any) => x.tg_id))];
    const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, first_name, grp").in("tg_id", ids) : { data: [] as any[] };
    return { ok: true, list: (data || []).map((x: any) => { const s = (st || []).find((y: any) => y.tg_id === x.tg_id); return { e: x.emoji, name: s?.full_name || s?.first_name || "—", grp: s?.grp || null, me: x.tg_id === uid }; }) };
  }

  if (action === "pin") {
    const m = await msgById(P.id); needMod(m.room);
    if (P.on) {
      const { count } = await db.from("chat_pins").select("msg_id", { count: "exact", head: true }).eq("room", m.room);
      if ((count || 0) >= 15) return { error: "وصلت 15 رسالة مثبتة، شيل وحدة أول", status: 400 };
      await db.from("chat_pins").upsert({ room: m.room, msg_id: m.id, by_tg: uid });
    } else await db.from("chat_pins").delete().eq("room", m.room).eq("msg_id", m.id);
    await chatLog({ room: m.room, action: P.on ? "pin" : "unpin", actor_tg: uid, actor_name: actorName, target_tg: m.tg_id, target_name: m.name, body: m.body, media: m.media, msg_at: m.created_at });
    return { ok: true };
  }

  if (action === "save") {
    const m = await msgById(P.id);
    if (P.on) await db.from("chat_saved").upsert({ tg_id: uid, msg_id: m.id }); else await db.from("chat_saved").delete().eq("tg_id", uid).eq("msg_id", m.id);
    return { ok: true };
  }
  if (action === "saved") {
    const { data: sv } = await db.from("chat_saved").select("msg_id, created_at").eq("tg_id", uid).order("created_at", { ascending: false }).limit(200);
    const ids = (sv || []).map((x: any) => x.msg_id);
    const { data: ms } = ids.length ? await db.from("chat_messages").select("id, room, name, body, media, kind, topic, created_at, link").in("id", ids) : { data: [] as any[] };
    const out = [];
    for (const s of sv || []) { const m = (ms || []).find((x: any) => x.id === s.msg_id); if (m && (await ctx.can(m.room))) out.push({ ...m, saved_at: s.created_at }); }
    return { ok: true, list: out };
  }

  if (action === "forward") {
    const m = await msgById(P.id);
    const to = String(P.to || "").slice(0, 80);
    if (!(await ctx.can(to))) return { error: "ما تكدر ترسل لهذي المحادثة", status: 403 };
    if (!ctx.name) return { error: "اكتب اسمك الثلاثي أول", status: 400 };
    const pm = await perms(ctx, to);
    if (!pm.write) return { error: "ما تكدر تكتب بالمحادثة اللي اخترتها", status: 403 };
    if (m.media && !pm.files) return { error: "إرسال الملفات بالمحادثة اللي اخترتها للمشرفين بس", status: 403 };
    if (m.kind === "poll") return { error: "التصويت ما يتحوّل، شاركه من جديد", status: 400 };
    const topic = String(P.topic || "").slice(0, 24) || null;
    const fwd = m.fwd || { name: m.name, room: m.room, room_name: await roomName(m.room), at: m.created_at, id: m.id };
    const d = await insertMsg(ctx, to, { body: m.body, media: m.media, topic, fwd, kind: "msg" });
    if (m.link) await db.from("chat_messages").update({ link: m.link }).eq("id", d.id);
    const note = String(P.note || "").trim().slice(0, 1000);
    if (note) await insertMsg(ctx, to, { body: note, topic, reply_to: d.id, notify: false });
    return { ok: true, id: d.id };
  }

  if (action === "search") {
    await needRoom();
    const q = String(P.q || "").trim().slice(0, 80), who = String(P.sender || "").trim().slice(0, 60), type = String(P.type || "all");
    let s = db.from("chat_messages").select(MSG_COLS).eq("room", room).not("deleted", "is", true).order("id", { ascending: false }).limit(60);
    const like = (x: string) => "%" + x.replace(/[%_\\]/g, (c) => "\\" + c) + "%";
    if (q) s = s.ilike("body", like(q));
    if (who) s = s.ilike("name", like(who));
    if (P.from) s = s.gte("created_at", new Date(P.from).toISOString());
    if (P.to) s = s.lt("created_at", new Date(new Date(P.to).getTime() + 864e5).toISOString());
    if (P.topic !== undefined && P.topic !== "*") s = P.topic ? s.eq("topic", P.topic) : s.is("topic", null);
    if (type === "image" || type === "video" || type === "audio") s = s.eq("media->>t", type);
    else if (type === "file") s = s.eq("media->>t", "file");
    else if (type === "link") s = s.not("link", "is", null);
    else if (type === "poll") s = s.eq("kind", "poll");
    else if (type === "ann") s = s.eq("kind", "ann");
    else if (type === "pinned") { const { data: pins } = await db.from("chat_pins").select("msg_id").eq("room", room); s = s.in("id", (pins || []).map((p: any) => p.msg_id).concat([-1])); }
    if (!q && !who && !P.from && !P.to && type === "all") return { ok: true, list: [] };
    const { data } = await s;
    return { ok: true, list: await enrich(data || [], ctx, room) };
  }

  if (action === "members") { // للمنشن ولإدارة الأعضاء
    await needRoom();
    const mod = ctx.isMod(room);
    const { data } = await db.from("chat_messages").select("id, tg_id, name, grp, is_admin, role, created_at").eq("room", room).order("id", { ascending: false }).limit(800);
    const seen = new Map<number, any>();
    for (const m of data || []) if (!seen.has(m.tg_id)) seen.set(m.tg_id, { mid: m.id, name: m.name, grp: m.grp, admin: m.is_admin, role: m.role, last: m.created_at, n: 0, uid: mod ? m.tg_id : undefined, me: m.tg_id === uid });
    for (const m of data || []) seen.get(m.tg_id).n++;
    let bans: any[] = [];
    if (mod) {
      const { data: b } = await db.from("chat_bans").select("tg_id, kind, until, reason, created_at").eq("room", room);
      bans = (b || []).filter(active);
      const missing = bans.filter((x) => !seen.has(x.tg_id)).map((x) => x.tg_id);
      if (missing.length) { const { data: st } = await db.from("students").select("tg_id, full_name, first_name, grp").in("tg_id", missing); for (const s of st || []) seen.set(s.tg_id, { mid: 0, name: s.full_name || s.first_name || "—", grp: s.grp, uid: s.tg_id, n: 0 }); }
      const { data: md } = await db.from("chat_mods").select("tg_id").eq("room", room);
      for (const x of md || []) { const r = seen.get(x.tg_id); if (r) r.chatmod = true; }
    }
    const list = [...seen.values()].map((r) => { const b = mod && r.uid ? bans.find((x) => x.tg_id === r.uid) : null; return { ...r, ban: b ? { kind: b.kind, until: b.until, reason: b.reason } : null }; });
    return { ok: true, list };
  }

  if (action === "notif") { // إعداد الإشعارات: all | mentions | mute (مع مدة)
    await needRoom();
    const topic = String(P.topic || "").slice(0, 24), level = ["all", "mentions", "mute"].includes(P.level) ? P.level : "mentions";
    const mins = +P.minutes || 0;
    if (P.reset) await db.from("chat_notif").delete().eq("tg_id", uid).eq("room", room).eq("topic", topic);
    else await db.from("chat_notif").upsert({ tg_id: uid, room, topic, level, until: level === "mute" && mins > 0 ? new Date(Date.now() + mins * 60e3).toISOString() : null, updated_at: new Date().toISOString() });
    if (!topic) { if (level === "all" && !P.reset) await db.from("chat_subs").upsert({ tg_id: uid, room }, { onConflict: "tg_id,room", ignoreDuplicates: true }); else await db.from("chat_subs").delete().eq("tg_id", uid).eq("room", room); }
    const [{ data: s1 }, { data: s2 }] = await Promise.all([db.from("subscribers").select("tg_id").eq("tg_id", uid).maybeSingle(), db.from("push_subs").select("endpoint").eq("tg_id", uid).limit(1)]);
    const { data: nt } = await db.from("chat_notif").select("topic, level, until").eq("tg_id", uid).eq("room", room);
    return { ok: true, notif: nt || [], reachable: !!s1 || !!(s2 && s2.length) };
  }

  if (action === "sched_list") {
    const { data } = await db.from("chat_sched").select("*").eq("tg_id", uid).order("send_at");
    return { ok: true, list: (data || []).map((x: any) => ({ ...x, media: x.media?.none ? null : x.media })) };
  }
  if (action === "sched_edit" || action === "sched_del" || action === "sched_now") {
    const { data: s } = await db.from("chat_sched").select("*").eq("id", +P.id || 0).eq("tg_id", uid).maybeSingle();
    if (!s) return { error: "الرسالة المجدولة مو موجودة (يمكن انرسلت)", status: 404 };
    if (action === "sched_del") { await db.from("chat_sched").delete().eq("id", s.id); return { ok: true }; }
    if (action === "sched_now") { await db.from("chat_sched").update({ send_at: new Date().toISOString() }).eq("id", s.id); await flush(s.id); return { ok: true }; }
    const upd: any = {};
    if (P.body !== undefined) { const t = String(P.body || "").trim().slice(0, 4000); if (!t && !(s.media && !s.media.none)) return { error: "الرسالة فارغة", status: 400 }; upd.body = t; }
    if (P.send_at) { const at = new Date(P.send_at); if (isNaN(+at) || +at < Date.now() + 30e3) return { error: "اختار وقت بالمستقبل", status: 400 }; upd.send_at = at.toISOString(); }
    await db.from("chat_sched").update(upd).eq("id", s.id);
    return { ok: true };
  }

  // ---------- المواضيع والإعدادات (للمشرفين) ----------
  if (action === "topic_set") {
    await needRoom(); needMod(room);
    const all = await topicsOf(room);
    let slug = String(P.slug ?? "").slice(0, 24);
    if (P.add) { if (all.filter((t) => t.custom).length >= 12) return { error: "وصلت حد المواضيع", status: 400 }; slug = "t" + rnd(3); }
    const cur = all.find((t) => t.slug === slug);
    if (!cur && !P.add) return { error: "الموضوع مو موجود", status: 404 };
    if (P.del) { if (!cur!.custom) return { error: "المواضيع الأساسية ما تنحذف، تكدر تخفيها", status: 400 }; await db.from("chat_topics").delete().eq("room", room).eq("slug", slug); await db.from("chat_messages").update({ topic: null }).eq("room", room).eq("topic", slug); }
    else {
      const name = String(P.name ?? cur?.name ?? "").replace(/[<>]/g, "").trim().slice(0, 30);
      if (!name) return { error: "اكتب اسم الموضوع", status: 400 };
      await db.from("chat_topics").upsert({ room, slug, name, icon: String(P.icon || cur?.icon || "hash").slice(0, 30), pos: P.pos !== undefined ? +P.pos : cur ? cur.pos : 100 + all.length,
        closed: P.closed !== undefined ? !!P.closed : !!cur?.closed, hidden: slug === "" ? false : P.hidden !== undefined ? !!P.hidden : !!cur?.hidden });
    }
    await chatLog({ room, action: "topic", actor_tg: uid, actor_name: actorName, extra: `${P.add ? "add" : P.del ? "del" : "edit"}:${String(P.name || cur?.name || "")}` });
    return { ok: true, topics: await topicsOf(room) };
  }
  if (action === "cfg_set") {
    await needRoom(); needMod(room);
    const c = await cfgOf(room), ok2 = (v: any, d: string) => v === "all" || v === "mods" ? v : d;
    const n = { room, write: ok2(P.write, c.write), files: ok2(P.files, c.files), links: ok2(P.links, c.links), polls: ok2(P.polls, c.polls),
      slow: P.slow !== undefined ? Math.max(0, Math.min(3600, +P.slow || 0)) : c.slow, antispam: P.antispam !== undefined ? !!P.antispam : c.antispam, updated_at: new Date().toISOString() };
    await db.from("chat_cfg").upsert(n);
    await chatLog({ room, action: "cfg", actor_tg: uid, actor_name: actorName, extra: JSON.stringify({ write: n.write, files: n.files, links: n.links, polls: n.polls, slow: n.slow, antispam: n.antispam }) });
    return { ok: true, cfg: n };
  }

  // ---------- تقييد وحظر (بالمحادثة) ----------
  if (action === "ban") {
    await needRoom(); needMod(room);
    let target = +P.uid || 0;
    if (!target && P.mid) { const { data: m } = await db.from("chat_messages").select("tg_id").eq("id", +P.mid).eq("room", room).maybeSingle(); target = m?.tg_id || 0; }
    if (!target) return { error: "العضو مو معروف", status: 400 };
    if (target === uid) return { error: "ما تكدر تقيّد نفسك", status: 400 };
    const [{ data: isAd }, { data: isMd }] = await Promise.all([db.from("admins").select("role").eq("tg_id", target).maybeSingle(), db.from("chat_mods").select("tg_id").eq("room", room).eq("tg_id", target).maybeSingle()]);
    if (isAd || (isMd && !ctx.owner)) return { error: "ما ينقيّد مشرف", status: 400 };
    const { data: tn } = await db.from("students").select("full_name, first_name").eq("tg_id", target).maybeSingle();
    const lg = { room, actor_tg: uid, actor_name: actorName, target_tg: target, target_name: tn?.full_name || tn?.first_name || null };
    const kind = P.kind === "ban" ? "ban" : P.kind === "mute" ? "mute" : "none";
    if (kind === "none") { await db.from("chat_bans").delete().eq("room", room).eq("tg_id", target); await chatLog({ ...lg, action: "unban" }); return { ok: true }; }
    const mins = +P.minutes || 0, reason = String(P.reason || "").slice(0, 200) || null;
    await db.from("chat_bans").upsert({ room, tg_id: target, kind, until: mins > 0 ? new Date(Date.now() + mins * 60e3).toISOString() : null, by_tg: uid, reason, created_at: new Date().toISOString() });
    await chatLog({ ...lg, action: kind === "ban" ? "ban" : "mute", extra: (mins > 0 ? String(mins) : "forever") + (reason ? " | " + reason : "") });
    if (P.flag) await db.from("chat_flags").update({ status: "done", handled_by: uid, handled_at: new Date().toISOString() }).eq("id", +P.flag);
    const rn = await roomName(room);
    bg(deliver([target], () => `${kind === "ban" ? "⛔ حُظرت من" : "🔇 قُيّدت عن الكتابة في"} محادثة «${rn}»${mins > 0 ? " لمدة " + (mins >= 1440 ? Math.round(mins / 1440) + " يوم" : mins >= 60 ? Math.round(mins / 60) + " ساعة" : mins + " دقيقة") : ""}${reason ? "\nالسبب: " + reason : ""}`));
    return { ok: true };
  }
  if (action === "mod_set") {
    await needRoom();
    if (!ctx.owner) return { error: "تعيين المشرفين للمالك بس", status: 403 };
    let target = +P.uid || 0;
    if (!target && P.mid) { const { data: m } = await db.from("chat_messages").select("tg_id").eq("id", +P.mid).eq("room", room).maybeSingle(); target = m?.tg_id || 0; }
    if (!target) return { error: "العضو مو معروف", status: 400 };
    if (P.on) await db.from("chat_mods").upsert({ room, tg_id: target, by_tg: uid }); else await db.from("chat_mods").delete().eq("room", room).eq("tg_id", target);
    const { data: tn } = await db.from("students").select("full_name").eq("tg_id", target).maybeSingle();
    await chatLog({ room, action: P.on ? "mod_add" : "mod_del", actor_tg: uid, actor_name: actorName, target_tg: target, target_name: tn?.full_name || null });
    return { ok: true };
  }

  // ---------- البلاغات ----------
  if (action === "report") {
    const m = await msgById(P.id);
    if (m.tg_id === uid) return { error: "ما تكدر تبلّغ على نفسك", status: 400 };
    const kind = P.kind === "user" ? "user" : "msg";
    const reason = String(P.reason || "").slice(0, 40), note = String(P.note || "").trim().slice(0, 300);
    const { data: had } = await db.from("chat_flags").select("id").eq("msg_id", m.id).eq("reporter_tg", uid).eq("kind", kind).maybeSingle();
    if (had) return { ok: true, dup: true };
    await db.from("chat_flags").insert({ room: m.room, msg_id: m.id, target_tg: m.tg_id, reporter_tg: uid, kind, reason, note: note || null, snapshot: { name: m.name, body: m.body, media: m.media, at: m.created_at } });
    await chatLog({ room: m.room, action: "report", actor_tg: uid, actor_name: actorName, target_tg: m.tg_id, target_name: m.name, body: m.body, media: m.media, msg_at: m.created_at, extra: `${kind}:${reason}${note ? " | " + note : ""}` });
    const { count } = await db.from("chat_flags").select("id", { count: "exact", head: true }).eq("msg_id", m.id).eq("status", "open");
    if (count === 1) { // أول بلاغ: نبلّغ المشرفين المعنيين
      const sec = m.room.match(/^sec:(\d)$/);
      const { data: ad } = await db.from("admins").select("tg_id, role, section").not("tg_id", "is", null);
      const { data: md } = await db.from("chat_mods").select("tg_id").eq("room", m.room);
      const ids = [...new Set([...(ad || []).filter((a: any) => a.role === "owner" || !sec || a.role !== "rep" || +a.section === +sec[1]).map((a: any) => a.tg_id), ...(md || []).map((x: any) => x.tg_id)])].filter((x) => x !== uid);
      const rn = await roomName(m.room);
      bg(deliver(ids, () => `🚩 بلاغ ${kind === "user" ? "عن عضو" : "عن رسالة"} في محادثة «${rn}»\nالسبب: ${reason || "—"}\n${m.name}: ${String(m.body || "").slice(0, 120)}\n\nراجعه من التطبيق: المحادثات ← البلاغات`));
    }
    return { ok: true };
  }
  if (action === "flags") {
    const status = P.status === "done" ? "done" : "open";
    const { data } = await db.from("chat_flags").select("*").eq("status", status).order("created_at", { ascending: false }).limit(150);
    const rows = (data || []).filter((f: any) => ctx.isMod(f.room) && (!/^sec:/.test(f.room) || ctx.secs.includes(+f.room.slice(4))));
    const ids = [...new Set(rows.map((f: any) => f.reporter_tg))];
    const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name").in("tg_id", ids) : { data: [] as any[] };
    const names: Record<string, string> = {}; for (const s of st || []) names[String(s.tg_id)] = s.full_name;
    const rn: Record<string, string> = {}; for (const r of [...new Set(rows.map((f: any) => f.room))]) rn[r as string] = await roomName(r as string);
    const { data: alive } = rows.length ? await db.from("chat_messages").select("id").in("id", rows.map((f: any) => f.msg_id).filter(Boolean)) : { data: [] as any[] };
    const al = new Set((alive || []).map((x: any) => x.id));
    return { ok: true, list: rows.map((f: any) => ({ id: f.id, room: f.room, room_name: rn[f.room], msg_id: f.msg_id, alive: al.has(f.msg_id), kind: f.kind, reason: f.reason, note: f.note, status: f.status, created_at: f.created_at, reporter: names[String(f.reporter_tg)] || "طالب", snap: f.snapshot, uid: f.target_tg })) };
  }
  if (action === "flag_done") {
    const { data: f } = await db.from("chat_flags").select("*").eq("id", +P.id || 0).maybeSingle();
    if (!f) return { error: "البلاغ مو موجود", status: 404 };
    needMod(f.room);
    await db.from("chat_flags").update({ status: "done", handled_by: uid, handled_at: new Date().toISOString() }).eq(P.all && f.msg_id ? "msg_id" : "id", P.all && f.msg_id ? f.msg_id : f.id);
    await chatLog({ room: f.room, action: "report_done", actor_tg: uid, actor_name: actorName, target_tg: f.target_tg, target_name: f.snapshot?.name || null, extra: P.note ? String(P.note).slice(0, 100) : "تجاهل" });
    return { ok: true };
  }
  if (action === "log") {
    const rq = room && ctx.isMod(room) ? room : null;
    if (!rq && !ctx.ad && !ctx.modRooms.size) return { error: "للمشرفين بس", status: 403 };
    let q = db.from("chat_log").select("id, room, action, actor_name, target_name, target_tg, body, media, extra, msg_at, created_at").order("id", { ascending: false }).limit(300);
    if (rq) q = q.eq("room", rq);
    const { data } = await q;
    const rows = (data || []).filter((r: any) => !r.room || (ctx.isMod(r.room) && (!/^sec:/.test(r.room) || ctx.secs.includes(+r.room.slice(4))))).slice(0, 200).map((r: any) => ({ ...r, target_tg: undefined, target_uid: r.target_tg }));
    return { ok: true, log: rows };
  }

  // ---------- روابط الدعوة ----------
  if (action === "invite_new") {
    await needRoom(); needMod(room);
    const code = rnd(5), max = Math.max(0, Math.min(500, +P.max || 0)), hrs = Math.max(0, Math.min(24 * 60, +P.hours || 0));
    await db.from("chat_invites").insert({ code, room, created_by: uid, max_uses: max || null, expires_at: hrs ? new Date(Date.now() + hrs * 3600e3).toISOString() : null });
    await chatLog({ room, action: "invite", actor_tg: uid, actor_name: actorName, extra: `${max || "∞"} • ${hrs ? hrs + "h" : "∞"}` });
    return { ok: true, code };
  }
  if (action === "invites") {
    await needRoom(); needMod(room);
    const { data } = await db.from("chat_invites").select("*").eq("room", room).order("created_at", { ascending: false }).limit(50);
    return { ok: true, list: data || [] };
  }
  if (action === "invite_revoke") {
    const { data: iv } = await db.from("chat_invites").select("*").eq("code", String(P.code || "")).maybeSingle();
    if (!iv) return { error: "الرابط مو موجود", status: 404 };
    needMod(iv.room);
    await db.from("chat_invites").update({ revoked: true }).eq("code", iv.code);
    await chatLog({ room: iv.room, action: "invite_revoke", actor_tg: uid, actor_name: actorName, extra: iv.code });
    return { ok: true };
  }
  if (action === "join") {
    const code = String(P.code || "").replace(/[^0-9a-f]/g, "").slice(0, 20);
    const { data: iv } = await db.from("chat_invites").select("*").eq("code", code).maybeSingle();
    if (!iv || iv.revoked) return { error: "رابط الدعوة ملغي أو غلط", status: 404 };
    if (iv.expires_at && new Date(iv.expires_at) < new Date()) return { error: "رابط الدعوة منتهي", status: 410 };
    if (await ctx.can(iv.room)) return { ok: true, room: iv.room, already: true };
    const b = ctx.banMap.get(iv.room); if (b?.kind === "ban") return { error: "انت محظور من هذي المحادثة", status: 403 };
    if (iv.max_uses && iv.uses >= iv.max_uses) return { error: "رابط الدعوة وصل حد الاستخدام", status: 410 };
    await db.from("chat_members").upsert({ room: iv.room, tg_id: uid, via: code });
    await db.from("chat_invites").update({ uses: iv.uses + 1 }).eq("code", code);
    await chatLog({ room: iv.room, action: "join", actor_tg: uid, actor_name: actorName, extra: code });
    return { ok: true, room: iv.room };
  }
  if (action === "leave") {
    await db.from("chat_members").delete().eq("room", room).eq("tg_id", uid);
    return { ok: true };
  }

  // ---------- التصويت داخل المحادثة ----------
  if (action === "poll_vote") {
    const m = await msgById(P.id);
    if (m.kind !== "poll") return { error: "هذي مو تصويت", status: 400 };
    const b = ctx.banMap.get(m.room); if (b && !ctx.isMod(m.room)) return { error: "انت مقيّد بهذي المحادثة", status: 403 };
    const ch = (Array.isArray(P.choices) ? P.choices : [P.choices]).map((x: any) => +x).filter((x: number) => Number.isInteger(x) && x >= 0);
    if (m.ref?.t === "apoll") {
      const { data: p } = await db.from("polls").select("*").eq("id", m.ref.id).maybeSingle();
      if (!p) return { error: "التصويت انحذف", status: 404 };
      if (p.closed || (p.closes_at && p.closes_at < new Date().toISOString())) return { error: "التصويت انتهى", status: 400 };
      const c = ch[0]; if (c === undefined || c >= (p.options || []).length) return { error: "اختيار غير صالح", status: 400 };
      if (!ctx.st?.grp) return { error: "اختار كروبك أول", status: 400 };
      if (p.groups?.length && !p.groups.includes(ctx.st.grp)) return { error: "هذا التصويت لكروبات ثانية", status: 403 };
      const { error } = await db.from("poll_votes").insert({ poll_id: p.id, tg_id: uid, choice: c, grp: ctx.st.grp });
      if (error) return { error: error.code === "23505" ? "صوّتت مسبقاً، الصوت ما يتغيّر" : error.message, status: 400 };
      await db.from("chat_ping").update({ updated_at: new Date().toISOString() }).eq("room", m.room);
      return { ok: true };
    }
    const { data: p } = await db.from("chat_polls").select("*").eq("msg_id", m.id).maybeSingle();
    if (!p) return { error: "التصويت مو موجود", status: 404 };
    if (p.closed || (p.closes_at && p.closes_at < new Date().toISOString())) return { error: "التصويت انتهى", status: 400 };
    const valid = [...new Set(ch.filter((x: number) => x < (p.options || []).length))].slice(0, p.multi ? 10 : 1);
    await db.from("chat_poll_votes").delete().eq("msg_id", m.id).eq("tg_id", uid);
    if (valid.length) await db.from("chat_poll_votes").insert(valid.map((c) => ({ msg_id: m.id, tg_id: uid, choice: c })));
    return { ok: true };
  }
  if (action === "poll_close") {
    const m = await msgById(P.id);
    if (m.tg_id !== uid && !ctx.isMod(m.room)) return { error: "بس صاحب التصويت أو المشرف يسكّره", status: 403 };
    await db.from("chat_polls").update({ closed: true }).eq("msg_id", m.id);
    await db.from("chat_ping").update({ updated_at: new Date().toISOString() }).eq("room", m.room);
    return { ok: true };
  }
  if (action === "poll_voters") {
    const m = await msgById(P.id);
    const { data: p } = await db.from("chat_polls").select("*").eq("msg_id", m.id).maybeSingle();
    if (!p) return { error: "مو متوفر", status: 404 };
    if (p.anon) return { error: "هذا تصويت سري", status: 403 };
    const { data: v } = await db.from("chat_poll_votes").select("tg_id, choice").eq("msg_id", m.id);
    const ids = [...new Set((v || []).map((x: any) => x.tg_id))];
    const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, grp").in("tg_id", ids) : { data: [] as any[] };
    return { ok: true, opts: p.options, list: (v || []).map((x: any) => { const s = (st || []).find((y: any) => y.tg_id === x.tg_id); return { c: x.choice, name: s?.full_name || "—", grp: s?.grp || null }; }) };
  }
  if (action === "app_polls") {
    if (!ctx.ad && !ctx.modRooms.size) return { error: "للمشرفين بس", status: 403 };
    const { data } = await db.from("polls").select("id, question, options, closes_at, closed, created_at, groups").order("created_at", { ascending: false }).limit(15);
    return { ok: true, list: data || [] };
  }
  if (action === "share_poll") {
    await needRoom(); needMod(room);
    const { data: p } = await db.from("polls").select("id, question").eq("id", String(P.poll_id || "")).maybeSingle();
    if (!p) return { error: "التصويت مو موجود", status: 404 };
    const d = await insertMsg(ctx, room, { body: p.question, topic: String(P.topic || "") || null, kind: "poll", ref: { t: "apoll", id: p.id } });
    return { ok: true, id: d.id };
  }
  return { error: "طلب غير معروف", status: 400 };
}

// ===== إرسال الرسائل المجدولة (كل دقيقة من pg_cron) =====
async function flush(onlyId?: number) {
  let q = db.from("chat_sched").select("*").lte("send_at", new Date().toISOString()).order("send_at").limit(30);
  if (onlyId) q = q.eq("id", onlyId);
  const { data } = await q;
  let sent = 0;
  for (const s of data || []) {
    await db.from("chat_sched").delete().eq("id", s.id);
    try {
      const user = { id: s.tg_id };
      const ctx = await context(user);
      if (!(await ctx.can(s.room)) || !ctx.name) continue;
      const pm = await perms(ctx, s.room); if (!pm.write) continue;
      const meta = s.media || {}, kind = meta.kind === "ann" && pm.mod ? "ann" : "msg";
      const media = s.media && !s.media.none ? { k: meta.k, t: meta.t, ext: meta.ext, name: meta.name, size: meta.size, mime: meta.mime, w: meta.w, h: meta.h, d: meta.d } : null;
      const mentions = await resolveMentions(s.room, meta.mids || []);
      await insertMsg(ctx, s.room, { body: s.body, media, reply_to: s.reply_to, topic: s.topic, kind, mentions });
      sent++;
    } catch (e) { console.error("flush", e); }
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return serve(req);
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("multipart/form-data")) {
    let form: FormData; try { form = await req.formData(); } catch { return json({ error: "الملف كبير أو الاتصال انقطع", retry: true }, 400); }
    const user = (await verifyTelegram(String(form.get("initData") || ""))) || (await verifyWebToken(String(form.get("webToken") || "")));
    if (!user) return json({ error: "سجّل دخول حتى تستخدم المحادثات" }, 403);
    return upload(form, await context(user));
  }
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body.action === "flush") {
    const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!s?.value || body.secret !== s.value) return json({ error: "unauthorized" }, 401);
    return json({ ok: true, sent: await flush() });
  }
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخول حتى تستخدم المحادثات" }, 403);
  try {
    const ctx = await context(user);
    const r: any = await handle(String(body.action || ""), ctx, body.payload || {});
    if (r?.error) { const { status, ...rest } = r; return json(rest, status || 400); }
    return json(r);
  } catch (e: any) { return json({ error: e?.message || "خطأ" }, e?.status || 500); }
});
