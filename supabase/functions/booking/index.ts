// Supabase Edge Function: booking — حجز وجبات الدراسة الصباحية (A/B/C/D • 38 مقعد لكل وجبة • لا تغيير بعد الحجز • إرسال القائمة تلقائياً للمالك عند امتلاء كل وجبة)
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

const BATCHES: Record<string, { code: string; name: string; ar: string; time: string; room: string; cap: number; groups: string[] }> = {
  A: { code: "A", name: "Al-Khwarizmi", ar: "الخوارزمي", time: "10:30–10:45", room: "قاعة 5", cap: 38, groups: ["A", "B", "C"] },
  B: { code: "B", name: "Turing", ar: "آلان تورنغ", time: "10:50–11:05", room: "قاعة 5", cap: 38, groups: ["A", "B", "C"] },
  C: { code: "C", name: "von Neumann", ar: "جون فون نيومان", time: "12:30–12:45", room: "قاعة 4", cap: 38, groups: ["D", "E", "F"] },
  D: { code: "D", name: "Ada Lovelace", ar: "آدا لوفلَيس", time: "12:50–1:05", room: "قاعة 4", cap: 38, groups: ["D", "E", "F"] },
};

function allowedBatchesFor(grp: string | null | undefined): string[] {
  const g = String(grp || "").trim().toUpperCase();
  if (g === "A" || g === "B" || g === "C") return ["A", "B"];
  if (g === "D" || g === "E" || g === "F") return ["C", "D"];
  return [];
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
async function verifyTelegram(initData: string) {
  if (!initData || !BOT_TOKEN) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get("hash");
  p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const hex = [...new Uint8Array(await hmac(await hmac(enc.encode("WebAppData"), BOT_TOKEN), dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash || Date.now() / 1000 - Number(p.get("auth_date") || 0) > 7 * 86400) return null;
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
    return { id: Number(d.id), username: d.u || null, first_name: d.f || null };
  } catch { return null; }
}

const tgApi = (m: string, b: any) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(b),
  }).then((r) => r.json()).catch(() => null);

async function sendChunked(chatId: number | string, text: string) {
  const MAX = 3800;
  if (text.length <= MAX) {
    await tgApi("sendMessage", { chat_id: chatId, text });
    return;
  }
  const lines = text.split("\n");
  let buf = "";
  for (const ln of lines) {
    if ((buf + "\n" + ln).length > MAX) {
      await tgApi("sendMessage", { chat_id: chatId, text: buf });
      buf = ln;
    } else {
      buf = buf ? buf + "\n" + ln : ln;
    }
  }
  if (buf) await tgApi("sendMessage", { chat_id: chatId, text: buf });
}

async function sendBatchRosterToOwners(batchCode: string, reason: string) {
  const b = BATCHES[batchCode];
  if (!b) return 0;
  const { data: rows } = await db
    .from("batch_bookings")
    .select("full_name, username, grp, created_at")
    .eq("batch", batchCode)
    .order("created_at", { ascending: true });
  const list = rows || [];
  const header = `${reason}\n🔹 الوجبة ${b.code} — ${b.name} (${b.ar})\n⏰ ${b.time} • 📍 ${b.room}\n👥 العدد: ${list.length} / ${b.cap}\n━━━━━━━━━━━━━━━\n`;
  const body = list.length
    ? list.map((r: any, i: number) => `${i + 1}. ${r.full_name}${r.grp ? ` (كروب ${r.grp})` : ""}${r.username ? ` — @${r.username}` : ""}`).join("\n")
    : "لا يوجد طلاب مسجلين بعد.";
  const { data: owners } = await db.from("admins").select("tg_id").eq("role", "owner").not("tg_id", "is", null);
  let sent = 0;
  for (const o of owners || []) {
    await sendChunked(o.tg_id, header + body);
    sent++;
  }
  return sent;
}

async function getCounts() {
  const { data } = await db.from("batch_bookings").select("batch");
  const counts: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
  for (const r of data || []) {
    if (counts[r.batch] != null) counts[r.batch]++;
  }
  return counts;
}

