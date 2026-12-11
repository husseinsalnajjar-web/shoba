// Supabase Edge Function: cmnotify — إشعار التعليقات
// • واحد علّق على إعلانك ← يوصلك إشعار • واحد رد على تعليقك ← يوصلك إشعار
// إشعار الموبايل أولاً، وإذا ماكو إشعارات مفعّلة يوصل برسالة من البوت
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: "https://t.me/IT_AI_AB_bot/app" }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

async function pushTo(sub: any, text: string) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "البوصلة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 12 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}
async function deliver(to: number, text: string) {
  const { data: ps } = await db.from("push_subs").select("endpoint, p256dh, auth").eq("tg_id", to);
  let ok = false; for (const p of ps || []) if (await pushTo(p, text)) ok = true;
  if (ok) return "push";
  let chat = to; // حساب الموقع: نوصّل لحساب التلي المربوط بيه
  if (to < -1e13) { const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", to).maybeSingle(); if (!lk?.tg_id) return "none"; chat = Number(lk.tg_id); }
  if (!(chat > 0) || !BOT_TOKEN) return "none";
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, reply_markup: KB }) }).then((x) => x.json()).catch(() => null);
  return r?.ok ? "bot" : "none";
}
const short = (s: string, n: number) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };

Deno.serve(async (req) => {
  let b: any = {}; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const { data: sec } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
  if (!sec?.value || b.secret !== sec.value) return json({ error: "unauthorized" }, 401);
  const { data: c } = await db.from("comments").select("id, kind, ref, tg_id, name, body, reply_to").eq("id", +b.id || 0).maybeSingle();
  if (!c) return json({ skip: "gone" });
  const what = c.kind === "ann" ? "إعلان" : "موعد";
  const { data: item } = await db.from(c.kind === "ann" ? "announcements" : "exams").select(c.kind === "ann" ? "title, created_by" : "title").eq("id", c.ref).maybeSingle();
  const out: Record<string, string> = {};
  const sent = new Set<number>([Number(c.tg_id)]);
  // رد على تعليق: صاحب التعليق الأصلي
  if (c.reply_to) {
    const { data: p } = await db.from("comments").select("tg_id").eq("id", c.reply_to).maybeSingle();
    const to = Number(p?.tg_id || 0);
    if (to && !sent.has(to)) { sent.add(to); out.reply = await deliver(to, `↩️ ${c.name} رد على تعليقك\nعلى ${what}: ${short(item?.title || "", 60)}\n${short(c.body, 160)}`); }
  }
  // تعليق جديد على إعلان: الناشر (مرة وحدة، مو ويا الرد)
  if (b.ev === "new" && c.kind === "ann" && item?.created_by) {
    const { data: ad } = await db.from("admins").select("tg_id, notify_tg").ilike("username", String(item.created_by)).maybeSingle();
    const to = Number(ad?.tg_id || 0);
    if (to && !sent.has(to)) { sent.add(to); out.owner = await deliver(to, `💬 ${c.name} علّق على إعلانك\n«${short(item.title, 60)}»\n${short(c.body, 160)}`); }
  }
  return json({ ok: true, ...out });
});
