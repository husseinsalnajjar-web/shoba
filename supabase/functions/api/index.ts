// Supabase Edge Function: api
// لوحة التحكم + مزامنة Google Classroom
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// كاش قصير (10 ثواني) للقراءات المتكررة (تحقق المستخدم والإعدادات) — يخفف الضغط على السيرفر
const TTL: Record<string, number> = { students: 25000, admins: 60000, settings: 60000 };
const CC = new Map<string, { t: number; st: number; h: [string, string][]; b: ArrayBuffer }>();
const ctab = (u: string) => (u.match(/\/rest\/v1\/([a-z_]+)/) || [])[1] || "";
const cfetch: typeof fetch = async (input, init) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const m = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase(), tb = ctab(u);
  const ttl = TTL[tb]; if (ttl === undefined) return fetch(input, init);
  if (m !== "GET" && m !== "HEAD") { for (const k of CC.keys()) if (ctab(k) === tb) CC.delete(k); return fetch(input, init); }
  const hd = new Headers(init?.headers); const key = u + "|" + (hd.get("accept") || "") + "|" + (hd.get("prefer") || "") + "|" + (hd.get("range") || "");
  const c = CC.get(key); if (c && Date.now() - c.t < ttl) return new Response(c.b.slice(0), { status: c.st, headers: c.h });
  const r = await fetch(input, init); if (!r.ok) return r;
  const b = await r.arrayBuffer(), h = [...r.headers.entries()] as [string, string][];
  if (CC.size > 800) CC.clear(); CC.set(key, { t: Date.now(), st: r.status, h, b });
  return new Response(b.slice(0), { status: r.status, headers: h });
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { global: { fetch: cfetch } });
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const TABLES = ["subjects", "posts", "announcements", "exams", "schedule", "timetable", "holidays"];
const OWNER_ONLY = ["subjects", "schedule", "holidays"];
const APP_LINK = "https://ai-babylon.github.io/albawsala/";
const SITE = "https://ai-babylon.github.io/albawsala/";
// ===== إشعارات الموبايل (Web Push) =====
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch (_) { /* ignore */ } }
async function pushTo(sub: any, payload: any) {
  if (!VAPID_PRIVATE) return false;
  const lines = String(payload.text || payload.caption || "").split("\n").map((x: string) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "ملخصات الشعبة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), image: payload.photo || undefined, url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
}

async function verifyTelegram(initData: string) {
  if (!initData || !BOT_TOKEN) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get("hash");
  p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(new TextEncoder().encode("WebAppData"), BOT_TOKEN);
  const sig = new Uint8Array(await hmac(secret, dcs));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash) return null;
  const age = Date.now() / 1000 - Number(p.get("auth_date") || 0);
  if (age > 7 * 86400) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch { return null; }
}

// ===== دخول الموقع بدون تيليكرام: رمز موقّع يصدره التطبيق من داخل تيليكرام =====
const enc = new TextEncoder();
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
    const good = b64u(new Uint8Array(await hmac(enc.encode("web:" + BOT_TOKEN), p)));
    if (good !== sig) return null;
    const d = JSON.parse(new TextDecoder().decode(unb64u(p)));
    if (!d.id || d.exp < Date.now() / 1000) return null;
    return { id: d.id, username: d.u || undefined, first_name: d.f || undefined, last_name: d.l || undefined };
  } catch { return null; }
}

async function notifyOwner(text: string) {
  try {
    const { data } = await db.from("admins").select("tg_id").in("role", ["owner", "rep"]);
    for (const o of data || []) if (o.tg_id) await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: o.tg_id, text }),
    });
  } catch (_) { /* ignore */ }
}

async function getAdmin(user: any) {
  if (!user) return null;
  const uname = (user.username || "").toLowerCase();
  // الصلاحية مربوطة بآيدي تيليكرام. اليوزر يُستخدم مرة وحدة بس لربط مشرف جديد ما عنده آيدي بعد.
  const { data } = await db.from("admins").select("*").eq("tg_id", user.id).maybeSingle();
  if (data) return data;
  if (!uname || !(Number(user.id) > 0)) return null; // الربط باليوزر لحسابات تلي الحقيقية فقط (يوزر الموقع يكتبه الشخص)
  const { data: byName } = await db.from("admins").select("*").eq("username", uname).is("tg_id", null).maybeSingle();
  if (!byName) return null;
  await db.from("admins").update({ tg_id: user.id }).eq("username", uname).is("tg_id", null);
  return { ...byName, tg_id: user.id };
}

async function syncAuthorized(body: any) {
  if (body.oauth) {
    const r = await fetch("https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + encodeURIComponent(body.oauth));
    if (!r.ok) return false;
    const t = await r.json();
    const { data } = await db.from("settings").select("value").eq("key", "classroom_email").maybeSingle();
    return !!data && !!t.email && t.email.toLowerCase() === data.value.toLowerCase() && String(t.email_verified) === "true";
  }
  const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").single();
  return !!s && !!body.secret && body.secret === s.value;
}


// ===== إشعار الطلاب بكل منشور جديد (تلي + Push) =====
const bgRun = (p: Promise<unknown>) => { const j = p.catch((e) => console.error(e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };
async function notifyPublished(kind: "post" | "ann", rows: any[]) {
  rows = (rows || []).filter((r) => r && r.status === "approved");
  if (!rows.length) return 0;
  const subIds = [...new Set(rows.map((r) => r.subject_id).filter(Boolean))];
  const { data: subs } = subIds.length ? await db.from("subjects").select("id, name").in("id", subIds) : { data: [] as any[] };
  const sn = new Map((subs || []).map((x: any) => [x.id, x.name]));
  const one = (r: any) => {
    const sub = r.subject_id && sn.get(r.subject_id) ? " — " + sn.get(r.subject_id) : "";
    const body = r.body || r.note ? "\n" + String(r.body || r.note).slice(0, 300) : "";
    return kind === "ann" ? `📢 إعلان${sub}\n${r.title}${body}` : `📚 مادة جديدة${sub}\n${r.title}`;
  };
  const text = rows.length === 1 ? one(rows[0]) : `${kind === "ann" ? "📢 إعلانات جديدة" : "📚 ملفات جديدة"} (${rows.length})\n` + rows.slice(0, 8).map((r) => "• " + r.title).join("\n") + (rows.length > 8 ? "\n…" : "");
  const groups = rows.length === 1 ? rows[0].groups : null;
  let targets = await reminderTargets();
  if (groups?.length) targets = targets.filter((t: any) => t.grp && groups.includes(t.grp));
  return await sendMany(targets, () => ({ text: text.slice(0, 3500), reply_markup: KB }));
}

async function classroomSync(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);

  for (const c of body.courses || []) {
    await db.from("classroom_courses").upsert({ id: c.id, name: c.name, updated_at: new Date().toISOString() },
      { onConflict: "id", ignoreDuplicates: false });
  }
  const { data: map } = await db.from("classroom_courses").select("id, subject_id");
  const m = Object.fromEntries((map || []).map((r: any) => [r.id, r.subject_id]));
  let added = 0, anns = 0;
  const freshPosts: any[] = [], freshAnns: any[] = [];
  const recent = (d: any) => !!d && Date.now() - new Date(d).getTime() < 36 * 3600e3; // ما نبلّغ عن مواد قديمة تنسحب لأول مرة
  for (const it of body.items || []) {
    if (!it.external_id) continue;
    const hasFile = !!(it.url && String(it.url).trim());
    if (!hasFile) {
      // رسالة بدون ملف = إعلان (مو محاضرة)
      const { data: r } = await db.from("announcements").upsert({
        external_id: it.external_id, source: "classroom", subject_id: m[it.course_id] ?? null, title: String(it.title || "").slice(0, 200) || "إعلان من الدكتور",
        body: it.note ? String(it.note).slice(0, 8000) : null, created_by: "classroom", status: "approved", created_at: it.created_at || undefined,
      }, { onConflict: "external_id", ignoreDuplicates: true }).select();
      if (r && r.length) { anns += r.length; if (recent(it.created_at)) freshAnns.push(...r); await db.from("ann_meta").upsert({ ann_id: r[0].id, notify: true, notified_at: new Date().toISOString() }); }
      continue;
    }
    const { data: r } = await db.from("posts").upsert({
      external_id: it.external_id, course_id: it.course_id, subject_id: m[it.course_id] ?? null,
      section: "doctor", title: it.title, note: it.note ?? null, url: it.url, type: it.type || "link",
      source: "classroom", created_at: it.created_at,
    }, { onConflict: "external_id", ignoreDuplicates: true }).select();
    if (r && r.length) { added += r.length; if (recent(it.created_at)) freshPosts.push(...r.map((x: any) => ({ ...x, status: x.status || "approved" }))); }
  }
  for (const it of body.deadlines || []) {
    await db.from("exams").upsert({
      external_id: it.external_id, course_id: it.course_id, subject_id: m[it.course_id] ?? null,
      title: it.title, exam_at: it.due_at, kind: "homework", source: "classroom", url: it.url, note: it.note ?? null, status: "approved",
    }, { onConflict: "external_id" });
  }
  bgRun((async () => { if (freshAnns.length) await notifyPublished("ann", freshAnns); if (freshPosts.length) await notifyPublished("post", freshPosts); })());
  return json({ ok: true, added, announcements: anns, deadlines: (body.deadlines || []).length });
}

// ===== Timetable helpers =====
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_LINK }]] };
const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
function baghdadNow() {
  const n = new Date(Date.now() + 3 * 3600e3);
  return { day: n.getUTCDay(), date: n.toISOString().slice(0, 10), minutes: n.getUTCHours() * 60 + n.getUTCMinutes() };
}
const toMin = (t: string) => { const [h, m] = (t || "0:0").split(":").map(Number); return h * 60 + m; };
const fmt12 = (t: string) => { const [h, m] = (t || "0:0").split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}`; };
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
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }).then((r) => r.json()).catch(() => null);
}
async function setting(k: string) {
  const { data } = await db.from("settings").select("value").eq("key", k).maybeSingle();
  return data?.value as string | undefined;
}
async function holidayOn(date: string) {
  const { data } = await db.from("holidays").select("title").lte("start_date", date).gte("end_date", date).limit(1);
  return data && data[0];
}
async function reminderTargets() {
  const [{ data: subs }, { data: st }, { data: ps }] = await Promise.all([db.from("subscribers").select("tg_id"), db.from("students").select("tg_id, grp"),
    db.from("push_subs").select("endpoint, p256dh, auth, tg_id")]);
  const g: Record<string, string> = Object.fromEntries((st || []).map((s: any) => [String(s.tg_id), s.grp]));
  const by = new Map<string, any>();
  for (const s of subs || []) by.set(String(s.tg_id), { tg_id: s.tg_id, grp: g[String(s.tg_id)] || null, tg: true, push: [] });
  for (const p of ps || []) {
    const k = String(p.tg_id);
    if (!by.has(k)) by.set(k, { tg_id: p.tg_id, grp: g[k] || null, tg: false, push: [] });
    by.get(k).push.push(p);
  }
  return [...by.values()];
}
const forGrp = (e: any, grp: string | null) => !grp || !(e.groups && e.groups.length) || e.groups.includes(grp);
async function sendMany(list: any[], build: (p: any) => any) {
  let sent = 0;
  for (const p of list) {
    const payload = build(p);
    if (!payload) continue;
    let ok = false;
    if (p.tg !== false) {
      const r: any = payload.poll ? await tgApi("sendPoll", { chat_id: p.tg_id, ...payload.poll })
        : await tgApi(payload.photo ? "sendPhoto" : "sendMessage", { chat_id: p.tg_id, ...payload });
      if (r?.ok) ok = true;
      else if (r && r.error_code === 403) await db.from("subscribers").delete().eq("tg_id", p.tg_id);
      await new Promise((res) => setTimeout(res, 45));
    }
    if (p.push?.length) { const rs = await Promise.all(p.push.map((x: any) => pushTo(x, payload))); if (rs.some(Boolean)) ok = true; }
    if (ok) sent++;
  }
  return sent;
}
const kindAr = (k: string) => (k === "practical" ? "عملي" : "نظري");
function lectLine(l: any, ch: any) {
  const room = ch?.type === "moved" && ch.new_room ? `${ch.new_room} (قاعة جديدة 🔁)` : l.room || "";
  const st = ch?.type === "cancelled" ? "\n❌ ملغاة اليوم" : ch?.type === "postponed" ? "\n⏸ مؤجلة" : "";
  return `🕐 ${fmt12(l.start_time)}–${fmt12(l.end_time)} • ${l.course} (${kindAr(l.kind)})\n📍 ${room}${st}${ch?.note ? "\n📝 " + ch.note : ""}`;
}

async function morningDigest(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const { day, date } = baghdadNow();
  const targets = await reminderTargets();
  if (!targets.length) return json({ ok: true, sent: 0 });
  const hol = await holidayOn(date);
  if (hol) return json({ ok: true, holiday: true, sent: await sendMany(targets, () => ({ text: `🎉 اليوم عطلة${hol.title ? ": " + hol.title : ""}\nلا توجد محاضرات. استمتع بيومك 🌷` })) });
  const online = (await setting("online_days") || "2").split(",").map(Number);
  if (online.includes(day)) {
    const img = await setting("online_image");
    return json({ ok: true, online: true, sent: await sendMany(targets, () => img
      ? { photo: img, caption: "💻 صباح الخير! اليوم دوام إلكتروني\nهذا جدول اليوم 👆", reply_markup: KB }
      : { text: "💻 صباح الخير! اليوم دوام إلكتروني", reply_markup: KB }) });
  }
  const { data: lects } = await db.from("timetable").select("*").eq("status", "approved").eq("day", day).order("period");
  if (!lects?.length) return json({ ok: true, sent: 0 });
  const { data: chs } = await db.from("timetable_changes").select("*").eq("date", date);
  const chOf = (id: string) => (chs || []).find((c: any) => c.lecture_id === id);
  const sent = await sendMany(targets, (p) => {
    if (!p.grp) return null;
    const mine = lects.filter((l: any) => (l.groups || []).includes(p.grp));
    if (!mine.length) return { text: `☀️ صباح الخير!\nمجموعة ${p.grp}: لا توجد محاضرات اليوم ☕`, reply_markup: KB };
    return { text: `☀️ صباح الخير! محاضرات اليوم — مجموعة ${p.grp}:\n\n${mine.map((l: any) => lectLine(l, chOf(l.id))).join("\n\n")}`, reply_markup: KB };
  });
  return json({ ok: true, sent });
}

async function eveningDigest(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const n = new Date(Date.now() + 3 * 3600e3 + 864e5);
  const day = n.getUTCDay(), date = n.toISOString().slice(0, 10);
  if (day === 5 || day === 6) return json({ ok: true, skipped: "weekend" });
  const targets = await reminderTargets();
  if (!targets.length) return json({ ok: true, sent: 0 });
  const hol = await holidayOn(date);
  if (hol) return json({ ok: true, holiday: true, sent: await sendMany(targets, () => ({ text: `🎉 غداً عطلة${hol.title ? ": " + hol.title : ""}\nلا توجد محاضرات. استرح 🌷` })) });
  const online = (await setting("online_days") || "2").split(",").map(Number);
  if (online.includes(day)) {
    const img = await setting("online_image");
    return json({ ok: true, online: true, sent: await sendMany(targets, () => img
      ? { photo: img, caption: `💻 غداً (${DAY_AR[day]}) دوام إلكتروني\nهذا الجدول 👆`, reply_markup: KB }
      : { text: `💻 غداً (${DAY_AR[day]}) دوام إلكتروني`, reply_markup: KB }) });
  }
  const { data: lects } = await db.from("timetable").select("*").eq("status", "approved").eq("day", day).order("period");
  if (!lects?.length) return json({ ok: true, sent: 0 });
  const { data: chs } = await db.from("timetable_changes").select("*").eq("date", date);
  const chOf = (id: string) => (chs || []).find((c: any) => c.lecture_id === id);
  const sent = await sendMany(targets, (p) => {
    if (!p.grp) return null;
    const mine = lects.filter((l: any) => (l.groups || []).includes(p.grp));
    if (!mine.length) return { text: `🌙 غداً (${DAY_AR[day]}) — مجموعة ${p.grp}:\nلا توجد محاضرات ☕`, reply_markup: KB };
    return { text: `🌙 محاضرات الغد (${DAY_AR[day]}) — مجموعة ${p.grp}:\n\n${mine.map((l: any) => lectLine(l, chOf(l.id)).replace("ملغاة اليوم", "ملغاة")).join("\n\n")}`, reply_markup: KB };
  });
  return json({ ok: true, sent });
}

// ===== سؤال اليوم بالتلي: اختبار (quiz poll) من أسئلة المحاضرات الملخّصة =====
// يوصل بس للي فعّلوه من التطبيق (جدول quiz_subs). settings.daily_quiz = "0" يطفيه للكل. body.only = tg_id للتجربة.
async function dailyQuiz(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  if (!body.only && (await setting("daily_quiz")) === "0") return json({ ok: true, skipped: "off" }); // مفتاح عام للطوارئ
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  let state: any = {}; try { state = JSON.parse((await setting("quiz_state")) || "{}"); } catch { /* */ }
  if (!body.only && state.day === today) return json({ ok: true, skipped: "already today" });
  const [{ data: rows }, { data: subs }] = await Promise.all([
    db.from("study").select("post_id, title, subject_id, quiz, created_at").eq("status", "ok"), db.from("subjects").select("id, name")]);
  const nm: Record<string, string> = Object.fromEntries((subs || []).map((x: any) => [x.id, x.name]));
  const clean = (t: any) => String(t ?? "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  const pool: any[] = [];
  for (const r of rows || []) (r.quiz || []).forEach((q: any, i: number) => {
    const o = (q.o || []).map(clean);
    if (q.exam || o.length < 2 || o.length > 10 || o.some((x: string) => !x || x.length > 100) || !Number.isInteger(q.a) || q.a < 0 || q.a >= o.length) return;
    const qq = clean(q.q); if (!qq || qq.length > 240) return;
    pool.push({ key: r.post_id + ":" + i, q: qq, o, a: q.a, e: clean(q.e), s: q.s, subj: nm[r.subject_id] || "", t: new Date(r.created_at).getTime() });
  });
  if (!pool.length) return json({ ok: true, skipped: "no questions" });
  const used = new Set<string>(state.used || []);
  let fresh = pool.filter((x) => !used.has(x.key));
  if (!fresh.length) { used.clear(); fresh = pool; }
  // نفضّل أسئلة المحاضرات الأحدث (آخر أسبوعين) حتى تكون مراجعة للي انشرح هسه
  const recent = fresh.filter((x) => Date.now() - x.t < 14 * 864e5);
  const pickFrom = recent.length ? recent : fresh;
  const it = pickFrom[Math.floor(Math.random() * pickFrom.length)];
  // نخلط الخيارات حتى الجواب الصحيح ما يكون دايماً بنفس المكان
  const idx = it.o.map((_: any, k: number) => k).sort(() => Math.random() - 0.5);
  const options = idx.map((k: number) => ({ text: it.o[k] }));
  const correct = idx.indexOf(it.a);
  const head = `🧠 سؤال اليوم${it.subj ? " — " + it.subj : ""}\n\n`;
  const slide = it.s ? ` (سلايد ${it.s})` : "";
  const poll = {
    question: (head + it.q).slice(0, 300), options, type: "quiz", correct_option_id: correct, is_anonymous: true,
    explanation: ((it.e || "الجواب الصحيح: " + it.o[it.a]).slice(0, 195 - slide.length) + slide), disable_notification: true, reply_markup: KB,
  };
  if (body.only) { const r: any = await tgApi("sendPoll", { chat_id: body.only, ...poll }); return json({ ok: !!r?.ok, r }); }
  const { data: qs } = await db.from("quiz_subs").select("tg_id"); // بس الطلاب اللي فعّلوا "سؤال اليوم"
  const targets = (qs || []).map((x: any) => ({ tg_id: x.tg_id, tg: true, push: [] }));
  if (!targets.length) return json({ ok: true, skipped: "no subscribers" });
  const sent = await sendMany(targets, () => ({ poll }));
  used.add(it.key);
  await db.from("settings").upsert({ key: "quiz_state", value: JSON.stringify({ day: today, used: [...used].slice(-400) }) });
  return json({ ok: true, sent, key: it.key });
}

async function weeklyDigest(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const now = new Date(), since = new Date(now.getTime() - 7 * 864e5).toISOString(), until = new Date(now.getTime() + 8 * 864e5).toISOString();
  const [{ data: posts }, { data: subs }, { data: exams }, { count: nStudy }] = await Promise.all([
    db.from("posts").select("subject_id").gte("created_at", since).not("subject_id", "is", null),
    db.from("subjects").select("id, name"),
    db.from("exams").select("title, kind, exam_at, subject_id, groups").eq("status", "approved").gte("exam_at", now.toISOString()).lte("exam_at", until).order("exam_at"),
    db.from("study").select("post_id", { count: "exact", head: true }).eq("status", "ok").gte("created_at", since)]);
  const nm: Record<string, string> = Object.fromEntries((subs || []).map((x: any) => [x.id, x.name]));
  const cnt: Record<string, number> = {};
  for (const p of posts || []) cnt[p.subject_id] = (cnt[p.subject_id] || 0) + 1;
  const total = (posts || []).length, ex = (exams || []).filter((e: any) => nm[e.subject_id] || e.kind !== "homework");
  if (!total && !nStudy && !ex.length) return json({ ok: true, skipped: "empty" });
  const day = (d: string) => new Date(d).toLocaleDateString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", day: "numeric", month: "numeric" });
  let text = "📚 ملخص الأسبوع";
  if (total) text += `\n\nنُشر ${total} ${total === 1 ? "ملف جديد" : total <= 10 ? "ملفات جديدة" : "ملف جديد"}:\n` + Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${nm[k] || "مادة"} (${v})`).join("\n");
  if (nStudy) text += `\n\n🧠 جُهّزت ملخصات واختبارات لـ ${nStudy} ${nStudy === 1 ? "محاضرة" : nStudy <= 10 ? "محاضرات" : "محاضرة"} — افتح المادة واضغط ✨ على المحاضرة`;
  const sent = await sendMany(await reminderTargets(), (p: any) => {
    const mex = ex.filter((e: any) => forGrp(e, p.grp));
    if (!total && !nStudy && !mex.length) return null;
    let t = text;
    if (mex.length) t += `\n\n📅 الأسبوع القادم:\n` + mex.slice(0, 8).map((e: any) => `• ${e.kind === "homework" ? "واجب" : "امتحان"}: ${e.title}${nm[e.subject_id] ? " — " + nm[e.subject_id] : ""} (${day(e.exam_at)})`).join("\n");
    return { text: t, reply_markup: KB };
  });
  return json({ ok: true, sent, files: total, exams: ex.length });
}

