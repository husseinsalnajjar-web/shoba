// Supabase Edge Function: events — المواعيد: تذكيرات حسب اختيار الطالب، تأجيل التذكير، مواعيد خاصة، تقدّم الواجبات، إشعار الإلغاء وتغيير الوقت والموعد الجديد
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const APP_LINK = "https://husseinsalnajjar-web.github.io/shoba/";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_LINK }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const bg = (p: Promise<unknown>) => { const j = p.catch((e) => console.error(e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };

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
// حسابات الموقع (رقمها سالب كبير): نوصّل رسالتها لحساب التلي اللي ربطه الطالب بالبوت
const WEBLINK = new Map<number, number>();
async function realChat(id: any) {
  const n = Number(id); if (!(n < -1e13)) return id;
  if (!WEBLINK.has(n)) { const { data } = await db.from("tg_links").select("tg_id").eq("web_id", n).maybeSingle(); if (!data?.tg_id) return null; WEBLINK.set(n, data.tg_id); }
  return WEBLINK.get(n)!;
}
async function tgApi(method: string, payload: any) {
  if (payload && payload.chat_id != null) { const c = await realChat(payload.chat_id); if (c === null) return { ok: false, error_code: 400, description: "web account not linked" }; payload = { ...payload, chat_id: c }; }
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
async function pushTo(sub: any, text: string) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "ملخصات الشعبة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}

const KINDS: Record<string, string> = { quiz: "📝 كوز", exam: "📅 امتحان", midterm: "📅 امتحان فصلي", final: "🎓 امتحان نهائي", homework: "📌 واجب", project: "🧩 مشروع", presentation: "🎤 عرض", other: "🗓️ موعد" };
const isTask = (k: string) => k === "homework" || k === "project" || k === "presentation";
const fmt = (d: string) => new Date(d).toLocaleString("ar-IQ", { timeZone: "Asia/Baghdad", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
const forGrp = (e: any, grp: string | null) => !grp || !(e.groups && e.groups.length) || e.groups.includes(grp);
const uuidOk = (x: any) => /^[0-9a-f-]{36}$/i.test(String(x || ""));
async function targets() {
  const [{ data: subs }, { data: st }, { data: ps }] = await Promise.all([db.from("subscribers").select("tg_id"), db.from("students").select("tg_id, grp"), db.from("push_subs").select("endpoint, p256dh, auth, tg_id")]);
  const g: Record<string, string> = Object.fromEntries((st || []).map((s: any) => [String(s.tg_id), s.grp]));
  const by = new Map<string, any>();
  for (const s of subs || []) by.set(String(s.tg_id), { tg_id: s.tg_id, grp: g[String(s.tg_id)] || null, tg: true, push: [] });
  for (const p of ps || []) { const k = String(p.tg_id); if (!by.has(k)) by.set(k, { tg_id: p.tg_id, grp: g[k] || null, tg: false, push: [] }); by.get(k).push.push(p); }
  return [...by.values()];
}
async function send(t: any, text: string) {
  let ok = false;
  if (t.tg) { const r: any = await tgApi("sendMessage", { chat_id: t.tg_id, text, reply_markup: KB }); if (r?.ok) ok = true; else if (r?.error_code === 403) await db.from("subscribers").delete().eq("tg_id", t.tg_id); await new Promise((r) => setTimeout(r, 45)); }
  for (const p of t.push || []) if (await pushTo(p, text)) ok = true;
  return ok;
}
const line = (e: any, nm: Record<string, string>) => `${KINDS[e.kind] || KINDS.exam}: ${e.title}${nm[e.subject_id] ? " — " + nm[e.subject_id] : ""}\n🕐 ${fmt(e.exam_at)}${e.location ? "\n📍 " + e.location : ""}`;

// ===== كل 10 دقايق: التذكيرات =====
async function tick() {
  const now = Date.now(), nowD = new Date(now), digest = nowD.getUTCHours() === 15 && nowD.getUTCMinutes() < 10;
  const { data: items0 } = await db.from("exams").select("id, kind, title, subject_id, exam_at, location, groups, source, status, cancelled_at").eq("status", "approved").is("cancelled_at", null)
    .gte("exam_at", new Date(now - 36e5).toISOString()).lte("exam_at", new Date(now + 8 * 864e5).toISOString()).order("exam_at");
  const items = (items0 || []).filter((e: any) => e.source !== "classroom" || e.subject_id);
  const ids = items.map((e: any) => e.id);
  const [T, { data: prefs }, { data: prog }, { data: sent }, { data: subs }, { data: once }, { data: mine }] = await Promise.all([
    targets(), db.from("ev_prefs").select("*"),
    ids.length ? db.from("ev_progress").select("tg_id, exam_id").eq("done", true).in("exam_id", ids) : Promise.resolve({ data: [] } as any),
    db.from("ev_sent").select("tg_id, ref, tag").gte("sent_at", new Date(now - 10 * 864e5).toISOString()),
    db.from("subjects").select("id, name"),
    db.from("ev_once").select("*").eq("sent", false).lte("at", nowD.toISOString()).limit(300),
    db.from("my_events").select("id, tg_id, title, kind, at, location, remind, done").eq("done", false).gte("at", new Date(now - 36e5).toISOString()).lte("at", new Date(now + 8 * 864e5).toISOString()),
  ] as any);
  const nm: Record<string, string> = Object.fromEntries((subs || []).map((s: any) => [s.id, s.name]));
  const P = new Map((prefs || []).map((p: any) => [String(p.tg_id), p]));
  const done = new Set((prog || []).map((x: any) => x.tg_id + "|" + x.exam_id));
  const S = new Set((sent || []).map((x: any) => x.tg_id + "|" + x.ref + "|" + x.tag));
  const marks: any[] = []; let n = 0;
  for (const t of T) {
    const p: any = P.get(String(t.tg_id)) || { exam_on: true, hw_on: true, exam_mode: "digest", hw_mode: "digest", exam_mins: [1440], hw_mins: [1440] };
    const lines: string[] = [];
    for (const e of items) {
      if (!forGrp(e, t.grp) || done.has(t.tg_id + "|" + e.id)) continue;
      const task = isTask(e.kind), on = task ? p.hw_on : p.exam_on, mode = task ? p.hw_mode : p.exam_mode, mins: number[] = (task ? p.hw_mins : p.exam_mins) || [1440];
      const at = new Date(e.exam_at).getTime(); if (!on || at <= now) continue;
      if (mode === "digest") { if (digest && at - now <= 30 * 36e5 && !S.has(t.tg_id + "|" + e.id + "|d")) { lines.push(line(e, nm)); marks.push({ tg_id: t.tg_id, ref: e.id, tag: "d" }); } }
      else for (const m of mins) { const tag = "m" + m; if (at - m * 6e4 <= now && at - m * 6e4 > now - 3 * 36e5 && !S.has(t.tg_id + "|" + e.id + "|" + tag)) { lines.push(line(e, nm)); marks.push({ tg_id: t.tg_id, ref: e.id, tag }); break; } }
    }
    for (const ev of (mine || []).filter((x: any) => x.tg_id === t.tg_id)) {
      const at = new Date(ev.at).getTime(); if (at <= now) continue;
      for (const m of (ev.remind && ev.remind.length ? ev.remind : [60])) { const tag = "m" + m; if (at - m * 6e4 <= now && !S.has(t.tg_id + "|my:" + ev.id + "|" + tag)) { lines.push(`🔒 موعدك الخاص: ${ev.title}\n🕐 ${fmt(ev.at)}${ev.location ? "\n📍 " + ev.location : ""}`); marks.push({ tg_id: t.tg_id, ref: "my:" + ev.id, tag }); break; } }
    }
    for (const o of (once || []).filter((x: any) => x.tg_id === t.tg_id)) lines.push(`🔔 ذكّرتني: ${o.title || "موعد"}`);
    if (lines.length && await send(t, `⏰ تذكير — مواعيد قريبة:\n\n${lines.join("\n\n")}\n\nبالتوفيق 🌷`)) n++;
  }
  if (marks.length) await db.from("ev_sent").upsert(marks.map((m) => ({ ...m, sent_at: new Date().toISOString() })), { onConflict: "tg_id,ref,tag", ignoreDuplicates: true });
  if ((once || []).length) await db.from("ev_once").update({ sent: true }).in("id", once.map((o: any) => o.id));
  if (nowD.getUTCHours() === 0 && nowD.getUTCMinutes() < 10) await db.from("ev_sent").delete().lt("sent_at", new Date(now - 20 * 864e5).toISOString());
  return n;
}

// ===== إشعار الكروبات المتأثرة: موعد جديد (إذا الناشر اختار يندز بالبوت)، الإلغاء، الرجوع، تغيير الوقت =====
async function notifyChange(id: string) {
  const { data: e } = await db.from("exams").select("*").eq("id", id).maybeSingle();
  if (!e || e.status !== "approved") return { ok: true, later: true };
  const H = Array.isArray(e.history) ? e.history : []; const last = H[H.length - 1];
  if (!last || last.notified) return { ok: true, sent: 0 };
  last.notified = true; await db.from("exams").update({ history: H }).eq("id", e.id);
  const { data: sj } = e.subject_id ? await db.from("subjects").select("name").eq("id", e.subject_id).maybeSingle() : { data: null as any };
  const what = `${KINDS[e.kind] || KINDS.exam}: ${e.title}${sj?.name ? " — " + sj.name : ""}`;
  const text = last.type === "new" ? `📢 موعد جديد\n${what}\n🕐 ${fmt(e.exam_at)}${e.location ? "\n📍 " + e.location : ""}${e.note ? "\n📝 " + String(e.note).slice(0, 300) : ""}`
    : last.type === "cancel" ? `❌ انلغى الموعد\n${what}\nكان: ${fmt(last.from)}${last.reason ? "\n📝 السبب: " + last.reason : ""}`
    : last.type === "restore" ? `✅ رجع الموعد\n${what}\n🕐 ${fmt(e.exam_at)}`
    : `🔁 تغيّر الموعد\n${what}\nكان: ${fmt(last.from)}\nصار: ${fmt(e.exam_at)}${e.location ? "\n📍 " + e.location : ""}${last.reason ? "\n📝 السبب: " + last.reason : ""}`;
  const T = (await targets()).filter((t) => forGrp(e, t.grp));
  let n = 0; for (const t of T) if (await send(t, text)) n++;
  if (last.type === "time") await db.from("ev_sent").delete().eq("ref", e.id);
  return { ok: true, sent: n };
}

async function handle(action: string, user: any, P: any) {
  const uid = user.id;
  if (action === "state") {
    const [{ data: p }, { data: pr }, { data: my }, { data: on }, { data: s1 }, { data: s2 }] = await Promise.all([
      db.from("ev_prefs").select("*").eq("tg_id", uid).maybeSingle(), db.from("ev_progress").select("exam_id, done, done_steps, extra").eq("tg_id", uid),
      db.from("my_events").select("*").eq("tg_id", uid).order("at").limit(500), db.from("ev_once").select("id, ref, title, at").eq("tg_id", uid).eq("sent", false).order("at"),
      db.from("subscribers").select("tg_id").eq("tg_id", uid).maybeSingle(), db.from("push_subs").select("endpoint").eq("tg_id", uid).limit(1)]);
    return { ok: true, prefs: p || null, progress: pr || [], mine: my || [], once: on || [], reachable: { tg: !!s1, push: !!(s2 && s2.length) } };
  }
  if (action === "prefs") {
    const mins = (x: any) => (Array.isArray(x) ? x : []).map((v: any) => Math.round(+v)).filter((v: number) => v >= 5 && v <= 20160).slice(0, 4);
    const row = { tg_id: uid, exam_on: P.exam_on !== false, hw_on: P.hw_on !== false, exam_mode: P.exam_mode === "custom" ? "custom" : "digest", hw_mode: P.hw_mode === "custom" ? "custom" : "digest",
      exam_mins: mins(P.exam_mins).length ? mins(P.exam_mins) : [1440], hw_mins: mins(P.hw_mins).length ? mins(P.hw_mins) : [1440], updated_at: new Date().toISOString() };
    const { error } = await db.from("ev_prefs").upsert(row); if (error) return { error: error.message, status: 500 };
    return { ok: true, prefs: row };
  }
  if (action === "progress") {
    if (!uuidOk(P.exam_id)) return { error: "bad id", status: 400 };
    const { data: e } = await db.from("exams").select("id").eq("id", P.exam_id).maybeSingle(); if (!e) return { error: "الموعد مو موجود", status: 404 };
    const extra = Array.isArray(P.extra) ? P.extra.map((s: any) => ({ t: String(s.t || "").slice(0, 120), d: !!s.d })).filter((s: any) => s.t).slice(0, 30) : null;
    await db.from("ev_progress").upsert({ tg_id: uid, exam_id: e.id, done: !!P.done, done_steps: Array.isArray(P.done_steps) ? P.done_steps.map((x: any) => +x).filter((x: number) => x >= 0 && x < 50) : null, extra, updated_at: new Date().toISOString() });
    return { ok: true };
  }
  if (action === "once_add") {
    const at = new Date(P.at); if (isNaN(+at) || +at < Date.now() || +at > Date.now() + 60 * 864e5) return { error: "وقت غير صالح", status: 400 };
    const { count } = await db.from("ev_once").select("id", { count: "exact", head: true }).eq("tg_id", uid).eq("sent", false);
    if ((count || 0) >= 30) return { error: "عندك تذكيرات كثيرة، احذف وحدة", status: 400 };
    const { data, error } = await db.from("ev_once").insert({ tg_id: uid, ref: String(P.ref || "").slice(0, 80), title: String(P.title || "").slice(0, 200), at: at.toISOString() }).select("id, ref, title, at").single();
    if (error) return { error: error.message, status: 500 };
    return { ok: true, once: data };
  }
  if (action === "once_del") { await db.from("ev_once").delete().eq("id", +P.id || 0).eq("tg_id", uid); return { ok: true }; }
  if (action === "my_save") {
    const e = P.ev || {}, title = String(e.title || "").trim().slice(0, 200), at = new Date(e.at);
    if (!title || isNaN(+at)) return { error: "اكتب العنوان والوقت", status: 400 };
    const base: any = { tg_id: uid, title, kind: KINDS[e.kind] ? e.kind : "other", subject_id: uuidOk(e.subject_id) ? e.subject_id : null, start_at: e.start_at ? new Date(e.start_at).toISOString() : null,
      location: String(e.location || "").slice(0, 120) || null, note: String(e.note || "").slice(0, 2000) || null, remind: Array.isArray(e.remind) ? e.remind.map((x: any) => +x).filter((x: number) => x >= 5 && x <= 20160).slice(0, 4) : [60],
      steps: Array.isArray(e.steps) ? e.steps.map((s: any) => String(s || "").slice(0, 120)).filter(Boolean).slice(0, 30) : null, updated_at: new Date().toISOString() };
    if (e.id) {
      const { data: cur } = await db.from("my_events").select("*").eq("id", e.id).eq("tg_id", uid).maybeSingle(); if (!cur) return { error: "مو موجود", status: 404 };
      if (e.done !== undefined) base.done = !!e.done; if (Array.isArray(e.done_steps)) base.done_steps = e.done_steps.map((x: any) => +x);
      if (P.scope === "rest" && cur.series_id) {
        const shift = +at - +new Date(cur.at);
        const { data: rest } = await db.from("my_events").select("id, at, start_at").eq("series_id", cur.series_id).eq("tg_id", uid).gte("at", cur.at);
        for (const r of rest || []) { const { done, done_steps, ...b } = base; await db.from("my_events").update({ ...b, at: new Date(+new Date(r.at) + shift).toISOString(), start_at: r.start_at && base.start_at ? new Date(+new Date(r.start_at) + shift).toISOString() : base.start_at }).eq("id", r.id); }
      } else await db.from("my_events").update({ ...base, at: at.toISOString() }).eq("id", cur.id);
      await db.from("ev_sent").delete().like("ref", "my:" + e.id);
      return { ok: true };
    }
    const rep = ["weekly", "biweekly", "monthly"].includes(P.repeat) ? P.repeat : null, cnt = rep ? Math.max(2, Math.min(20, +P.count || 4)) : 1;
    const sid = rep ? crypto.randomUUID() : null, rows = [];
    for (let i = 0; i < cnt; i++) { const d = new Date(at); if (rep === "monthly") d.setMonth(d.getMonth() + i); else d.setDate(d.getDate() + i * (rep === "biweekly" ? 14 : 7));
      const sh = +d - +at; rows.push({ ...base, at: d.toISOString(), start_at: base.start_at ? new Date(+new Date(base.start_at) + sh).toISOString() : null, series_id: sid, repeat: rep }); }
    const { count } = await db.from("my_events").select("id", { count: "exact", head: true }).eq("tg_id", uid);
    if ((count || 0) + rows.length > 300) return { error: "وصلت حد المواعيد الخاصة", status: 400 };
    const { error } = await db.from("my_events").insert(rows); if (error) return { error: error.message, status: 500 };
    return { ok: true, n: rows.length };
  }
  if (action === "my_del") {
    const { data: cur } = await db.from("my_events").select("id, series_id, at").eq("id", String(P.id || "")).eq("tg_id", uid).maybeSingle(); if (!cur) return { ok: true };
    if (P.scope === "rest" && cur.series_id) await db.from("my_events").delete().eq("series_id", cur.series_id).eq("tg_id", uid).gte("at", cur.at);
    else await db.from("my_events").delete().eq("id", cur.id);
    return { ok: true };
  }
  if (action === "notify_change") {
    const { data: ad } = await db.from("admins").select("role").eq("tg_id", uid).maybeSingle(); if (!ad) return { error: "غير مصرح", status: 403 };
    if (!uuidOk(P.id)) return { error: "bad id", status: 400 };
    bg(notifyChange(P.id)); return { ok: true, queued: true };
  }
  return { error: "طلب غير معروف", status: 400 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body.action === "tick") {
    const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!s?.value || body.secret !== s.value) return json({ error: "unauthorized" }, 401);
    return json({ ok: true, sent: await tick() });
  }
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخول أول" }, 403);
  try {
    const r: any = await handle(String(body.action || ""), user, body.payload || {});
    if (r?.error) { const { status, ...rest } = r; return json(rest, status || 400); }
    return json(r);
  } catch (e: any) { return json({ error: e?.message || "خطأ" }, e?.status || 500); }
});
