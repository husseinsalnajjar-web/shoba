// Supabase Edge Function: social — التعليقات مثل مواقع التواصل
// • رد على أي تعليق • لايك على التعليقات • منشن @ • متابعة البوست: كل اللي علّقوا يوصلهم إشعار بالتعليقات الجديدة
// • الجرس 🔔: كل إشعاراتك داخل التطبيق (منو علّق، منو رد، منو سوّى لايك، منو سوّى منشن)
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: "https://t.me/IT_AI_AB_bot/app" }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };

// ===== التحقق =====
const enc = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
async function verifyTelegram(initData: string) {
  if (!initData || !BOT_TOKEN) return null;
  const p = new URLSearchParams(initData); const hash = p.get("hash"); p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const hex = [...new Uint8Array(await hmac(await hmac(enc.encode("WebAppData"), BOT_TOKEN), dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash || Date.now() / 1000 - Number(p.get("auth_date") || 0) > 7 * 86400) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch { return null; }
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
async function verifyWebToken(t: string) {
  try { if (!t || !BOT_TOKEN) return null; const [p, sig] = String(t).split("."); if (!p || !sig) return null;
    if (b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p))) !== sig) return null;
    const d = JSON.parse(new TextDecoder().decode(unb64u(p))); if (!d.id || d.exp < Date.now() / 1000) return null; return { id: d.id };
  } catch { return null; }
}

// ===== التوصيل: إشعار الموبايل، وإذا ماكو يوصل بالبوت =====
async function pushTo(sub: any, text: string, url = SITE) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "البوصلة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 12 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}
async function deliver(to: number, text: string, url = SITE) {
  const { data: ps } = await db.from("push_subs").select("endpoint, p256dh, auth").eq("tg_id", to);
  let ok = false; for (const p of ps || []) if (await pushTo(p, text, url)) ok = true;
  if (ok) return "push";
  let chat = to;
  if (to < -1e13) { const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", to).maybeSingle(); if (!lk?.tg_id) return "none"; chat = Number(lk.tg_id); }
  if (!(chat > 0) || !BOT_TOKEN) return "none";
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, reply_markup: KB, disable_notification: false }) }).then((x) => x.json()).catch(() => null);
  return r?.ok ? "bot" : "none";
}
const short = (s: string, n: number) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
const HEAD: Record<string, (a: string, w: string) => string> = {
  comment: (a, w) => `💬 ${a} علّق على ${w}`, owner: (a, w) => `💬 ${a} علّق على ${w} اللي نشرته`, reply: (a) => `↩️ ${a} رد على تعليقك`,
  like: (a) => `❤️ ${a} عجبه تعليقك`, mention: (a) => `@ ${a} ذكرك بتعليق` };
// إشعار واحد لكل شخص: ينحفظ بالجرس دائماً، وإشعار الموبايل ما يتكرر لنفس البوست أكثر من مرة كل دقيقتين
async function notify(to: number, kind: string, actor: { id: number; name: string }, c: any, item: any) {
  if (!to || to === actor.id) return null;
  const what = c.kind === "ann" ? "إعلان" : item?.kind === "homework" ? "واجب" : "موعد";
  const title = short(item?.title || "", 70);
  const { data: last } = await db.from("notifs").select("id").eq("tg_id", to).eq("ref", String(c.ref)).gte("created_at", new Date(Date.now() - 120e3).toISOString()).limit(1);
  await db.from("notifs").insert({ tg_id: to, kind: kind === "owner" ? "comment" : kind, actor_id: actor.id, actor_name: actor.name, ref_kind: c.kind, ref: String(c.ref), comment_id: c.id,
    title, body: kind === "like" ? short(c.body, 120) : short(c.body, 200) });
  if (last?.length && kind !== "mention" && kind !== "reply") return "quiet";
  return deliver(to, `${HEAD[kind](actor.name, what)}\n«${title}»\n${short(c.body, 160)}`);
}
async function itemOf(kind: string, ref: string) {
  const { data } = await db.from(kind === "ann" ? "announcements" : "exams").select(kind === "ann" ? "id, title, created_by, groups, comments_all" : "id, title, kind, groups, comments_all").eq("id", ref).maybeSingle();
  return data as any;
}
async function grpOf(ids: number[]) {
  if (!ids.length) return new Map<number, string>();
  const [{ data: st }, { data: ad }] = await Promise.all([db.from("students").select("tg_id, grp").in("tg_id", ids), db.from("admins").select("tg_id").in("tg_id", ids)]);
  const m = new Map<number, string>(); for (const s of st || []) m.set(Number(s.tg_id), s.grp || ""); for (const a of ad || []) m.set(Number(a.tg_id), "*");
  return m;
}