// ===== نسخة احتياطية: يسحبها سكربت Google كل أسبوع ويحفظها بـ Drive =====
async function backupExport(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const tables = ["subjects", "posts", "announcements", "exams", "schedule", "timetable", "timetable_changes", "holidays", "settings", "admins",
    "students", "subscribers", "app_users", "classroom_courses", "polls", "poll_votes", "notes"];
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
  if (Array.isArray(out.tables.settings)) out.tables.settings = out.tables.settings.filter((r: any) => r.key !== "sync_secret" && r.key !== "s2_secret");
  out.files = (Array.isArray(out.tables.posts) ? out.tables.posts : []).map((p: any) => p.url).filter((u: string) => /\/storage\/v1\/object\/public\/files\//.test(u || ""));
  return json(out);
}

async function lectureReminders(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const { day, date, minutes } = baghdadNow();
  if (await holidayOn(date)) return json({ ok: true, skipped: "holiday" });
  const online = (await setting("online_days") || "2").split(",").map(Number);
  if (online.includes(day)) return json({ ok: true, skipped: "online" });
  const { data: lects } = await db.from("timetable").select("*").eq("status", "approved").eq("day", day);
  const soon = (lects || []).filter((l: any) => { const d = toMin(l.start_time) - minutes; return d >= 5 && d <= 25; });
  if (!soon.length) return json({ ok: true, sent: 0 });
  const { data: chs } = await db.from("timetable_changes").select("*").eq("date", date);
  const chOf = (id: string) => (chs || []).find((c: any) => c.lecture_id === id);
  const sent = await sendMany(await reminderTargets(), (p) => {
    const l = p.grp && soon.find((x: any) => (x.groups || []).includes(p.grp));
    if (!l) return null;
    const ch = chOf(l.id);
    if (ch && ch.type !== "moved") return null;
    return { text: `⏰ بعد 15 دقيقة:\n${lectLine(l, ch)}` };
  });
  return json({ ok: true, sent });
}

async function sendReminders(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const now = new Date(), until = new Date(now.getTime() + 30 * 3600e3);
  const { data: items } = await db.from("exams").select("*").eq("status", "approved").is("reminded_at", null)
    .gte("exam_at", now.toISOString()).lte("exam_at", until.toISOString()).order("exam_at");
  const due = (items || []).filter((e: any) => e.source !== "classroom" || e.subject_id);
  if (!due.length) return json({ ok: true, sent: 0, items: 0 });
  const { data: subs } = await db.from("subjects").select("id, name");
  const nm: Record<string, string> = Object.fromEntries((subs || []).map((s: any) => [s.id, s.name]));
  const fmt = (d: string) => new Date(d).toLocaleString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", hour: "numeric", minute: "2-digit" });
  const line = (e: any) => `${e.kind === "homework" ? "📝 واجب" : "📅 امتحان"}: ${e.title}${nm[e.subject_id] ? " — " + nm[e.subject_id] : ""}\n🕐 ${fmt(e.exam_at)}`;
  const sent = await sendMany(await reminderTargets(), (p: any) => {
    const mine = due.filter((e: any) => forGrp(e, p.grp));
    return mine.length ? { text: `⏰ تذكير — مواعيد قريبة:\n\n${mine.map(line).join("\n\n")}\n\nبالتوفيق 🌷`, reply_markup: KB } : null;
  });
  await db.from("exams").update({ reminded_at: now.toISOString() }).in("id", due.map((e: any) => e.id));
  return json({ ok: true, sent, items: due.length });
}

// ===== المحادثات =====
const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const muteUntil = (mu: any) => mu && (!mu.until || new Date(mu.until) > new Date()) ? (mu.until || "forever") : null;
async function chatNotify(room: string, fromId: number, name: string, text: string, replyTo: number | null) {
  const ids = new Set<string>(), reply = new Set<string>();
  if (replyTo) { const { data: r } = await db.from("chat_messages").select("tg_id").eq("id", replyTo).maybeSingle(); if (r && r.tg_id !== fromId) { ids.add(String(r.tg_id)); reply.add(String(r.tg_id)); } }
  const cutoff = Date.now() - 10 * 60e3;
  const { data: subs } = await db.from("chat_subs").select("tg_id, last_notified").eq("room", room);
  const due = (subs || []).filter((x: any) => x.tg_id !== fromId && !reply.has(String(x.tg_id)) && (!x.last_notified || new Date(x.last_notified).getTime() < cutoff));
  due.forEach((x: any) => ids.add(String(x.tg_id)));
  if (!ids.size) return;
  if (due.length) await db.from("chat_subs").update({ last_notified: new Date().toISOString() }).eq("room", room).in("tg_id", due.map((x: any) => x.tg_id));
  let roomName = "الدفعة كلها";
  const scm = room.match(/^sec:(\d)$/); if (scm) roomName = "شعبة " + scm[1];
  const sm = room.match(/^s:(.+)$/); if (sm) { const { data: sj } = await db.from("subjects").select("name").eq("id", sm[1]).maybeSingle(); roomName = sj?.name || "مادة"; }
  const arr = [...ids];
  const [{ data: tgs }, { data: ps }] = await Promise.all([db.from("subscribers").select("tg_id").in("tg_id", arr), db.from("push_subs").select("endpoint, p256dh, auth, tg_id").in("tg_id", arr)]);
  const tgSet = new Set((tgs || []).map((x: any) => String(x.tg_id)));
  const list = arr.map((k) => ({ tg_id: +k, tg: tgSet.has(k), push: (ps || []).filter((x: any) => String(x.tg_id) === k) })).filter((x) => x.tg || x.push.length);
  const body = text.length > 140 ? text.slice(0, 140) + "…" : text;
  await sendMany(list, (p: any) => ({ text: reply.has(String(p.tg_id)) ? `↩️ ${name} ردّ عليك في محادثة «${roomName}»\n${body}` : `💬 ${name} في محادثة «${roomName}»\n${body}`, reply_markup: KB }));
}

// ===== صور وفيديوات المحادثات: تنحفظ بقناة التلي، وتنخدم من الكاش مثل الملفات =====
async function chatUpload(form: FormData, user: any, admin: any) {
  if (!user) return json({ error: "سجّل دخول حتى تستخدم المحادثات" }, 403);
  const { data: st } = await db.from("students").select("grp").eq("tg_id", user.id).maybeSingle();
  if (!st?.grp && !admin) return json({ error: "اختار كروبك أول" }, 403);
  const { data: mu } = await db.from("chat_mutes").select("until").eq("tg_id", user.id).maybeSingle();
  if (muteUntil(mu) && !admin) return json({ error: "الأدمن مانعك من الكتابة" }, 403);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return json({ error: "ماكو ملف" }, 400);
  const type = String(file.type || ""), kind = type.startsWith("image/") ? "image" : type.startsWith("video/") ? "video" : "";
  if (!kind) return json({ error: "بس صور وفيديوات" }, 400);
  if (file.size > 20 * 1024 * 1024) return json({ error: "الحد الأقصى 20MB" }, 400);
  if (!admin) {
    const { count } = await db.from("chat_media").select("k", { count: "exact", head: true }).eq("tg_id", user.id).gte("created_at", new Date(Date.now() - 3600e3).toISOString());
    if ((count || 0) >= 20) return json({ error: "وصلت حد الصور لهالساعة، جرّب بعدين" }, 429);
  }
  const ch = ((await setting("chat_channel")) || (await setting("files_channel")) || "").trim();
  if (!ch) return json({ error: "قناة التخزين مو مضبوطة" }, 400);
  const ext = (String(file.name || "").split(".").pop() || (kind === "image" ? "jpg" : "mp4")).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || (kind === "image" ? "jpg" : "mp4");
  const fd = new FormData();
  fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
  fd.append("document", file, `chat.${ext}`);
  const room = String(form.get("room") || "").slice(0, 80);
  let where = "";
  const rs = room.match(/^sec:([123])$/), rj = room.match(/^s:([0-9a-f-]{36})$/i);
  if (rs) where = "شعبة " + rs[1];
  else if (rj) { const { data: sj } = await db.from("subjects").select("name").eq("id", rj[1]).maybeSingle(); where = sj?.name || ""; }
  fd.append("caption", `💬 محادثة التطبيق${where ? " — " + where : ""}`);
  fd.append("disable_notification", "true");
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  if (!r?.ok) return json({ error: "فشل الرفع: " + (r?.description || "خطأ بالاتصال") }, 400);
  const m = r.result, fid = m.document?.file_id || m.video?.file_id || m.animation?.file_id || (m.photo && m.photo[m.photo.length - 1]?.file_id);
  if (!fid) return json({ error: "فشل الرفع" }, 400);
  const k = Array.from(crypto.getRandomValues(new Uint8Array(12))).map((x) => x.toString(16).padStart(2, "0")).join("");
  const { error: ie } = await db.from("chat_media").insert({ k, tg_file: fid, tg_id: user.id, kind, ext, size: file.size, ch, ch_msg: m.message_id || null });
  if (ie) { console.error("chat_media", ie.message); return json({ error: "فشل حفظ الصورة" }, 500); }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const job = cachePut(fid, bytes, ext).catch((e) => console.error("chat cache", e));
  try { (globalThis as any).EdgeRuntime?.waitUntil?.(job); } catch { /* */ }
  return json({ ok: true, k, kind, ext });
}
async function serveChatMedia(req: Request) {
  const k = new URL(req.url).searchParams.get("cm") || "";
  if (!/^[0-9a-f]{24}$/.test(k)) return new Response("not found", { status: 404, headers: cors });
  const { data: cm } = await db.from("chat_media").select("tg_file, ext").eq("k", k).maybeSingle();
  if (!cm) return new Response("not found", { status: 404, headers: cors });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", cm.tg_file).maybeSingle();
  if (c) {
    db.from("file_cache").update({ last_access: new Date().toISOString() }).eq("tg_file", cm.tg_file).then(() => {});
    return Response.redirect(db.storage.from("files").getPublicUrl(c.path).data.publicUrl, 302);
  }
  const f: any = await tgApi("getFile", { file_id: cm.tg_file });
  if (!f?.ok || !f.result?.file_path) return new Response("not found", { status: 404, headers: cors });
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) return new Response("not found", { status: 404, headers: cors });
  try { return Response.redirect(await cachePut(cm.tg_file, new Uint8Array(await r.arrayBuffer()), cm.ext || ""), 302); }
  catch { return new Response("error", { status: 500, headers: cors }); }
}
async function chatLog(row: any) { try { await db.from("chat_log").insert(row); } catch { /* */ } }

