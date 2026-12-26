// Supabase Edge Function: edu — يطابق أسماء الطلاب ويا ملف الايميلات الجامعية ويدز لكل طالب ايميله ورمزه بالخاص عن طريق البوت
import { createClient } from "npm:@supabase/supabase-js@2";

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
    return { id: d.id };
  } catch { return null; }
}

async function tgApi(method: string, payload: any) {
  return fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then((r) => r.json()).catch(() => null);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function norm(s: string): string[] {
  s = String(s || "").replace(/[ً-ْـ]/g, "");
  for (const [a, b] of [["أ","ا"],["إ","ا"],["آ","ا"],["ة","ه"],["ى","ي"],["ئ","ي"],["ؤ","و"],["گ","ك"],["ظ","ض"]]) s = s.split(a).join(b);
  s = s.replace(/[^ء-ي\s]/g, " ");
  s = s.replace(/(^|\s)عبد\s+/g, "$1عبد").replace(/(^|\s)ابو\s+/g, "$1ابو").replace(/(^|\s)(نور|ذو)\s+ال/g, "$1$2ال");
  return s.split(/\s+/).filter(Boolean);
}
function candidates(w: string[], X: string[][]) {
  const n = w.length; if (n < 3) return [];
  const out: number[] = [];
  X.forEach((x, i) => { if (x.length >= n && x.slice(0, n - 1).join(" ") === w.slice(0, n - 1).join(" ") && x[n - 1].startsWith(w[n - 1])) out.push(i); });
  return out;
}

const AMB: Record<string, string> = { "I": "I = حرف آي كبير", "l": "l = حرف إل صغير", "1": "1 = رقم واحد", "O": "O = حرف أو كبير", "0": "0 = رقم صفر" };
function eduMsg(a: any, again = false) {
  const amb = [...new Set([...String(a.password)].filter((c) => AMB[c]))].map((c) => "• " + AMB[c]);
  const text = `${again ? "🔁 نسخة جديدة من ايميلك الجامعي، هسه تگدر تنسخ الايميل والرمز من الأزرار جوه\n\n" : ""}🎓 ايميلك الجامعي الرسمي\n\n👤 ${a.name_ar}\n📧 الايميل:\n<code>${a.email}</code>\n🔑 الرمز:\n<code>${a.password}</code>\n${amb.length ? `\n⚠️ انتبه للحروف المتشابهة بالرمز:\n${amb.join("\n")}\n` : ""}\nاستعمل أزرار النسخ جوه حتى ما تغلط بحرف. لا تنطيهم لأحد، وغيّر الرمز بعد أول دخول.`;
  const reply_markup = { inline_keyboard: [[{ text: "📋 نسخ الايميل", copy_text: { text: a.email } }], [{ text: "📋 نسخ الرمز", copy_text: { text: a.password } }]] };
  return { text, parse_mode: "HTML", protect_content: true, reply_markup };
}

async function resendAll() {
  const { data } = await db.from("edu_accounts").select("id, name_ar, email, password, tg_id").not("tg_id", "is", null);
  let sent = 0; const failed: string[] = [];
  for (const a of data || []) {
    const r: any = await tgApi("sendMessage", { chat_id: a.tg_id, ...eduMsg(a, true) });
    if (r?.ok) { sent++; await db.from("edu_accounts").update({ msg_id: r.result.message_id }).eq("id", a.id); }
    else failed.push(`${a.name_ar}: ${r?.description || "ما وصل"}`);
    await sleep(60);
  }
  return { sent, failed };
}

async function sendAll(dry: boolean, allow: string[] = [], quiet = false) {
  const { data: acc } = await db.from("edu_accounts").select("id, name_ar, email, password, tg_id");
  const { data: st } = await db.from("students").select("tg_id, full_name, grp").not("full_name", "is", null).gt("tg_id", 0);
  const A = acc || [], X = A.map((a: any) => norm(a.name_ar));
  const linked = new Set(A.filter((a: any) => a.tg_id).map((a: any) => String(a.tg_id)));
  const hits: Record<number, any[]> = {}; const none: string[] = [];
  for (const s of st || []) {
    if (linked.has(String(s.tg_id))) continue;
    const c = candidates(norm(s.full_name), X);
    if (c.length === 1) (hits[c[0]] ||= []).push(s); else none.push(s.full_name + (c.length ? " (يطابق أكثر من واحد)" : ""));
  }
  const dup: string[] = []; let sent = 0, willSend = 0; const failed: string[] = []; const got: string[] = []; const gotG: { g: string; t: string }[] = [];
  for (const [i, ss] of Object.entries(hits)) {
    const a: any = A[+i];
    if (a.tg_id) { dup.push(`${ss.map((s: any) => s.full_name).join("، ")} ← ${a.name_ar} (محجوز لحساب ثاني)`); continue; }
    if (ss.length > 1 && allow.includes(a.email)) {
      willSend += ss.length; if (dry) continue;
      let any = false;
      for (const s1 of ss) {
        const r: any = await tgApi("sendMessage", { chat_id: s1.tg_id, ...eduMsg(a) });
        if (r?.ok) { sent++; any = true; } else failed.push(`${s1.full_name}: ${r?.description || "ما وصل"}`);
        await sleep(60);
      }
      if (any) await db.from("edu_accounts").update({ tg_id: ss[0].tg_id, claimed_at: new Date().toISOString() }).eq("id", a.id).is("tg_id", null);
      continue;
    }
    if (ss.length > 1) { dup.push(`${ss.length} حسابات باسم «${ss[0].full_name}» ← ${a.name_ar}`); continue; }
    willSend++;
    if (dry) continue;
    const r: any = await tgApi("sendMessage", { chat_id: ss[0].tg_id, ...eduMsg(a) });
    if (r?.ok) { sent++; got.push(`${a.name_ar} ← حسابه بالتطبيق: ${ss[0].full_name}`); gotG.push({ g: ss[0].grp || "", t: `${a.name_ar} ← حسابه بالتطبيق: ${ss[0].full_name}` }); await db.from("edu_accounts").update({ tg_id: ss[0].tg_id, claimed_at: new Date().toISOString(), msg_id: r.result.message_id }).eq("id", a.id).is("tg_id", null); }
    else failed.push(`${ss[0].full_name}: ${r?.description || "ما وصل"}`);
    await sleep(60);
  }
  const rep = { dry, willSend, sent, failed, dup, none, total: A.length, linked: linked.size + sent };
  if (!dry && quiet) {
    if (sent) for (const o of await owners()) await tgApi("sendMessage", { chat_id: o, text: `🎓 وصل ايميل جامعي تلقائياً لـ ${sent}:\n${got.join("\n")}\n\nوانرسله سؤال التأكيد.`.slice(0, 4000), disable_notification: true });
    if (sent) { const own = (await owners()).map(String); for (const r of await repsAll()) { const mine = gotG.filter((x) => SECG[x.g] === r.section); if (mine.length && !own.includes(String(r.tg_id))) await tgApi("sendMessage", { chat_id: r.tg_id, text: `🎓 وصل ايميل جامعي تلقائياً لـ ${mine.length} من شعبتك:\n${mine.map((x) => x.t).join("\n")}`.slice(0, 4000), disable_notification: true }); } }
    return rep;
  }
  if (!dry && (sent || failed.length || dup.length)) {
    const lines = [`🎓 الايميلات الجامعية`, `وصل لـ ${sent} طالب${failed.length ? `، وما وصل لـ ${failed.length}` : ""}. صار المجموع ${rep.linked} من ${A.length}.`];
    if (failed.length) lines.push("", "❌ ما وصل (غالباً مسكّر البوت):", ...failed.slice(0, 30));
    if (dup.length) lines.push("", "⚠️ ما انرسل لأن الاسم مكرر:", ...dup.slice(0, 30));
    if (none.length) lines.push("", `❓ أسماء بالتطبيق ما لگيتها بالملف (${none.length}):`, ...none.slice(0, 40));
    for (const o of await owners()) await tgApi("sendMessage", { chat_id: o, text: lines.join("\n").slice(0, 4000), disable_notification: true });
  }
  return rep;
}

const APP_URL = "https://ai-babylon.github.io/albawsala/";
const ANS: Record<string, string> = { yes: "✅ نعم، اسمي صحيح وسجلت دخول", notyet: "⏳ اسمي صحيح، بس بعد ما سجلت دخول", wrong: "❌ هذا مو اسمي" };
const SECG: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3 };
async function repsAll() { return ((await db.from("admins").select("tg_id, section").eq("role", "rep").not("tg_id", "is", null)).data || []) as any[]; }
async function repsFor(grp?: string | null) { const sec = SECG[String(grp || "")]; if (!sec) return []; return (await repsAll()).filter((r) => r.section === sec).map((r) => r.tg_id); }
async function owners() { return ((await db.from("admins").select("tg_id").eq("role", "owner").not("tg_id", "is", null)).data || []).map((o: any) => o.tg_id); }