// ===== من قاعدة البيانات: تعليق جديد أو رد =====
async function onComment(id: number, ev: string) {
  const { data: c } = await db.from("comments").select("id, kind, ref, tg_id, name, grp, body, is_admin, reply_to").eq("id", id).maybeSingle();
  if (!c) return { skip: "gone" };
  const item = await itemOf(c.kind, c.ref); const actor = { id: Number(c.tg_id), name: c.name || "واحد" };
  const done = new Set<number>([actor.id]); const out: any = {};
  if (c.reply_to) { const { data: p } = await db.from("comments").select("tg_id").eq("id", c.reply_to).maybeSingle(); const to = Number(p?.tg_id || 0);
    if (to && !done.has(to)) { done.add(to); out.reply = await notify(to, "reply", actor, c, item); } }
  if (ev !== "new") return out;
  if (c.kind === "ann" && item?.created_by) { const { data: ad } = await db.from("admins").select("tg_id").ilike("username", String(item.created_by)).maybeSingle();
    const to = Number(ad?.tg_id || 0); if (to && !done.has(to)) { done.add(to); out.owner = await notify(to, "owner", actor, c, item); } }
  // متابعين البوست: كل اللي علّقوا قبل (اللي يگدرون يشوفون هالتعليق)
  const { data: prev } = await db.from("comments").select("tg_id").eq("kind", c.kind).eq("ref", c.ref).neq("id", c.id);
  const ids = [...new Set((prev || []).map((x: any) => Number(x.tg_id)))].filter((x) => !done.has(x));
  const open = !!item?.comments_all || !!c.is_admin, G = open ? null : await grpOf(ids);
  let n = 0; for (const to of ids) { if (G && G.get(to) !== "*" && G.get(to) !== c.grp) continue; done.add(to); await notify(to, "comment", actor, c, item); n++; }
  out.followers = n; return out;
}

// ===== رسالة خاصة: إشعار فوري يفتح نفس المحادثة (إلا إذا هو فاتحها هسه) =====
async function onDm(id: number) {
  const { data: m } = await db.from("dm_messages").select("id, thread, sender, body, media").eq("id", id).maybeSingle(); if (!m) return { skip: 1 };
  const { data: t } = await db.from("dm_threads").select("a, b, status").eq("id", m.thread).maybeSingle(); if (!t) return { skip: 2 };
  const to = Number(t.a) === Number(m.sender) ? Number(t.b) : Number(t.a);
  const { data: vw } = await db.from("dm_reads").select("viewing_at").eq("thread", m.thread).eq("tg_id", to).maybeSingle();
  if (vw?.viewing_at && Date.now() - new Date(vw.viewing_at).getTime() < 35e3) return { skip: "viewing" };
  const { data: st } = await db.from("students").select("full_name, first_name").eq("tg_id", m.sender).maybeSingle();
  const nm = st?.full_name || st?.first_name || "واحد";
  const what = m.body ? short(m.body, 140) : m.media ? (/^sticker\./.test(m.media.name || "") ? "🎨 ملصق" : /^voice-/.test(m.media.name || "") ? "🎤 رسالة صوتية" : ({ image: "🖼️ صورة", video: "🎬 فيديو", audio: "🎵 ملف صوتي" } as any)[m.media.t] || "📎 " + (m.media.name || "ملف")) : "";
  const text = t.status === "pending" ? `✉️ طلب مراسلة من ${nm}\n${what}` : `💬 ${nm} (خاص)\n${what}`;
  return { sent: await deliver(to, text, SITE + "?dm=" + m.thread) };
}