// ===== نسخة يومية من المحادثات بقناة التلي الخاصة (ملف نص يُقرأ + ملف JSON للاسترجاع) =====
const bgDay = (off = 0) => new Date(Date.now() + 3 * 3600e3 + off * 864e5).toISOString().slice(0, 10);
const chLink = (ch: string | null, id: number | null) => {
  if (!ch || !id) return "";
  const m = ch.match(/^-100(\d+)$/); if (m) return `https://t.me/c/${m[1]}/${id}`;
  const u = ch.replace(/^@/, ""); return /^[A-Za-z]\w+$/.test(u) ? `https://t.me/${u}/${id}` : "";
};
async function chatBackup(body: any) {
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const ch = ((await setting("chat_channel")) || "").trim();
  if (!ch) return json({ error: "chat_channel مو مضبوطة" }, 400);
  const last = (await setting("chat_backup_last")) || "";
  const yday = bgDay(-1);
  // أول مرة: كل اللي قبل اليوم بملف واحد. بعدها: كل يوم بملفه (ونكمّل الأيام الفايتة لحد 7)
  const jobs: { from: string; to: string; label: string }[] = [];
  if (!last) jobs.push({ from: "2000-01-01", to: yday, label: "كل المحادثات لحد " + yday });
  else { let d = last; for (let i = 0; i < 7; i++) { const nd = new Date(new Date(d + "T12:00:00Z").getTime() + 864e5).toISOString().slice(0, 10); if (nd > yday) break; jobs.push({ from: nd, to: nd, label: nd }); d = nd; } }
  if (body.day && /^\d{4}-\d{2}-\d{2}$/.test(body.day)) { jobs.length = 0; jobs.push({ from: body.day, to: body.day, label: body.day }); }
  const { data: subs } = await db.from("subjects").select("id, name");
  const sname: Record<string, string> = Object.fromEntries((subs || []).map((x: any) => [x.id, x.name]));
  const rname = (r: string) => { const a = r.match(/^sec:(\d)$/); if (a) return "محادثة شعبة " + a[1]; const b = r.match(/^s:(.+)$/); if (b) return "مادة: " + (sname[b[1]] || "؟"); return r === "all" ? "محادثة الدفعة" : r; };
  const hhmm = (t: string) => new Date(new Date(t).getTime() + 3 * 3600e3).toISOString().slice(11, 16);
  const out: any[] = [];
  for (const j of jobs) {
    const start = new Date(j.from + "T00:00:00+03:00").toISOString(), end = new Date(new Date(j.to + "T00:00:00+03:00").getTime() + 864e5).toISOString();
    const msgs: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from("chat_messages").select("id, room, tg_id, name, grp, body, media, reply_to, is_admin, role, created_at").gte("created_at", start).lt("created_at", end).not("deleted", "is", true).order("id").range(from, from + 999);
      msgs.push(...(data || [])); if (!data || data.length < 1000) break;
    }
    const { data: logs } = await db.from("chat_log").select("room, action, actor_name, target_name, body, media, extra, created_at").gte("created_at", start).lt("created_at", end).order("id");
    if (!msgs.length && !(logs || []).length) { out.push({ day: j.label, skipped: true }); if (j.from !== "2000-01-01") await db.from("settings").upsert({ key: "chat_backup_last", value: j.to }); continue; }
    const ks = [...new Set(msgs.filter((m) => m.media?.k).map((m) => m.media.k))];
    const { data: cms } = ks.length ? await db.from("chat_media").select("k, ch, ch_msg").in("k", ks) : { data: [] as any[] };
    const mlink: Record<string, string> = Object.fromEntries((cms || []).map((c: any) => [c.k, chLink(c.ch, c.ch_msg)]));
    const dayName = j.from === j.to ? DAY_AR[new Date(j.from + "T12:00:00Z").getUTCDay()] + " " + j.from : j.label;
    const L: string[] = ["📦 نسخة محادثات التطبيق", "اليوم: " + dayName, `عدد الرسائل: ${msgs.length}`, "═".repeat(30), ""];
    const rooms = [...new Set(msgs.map((m) => m.room))].sort();
    for (const r of rooms) {
      const M = msgs.filter((m) => m.room === r);
      L.push(`■ ${rname(r)} (${M.length} رسالة)`, "");
      let lastD = "";
      for (const m of M) {
        const d = new Date(new Date(m.created_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10);
        if (j.from !== j.to && d !== lastD) { L.push(`— ${d} —`); lastD = d; }
        L.push(`[${hhmm(m.created_at)}] #${m.id} ${m.name}${m.grp ? " • كروب " + m.grp : ""}${m.is_admin ? (m.role === "admin" ? " • مشرف" : " • ممثل") : ""}`);
        if (m.reply_to) L.push(`    ↩️ رد على #${m.reply_to}`);
        if (m.media?.k) L.push(`    ${m.media.t === "video" ? "🎬 فيديو" : "🖼️ صورة"}${mlink[m.media.k] ? ": " + mlink[m.media.k] : ""}`);
        if (m.body) for (const ln of String(m.body).split("\n")) L.push("    " + ln);
        L.push("");
      }
    }
    if ((logs || []).length) {
      const AN: Record<string, string> = { delete: "حذف رسالة", delete_own: "حذف رسالته", report: "بلّغ عن رسالة", mute: "منع من الكتابة", unmute: "رفع المنع" };
      L.push("═".repeat(30), "🛡️ إجراءات المشرفين والتبليغات", "");
      for (const x of logs || []) {
        L.push(`[${hhmm(x.created_at)}] ${x.action === "delete_own" ? (x.target_name || "") : (x.actor_name || "")} ${AN[x.action] || x.action}${x.action !== "delete_own" && x.target_name ? " " + x.target_name : ""}${x.action === "mute" && x.extra ? ` (${x.extra === "forever" ? "دائم" : x.extra + " دقيقة"})` : ""} • ${rname(x.room || "")}`);
        if (x.body) L.push("    «" + String(x.body).replace(/\n/g, " ").slice(0, 500) + "»");
      }
    }
    const fname = j.from === j.to ? `chats-${j.from}` : `chats-until-${j.to}`;
    const fd = new FormData();
    fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
    fd.append("media", JSON.stringify([{ type: "document", media: "attach://t" }, { type: "document", media: "attach://j", caption: `📦 نسخة محادثات ${dayName}\n${msgs.length} رسالة${(logs || []).length ? ` • ${(logs || []).length} إجراء` : ""}` }]));
    fd.append("t", new Blob(["﻿" + L.join("\n")], { type: "text/plain" }), fname + ".txt");
    fd.append("j", new Blob([JSON.stringify({ from: j.from, to: j.to, messages: msgs, log: logs || [] })], { type: "application/json" }), fname + ".json");
    fd.append("disable_notification", "true");
    const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMediaGroup`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) { out.push({ day: j.label, error: r?.description || "send failed" }); break; }
    await db.from("settings").upsert({ key: "chat_backup_last", value: j.to });
    out.push({ day: j.label, msgs: msgs.length, logs: (logs || []).length });
  }
  // تنظيف تلقائي: إذا قاعدة البيانات كبرت (أكثر من 350MB) نمسح رسائل أقدم من 30 يوم (محفوظة بالقناة)
  let cleaned = 0;
  try {
    const { data: sz } = await db.rpc("db_size");
    const done = (await setting("chat_backup_last")) || "";
    if (Number(sz) > 350 * 1024 * 1024 && done) {
      const cut = new Date(Math.min(Date.now() - 30 * 864e5, new Date(done + "T00:00:00+03:00").getTime() + 864e5)).toISOString();
      const { count } = await db.from("chat_messages").delete({ count: "exact" }).lt("created_at", cut);
      await db.from("chat_log").delete().lt("created_at", cut);
      cleaned = count || 0;
    }
  } catch (e) { console.error("chat cleanup", e); }
  return json({ ok: true, out, cleaned });
}
async function grpNotify(name: string, uname: string | null, from: string, to: string) {
  const { data: ad } = await db.from("admins").select("tg_id, role, section").not("tg_id", "is", null);
  const list = (ad || []).filter((a: any) => a.role !== "rep" || SEC[from] === a.section || SEC[to] === a.section).map((a: any) => ({ tg_id: a.tg_id, tg: true, push: [] }));
  await sendMany(list, () => ({ text: `🔁 طلب تغيير كروب\n${name}${uname ? " (@" + uname + ")" : ""}\nيريد الانتقال من مجموعة ${from} (شعبة ${SEC[from]}) إلى مجموعة ${to} (شعبة ${SEC[to]})\n\nوافق أو ارفض من التطبيق: التحكم ← طلبات تغيير المجموعة`, reply_markup: KB }));
}
async function chat(action: string, user: any, admin: any, P: any) {
  if (!user) return json({ error: "سجّل دخول حتى تستخدم المحادثات" }, 403);
  const [{ data: st }, { data: mu0 }] = await Promise.all([db.from("students").select("grp, full_name").eq("tg_id", user.id).maybeSingle(),
    db.from("chat_mutes").select("until").eq("tg_id", user.id).maybeSingle()]);
  const sec = st?.grp ? SEC[st.grp] : null;
  const allSecs = admin?.role === "owner";
  const mySec = admin?.role === "rep" && admin.section ? +admin.section : sec;
  const secs = allSecs ? [1, 2, 3] : mySec ? [mySec] : [];
  const canRoom = async (room: string) => {
    const sm2 = room.match(/^sec:([123])$/); if (sm2) return secs.includes(+sm2[1]);
    const s = room.match(/^s:(.{1,64})$/);
    if (s) { const { data } = await db.from("subjects").select("id").eq("id", s[1]).maybeSingle(); return !!data; }
    return false;
  };
  if (action === "chat_rooms") {
    const { data: pings } = await db.from("chat_ping").select("room, last_id");
    return json({ ok: true, sec, secs, admin: !!admin, pings: pings || [], name: st?.full_name || null, muted: muteUntil(mu0) });
  }
  const room = String(P.room || "").slice(0, 80);
  if (action === "chat_fetch") {
    if (!(await canRoom(room))) return json({ error: "ما عندك صلاحية لهذي المحادثة" }, 403);
    let q = db.from("chat_messages").select("id, tg_id, name, grp, body, media, reply_to, is_admin, role, deleted, created_at").eq("room", room).not("deleted", "is", true).order("id", { ascending: false }).limit(60);
    if (P.before) q = q.lt("id", +P.before);
    if (P.after) q = q.gt("id", +P.after);
    if (P.who) { const { data: wm } = await db.from("chat_messages").select("tg_id").eq("id", +P.who || 0).eq("room", room).maybeSingle(); q = q.eq("tg_id", wm?.tg_id || -1); }
    const [{ data }, { data: sb }] = await Promise.all([q, db.from("chat_subs").select("room").eq("tg_id", user.id).eq("room", room).maybeSingle()]);
    const rows = (data || []).reverse();
    const msgs = rows.map((m: any) => ({ id: m.id, name: m.name, grp: m.grp, body: m.deleted ? "" : m.body, media: m.media || null, reply_to: m.reply_to, is_admin: m.is_admin, role: m.role, deleted: m.deleted, created_at: m.created_at, mine: m.tg_id === user.id, uid: admin ? m.tg_id : undefined }));
    let reports: Record<string, number> | undefined;
    if (admin && rows.length) {
      const { data: rp } = await db.from("chat_reports").select("msg_id").in("msg_id", rows.map((m: any) => m.id));
      reports = {}; for (const r of rp || []) reports[r.msg_id] = (reports[r.msg_id] || 0) + 1;
    }
    return json({ ok: true, msgs, reports, muted: muteUntil(mu0), sub: !!sb });
  }
  if (action === "chat_send") {
    const name = st?.full_name || (admin ? (user.first_name || "المشرف") : null);
    if (!name) return json({ error: "اكتب اسمك الثلاثي أول" }, 400);
    if (!(await canRoom(room))) return json({ error: "ما عندك صلاحية لهذي المحادثة" }, 403);
    const text = String(P.body || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1000);
    let media: any = null;
    const rateQ = admin ? Promise.resolve({ count: 0 } as any) : db.from("chat_messages").select("id", { count: "exact", head: true }).eq("tg_id", user.id).gte("created_at", new Date(Date.now() - 60e3).toISOString());
    if (P.media?.k) {
      const { data: cm } = await db.from("chat_media").select("k, kind, ext, tg_id").eq("k", String(P.media.k)).maybeSingle();
      if (!cm || cm.tg_id !== user.id) return json({ error: "الصورة مو موجودة، ارفعها مرة ثانية" }, 400);
      media = { k: cm.k, t: cm.kind, ext: cm.ext, w: Math.min(10000, +P.media.w || 0) || null, h: Math.min(10000, +P.media.h || 0) || null };
    }
    if (!text && !media) return json({ error: "الرسالة فارغة" }, 400);
    const mt = muteUntil(mu0);
    if (mt && !admin) return json({ error: mt === "forever" ? "الأدمن مانعك من الكتابة" : "الأدمن مانعك من الكتابة لحد " + new Date(mt).toLocaleString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", hour: "numeric", minute: "2-digit" }) }, 403);
    const { count } = await rateQ;
    if (!admin && (count || 0) >= 8) return json({ error: "بطّئ شوية، جرّب بعد دقيقة" }, 429);
    const reply_to = P.reply_to ? +P.reply_to || null : null;
    const { data, error } = await db.from("chat_messages").insert({ room, tg_id: user.id, name, grp: st?.grp || null, body: text, media, reply_to, is_admin: !!admin, role: admin?.role || null }).select("id, created_at").single();
    if (error) return json({ error: error.message }, 500);
    const job = chatNotify(room, user.id, name, text || (media?.t === "video" ? "🎬 فيديو" : "🖼️ صورة"), reply_to).catch(() => {});
    try { (globalThis as any).EdgeRuntime?.waitUntil?.(job); } catch { /* */ }
    return json({ ok: true, id: data.id, created_at: data.created_at });
  }
  if (action === "chat_delete" || action === "chat_report") {
    const id = +P.id || 0;
    const { data: m } = await db.from("chat_messages").select("id, tg_id, name, room, body, media, created_at").eq("id", id).maybeSingle();
    if (!m || !(await canRoom(m.room))) return json({ error: "الرسالة مو موجودة" }, 404);
    const actorName = st?.full_name || [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "—";
    if (action === "chat_report") {
      if (m.tg_id === user.id) return json({ error: "ما تكدر تبلّغ على رسالتك" }, 400);
      const { data: had } = await db.from("chat_reports").select("msg_id").eq("msg_id", id).eq("tg_id", user.id).maybeSingle();
      await db.from("chat_reports").upsert({ msg_id: id, tg_id: user.id }, { onConflict: "msg_id,tg_id", ignoreDuplicates: true });
      if (!had) await chatLog({ room: m.room, action: "report", actor_tg: user.id, actor_name: actorName, target_tg: m.tg_id, target_name: m.name, body: m.body, media: m.media, msg_at: m.created_at, extra: String(id) });
      return json({ ok: true });
    }
    const own = m.tg_id === user.id && Date.now() - new Date(m.created_at).getTime() < 15 * 60e3;
    if (!admin && !own) return json({ error: "تكدر تحذف رسالتك خلال 15 دقيقة بس" }, 403);
    await chatLog({ room: m.room, action: m.tg_id === user.id ? "delete_own" : "delete", actor_tg: user.id, actor_name: actorName, target_tg: m.tg_id, target_name: m.name, body: m.body, media: m.media, msg_at: m.created_at });
    await db.from("chat_messages").delete().eq("id", id);
    return json({ ok: true });
  }
  if (action === "chat_sub") {
    if (!(await canRoom(room))) return json({ error: "ما عندك صلاحية لهذي المحادثة" }, 403);
    if (P.on) await db.from("chat_subs").upsert({ tg_id: user.id, room }, { onConflict: "tg_id,room", ignoreDuplicates: true });
    else await db.from("chat_subs").delete().eq("tg_id", user.id).eq("room", room);
    const [{ data: s1 }, { data: s2 }] = await Promise.all([db.from("subscribers").select("tg_id").eq("tg_id", user.id).maybeSingle(), db.from("push_subs").select("endpoint").eq("tg_id", user.id).limit(1)]);
    return json({ ok: true, on: !!P.on, reachable: !!s1 || !!(s2 && s2.length) });
  }
  if (action === "chat_mute") {
    if (!admin) return json({ error: "غير مصرح" }, 403);
    const uid = +P.uid || 0, minutes = +P.minutes;
    if (!uid) return json({ error: "طالب غير معروف" }, 400);
    const { data: isAdm } = await db.from("admins").select("tg_id").eq("tg_id", uid).maybeSingle();
    if (isAdm) return json({ error: "ما ينكتم مشرف" }, 400);
    const { data: tn } = await db.from("students").select("full_name, first_name").eq("tg_id", uid).maybeSingle();
    const actorName = st?.full_name || [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "—";
    const lg = { room: String(P.room || "").slice(0, 80) || null, actor_tg: user.id, actor_name: actorName, target_tg: uid, target_name: tn?.full_name || tn?.first_name || null };
    if (minutes === 0) { await db.from("chat_mutes").delete().eq("tg_id", uid); await chatLog({ ...lg, action: "unmute" }); return json({ ok: true }); }
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60e3).toISOString() : null;
    await db.from("chat_mutes").upsert({ tg_id: uid, until, by: user.username || String(user.id) });
    await chatLog({ ...lg, action: "mute", extra: minutes > 0 ? String(minutes) : "forever" });
    return json({ ok: true });
  }
  if (action === "chat_log") {
    if (!admin) return json({ error: "غير مصرح" }, 403);
    const { data } = await db.from("chat_log").select("*").order("id", { ascending: false }).limit(300);
    const rows = (data || []).filter((r: any) => { const m2 = String(r.room || "").match(/^sec:(\d)$/); return !m2 || secs.includes(+m2[1]); }).slice(0, 150)
      .map((r: any) => ({ ...r, actor_tg: undefined, target_uid: r.target_tg }));
    return json({ ok: true, log: rows });
  }
  return json({ error: "طلب غير معروف" }, 400);
}

// ===== رفع الملفات على قناة تيليكرام (مخزن مجاني بلا حد بدل Supabase Storage) =====
// القناة بـ settings.files_channel (عامة، والبوت مشرف بيها). إذا مو مضبوطة يرجع nochannel والتطبيق يستعمل التخزين القديم.
async function tgUpload(req: Request) {
  let form: FormData; try { form = await req.formData(); } catch { return json({ error: "bad form" }, 400); }
  const user = (await verifyTelegram(String(form.get("initData") || ""))) || (await verifyWebToken(String(form.get("webToken") || "")));
  const admin = await getAdmin(user);
  if (String(form.get("purpose") || "") === "chat") return chatUpload(form, user, admin);
  if (!admin) return json({ error: "غير مصرح" }, 403);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return json({ error: "ماكو ملف" }, 400);
  if (file.size > 50 * 1024 * 1024) return json({ error: "الحد الأقصى 50MB" }, 400);
  const ch = (await setting("files_channel") || "").trim();
  if (!ch) return json({ error: "قناة الملفات مو مضبوطة", nochannel: true }, 400);
  const fd = new FormData();
  fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
  fd.append("document", file, file.name || "file");
  const cap = String(form.get("caption") || "").slice(0, 1000);
  if (cap) fd.append("caption", cap);
  fd.append("disable_notification", "true");
  const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
  if (!r?.ok) { console.error("tgUpload", ch, r?.description); return json({ error: "فشل الرفع على التلي: " + (r?.description || "خطأ بالاتصال") }, 400); }
  const m = r.result, uname = m.chat?.username;
  if (!uname) return json({ error: "قناة الملفات لازم تكون عامة (Public)" }, 400);
  const fid = m.document?.file_id || null;
  if (fid) { try { const ext = String(file.name || "").split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6); await cachePut(fid, new Uint8Array(await file.arrayBuffer()), ext); } catch (e) { console.error("cache on upload", e); } }
  return json({ ok: true, url: `https://t.me/${uname}/${m.message_id}`, file_id: fid });
}

// ===== تخزين مؤقت للملفات: التلي هو المخزن الدائم، و Supabase Storage كاش (حد ~900MB) =====
// أي ملف ينفتح ينحفظ بالكاش ويُخدم من CDN مباشرة. إذا امتلأت المساحة ينحذف الأقدم فتحاً (ويبقى بالتلي).
const CACHE_LIMIT = 900 * 1024 * 1024;
const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mp3: "audio/mpeg", m4a: "audio/mp4", txt: "text/plain; charset=utf-8",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
async function cachePut(tgFile: string, bytes: Uint8Array, ext: string) {
  const { data: u } = await db.rpc("storage_usage");
  let total = Number((u as any)?.total || 0);
  if (total + bytes.length > CACHE_LIMIT) { // نحذف الأقدم فتحاً لحد ما يكفي المكان
    const { data: old } = await db.from("file_cache").select("tg_file, path, size").order("last_access").limit(200);
    for (const o of old || []) {
      if (total + bytes.length <= CACHE_LIMIT) break;
      await db.storage.from("files").remove([o.path]); await db.from("file_cache").delete().eq("tg_file", o.tg_file);
      total -= Number(o.size) || 0;
    }
  }
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tgFile)))).slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");
  const path = `cache/${h}${ext ? "." + ext : ""}`;
  const { error } = await db.storage.from("files").upload(path, bytes, { contentType: MIME[ext] || "application/octet-stream", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  await db.from("file_cache").upsert({ tg_file: tgFile, path, size: bytes.length, last_access: new Date().toISOString() });
  return db.storage.from("files").getPublicUrl(path).data.publicUrl;
}
// GET ?f=<post_id> : من الكاش إذا موجود، وإلا البوت ينزّله من التلي (حد 20MB) ونحفظه بالكاش. أكبر من هيچ يفتح منشور القناة.
async function serveFile(req: Request) {
  const id = new URL(req.url).searchParams.get("f") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("not found", { status: 404, headers: cors });
  const { data: p } = await db.from("posts").select("title, url, tg_file, status").eq("id", id).maybeSingle();
  if (!p?.tg_file || p.status !== "approved") return new Response("not found", { status: 404, headers: cors });
  const { data: c } = await db.from("file_cache").select("path").eq("tg_file", p.tg_file).maybeSingle();
  if (c) {
    await db.from("file_cache").update({ last_access: new Date().toISOString() }).eq("tg_file", p.tg_file);
    return Response.redirect(db.storage.from("files").getPublicUrl(c.path).data.publicUrl, 302);
  }
  const back = () => Response.redirect(p.url, 302);
  const f: any = await tgApi("getFile", { file_id: p.tg_file });
  if (!f?.ok || !f.result?.file_path) return back();
  const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) return back();
  const ext = (String(f.result.file_path).split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6);
  try { return Response.redirect(await cachePut(p.tg_file, new Uint8Array(await r.arrayBuffer()), ext), 302); }
  catch (e) { console.error("cachePut", e); return back(); }
}


