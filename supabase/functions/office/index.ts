// Supabase Edge Function: office — مكتب القسم (الطلبات الرسمية، الأسئلة الشائعة، ملخص الخميس، الإحصائيات، التسليم، النسخة الاحتياطية، الدخول من الحاسبة)
// منفصلة عن api حتى ما نلمس الدالة الرئيسية. المصادقة نفسها: initData من تيليكرام أو webToken من الموقع.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const APP_KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: "https://husseinsalnajjar-web.github.io/shoba/" }]] };
const OFFICE_KB = (hash = "") => ({ inline_keyboard: [[{ text: "🏛️ فتح مكتب القسم", url: SITE + "office/" + hash }]] });

// منو يدخل المكتب (نفس OFFICE_ROLES بالواجهة)
const OFFICE_ROLES = ["owner", "head", "coord", "doctor"];
const REQ_TYPES: Record<string, string> = { endorsement: "📄 كتاب تأييد", inquiry: "❔ استفسار", other: "📝 أخرى" };
const REQ_STATUS: Record<string, string> = { new: "جديد", received: "استلمنا طلبك", in_progress: "قيد الإنجاز", ready: "جاهز ✅", rejected: "مرفوض" };

// ===== المصادقة (نسخة من api) =====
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
async function makeWebToken(u: any) {
  const p = b64u(enc.encode(JSON.stringify({ id: u.id, u: u.username || null, f: u.first_name || null, l: u.last_name || null, exp: Math.floor(Date.now() / 1000) + 180 * 86400 })));
  const sig = b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p)));
  return `${p}.${sig}`;
}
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
// قراءة بس: الربط بالآيدي يصير بدالة api بأول دخول
async function getAdmin(user: any) {
  if (!user) return null;
  const { data } = await db.from("admins").select("*").eq("tg_id", user.id).maybeSingle();
  return data || null;
}
async function secretOk(body: any) {
  const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
  return !!s?.value && !!body.secret && body.secret === s.value;
}
async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
// منو توصله رسائل البوت: حسابه المربوط (notify_tg)، أو آيديه إذا هو حساب تيليكرام أصلاً
const tgTarget = (a: any) => a?.notify_tg ? a.notify_tg : Number(a?.tg_id) > 0 ? a.tg_id : null;
async function officeAdmins() {
  const { data } = await db.from("admins").select("tg_id, username, role, notify_tg").in("role", OFFICE_ROLES).not("tg_id", "is", null);
  return ((data || []) as any[]).map((a) => ({ ...a, to: tgTarget(a) })).filter((a) => a.to);
}
const INV_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const invCode = () => { const r = crypto.getRandomValues(new Uint8Array(10)); const s = [...r].map((x) => INV_ABC[x % INV_ABC.length]).join(""); return s.slice(0, 5) + "-" + s.slice(5); };
const countBy = (arr: any[]) => { const m: Record<string, number> = {}; for (const x of arr) if (x != null) m[x] = (m[x] || 0) + 1; return m; };
const topOf = (arr: any[]) => Object.entries(countBy(arr)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

// ===== ملخص الخميس (cron كل خميس) =====
async function officeDigest() {
  const { data: prefs } = await db.from("office_prefs").select("tg_id").eq("weekly", true);
  const want = new Set((prefs || []).map((p: any) => String(p.tg_id)));
  if (!want.size) return 0;
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [{ data: ch }, { data: rq }, { data: open }, { count: pend }] = await Promise.all([
    db.from("timetable_changes").select("type").gte("date", since.slice(0, 10)),
    db.from("office_requests").select("type").gte("created_at", since),
    db.from("office_requests").select("id").in("status", ["new", "received", "in_progress"]),
    db.from("posts").select("id", { count: "exact", head: true }).eq("status", "pending")]);
  const C = countBy((ch || []).map((x: any) => x.type)), R = countBy((rq || []).map((x: any) => x.type));
  const text = ["📊 ملخص الأسبوع — مكتب القسم",
    `\n🗓️ تغييرات المحاضرات: ${(ch || []).length}${(ch || []).length ? ` (إلغاء ${C.cancelled || 0} • تأجيل ${C.postponed || 0} • قاعة ثانية ${C.moved || 0})` : ""}`,
    `📨 طلبات جديدة: ${(rq || []).length}${Object.keys(R).length ? " — " + Object.entries(R).map(([k, v]) => `${REQ_TYPES[k] || k} ${v}`).join(" • ") : ""}`,
    `⏳ طلبات مفتوحة: ${(open || []).length}`,
    `✅ ملفات تنتظر الموافقة: ${pend || 0}`].join("\n");
  let sent = 0;
  for (const a of await officeAdmins()) if (want.has(String(a.tg_id))) { const r: any = await tgApi("sendMessage", { chat_id: a.to, text, reply_markup: OFFICE_KB() }); if (r?.ok) sent++; }
  return sent;
}

// ===== نسخة احتياطية (نفس شكل api: exported_at + tables + files) =====
async function backupExport() {
  const tables = ["subjects", "posts", "announcements", "exams", "schedule", "timetable", "timetable_changes", "holidays", "settings", "admins",
    "students", "subscribers", "app_users", "classroom_courses", "polls", "poll_votes", "notes", "office_requests", "faq", "office_prefs"];
  const out: Record<string, any> = { exported_at: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(t).select("*").range(from, from + 999);
      if (error) { out.tables[t] = { error: error.message }; break; }
      rows.push(...(data || []));
      if (!data || data.length < 1000) { out.tables[t] = rows; break; }
    }
  }
  if (Array.isArray(out.tables.settings)) out.tables.settings = out.tables.settings.filter((r: any) => r.key !== "sync_secret");
  out.files = (Array.isArray(out.tables.posts) ? out.tables.posts : []).map((p: any) => p.url).filter((u: string) => /\/storage\/v1\/object\/public\/files\//.test(u || ""));
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const A = String(body.action || ""), P = body.payload || {};

  // ---- بدون مستخدم ----
  if (A === "office_digest") { if (!(await secretOk(body))) return json({ error: "unauthorized" }, 401); return json({ ok: true, sent: await officeDigest() }); }
  if (A === "office_login_poll") { // الحاسبة تسأل كل ثانيتين: انأكّد الرمز من تيليكرام؟
    const code = String(P.code || "");
    if (!/^[0-9a-f]{32}$/.test(code)) return json({ error: "رمز غلط" }, 400);
    await db.from("office_login").delete().lt("created_at", new Date(Date.now() - 10 * 60e3).toISOString());
    const { data: row } = await db.from("office_login").select("*").eq("code", code).maybeSingle();
    if (!row || !row.confirmed_at || !row.tg_id) return json({ ok: true, pending: true });
    await db.from("office_login").delete().eq("code", code);
    return json({ ok: true, token: await makeWebToken({ id: row.tg_id, username: row.username, first_name: row.first_name, last_name: row.last_name }) });
  }

  if (A === "invite_login") { // دخول المكتب برمز الدعوة (بدون تيليكرام)
    const code = String(P.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    await new Promise((r) => setTimeout(r, 500));
    if (code.length !== 10) return json({ error: "الرمز 10 حروف وأرقام" }, 400);
    const fmt = code.slice(0, 5) + "-" + code.slice(5);
    const { data: inv } = await db.from("office_invites").select("*").eq("code", fmt).is("used_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (!inv) return json({ error: "الرمز غلط أو مستخدم أو منتهي. اطلب رمز جديد من مالك التطبيق" }, 400);
    const { data: ad } = await db.from("admins").select("username, tg_id, role, display_name").eq("username", inv.admin_username).maybeSingle();
    if (!ad || !ad.tg_id || !OFFICE_ROLES.includes(ad.role)) return json({ error: "الحساب ما موجود" }, 400);
    await db.from("office_invites").update({ used_at: new Date().toISOString() }).eq("code", fmt);
    return json({ ok: true, token: await makeWebToken({ id: ad.tg_id, username: null, first_name: ad.display_name || null }) });
  }

  const tgUser = await verifyTelegram(body.initData);
  const user = tgUser || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخولك أولاً" }, 403);
  const admin = await getAdmin(user);

  // ---- ربط تيليكرام للرسائل: يأكّده صاحب الحساب من داخل تيليكرام ----
  if (A === "office_link_confirm") {
    if (!tgUser) return json({ error: "افتح الرابط من داخل تيليكرام" }, 403);
    const code = String(P.code || "");
    if (!/^[0-9a-f]{32}$/.test(code)) return json({ error: "رابط الربط مو صحيح" }, 400);
    const { data: row } = await db.from("office_login").select("*").eq("code", code).not("link_admin", "is", null).gt("created_at", new Date(Date.now() - 10 * 60e3).toISOString()).maybeSingle();
    if (!row) return json({ error: "رابط الربط انتهى، اطلب واحد جديد من إعدادات المكتب" }, 400);
    await db.from("admins").update({ notify_tg: tgUser.id }).eq("username", row.link_admin);
    await db.from("office_login").delete().eq("code", code);
    const { data: ad } = await db.from("admins").select("display_name").eq("username", row.link_admin).maybeSingle();
    await tgApi("sendMessage", { chat_id: tgUser.id, text: `✅ رُبط حسابك بمكتب القسم${ad?.display_name ? ` (${ad.display_name})` : ""}.\nهسه توصلك هنا رسائل المكتب: الطلبات الجديدة، التحويلات، وملخص الخميس إذا مفعّله.`, reply_markup: OFFICE_KB() });
    return json({ ok: true, name: ad?.display_name || null });
  }

  // ---- العضو يأكّد الدخول من داخل تيليكرام (initData موقّع بس، مو webToken) ----
  if (A === "office_login_confirm") {
    if (!tgUser) return json({ error: "افتح الرابط من داخل تيليكرام" }, 403);
    if (!admin || !OFFICE_ROLES.includes(admin.role)) return json({ error: "حسابك مو من مكتب القسم" }, 403);
    const code = String(P.code || "");
    if (!/^[0-9a-f]{32}$/.test(code)) return json({ error: "رابط الدخول مو صحيح" }, 400);
    const { error } = await db.from("office_login").insert({ code, tg_id: tgUser.id, username: tgUser.username || null, first_name: tgUser.first_name || null,
      last_name: tgUser.last_name || null, confirmed_at: new Date().toISOString() });
    if (error) return json({ error: "هذا الرابط انستخدم، اطلب رابط جديد من الحاسبة" }, 409);
    return json({ ok: true });
  }

  // ---- الطالب: طلب رسمي ----
  if (A === "req_mine") {
    const { data } = await db.from("office_requests").select("id, type, body, status, note, created_at, updated_at").eq("tg_id", user.id).order("created_at", { ascending: false }).limit(30);
    return json({ ok: true, requests: data || [] });
  }
  if (A === "req_create") {
    const type = String(P.type || ""), text = String(P.body || "").trim();
    if (!REQ_TYPES[type]) return json({ error: "اختار نوع الطلب" }, 400);
    if (text.length < 5 || text.length > 1000) return json({ error: "اكتب التفاصيل (5 إلى 1000 حرف)" }, 400);
    const { count } = await db.from("office_requests").select("id", { count: "exact", head: true }).eq("tg_id", user.id).gte("created_at", new Date(Date.now() - 864e5).toISOString());
    if ((count || 0) >= 5) return json({ error: "وصلت الحد: 5 طلبات باليوم" }, 429);
    const { data: row, error } = await db.from("office_requests").insert({ tg_id: user.id, type, body: text }).select("id").single();
    if (error) return json({ error: "ما انحفظ، جرّب بعد شوية" }, 500);
    const { data: st } = await db.from("students").select("full_name, grp").eq("tg_id", user.id).maybeSingle();
    const who = `${st?.full_name || [user.first_name, user.last_name].filter(Boolean).join(" ") || "طالب"}${st?.grp ? " • كروب " + st.grp : ""}${user.username ? " (@" + user.username + ")" : ""}`;
    for (const a of await officeAdmins()) await tgApi("sendMessage", { chat_id: a.to, text: `📨 طلب رسمي جديد\n${REQ_TYPES[type]}\n👤 ${who}\n\n${text.slice(0, 600)}`, disable_notification: true, reply_markup: OFFICE_KB("#requests") });
    return json({ ok: true, id: row.id });
  }

  // ---- مكتب القسم ----
  if (!admin || !OFFICE_ROLES.includes(admin.role)) return json({ error: "لمكتب القسم بس" }, 403);
  const by = user.username || admin.username || String(user.id);

  if (A === "me") return json({ ok: true, username: admin.username, role: admin.role, display_name: admin.display_name || null, linked: !!tgTarget(admin) });
  if (A === "office_link_start") {
    const code = String(P.code || "");
    if (!/^[0-9a-f]{32}$/.test(code)) return json({ error: "رمز غلط" }, 400);
    await db.from("office_login").delete().eq("link_admin", admin.username);
    const { error } = await db.from("office_login").insert({ code, link_admin: admin.username });
    if (error) return json({ error: "جرّب مرة ثانية" }, 500);
    return json({ ok: true });
  }
  if (A === "invite_create") { // المالك يدعو عضو جديد، أو يطلع رمز جديد لعضو موجود
    if (admin.role !== "owner") return json({ error: "للمالك فقط" }, 403);
    let uname = String(P.username || "").replace(/^@/, "").toLowerCase();
    if (uname) {
      const { data: ex } = await db.from("admins").select("username, role").eq("username", uname).maybeSingle();
      if (!ex || !["head", "coord", "doctor"].includes(ex.role)) return json({ error: "الرمز للإدارة والدكاترة بس" }, 400);
    } else {
      const role = String(P.role || ""), name = String(P.name || "").replace(/\s+/g, " ").trim();
      if (!["head", "coord", "doctor"].includes(role)) return json({ error: "اختار الدور" }, 400);
      if (name.length < 3 || name.length > 60) return json({ error: "اكتب الاسم" }, 400);
      const rnd = [...crypto.getRandomValues(new Uint8Array(4))].map((x) => x.toString(16).padStart(2, "0")).join("");
      uname = "office_" + rnd;
      const id = -(Date.now() * 100 + Math.floor(Math.random() * 100));
      const { error } = await db.from("admins").insert({ username: uname, tg_id: id, role, display_name: name });
      if (error) return json({ error: "ما انضاف، جرّب مرة ثانية" }, 500);
    }
    await db.from("office_invites").delete().eq("admin_username", uname).is("used_at", null);
    for (let i = 0; i < 5; i++) {
      const code = invCode();
      const { data, error } = await db.from("office_invites").insert({ code, admin_username: uname, created_by: by }).select("code, expires_at").single();
      if (!error) return json({ ok: true, code: data.code, expires_at: data.expires_at, username: uname });
    }
    return json({ error: "جرّب مرة ثانية" }, 500);
  }
  if (A === "members") { // أسماء العرض وحالة الربط لفريق الإدارة
    const { data } = await db.from("admins").select("username, display_name, tg_id, notify_tg, role");
    // حالة رمز الدعوة: للمالك بس (منو استخدم رمزه ومنو لا)
    const inv: Record<string, any> = {};
    if (admin.role === "owner") { const { data: iv } = await db.from("office_invites").select("admin_username, used_at, expires_at, created_at").order("created_at", { ascending: false });
      for (const r of iv || []) { const k = r.admin_username, cur = inv[k] || (inv[k] = { used_at: null, pending: null });
        if (r.used_at && (!cur.used_at || r.used_at > cur.used_at)) cur.used_at = r.used_at;
        if (!r.used_at && !cur.pending && new Date(r.expires_at).getTime() > Date.now()) cur.pending = r.expires_at; } }
    return json({ ok: true, members: (data || []).map((a: any) => ({ username: a.username, role: a.role, display_name: a.display_name || null, linked: !!tgTarget(a), web: Number(a.tg_id) < 0,
      inv: inv[a.username] || null })) });
  }
  if (A === "member_remove") { // إزالة عضو دخل برمز (الأعضاء العاديين يتشالون من api)
    if (admin.role !== "owner") return json({ error: "للمالك فقط" }, 403);
    const uname = String(P.username || "").toLowerCase();
    const { data: ex } = await db.from("admins").select("role").eq("username", uname).maybeSingle();
    if (!ex || !["head", "coord", "doctor"].includes(ex.role)) return json({ error: "ما يصير" }, 400);
    await db.from("admins").delete().eq("username", uname);
    return json({ ok: true });
  }

  if (A === "req_list") {
    const { data: rs } = await db.from("office_requests").select("*").order("created_at", { ascending: false }).limit(300);
    const ids = [...new Set((rs || []).map((r: any) => r.tg_id))];
    let st: any[] = [], au: any[] = [];
    if (ids.length) {
      const [a, b] = await Promise.all([db.from("students").select("tg_id, full_name, grp, username").in("tg_id", ids), db.from("app_users").select("tg_id, first_name, last_name, username").in("tg_id", ids)]);
      st = a.data || []; au = b.data || [];
    }
    const S2 = new Map(st.map((x: any) => [String(x.tg_id), x])), A2 = new Map(au.map((x: any) => [String(x.tg_id), x]));
    return json({ ok: true, requests: (rs || []).map((r: any) => { const s: any = S2.get(String(r.tg_id)) || {}, u: any = A2.get(String(r.tg_id)) || {};
      return { id: r.id, type: r.type, body: r.body, status: r.status, note: r.note, assigned_to: r.assigned_to, created_at: r.created_at, updated_at: r.updated_at,
        full_name: s.full_name || [u.first_name, u.last_name].filter(Boolean).join(" ") || null, username: s.username || u.username || null, grp: s.grp || null }; }) });
  }
  if (A === "req_status") {
    const status = String(P.status || ""), note = P.note == null ? null : String(P.note).trim().slice(0, 300) || null;
    if (!["received", "in_progress", "ready", "rejected"].includes(status)) return json({ error: "حالة غلط" }, 400);
    const { data: r } = await db.from("office_requests").update({ status, note, updated_at: new Date().toISOString() }).eq("id", Number(P.id)).select("tg_id, type").maybeSingle();
    if (!r) return json({ error: "الطلب ما موجود" }, 404);
    if (Number(r.tg_id) > 0) await tgApi("sendMessage", { chat_id: r.tg_id, text: `📨 تحديث على طلبك (${REQ_TYPES[r.type] || ""})\nالحالة: ${REQ_STATUS[status]}${note ? `\n📝 ${note}` : ""}`, reply_markup: APP_KB });
    return json({ ok: true });
  }
  if (A === "assign") {
    if (P.kind !== "req") return json({ error: "نوع غير مدعوم" }, 400);
    const to = String(P.to || "").replace(/^@/, "").toLowerCase();
    const { data: who } = await db.from("admins").select("tg_id, username, notify_tg").eq("username", to).maybeSingle();
    if (!who) return json({ error: "هذا مو من الإدارة" }, 400);
    const { data: r } = await db.from("office_requests").update({ assigned_to: who.username, updated_at: new Date().toISOString() }).eq("id", Number(P.id)).select("type, body").maybeSingle();
    if (!r) return json({ error: "الطلب ما موجود" }, 404);
    if (tgTarget(who) && String(who.tg_id) !== String(user.id)) await tgApi("sendMessage", { chat_id: tgTarget(who), text: `📌 @${by} حوّل إليك طلباً\n${REQ_TYPES[r.type] || ""}\n\n${String(r.body).slice(0, 500)}`, reply_markup: OFFICE_KB("#requests") });
    return json({ ok: true, assigned_to: who.username });
  }
  if (A === "faq_save") {
    const q = String(P.q || "").trim(), a = String(P.a || "").trim();
    if (q.length < 2 || q.length > 200 || !a || a.length > 2000) return json({ error: "اكتب السؤال والجواب" }, 400);
    const row = { q, a, updated_by: by, updated_at: new Date().toISOString() };
    const { data, error } = P.id ? await db.from("faq").update(row).eq("id", Number(P.id)).select("*").maybeSingle() : await db.from("faq").insert(row).select("*").single();
    if (error || !data) return json({ error: "ما انحفظ" }, 500);
    return json({ ok: true, data });
  }
  if (A === "faq_delete") { await db.from("faq").delete().eq("id", Number(P.id)); return json({ ok: true }); }
  if (A === "digest_pref") {
    if (typeof P.weekly === "boolean") { await db.from("office_prefs").upsert({ tg_id: user.id, weekly: P.weekly, updated_at: new Date().toISOString() }); return json({ ok: true, weekly: P.weekly }); }
    const { data } = await db.from("office_prefs").select("weekly").eq("tg_id", user.id).maybeSingle();
    return json({ ok: true, weekly: !!data?.weekly, linked: !!tgTarget(admin) });
  }
  if (A === "insights") { // آخر 30 يوم
    const since = new Date(Date.now() - 30 * 864e5);
    const [{ data: ch }, { data: rq }] = await Promise.all([db.from("timetable_changes").select("type, lecture_id").gte("date", since.toISOString().slice(0, 10)),
      db.from("office_requests").select("type").gte("created_at", since.toISOString())]);
    const lid = topOf((ch || []).map((c: any) => c.lecture_id));
    let course = null; if (lid) { const { data: l } = await db.from("timetable").select("course").eq("id", lid).maybeSingle(); course = l?.course ?? null; }
    return json({ ok: true, top_change_type: topOf((ch || []).map((c: any) => c.type)), top_course: course, top_req_type: topOf((rq || []).map((r: any) => r.type)),
      counts: { changes: (ch || []).length, requests: (rq || []).length } });
  }
  if (A === "backup_export") { if (admin.role !== "owner") return json({ error: "للمالك فقط" }, 403); return json(await backupExport()); }
  return json({ error: "unknown action" }, 400);
});
