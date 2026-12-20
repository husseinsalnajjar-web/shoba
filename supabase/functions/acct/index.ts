// Supabase Edge Function: acct — حسابين بنفس الاسم (الطالب يختار ويحذف واحد)
// نفس الكروب + نفس أول 3 كلمات من الاسم. الاسم الثلاثي ما يتشابه، فيحذف مباشرة اللي يختاره الطالب.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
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
const tgApi = (m: string, b: any) => fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()).catch(() => null);

const normName = (s: string) => String(s || "").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim().split(/\s+/).slice(0, 3).join(" ");
async function dupFind(uid: number) {
  const { data: me } = await db.from("students").select("tg_id, full_name, username, grp").eq("tg_id", uid).maybeSingle();
  if (!me?.full_name || !me.grp) return { me: null as any, list: [] as any[] };
  // المالك معفي: يگدر يبقى عنده أكثر من حساب
  { const { data: ad } = await db.from("admins").select("role").eq("tg_id", uid).maybeSingle(); if (ad?.role === "owner") return { me: null as any, list: [] as any[] }; }
  const k = normName(me.full_name); if (k.split(" ").length < 2) return { me, list: [] };
  const { data: same } = await db.from("students").select("tg_id, full_name, username, grp, updated_at").eq("grp", me.grp).neq("tg_id", uid);
  const C = (same || []).filter((x: any) => normName(x.full_name) === k);
  if (!C.length) return { me, list: [] };
  const { data: lk } = await db.from("tg_links").select("web_id, tg_id").or(`web_id.eq.${uid},tg_id.eq.${uid}`);
  const linked = new Set((lk || []).flatMap((x: any) => [Number(x.web_id), Number(x.tg_id)]));
  const { data: hs } = await db.rpc("dm_hashes", { ids: C.map((x: any) => Number(x.tg_id)) });
  const un = (x: any) => String(x || "").toLowerCase();
  return { me, list: C.map((x: any) => ({ id: Number(x.tg_id), h: (hs as any)?.[String(x.tg_id)] as string, name: x.full_name, username: x.username, kind: Number(x.tg_id) > 0 ? "tg" : "web", at: x.updated_at,
    // الحذف المباشر فقط للحساب المربوط أو بنفس اليوزر. غيره يحتاج موافقة المالك (حتى ما أحد يحذف حساب غيره باسمه)
    sure: linked.has(Number(x.tg_id)) || (!!me.username && un(me.username) === un(x.username)) })) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {}; try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);
  const uid = Number(user.id), A = String(body.action || ""), P = body.payload || {};
  if (A === "dup_check") {
    const { me, list } = await dupFind(uid);
    return json({ ok: true, me: me ? { name: me.full_name, username: me.username, kind: uid > 0 ? "tg" : "web" } : null, list: list.map(({ id, ...x }) => x) });
  }
  if (A === "dup_delete") {
    const { me, list } = await dupFind(uid); if (!me || !list.length) return json({ error: "ماكو حساب ثاني بنفس اسمك" }, 400);
    if (P.which === "me") { const keep = list.find((x) => x.h === String(P.keep || "")) || list[0];
      const { error } = await db.rpc("dup_acct_delete", { victim: uid, by_id: uid, kept: keep.id }); if (error) return json({ error: error.message }, 500);
      return json({ ok: true, deleted: "me" }); }
    const o = list.find((x) => x.h === String(P.which || "")); if (!o) return json({ error: "ما لگينا الحساب" }, 404);
    if (o.sure) { const { error } = await db.rpc("dup_acct_delete", { victim: o.id, by_id: uid, kept: uid }); if (error) return json({ error: error.message }, 500);
      return json({ ok: true, deleted: "other" }); }
    // اليوزرين مختلفين: ممكن يكون شخص ثاني بنفس الاسم، فالمالك يتأكد قبل الحذف
    const { data: own } = await db.from("admins").select("tg_id").eq("role", "owner").not("tg_id", "is", null);
    const text = `👥 طلب حذف حساب مكرر\n${me.full_name} (مجموعة ${me.grp}) ${me.username ? "@" + me.username : ""} يريد البقاء في هذا الحساب وحذف:\n${o.name} ${o.username ? "@" + o.username : "(بدون يوزر)"} — ${o.kind === "tg" ? "حساب تلي" : "حساب موقع"}\nاسما المستخدم مختلفان، تأكد أنه الشخص نفسه قبل الحذف.`;
    for (const a of own || []) await tgApi("sendMessage", { chat_id: a.tg_id, text });
    return json({ ok: true, deleted: null, pending: true });
  }
  return json({ error: "unknown action" }, 400);
});
