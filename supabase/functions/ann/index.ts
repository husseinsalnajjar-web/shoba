// Supabase Edge Function: ann — تبويب الإعلانات: الكاتب وصفته، تفاعلات، حفظ، بلاغات، تفضيلات الإشعارات، إشعار المستهدفين، جدولة النشر، ردود التعليقات
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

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
const APP_LINK = "https://husseinsalnajjar-web.github.io/shoba/";
const SITE = "https://husseinsalnajjar-web.github.io/shoba/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_LINK }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const bg = (p: Promise<unknown>) => { const j = p.catch((e) => console.error(e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };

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

// ===== أدوات =====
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
async function setting(k: string) { const { data } = await db.from("settings").select("value").eq("key", k).maybeSingle(); return data?.value as string | undefined; }
async function pushTo(sub: any, text: string) {
  if (!VAPID_PRIVATE) return false;
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = JSON.stringify({ title: (lines[0] || "ملخصات الشعبة").slice(0, 90), body: lines.slice(1).join("\n").slice(0, 400), url: SITE });
  try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: 6 * 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); return false; }
}
async function deliver(ids: number[], text: (id: number) => string) {
  if (!ids.length) return;
  const [{ data: tgs }, { data: ps }] = await Promise.all([db.from("subscribers").select("tg_id").in("tg_id", ids), db.from("push_subs").select("endpoint, p256dh, auth, tg_id").in("tg_id", ids)]);
  const tgSet = new Set((tgs || []).map((x: any) => String(x.tg_id)));
  for (const id of ids) {
    const t = text(id);
    if (tgSet.has(String(id))) {
      const r: any = await tgApi("sendMessage", { chat_id: id, text: t, reply_markup: KB });
      if (r && r.error_code === 403) await db.from("subscribers").delete().eq("tg_id", id);
      await new Promise((res) => setTimeout(res, 45));
    }
    for (const p of (ps || []).filter((x: any) => String(x.tg_id) === String(id))) await pushTo(p, t);
  }
}

const SEC: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
const EMOJI = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "👏", "✅", "🎉", "💯", "🤔"];
const uuidOk = (x: any) => /^[0-9a-f-]{36}$/i.test(String(x || ""));

// ===== إشعار المستهدفين: حسب الكروبات والمادة، ونحترم الكتم والمواد المتابَعة =====
async function notifyAnn(id: string) {
  const { data: a } = await db.from("announcements").select("id, title, body, groups, subject_id, status").eq("id", id).maybeSingle();
  if (!a || a.status !== "approved") return 0;
  const { data: meta } = await db.from("ann_meta").select("notified_at").eq("ann_id", id).maybeSingle();
  if (meta?.notified_at) return 0;
  await db.from("ann_meta").upsert({ ann_id: id, notify: true, notified_at: new Date().toISOString() });
  const [{ data: st }, { data: prefs }, { data: subj }] = await Promise.all([
    db.from("students").select("tg_id, grp"), db.from("ann_prefs").select("tg_id, muted, subjects"),
    a.subject_id ? db.from("subjects").select("name").eq("id", a.subject_id).maybeSingle() : Promise.resolve({ data: null } as any)]);
  const pm = new Map((prefs || []).map((p: any) => [String(p.tg_id), p]));
  const ids = (st || []).filter((s: any) => {
    if (a.groups?.length && !a.groups.includes(s.grp)) return false;
    const p: any = pm.get(String(s.tg_id)); if (!p) return true;
    if (p.muted) return false;
    if (a.subject_id && Array.isArray(p.subjects) && p.subjects.length && !p.subjects.includes(a.subject_id)) return false;
    return true;
  }).map((s: any) => s.tg_id);
  const body = String(a.body || ""); const txt = `📢 إعلان${subj?.name ? " — " + subj.name : ""}\n${a.title}${body ? "\n" + (body.length > 300 ? body.slice(0, 300) + "…" : body) : ""}`;
  await deliver(ids, () => txt);
  return ids.length;
}

