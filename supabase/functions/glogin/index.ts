// Supabase Edge Function: glogin — الدخول للموقع بحساب Google (خيار إضافي، الطرق الثانية تبقى)
// أول مرة الطالب يربط حساب Google من حسابه، وبعدها يدخل بضغطة. الإيميل الجامعي المسلّم بالبوت يدخل مباشرة لحساب صاحبه.
// ما نخزن باسوردات. نخزن رقم حساب Google (sub) والإيميل بس، والإيميل ما يشوفه غير صاحبه.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const enc = new TextEncoder();
async function hmac(key: Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
// نفس توكن الموقع بدالة api و webreg
async function makeWebToken(u: any) {
  const p = b64u(enc.encode(JSON.stringify({ id: u.id, u: u.username || null, f: u.first_name || null, l: null, exp: Math.floor(Date.now() / 1000) + 180 * 86400 })));
  return p + "." + b64u(await hmac(enc.encode("web:" + BOT_TOKEN), p));
}
async function verifyWebToken(t: string): Promise<number | null> {
  try { if (!t || !BOT_TOKEN) return null; const [p, sig] = String(t).split("."); if (!p || !sig) return null;
    if (b64u(await hmac(enc.encode("web:" + BOT_TOKEN), p)) !== sig) return null;
    const d = JSON.parse(new TextDecoder().decode(unb64u(p))); return d.id && d.exp > Date.now() / 1000 ? Number(d.id) : null;
  } catch { return null; }
}
const setting = async (k: string) => String((await db.from("settings").select("value").eq("key", k).maybeSingle()).data?.value || "").trim();

// التوكن من Google نفسه: موقّع، لموقعنا بس (aud)، ونفس المحاولة اللي بداها هذا المتصفح (nonce)
async function google(b: any): Promise<{ sub: string; email: string; hd: string } | null> {
  const cid = await setting("google_client_id"), nonce = String(b.nonce || ""), tok = String(b.id_token || "");
  if (!cid || nonce.length < 16 || !tok || tok.length > 5000) return null;
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(tok)); if (!r.ok) return null;
  const t = await r.json().catch(() => null);
  if (!t || t.aud !== cid || !/^(https:\/\/)?accounts\.google\.com$/.test(String(t.iss)) || Number(t.exp) < Date.now() / 1000 || t.nonce !== nonce || String(t.email_verified) !== "true" || !t.sub || !t.email) return null;
  return { sub: String(t.sub), email: String(t.email).toLowerCase(), hd: String(t.hd || "").toLowerCase() };
}
// صاحب الحساب إذا بعده موجود (ممكن انحذف كحساب مكرر)
async function person(id: number) {
  const { data: s, error } = await db.from("students").select("tg_id, username, first_name").eq("tg_id", id).maybeSingle(); if (error) throw new Error(error.message);
  if (s) return { id, username: s.username, first_name: s.first_name };
  if (id < 0) return null;
  const { data: a, error: e2 } = await db.from("app_users").select("tg_id, username, first_name").eq("tg_id", id).maybeSingle(); if (e2) throw new Error(e2.message);
  return a ? { id, username: a.username, first_name: a.first_name } : null;
}
const isAdmin = async (id: number) => { const { data, error } = await db.from("admins").select("tg_id").eq("tg_id", id).limit(1); return !!error || !!data?.length; };
async function notify(id: number, text: string) {
  let chat = id; if (id < 0) { const { data } = await db.from("tg_links").select("tg_id").eq("web_id", id).maybeSingle(); if (!data?.tg_id) return; chat = Number(data.tg_id); }
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }) }).catch(() => null);
}
async function save(uid: number, g: { sub: string; email: string }) {
  const d = await db.from("google_links").delete().eq("uid", uid).neq("sub", g.sub); if (d.error) return false; // حساب Google واحد لكل طالب
  const { error } = await db.from("google_links").upsert({ sub: g.sub, uid, email: g.email, linked_at: new Date().toISOString() }, { onConflict: "sub" });
  if (error) console.error("glogin link", error.message); return !error;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any = {}; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  try {
    // الرقم مو سر: ينكتب برابط Google. mode = on للكل، غيرها للتجربة بس
    if (b.action === "config") return json({ ok: true, cid: await setting("google_client_id"), on: (await setting("google_login")) === "on" });

    if (b.action === "login") {
      const g = await google(b); if (!g) return json({ error: "ما گدرنا نتأكد من حساب Google، جرّب مرة ثانية" }, 401);
      const { data: lk, error } = await db.from("google_links").select("uid").eq("sub", g.sub).maybeSingle(); if (error) throw new Error(error.message);
      if (lk) { const p = await person(Number(lk.uid)); if (p) return json({ ok: true, token: await makeWebToken(p) });
        await db.from("google_links").delete().eq("sub", g.sub); }
      // الإيميل الجامعي: البوت سلّمه لصاحبه، فنعرف حسابه. المشرفين لازم يربطون بنفسهم أول مرة
      if (/(^|\.)uobabylon\.edu\.iq$/.test(g.hd)) {
        const { data: e } = await db.from("edu_accounts").select("tg_id, answer").eq("email", g.email).maybeSingle();
        const id = Number(e?.tg_id || 0);
        if (id && e!.answer !== "wrong") {
          if (await isAdmin(id)) return json({ error: "حسابك بيه صلاحيات، فادخل برمز البوت أول مرة واربط حساب Google من «حسابي»", nolink: true }, 404);
          const p = await person(id);
          if (p) { const { data: has } = await db.from("google_links").select("sub").eq("uid", id).maybeSingle(); if (!has) await save(id, g);
            return json({ ok: true, token: await makeWebToken(p) }); }
        }
      }
      return json({ error: "حساب Google هذا بعده مو مربوط. ادخل أو سجّل مرة وحدة، وبعدها نربطه بحسابك", nolink: true, email: g.email }, 404);
    }

    const uid = await verifyWebToken(b.webToken); if (!uid) return json({ error: "سجّل دخولك أول" }, 401);
    if (b.action === "status") { const { data } = await db.from("google_links").select("email").eq("uid", uid).maybeSingle(); return json({ ok: true, email: data?.email || null }); }
    if (b.action === "unlink") { const { error } = await db.from("google_links").delete().eq("uid", uid); return error ? json({ error: "ما گدرنا نفك الربط، جرّب مرة ثانية" }, 500) : json({ ok: true }); }
    if (b.action === "link") {
      const g = await google(b); if (!g) return json({ error: "ما گدرنا نتأكد من حساب Google، جرّب مرة ثانية" }, 401);
      if (!(await person(uid)) && !(await isAdmin(uid))) return json({ error: "ما لگينا حسابك" }, 404);
      const { data: lk, error } = await db.from("google_links").select("uid").eq("sub", g.sub).maybeSingle(); if (error) throw new Error(error.message);
      if (lk && Number(lk.uid) === uid) return json({ ok: true, email: g.email });
      if (lk && (await person(Number(lk.uid)))) return json({ error: "حساب Google هذا مربوط بحساب ثاني. اختار غيره أو ادخل بيه" }, 409);
      if (!(await save(uid, g))) return json({ error: "ما گدرنا نربطه، جرّب مرة ثانية" }, 500);
      await notify(uid, `🔗 تم ربط حساب Google (${g.email}) بحسابك في البوصلة، ويمكنك الدخول به من المتصفح.\n\nإذا لم تفعل ذلك أنت، فافتح البوصلة من المتصفح ← «حسابي» وألغِ الربط، ثم سجّل الخروج من كل الأجهزة.`);
      return json({ ok: true, email: g.email });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) { console.error("glogin", String(e)); return json({ error: "صار خطأ، جرّب مرة ثانية" }, 500); }
});