const Q_KB = { inline_keyboard: Object.entries(ANS).map(([k, t]) => [{ text: t, callback_data: "edu:" + k }]) };
const qText = (name: string, k?: string) => `📋 تأكيد سريع بخصوص الايميل الجامعي\n\nهل اسمك الكامل هو:\n«${name}» ؟\n\nوهل وصلك الايميل وگدرت تسجل دخول بيه؟\n\n${k ? `🗳️ صوّتت ✔️\nجوابك: ${ANS[k]}\n\nإذا تريد تغيّره، اضغط زر ثاني 👇` : "اختار من الأزرار 👇"}`;

async function askAll(reask = false) {
  let qq = db.from("edu_accounts").select("id, name_ar, tg_id").not("tg_id", "is", null);
  qq = reask ? qq.is("answer", null).is("q_msg_id", null) : qq.is("q_sent_at", null);
  const { data } = await qq;
  let sent = 0; const failed: string[] = [];
  for (const a of data || []) {
    const r: any = await tgApi("sendMessage", { chat_id: a.tg_id, text: qText(a.name_ar), reply_markup: Q_KB });
    if (r?.ok) { sent++; await db.from("edu_accounts").update({ q_sent_at: new Date().toISOString(), q_msg_id: r.result.message_id }).eq("id", a.id); }
    else failed.push(`${a.name_ar}: ${r?.description || "ما وصل"}`);
    await sleep(60);
  }
  return { sent, failed };
}