async function publishRow(tg: number, row: any) {
  const { data: ad } = await db.from("admins").select("role, auto_approve, username").eq("tg_id", tg).maybeSingle();
  if (!ad) return { error: "غير مصرح" };
  const owner = ad.role === "owner";
  const { data: aa } = await db.from("settings").select("value").eq("key", "auto_approve").maybeSingle();
  const auto = owner || aa?.value === "1" || !!ad.auto_approve;
  const r = { title: String(row.title || "").slice(0, 200), body: row.body ? String(row.body).slice(0, 8000) : null, pinned: !!row.pinned, groups: Array.isArray(row.groups) && row.groups.length ? row.groups : null,
    files: Array.isArray(row.files) && row.files.length ? row.files : null, comments_off: !!row.comments_off, comments_all: !!row.comments_all,
    subject_id: uuidOk(row.subject_id) ? row.subject_id : null, poll_id: uuidOk(row.poll_id) ? row.poll_id : null, created_by: ad.username || String(tg), status: auto ? "approved" : "pending" };
  if (!r.title) return { error: "العنوان فارغ" };
  const { data, error } = await db.from("announcements").insert(r).select().single();
  if (error) return { error: error.message };
  if (!auto) { const { data: ow } = await db.from("admins").select("tg_id").eq("role", "owner").not("tg_id", "is", null);
    await deliver((ow || []).map((x: any) => x.tg_id), () => `📥 @${r.created_by} جدول إعلان وصار وقته، بانتظار موافقتك:\n«${r.title}»\n\nافتح التطبيق ← ⚙️ التحكم ← ⏳ بانتظار الموافقة`); }
  return { data };
}
async function flush() {
  const { data } = await db.from("ann_sched").select("*").lte("send_at", new Date().toISOString()).order("send_at").limit(20);
  let n = 0;
  for (const s of data || []) {
    await db.from("ann_sched").delete().eq("id", s.id);
    try { const r: any = await publishRow(s.tg_id, s.row); if (r.data) { n++; await db.from("ann_meta").upsert({ ann_id: r.data.id, notify: !!s.notify });
      if (s.notify && r.data.status === "approved") await notifyAnn(r.data.id); } } catch (e) { console.error("ann flush", e); }
  }
  return n;
}

