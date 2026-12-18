// Supabase Edge Function: dept — أدوار مكتب القسم (رئيسة القسم/المقرر) + التعويضية + المقترحات + سجل النشاط (Claude)
// أدوار: owner (المالك) • head (رئيسة القسم) • coord (المقرر). الدكتور لاحقاً.
// + صندوق المقترحات للطلاب (بدون أسماء) • المحاضرات التعويضية • سجل النشاط
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const APP_LINK = "https://husseinsalnajjar-web.github.io/shoba/";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_LINK }]] };
const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const fmt12 = (t: string) => { const [h, m] = (t || "0:0").split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}`; };
const kindAr = (k: string) => (k === "practical" ? "عملي" : "نظري");
const ROLE_AR: Record<string, string> = { owner: "المالك", head: "رئيسة القسم", coord: "المقرر", admin: "مشرف", rep: "ممثل" };
const OFFICE = ["owner", "head", "coord"];

// ===== التحقق (نفس api) =====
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

// ===== الإرسال (تيليكرام + إشعارات الموبايل) =====
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch (_) { /* */ } }
async function pushTo(sub: any, payload: any) {
  if (!VAPID_PRIVATE) return false;
  const lines = String(payload.text || "").split("\n").map((x: string) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "البوصلة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
async function targets() {
  const [{ data: subs }, { data: st }, { data: ps }] = await Promise.all([db.from("subscribers").select("tg_id"), db.from("students").select("tg_id, grp"),
    db.from("push_subs").select("endpoint, p256dh, auth, tg_id")]);
  const g: Record<string, string> = Object.fromEntries((st || []).map((s: any) => [String(s.tg_id), s.grp]));
  const by = new Map<string, any>();
  for (const s of subs || []) by.set(String(s.tg_id), { tg_id: s.tg_id, grp: g[String(s.tg_id)] || null, tg: true, push: [] });
  for (const p of ps || []) { const k = String(p.tg_id); if (!by.has(k)) by.set(k, { tg_id: p.tg_id, grp: g[k] || null, tg: false, push: [] }); by.get(k).push.push(p); }
  return [...by.values()];
}
// آخر إرسال: تفاصيل ليش ما وصل للبعض (تقرير التوصيل)
let LAST: any = null;
async function sendMany(list: any[], payload: any) {
  let sent = 0, blocked = 0, failed = 0, pushOnly = 0;
  const webIds = list.filter((p) => Number(p.tg_id) < -1e13).map((p) => p.tg_id);
  const link: Record<string, number> = {};
  if (webIds.length) { const { data } = await db.from("tg_links").select("web_id, tg_id").in("web_id", webIds); for (const x of data || []) link[String(x.web_id)] = x.tg_id; }
  for (const p of list) {
    let ok = false;
    const chat = Number(p.tg_id) < -1e13 ? link[String(p.tg_id)] : p.tg_id;
    if (p.tg !== false && chat) {
      const r: any = await tgApi("sendMessage", { chat_id: chat, ...payload });
      if (r?.ok) ok = true;
      else if (r && r.error_code === 403) { blocked++; await db.from("subscribers").delete().eq("tg_id", p.tg_id); }
      else failed++;
      await new Promise((res) => setTimeout(res, 45));
    }
    if (p.push?.length) { const rs = await Promise.all(p.push.map((x: any) => pushTo(x, payload))); if (rs.some(Boolean)) { if (!ok) pushOnly++; ok = true; } }
    if (ok) sent++;
  }
  LAST = { sent, total: list.length, blocked, failed, push_only: pushOnly };
  return sent;
}
async function tell(ids: (number | null)[], text: string) { for (const id of ids) if (id) await tgApi("sendMessage", { chat_id: id, text }); }

async function log(by: string, role: string, kind: string, what: string) { try { await db.from("office_log").insert({ by, role, kind, what }); } catch (_) { /* */ } }
const lecName = (l: any) => l ? `${l.course} (${DAY_AR[l.day] || ""} ${fmt12(l.start_time)} • ${(l.groups || []).join("+")})` : "محاضرة";

// ===== أرشيف قناة المحادثات: التنظيف (يحفظ قبل ما يمسح، يرجّع، وينحذف نهائياً بعد سنة) + النسخة الأسبوعية =====
async function chan() { const { data } = await db.from("settings").select("value").eq("key", "chat_channel").maybeSingle(); return data?.value || null; }
async function sendDoc(name: string, obj: any, caption: string) {
  const ch = await chan(); if (!ch) return null;
  const fd = new FormData();
  fd.append("chat_id", String(ch)); fd.append("caption", caption.slice(0, 1000)); fd.append("disable_notification", "true");
  fd.append("document", new Blob([JSON.stringify(obj)], { type: "application/json" }), name);
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  return r?.ok ? { chat: ch, msg: r.result.message_id, file_id: r.result.document?.file_id } : null;
}
async function archives(): Promise<any[]> { const { data } = await db.from("settings").select("value").eq("key", "cleanup_archives").maybeSingle(); try { return JSON.parse(data?.value || "[]"); } catch { return []; } }
async function saveArchives(a: any[]) { await db.from("settings").upsert({ key: "cleanup_archives", value: JSON.stringify(a.slice(-120)) }, { onConflict: "key" }); }
const CLEAN: [string, string, number][] = [["timetable_changes", "date", 14], ["makeups", "date", 14], ["grp_requests", "created_at", 60], ["office_log", "at", 365]];
async function cleanup() {
  const rows: Record<string, any[]> = {}; let n = 0;
  for (const [t, col, days] of CLEAN) {
    const cut = new Date(Date.now() - days * 864e5).toISOString(); const v = col === "date" ? cut.slice(0, 10) : cut;
    const { data } = await db.from(t).select("*").lt(col, v).limit(5000);
    if (data && data.length) { rows[t] = data; n += data.length; }
  }
  const res: any = { removed: 0 };
  if (n) {
    const at = new Date().toISOString();
    const sent = await sendDoc(`cleanup-${at.slice(0, 10)}.json`, { kind: "cleanup", at, rows }, `🧹 تنظيف تلقائي ${at.slice(0, 10)} — ${n} سجل قديم (يرجع من مكتب القسم ← نسخة احتياطية). ينحذف نهائياً بعد سنة.`);
    if (!sent) return { removed: 0, error: "ما گدرنا نحفظ بالقناة، فما مسحنا شي" }; // ما نمسح إلا بعد ما ينحفظ
    for (const [t, list] of Object.entries(rows)) { const key = t === "grp_requests" ? "tg_id" : "id"; await db.from(t).delete().in(key, list.map((r: any) => r[key])); }
    const a = await archives(); a.push({ at, ...sent, counts: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length])) }); await saveArchives(a);
    res.removed = n; res.counts = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]));
  }
  // أرشيف أقدم من سنة: نحذفه من القناة نهائياً (وإذا تيليكرام رفض الحذف نبدّل الملف بملف فاضي)
  const a = await archives(), old = a.filter((x) => Date.now() - new Date(x.at).getTime() > 365 * 864e5);
  for (const x of old) {
    const d: any = await tgApi("deleteMessage", { chat_id: x.chat, message_id: x.msg });
    if (!d?.ok) { const fd = new FormData(); fd.append("chat_id", String(x.chat)); fd.append("message_id", String(x.msg));
      fd.append("media", JSON.stringify({ type: "document", media: "attach://f", caption: "🗑 انتهت مدة هذا الأرشيف (سنة) وانحذف" })); fd.append("f", new Blob(["expired"], { type: "text/plain" }), "expired.txt");
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/editMessageMedia`, { method: "POST", body: fd }).catch(() => null); }
  }
  if (old.length) await saveArchives(a.filter((x) => !old.includes(x)));
  res.expired = old.length;
  return res;
}
async function restore(at: string) {
  const a = await archives(), x = a.find((y) => y.at === at); if (!x) throw new Error("الأرشيف مو موجود");
  const f: any = await tgApi("getFile", { file_id: x.file_id }); if (!f?.ok) throw new Error("ما گدرنا نجيب الملف من القناة");
  const obj = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`).then((r) => r.json());
  let n = 0;
  for (const [t, list] of Object.entries(obj.rows || {})) { if (!CLEAN.some((c) => c[0] === t)) continue;
    const { error } = await db.from(t).upsert(list as any[], { onConflict: t === "grp_requests" ? "tg_id" : "id" }); if (!error) n += (list as any[]).length; }
  return n;
}
const BK_TABLES = ["subjects", "posts", "announcements", "exams", "timetable", "timetable_changes", "holidays", "settings", "admins", "students", "makeups", "suggestions", "faq", "office_requests", "polls"];
async function weeklyBackup() {
  const out: any = { kind: "backup", at: new Date().toISOString(), tables: {} }; let n = 0;
  for (const t of BK_TABLES) { const rows: any[] = []; for (let f = 0; ; f += 1000) { const { data, error } = await db.from(t).select("*").range(f, f + 999); if (error) break; rows.push(...(data || [])); if (!data || data.length < 1000) break; }
    out.tables[t] = t === "settings" ? rows.filter((r) => r.key !== "sync_secret") : rows; n += rows.length; }
  const s = await sendDoc(`backup-${out.at.slice(0, 10)}.json`, out, `💾 نسخة احتياطية أسبوعية ${out.at.slice(0, 10)} — ${n} سجل من ${BK_TABLES.length} جدول`);
  return { ok: !!s, rows: n };
}
async function healthReport() {
  const today = new Date(Date.now() + 3 * 3600e3), day = today.getUTCDay(), date = today.toISOString().slice(0, 10);
  const issues: string[] = [];
  const t0 = Date.now(); const ping = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/api`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "whoami" }) }).then((r) => r.status).catch(() => 0);
  const ms = Date.now() - t0; if (ping !== 200) issues.push(`دالة api ما تجاوب (${ping})`); else if (ms > 4000) issues.push(`دالة api بطيئة (${(ms / 1000).toFixed(1)} ث)`);
  const [{ count: st }, { count: subs }, { count: lec }, { count: chg }, { count: pend }, { count: sug }, me] = await Promise.all([
    db.from("students").select("tg_id", { count: "exact", head: true }), db.from("subscribers").select("tg_id", { count: "exact", head: true }),
    db.from("timetable").select("id", { count: "exact", head: true }).eq("day", day).eq("status", "approved"),
    db.from("timetable_changes").select("id", { count: "exact", head: true }).eq("date", date),
    db.from("posts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("suggestions").select("id", { count: "exact", head: true }).is("reply", null), tgApi("getMe", {})]);
  if (!me?.ok) issues.push("البوت ما يجاوب");
  if (!(await chan())) issues.push("قناة المحادثات مو محددة (النسخ الاحتياطي ما يشتغل)");
  const text = `${issues.length ? "⚠️ فحص البوصلة اليومي — هناك ما يحتاج إلى انتباه" : "✅ فحص البوصلة اليومي — كل شيء يعمل"}\n\n` +
    (issues.length ? issues.map((x) => "• " + x).join("\n") + "\n\n" : "") +
    `👥 ${st || 0} طالب • 🔔 ${subs || 0} مفعّل إشعارات البوت\n📚 محاضرات اليوم: ${lec || 0}${chg ? ` (${chg} متغيّرة)` : ""}\n⏳ ملفات تنتظر موافقة: ${pend || 0}\n📮 مقترحات بدون رد: ${sug || 0}\n⚡ سرعة السيرفر: ${(ms / 1000).toFixed(1)} ث`;
  const { data: own } = await db.from("admins").select("tg_id").eq("role", "owner").not("tg_id", "is", null);
  await tell((own || []).map((o: any) => o.tg_id), text);
  return { ok: true, issues };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const A = String(body.action || ""), P = body.payload || {};

  // ----- عام: الردود المنشورة على المقترحات -----
  if (A === "sug_public") {
    const { data } = await db.from("suggestions").select("id, created_at, cat, body, reply, replied_at").not("reply", "is", null).order("replied_at", { ascending: false }).limit(40);
    return json({ ok: true, items: data || [] });
  }

  // ----- مهام مجدولة (pg_cron) بالرمز السري -----
  if (A === "cron_daily" || A === "cron_weekly") {
    const { data: sec } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!sec?.value || body.secret !== sec.value) return json({ error: "unauthorized" }, 401);
    if (A === "cron_weekly") return json(await weeklyBackup());
    const h = await healthReport(); const c = await cleanup();
    return json({ ok: true, health: h, cleanup: c });
  }

  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخولك أول" }, 401);

  // ----- الطالب: يرسل مقترح بدون اسم (بصمة مشفرة بس حتى نحدد العدد اليومي) -----
  if (A === "sug_send") {
    const text = String(P.body || "").trim().slice(0, 1500), cat = String(P.cat || "عام").slice(0, 30);
    if (text.length < 5) return json({ error: "اكتب مقترحك بشكل أوضح" }, 400);
    const { data: k } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    const dig = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode((k?.value || "x") + ":sug:" + user.id)));
    const sender = [...dig.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const { count } = await db.from("suggestions").select("id", { count: "exact", head: true }).eq("sender", sender).gte("created_at", new Date(Date.now() - 864e5).toISOString());
    if ((count || 0) >= 3) return json({ error: "وصلت الحد اليومي (3 مقترحات). جرّب باجر" }, 429);
    const { error } = await db.from("suggestions").insert({ body: text, cat, sender });
    if (error) return json({ error: error.message }, 400);
    const { data: hs } = await db.from("admins").select("tg_id").in("role", ["owner", "head"]).not("tg_id", "is", null);
    await tell((hs || []).map((h: any) => h.tg_id), `📮 مقترح جديد (${cat}) — بدون اسم:\n\n${text.slice(0, 700)}\n\nيمكنك الرد عليه من «مكتب القسم» ← المقترحات`);
    return json({ ok: true });
  }

  // ----- محادثة الشعبة: السماح لكروبات من شعب ثانية يدخلون (المالك، رئيسة القسم، المقرر، أو ممثل نفس الشعبة) -----
  if (A === "chat_grps") {
    const room = String(P.room || ""); if (!/^sec:[123]$/.test(room)) return json({ error: "هذا بس لمحادثات الشعب" }, 400);
    const n = +room.slice(4);
    const { data: ad } = await db.from("admins").select("role, section, username").eq("tg_id", user.id).maybeSingle();
    if (!ad || !(["owner", "head", "coord"].includes(ad.role) || (ad.role === "rep" && +ad.section === n))) return json({ error: "هذا للإدارة وممثل الشعبة بس" }, 403);
    const grps = [...new Set((Array.isArray(P.grps) ? P.grps : []).map((g: any) => String(g).toUpperCase()).filter((g: string) => /^[A-F]$/.test(g) && SEC[g] !== n))].sort();
    const { error } = await db.from("chat_cfg").upsert({ room, grps, updated_at: new Date().toISOString() }, { onConflict: "room" });
    if (error) return json({ error: error.message }, 400);
    await log(ad.username || String(user.id), ad.role, "chat", grps.length ? `سمح لمجموعة ${grps.join("+")} في محادثة شعبة ${n}` : `شال كل الكروبات الإضافية من محادثة شعبة ${n}`);
    return json({ ok: true, grps });
  }

  // ----- الإدارة -----
  const { data: me } = await db.from("admins").select("*").eq("tg_id", user.id).maybeSingle();
  if (!me || !OFFICE.includes(me.role)) return json({ error: "مكتب القسم للإدارة بس" }, 403);
  const role = me.role, by = me.username || String(user.id), isOwner = role === "owner", top = role === "owner" || role === "head";

  switch (A) {
    case "me": return json({ ok: true, role, username: me.username });

    case "users": {
      const [{ data: us }, { data: st }, { data: subs }] = await Promise.all([
        db.from("app_users").select("tg_id, username, first_name, last_name").limit(3000),
        db.from("students").select("tg_id, grp, username, first_name, full_name"), db.from("subscribers").select("tg_id, username, first_name")]);
      const map = new Map<string, any>();
      for (const u of us || []) map.set(String(u.tg_id), { ...u });
      for (const x of [...(st || []), ...(subs || [])]) { const k = String(x.tg_id); if (!map.has(k)) map.set(k, { tg_id: x.tg_id, username: x.username, first_name: x.first_name }); }
      const g = Object.fromEntries((st || []).map((x: any) => [String(x.tg_id), x.grp])), fn = Object.fromEntries((st || []).map((x: any) => [String(x.tg_id), x.full_name]));
      const sub = new Set((subs || []).map((x: any) => String(x.tg_id)));
      const { data: links } = await db.from("tg_links").select("web_id, username");
      const lk = Object.fromEntries((links || []).map((x: any) => [String(x.web_id), x.username]));
      const users = [...map.values()].map((u) => ({ ...u, grp: g[String(u.tg_id)] || null, full_name: fn[String(u.tg_id)] || null, subscribed: sub.has(String(u.tg_id)),
        username: u.username || lk[String(u.tg_id)] || null, linked: !u.username && !!lk[String(u.tg_id)] }));
      return json({ ok: true, users });
    }
    case "stats": {
      const [{ data: st }, { data: subs }] = await Promise.all([db.from("students").select("tg_id, grp"), db.from("subscribers").select("tg_id")]);
      const on = new Set((subs || []).map((s: any) => String(s.tg_id)));
      const groups: Record<string, { total: number; reminders: number }> = {};
      for (const s of st || []) { const g = s.grp || "?"; groups[g] = groups[g] || { total: 0, reminders: 0 }; groups[g].total++; if (on.has(String(s.tg_id))) groups[g].reminders++; }
      const withG = new Set((st || []).map((s: any) => String(s.tg_id)));
      return json({ ok: true, groups, total: (st || []).length, no_group: [...on].filter((x) => !withG.has(x)).length });
    }

    case "lecture_change": {
      if (!["cancelled", "postponed", "moved"].includes(P.type) || !P.lecture_id || !/^\d{4}-\d{2}-\d{2}$/.test(P.date || "")) return json({ error: "بيانات ناقصة" }, 400);
      const { data: l } = await db.from("timetable").select("*").eq("id", P.lecture_id).single();
      if (!l) return json({ error: "المحاضرة مو موجودة" }, 404);
      const { data, error } = await db.from("timetable_changes").insert({ lecture_id: l.id, date: P.date, type: P.type, new_room: P.new_room || null, note: P.note || null, created_by: by }).select().single();
      if (error) return json({ error: error.message }, 400);
      const what = P.type === "cancelled" ? "❌ ملغاة" : P.type === "postponed" ? "⏸ مؤجلة" : `🔁 تغيّرت القاعة إلى: ${P.new_room}`;
      const text = `⚠️ تنبيه من القسم — ${DAY_AR[new Date(P.date + "T12:00:00Z").getUTCDay()]} ${P.date}\n${l.course} (${kindAr(l.kind)})\n🕐 ${fmt12(l.start_time)}–${fmt12(l.end_time)}\n${what}${P.note ? "\n📝 " + P.note : ""}`;
      const notified = await sendMany((await targets()).filter((p) => p.grp && (l.groups || []).includes(p.grp)), { text, reply_markup: KB });
      await log(by, role, "tt", `${({ cancelled: "ألغى", postponed: "أجّل", moved: "غيّر قاعة" } as any)[P.type]} ${lecName(l)} بتاريخ ${P.date}${P.new_room ? " ← " + P.new_room : ""}`);
      return json({ ok: true, data, notified });
    }
    case "lecture_undo": {
      const { data: c } = await db.from("timetable_changes").select("*").eq("id", P.id).maybeSingle();
      if (!c) return json({ error: "التغيير مو موجود" }, 404);
      const { data: l } = await db.from("timetable").select("*").eq("id", c.lecture_id).maybeSingle();
      await db.from("timetable_changes").delete().eq("id", c.id);
      if (l) await sendMany((await targets()).filter((p) => p.grp && (l.groups || []).includes(p.grp)), { text: `✅ تحديث من القسم — ${DAY_AR[new Date(c.date + "T12:00:00Z").getUTCDay()]} ${c.date}\n${l.course}\n🕐 ${fmt12(l.start_time)}–${fmt12(l.end_time)}\nعادت المحاضرة إلى موعدها وقاعتها الأصليين`, reply_markup: KB });
      await log(by, role, "tt", `رجّع ${lecName(l)} بتاريخ ${c.date} لجدولها`);
      return json({ ok: true });
    }
    case "makeup_create": {
      const g: string[] = (Array.isArray(P.groups) ? P.groups : [P.grp]).filter((x: string) => /^[A-F]$/.test(x));
      const date = String(P.date || ""), s = String(P.start || ""), e = String(P.end || ""), course = String(P.course || "").trim().slice(0, 120);
      if (!g.length || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(s) || !/^\d{2}:\d{2}$/.test(e) || s >= e) return json({ error: "بيانات ناقصة" }, 400);
      if (!course) return json({ error: "اكتب اسم المادة" }, 400);
      const room = String(P.room || "").trim().slice(0, 60) || "أونلاين";
      const { data, error } = await db.from("makeups").insert({ date, start_time: s, end_time: e, course, groups: g, room, teacher: String(P.teacher || "").trim().slice(0, 80) || null, note: String(P.note || "").trim().slice(0, 300) || null, created_by: by }).select().single();
      if (error) return json({ error: error.message }, 400);
      const text = `🔁 محاضرة تعويضية — مجموعة ${g.join("+")}\n${DAY_AR[new Date(date + "T12:00:00Z").getUTCDay()]} ${date}\n${course}\n🕐 ${fmt12(s)}–${fmt12(e)}\n📍 ${room}${data.note ? "\n📝 " + data.note : ""}`;
      const notified = await sendMany((await targets()).filter((p) => p.grp && g.includes(p.grp)), { text, reply_markup: KB });
      await log(by, role, "tt", `حجز محاضرة تعويضية: ${course} • مجموعة ${g.join("+")} • ${date} ${fmt12(s)} • ${room}`);
      return json({ ok: true, data, notified });
    }
    case "makeup_delete": {
      const { data: m } = await db.from("makeups").select("*").eq("id", +P.id || 0).maybeSingle();
      if (!m) return json({ error: "مو موجودة" }, 404);
      await db.from("makeups").delete().eq("id", m.id);
      if (P.notify !== false) await sendMany((await targets()).filter((p) => p.grp && (m.groups || []).includes(p.grp)), { text: `❌ أُلغيت المحاضرة التعويضية — ${m.course}\n${DAY_AR[new Date(m.date + "T12:00:00Z").getUTCDay()]} ${m.date} • ${fmt12(m.start_time)}`, reply_markup: KB });
      await log(by, role, "tt", `ألغى التعويضية: ${m.course} • ${m.date}`);
      return json({ ok: true });
    }

    case "broadcast": {
      const text = String(P.text || "").trim();
      if (!text) return json({ error: "اكتب نص التبليغ" }, 400);
      if (text.length > 3500) return json({ error: "النص طويل جداً" }, 400);
      const groups: string[] = Array.isArray(P.groups) ? P.groups.filter((g: string) => /^[A-F]$/.test(g)) : [];
      let t = await targets(); if (groups.length) t = t.filter((x) => x.grp && groups.includes(x.grp));
      const head = groups.length ? `📣 تبليغ من القسم — مجموعة ${groups.join("+")}` : "📣 تبليغ من القسم";
      const sent = await sendMany(t, { text: `${head}\n\n${text}`, ...(P.button === false ? {} : { reply_markup: KB }) });
      await log(by, role, "bc", `تبليغ ${groups.length ? "لكروب " + groups.join("+") : "لكل الطلاب"}: ${text.slice(0, 90)}`);
      const { count: allSt } = await db.from("students").select("tg_id", { count: "exact", head: true });
      return json({ ok: true, sent, total: t.length, report: { ...LAST, no_notif: Math.max(0, (allSt || 0) - (groups.length ? 0 : t.length)) } });
    }

    case "pending": {
      const q = (t: string) => db.from(t).select("*").eq("status", "pending").order("created_at", { ascending: false });
      const [p, a, e, t, r] = await Promise.all([q("posts"), q("announcements"), q("exams"), q("timetable"), db.from("grp_requests").select("*").order("created_at").limit(200)]);
      const ids = (r.data || []).map((x: any) => x.tg_id);
      const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, username, first_name").in("tg_id", ids) : { data: [] as any[] };
      const sm = new Map((st || []).map((x: any) => [String(x.tg_id), x]));
      return json({ ok: true, posts: p.data || [], announcements: a.data || [], exams: e.data || [], timetable: t.data || [],
        requests: (r.data || []).map((x: any) => ({ ...x, ...(sm.get(String(x.tg_id)) || {}) })) });
    }
    case "decide": {
      const T = String(P.table || "");
      if (!["posts", "announcements", "exams", "timetable"].includes(T)) return json({ error: "bad table" }, 400);
      if (T === "timetable" && P.ok) { const { data: row } = await db.from("timetable").select("replaces").eq("id", P.id).single(); if (row?.replaces) await db.from("timetable").delete().eq("id", row.replaces); }
      const { data: row } = await db.from(T).select("title, course").eq("id", P.id).maybeSingle();
      const r = P.ok ? await db.from(T).update({ status: "approved" }).eq("id", P.id) : await db.from(T).delete().eq("id", P.id).eq("status", "pending");
      if (r.error) return json({ error: r.error.message }, 400);
      await log(by, role, "ap", `${P.ok ? "وافق على" : "رفض"} ${({ posts: "ملف", announcements: "إعلان", exams: "موعد", timetable: "محاضرة" } as any)[T]}: ${(row?.title || row?.course || "").slice(0, 80)}`);
      return json({ ok: true });
    }
    case "grp_decide": {
      const { data: r } = await db.from("grp_requests").select("*").eq("tg_id", +P.tg_id || 0).maybeSingle();
      if (!r) return json({ error: "الطلب مو موجود (يمكن انحسم)" }, 404);
      await db.from("grp_requests").delete().eq("tg_id", r.tg_id);
      if (P.ok) {
        await db.from("students").update({ grp: r.to_grp, updated_at: new Date().toISOString() }).eq("tg_id", r.tg_id);
        if (SEC[r.from_grp] !== SEC[r.to_grp]) await db.from("chat_subs").delete().eq("tg_id", r.tg_id).eq("room", "sec:" + SEC[r.from_grp]);
      }
      await tgApi("sendMessage", { chat_id: r.tg_id, text: P.ok ? `✅ قُبل طلبك، وأصبحت في مجموعة ${r.to_grp} (شعبة ${SEC[r.to_grp]})` : `❌ لم يُقبل طلب نقلك إلى مجموعة ${r.to_grp}`, reply_markup: KB });
      await log(by, role, "ap", `${P.ok ? "قبل" : "رفض"} نقل طالب من ${r.from_grp} إلى ${r.to_grp}`);
      return json({ ok: true });
    }

    case "sug_list": {
      if (!top) return json({ error: "لرئيسة القسم والمالك بس" }, 403);
      const { data } = await db.from("suggestions").select("id, created_at, cat, body, reply, replied_at, replied_by").order("created_at", { ascending: false }).limit(300);
      return json({ ok: true, items: data || [] });
    }
    case "sug_reply": {
      if (!top) return json({ error: "لرئيسة القسم والمالك بس" }, 403);
      const reply = String(P.reply || "").trim().slice(0, 1500);
      const { error } = await db.from("suggestions").update(reply ? { reply, replied_at: new Date().toISOString(), replied_by: by } : { reply: null, replied_at: null, replied_by: null }).eq("id", +P.id || 0);
      if (error) return json({ error: error.message }, 400);
      await log(by, role, "sg", reply ? `ردّ على مقترح: ${reply.slice(0, 80)}` : "شال رد مقترح");
      return json({ ok: true });
    }
    case "sug_delete": {
      if (!top) return json({ error: "لرئيسة القسم والمالك بس" }, 403);
      await db.from("suggestions").delete().eq("id", +P.id || 0);
      await log(by, role, "sg", "حذف مقترح");
      return json({ ok: true });
    }
    case "log": {
      if (!top) return json({ error: "لرئيسة القسم والمالك بس" }, 403);
      const { data } = await db.from("office_log").select("*").order("at", { ascending: false }).limit(300);
      return json({ ok: true, items: data || [] });
    }

    case "archives": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      return json({ ok: true, items: (await archives()).reverse() });
    }
    case "archive_restore": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      try { const n = await restore(String(P.at || "")); await log(by, role, "adm", `رجّع ${n} سجل من أرشيف ${String(P.at).slice(0, 10)}`); return json({ ok: true, restored: n }); }
      catch (e: any) { return json({ error: e.message }, 400); }
    }
    case "backup_now": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      const r = await weeklyBackup(); await log(by, role, "adm", "سوّى نسخة احتياطية يدوية بالقناة"); return json(r);
    }
    case "team": {
      const { data } = await db.from("admins").select("username, role, section, tg_id").order("role");
      return json({ ok: true, items: (data || []).map((a: any) => ({ username: a.username, role: a.role, section: a.section, bound: !!a.tg_id })) });
    }
    case "team_add": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      if (!["head", "coord", "admin"].includes(P.role)) return json({ error: "دور غير معروف" }, 400);
      const raw = String(P.username || "").replace(/^@/, "").trim();
      let un = raw.toLowerCase(), tg_id: number | null = null;
      if (/^\d{5,15}$/.test(raw)) { tg_id = Number(raw); const { data: au } = await db.from("app_users").select("username").eq("tg_id", tg_id).maybeSingle(); un = String(au?.username || "id" + raw).toLowerCase(); }
      else if (!/^[a-z0-9_]{4,32}$/.test(un)) return json({ error: "اكتب يوزر أو آيدي صحيح" }, 400);
      const { data: cur } = await db.from("admins").select("role").or(`username.eq.${un}${tg_id ? `,tg_id.eq.${tg_id}` : ""}`).maybeSingle();
      if (cur) return json({ error: "موجود أصلاً — غيّر دوره من القائمة" }, 400);
      const { error } = await db.from("admins").insert({ username: un, tg_id, role: P.role });
      if (error) return json({ error: error.message }, 400);
      await log(by, role, "adm", `أضاف @${un} كـ${ROLE_AR[P.role]}`);
      return json({ ok: true, bound: !!tg_id });
    }
    case "team_role": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      if (!["head", "coord", "admin", "rep"].includes(P.role)) return json({ error: "دور غير معروف" }, 400);
      const { data: cur } = await db.from("admins").select("role").eq("username", String(P.username || "")).maybeSingle();
      if (!cur || cur.role === "owner") return json({ error: "ما ينفع" }, 400);
      await db.from("admins").update({ role: P.role }).eq("username", String(P.username));
      await log(by, role, "adm", `غيّر دور @${P.username} من ${ROLE_AR[cur.role] || cur.role} إلى ${ROLE_AR[P.role]}`);
      return json({ ok: true });
    }
    case "team_remove": {
      if (!isOwner) return json({ error: "للمالك بس" }, 403);
      const { data: cur } = await db.from("admins").select("role").eq("username", String(P.username || "")).maybeSingle();
      if (!cur || cur.role === "owner") return json({ error: "ما ينفع" }, 400);
      await db.from("admins").delete().eq("username", String(P.username));
      await log(by, role, "adm", `شال @${P.username} (${ROLE_AR[cur.role] || cur.role})`);
      return json({ ok: true });
    }
  }
  return json({ error: "unknown action" }, 400);
});