function triple(n: string) {
  const w = String(n || "").trim().split(/\s+/); const out: string[] = [];
  for (let i = 0; i < w.length && out.length < 3; i++) {
    let x = w[i];
    if (/^(عبد|ابو|أبو)$/.test(x) && w[i + 1]) x += " " + w[++i];
    else if (/^(نور|ذو)$/.test(x) && w[i + 1] && /^ال/.test(w[i + 1])) x += " " + w[++i];
    out.push(x);
  }
  return out.join(" ");
}

async function answer(user: any, k: string, clickedMsg?: number) {
  if (!ANS[k]) return { error: "جواب غلط" };
  const { data: a } = await db.from("edu_accounts").select("id, name_ar, answer, q_msg_id").eq("tg_id", user.id).maybeSingle();
  if (!a) return { error: "ما لگينا ايميل مربوط بحسابك" };
  await db.from("edu_accounts").update({ answer: k, answered_at: new Date().toISOString() }).eq("id", a.id);
  let shown = false;
  if (clickedMsg && clickedMsg !== a.q_msg_id) { await db.from("edu_accounts").update({ q_msg_id: clickedMsg }).eq("id", a.id); a.q_msg_id = clickedMsg; }
  if (a.q_msg_id) { const e: any = await tgApi("editMessageText", { chat_id: user.id, message_id: a.q_msg_id, text: qText(a.name_ar, k), reply_markup: Q_KB }); shown = !!e?.ok || /not modified/.test(e?.description || ""); }
  if (!shown) await tgApi("sendMessage", { chat_id: user.id, text: `🗳️ انسجل تصويتك ✔️\nجوابك: ${ANS[k]}\n\nإذا تريد تغيّره، اضغط زر ثاني من رسالة السؤال.` });
  if (a.answer && a.answer !== k) await tgApi("sendMessage", { chat_id: user.id, text: `🔄 تم تحويل اختيارك\nمن: ${ANS[a.answer]}\nإلى: ${ANS[k]}` });
  const { data: st } = await db.from("students").select("full_name, grp, username").eq("tg_id", user.id).maybeSingle();
  const who = `${a.name_ar}${st?.grp ? " — كروب " + st.grp : ""}${st?.username ? " (@" + st.username + ")" : ""}`;
  const head = k === "yes" ? "✅ تأكيد ايميل" : k === "wrong" ? "🚨 مو اسمه! ايميل وصل لحساب غلط" : "⏳ ما سجل دخول بعد";
  const txt = `${head}\n${who}\nجوابه: ${ANS[k]}${a.answer && a.answer !== k ? `\n(غيّر جوابه من: ${ANS[a.answer]})` : ""}`;
  const to = new Set([...(await owners()), ...(await repsFor(st?.grp))].map(String));
  for (const o of to) await tgApi("sendMessage", { chat_id: o, text: txt, disable_notification: k === "yes" });
  return { ok: true, label: ANS[k], ...dataOf(a, st) };
}
function dataOf(a: any, st: any) {
  const pre = (w: string[], f: string[]) => w.length >= 3 && w.every((x, i) => f[i] === x);
  const split = (n: string) => norm(n).flatMap((x) => /^(عبد|ابو)./.test(x) ? [x.slice(0, 3), x.slice(3)] : [x]);
  const nameOk = pre(norm(st?.full_name || ""), norm(a.name_ar)) || pre(split(st?.full_name || ""), split(a.name_ar));
  return { file: a.name_ar, app: st?.full_name || "", grp: st?.grp || "", suggest: triple(a.name_ar), nameOk };
}
async function myData(user: any) {
  const { data: a } = await db.from("edu_accounts").select("id, name_ar, answer").eq("tg_id", user.id).maybeSingle();
  if (!a) return { error: "ما لگينا ايميل مربوط بحسابك" };
  const { data: st } = await db.from("students").select("full_name, grp, username").eq("tg_id", user.id).maybeSingle();
  return { ok: true, label: a.answer ? ANS[a.answer] : "", ...dataOf(a, st) };
}

