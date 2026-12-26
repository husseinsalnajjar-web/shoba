// Supabase Edge Function: csync — مزامنة Google Classroom (سكربت Google يناديها كل 15 دقيقة)
// كل شي ينزل بالكلاس روم: ملفات الدكتور (posts) + إعلان للمادة (announcements) + إشعار الطلاب + منشور بقناة التلي ويا الروابط والملفات.
// الملف (PDF/بوربوينت/وورد) هو اللي ينفتح، والروابط الثانية (يوتيوب، روابط، نماذج) تطلع كخيارات تحته.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const SITE = "https://ai-babylon.github.io/albawsala/";
const KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: SITE }]] };
const VAPID_PUBLIC = "BJdgQnnDMsea8hY2z7eZ68BMBo8XthomESO7Cb0fTiuWR65c7272pbX5eEldK1qeFg3BUzzBlnCoTK1TDTSrRIg";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
if (VAPID_PRIVATE) { try { webpush.setVapidDetails(SITE, VAPID_PUBLIC, VAPID_PRIVATE); } catch { /* */ } }
const bg = (p: Promise<unknown>) => { const j = p.catch((e) => console.error("csync bg", e)); try { (globalThis as any).EdgeRuntime?.waitUntil?.(j); } catch { /* */ } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const setting = async (k: string) => { const { data } = await db.from("settings").select("value").eq("key", k).maybeSingle(); return String(data?.value || "").trim(); };

async function secretOk(body: any) { const s = await setting("sync_secret"); return !!s && !!body.secret && body.secret === s; }
async function syncAuthorized(body: any) {
  if (body.oauth) {
    const r = await fetch("https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + encodeURIComponent(body.oauth));
    if (!r.ok) return false;
    const t = await r.json(), mail = await setting("classroom_email");
    console.log("csync drive scope:", /auth\/drive(\.readonly)?(\s|$)/.test(String(t.scope || ""))); // بدونها الملفات ما تنسحب للقناة
    return !!mail && !!t.email && t.email.toLowerCase() === mail.toLowerCase() && String(t.email_verified) === "true";
  }
  return await secretOk(body);
}

const fileType = (name: string) => /\.pdf$/i.test(name) ? "pdf" : /\.(pptx?|ppsx?)$/i.test(name) ? "ppt" : /\.(docx?)$/i.test(name) ? "doc"
  : /\.(png|jpe?g|webp|gif|heic)$/i.test(name) ? "image" : /\.(mp4|mov|mkv)$/i.test(name) ? "video" : /\.(mp3|m4a|wav|ogg)$/i.test(name) ? "audio" : "doc";
const RANK: Record<string, number> = { pdf: 0, ppt: 1, doc: 2, image: 3, audio: 4, video: 5 };
const EXTRA_RE = /\n?\(\+\d+ ملفات أخرى في الكلاس روم\)\s*$/;
type Mat = { k: string; url: string; t: string };
const matsOf = (it: any): Mat[] => (Array.isArray(it.mats) ? it.mats : []).filter((m: any) => m && /^https?:\/\//.test(String(m.url || ""))).slice(0, 12)
  .map((x: any) => ({ k: String(x.k || "link"), url: String(x.url).slice(0, 600), t: String(x.title || "").slice(0, 120) }));

// يختار الملف الأساسي، والباقي يصيرون روابط إضافية
function pick(it: any) {
  const mats = matsOf(it);
  if (!mats.length) return { url: it.url || it.fallback || null, type: it.type || "link", links: null as any };
  let main = -1, best = 99;
  mats.forEach((m, i) => { if (m.k !== "file") return; const r = RANK[fileType(m.t)] ?? 6; if (r < best) { best = r; main = i; } });
  if (main < 0) main = 0;
  const m = mats[main];
  return { url: m.url, type: m.k === "file" ? fileType(m.t) : m.k === "video" ? "video" : "link", links: mats.filter((_, i) => i !== main) };
}

// ===== النصوص =====
const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => s.length > n ? s.slice(0, n).trimEnd() + "…" : s;
const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
function when(d: string) { // توقيت بغداد
  const x = new Date(new Date(d).getTime() + 3 * 3600e3), h = x.getUTCHours();
  return `${DAY_AR[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}/${x.getUTCFullYear()} - ${(h + 11) % 12 + 1}:${String(x.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`;
}
const dates = (r: any) => [r.published_at ? `🗓️ تاريخ النشر: ${when(r.published_at)}` : "", r.due_at ? `⏰ آخر موعد: ${when(r.due_at)}` : ""].filter(Boolean).join("\n");
const icon = (r: any) => /امتحان|اختبار|كوز|كويز|\bquiz\b|\bexam\b/i.test(r.title + " " + (r.body || "")) ? "📝" : r.mats.some((m: Mat) => m.k === "file") ? "📚" : "📢";
// درجات أو حضور بأسماء الطلاب: القناة عامة، فينذكر الإعلان ورابطه بس والملف ما ينرفع بيها
const PRIVATE_RE = /نتائج|نتيجة|درجات|الدرجة|(?:^|\s)(?:ال)?سعي(?:\s|$)|الحضور|الغياب|غيابات|اعتراض|\bgrades?\b|\bresults?\b|\bmarks?\b|attendance/i;
const isPrivate = (r: any) => PRIVATE_RE.test([r.title, ...r.mats.map((m: Mat) => m.t)].join(" "));

async function tgApi(method: string, payload: any) {
  const form = payload instanceof FormData;
  return await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", ...(form ? { body: payload } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }) })
    .then((r) => r.json()).catch(() => null) as any;
}
// قناة النشر = settings.feed_channel (قناة كروب A و B). مو settings.channel: هاي القناة الرسمية للقسم وما ننشر بيها
async function channelId() {
  const m = (await setting("feed_channel")).match(/(?:t\.me\/|^@)([A-Za-z]\w{3,})\/?$/);
  return m ? "@" + m[1] : "";
}

// ===== إشعار الطلاب: رسالة البوت + Push، ونحترم الكتم والمواد المتابَعة =====
type Sub = { name: string; teacher: string };
async function notifyStudents(rows: any[], names: Map<string, Sub>) {
  const [{ data: st }, { data: prefs }, { data: subs }, { data: push }, { data: links }] = await Promise.all([
    db.from("students").select("tg_id"), db.from("ann_prefs").select("tg_id, muted, subjects"), db.from("subscribers").select("tg_id"),
    db.from("push_subs").select("endpoint, p256dh, auth, tg_id"), db.from("tg_links").select("web_id, tg_id")]);
  const pm = new Map((prefs || []).map((p: any) => [String(p.tg_id), p])), bot = new Set((subs || []).map((x: any) => String(x.tg_id)));
  const real = new Map((links || []).map((l: any) => [String(l.web_id), l.tg_id])), sent = new Set<string>();
  const jobs: (() => Promise<unknown>)[] = [];
  for (const s of st || []) {
    const id = String(s.tg_id), p: any = pm.get(id);
    if (p?.muted) continue;
    const mine = p && Array.isArray(p.subjects) && p.subjects.length ? rows.filter((r) => p.subjects.includes(r.subject_id)) : rows;
    if (!mine.length) continue;
    const text = mine.length === 1
      ? `${icon(mine[0])} ${names.get(mine[0].subject_id)?.name || "إعلان"}${names.get(mine[0].subject_id)?.teacher ? "\n🧑‍🏫 " + names.get(mine[0].subject_id)!.teacher : ""}\n${mine[0].title}${mine[0].body ? "\n" + cut(mine[0].body, 300) : ""}\n${dates(mine[0])}`
      : `📢 جديد الكلاس روم (${mine.length})\n` + mine.slice(0, 8).map((r) => `• ${names.get(r.subject_id)?.name || ""}${names.get(r.subject_id)?.teacher ? ` (${names.get(r.subject_id)!.teacher})` : ""}: ${cut(r.title, 90)}`).join("\n") + (mine.length > 8 ? "\n…" : "");
    const chat = Number(id) < -1e13 ? real.get(id) : id; // حساب الموقع: نوصل للتلي المربوط بيه
    if (bot.has(id) && chat && !sent.has(String(chat))) { sent.add(String(chat)); jobs.push(() => tgApi("sendMessage", { chat_id: chat, text, reply_markup: KB, link_preview_options: { is_disabled: true } })); }
    if (VAPID_PRIVATE) for (const w of (push || []).filter((x: any) => String(x.tg_id) === id)) {
      const [t, ...rest] = text.split("\n");
      jobs.push(() => webpush.sendNotification({ endpoint: w.endpoint, keys: { p256dh: w.p256dh, auth: w.auth } }, JSON.stringify({ title: t.slice(0, 90), body: rest.join("\n").slice(0, 400), url: SITE }), { TTL: 6 * 3600 })
        .catch(async (e: any) => { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", w.endpoint); }));
    }
  }
  for (let i = 0; i < jobs.length; i += 20) { await Promise.all([...jobs.slice(i, i + 20).map((j) => j()), sleep(1000)]); } // حد التلي ~30 رسالة بالثانية
}

// ===== قناة التلي =====
const driveId = (u: string) => { try { const x = new URL(u); if (x.hostname !== "drive.google.com") return ""; return (x.pathname.match(/\/d\/([\w-]{20,})/) || [])[1] || x.searchParams.get("id") || ""; } catch { return ""; } };
const MAX = 48 * 1024 * 1024; // حد البوت 50MB
async function driveFile(id: string, oauth: string): Promise<Blob | string> {
  let err = "";
  for (const u of [`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`]) {
    const r = await fetch(u, { headers: { Authorization: "Bearer " + oauth } }).catch(() => null);
    if (!r) { err = "network"; continue; }
    if (!r.ok || /text\/html|application\/json/.test(r.headers.get("content-type") || "")) { err = "drive " + r.status; await r.body?.cancel(); continue; }
    if (Number(r.headers.get("content-length") || 0) > MAX) { await r.body?.cancel(); return "big"; }
    const b = await r.blob();
    return b.size > MAX ? "big" : b.size ? b : "empty";
  }
  return err;
}
// منشور أقدم من يوم (أو عليه عبارة label مثل «تجربة رفع»): تاريخه فوق قبل النص، وينزل بدون صوت
const isOld = (r: any) => !!r.label || !!r.published_at && Date.now() - new Date(r.published_at).getTime() > 24 * 3600e3;
function channelText(r: any, s?: Sub) {
  const old = isOld(r);
  const L = r.mats.map((m: Mat) => `${m.k === "file" ? "📎" : "🔗"} <a href="${esc(m.url)}">${esc(cut(m.t || (m.k === "file" ? "ملف" : m.url), 80))}</a>`);
  if (r.course_url) L.push(`🏫 <a href="${esc(r.course_url)}">فتح بالكلاس روم</a>`);
  return [old ? dates(r) + (r.label ? `\n🧪 <b>${esc(r.label)}</b>` : "") + "\n" : "", `${icon(r)} ${s ? "المادة: " : ""}<b>${esc(s?.name || "إعلان")}</b>`, s?.teacher ? `🧑‍🏫 الدكتور: <b>${esc(s.teacher)}</b>` : "", `\n<b>${esc(r.title)}</b>`, r.body ? "\n" + esc(cut(r.body, 2200)) : "", old ? "" : "\n" + dates(r), L.length ? "\n" + L.join("\n") : ""].filter((x) => x.trim()).join("\n");
}
const UNTITLED = /^(ال)?إعلان بلا عنوان$/;
// المنشورات القديمة محفوظة بدون اسم الملف: نجيبه من الدرايف حتى ينرفع باسمه وصيغته
async function fillNames(r: any, oauth: string) {
  let hit = false;
  for (const m of r.mats) {
    const id = m.k === "file" && !m.t ? driveId(m.url) : "";
    if (!id || !oauth) continue;
    const j: any = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name&supportsAllDrives=true`, { headers: { Authorization: "Bearer " + oauth } }).then((x) => x.ok ? x.json() : null).catch(() => null);
    if (j?.name) { m.t = String(j.name).slice(0, 120); hit = true; }
  }
  const f = r.mats.find((m: Mat) => m.k === "file" && m.t);
  if (f && UNTITLED.test(r.title)) r.title = f.t.replace(/\.\w{2,5}$/, "");
  return hit;
}
async function publishChannel(oauth: string, names: Map<string, Sub>, until: number) {
  const ch = await channelId(); if (!ch) return;
  const { data: open } = await db.from("classroom_feed").select("*").is("done_at", null).order("published_at").limit(15);
  for (const r of open || []) {
    if (Date.now() > until) return; // الباقي بالمزامنة الجاية
    const save = (x: any) => db.from("classroom_feed").update(x).eq("external_id", r.external_id);
    const fail = async (e: string) => { console.error("csync channel", r.external_id, e); await save({ err: cut(e, 300), tries: r.tries + 1, ...(r.tries + 1 >= 5 && r.tg_msg ? { done_at: new Date().toISOString() } : {}) }); };
    if (!r.tg_msg) {
      if (await fillNames(r, oauth)) await save({ title: r.title, mats: r.mats });
      const m = await tgApi("sendMessage", { chat_id: ch, text: channelText(r, names.get(r.subject_id)), parse_mode: "HTML", disable_notification: isOld(r), reply_markup: KB, link_preview_options: { is_disabled: true } });
      if (!m?.ok) { await fail("message: " + (m?.description || "no response")); if (m?.error_code === 400 && !/chat not found|rights|member/i.test(m.description || "")) continue; return; }
      r.tg_msg = m.result.message_id; r.tries = 0; await save({ tg_msg: r.tg_msg, err: null, tries: 0 }); // محاولات ما قبل صلاحية القناة ما تنحسب على الملفات
    }
    const files = isPrivate(r) ? [] : r.mats.filter((m: Mat) => m.k === "file" && driveId(m.url));
    if (files.length && !oauth) { await save({ err: "no oauth: links only", done_at: new Date().toISOString() }); continue; }
    let stop = false; const skipped: string[] = [];
    for (let i = r.files_sent; i < files.length; i++) {
      if (Date.now() > until) return;
      const b = await driveFile(driveId(files[i].url), oauth);
      if (typeof b === "string") {
        if (b !== "big" && b !== "empty" && r.tries < 3) { await fail(`${b}: ${files[i].t}`); stop = true; break; }
        skipped.push(`${b}: ${files[i].t}`); // الرابط موجود بالرسالة، فنكمّل بدون الملف
      } else {
        const fd = new FormData();
        fd.append("chat_id", ch); fd.append("document", b, files[i].t || "file"); const sb = names.get(r.subject_id); fd.append("caption", [r.label ? "🧪 " + r.label : "", sb ? "📚 " + sb.name : "", sb?.teacher ? "🧑‍🏫 " + sb.teacher : ""].filter(Boolean).join("\n")); fd.append("disable_notification", "true");
        fd.append("reply_parameters", JSON.stringify({ message_id: r.tg_msg, allow_sending_without_reply: true }));
        const d = await tgApi("sendDocument", fd);
        if (!d?.ok) { await fail("document: " + (d?.description || "no response")); stop = true; break; }
      }
      await save({ files_sent: i + 1 });
    }
    if (!stop) await save({ done_at: new Date().toISOString(), err: skipped.length ? cut(skipped.join(" | "), 300) : null });
    await sleep(1200);
  }
}

Deno.serve(async (req) => {
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body.action === "channel_check") { // فحص بس: البوت مشرف بالقناة؟ (ما ينشر شي)
    if (!(await secretOk(body))) return json({ error: "unauthorized" }, 401);
    const ch = await channelId(), me = await tgApi("getMe", {}), c = await tgApi("getChat", { chat_id: ch }), m = await tgApi("getChatMember", { chat_id: ch, user_id: me?.result?.id });
    return json({ bot: me?.result?.username, channel: ch, title: c?.result?.title, type: c?.result?.type, chat_error: c?.description, status: m?.result?.status, can_post: m?.result?.can_post_messages, member_error: m?.description });
  }
  if (body.action !== "classroom_sync") return json({ error: "unknown action" }, 400);
  if (!(await syncAuthorized(body))) return json({ error: "unauthorized" }, 401);
  const started = Date.now();

  for (const c of body.courses || []) {
    await db.from("classroom_courses").upsert({ id: c.id, name: c.name, updated_at: new Date().toISOString() }, { onConflict: "id", ignoreDuplicates: false });
  }
  const { data: map } = await db.from("classroom_courses").select("id, subject_id");
  const m = Object.fromEntries((map || []).map((r: any) => [r.id, r.subject_id]));
  const items = (body.items || []).filter((i: any) => i && i.external_id), dls = (body.deadlines || []).filter((i: any) => i && i.external_id);
  const ids = [...new Set([...items, ...dls].map((i: any) => String(i.external_id)))];
  const old = new Map<string, any>(), known = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const q = await Promise.all([db.from("posts").select("id, external_id, url, note, links, source").in("external_id", part), db.from("classroom_feed").select("external_id").in("external_id", part),
      db.from("announcements").select("external_id").in("external_id", part), db.from("exams").select("external_id").in("external_id", part)]);
    const bad = q.find((x) => x.error); if (bad) return json({ error: "read: " + bad.error!.message }, 500); // بدون القراءة نكرر النشر، فنوكف
    (q[0].data || []).forEach((p: any) => old.set(p.external_id, p));
    q.slice(1).forEach((x) => (x.data || []).forEach((r: any) => known.add(r.external_id)));
  }

  let added = 0, fixed = 0;
  const fresh: any[] = [];
  const feedRow = (it: any, title: string, body_: string | null) => {
    const mats = matsOf(it), f = mats.find((x) => x.k === "file");
    if (!title || UNTITLED.test(title)) title = f?.t.replace(/\.\w{2,5}$/, "") || "إعلان من الدكتور";
    if (!mats.length && it.url && !/^https:\/\/classroom\.google\.com\//.test(it.url)) mats.push({ k: /drive\.google\.com\/file/.test(it.url) ? "file" : "link", url: String(it.url).slice(0, 600), t: "" });
    const cu = [it.fallback, it.link, it.url].find((u) => /^https:\/\/classroom\.google\.com\//.test(String(u || "")));
    return { external_id: String(it.external_id), course_id: it.course_id, subject_id: m[it.course_id] ?? null, title: cut(title, 200), body: body_, published_at: it.created_at || new Date().toISOString(), due_at: null as any, course_url: cu || null, mats };
  };
  for (const it of items) {
    const sel = pick(it), title = String(it.title || "").trim();
    const note = String(it.note || "").replace(EXTRA_RE, "").trim() || null;
    const cur: any = old.get(it.external_id);
    if (!cur) {
      if (known.has(String(it.external_id))) continue; // انشاف قبل (أو المالك حذفه): ما يرجع
      const { error } = await db.from("posts").insert({
        external_id: it.external_id, course_id: it.course_id, subject_id: m[it.course_id] ?? null,
        section: "doctor", title: it.title, note, url: sel.url, type: sel.type || "link", links: sel.links,
        source: "classroom", created_at: it.created_at,
      });
      if (error) { console.error("csync post", it.external_id, error.message); continue; }
      added++; fresh.push(feedRow(it, title, note));
      continue;
    }
    // منشور قديم انضاف قبل هالتحديث: نصلّحه مرة وحدة، بشرط محد غيّر رابطه يدوياً
    if (cur.source === "classroom" && cur.links == null && sel.links) {
      const urls = new Set([...(it.mats || []).map((x: any) => x.url), it.fallback].filter(Boolean));
      if (urls.has(cur.url)) {
        await db.from("posts").update({ url: sel.url, type: sel.type, links: sel.links, note: String(cur.note || "").replace(EXTRA_RE, "").trim() || null }).eq("id", cur.id);
        fixed++;
      }
    }
  }
  for (const it of dls) {
    const isNew = !known.has(String(it.external_id));
    const { error } = await db.from("exams").upsert({
      external_id: it.external_id, course_id: it.course_id, subject_id: m[it.course_id] ?? null,
      title: it.title, exam_at: it.due_at, kind: "homework", source: "classroom", url: it.url, note: it.note ?? null, status: "approved",
      ...(Array.isArray(it.mats) ? { files: matsOf(it).slice(0, 8) } : {}),
    }, { onConflict: "external_id" });
    if (error) { console.error("csync exam", it.external_id, error.message); continue; }
    if (!isNew || !(new Date(it.due_at).getTime() > Date.now())) continue;
    // نفس الواجب انسحب كمنشور: نضيف موعده للمنشور بدل ما نكرره
    const same = fresh.find((f) => f.external_id === String(it.external_id) || (f.course_id === it.course_id && f.title === String(it.title || "").trim()));
    if (same) same.due_at = it.due_at;
    else if (!old.has(String(it.external_id))) fresh.push({ ...feedRow({ ...it, url: null, link: it.url }, String(it.title || "").trim(), String(it.note || "").trim() || null), due_at: it.due_at });
  }

  // إعلان للمادة بالتطبيق + طابور القناة. الصف غير المربوط بمادة ما ينشر، ومنشور أقدم من يومين (صف انربط جديد) ينحفظ بالملفات بس
  const show: any[] = [];
  const { data: subs } = await db.from("subjects").select("id, name, teacher");
  const names = new Map<string, Sub>((subs || []).map((s: any) => [s.id, { name: String(s.name || ""), teacher: String(s.teacher || "").trim() }]));
  for (const f of fresh) {
    const live = !!f.subject_id && Date.now() - new Date(f.published_at).getTime() < 48 * 3600e3;
    const { course_id: _c, ...row } = f;
    const { data: claimed, error } = await db.from("classroom_feed").upsert({ ...row, done_at: live ? null : new Date().toISOString() }, { onConflict: "external_id", ignoreDuplicates: true }).select("external_id");
    if (error) { console.error("csync feed", f.external_id, error.message); continue; }
    if (!live || !claimed?.length) continue;
    const files = [...f.mats.map((x: Mat) => ({ k: x.k === "file" ? "file" : "link", url: x.url, t: x.t || null })), ...(f.course_url ? [{ k: "link", url: f.course_url, t: "فتح بالكلاس روم" }] : [])];
    const { data: a, error: ae } = await db.from("announcements").insert({
      external_id: f.external_id, source: "classroom", subject_id: f.subject_id, title: f.title, body: [f.body ? cut(f.body, 7500) : "", [names.get(f.subject_id)?.teacher ? "🧑‍🏫 الدكتور: " + names.get(f.subject_id)!.teacher : "", dates(f)].filter(Boolean).join("\n")].filter(Boolean).join("\n\n"),
      files: files.length ? files : null, created_by: "classroom", status: "approved", created_at: f.published_at,
    }).select("id").single();
    if (ae) console.error("csync ann", f.external_id, ae.message);
    else { await db.from("ann_meta").upsert({ ann_id: a.id, notify: true, notified_at: new Date().toISOString() }); await db.from("classroom_feed").update({ ann_id: a.id }).eq("external_id", f.external_id); }
    show.push(f);
  }

  bg((async () => {
    if (show.length) await notifyStudents(show, names).catch((e) => console.error("csync notify", e)); // قبل الملفات: رفع ملف كبير ما يأخر الإشعار
    await publishChannel(String(body.oauth || ""), names, started + 90e3);
  })());
  return json({ ok: true, added, fixed, announcements: show.length, deadlines: dls.length });
});