// ===== تقويم الموبايل: اشتراك بجدول الكروب (يتحدث وحده) =====
const ICS_AR: Record<string, string> = { "programming fundamentals": "أساسيات البرمجة", "arabic language i": "اللغة العربية", "introduction to artificial intelligence": "مقدمة في الذكاء الاصطناعي",
  "computer architecture": "معمارية الحاسوب", "mathematics for ai": "رياضيات الذكاء الاصطناعي", "democracy and human rights": "حقوق الإنسان والديمقراطية", "introduction to computer science": "مقدمة في علوم الحاسوب" };
function icsEsc(t: string) { return String(t || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
function icsFold(line: string) {
  const enc = new TextEncoder(), out: string[] = []; let cur = "", n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 73) { out.push(cur); cur = " " + ch; n = 1 + b; } else { cur += ch; n += b; } }
  out.push(cur); return out.join("\r\n");
}
const icsUtc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const BAGHDAD = 3 * 3600e3;
function localMs(date: string, hm: string) { const [h, m] = String(hm || "0:0").split(":").map(Number); return Date.parse(date + "T00:00:00Z") + (h * 60 + m) * 6e4 - BAGHDAD; }
async function icsFeed(grpRaw: string) {
  const grp = String(grpRaw || "").toUpperCase();
  if (!/^[A-F]$/.test(grp)) return new Response("bad group", { status: 400, headers: cors });
  const today = new Date(Date.now() + BAGHDAD).toISOString().slice(0, 10), past = new Date(Date.now() + BAGHDAD - 45 * 864e5).toISOString().slice(0, 10);
  const [{ data: tt }, { data: ch }, { data: hol }, { data: ex }, { data: od }, { data: subs }] = await Promise.all([
    db.from("timetable").select("*").eq("status", "approved").contains("groups", [grp]),
    db.from("timetable_changes").select("lecture_id, date, type").gte("date", past),
    db.from("holidays").select("start_date, end_date").gte("end_date", past),
    db.from("exams").select("*").gte("exam_at", new Date(Date.now() - 7 * 864e5).toISOString()),
    db.from("settings").select("value").eq("key", "online_days").maybeSingle(),
    db.from("subjects").select("id, name")]);
  const online = String(od?.value || "2").split(",").map(Number);
  const sname: Record<string, string> = Object.fromEntries((subs || []).map((x: any) => [x.id, x.name]));
  // بداية الأسبوع (الأحد) بتوقيت بغداد
  const now = new Date(Date.now() + BAGHDAD), sun = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - now.getUTCDay()));
  const dateOf = (base: Date, add: number) => new Date(base.getTime() + add * 864e5).toISOString().slice(0, 10);
  const L: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//shoba//timetable//AR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEsc("جدول كروب " + grp)}`, "X-WR-TIMEZONE:Asia/Baghdad", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H"];
  const stamp = icsUtc(Date.now());
  for (const l of tt || []) {
    if (online.includes(l.day)) continue;
    const first = dateOf(sun, l.day), start = localMs(first, l.start_time), end = localMs(first, l.end_time);
    const exd: string[] = [];
    for (const c of ch || []) if (c.lecture_id === l.id && c.type !== "moved") exd.push(icsUtc(localMs(c.date, l.start_time)));
    for (const h of hol || []) { for (let d = Date.parse(h.start_date + "T00:00:00Z"); d <= Date.parse(h.end_date + "T00:00:00Z"); d += 864e5) {
      const dt = new Date(d); if (dt.getUTCDay() === l.day) exd.push(icsUtc(localMs(dt.toISOString().slice(0, 10), l.start_time))); } }
    const name = ICS_AR[String(l.course || "").toLowerCase().trim()] || l.course;
    L.push("BEGIN:VEVENT", `UID:lec-${l.id}-${grp}@shoba`, `DTSTAMP:${stamp}`, `DTSTART:${icsUtc(start)}`, `DTEND:${icsUtc(end)}`,
      "RRULE:FREQ=WEEKLY;UNTIL=20270801T000000Z", `SUMMARY:${icsEsc(`${name} (${l.kind === "practical" ? "عملي" : "نظري"})`)}`,
      `LOCATION:${icsEsc(l.room || "")}`, `DESCRIPTION:${icsEsc([l.label, l.teacher, l.course].filter(Boolean).join("\n"))}`);
    if (exd.length) L.push("EXDATE:" + [...new Set(exd)].join(","));
    L.push("BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", `DESCRIPTION:${icsEsc(name)}`, "END:VALARM", "END:VEVENT");
  }
  for (const e of ex || []) {
    if (e.status && e.status !== "approved") continue;
    if (e.groups && e.groups.length && !e.groups.includes(grp)) continue;
    const t = Date.parse(e.exam_at), hw = e.kind === "homework", sn = sname[e.subject_id] || "";
    L.push("BEGIN:VEVENT", `UID:exam-${e.id}-${grp}@shoba`, `DTSTAMP:${stamp}`, `DTSTART:${icsUtc(t)}`, `DTEND:${icsUtc(t + (hw ? 15 : 60) * 6e4)}`,
      `SUMMARY:${icsEsc(`${hw ? "📝 واجب" : "📌 امتحان"}: ${e.title}${sn ? " — " + sn : ""}`)}`, `LOCATION:${icsEsc(e.location || "")}`,
      `DESCRIPTION:${icsEsc([e.note, e.url].filter(Boolean).join("\n"))}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:${hw ? "-PT12H" : "-P1D"}`, `DESCRIPTION:${icsEsc(e.title)}`, "END:VALARM", "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return new Response(L.map(icsFold).join("\r\n") + "\r\n", { headers: { ...cors, "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `inline; filename="shoba-${grp}.ics"`, "Cache-Control": "public, max-age=1800" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET" && new URL(req.url).searchParams.has("f")) return serveFile(req);
  if (req.method === "GET" && new URL(req.url).searchParams.has("cm")) return serveChatMedia(req);
  if (req.method === "GET" && new URL(req.url).searchParams.has("ics")) return icsFeed(new URL(req.url).searchParams.get("ics") || "");
  if ((req.headers.get("content-type") || "").startsWith("multipart/form-data")) return tgUpload(req);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  if (body.action === "classroom_sync") return classroomSync(body);
  if (body.action === "send_reminders") return sendReminders(body);
  if (body.action === "morning_digest") return morningDigest(body);
  if (body.action === "evening_digest") return eveningDigest(body);
  if (body.action === "lecture_reminders") return lectureReminders(body);
  if (body.action === "weekly_digest") return weeklyDigest(body);
  if (body.action === "daily_quiz") return dailyQuiz(body);
  if (body.action === "chat_backup") return chatBackup(body);
  if (body.action === "translated_add") { // نسخة مترجمة (عربي فوق الإنكليزي) لمحاضرة دكتور: تنرفع للقناة وتنضاف لملخصات الطلاب بعلامة "مترجم"
    if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
    const P = body.payload || {};
    const { data: src } = await db.from("posts").select("id, subject_id, title").eq("id", P.from).maybeSingle();
    if (!src) return json({ error: "no source post" }, 404);
    let bytes = Uint8Array.from(atob(String(P.b64 || "")), (c) => c.charCodeAt(0));
    if (!bytes.length && /^https:\/\/raw\.githubusercontent\.com\/(?:ai-babylon\/albawsala|husseinsalnajjar-web\/shoba)\//.test(String(P.src_url || ""))) {
      const g = await fetch(P.src_url); if (g.ok) bytes = new Uint8Array(await g.arrayBuffer());
    }
    if (!bytes.length) return json({ error: "empty file" }, 400);
    const ch = (await setting("files_channel") || "").trim();
    const fd = new FormData();
    fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
    fd.append("document", new Blob([bytes], { type: "application/pdf" }), String(P.name || "translated.pdf"));
    fd.append("caption", `🌐 مترجم: ${P.title || src.title}`.slice(0, 1000)); fd.append("disable_notification", "true");
    const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) return json({ error: "telegram: " + (r?.description || "failed") }, 400);
    const fid = r.result.document?.file_id, url = `https://t.me/${r.result.chat.username}/${r.result.message_id}`;
    try { await cachePut(fid, bytes, "pdf"); } catch (e) { console.error("cache", e); }
    const { data: row, error } = await db.from("posts").insert({ section: "student", subject_id: src.subject_id, title: P.title || src.title + " (مترجمة)",
      note: P.note || null, url, type: "pdf",
      source: "ai_translate", status: "approved", tg_file: fid, translated_from: src.id }).select("id").single();
    return json({ ok: !error, id: row?.id, url, error: error?.message });
  }
  if (body.action === "files_check") { // فحص قناة الملفات: هل البوت مشرف ويكدر ينشر
    if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
    const ch = (await setting("files_channel") || "").trim();
    const me: any = await tgApi("getMe", {});
    const chat: any = await tgApi("getChat", { chat_id: ch });
    const mem: any = me?.ok ? await tgApi("getChatMember", { chat_id: ch, user_id: me.result.id }) : null;
    return json({ ch, bot: me?.result?.username, chat: chat?.ok ? { title: chat.result.title, type: chat.result.type, username: chat.result.username } : chat, member: mem?.ok ? { status: mem.result.status, can_post: mem.result.can_post_messages } : mem });
  }
  if (body.action === "backup_export") return backupExport(body);

  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  const admin = await getAdmin(user);
  if (body.action === "whoami") {
    let subscribed = null, grp = null, fullName = null, quiz = null, pendingGrp = null;
    if (user) {
      const [{ data: sub }, { data: st }, { data: qz }, { data: gr }] = await Promise.all([
        db.from("subscribers").select("tg_id").eq("tg_id", user.id).maybeSingle(),
        db.from("students").select("grp, full_name").eq("tg_id", user.id).maybeSingle(),
        db.from("quiz_subs").select("tg_id").eq("tg_id", user.id).maybeSingle(),
        db.from("grp_requests").select("to_grp").eq("tg_id", user.id).maybeSingle(),
      ]);
      subscribed = !!sub; grp = st?.grp ?? null; fullName = st?.full_name ?? null; quiz = !!qz; pendingGrp = gr?.to_grp ?? null;
      db.from("daily_active").upsert({ day: new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), tg_id: user.id }, { onConflict: "day,tg_id", ignoreDuplicates: true }).then(() => {});
      await db.from("app_users").upsert({ tg_id: user.id, username: user.username || null, first_name: user.first_name || null, last_name: user.last_name || null, last_seen: new Date().toISOString() }, { onConflict: "tg_id" });
    }
    return json({ admin: !!admin, role: admin?.role ?? null, subscribed, grp, full_name: fullName, quiz, pending_grp: pendingGrp });
  }
  if (body.action === "name_extend") {
    if (!user) return json({ error: "سجّل دخول أول" }, 403);
    const fn = String(body.payload?.full_name || "").replace(/[<>"'`]/g, "").replace(/\s+/g, " ").trim();
    const { data: old } = await db.from("students").select("full_name, username").eq("tg_id", user.id).maybeSingle();
    if (String(old?.full_name || "").trim().split(/\s+/).length !== 3) return json({ error: "اسمك مو ثلاثي حتى تكمله" }, 400);
    if (fn.length > 60 || fn.split(" ").length < 4 || fn.split(" ").length > 6 || !/^[ء-ي\s]+$/.test(fn)) return json({ error: "اكتب اسمك الرباعي بالعربي" }, 400);
    const { data: ext } = await db.rpc("name_extends", { old_name: old!.full_name, new_name: fn });
    if (!ext) return json({ error: "الاسم لازم يبدأ بنفس اسمك الثلاثي المسجّل" }, 400);
    if (!admin) { const { data: rm } = await db.rpc("roster_match", { s: fn }); if (!rm) return json({ error: "اسمك مو موجود بقوائم طلبة الكلية. اكتبه مثل ما مكتوب بالقوائم الرسمية بالضبط" }, 400); }
    { const { data: dp, error: de } = await db.rpc("name_dup", { p_name: fn, p_uid: Number(user.id), p_user: old?.username || user.username || null, p_ext: true }); if (de) return json({ error: "ما گدرنا نتحقق من الاسم، جرّب بعد شوية" }, 500); if (dp) return json({ error: "اسمك مسجّل قبل بحساب ثاني، ادخل بحسابك الأول" }, 409); }
    const { error } = await db.from("students").update({ full_name: fn }).eq("tg_id", user.id);
    if (error) return json({ error: "ما انحفظ، جرّب مرة ثانية" }, 500);
    return json({ ok: true, full_name: fn });
  }
  if (body.action === "set_group") {
    if (!user) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    const g = String(body.payload?.grp || "").toUpperCase();
    if (!/^[A-F]$/.test(g)) return json({ error: "كروب غير صالح" }, 400);
    const row: any = { tg_id: user.id, grp: g, username: user.username || null, first_name: user.first_name || null, updated_at: new Date().toISOString() };
    const { data: old } = await db.from("students").select("grp, full_name").eq("tg_id", user.id).maybeSingle();
    // بدون اسم مسجّل وبدون اسم بالطلب ← ما نسجّل كروب (حتى ما يتخطى فحص القائمة المسموحة)
    if (!admin && body.payload?.full_name == null && !(String(old?.full_name || "").trim().split(/\s+/).length >= 3)) return json({ error: "اكتب اسمك الثلاثي أول" }, 400);
    if (body.payload?.full_name != null) {
      const fn = String(body.payload.full_name).replace(/[<>"'`]/g, "").replace(/\s+/g, " ").trim();
      if (fn.length < 8 || fn.length > 60 || fn.split(" ").length < 3) return json({ error: "اكتب اسمك الثلاثي" }, 400);
      // الاسم لازم يكون موجود بقوائم الطلبة الرسمية (جدول roster) — إلا الإدارة
      if (!admin) { const { data: rm } = await db.rpc("roster_match", { s: fn }); if (!rm) return json({ error: "اسمك مو موجود بقوائم طلبة الكلية. اكتبه مثل ما مكتوب بالقوائم الرسمية بالضبط" }, 400); }
      // الاسم الثلاثي المسجّل ما يتبدّل
      const on = String(old?.full_name || "").trim();
      if (!(on.length >= 8 && on.split(/\s+/).length >= 3)) {
        // الاسم مسجّل بحساب ثاني (يوزر مختلف وما مربوط) ← يدخل بحسابه الأول، مو حساب جديد
        if (!admin) { const { data: dp, error: de } = await db.rpc("name_dup", { p_name: fn, p_uid: Number(user.id), p_user: user.username || null }); if (de) return json({ error: "ما گدرنا نتحقق من الاسم، جرّب بعد شوية" }, 500); if (dp) return json({ error: "اسمك مسجّل قبل بحساب ثاني، ادخل بحسابك الأول بدل ما تسوي حساب جديد" }, 409); }
        row.full_name = fn;
      }
    }
    // تغيير الكروب بعد التسجيل يحتاج موافقة مشرف أو ممثل
    let pending: string | null = null;
    if (old?.grp && /^[A-F]$/.test(old.grp) && old.grp !== g && !admin) {
      if (!body.payload?.request) return json({ ok: true, grp: old.grp, need_request: true });
      row.grp = old.grp; pending = g;
      const nm = String(row.full_name || old.full_name || [user.first_name, user.last_name].filter(Boolean).join(" ") || "طالب");
      await db.from("grp_requests").upsert({ tg_id: user.id, from_grp: old.grp, to_grp: g, created_at: new Date().toISOString() });
      const job = grpNotify(nm, user.username, old.grp, g).catch(() => {});
      try { (globalThis as any).EdgeRuntime?.waitUntil?.(job); } catch { /* */ }
    }
    await db.from("students").upsert(row);
    if (row.full_name) { const j = dupAlert(Number(user.id)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } }
    return json({ ok: true, grp: row.grp, pending });
  }
  if (body.action === "grp_cancel") {
    if (!user) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    await db.from("grp_requests").delete().eq("tg_id", user.id);
    return json({ ok: true });
  }
  if (body.action === "quiz_sub") { // تفعيل/إيقاف "سؤال اليوم" بالتلي
    if (!user) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    if (!body.payload?.on) { await db.from("quiz_subs").delete().eq("tg_id", user.id); return json({ ok: true, on: false }); }
    // نتأكد إن البوت يكدر يراسله (إذا ما ضاغط Start بالبوت، تيليكرام يرفض)
    const r: any = await tgApi("sendMessage", { chat_id: user.id, text: "✅ فعّلت «سؤال اليوم» 🧠\nكل يوم الساعة 8 مساءً يصلك سؤال من محاضراتك، دون صوت إشعار.\nيمكنك إيقافه من داخل أي مادة في التطبيق." });
    if (!r?.ok) return json({ ok: false, on: false, reachable: false });
    await db.from("quiz_subs").upsert({ tg_id: user.id }, { onConflict: "tg_id", ignoreDuplicates: true });
    return json({ ok: true, on: true });
  }
  // نسخة احتياطية لسجل المذاكرة: مرة باليوم، ملف مشفّر بقناة المحادثات، والسيرفر يحفظ بس رقم الملف
  if (body.action === "focus_backup" || body.action === "focus_restore") {
    if (!user) return json({ error: "سجّل دخول أول" }, 403);
    const key = await crypto.subtle.importKey("raw", await hmac(new TextEncoder().encode("focus-backup:v1"), BOT_TOKEN), "AES-GCM", false, ["encrypt", "decrypt"]);
    const { data: row } = await db.from("focus_backups").select("tg_file, ch_msg, day, updated_at").eq("tg_id", user.id).maybeSingle();
    if (body.action === "focus_restore") {
      if (!row) return json({ ok: true, none: true });
      if (body.payload?.since && new Date(row.updated_at).getTime() <= +body.payload.since) return json({ ok: true, same: true, at: row.updated_at });
      const f: any = await tgApi("getFile", { file_id: row.tg_file });
      if (!f?.ok || !f.result?.file_path) return json({ ok: false, error: "النسخة مو متوفرة هسه" }, 502);
      const r = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.result.file_path}`);
      if (!r.ok) return json({ ok: false, error: "النسخة مو متوفرة هسه" }, 502);
      const buf = new Uint8Array(await r.arrayBuffer());
      try {
        const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
        return json({ ok: true, day: row.day, at: row.updated_at, data: new TextDecoder().decode(pt) });
      } catch { return json({ ok: false, error: "النسخة تالفة" }, 500); }
    }
    // اليوم اللي تمثله النسخة: اليوم أو البارحة بس (لمن يفتح الصبح ويكمّل نسخة البارحة)
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), yday = new Date(Date.now() + 3 * 3600e3 - 864e5).toISOString().slice(0, 10);
    const day = body.payload?.day === yday ? yday : today;
    const force = !!body.payload?.force && (!row || Date.now() - new Date(row.updated_at).getTime() > 60e3); // زر «احفظ نسخة هسه» (مرة بالدقيقة كحد أقصى)
    if (row && !force && (row.day > day || (row.day === day && Date.now() - new Date(row.updated_at).getTime() < 6 * 3600e3))) return json({ ok: true, skipped: true, day: row.day });
    const data = String(body.payload?.data || "");
    if (data.length < 2 || data.length > 700000) return json({ error: "حجم النسخة مو مقبول" }, 400);
    try { JSON.parse(data); } catch { return json({ error: "نسخة غير صالحة" }, 400); }
    const ch = ((await setting("chat_channel")) || "").trim();
    if (!ch) return json({ error: "قناة المحادثات مو مضبوطة" }, 400);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(data)));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    const fd = new FormData();
    fd.append("chat_id", /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch);
    fd.append("document", new Blob([out]), `focus-${day}.bin`);
    fd.append("caption", `🗂 نسخة سجل مذاكرة • ${day}`);
    fd.append("disable_notification", "true");
    const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
    const fid = r?.result?.document?.file_id;
    if (!r?.ok || !fid) return json({ ok: false, error: "ما انحفظت النسخة، نحاول بعدين" }, 502);
    const { error: upErr } = await db.from("focus_backups").upsert({ tg_id: user.id, tg_file: fid, ch_msg: r.result.message_id || null, day, bytes: out.length, updated_at: new Date().toISOString() });
    if (upErr) { console.error("focus_backup upsert", upErr.message); return json({ ok: false, error: "ما انحفظت النسخة: " + upErr.message }, 500); }
    // النسخة القديمة ما نحتاجها، نشيلها حتى القناة تبقى نظيفة
    if (row?.ch_msg) tgApi("deleteMessage", { chat_id: /^(@|-?\d+$)/.test(ch) ? ch : "@" + ch, message_id: row.ch_msg }).catch(() => {});
    return json({ ok: true, day });
  }
  if (body.action === "subscribe" || body.action === "unsubscribe") {
    if (!user) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    if (body.action === "subscribe") await db.from("subscribers").upsert({ tg_id: user.id, username: user.username || null, first_name: user.first_name || null });
    else await db.from("subscribers").delete().eq("tg_id", user.id);
    return json({ ok: true });
  }
  // طالب مفعّل البوت: يكتب يوزره بالموقع فيوصله رمز الدخول بالتلي مباشرة (بدون ما يضغط Start)
  if (body.action === "login_send") {
    const un = String(body.payload?.username || "").trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9_]{4,32}$/.test(un)) return json({ error: "اكتب يوزر تلكرام صحيح" }, 400);
    const esc = un.replace(/[\\%_]/g, "\\$&");
    const { data: st } = await db.from("students").select("tg_id, username, first_name").gt("tg_id", 0).ilike("username", esc).limit(2);
    if (!st || st.length !== 1) return json({ ok: true, sent: false });
    const t = st[0];
    const { data: sub } = await db.from("subscribers").select("tg_id").eq("tg_id", t.tg_id).maybeSingle();
    if (!sub) return json({ ok: true, sent: false });
    const now = Date.now();
    await db.from("login_codes").delete().lt("expires_at", new Date(now).toISOString());
    const { data: cur } = await db.from("login_codes").select("expires_at").eq("tg_id", t.tg_id).maybeSingle();
    // ما نرسل أكثر من مرة كل دقيقة لنفس الحساب (منع الإزعاج)
    if (cur && new Date(cur.expires_at).getTime() > now + 60e3) return json({ ok: true, sent: true, again: true });
    await db.from("login_codes").delete().eq("tg_id", t.tg_id);
    let code: string | null = null;
    for (let i = 0; i < 5 && !code; i++) {
      const c = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const { error } = await db.from("login_codes").insert({ code: c, tg_id: t.tg_id, username: t.username || null, first_name: t.first_name || null, last_name: null, bound_user: String(t.username || un).toLowerCase(), expires_at: new Date(now + 10 * 60e3).toISOString() });
      if (!error) code = c;
    }
    if (!code) return json({ error: "حاول مرة ثانية" }, 500);
    const r: any = await tgApi("sendMessage", { chat_id: t.tg_id, parse_mode: "HTML", text: `🔐 رمز دخولك للبوصلة:\n\n<code>${code}</code>\n\nاكتبه بالموقع. صالح 10 دقائق. إذا ما طلبته أنت تجاهل الرسالة ولا تنطيه لأحد.`,
      reply_markup: { inline_keyboard: [[{ text: "📋 نسخ الرمز", copy_text: { text: code } }]] } });
    if (!r?.ok) { await db.from("login_codes").delete().eq("code", code); return json({ ok: true, sent: false }); }
    return json({ ok: true, sent: true });
  }
  if (body.action === "login_code") {
    const tgUser = await verifyTelegram(body.initData);
    if (!tgUser) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    await db.from("login_codes").delete().lt("expires_at", new Date().toISOString());
    await db.from("login_codes").delete().eq("tg_id", tgUser.id);
    for (let i = 0; i < 5; i++) {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const { error } = await db.from("login_codes").insert({ code, tg_id: tgUser.id, username: tgUser.username || null, first_name: tgUser.first_name || null,
        last_name: tgUser.last_name || null, expires_at: new Date(Date.now() + 10 * 60e3).toISOString() });
      if (!error) return json({ ok: true, code, minutes: 10 });
    }
    return json({ error: "حاول مرة ثانية" }, 500);
  }
  if (body.action === "code_login") {
    const code = String(body.payload?.code || "").replace(/\D/g, "");
    await new Promise((r) => setTimeout(r, 400));
    if (code.length !== 6) return json({ error: "الرمز 6 أرقام" }, 400);
    const { data: row } = await db.from("login_codes").select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (!row) return json({ error: "الرمز غلط أو منتهي، خذ رمز جديد" }, 400);
    // الرمز المرسل بطلب من الموقع مربوط بيوزر صاحبه: لازم يكتب يوزره وياه
    if (row.bound_user && String(body.payload?.username || "").trim().replace(/^@/, "").toLowerCase() !== row.bound_user) return json({ error: "اكتب يوزرك ويا الرمز" }, 400);
    await db.from("login_codes").delete().eq("code", code);
    return json({ ok: true, token: await makeWebToken({ id: row.tg_id, username: row.username, first_name: row.first_name, last_name: row.last_name }) });
  }
  if (body.action === "push_subscribe" || body.action === "push_unsubscribe" || body.action === "push_test") {
    if (!user) return json({ error: "سجّل دخولك أولاً" }, 403);
    const sub = body.payload || {};
    if (body.action === "push_unsubscribe") { await db.from("push_subs").delete().eq("endpoint", String(sub.endpoint || "")).eq("tg_id", user.id); return json({ ok: true }); }
    if (body.action === "push_test") {
      const { data: mine } = await db.from("push_subs").select("*").eq("tg_id", user.id);
      const rs = await Promise.all((mine || []).map((x: any) => pushTo(x, { text: "🔔 الإشعارات مفعّلة\nستصلك تذكيرات المحاضرات والامتحانات هنا" })));
      return json({ ok: true, sent: rs.filter(Boolean).length });
    }
    const ep = String(sub.endpoint || ""), k = sub.keys || {};
    if (!/^https:\/\//.test(ep) || ep.length > 1000 || !k.p256dh || !k.auth) return json({ error: "اشتراك غير صالح" }, 400);
    await db.from("push_subs").upsert({ endpoint: ep, tg_id: user.id, p256dh: String(k.p256dh).slice(0, 200), auth: String(k.auth).slice(0, 100), created_at: new Date().toISOString() }, { onConflict: "endpoint" });
    return json({ ok: true });
  }
  if (body.action === "view") {
    const pid = String(body.payload?.post_id || "").slice(0, 64);
    if (pid) await db.rpc("inc_view", { pid });
    return json({ ok: true });
  }
  if (body.action === "top_posts") {
    const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    const { data } = await db.from("post_views").select("post_id, n").gte("day", since);
    const sum: Record<string, number> = {};
    for (const r of data || []) sum[r.post_id] = (sum[r.post_id] || 0) + r.n;
    return json({ ok: true, top: Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([post_id, n]) => ({ post_id, n })) });
  }
  if (body.action === "booking_state") { // حالة حجز الدراسة الصباحية: للجميع قراءة فقط
    const { data: bs } = await db.from("booking_state").select("closed, closed_at").eq("id", 1).maybeSingle();
    return json({ ok: true, closed: !!bs?.closed, closed_at: bs?.closed_at || null });
  }
  if (body.action === "polls") {
    const now = new Date().toISOString();
    const { data: ps } = await db.from("polls").select("*").order("created_at", { ascending: false }).limit(15);
    const ids = (ps || []).map((p: any) => p.id);
    const { data: vs } = ids.length ? await db.from("poll_votes").select("poll_id, choice, grp, tg_id").in("poll_id", ids) : { data: [] as any[] };
    let myGrp: string | null = null;
    if (user) { const { data: st } = await db.from("students").select("grp").eq("tg_id", user.id).maybeSingle(); myGrp = st?.grp ?? null; }
    const isOwner = admin?.role === "owner"; // أسماء المصوتين للمالك فقط
    let who: Record<string, any> = {};
    if (isOwner && (vs || []).length) {
      const vids = [...new Set((vs || []).map((x: any) => x.tg_id))];
      const [{ data: st }, { data: au }] = await Promise.all([db.from("students").select("tg_id, full_name, first_name, username").in("tg_id", vids),
        db.from("app_users").select("tg_id, first_name, last_name, username").in("tg_id", vids)]);
      for (const u of au || []) who[String(u.tg_id)] = { name: [u.first_name, u.last_name].filter(Boolean).join(" "), username: u.username };
      for (const u of st || []) who[String(u.tg_id)] = { name: u.full_name || who[String(u.tg_id)]?.name || u.first_name || "", username: u.username || who[String(u.tg_id)]?.username };
    }
    // نسبة المشاركة لكل شعبة (للمالك فقط): المصوّتين ÷ الطلاب المسجّلين بكروبات الشعبة
    const SECS: Record<string, string[]> = { "1": ["A", "B"], "2": ["C", "D"], "3": ["E", "F"] };
    let grpN: Record<string, number> = {};
    if (isOwner) { const { data: sg } = await db.from("students").select("grp"); for (const r of sg || []) if (r.grp) grpN[r.grp] = (grpN[r.grp] || 0) + 1; }
    const out = (ps || []).filter((p: any) => admin || !p.groups?.length || (myGrp && p.groups.includes(myGrp))).map((p: any) => {
      const v = (vs || []).filter((x: any) => x.poll_id === p.id), n = (p.options || []).length;
      const counts = Array(n).fill(0), byGroup: Record<string, number[]> = {};
      for (const x of v) { if (x.choice < n) { counts[x.choice]++; const g = x.grp || "؟"; (byGroup[g] = byGroup[g] || Array(n).fill(0))[x.choice]++; } }
      const mine = user ? v.find((x: any) => String(x.tg_id) === String(user.id))?.choice ?? null : null;
      const closed = !!p.closed || (!!p.closes_at && p.closes_at < now);
      const show = admin || closed || mine !== null;
      return { id: p.id, question: p.question, options: p.options, groups: p.groups, closes_at: p.closes_at, created_at: p.created_at, closed,
        total: v.length, mine, counts: show ? counts : null, byGroup: admin ? byGroup : undefined,
        participation: isOwner ? Object.entries(SECS).map(([sec, gs]) => {
          const tg = p.groups?.length ? gs.filter((g) => p.groups.includes(g)) : gs;
          if (!tg.length) return null;
          const students = tg.reduce((a, g) => a + (grpN[g] || 0), 0), votes = v.filter((x: any) => tg.includes(x.grp)).length;
          return { sec, groups: tg, students, votes, pct: students ? Math.round(votes / students * 100) : 0 };
        }).filter(Boolean) : undefined,
        voters: isOwner ? v.map((x: any) => ({ choice: x.choice, grp: x.grp, name: who[String(x.tg_id)]?.name || "", username: who[String(x.tg_id)]?.username || null })) : undefined };
    });
    return json({ ok: true, polls: out });
  }
  if (body.action === "poll_vote") {
    if (!user) return json({ error: "سجّل دخولك حتى تصوّت" }, 403);
    const { data: p } = await db.from("polls").select("*").eq("id", String(body.payload?.id || "")).maybeSingle();
    if (!p) return json({ error: "التصويت غير موجود" }, 404);
    if (p.closed || (p.closes_at && p.closes_at < new Date().toISOString())) return json({ error: "التصويت انتهى" }, 400);
    const c = Number(body.payload?.choice);
    if (!Number.isInteger(c) || c < 0 || c >= (p.options || []).length) return json({ error: "اختيار غير صالح" }, 400);
    const { data: st0 } = await db.from("students").select("grp, full_name").eq("tg_id", user.id).maybeSingle();
    const st: any = { grp: st0?.grp ?? null, full_name: st0?.full_name ?? null };
    const okName = (n: any) => { const x = String(n || "").replace(/[<>"'`]/g, "").replace(/\s+/g, " ").trim(); return x.length >= 8 && x.length <= 60 && x.split(" ").length >= 3 ? x : null; };
    const GR = ["A", "B", "C", "D", "E", "F"];
    // الاسم المسجّل يبقى نفسه؛ الجديد ينحفظ فقط إذا ماكو اسم ثلاثي مسجّل
    const upd: Record<string, unknown> = {};
    if (!okName(st.full_name)) { const n = okName(body.payload?.full_name); if (n) { st.full_name = n; upd.full_name = n; } }
    if (!GR.includes(st.grp)) { const g = String(body.payload?.grp || ""); if (GR.includes(g)) { st.grp = g; upd.grp = g; } }
    if (upd.full_name && !admin) { // نفس فحوصات set_group: قائمة الطلبة + عدم تكرار الاسم
      const { data: rm, error: re } = await db.rpc("roster_match", { s: upd.full_name });
      if (re) return json({ error: "ما گدرنا نتحقق من الاسم، جرّب بعد شوية" }, 500);
      if (!rm) return json({ error: "اسمك مو موجود بقوائم طلبة الكلية. اكتبه مثل ما مكتوب بالقوائم الرسمية بالضبط" }, 400);
      const { data: dp, error: de } = await db.rpc("name_dup", { p_name: upd.full_name, p_uid: Number(user.id), p_user: user.username || null });
      if (de) return json({ error: "ما گدرنا نتحقق من الاسم، جرّب بعد شوية" }, 500);
      if (dp) return json({ error: "اسمك مسجّل قبل بحساب ثاني، ادخل بحسابك الأول بدل ما تسوي حساب جديد" }, 409);
    }
    if (!okName(st.full_name) || !GR.includes(st.grp)) return json({ error: "اكتب اسمك الثلاثي واختر كروبك حتى تصوّت", need_profile: true, full_name: okName(st.full_name), grp: GR.includes(st.grp) ? st.grp : null }, 400);
    if (Object.keys(upd).length) {
      if (st0) await db.from("students").update({ ...upd, updated_at: new Date().toISOString() }).eq("tg_id", user.id);
      else await db.from("students").insert({ tg_id: user.id, grp: st.grp, full_name: st.full_name, username: user.username || null, first_name: user.first_name || null });
    }
    if (upd.full_name) { const j = dupAlert(Number(user.id)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } }
    if (p.groups?.length && !p.groups.includes(st.grp)) return json({ error: "هذا التصويت لكروبات ثانية" }, 403);
    const { error: ve } = await db.from("poll_votes").insert({ poll_id: p.id, tg_id: user.id, choice: c, grp: st.grp });
    if (ve) return json({ error: ve.code === "23505" ? "صوّتت مسبقاً، الصوت ما يتغيّر" : ve.message }, 400);
    const { data: vs } = await db.from("poll_votes").select("choice").eq("poll_id", p.id);
    const counts = Array((p.options || []).length).fill(0);
    for (const x of vs || []) if (x.choice < counts.length) counts[x.choice]++;
    return json({ ok: true, counts, total: (vs || []).length, mine: c });
  }
  if (body.action === "focus_ping") { // ندرس سوا: الطالب بدا/وكف مؤقت المذاكرة (بدون أسماء للآخرين)
    if (!user) return json({ ok: false });
    if (body.payload?.stop) { await db.from("focus_live").delete().eq("tg_id", user.id); return json({ ok: true }); }
    const mins = Math.max(1, Math.min(180, Number(body.payload?.mins) || 25));
    const { data: st } = await db.from("students").select("grp").eq("tg_id", user.id).maybeSingle();
    await db.from("focus_live").upsert({ tg_id: user.id, grp: st?.grp ?? null, until: new Date(Date.now() + mins * 6e4).toISOString() });
    return json({ ok: true });
  }
  if (body.action === "focus_count") {
    const { data } = await db.from("focus_live").select("tg_id, grp").gt("until", new Date().toISOString());
    const me = user ? String(user.id) : "", sec: Record<string, number> = { "1": 0, "2": 0, "3": 0 };
    for (const r of data || []) { const s2 = ({ A: "1", B: "1", C: "2", D: "2", E: "3", F: "3" } as any)[r.grp]; if (s2) sec[s2]++; }
    return json({ ok: true, n: (data || []).length, others: (data || []).filter((r: any) => String(r.tg_id) !== me).length, sec });
  }
  if (body.action === "send_image") { // صورة (مثل جدولي) يدزها البوت للطالب نفسه بس
    if (!user) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    const raw = String(body.payload?.b64 || ""), mt = raw.match(/^data:(image\/(?:png|jpeg));base64,/), itype = mt ? mt[1] : "image/png";
    const b64 = raw.replace(/^data:image\/(png|jpeg);base64,/, "");
    if (!b64 || b64.length > 4_000_000) return json({ error: "الصورة كبيرة أو فارغة" }, 400);
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { return json({ error: "صورة غير صالحة" }, 400); }
    const fd = new FormData();
    fd.append("chat_id", String(user.id));
    fd.append("caption", String(body.payload?.caption || "").slice(0, 900));
    fd.append("photo", new Blob([bytes], { type: itype }), itype === "image/jpeg" ? "schedule.jpg" : "schedule.png");
    const r: any = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) return json({ ok: false, reachable: false });
    return json({ ok: true });
  }
  if (body.action === "notes" || body.action === "note_save") {
    if (!user) return json({ error: "سجّل دخولك حتى تحفظ ملاحظاتك" }, 403);
    if (body.action === "notes") { const { data } = await db.from("notes").select("post_id, body, updated_at").eq("tg_id", user.id); return json({ ok: true, notes: data || [] }); }
    const pid = String(body.payload?.post_id || "").slice(0, 64), txt = String(body.payload?.body || "").trim().slice(0, 1000);
    if (!pid) return json({ error: "ملف غير صالح" }, 400);
    if (!txt) await db.from("notes").delete().eq("tg_id", user.id).eq("post_id", pid);
    else await db.from("notes").upsert({ tg_id: user.id, post_id: pid, body: txt, updated_at: new Date().toISOString() }, { onConflict: "tg_id,post_id" });
    return json({ ok: true });
  }
  if (String(body.action || "").startsWith("chat_")) return chat(body.action, user, admin, body.payload || {});
  if (body.action === "web_token") {
    const tgUser = await verifyTelegram(body.initData);
    if (!tgUser) return json({ error: "افتح التطبيق من داخل تيليكرام" }, 403);
    return json({ ok: true, token: await makeWebToken(tgUser) });
  }
  // ===== أجهزتي + تسجيل خروج من كل الأجهزة (لأي مستخدم) =====
  if (body.action === "my_devices" || body.action === "logout_all") {
    if (!user) return json({ error: "سجّل دخولك أول" }, 401);
    if (body.action === "logout_all") {
      // يلغي كل جلسات الموقع القديمة، ويعطي هذا الجهاز جلسة جديدة حتى ما يطلع منه
      await db.from("token_revoke").upsert({ uid: user.id, before: new Date(Date.now() - 1000).toISOString() });
      await db.from("user_devices").delete().eq("uid", user.id).neq("did", String(body.did || ""));
      const fresh = Number(user.id) < 0 || !body.initData ? await makeWebToken(user) : null;
      return json({ ok: true, token: fresh });
    }
    const { data } = await db.from("user_devices").select("did, ua, first_at, last_at").eq("uid", user.id).order("last_at", { ascending: false }).limit(20);
    return json({ ok: true, me: String(body.did || ""), data: (data || []).map((d: any) => ({ ...d, did: String(d.did).slice(-6), cur: d.did === body.did })) });
  }
  if (!admin) return json({ error: "غير مصرح" }, 403);
  const isTop = admin.role === "owner" || admin.role === "rep"; // إدارة المشرفين والسر: المالك والممثلين بس
  // الممثل وإدارة القسم والدكاترة: نفس صلاحيات المالك (ما عدا محادثات الشعب، ممنوعة عليهم بدوال المحادثة)
  const isOwner = isTop || ["head", "coord", "doctor"].includes(admin.role);
  const owner = isOwner;
  const by = user.username || String(user.id);
  const P = body.payload || {};
  // ===== السجل الأمني (للمالك بس) =====
  if (body.action === "sec_log") {
    if (admin.role !== "owner") return json({ error: "للمالك فقط" }, 403);
    const { data } = await db.from("security_log").select("id, at, kind, uid, ip, fn, detail").order("at", { ascending: false }).limit(300);
    const ids = [...new Set((data || []).map((x: any) => x.uid).filter(Boolean))];
    const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, first_name").in("tg_id", ids) : { data: [] as any[] };
    const nm: any = {}; for (const x of st || []) nm[String(x.tg_id)] = x.full_name || x.first_name;
    return json({ ok: true, data: (data || []).map((x: any) => ({ ...x, name: x.uid ? nm[String(x.uid)] || null : null })) });
  }
  // ===== المحظورين (للمالك بس): عرض + رفع الحظر =====
  if (body.action === "bans_list" || body.action === "ban_remove" || body.action === "ban_add") {
    if (admin.role !== "owner") return json({ error: "للمالك فقط" }, 403);
    if (body.action === "ban_remove") {
      const id = Number(P.tg_id); if (!id) return json({ error: "bad id" }, 400);
      await db.from("site_bans").delete().eq("tg_id", id); await db.from("device_bans").delete().eq("tg_id", id);
      return json({ ok: true });
    }
    if (body.action === "ban_add") {
      const id = Number(P.tg_id); if (!id) return json({ error: "bad id" }, 400);
      const { data: st } = await db.from("students").select("username").eq("tg_id", id).maybeSingle();
      await db.from("site_bans").upsert({ tg_id: id, username: st?.username || null, reason: String(P.reason || "حظر من المالك").slice(0, 200), at: new Date().toISOString() });
      return json({ ok: true });
    }
    const [{ data: b }, { data: d }] = await Promise.all([db.from("site_bans").select("tg_id, username, reason, at").order("at", { ascending: false }).limit(500),
      db.from("device_bans").select("tg_id, did, at").limit(2000)]);
    const ids = (b || []).map((x: any) => x.tg_id);
    const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, first_name, grp").in("tg_id", ids) : { data: [] as any[] };
    const nm: any = {}; for (const x of st || []) nm[String(x.tg_id)] = x;
    const dv: any = {}; for (const x of d || []) dv[String(x.tg_id)] = (dv[String(x.tg_id)] || 0) + 1;
    return json({ ok: true, data: (b || []).map((x: any) => ({ ...x, name: nm[String(x.tg_id)]?.full_name || nm[String(x.tg_id)]?.first_name || null, grp: nm[String(x.tg_id)]?.grp || null, devices: dv[String(x.tg_id)] || 0 })) });
  }
  if (body.action === "grp_requests" || body.action === "grp_decide") {
    const canDecide = (r: any) => admin.role !== "rep" || SEC[r.from_grp] === admin.section || SEC[r.to_grp] === admin.section;
    if (body.action === "grp_requests") {
      const { data: rq } = await db.from("grp_requests").select("*").order("created_at", { ascending: true }).limit(200);
      const mine = (rq || []).filter(canDecide), ids = mine.map((r: any) => r.tg_id);
      const { data: st } = ids.length ? await db.from("students").select("tg_id, full_name, username, first_name").in("tg_id", ids) : { data: [] as any[] };
      const m = new Map((st || []).map((x: any) => [String(x.tg_id), x]));
      return json({ ok: true, requests: mine.map((r: any) => { const x: any = m.get(String(r.tg_id)) || {}; return { ...r, full_name: x.full_name || null, username: x.username || null, first_name: x.first_name || null }; }) });
    }
    const { data: r } = await db.from("grp_requests").select("*").eq("tg_id", +P.tg_id || 0).maybeSingle();
    if (!r) return json({ error: "الطلب مو موجود (يمكن انحسم)" }, 404);
    if (!canDecide(r)) return json({ error: "هذا الطلب مو من شعبتك" }, 403);
    await db.from("grp_requests").delete().eq("tg_id", r.tg_id);
    if (P.ok) {
      await db.from("students").update({ grp: r.to_grp, updated_at: new Date().toISOString() }).eq("tg_id", r.tg_id);
      if (SEC[r.from_grp] !== SEC[r.to_grp]) await db.from("chat_subs").delete().eq("tg_id", r.tg_id).eq("room", "sec:" + SEC[r.from_grp]);
    }
    await tgApi("sendMessage", { chat_id: r.tg_id, text: P.ok ? `✅ قُبل طلبك، وأصبحت في مجموعة ${r.to_grp} (شعبة ${SEC[r.to_grp]})` : `❌ لم يُقبل طلب نقلك إلى مجموعة ${r.to_grp}، وبقيت في مجموعة ${r.from_grp}.\nإذا كان لديك سؤال فراسل ممثل شعبتك.`, reply_markup: KB });
    return json({ ok: true });
  }

  switch (body.action) {
    case "poll_create": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const q = String(P.question || "").trim().slice(0, 200);
      const opts = (Array.isArray(P.options) ? P.options : []).map((x: any) => String(x || "").trim().slice(0, 80)).filter(Boolean);
      if (!q) return json({ error: "اكتب السؤال" }, 400);
      if (opts.length < 2 || opts.length > 6) return json({ error: "من خيارين إلى 6 خيارات" }, 400);
      const groups: string[] = Array.isArray(P.groups) ? P.groups.filter((g: string) => /^[A-F]$/.test(g)) : [];
      const hrs = Math.min(720, Math.max(0, Number(P.hours) || 0));
      const { data, error } = await db.from("polls").insert({ question: q, options: opts, groups: groups.length ? groups : null,
        closes_at: hrs ? new Date(Date.now() + hrs * 3600e3).toISOString() : null, created_by: by }).select().single();
      if (error) return json({ error: error.message }, 400);
      let targets = await reminderTargets();
      if (groups.length) targets = targets.filter((t: any) => t.grp && groups.includes(t.grp));
      const notified = await sendMany(targets, () => ({ text: `🗳️ تصويت جديد\n${q}\n\n${opts.map((o: string) => "▫️ " + o).join("\n")}\n\nصوّت من التطبيق 👇`, reply_markup: KB }));
      return json({ ok: true, data, notified });
    }
    case "usage_stats": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), wk = new Date(Date.now() + 3 * 3600e3 - 6 * 864e5).toISOString().slice(0, 10);
      const [{ data: da }, { data: st }, { data: pv }] = await Promise.all([db.from("daily_active").select("day, tg_id").gte("day", wk),
        db.from("students").select("tg_id, grp"), db.from("post_views").select("post_id, n").gte("day", wk)]);
      const g: Record<string, string> = Object.fromEntries((st || []).map((x: any) => [String(x.tg_id), x.grp]));
      const days: Record<string, number> = {}, wkUsers = new Set<string>(), byGrp: Record<string, Set<string>> = {};
      for (const r of da || []) { days[r.day] = (days[r.day] || 0) + 1; const k = String(r.tg_id); wkUsers.add(k); const gg = g[k] || "؟"; (byGrp[gg] = byGrp[gg] || new Set()).add(k); }
      const sum: Record<string, number> = {}; let views = 0;
      for (const r of pv || []) { sum[r.post_id] = (sum[r.post_id] || 0) + r.n; views += r.n; }
      return json({ ok: true, today: days[today] || 0, week: wkUsers.size, days, views, groups: Object.fromEntries(Object.entries(byGrp).map(([k, v]) => [k, v.size])),
        top: Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([post_id, n]) => ({ post_id, n })) });
    }
    case "poll_close": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      await db.from("polls").update({ closed: true }).eq("id", P.id);
      return json({ ok: true });
    }
    case "poll_delete": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      await db.from("polls").delete().eq("id", P.id);
      return json({ ok: true });
    }
    case "booking_close": { // إنهاء الحجز: لا أحد يحجز بعد (الحجوزات الموجودة تبقى)
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const { error } = await db.from("booking_state").update({ closed: true, closed_at: new Date().toISOString(), closed_by: user.id }).eq("id", 1);
      if (error) return json({ error: "تعذّر إنهاء الحجز" }, 500);
      return json({ ok: true, closed: true });
    }
    case "booking_reopen": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const { error } = await db.from("booking_state").update({ closed: false, closed_at: null, closed_by: null }).eq("id", 1);
      if (error) return json({ error: "تعذّر فتح الحجز" }, 500);
      return json({ ok: true, closed: false });
    }
    case "booking_cancel": { // إلغاء حجز طالب واحد
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const tid = Number(P.tg_id);
      if (!Number.isSafeInteger(tid) || tid <= 0) return json({ error: "رقم الطالب غير صحيح" }, 400);
      const { data: del, error } = await db.from("batch_bookings").delete().eq("tg_id", tid).select("tg_id");
      if (error) return json({ error: "تعذّر إلغاء الحجز" }, 500);
      return json({ ok: true, removed: (del || []).length });
    }
    case "booking_delete": { // حذف كل الحجوزات نهائياً: يحتاج تأكيد صريح
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      if (P.confirm !== "DELETE_ALL_BOOKINGS") return json({ error: "يحتاج تأكيد صريح" }, 400);
      const { data: del, error } = await db.from("batch_bookings").delete().gte("tg_id", 0).select("tg_id");
      if (error) return json({ error: "تعذّر حذف الحجوزات" }, 500);
      return json({ ok: true, removed: (del || []).length });
    }
    case "users_list": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const [{ data: us }, { data: st }, { data: subs }] = await Promise.all([
        db.from("app_users").select("*").order("last_seen", { ascending: false }).limit(2000),
        db.from("students").select("tg_id, grp, username, first_name, full_name"), db.from("subscribers").select("tg_id, username, first_name")]);
      const map = new Map<string, any>();
      for (const u of us || []) map.set(String(u.tg_id), { ...u });
      for (const x of [...(st || []), ...(subs || [])]) { const k = String(x.tg_id); if (!map.has(k)) map.set(k, { tg_id: x.tg_id, username: x.username, first_name: x.first_name }); }
      const g: Record<string, string> = Object.fromEntries((st || []).map((x: any) => [String(x.tg_id), x.grp]));
      const sub = new Set((subs || []).map((x: any) => String(x.tg_id)));
      const fnm: Record<string, string> = Object.fromEntries((st || []).map((x: any) => [String(x.tg_id), x.full_name]));
      const users = [...map.values()].map((u) => ({ ...u, grp: g[String(u.tg_id)] || null, full_name: fnm[String(u.tg_id)] || null, subscribed: sub.has(String(u.tg_id)) }));
      return json({ users });
    }
    case "save": {
      if (!TABLES.includes(P.table)) return json({ error: "bad table" }, 400);
      if (OWNER_ONLY.includes(P.table) && !owner) return json({ error: "للمالك فقط" }, 403);
      const row = { ...P.row };
      delete row.status; delete row.reminded_at; delete row.source; delete row.external_id; delete row.replaces;
      if (["posts", "announcements", "timetable"].includes(P.table) && !row.id) row.created_by = by;
      // الموافقة التلقائية: للكل (من الإعدادات) أو لمشرف معيّن
      let auto = false;
      if (!OWNER_ONLY.includes(P.table) && !owner && ["posts", "announcements", "exams"].includes(P.table)) {
        const { data: aa } = await db.from("settings").select("value").eq("key", "auto_approve").maybeSingle();
        auto = aa?.value === "1" || !!admin?.auto_approve;
      }
      if (!OWNER_ONLY.includes(P.table)) row.status = owner || auto ? "approved" : "pending";
      if (P.table === "timetable" && !owner && row.id) { row.replaces = row.id; delete row.id; row.created_by = by; }
      const { data, error } = await db.from(P.table).upsert(row).select().single();
      if (error) return json({ error: error.message }, 400);
      if (row.status === "pending") {
        const kind = P.table === "posts" ? "ملف" : P.table === "announcements" ? "إعلان" : P.table === "timetable" ? (row.replaces ? "تعديل على الجدول" : "محاضرة للجدول") : "موعد";
        await notifyOwner(`📥 @${by} أرسل ${kind} بانتظار موافقتك:\n«${row.title || row.course}»\n\nافتح التطبيق ← ⚙️ التحكم ← ⏳ بانتظار الموافقة`);
      }
      if (auto) {
        const kind = P.table === "posts" ? "ملف" : P.table === "announcements" ? "إعلان" : "موعد";
        await notifyOwner(`✅ @${by} نشر ${kind} (موافقة تلقائية):\n«${row.title || ""}»`);
      }
      if (P.table === "posts" && !P.row.id && data?.status === "approved") bgRun(notifyPublished("post", [data]));
      if (P.table === "holidays" && !P.row.id) {
        const range = row.start_date === row.end_date ? row.start_date : `من ${row.start_date} إلى ${row.end_date}`;
        await sendMany(await reminderTargets(), () => ({ text: `🎉 عطلة${row.title ? ": " + row.title : ""}\n📅 ${range}\nلا توجد محاضرات في هذه الأيام.` }));
      }
      return json({ ok: true, data });
    }
    case "lecture_change": {
      if (!["cancelled", "postponed", "moved"].includes(P.type) || !P.lecture_id || !P.date) return json({ error: "بيانات ناقصة" }, 400);
      const { data: l } = await db.from("timetable").select("*").eq("id", P.lecture_id).single();
      if (!l) return json({ error: "المحاضرة غير موجودة" }, 404);
      const { data, error } = await db.from("timetable_changes").insert({
        lecture_id: P.lecture_id, date: P.date, type: P.type, new_room: P.new_room || null, note: P.note || null, created_by: by,
      }).select().single();
      if (error) return json({ error: error.message }, 400);
      const what = P.type === "cancelled" ? "❌ ملغاة" : P.type === "postponed" ? "⏸ مؤجلة" : `🔁 تغيّرت القاعة إلى: ${P.new_room}`;
      const dname = DAY_AR[new Date(P.date + "T12:00:00Z").getUTCDay()];
      const text = `⚠️ تنبيه — ${dname} ${P.date}\n${l.course} (${kindAr(l.kind)} • ${l.label || ""})\n🕐 ${fmt12(l.start_time)}–${fmt12(l.end_time)}\n${what}${P.note ? "\n📝 " + P.note : ""}`;
      const targets = (await reminderTargets()).filter((p) => p.grp && (l.groups || []).includes(p.grp));
      const notified = await sendMany(targets, () => ({ text, reply_markup: KB }));
      if (!owner) await notifyOwner(`ℹ️ @${by} عدّل محاضرة:\n${text}\n\nيمكنك إلغاء التغيير من تبويب الجدول ↩️`);
      return json({ ok: true, data, notified });
    }
    case "lecture_change_undo": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      await db.from("timetable_changes").delete().eq("id", P.id);
      return json({ ok: true });
    }
    case "group_stats": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const [{ data: st }, { data: subs }] = await Promise.all([db.from("students").select("tg_id, grp"), db.from("subscribers").select("tg_id")]);
      const on = new Set((subs || []).map((s: any) => String(s.tg_id)));
      const groups: Record<string, { total: number; reminders: number }> = {};
      for (const s of st || []) {
        const g = s.grp || "?"; groups[g] = groups[g] || { total: 0, reminders: 0 };
        groups[g].total++; if (on.has(String(s.tg_id))) groups[g].reminders++;
      }
      const withGrp = new Set((st || []).map((s: any) => String(s.tg_id)));
      return json({ ok: true, groups, total: (st || []).length, no_group: [...on].filter((x) => !withGrp.has(x)).length });
    }
    case "broadcast": {
      // التبليغ: المالك والممثلين، والمشرف اللي عنده موافقة تلقائية
      let trusted = owner;
      if (!trusted) {
        const { data: aa } = await db.from("settings").select("value").eq("key", "auto_approve").maybeSingle();
        trusted = aa?.value === "1" || !!admin?.auto_approve;
      }
      if (!trusted) return json({ error: "للمالك فقط" }, 403);
      const text = String(P.text || "").trim();
      if (!text) return json({ error: "اكتب نص التبليغ" }, 400);
      if (text.length > 3500) return json({ error: "النص طويل جداً" }, 400);
      const groups: string[] = Array.isArray(P.groups) ? P.groups.filter((g: string) => /^[A-F]$/.test(g)) : [];
      let targets = await reminderTargets();
      if (groups.length) targets = targets.filter((t: any) => t.grp && groups.includes(t.grp));
      const head = groups.length ? `📣 تبليغ — مجموعة ${groups.join("+")}` : "📣 تبليغ";
      const sent = await sendMany(targets, () => ({ text: `${head}\n\n${text}`, ...(P.button === false ? {} : { reply_markup: KB }) }));
      if (!owner) await notifyOwner(`✅ @${by} أرسل تبليغاً مباشراً (موافقة تلقائية) وصل إلى ${sent} طالباً:\n\n${text.slice(0, 500)}`);
      return json({ ok: true, sent, total: targets.length });
    }
    case "clear_timetable": {
      if (!isOwner) return json({ error: "للمالك فقط" }, 403);
      await db.from("timetable").delete().not("id", "is", null);
      return json({ ok: true });
    }
    case "delete": {
      if (!owner) return json({ error: "الحذف للمالك فقط" }, 403);
      if (!TABLES.includes(P.table)) return json({ error: "bad table" }, 400);
      const { error } = await db.from(P.table).delete().eq("id", P.id);
      return error ? json({ error: error.message }, 400) : json({ ok: true });
    }
    case "storage_stats": { // كم مستهلك من مساحة التخزين (1GB المجانية)
      const [{ data: u }, { data: cs }] = await Promise.all([db.rpc("storage_usage"), db.from("file_cache").select("size")]);
      return json({ ok: true, total: Number((u as any)?.total || 0), files: Number((u as any)?.files || 0), cached: (cs || []).length,
        cachedBytes: (cs || []).reduce((a: number, x: any) => a + (Number(x.size) || 0), 0), limit: 1024 * 1024 * 1024, cacheLimit: CACHE_LIMIT });
    }
    case "upload_url": {
      const ext = String(P.filename || "file").split(".").pop()!.replace(/[^a-z0-9]/gi, "").slice(0, 8);
      const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext || "bin"}`;
      const { data, error } = await db.storage.from("files").createSignedUploadUrl(path);
      if (error) return json({ error: error.message }, 400);
      const { data: pub } = db.storage.from("files").getPublicUrl(path);
      return json({ ok: true, path, token: data.token, publicUrl: pub.publicUrl });
    }
    case "pending": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      const q = (t: string) => db.from(t).select("*").eq("status", "pending").order("created_at", { ascending: false });
      const [p, a, e, t] = await Promise.all([q("posts"), q("announcements"), q("exams"), q("timetable")]);
      return json({ ok: true, posts: p.data || [], announcements: a.data || [], exams: e.data || [], timetable: t.data || [] });
    }
    case "approve":
    case "reject": {
      if (!owner) return json({ error: "للمالك فقط" }, 403);
      if (!["posts", "announcements", "exams", "timetable"].includes(P.table)) return json({ error: "bad table" }, 400);
      if (P.table === "timetable" && body.action === "approve") {
        const { data: row } = await db.from("timetable").select("replaces").eq("id", P.id).single();
        if (row?.replaces) await db.from("timetable").delete().eq("id", row.replaces);
      }
      const r: any = body.action === "approve"
        ? await db.from(P.table).update({ status: "approved" }).eq("id", P.id).eq("status", "pending").select()
        : await db.from(P.table).delete().eq("id", P.id).eq("status", "pending");
      if (!r.error && body.action === "approve" && P.table === "posts" && r.data?.length) bgRun(notifyPublished("post", r.data));
      return r.error ? json({ error: r.error.message }, 400) : json({ ok: true });
    }
    case "courses": {
      const { data } = await db.from("classroom_courses").select("*").order("name");
      return json({ ok: true, data });
    }
    case "course_map": {
      if (!isOwner) return json({ error: "للمالك فقط" }, 403);
      await db.from("classroom_courses").update({ subject_id: P.subject_id || null }).eq("id", P.id);
      await db.from("posts").update({ subject_id: P.subject_id || null }).eq("course_id", P.id);
      await db.from("exams").update({ subject_id: P.subject_id || null }).eq("course_id", P.id);
      return json({ ok: true });
    }
    case "admins": {
      const { data } = await db.from("admins").select("username, role, tg_id, section").order("role", { ascending: false });
      return json({ ok: true, data: (data || []).map((a: any) => ({ username: a.username, role: a.role, section: a.section, bound: !!a.tg_id, tg_id: owner ? a.tg_id : undefined })) });
    }
    case "admin_add": {
      if (!isTop) return json({ error: "للمالك فقط" }, 403);
      const raw = String(P.username || "").replace(/^@/, "").trim();
      if (/^\d{5,15}$/.test(raw)) {
        const id = Number(raw);
        const { data: ex } = await db.from("admins").select("username").eq("tg_id", id).maybeSingle();
        if (ex) return json({ error: "هذا الآيدي مشرف أصلاً" }, 400);
        const { data: au } = await db.from("app_users").select("username").eq("tg_id", id).maybeSingle();
        const un = String(au?.username || "id" + raw).toLowerCase();
        const { data: clash } = await db.from("admins").select("role").eq("username", un).maybeSingle();
        if (clash) return json({ error: "اليوزر مستخدم لمشرف ثاني" }, 400);
        await db.from("admins").insert({ username: un, tg_id: id, role: "admin" });
        return json({ ok: true, bound: true });
      }
      const u = raw.toLowerCase();
      if (!/^[a-z0-9_]{4,32}$/.test(u)) return json({ error: "اكتب يوزر أو آيدي صحيح" }, 400);
      const { data: cur } = await db.from("admins").select("role").eq("username", u).maybeSingle();
      if (cur) return json({ error: "موجود أصلاً" }, 400);
      await db.from("admins").insert({ username: u, role: "admin" });
      return json({ ok: true, bound: false });
    }
    case "admin_remove": {
      if (!isTop) return json({ error: "للمالك فقط" }, 403);
      let dq = db.from("admins").delete().eq("username", P.username).neq("role", "owner");
      if (!isTop) dq = dq.eq("role", "admin");
      await dq;
      return json({ ok: true });
    }
    case "settings_save": {
      if (!isOwner) return json({ error: "للمالك فقط" }, 403);
      for (const k of ["title", "subtitle", "channel", "online_image"]) if (P[k] != null) await db.from("settings").upsert({ key: k, value: P[k] });
      return json({ ok: true });
    }
    case "sync_secret": {
      if (!isTop) return json({ error: "للمالك فقط" }, 403);
      const { data } = await db.from("settings").select("value").eq("key", "sync_secret").single();
      return json({ ok: true, secret: data?.value });
    }
  }
  return json({ error: "unknown action" }, 400);
});