async function report() {
  const { data } = await db.from("edu_accounts").select("name_ar, study, email, tg_id, answer, answered_at").not("tg_id", "is", null).order("study").order("name_ar");
  const ids = (data || []).map((a: any) => a.tg_id);
  const { data: st } = await db.from("students").select("tg_id, grp").in("tg_id", ids.length ? ids : [0]);
  const G = new Map((st || []).map((x: any) => [String(x.tg_id), x.grp || ""]));
  const t = (v: string | null) => v ? new Date(v).toLocaleString("en-GB", { timeZone: "Asia/Baghdad" }) : "";
  const q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const ST: Record<string, string> = { yes: "✅ سجّل دخول", notyet: "⏳ ما سجّل بعد", wrong: "❌ مو اسمه" };
  const all = (data || []).map((a: any) => ({ a, g: G.get(String(a.tg_id)) || "" }));
  const csv = (list: any[]) => "﻿" + [["#", "الاسم", "الدراسة", "الكروب", "الايميل", "الحالة", "وقت الجواب"],
    ...list.map((o, i) => [String(i + 1), o.a.name_ar, o.a.study || "", o.g, o.a.email, o.a.answer ? ST[o.a.answer] : "❔ ما جاوب", t(o.a.answered_at)])].map((r) => r.map(q).join(",")).join("\r\n");
  const doc = async (chat: any, list: any[], fname: string, cap: string) => {
    const fd = new FormData();
    fd.append("chat_id", String(chat)); fd.append("caption", cap.slice(0, 1000)); fd.append("disable_notification", "true");
    fd.append("document", new Blob([csv(list)], { type: "text/csv" }), fname);
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((r) => r.json()).catch(() => null);
    return !!r?.ok;
  };
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Baghdad" });
  const sendSet = async (chat: any, list: any[], tag: string, label: string) => {
    const yes = list.filter((o) => o.a.answer === "yes");
    const rest = list.filter((o) => o.a.answer !== "yes").sort((x, y) => (x.a.answer ? 1 : 0) - (y.a.answer ? 1 : 0));
    const none = rest.filter((o) => !o.a.answer), notyet = rest.filter((o) => o.a.answer === "notyet"), wrong = rest.filter((o) => o.a.answer === "wrong");
    let ok = 0;
    if (await doc(chat, list, `ايميلات-الكل${tag}-${day}.csv`, `📄 تقرير الايميلات الجامعية${label}\nاستلموا: ${list.length}\n✅ سجلوا دخول: ${yes.length}\n⏳ ما سجلوا بعد: ${notyet.length}\n❌ مو اسمهم: ${wrong.length}\n❔ ما جاوبوا: ${none.length}`)) ok++;
    if (await doc(chat, yes, `سجلوا-دخول${tag}-${day}.csv`, `✅ اللي سجلوا دخول${label}: ${yes.length}`)) ok++;
    const names = none.map((o) => `• ${o.a.name_ar}${o.g ? " (" + o.g + ")" : ""}`).join("\n");
    if (await doc(chat, rest, `ما-سجلوا-او-ما-جاوبوا${tag}-${day}.csv`, `⚠️ اللي ما سجلوا أو ما جاوبوا${label}: ${rest.length}\n⏳ ما سجلوا بعد: ${notyet.length}\n❌ مو اسمهم: ${wrong.length}\n❔ ما جاوبوا: ${none.length}${none.length ? "\n\nاللي ما جاوبوا:\n" + names : ""}`)) ok++;
    return ok;
  };
  let ok = 0; const own = (await owners()).map(String);
  for (const o of own) ok += await sendSet(o, all, "", "");
  for (const r of await repsAll()) { if (own.includes(String(r.tg_id))) continue; const mine = all.filter((o) => SECG[o.g] === r.section); if (mine.length) ok += await sendSet(r.tg_id, mine, `-شعبة${r.section}`, ` — شعبة ${r.section}`); }
  return { ok: true, files: ok, total: all.length };
}

