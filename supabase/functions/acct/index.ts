// Supabase Edge Function: acct — حسابين بنفس الاسم (الطالب يختار ويحذف واحد)
// منو يعتبر حساب ثاني: دالة acct_dups بالقاعدة (نفس الاسم الثلاثي، حتى لو الكروب مختلف). المالك مستثنى.
// إذا اختار حساب الموقع: التلي يفتحله حسابه المختار (dup_open) أو يرجع لحساب التلي (dup_back).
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

const makeWebToken = async (u: any) => { const p = b64u(enc.encode(JSON.stringify({ id: u.tg_id, u: u.username || null, f: u.first_name || null, l: null, exp: Math.floor(Date.now() / 1000) + 180 * 86400 })));
  return p + "." + b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p))); };
async function dupFind(uid: number) {
  const { data: me } = await db.from("students").select("tg_id, full_name, username, grp").eq("tg_id", uid).maybeSingle();
  if (!me?.full_name) return { me: null as any, list: [] as any[] };
  const { data: C, error } = await db.rpc("acct_dups", { p_uid: uid }); if (error) throw new Error(error.message);
  if (!C?.length) return { me, list: [] as any[] };
  const { data: hs } = await db.rpc("dm_hashes", { ids: C.map((x: any) => Number(x.tg_id)) });
  // الحذف المباشر فقط للحساب المربوط أو بنفس اليوزر. غيره يحتاج موافقة المالك (حتى ما أحد يحذف حساب غيره باسمه)
  return { me, list: C.map((x: any) => ({ id: Number(x.tg_id), h: (hs as any)?.[String(x.tg_id)] as string, name: x.full_name, username: x.username, grp: x.grp, kind: Number(x.tg_id) > 0 ? "tg" : "web", at: x.updated_at, sure: !!x.sure })) };
}
const keptOf = async (uid: number) => { const { data } = await db.rpc("dup_kept", { p_uid: uid }); return Array.isArray(data) ? data[0] || null : null; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {}; try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const tgu = await verifyTelegram(body.initData), user = tgu || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);
  const uid = Number(user.id), A = String(body.action || ""), P = body.payload || {};
  if (A === "dup_check") {
    const { me, list } = await dupFind(uid);
    const k = !me && tgu ? await keptOf(uid) : null;
    return json({ ok: true, kept: k ? { name: k.full_name, username: k.username, grp: k.grp } : undefined, me: me ? { name: me.full_name, username: me.username, grp: me.grp, kind: uid > 0 ? "tg" : "web" } : null, list: list.map(({ id, ...x }) => x) });
  }
  // اختار حساب الموقع وفتح من التلي: نفتحله حسابه المختار بالمتصفح، أو يرجع لحساب التلي
  if (A === "dup_open" || A === "dup_back") {
    const k = tgu ? await keptOf(uid) : null; if (!k) return json({ error: "ما لگينا حساب ثاني" }, 404);
    if (A === "dup_open") return json({ ok: true, token: await makeWebToken(k) });
    const { data, error } = await db.rpc("dup_back", { p_uid: uid, p_user: tgu.username || null }); if (error || !data) return json({ error: "ما گدرنا نرجعه، جرّب مرة ثانية" }, 500);
    return json({ ok: true });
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