async function handle(action: string, user: any, P: any) {
  const uid = user.id;
  const [{ data: ad }, { data: st }] = await Promise.all([db.from("admins").select("role, section, username").eq("tg_id", uid).maybeSingle(), db.from("students").select("grp, full_name").eq("tg_id", uid).maybeSingle()]);
  const owner = ad?.role === "owner", high = owner || ad?.role === "rep";
  const visible = async (id: string) => {
    if (!uuidOk(id)) return null;
    const { data: a } = await db.from("announcements").select("id, title, body, groups, status, created_by").eq("id", id).maybeSingle();
    if (!a) return null;
    if (!ad && (a.status !== "approved" || (a.groups?.length && !a.groups.includes(st?.grp)))) return null;
    return a;
  };

  if (action === "meta") {
    const ids: string[] = (Array.isArray(P.ids) ? P.ids : []).map(String).filter(uuidOk).slice(0, 300);
    const [{ data: an }, { data: rx }, { data: sv }, { data: pr }, { data: mt }] = await Promise.all([
      ids.length ? db.from("announcements").select("id, created_by").in("id", ids) : Promise.resolve({ data: [] } as any),
      ids.length ? db.from("ann_reactions").select("ann_id, tg_id, emoji").in("ann_id", ids) : Promise.resolve({ data: [] } as any),
      db.from("ann_saved").select("ann_id").eq("tg_id", uid),
      db.from("ann_prefs").select("muted, subjects").eq("tg_id", uid).maybeSingle(),
      ad && ids.length ? db.from("ann_meta").select("ann_id, notify, notified_at").in("ann_id", ids) : Promise.resolve({ data: [] } as any),
    ]);
    const unames = [...new Set((an || []).map((x: any) => x.created_by).filter(Boolean))];
    const { data: adm } = unames.length ? await db.from("admins").select("username, role, tg_id").in("username", unames) : { data: [] as any[] };
    const tids = (adm || []).map((x: any) => x.tg_id).filter(Boolean);
    const { data: sts } = tids.length ? await db.from("students").select("tg_id, full_name").in("tg_id", tids) : { data: [] as any[] };
    const out: Record<string, any> = {};
    for (const a of an || []) {
      const u = (adm || []).find((x: any) => x.username && x.username === a.created_by), s = u ? (sts || []).find((x: any) => x.tg_id === u.tg_id) : null;
      const agg: Record<string, any> = {};
      for (const r of (rx || []).filter((r: any) => r.ann_id === a.id)) { const g = agg[r.emoji] = agg[r.emoji] || { e: r.emoji, n: 0, me: false }; g.n++; if (r.tg_id === uid) g.me = true; }
      const m = (mt || []).find((x: any) => x.ann_id === a.id);
      out[a.id] = { author: s?.full_name || (u ? null : null), role: u?.role || null, reacts: Object.values(agg).sort((x: any, y: any) => y.n - x.n),
        notified: m ? !!m.notified_at : undefined, notify: m ? m.notify : undefined };
    }
    let extra: any = {};
    if (ad) { const [{ count: sc }, { count: rc }] = await Promise.all([db.from("ann_sched").select("id", { count: "exact", head: true }), high ? db.from("ann_reports").select("id", { count: "exact", head: true }).eq("status", "open") : Promise.resolve({ count: 0 } as any)]);
      extra = { sched: sc || 0, reports: rc || 0 }; }
    return { ok: true, meta: out, saved: (sv || []).map((x: any) => x.ann_id), prefs: pr || { muted: false, subjects: null }, admin: !!ad, high, ...extra };
  }
  if (action === "react") {
    const a = await visible(P.id); if (!a) return { error: "الإعلان مو موجود", status: 404 };
    const e = String(P.emoji || "");
    if (!e) await db.from("ann_reactions").delete().eq("ann_id", a.id).eq("tg_id", uid);
    else { if (!EMOJI.includes(e)) return { error: "تفاعل غير مدعوم", status: 400 }; await db.from("ann_reactions").upsert({ ann_id: a.id, tg_id: uid, emoji: e, created_at: new Date().toISOString() }); }
    return { ok: true };
  }
  if (action === "reactors") {
    const a = await visible(P.id); if (!a) return { error: "الإعلان مو موجود", status: 404 };
    const { data } = await db.from("ann_reactions").select("tg_id, emoji").eq("ann_id", a.id).limit(300);
    const ids = (data || []).map((x: any) => x.tg_id);
    const { data: s } = ids.length ? await db.from("students").select("tg_id, full_name, grp").in("tg_id", ids) : { data: [] as any[] };
    return { ok: true, list: (data || []).map((x: any) => { const y = (s || []).find((z: any) => z.tg_id === x.tg_id); return { e: x.emoji, name: y?.full_name || "—", grp: y?.grp || null }; }) };
  }
  if (action === "save") {
    const a = await visible(P.id); if (!a) return { error: "الإعلان مو موجود", status: 404 };
    if (P.on) await db.from("ann_saved").upsert({ tg_id: uid, ann_id: a.id }); else await db.from("ann_saved").delete().eq("tg_id", uid).eq("ann_id", a.id);
    return { ok: true };
  }
  if (action === "prefs") {
    const subjects = Array.isArray(P.subjects) ? P.subjects.map(String).filter(uuidOk).slice(0, 60) : null;
    await db.from("ann_prefs").upsert({ tg_id: uid, muted: !!P.muted, subjects: subjects && subjects.length ? subjects : null, updated_at: new Date().toISOString() });
    const { data: s1 } = await db.from("subscribers").select("tg_id").eq("tg_id", uid).maybeSingle();
    const { data: s2 } = await db.from("push_subs").select("endpoint").eq("tg_id", uid).limit(1);
    return { ok: true, reachable: !!s1 || !!(s2 && s2.length) };
  }
  if (action === "report") {
    const a = await visible(P.id); if (!a) return { error: "الإعلان مو موجود", status: 404 };
    const cid = P.comment_id ? +P.comment_id || null : null;
    let hq = db.from("ann_reports").select("id").eq("ann_id", a.id).eq("reporter_tg", uid).eq("status", "open");
    hq = cid === null ? hq.is("comment_id", null) : hq.eq("comment_id", cid);
    const { data: had } = await hq.limit(1);
    if (had && had.length) return { ok: true, dup: true };
    let snap = "";
    if (cid) { const { data: c } = await db.from("comments").select("name, body").eq("id", cid).eq("ref", a.id).maybeSingle(); if (!c) return { error: "التعليق مو موجود", status: 404 }; snap = `${c.name}: ${c.body}`; }
    await db.from("ann_reports").insert({ ann_id: a.id, comment_id: cid, reporter_tg: uid, reason: String(P.reason || "").slice(0, 60), note: String(P.note || "").slice(0, 300) || null });
    const { data: hi } = await db.from("admins").select("tg_id, role").in("role", ["owner", "rep"]).not("tg_id", "is", null);
    bg(deliver((hi || []).map((x: any) => x.tg_id).filter((x: number) => x !== uid), () => `🚩 بلاغ ${cid ? "عن تعليق على" : "عن"} إعلان: «${a.title}»\nالسبب: ${P.reason || "—"}${snap ? "\n" + snap.slice(0, 200) : ""}\n\nراجعه من التطبيق: الإعلانات ← البلاغات`));
    return { ok: true };
  }
  if (action === "reports" || action === "report_done") {
    if (!high) return { error: "للمالك والممثلين بس", status: 403 };
    if (action === "report_done") await db.from("ann_reports").update({ status: "done", handled_by: uid }).eq("id", +P.id || 0);
    const { data } = await db.from("ann_reports").select("*").eq("status", P.done ? "done" : "open").order("created_at", { ascending: false }).limit(100);
    const aids = [...new Set((data || []).map((x: any) => x.ann_id).filter(Boolean))], cids = (data || []).map((x: any) => x.comment_id).filter(Boolean), rids = [...new Set((data || []).map((x: any) => x.reporter_tg))];
    const [{ data: an }, { data: cm }, { data: rs }] = await Promise.all([aids.length ? db.from("announcements").select("id, title").in("id", aids) : Promise.resolve({ data: [] } as any),
      cids.length ? db.from("comments").select("id, name, body").in("id", cids) : Promise.resolve({ data: [] } as any), rids.length ? db.from("students").select("tg_id, full_name").in("tg_id", rids) : Promise.resolve({ data: [] } as any)]);
    return { ok: true, list: (data || []).map((x: any) => ({ id: x.id, ann_id: x.ann_id, title: (an || []).find((y: any) => y.id === x.ann_id)?.title || "(محذوف)", comment: x.comment_id ? (cm || []).find((y: any) => y.id === x.comment_id) || { gone: true } : null,
      comment_id: x.comment_id, reason: x.reason, note: x.note, created_at: x.created_at, reporter: (rs || []).find((y: any) => y.tg_id === x.reporter_tg)?.full_name || "طالب" })) };
  }
  if (action === "notify") {
    if (!ad) return { error: "غير مصرح", status: 403 };
    if (!uuidOk(P.id)) return { error: "bad id", status: 400 };
    const { data: a } = await db.from("announcements").select("id, status").eq("id", P.id).maybeSingle();
    if (!a) return { error: "الإعلان مو موجود", status: 404 };
    if (P.pending) { const { data: m } = await db.from("ann_meta").select("notify").eq("ann_id", a.id).maybeSingle(); if (!m?.notify) return { ok: true, sent: 0 }; }
    if (a.status !== "approved") { await db.from("ann_meta").upsert({ ann_id: a.id, notify: true }); return { ok: true, later: true }; }
    const job = notifyAnn(a.id); bg(job);
    return { ok: true, queued: true };
  }
  if (action === "sched_add" || action === "sched_list" || action === "sched_del" || action === "sched_edit") {
    if (!ad) return { error: "للمشرفين بس", status: 403 };
    if (action === "sched_add") {
      const at = new Date(P.send_at); if (isNaN(+at) || +at < Date.now() + 30e3 || +at > Date.now() + 60 * 864e5) return { error: "اختار وقت بالمستقبل (خلال شهرين)", status: 400 };
      if (!String(P.row?.title || "").trim()) return { error: "اكتب العنوان", status: 400 };
      const { data, error } = await db.from("ann_sched").insert({ tg_id: uid, row: P.row, notify: P.notify !== false, send_at: at.toISOString() }).select("id, send_at").single();
      if (error) return { error: error.message, status: 500 };
      return { ok: true, sched: data };
    }
    if (action === "sched_del" || action === "sched_edit") {
      const { data: s } = await db.from("ann_sched").select("id, tg_id").eq("id", +P.id || 0).maybeSingle();
      if (!s) return { error: "مو موجود (يمكن انتشر)", status: 404 };
      if (s.tg_id !== uid && !owner) return { error: "مو إلك", status: 403 };
      if (action === "sched_del") await db.from("ann_sched").delete().eq("id", s.id);
      else { const at = new Date(P.send_at); if (isNaN(+at) || +at < Date.now() + 30e3) return { error: "اختار وقت بالمستقبل", status: 400 }; await db.from("ann_sched").update({ send_at: at.toISOString() }).eq("id", s.id); }
    }
    let q = db.from("ann_sched").select("*").order("send_at"); if (!owner) q = q.eq("tg_id", uid);
    const { data } = await q;
    return { ok: true, list: data || [] };
  }
  if (action === "cm_reply") { // ربط تعليق بتعليق (رد)
    const { data: c } = await db.from("comments").select("id, tg_id, ref").eq("id", +P.id || 0).maybeSingle();
    if (!c || c.tg_id !== uid) return { error: "مو تعليقك", status: 403 };
    const { data: p } = await db.from("comments").select("id").eq("id", +P.reply_to || 0).eq("ref", c.ref).maybeSingle();
    if (!p) return { error: "التعليق الأصلي مو موجود", status: 404 };
    await db.from("comments").update({ reply_to: p.id }).eq("id", c.id);
    return { ok: true };
  }
  if (action === "cm_meta") {
    const { data } = await db.from("comments").select("id, reply_to").eq("ref", String(P.ref || "")).not("reply_to", "is", null).limit(500);
    return { ok: true, replies: Object.fromEntries((data || []).map((x: any) => [x.id, x.reply_to])) };
  }
  return { error: "طلب غير معروف", status: 400 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body.action === "flush") {
    const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!s?.value || body.secret !== s.value) return json({ error: "unauthorized" }, 401);
    return json({ ok: true, sent: await flush() });
  }
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخول أول" }, 403);
  try {
    const r: any = await handle(String(body.action || ""), user, body.payload || {});
    if (r?.error) { const { status, ...rest } = r; return json(rest, status || 400); }
    return json(r);
  } catch (e: any) { return json({ error: e?.message || "خطأ", }, e?.status || 500); }
});