// ===== ربط حساب الموقع بالتلي =====
// الطريقة الأساسية: زر «افتح البوت» بالموقع يحمل رمز موقّع لحساب الطالب (صالح 30 دقيقة)، فالربط ما يعتمد على اليوزر.
// الاحتياط: إذا ضغط Start بدون رمز، نطابق يوزره ويا اليوزر اللي سجّل بيه بالموقع.
// أزرار البوت تفتح الموقع (مو التطبيق داخل تيليكرام): التلي للرسائل ورمز الدخول بس
const APP_KB = { inline_keyboard: [[{ text: "📱 فتح التطبيق", url: APP_URL }]] };
const linkSig = async (p: string) => b64u(new Uint8Array(await hmac(enc.encode("link:" + BOT_TOKEN), p))).slice(0, 16);
async function linkCode(webId: number) {
  const p = `${(-webId).toString(36)}.${Math.floor(Date.now() / 1000 + 1800).toString(36)}`;
  return "L" + p.replace(".", "-") + "-" + (await linkSig(p));
}
async function readCode(code: string) {
  const m = /^L([0-9a-z]+)-([0-9a-z]+)-([A-Za-z0-9_-]{16})$/.exec(code); if (!m) return null;
  const p = `${m[1]}.${m[2]}`;
  if ((await linkSig(p)) !== m[3]) return null;
  if (parseInt(m[2], 36) < Date.now() / 1000) return { expired: true };
  return { webId: -parseInt(m[1], 36) };
}
// فهرس الربط محفوظ برسالة مثبّتة بقناة المحادثات الخاصة (مو بدالة السيرفر الرئيسية)، والمالك يسحبه من يحتاجه
const IDX_HEAD = "🔗 فهرس ربط حسابات الموقع بالتلي — لا تحذف هذه الرسالة";
async function chanId() { const { data } = await db.from("settings").select("value").eq("key", "chat_channel").maybeSingle(); return data?.value || null; }
async function chanIndex() {
  const ch = await chanId(); if (!ch) return { ch: null, msg: null, rows: [] as any[] };
  const r: any = await tgApi("getChat", { chat_id: ch });
  const pm = r?.result?.pinned_message;
  const msg = pm && String(pm.text || "").startsWith(IDX_HEAD) ? pm : null;
  const rows = msg ? String(msg.text).split("\n").slice(1).map((l) => /web:(-?\d+)\s+tg:(\d+)\s+@(\S*)\s+\|\s*(.*)$/.exec(l)).filter(Boolean).map((m: any) => ({ web: +m[1], tg: +m[2], u: m[3] === "-" ? "" : m[3], n: m[4] })) : [];
  return { ch, msg, rows };
}
async function chanSave(webId: number, from: any, name: string) {
  try {
    const { ch, msg, rows } = await chanIndex(); if (!ch) return;
    const R = rows.filter((x: any) => x.web !== webId && x.tg !== from.id);
    R.push({ web: webId, tg: from.id, u: from.username || "", n: String(name || "").slice(0, 40) });
    const text = [IDX_HEAD, ...R.map((x: any) => `web:${x.web} tg:${x.tg} @${x.u || "-"} | ${x.n}`)].join("\n").slice(0, 4000);
    const e: any = msg ? await tgApi("editMessageText", { chat_id: ch, message_id: msg.message_id, text }) : null;
    if (e?.ok || /not modified/.test(e?.description || "")) return;
    const s: any = await tgApi("sendMessage", { chat_id: ch, text, disable_notification: true });
    if (s?.ok) await tgApi("pinChatMessage", { chat_id: ch, message_id: s.result.message_id, disable_notification: true });
  } catch (err) { console.error("chanSave", err); }
}
async function doLink(webId: number, from: any) {
  const { data: w } = await db.from("students").select("tg_id, full_name").eq("tg_id", webId).maybeSingle();
  if (!w) return null;
  await db.from("tg_links").delete().eq("tg_id", from.id).neq("web_id", webId);
  const { error } = await db.from("tg_links").upsert({ web_id: webId, tg_id: from.id, username: from.username || null, linked_at: new Date().toISOString() });
  if (error) return null;
  await db.from("subscribers").upsert({ tg_id: webId, username: from.username || null, first_name: from.first_name || null });
  await chanSave(webId, from, w.full_name || "");
  return w;
}
// ===== رمز الدخول للموقع: الطالب يضغط Start بالبوت فيوصله رمز من 6 أرقام ينسخه ويكتبه بالموقع =====
// المرسل هو صاحب الحساب نفسه (تلكرام يوقّع الـ webhook)، فالرمز يُربط بآيدي مرسل الرسالة بس.
async function sendLoginCode(from: any) {
  const now = Date.now();
  await db.from("login_codes").delete().lt("expires_at", new Date(now).toISOString());
  const { data: cur } = await db.from("login_codes").select("code, expires_at").eq("tg_id", from.id).maybeSingle();
  let code: string | null = null;
  // إذا عنده رمز صالح، نعيد إرساله نفسه (ما ننشئ رموز كثيرة بالدقيقة)
  if (cur && new Date(cur.expires_at).getTime() > now + 60e3) code = cur.code;
  else {
    await db.from("login_codes").delete().eq("tg_id", from.id);
    for (let i = 0; i < 5 && !code; i++) {
      const c = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const { error } = await db.from("login_codes").insert({ code: c, tg_id: from.id, username: from.username || null, first_name: from.first_name || null,
        last_name: from.last_name || null, expires_at: new Date(now + 10 * 60e3).toISOString() });
      if (!error) code = c;
    }
  }
  if (!code) return tgApi("sendMessage", { chat_id: from.id, text: "صار خطأ، جرّب مرة ثانية بعد شوية." });
  return tgApi("sendMessage", { chat_id: from.id, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "📋 نسخ الرمز", copy_text: { text: code } }], [{ text: "📱 فتح الموقع", url: APP_URL }]] },
    text: `🔐 رمز دخولك للبوصلة:\n\n<code>${code}</code>\n\nاضغط على الرمز حتى ينتسخ، واكتبه بالموقع. صالح 10 دقائق. لا تنطيه لأحد.` });
}
async function onMsg0(m: any) {
  const t = String(m?.text || "");
  if (m?.chat?.type !== "private" || !/^\/start\b/.test(t)) return;
  const from = m.from || {}, un = String(from.username || ""), arg = t.split(/\s+/)[1] || "";
  const say = (text: string) => tgApi("sendMessage", { chat_id: from.id, text, reply_markup: APP_KB });
  const okMsg = (w: any) => say(`✅ انربط حسابك بالموقع${w.full_name ? ` (${w.full_name})` : ""} ويا البوت، وتفعّلت إشعارات التلي.\nهسه توصلك هنا الإعلانات الجديدة والامتحانات والواجبات قبل موعدها 🔔`);
  const RETRY = "ارجع للبوصلة بالموقع، ومن شاشة الإشعارات اضغط «افتح البوت» حتى ينربط حسابك مباشرة.";
  if (arg.startsWith("L")) {
    const c = await readCode(arg);
    if (!c) return say("⚠️ رابط الربط مو صحيح.\n" + RETRY);
    if ((c as any).expired) return say("⌛ رابط الربط انتهى (صالح نص ساعة).\n" + RETRY);
    const w = await doLink((c as any).webId, from);
    return w ? okMsg(w) : say("صار خطأ بالربط، جرّب مرة ثانية بعد شوية.");
  }
  if (un) {
    const { data: rows } = await db.from("students").select("tg_id").lt("tg_id", 0).ilike("username", un.replace(/[\\%_]/g, "\\$&")).limit(2);
    if (rows && rows.length === 1) { const w = await doLink(rows[0].tg_id, from); if (w) return okMsg(w); }
  }
  const { data: me } = await db.from("students").select("tg_id").eq("tg_id", from.id).maybeSingle();
  if (me) return say("👋 أهلاً بيك بالبوصلة!\nافتح الموقع من الزر جوه 👇");
  return say(`👋 أهلاً بيك بالبوصلة!\nإذا سجّلت بالموقع وما انربط حسابك (يمكن يوزرك تغيّر${un ? ` أو مو نفس @${un}` : ""})، ${RETRY}`);
}
// كروب الطلاب الخاص: المالك يكتب /link_ab داخل الكروب، فتنزل بيه قوائم النتائج الكاملة (csync). /unlink_ab يوقفها
async function onGroupCmd(m: any, t: string) {
  const c = /^\/(link|unlink)_ab(?:@\w+)?$/i.exec(t); if (!c || !["group", "supergroup"].includes(m.chat.type)) return;
  const say = (text: string) => tgApi("sendMessage", { chat_id: m.chat.id, text });
  if (m.sender_chat) return say("⚠️ حسابك مخفي كمشرف، فلا أعرف من أنت. أوقف «البقاء مجهولاً» من صلاحياتك ثم أعد الأمر.");
  const { data: a } = await db.from("admins").select("role").eq("tg_id", m.from?.id).maybeSingle();
  if (a?.role !== "owner") return; // للمالك فقط
  if (c[1].toLowerCase() === "unlink") { await db.from("settings").delete().eq("key", "private_group").eq("value", String(m.chat.id)); return say("✅ أُلغي الربط، ولن ينشر البوت هنا."); }
  const g: any = (await tgApi("getChat", { chat_id: m.chat.id }))?.result;
  if (!g || g.username || g.active_usernames?.length) return say("⚠️ هذه المجموعة عامة ولها رابط ظاهر للجميع. اجعلها خاصة أولاً، ثم أعد الأمر.");
  const { error } = await db.from("settings").upsert({ key: "private_group", value: String(m.chat.id) }, { onConflict: "key" });
  return say(error ? "حدث خطأ، أعد المحاولة بعد قليل." : "✅ تم الربط. سينزل هنا كل منشور ينشره البوت في القناة، وقوائم النتائج والحضور الكاملة.");
}
async function onMsg(m: any) {
  const t = String(m?.text || "").trim();
  if (m?.chat?.type !== "private") return onGroupCmd(m, t);
  if (m?.chat?.type !== "private" || !m.from?.id) return;
  const isStart = /^\/start\b/.test(t), arg = t.split(/\s+/)[1] || "";
  if (isStart) await onMsg0(m);
  // رمز الدخول: /start أو /code أو كلمة «رمز/كود» — إلا رابط ربط الحساب (L...)
  if ((isStart && !arg.startsWith("L")) || /^\/?(code|login)$/i.test(t) || /^(كود|رمز|الرمز|الكود)$/.test(t)) await sendLoginCode(m.from);
}