async function isOwner(uid: number) {
  const { data } = await db.from("admins").select("role").eq("tg_id", uid).maybeSingle();
  return data?.role === "owner";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  const uid = user ? Number(user.id) : null;
  const A = String(body.action || "status");
  const P = body.payload || {};

  if (A === "status") {
    const counts = await getCounts();
    let mine: string | null = null;
    let owner = false;
    let grp: string | null = null;
    let allowed: string[] = [];
    if (uid != null) {
      const [{ data: m }, { data: st }, ow] = await Promise.all([
        db.from("batch_bookings").select("batch").eq("tg_id", uid).maybeSingle(),
        db.from("students").select("grp").eq("tg_id", uid).maybeSingle(),
        isOwner(uid),
      ]);
      mine = m?.batch || null;
      grp = st?.grp ? String(st.grp).trim().toUpperCase() : null;
      allowed = allowedBatchesFor(grp);
      owner = ow;
    }
    return json({ ok: true, counts, mine, owner, grp, allowed, cap: 38 });
  }

  if (!uid) return json({ error: "سجّل دخولك أولاً حتى تحجز مقعدك" }, 401);

  if (A === "book") {
    const batch = String(P.batch || "").toUpperCase();
    if (!BATCHES[batch]) return json({ error: "الوجبة غير صحيحة" }, 400);

    const { data: st } = await db.from("students").select("full_name, first_name, username, grp").eq("tg_id", uid).maybeSingle();
    const fullName = (st?.full_name || st?.first_name || user?.first_name || "طالب").trim();
    const username = st?.username || user?.username || "";
    const grp = st?.grp ? String(st.grp).trim().toUpperCase() : "";
    const allowed = allowedBatchesFor(grp);

    if (!allowed.length) {
      return json({
        error: "حدّد كروبك (A–F) أولاً من التطبيق حتى تگدر تحجز وجبتك.",
        grp: null,
        allowed: [],
        counts: await getCounts(),
      }, 403);
    }
    if (!allowed.includes(batch)) {
      return json({
        error: `كروبك (${grp}) مسموح له بالحجز في الوجبتين ${allowed.join(" و ")} فقط.`,
        grp,
        allowed,
        counts: await getCounts(),
      }, 403);
    }

    const { data: res, error } = await db.rpc("book_morning_batch", {
      p_tg_id: uid,
      p_batch: batch,
      p_full_name: fullName,
      p_username: username,
      p_grp: grp,
    });
    if (error) return json({ error: "تعذّر الحجز، جرّب مرة ثانية" }, 500);

    const status = res?.status;
    if (status === "already_booked") {
      const ex = BATCHES[res.batch];
      return json({
        error: `حجزك مثبّت مسبقاً بالوجبة ${res.batch} (${ex?.ar || ""}) ولا يمكن تغييره.`,
        mine: res.batch,
        counts: await getCounts(),
      }, 409);
    }
    if (status === "full") {
      return json({
        error: `انتهت المقاعد بالوجبة ${batch} (38/38) — اختار وجبة ثانية متاحة.`,
        counts: await getCounts(),
      }, 409);
    }

    // إذا اكتملت الوجبة (38/38) — نرسل القائمة الكاملة فوراً للمالك على تيليكرام!
    if (res?.just_filled) {
      await sendBatchRosterToOwners(batch, "🎉 اكتمل حجز الوجبة بالكامل (38/38) — قائمة الأسماء:");
    }

    return json({
      ok: true,
      mine: batch,
      count: res?.count,
      just_filled: !!res?.just_filled,
      counts: await getCounts(),
    });
  }

  if (A === "list") {
    if (!(await isOwner(uid))) return json({ error: "للمالك فقط" }, 403);
    const { data: rows } = await db
      .from("batch_bookings")
      .select("batch, full_name, username, grp, created_at")
      .order("created_at", { ascending: true });
    const byBatch: Record<string, any[]> = { A: [], B: [], C: [], D: [] };
    for (const r of rows || []) {
      if (byBatch[r.batch]) byBatch[r.batch].push(r);
    }
    return json({ ok: true, byBatch, counts: { A: byBatch.A.length, B: byBatch.B.length, C: byBatch.C.length, D: byBatch.D.length } });
  }

  if (A === "send_list") {
    if (!(await isOwner(uid))) return json({ error: "للمالك فقط" }, 403);
    const target = P.batch && BATCHES[String(P.batch).toUpperCase()] ? [String(P.batch).toUpperCase()] : ["A", "B", "C", "D"];
    let totalSent = 0;
    for (const bc of target) {
      totalSent += await sendBatchRosterToOwners(bc, "📋 قائمة أسماء الوجبة (حسب طلبك):");
    }
    return json({ ok: true, sent: totalSent });
  }

  return json({ error: "unknown action" }, 400);
});
