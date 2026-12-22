// Supabase Edge Function: webreg — تسجيل وتعديل يوزر الموقع (بدون تيليكرام) مع التحقق الفعلي من وجود اليوزر على تيليكرام
// + إذا اليوزر مسجّل قبل: ندز رمز تأكيد للحساب عن طريق البوت، والطالب يكتبه ويدخل لنفس حسابه
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const enc = new TextEncoder();

async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uDec = (s: string) => {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function makeWebToken(u: any) {
  const p = b64u(enc.encode(JSON.stringify({ id: u.id, u: u.username || null, f: u.first_name || null, l: null, exp: Math.floor(Date.now() / 1000) + 180 * 86400 })));
  const sig = b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p)));
  return p + "." + sig;
}

async function verifyWebToken(tok: string): Promise<any | null> {
  try {
    const [p, sig] = String(tok || "").split(".");
    if (!p || !sig) return null;
    const expSig = b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p)));
    if (sig !== expSig) return null;
    const data = JSON.parse(new TextDecoder().decode(b64uDec(p)));
    if (!data || !data.id || (data.exp && data.exp < Math.floor(Date.now() / 1000))) return null;
    return data;
  } catch {
    return null;
  }
}

async function verifyTelegram(initData: string) {
  if (!initData || !BOT_TOKEN) return null;
  const p = new URLSearchParams(initData); const hash = p.get("hash"); p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), BOT_TOKEN);
  const hex = [...new Uint8Array(await hmac(secret, dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch { return null; }
}
// مفتاح رابط التأكيد من التطبيق (ما يكشف الرمز نفسه)
async function wlKey(code: string) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("wl:" + code + ":" + BOT_TOKEN.slice(-12))))].slice(0, 10).map((x) => x.toString(16).padStart(2, "0")).join(""); }
// ===== تنبيه للمالك: طالب صار عنده حسابين بنفس الاسم الثلاثي =====
async function dupAlert(uid: number) {
  try {
    const { data } = await db.rpc("dup_accounts", { uid });
    if (!data || !data.length) return;
    const { data: me } = await db.from("students").select("full_name, username, grp").eq("tg_id", uid).maybeSingle();
    const k = (a: any) => `• ${a.full_name || "—"}${a.username ? " (@" + a.username + ")" : ""}${a.grp ? " — كروب " + a.grp : ""} ${Number(a.tg_id) < 0 ? "[موقع]" : "[تلي]"}`;
    const txt = `👥 حسابان بالاسم نفسه\n${k({ ...me, tg_id: uid })} ← جديد\n${data.map(k).join("\n")}\n\nإذا كان الطالب نفسه فلا مشكلة، وإذا انتحل أحدٌ اسمه فاحظره من السجل الأمني.`;
    await fetch(`https://api.telegram.org/bot${Deno.env.get("BOT_TOKEN")}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: 8967455718, text: txt }) });
    await db.from("security_log").insert({ kind: "dup_name", uid, fn: "acct", detail: (me?.full_name || "") + " ⇄ " + data.map((a: any) => a.tg_id).join(",") });
  } catch { /* */ }
}
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then((r) => r.json()).catch(() => null);
}

// التحقق الرسمي من صيغة يوزر تيليكرام (5-32 حرف، يبدأ بحرف، لا ينتهي بـ _، بدون __، مو بوت)
function validateUsernameSyntax(u: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_]{3,30}[A-Za-z0-9]$/.test(u) || /__/.test(u)) {
    return "يوزر تيليكرام غير صحيح: لازم 5 إلى 32 حرف إنگليزي، يبدأ بحرف، بدون __ أو _ بالنهاية";
  }
  if (/bot$/i.test(u)) return "ما يصير تسجّل يوزر بوت، اكتب يوزرك الشخصي بتيليكرام";
  return null;
}

// التحقق الفعلي من وجود الحساب على تيليكرام عبر صفحة t.me العامة
async function verifyTelegramExists(u: string): Promise<{ ok: boolean; error?: string; verified?: boolean }> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(`https://t.me/${encodeURIComponent(u)}`, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; BawsalaBot/1.0)" },
    });
    clearTimeout(t);
    if (!r.ok) return { ok: true, verified: false };
    const html = await r.text();
    const hasTitle = /class="tgme_page_title"/.test(html);
    if (!hasTitle) {
      return { ok: false, error: `اليوزر @${u} غير موجود على تيليكرام — تأكد من كتابته صح بدون أخطاء` };
    }
    const extraM = html.match(/class="tgme_page_extra"[^>]*>([\s\S]*?)<\/div>/i);
    const extra = extraM ? extraM[1].toLowerCase() : "";
    if (/subscriber|member|online/.test(extra)) {
      return { ok: false, error: `اليوزر @${u} قناة أو كروب مو حساب شخصي — اكتب يوزرك الشخصي` };
    }
    return { ok: true, verified: true };
  } catch {
    // إذا t.me ما رد مؤقتاً، نسمح بصيغة صحيحة بدل تعطيل التسجيل
    return { ok: true, verified: false };
  }
}