// ===== خريطة الكلية: تعديلات المالك والممثلين تنحفظ للكل، وملصقات QR توصل للبوت =====
const MAP_KEY = "campus_map_ov", MAP_ID = /^[gf]_[a-z0-9_]{1,32}$/;
async function mapGet() { const { data } = await db.from("settings").select("value").eq("key", MAP_KEY).maybeSingle(); try { const o = JSON.parse(data?.value || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } }
async function highRole(id: number) { const { data } = await db.from("admins").select("role").eq("tg_id", id).maybeSingle(); return data?.role === "owner" || data?.role === "rep" ? data.role : null; }
function mapClean(p: any) {
  const o: any = {};
  for (const k of ["title", "sub", "notes"]) if (typeof p?.[k] === "string") o[k] = p[k].trim().slice(0, k === "notes" ? 400 : 60);
  if (["متاح", "مشغول", "صيانة", "إداري"].includes(p?.status)) o.status = p.status;
  if (typeof p?.color === "string" && /^(#[0-9a-fA-F]{6})?$/.test(p.color)) o.color = p.color;
  return o;
}
async function mapSet(user: any, P: any) {
  if (!(await highRole(user.id))) return { error: "التعديل للمالك والممثلين بس", status: 403 };
  const id = String(P?.id || ""); if (!MAP_ID.test(id)) return { error: "قاعة غير معروفة", status: 400 };
  const ov = await mapGet();
  if (P.patch === null) delete ov[id]; else { const c = mapClean(P.patch); if (!Object.keys(c).length) return { error: "ماكو شي ينحفظ", status: 400 }; ov[id] = { ...c, by: user.id, at: new Date().toISOString() }; }
  if (Object.keys(ov).length > 300) return { error: "تعديلات هواية", status: 400 };
  const { error } = await db.from("settings").upsert({ key: MAP_KEY, value: JSON.stringify(ov) }, { onConflict: "key" });
  if (error) return { error: "ما انحفظ، جرّب بعد شوية", status: 500 };
  return { ok: true, ov };
}
async function mapDoc(user: any, P: any) {
  if (!(await highRole(user.id))) return { error: "هاي للمالك والممثلين بس", status: 403 };
  if (!(Number(user.id) > 0)) return { error: "افتح التطبيق من تيليكرام حتى يوصلك الملف", status: 400 };
  const html = String(P?.html || ""); if (!html.startsWith("<!DOCTYPE html>") || html.length > 900000) return { error: "الملف مو صحيح", status: 400 };
  const name = String(P?.name || "ملصقات-الخريطة").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 60) || "ملصقات-الخريطة";
  const fd = new FormData();
  fd.append("chat_id", String(user.id)); fd.append("caption", "🖨️ ملصقات QR لأبواب القاعات\nافتح الملف بالحاسبة واطبعه، والصق كل ملصق على باب قاعته. الطالب يمسحه ويعرف وين هو، والبوصلة توصله لأي قاعة.");
  fd.append("document", new Blob([html], { type: "text/html" }), name + ".html");
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((r) => r.json()).catch(() => null);
  return r?.ok ? { ok: true } : { error: "ما وصل الملف، تأكد إنك فاتح البوت", status: 502 };
}

async function onUpdate(u: any) {
  if (u?.message) { try { await onMsg(u.message); } catch (e) { console.error(e); } return; }
  const cq = u?.callback_query; if (!cq) return;
  const m = /^edu:(yes|notyet|wrong)$/.exec(String(cq.data || ""));
  if (!m) { await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return; }
  let r: any;
  try { r = await answer({ id: cq.from.id }, m[1], cq.message?.message_id); } catch (e: any) { r = { error: "صار خطأ، جرّب مرة ثانية" }; }
  await tgApi("answerCallbackQuery", { callback_query_id: cq.id, text: r.error ? r.error : "🗳️ انسجل تصويتك ✔️", show_alert: !!r.error });
  if (!r.error && m[1] !== "wrong" && (!r.nameOk || !r.grp)) {
    const miss = [!r.nameOk ? "اسمك الثلاثي" : "", !r.grp ? "كروبك" : ""].filter(Boolean).join(" و");
    await tgApi("sendMessage", { chat_id: cq.from.id, text: `✍️ بياناتك بالتطبيق ناقصة: ${miss}\nاسمك بالجامعة: «${r.file}»\n\nافتح الموقع وكمّلها بثواني 👇`, reply_markup: { inline_keyboard: [[{ text: "✍️ كمّل بياناتك", url: `${APP_URL}?edu=fix` }]] } });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const tgSecret = req.headers.get("x-telegram-bot-api-secret-token");
  if (tgSecret !== null) {
    const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!s?.value || tgSecret !== s.value) return new Response("no", { status: 401 });
    const u = await req.json().catch(() => null);
    await onUpdate(u);
    return new Response("ok");
  }
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (["send", "ask", "report", "resend", "auto", "whinfo", "setwh", "reask"].includes(body.action)) {
    const { data: s } = await db.from("settings").select("value").eq("key", "sync_secret").maybeSingle();
    if (!s?.value || body.secret !== s.value) return json({ error: "unauthorized" }, 401);
    if (body.action === "ask") return json({ ok: true, ...(await askAll()) });
    if (body.action === "reask") return json({ ok: true, ...(await askAll(true)) });
    if (body.action === "whinfo") { const r: any = await tgApi("getWebhookInfo", {}); const x = r?.result || {}; return json({ ok: !!r?.ok, url: x.url || "", pending: x.pending_update_count, last_error: x.last_error_message || "", allowed: x.allowed_updates || null }); }
    if (body.action === "setwh") { const r: any = await tgApi("setWebhook", { url: Deno.env.get("SUPABASE_URL") + "/functions/v1/edu", secret_token: s.value, allowed_updates: ["callback_query", "message"], drop_pending_updates: false }); return json({ ok: !!r?.ok, description: r?.description }); }
    if (body.action === "report") return json(await report());
    if (body.action === "resend") return json({ ok: true, ...(await resendAll()) });
    if (body.action === "auto") { const r = await sendAll(false, [], true); const q = await askAll(); return json({ ok: true, sent: r.sent, asked: q.sent }); }
    return json({ ok: true, ...(await sendAll(!!body.dry, Array.isArray(body.allow) ? body.allow.map(String) : [])) });
  }
  if (body.action === "map_get") return json({ ok: true, ov: await mapGet() });
  const user = (await verifyTelegram(body.initData)) || (await verifyWebToken(body.webToken));
  if (!user) return json({ error: "سجّل دخول أول" }, 403);
  if (body.action === "me") {
    const { data } = await db.from("edu_accounts").select("name_ar, email, password").eq("tg_id", user.id).maybeSingle();
    return json({ ok: true, acc: data || null });
  }
  if (body.action === "map_set" || body.action === "map_doc") { const r: any = body.action === "map_set" ? await mapSet(user, body.payload || {}) : await mapDoc(user, body.payload || {}); if (r.error) { const { status, ...rest } = r; return json(rest, status || 400); } return json(r); }
  if (body.action === "links") {
    const { data: ad } = await db.from("admins").select("role").eq("tg_id", user.id).maybeSingle();
    if (ad?.role !== "owner") return json({ error: "للمالك فقط" }, 403);
    const { rows } = await chanIndex();
    return json({ ok: true, links: Object.fromEntries(rows.map((x: any) => [String(x.web), { tg_id: x.tg, username: x.u }])) });
  }
  if (body.action === "linkcode") { if (!(Number(user.id) < -1e13)) return json({ error: "هذا لحسابات الموقع بس" }, 400); return json({ ok: true, url: "https://t.me/IT_AI_AB_bot?start=" + (await linkCode(Number(user.id))) }); }
  if (body.action === "mydata") { const r: any = await myData(user); return json(r, r.error ? 400 : 200); }
  if (body.action === "answer") { const r: any = await answer(user, String(body.payload?.a || "")); return json(r, r.error ? 400 : 200); }
  return json({ error: "unknown action" }, 400);
});