// ===== الأشخاص اللي ينگدر منشنهم (نفس طريقة الخاص: هاش بدل الرقم) =====
async function people() {
  const [{ data: st }, { data: ad }] = await Promise.all([db.from("students").select("tg_id, full_name, first_name, grp").not("full_name", "is", null).limit(3000), db.from("admins").select("tg_id, role").not("tg_id", "is", null)]);
  const ids = [...new Set([...(st || []).map((x: any) => Number(x.tg_id))])];
  const { data: hs } = await db.rpc("dm_hashes", { ids });
  const roles = new Map((ad || []).map((a: any) => [Number(a.tg_id), a.role]));
  return (st || []).map((s: any) => ({ id: Number(s.tg_id), h: (hs as any)?.[String(s.tg_id)] as string, name: s.full_name || s.first_name, grp: s.grp, role: roles.get(Number(s.tg_id)) || null }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any = {}; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  if (b.action === "on_dm") {
    const { data: sec } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!sec?.value || b.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    try { return json({ ok: true, ...(await onDm(+b.id || 0)) }); } catch (e: any) { return json({ error: String(e?.message || e) }, 500); }
  }
  if (b.action === "on_comment") {
    const { data: sec } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!sec?.value || b.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    try { return json({ ok: true, ...(await onComment(+b.id || 0, String(b.ev || "new"))) }); } catch (e: any) { return json({ error: String(e?.message || e) }, 500); }
  }
  const user = (await verifyTelegram(b.initData)) || (await verifyWebToken(b.webToken));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);
  const uid = Number(user.id), P = b.payload || {};
  const nameOf = async () => { const { data } = await db.from("students").select("full_name, first_name").eq("tg_id", uid).maybeSingle(); return data?.full_name || data?.first_name || user.first_name || "واحد"; };
  try {
    switch (b.action) {
      case "meta": { // الردود واللايكات لتعليقات بوست واحد
        const kind = P.kind === "ann" ? "ann" : "exam", ref = String(P.ref || "");
        const { data: cs } = await db.from("comments").select("id, reply_to, mentions").eq("kind", kind).eq("ref", ref);
        const ids = (cs || []).map((c: any) => c.id);
        const { data: lk } = ids.length ? await db.from("comment_likes").select("comment_id, tg_id").in("comment_id", ids) : { data: [] as any[] };
        const likes: Record<string, number> = {}, mine: number[] = [];
        for (const l of lk || []) { likes[l.comment_id] = (likes[l.comment_id] || 0) + 1; if (Number(l.tg_id) === uid) mine.push(l.comment_id); }
        const replies: Record<string, number> = {}; for (const c of cs || []) if (c.reply_to) replies[c.id] = c.reply_to;
        const meId = new Set((cs || []).filter((c: any) => (c.mentions || []).map(Number).includes(uid)).map((c: any) => c.id));
        return json({ ok: true, replies, likes, mine, at_me: [...meId] });
      }
      case "reply": { // يربط تعليقي بالتعليق اللي رديت عليه (نفس البوست)
        const { data: c } = await db.from("comments").select("id, tg_id, kind, ref").eq("id", +P.id || 0).maybeSingle();
        const { data: p } = await db.from("comments").select("id, kind, ref").eq("id", +P.reply_to || 0).maybeSingle();
        if (!c || Number(c.tg_id) !== uid || !p || p.kind !== c.kind || p.ref !== c.ref) return json({ error: "ما يصير" }, 400);
        await db.from("comments").update({ reply_to: p.id }).eq("id", c.id); return json({ ok: true });
      }
      case "like": {
        const { data: c } = await db.from("comments").select("id, kind, ref, tg_id, body").eq("id", +P.id || 0).maybeSingle();
        if (!c) return json({ error: "التعليق مو موجود" }, 404);
        const { data: ex } = await db.from("comment_likes").select("comment_id").eq("comment_id", c.id).eq("tg_id", uid).maybeSingle();
        if (ex) await db.from("comment_likes").delete().eq("comment_id", c.id).eq("tg_id", uid);
        else { await db.from("comment_likes").insert({ comment_id: c.id, tg_id: uid });
          const job = (async () => notify(Number(c.tg_id), "like", { id: uid, name: await nameOf() }, c, await itemOf(c.kind, c.ref)))().catch(() => {});
          try { (globalThis as any).EdgeRuntime?.waitUntil?.(job); } catch { /* */ } }
        const { count } = await db.from("comment_likes").select("comment_id", { count: "exact", head: true }).eq("comment_id", c.id);
        return json({ ok: true, liked: !ex, n: count || 0 });
      }
      case "people": { const L = await people(); return json({ ok: true, people: L.filter((x) => x.id !== uid && x.h).map(({ id, ...x }) => x) }); }
      case "mention": { // بعد ما ينكتب التعليق: نحفظ المذكورين ونوصلهم إشعار
        const { data: c } = await db.from("comments").select("id, kind, ref, tg_id, body").eq("id", +P.id || 0).maybeSingle();
        if (!c || Number(c.tg_id) !== uid) return json({ error: "ما يصير" }, 400);
        const hs = (Array.isArray(P.hs) ? P.hs : []).map(String).slice(0, 10); if (!hs.length) return json({ ok: true, n: 0 });
        const L = await people(), to = L.filter((x) => hs.includes(x.h)).map((x) => x.id);
        await db.from("comments").update({ mentions: to }).eq("id", c.id);
        const item = await itemOf(c.kind, c.ref), actor = { id: uid, name: await nameOf() };
        for (const t of to) await notify(t, "mention", actor, c, item);
        return json({ ok: true, n: to.length });
      }
      case "notifs": {
        const { data } = await db.from("notifs").select("id, kind, actor_name, ref_kind, ref, comment_id, title, body, created_at, read_at").eq("tg_id", uid).order("id", { ascending: false }).limit(60);
        const { count } = await db.from("notifs").select("id", { count: "exact", head: true }).eq("tg_id", uid).is("read_at", null);
        return json({ ok: true, list: data || [], unread: count || 0 });
      }
      case "count": { const { count } = await db.from("notifs").select("id", { count: "exact", head: true }).eq("tg_id", uid).is("read_at", null); return json({ ok: true, unread: count || 0 }); }
      case "read": { let q = db.from("notifs").update({ read_at: new Date().toISOString() }).eq("tg_id", uid).is("read_at", null); if (P.id) q = q.eq("id", +P.id); await q; return json({ ok: true }); }
    }
    return json({ error: "unknown action" }, 400);
  } catch (e: any) { return json({ error: String(e?.message || e) }, 500); }
});
