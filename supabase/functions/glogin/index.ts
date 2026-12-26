// Supabase Edge Function: glogin — الدخول للموقع بالإيميل: رمز يوصل على الإيميل، أو حساب Google (خيارات إضافية، الطرق الثانية تبقى)
// أول مرة الطالب يربط إيميله من حسابه، وبعدها يدخل بيه. الإيميل الجامعي المسلّم بالبوت يدخل مباشرة لحساب صاحبه.
// ما نخزن باسوردات. نخزن رقم حساب Google (أو mail:الإيميل) والإيميل بس، والإيميل ما يشوفه غير صاحبه.
// الرسائل يدزها سكربت Google Apps Script (mailer.gs) لأنه مجاني: حده حوالي 100 رسالة باليوم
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
async function verifyTelegram(initData: string): Promise<number | null> {
  try { if (!initData || !BOT_TOKEN) return null;
    const p = new URLSearchParams(initData); const hash = p.get("hash"); p.delete("hash");
    const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
    const hex = [...(await hmac(await hmac(enc.encode("WebAppData"), BOT_TOKEN), dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== hash || Date.now() / 1000 - Number(p.get("auth_date") || 0) > 7 * 86400) return null;
    return Number(JSON.parse(p.get("user") || "null")?.id) || null;
  } catch { return null; }
}
const setting = async (k: string) => String((await db.from("settings").select("value").eq("key", k).maybeSingle()).data?.value || "").trim();

// التوكن من Google نفسه: موقّع، لموقعنا بس (aud)، ونفس المحاولة اللي بداها هذا المتصفح (nonce)
type Ident = { sub: string; email: string; uni: boolean; own: boolean }; // uni = إيميل الجامعة، own = صاحب الإيميل متأكدين منه
const UNI = /(^|[.@])uobabylon\.edu\.iq$/;
async function google(b: any): Promise<Ident | null> {
  const cid = await setting("google_client_id"), nonce = String(b.nonce || ""), tok = String(b.id_token || "");
  if (!cid || nonce.length < 16 || !tok || tok.length > 5000) return null;
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(tok)); if (!r.ok) return null;
  const t = await r.json().catch(() => null);
  if (!t || t.aud !== cid || !/^(https:\/\/)?accounts\.google\.com$/.test(String(t.iss)) || Number(t.exp) < Date.now() / 1000 || t.nonce !== nonce || String(t.email_verified) !== "true" || !t.sub || !t.email) return null;
  const email = String(t.email).toLowerCase(), hd = String(t.hd || "").toLowerCase();
  return { sub: String(t.sub), email, uni: UNI.test(hd), own: !!hd || /@gmail\.com$/.test(email) };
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
  const d = await db.from("google_links").delete().eq("uid", uid).neq("sub", g.sub); if (d.error) return false; // إيميل واحد لكل طالب
  const { error } = await db.from("google_links").upsert({ sub: g.sub, uid, email: g.email, linked_at: new Date().toISOString() }, { onConflict: "sub" });
  if (error) console.error("glogin link", error.message); return !error;
}

// منو صاحب هذا الإيميل؟ المربوط أول، وبعده الإيميل الجامعي اللي سلّمه البوت لصاحبه (المشرفين لازم يربطون بنفسهم أول مرة)
async function linkOf(g: Ident) {
  const q = async (k: string, v: string) => { const { data, error } = await db.from("google_links").select("sub, uid").eq(k, v).maybeSingle(); if (error) throw new Error(error.message); return data; };
  return (await q("sub", g.sub)) || (g.own ? await q("email", g.email) : null);
}
async function resolve(g: Ident): Promise<{ p?: any; linked?: boolean; admin?: boolean }> {
  const lk = await linkOf(g);
  if (lk) { const p = await person(Number(lk.uid)); if (p) return { p, linked: true }; await db.from("google_links").delete().eq("sub", lk.sub); }
  if (!g.uni) return {};
  const { data: e } = await db.from("edu_accounts").select("tg_id, answer").eq("email", g.email).maybeSingle(), id = Number(e?.tg_id || 0);
  if (!id || e!.answer === "wrong") return {};
  if (await isAdmin(id)) return { admin: true };
  const p = await person(id); return p ? { p } : {};
}
async function signIn(g: Ident) {
  const r = await resolve(g);
  if (r.p) { if (!r.linked) { const { data: has } = await db.from("google_links").select("sub").eq("uid", r.p.id).maybeSingle(); if (!has) await save(r.p.id, g); }
    return json({ ok: true, token: await makeWebToken(r.p) }); }
  if (r.admin) return json({ error: "حسابك بيه صلاحيات، فادخل برمز البوت أول مرة واربط حساب Google من «حسابي»", nolink: true }, 404);
  return json({ error: "حساب Google هذا بعده مو مربوط. ادخل أو سجّل مرة وحدة، وبعدها نربطه بحسابك", nolink: true, email: g.email }, 404);
}
async function linkTo(uid: number, g: Ident) {
  if (!(await person(uid)) && !(await isAdmin(uid))) return json({ error: "ما لگينا حسابك" }, 404);
  const lk = await linkOf(g);
  if (lk && Number(lk.uid) === uid) return json({ ok: true, email: g.email });
  if (lk && (await person(Number(lk.uid)))) return json({ error: "هذا الإيميل مربوط بحساب ثاني. اختار غيره أو ادخل بيه" }, 409);
  if (lk) await db.from("google_links").delete().eq("sub", lk.sub);
  if (!(await save(uid, g))) return json({ error: "ما گدرنا نربطه، جرّب مرة ثانية" }, 500);
  await notify(uid, `🔗 تم ربط الإيميل ${g.email} بحسابك في البوصلة، ويمكنك الدخول به من المتصفح.\n\nإذا لم تفعل ذلك أنت، فافتح «حسابي» في البوصلة وألغِ الربط، ثم سجّل الخروج من كل الأجهزة.`);
  return json({ ok: true, email: g.email });
}

// ===== رمز الإيميل =====
const mailIdent = (email: string): Ident => ({ sub: "mail:" + email, email, uni: UNI.test(email), own: true });
const codeHash = async (rid: string, code: string) => b64u(await hmac(enc.encode("mail:" + BOT_TOKEN), rid + ":" + code));
async function mailSend(b: any, uid: number | null, ip: string) {
  const link = b.do === "link", email = String(b.email || "").trim().toLowerCase();
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) || email.length > 120) return json({ error: "الإيميل مو صحيح، تأكد من كتابته" }, 400);
  if (link && !uid) return json({ error: "سجّل دخولك أول" }, 401);
  const url = await setting("mailer_url"), key = await setting("mailer_key"); if (!url || !key) return json({ error: "الدخول بالإيميل مو مفعّل هسه" }, 503);
  const now = Date.now();
  await db.from("mail_codes").delete().lt("at", new Date(now - 2 * 864e5).toISOString());
  const { data: day, error } = await db.from("mail_codes").select("email, uid, ip, sent, at").gte("at", new Date(now - 864e5).toISOString()); if (error) throw new Error(error.message);
  const L = day || [], mine = L.filter((x: any) => x.email === email), ago = (x: any) => now - Date.parse(x.at), sent = L.filter((x: any) => x.sent).length;
  if (mine.some((x: any) => ago(x) < 60e3)) return json({ error: "انتظر دقيقة قبل ما تطلب رمز ثاني" }, 429);
  if (mine.length >= 6 || (link && L.filter((x: any) => Number(x.uid) === uid).length >= 6) || (ip && L.filter((x: any) => x.ip === ip && ago(x) < 36e5).length >= 25)) return json({ error: "محاولات كثيرة، جرّب بعدين" }, 429);
  if (sent >= (link ? 70 : 95)) return json({ error: "رسائل اليوم خلصت، ادخل برمز البوت أو جرّب باچر" }, 429); // نخلي حصة للي يريد يدخل
  const known = link || !!(await resolve(mailIdent(email))).p, rid = crypto.randomUUID(), code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const ins = await db.from("mail_codes").insert({ rid, email, uid: link ? uid : null, hash: await codeHash(rid, code), exp: new Date(now + 10 * 60e3).toISOString(), ip, sent: known }); if (ins.error) throw new Error(ins.error.message);
  if (known) { // الإيميل غير المعروف: نفس الجواب بدون إرسال، حتى محد يعرف منو مسجّل
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, to: email, code, link }), signal: AbortSignal.timeout(25e3) }).then((x) => x.json()).catch((e) => ({ error: String(e) }));
    if (!r?.ok) { console.error("glogin mail", String(r?.error || "").slice(0, 200)); await db.from("mail_codes").update({ sent: false }).eq("rid", rid); return json({ error: "ما گدرنا ندز الرمز، جرّب بعد دقيقة أو ادخل برمز البوت" }, 502); }
  }
  return json({ ok: true, rid });
}
async function mailVerify(b: any, uid: number | null) {
  const rid = String(b.rid || ""), code = String(b.code || "").replace(/\D/g, ""), no = () => json({ error: "الرمز غلط أو منتهي" }, 400);
  if (!/^[0-9a-f-]{36}$/.test(rid) || code.length !== 6) return no();
  const { data: c, error } = await db.from("mail_codes").select("*").eq("rid", rid).maybeSingle(); if (error) throw new Error(error.message);
  if (!c || !c.sent || Date.parse(c.exp) < Date.now() || c.tries >= 5) return no();
  const up = await db.from("mail_codes").update({ tries: c.tries + 1 }).eq("rid", rid).eq("tries", c.tries).select("rid"); if (up.error || !up.data?.length) return no(); // محاولتين بنفس اللحظة تنحسب وحدة
  if (c.hash !== (await codeHash(rid, code))) return no();
  if (c.uid && Number(c.uid) !== uid) return json({ error: "سجّل دخولك أول" }, 401);
  const used = await db.from("mail_codes").update({ exp: new Date(0).toISOString() }).eq("rid", rid).eq("exp", c.exp).select("rid"); if (used.error || !used.data?.length) return no(); // مرة وحدة بس
  return c.uid ? linkTo(uid!, mailIdent(c.email)) : signIn(mailIdent(c.email));
}
// السكربت يسجّل نفسه: نتأكد من Google إنه من حساب الإيميل المحدد بالإعدادات، فما ينكتب أي سر باليد
async function mailerRegister(b: any) {
  const r = await fetch("https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + encodeURIComponent(String(b.oauth || ""))); if (!r.ok) return json({ error: "حساب Google غير معروف" }, 401);
  const t = await r.json(), want = (await setting("mailer_email")) || (await setting("classroom_email"));
  if (!want || String(t.email || "").toLowerCase() !== want.toLowerCase() || String(t.email_verified) !== "true") return json({ error: "هذا الحساب غير مسموح" }, 403);
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(b.url)) || !/^[\w-]{32,100}$/.test(String(b.key))) return json({ error: "رابط غير صالح" }, 400);
  for (const [key, value] of [["mailer_url", b.url], ["mailer_key", b.key]]) { const { error } = await db.from("settings").upsert({ key, value }); if (error) throw new Error(error.message); }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any = {}; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  try {
    // الرقم مو سر: ينكتب برابط Google. mode = on للكل، غيرها للتجربة بس
    if (b.action === "config") return json({ ok: true, cid: await setting("google_client_id"), on: (await setting("google_login")) === "on", mail: !!(await setting("mailer_url")), mail_on: (await setting("mail_login")) === "on" });
    if (b.action === "mailer_register") return await mailerRegister(b);

    if (b.action === "login") {
      const g = await google(b); if (!g) return json({ error: "ما گدرنا نتأكد من حساب Google، جرّب مرة ثانية" }, 401);
      return await signIn(g);
    }

    const uid = (await verifyTelegram(b.initData)) || (await verifyWebToken(b.webToken));
    if (b.action === "mail_send") return await mailSend(b, uid, (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45));
    if (b.action === "mail_verify") return await mailVerify(b, uid);
    if (!uid) return json({ error: "سجّل دخولك أول" }, 401);
    if (b.action === "status") { const { data } = await db.from("google_links").select("email, sub").eq("uid", uid).maybeSingle(); return json({ ok: true, email: data?.email || null, google: !!data && !String(data.sub).startsWith("mail:") }); }
    if (b.action === "unlink") { const { error } = await db.from("google_links").delete().eq("uid", uid); return error ? json({ error: "ما گدرنا نفك الربط، جرّب مرة ثانية" }, 500) : json({ ok: true }); }
    if (b.action === "link") {
      const g = await google(b); if (!g) return json({ error: "ما گدرنا نتأكد من حساب Google، جرّب مرة ثانية" }, 401);
      return await linkTo(uid, g);
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) { console.error("glogin", String(e)); return json({ error: "صار خطأ، جرّب مرة ثانية" }, 500); }
});
