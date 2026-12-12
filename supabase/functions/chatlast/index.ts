// Supabase Edge Function: chatlast — آخر رسالة بكل محادثة يملكها الطالب (لمعاينة قائمة المحادثات)
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-length, content-type",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";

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

// ===== آخر رسالة بكل محادثة يملكها الطالب (لمعاينة قائمة المحادثات) =====
// نفس قواعد دالة chat: شعبته (أو شعبة الممثل، والمالك الكل) + الشعب اللي انضم إلها بدعوة + كل المواد، وبدون المحادثات اللي محظور منها
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const active = (b: any) => b && (!b.until || new Date(b.until) > new Date());
async function lastFor(uid: number) {
  const [{ data: st }, { data: ad }, { data: mods }, { data: guest }, { data: bans }, { data: subs }] = await Promise.all([
    db.from("students").select("grp").eq("tg_id", uid).maybeSingle(),
    db.from("admins").select("role, section").eq("tg_id", uid).maybeSingle(),
    db.from("chat_mods").select("room").eq("tg_id", uid),
    db.from("chat_members").select("room").eq("tg_id", uid),
    db.from("chat_bans").select("room, kind, until").eq("tg_id", uid),
    db.from("subjects").select("id"),
  ]);
  const sec = st?.grp ? SEC[st.grp] : null, owner = ad?.role === "owner";
  const mySec = ad?.role === "rep" && ad.section ? +ad.section : sec;
  const secs: number[] = owner ? [1, 2, 3] : mySec ? [mySec] : [];
  const modRooms = new Set((mods || []).map((x: any) => x.room));
  const isMod = (room: string) => owner || !!ad || modRooms.has(room);
  const banned = new Set((bans || []).filter((b: any) => b.kind === "ban" && active(b)).map((b: any) => b.room));
  const office = ["head", "coord", "doctor"].includes(ad?.role || ""); // إدارة القسم والدكاترة: بدون محادثات الشعب
  const list = [...(office ? [] : secs.map((n) => "sec:" + n)), ...(office ? [] : (guest || []).map((x: any) => x.room).filter((r: string) => /^sec:[123]$/.test(r))), ...(subs || []).map((s: any) => "s:" + s.id)]
    .filter((r, i, a) => a.indexOf(r) === i && (!banned.has(r) || isMod(r)));
  if (!list.length) return [];
  const { data: pg } = await db.from("chat_ping").select("room, last_id").in("room", list);
  const ids = (pg || []).map((p: any) => +p.last_id).filter(Boolean);
  if (!ids.length) return [];
  const { data: lm } = await db.from("chat_messages").select("id, room, tg_id, name, body, media, kind, created_at, deleted").in("id", ids);
  return (lm || []).filter((m: any) => !m.deleted && list.includes(m.room)).map((m: any) => ({
    room: m.room, id: m.id, name: m.name, mine: m.tg_id === uid, kind: m.kind || "msg", created_at: m.created_at, body: String(m.body || "").slice(0, 120), mt: m.media?.t || null }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخول أول" }, 403);
  try { return json({ ok: true, last: await lastFor(Number(user.id)) }); }
  catch (e: any) { return json({ error: e?.message || "خطأ" }, 500); }
});