const SECG: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };

// وين نوصل رسالة البوت لصاحب هذا الحساب؟
async function chatOf(acct: any): Promise<number | null> {
  if (Number(acct.tg_id) > 0) return Number(acct.tg_id);
  const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", acct.tg_id).maybeSingle();
  if (lk?.tg_id) return Number(lk.tg_id);
  for (const t of ["app_users", "subscribers"]) {
    const { data } = await db.from(t).select("tg_id").ilike("username", acct.username).gt("tg_id", 0).limit(1);
    if (data && data.length) return Number(data[0].tg_id);
  }
  return null;
}

// اليوزر مسجّل قبل: ندز رمز تأكيد بالبوت للحساب، والدخول يصير لنفس الحساب بعد ما يكتب الرمز
async function confirmExisting(acct: any) {
  const chat = await chatOf(acct);
  const noBot = "هذا اليوزر مسجّل قبل، وحتى نتأكد إنه إنت لازم يوصلك رمز على التلي. افتح بوت البوصلة @IT_AI_AB_bot واضغط Start، وبعدين ارجع اضغط دخول.";
  const now = Date.now();
  await db.from("login_codes").delete().lt("expires_at", new Date(now).toISOString());
  const { data: cur } = await db.from("login_codes").select("expires_at").eq("tg_id", acct.tg_id).maybeSingle();
  // ما نعيد الإرسال أكثر من مرة بالدقيقة
  if (cur && new Date(cur.expires_at).getTime() > now + 9 * 60e3) { const { data: cc } = await db.from("login_codes").select("code").eq("tg_id", acct.tg_id).maybeSingle();
    return json({ ok: true, need_code: true, via: chat ? undefined : "app", k: cc ? await wlKey(cc.code) : undefined, to: acct.username, resent: false }); }
  await db.from("login_codes").delete().eq("tg_id", acct.tg_id);
  for (let i = 0; i < 5; i++) {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
    const { error } = await db.from("login_codes").insert({ code, tg_id: acct.tg_id, username: acct.username || null, first_name: acct.first_name || null,
      last_name: null, expires_at: new Date(now + 10 * 60e3).toISOString() });
    if (error) continue;
    const k = await wlKey(code);
    const r: any = chat ? await tgApi("sendMessage", { chat_id: chat, text: `🔐 رمز تأكيد الدخول للبوصلة من المتصفح:\n\n${code}\n\nاكتبه في الموقع للدخول إلى حسابك. صالح لمدة 10 دقائق.\nإذا لم تطلبه أنت، فتجاهل هذه الرسالة.` }) : null;
    // البوت ما يگدر يراسله (ما ضاغط Start): الرمز يطلعله من تطبيق البوصلة داخل التلي
    if (!r?.ok) return json({ ok: true, need_code: true, via: "app", k, to: acct.username, resent: true });
    return json({ ok: true, need_code: true, k, to: acct.username, resent: true });
  }
  return json({ error: "حاول مرة ثانية" }, 500);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any = {};
  try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }

  // ===== 0) يطلع رمز تأكيد دخول الموقع داخل تطبيق البوصلة بالتلي (لصاحب الحساب بس) =====
  if (b.action === "wl_show") {
    const u = await verifyTelegram(b.initData); if (!u) return json({ error: "افتحه من داخل التلي" }, 401);
    const { data: rows } = await db.from("login_codes").select("code, tg_id, username").gt("expires_at", new Date().toISOString()).limit(200);
    let hit: any = null; for (const r of rows || []) if ((await wlKey(r.code)) === String(b.k || "")) { hit = r; break; }
    if (!hit) return json({ error: "الرمز انتهى، ارجع للموقع واطلب رمز جديد" }, 404);
    let own = Number(hit.tg_id) === Number(u.id) || (!!u.username && String(hit.username || "").toLowerCase() === String(u.username).toLowerCase());
    if (!own && Number(hit.tg_id) < 0) { const { data: lk } = await db.from("tg_links").select("tg_id").eq("web_id", hit.tg_id).maybeSingle(); own = Number(lk?.tg_id) === Number(u.id); }
    if (!own) return json({ error: "هذا الرمز مو لحسابك" }, 403);
    return json({ ok: true, code: hit.code, to: hit.username });
  }

  // ===== 1) تعديل يوزر حساب الموقع (للطالب المسجّل من المتصفح) =====
  if (b.action === "update_username") {
    const tokData = await verifyWebToken(b.webToken);
    if (!tokData) return json({ error: "انتهت الجلسة، سجّل دخولك مرة ثانية" }, 401);
    if (Number(tokData.id) > 0) return json({ error: "حسابك مربوط بتيليكرام، اليوزر يتحدث تلقائياً من تيليكرام" }, 400);

    const username = String(b.username || "").trim().replace(/^@/, "");
    const synErr = validateUsernameSyntax(username);
    if (synErr) return json({ error: synErr }, 400);

    const { data: me } = await db.from("students").select("tg_id, grp, username, first_name, full_name").eq("tg_id", tokData.id).maybeSingle();
    if (!me) return json({ error: "ما لگينا حسابك" }, 404);
    if (String(me.username || "").toLowerCase() === username.toLowerCase()) {
      return json({ ok: true, token: b.webToken, username: me.username });
    }

    const { data: taken } = await db.from("students").select("tg_id").ilike("username", username).neq("tg_id", tokData.id).limit(1);
    if (taken && taken.length) {
      return json({ error: "هذا اليوزر مستخدم بحساب ثاني، تأكد من يوزرك الصحيح" }, 409);
    }

    const tgCheck = await verifyTelegramExists(username);
    if (!tgCheck.ok) return json({ error: tgCheck.error }, 400);

    const { error } = await db.from("students").update({ username, updated_at: new Date().toISOString() }).eq("tg_id", tokData.id);
    if (error) return json({ error: "ما گدرنا نحدّث اليوزر، جرّب مرة ثانية" }, 500);

    const token = await makeWebToken({ id: me.tg_id, username, first_name: me.first_name || (me.full_name || "").split(" ")[0] });
    const { data: ad } = await db.from("admins").select("tg_id, role, section").in("role", ["owner", "rep"]).not("tg_id", "is", null);
    const to = new Set((ad || []).filter((a: any) => a.role === "owner" || (me.grp && a.section === SECG[me.grp])).map((a: any) => String(a.tg_id)));
    for (const t of to) {
      await tgApi("sendMessage", {
        chat_id: t,
        text: `✏️ تعديل يوزر حساب موقع\n👤 ${me.full_name || me.first_name || "طالب"}${me.grp ? ` (مجموعة ${me.grp})` : ""}\n@${me.username || "—"} ← @${username}${tgCheck.verified ? " ✅ (موجود بتيليكرام)" : ""}`,
        disable_notification: true,
      });
    }
    return json({ ok: true, token, username, verified: !!tgCheck.verified });
  }

  // ===== 2) تسجيل جديد من الموقع =====
  if (b.action !== "register") return json({ error: "unknown action" }, 400);
  if (b.hp) return json({ error: "رفض" }, 400);
  const username = String(b.username || "").trim().replace(/^@/, "");
  const name = String(b.name || "").replace(/\s+/g, " ").trim();
  const grp = String(b.grp || "").toUpperCase();

  const synErr = validateUsernameSyntax(username);
  if (synErr) return json({ error: synErr }, 400);
  if (!/^[ء-ي٠-٩\s]+$/.test(name) || name.split(" ").length < 3 || name.length > 60) return json({ error: "اكتب اسمك الثلاثي بالعربي" }, 400);
  if (!SECG[grp]) return json({ error: "اختار كروبك" }, 400);
  // الاسم لازم يكون من قوائم طلبة الكلية الرسمية
  { const { data: rm } = await db.rpc("roster_match", { s: name }); if (!rm) return json({ error: "اسمك مو موجود بقوائم طلبة الكلية. اكتبه مثل ما مكتوب بالقوائم الرسمية بالضبط" }, 400); }

  // مسجّل قبل ← رمز تأكيد بالبوت بدل الرفض
  const { data: taken } = await db.from("students").select("tg_id, username, first_name").ilike("username", username).order("tg_id", { ascending: false }).limit(1);
  if (taken && taken.length) return confirmExisting(taken[0]);

  const tgCheck = await verifyTelegramExists(username);
  if (!tgCheck.ok) return json({ error: tgCheck.error }, 400);

  const { count } = await db.from("students").select("tg_id", { count: "exact", head: true }).lt("tg_id", 0).gte("updated_at", new Date(Date.now() - 36e5).toISOString());
  if ((count || 0) >= 30) return json({ error: "التسجيلات كثيرة هسه، جرّب بعد شوية" }, 429);

  // الاسم مسجّل بحساب ثاني (يوزر مختلف وما مربوط) ← ما ننشئ حساب ثاني، يدخل بحسابه الأول
  { const { data: dp, error: de } = await db.rpc("name_dup", { p_name: name, p_uid: 0, p_user: username }); if (de) return json({ error: "ما گدرنا نتحقق من الاسم، جرّب بعد شوية" }, 500); if (dp) return json({ error: "اسمك مسجّل قبل بحساب ثاني، ادخل بحسابك الأول (من التلي أو برمز الدخول) بدل ما تسوي حساب جديد" }, 409); }
  const id = -(Date.now() * 100 + Math.floor(Math.random() * 100));
  const first = name.split(" ")[0];
  const { error } = await db.from("students").insert({ tg_id: id, grp, username, first_name: first, full_name: name, updated_at: new Date().toISOString() });
  if (error) return json({ error: "ما گدرنا نسجلك، جرّب مرة ثانية" }, 500);

  { const j = dupAlert(id); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } }
  const token = await makeWebToken({ id, username, first_name: first });
  const { data: ad } = await db.from("admins").select("tg_id, role, section").in("role", ["owner", "rep"]).not("tg_id", "is", null);
  const to = new Set((ad || []).filter((a: any) => a.role === "owner" || a.section === SECG[grp]).map((a: any) => String(a.tg_id)));
  for (const t of to) {
    await tgApi("sendMessage", {
      chat_id: t,
      text: `🌐 تسجيل جديد من الموقع (بدون تيليكرام)\n👤 ${name}\n👥 مجموعة ${grp}\n✍️ اليوزر: @${username}${tgCheck.verified ? " ✅ (تم التحقق من وجوده بتيليكرام)" : ""}`,
      disable_notification: true,
    });
  }
  return json({ ok: true, token, id, username, verified: !!tgCheck.verified });
});
