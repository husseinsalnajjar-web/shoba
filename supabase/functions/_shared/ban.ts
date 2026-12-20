// ===== بوابة الحماية: تنضاف قبل كل دالة فتلف Deno.serve =====
// 1) حظر الأجهزة الدائمي (device_bans) والحسابات (site_bans) — الحساب المحظور ينمسك جهازه وينحظر وياه
// 2) حد للطلبات ضد السبام والتخريب (بالدقيقة لكل حساب/جهاز/IP، وأشد على الإرسال والتسجيل)
// 3) سجل أمني (security_log) + تنبيه للمالك بالبوت للأحداث المهمة (مع تهدئة حتى ما يزعج)
// 4) حماية الحسابات: تتبّع أجهزة كل حساب (user_devices)، تنبيه إذا حساب إداري دخل من جهاز جديد،
//    و«تسجيل خروج من كل الأجهزة» (token_revoke) يلغي جلسات الموقع القديمة
const URL_ = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const BOT = Deno.env.get("BOT_TOKEN") || "";
const OWNER = 8967455718;
let FN = "?";
const hdr = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
const rest = (path: string, init?: RequestInit) => fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...hdr, ...((init?.headers as any) || {}) } });
const bg = (p: Promise<unknown>) => { const q = p.catch(() => {}); try { (globalThis as any).EdgeRuntime?.waitUntil?.(q); } catch { /* */ } };

let cache = { at: 0, dids: new Set<string>(), uids: new Set<string>(), admins: new Set<string>(), rev: new Map<string, number>() };
async function lists() {
  if (Date.now() - cache.at < 60e3) return cache;
  try {
    const [d, u, a, r] = await Promise.all([
      rest("device_bans?select=did").then((x) => x.json()),
      rest("site_bans?select=tg_id").then((x) => x.json()),
      rest("admins?select=tg_id&tg_id=not.is.null").then((x) => x.json()),
      rest("token_revoke?select=uid,before").then((x) => x.json()),
    ]);
    if (Array.isArray(d) && Array.isArray(u)) cache = { at: Date.now(),
      dids: new Set(d.map((x: any) => String(x.did))), uids: new Set(u.map((x: any) => String(x.tg_id))),
      admins: new Set((Array.isArray(a) ? a : []).map((x: any) => String(x.tg_id))),
      rev: new Map((Array.isArray(r) ? r : []).map((x: any) => [String(x.uid), new Date(x.before).getTime()] as [string, number])) };
  } catch { /* نخلي القديمة */ }
  return cache;
}

// ===== اسم الحساب للتنبيهات (بدل الرقم) =====
const nameCache = new Map<string, string>();
async function nameOf(uid: string) {
  if (nameCache.has(uid)) return nameCache.get(uid)!;
  let n = "";
  try {
    const [s, a] = await Promise.all([
      rest(`students?select=full_name,first_name,username&tg_id=eq.${encodeURIComponent(uid)}`).then((x) => x.json()),
      rest(`admins?select=role,username&tg_id=eq.${encodeURIComponent(uid)}`).then((x) => x.json()),
    ]);
    const st = Array.isArray(s) ? s[0] : null, ad = Array.isArray(a) ? a[0] : null;
    const RL: Record<string, string> = { owner: "المالك", rep: "ممثل", admin: "مشرف", head: "رئيس قسم", coord: "منسق", doctor: "دكتور" };
    const un = st?.username || ad?.username;
    n = (st?.full_name || st?.first_name || "حساب بدون اسم") + (un ? ` (@${un})` : "") + (ad?.role ? ` — ${RL[ad.role] || ad.role}` : "");
  } catch { n = "حساب " + uid; }
  nameCache.set(uid, n); return n;
}
const UA = (ua: string) => {
  const os = /iPhone/.test(ua) ? "آيفون" : /iPad/.test(ua) ? "آيباد" : /Android/.test(ua) ? "أندرويد" : /Windows/.test(ua) ? "ويندوز" : /Mac/.test(ua) ? "ماك" : "جهاز";
  const br = /Telegram/.test(ua) ? "تيليكرام" : /Edg\//.test(ua) ? "إيدج" : /CriOS|Chrome/.test(ua) ? "كروم" : /Firefox|FxiOS/.test(ua) ? "فايرفوكس" : /Safari/.test(ua) ? "سفاري" : "";
  return os + (br ? " • " + br : "");
};
// ===== سجل + تنبيه =====
const alertAt = new Map<string, number>();
function log(kind: string, o: { uid?: string | null; did?: string; ip?: string; detail?: string }, alert?: string) {
  bg(rest("security_log", { method: "POST", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ kind, uid: o.uid ? Number(o.uid) : null, did: o.did || null, ip: o.ip || null, fn: FN, detail: (o.detail || "").slice(0, 400) }) }));
  if (alert && BOT) {
    const k = kind + ":" + (o.uid || o.did || o.ip || "");
    if (Date.now() - (alertAt.get(k) || 0) < 10 * 60e3) return; alertAt.set(k, Date.now());
    bg((async () => { const nm = o.uid ? await nameOf(String(o.uid)) : "";
      return fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: OWNER, text: "🛡️ تنبيه أمني\n" + alert.split("{name}").join(nm || "مجهول") }) }); })());
  }
}

// ===== حد الطلبات (بالذاكرة، لكل نسخة من الدالة) =====
const hits = new Map<string, number[]>();
function over(key: string, max: number, win = 60e3) {
  const now = Date.now(), a = (hits.get(key) || []).filter((t) => now - t < win); a.push(now); hits.set(key, a);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > win) hits.delete(k);
  return a.length > max;
}
const SEND = /^(dup_|send|poll_create|dm_send|chat_send|sticker_make|comment|suggest|report|upload)/;

function who(b: any): { uid: string | null; web: boolean; iat: number } {
  try { const id = new URLSearchParams(String(b.initData || "")).get("user"); if (id) return { uid: String(JSON.parse(id).id), web: false, iat: 0 }; } catch { /* */ }
  try { const p = String(b.webToken || "").split(".")[0]; if (p) { const j = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((p.length + 3) % 4)));
    if (j?.id) return { uid: String(j.id), web: true, iat: j.exp ? (j.exp - 180 * 86400) * 1000 : 0 }; } } catch { /* */ }
  return { uid: null, web: false, iat: 0 };
}
// نتحقق من توقيع الهوية (تيليكرام أو توكن الموقع) قبل ما نعتمدها للإعفاء أو الحظر: الهوية غير الموقّعة ممكن تتزوّر
const _enc = new TextEncoder();
const _hm = async (key: Uint8Array, data: string) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), _enc.encode(data)));
const _b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function verified(b: any): Promise<string | null> {
  if (!BOT) return null;
  try {
    if (b.initData) { const p = new URLSearchParams(String(b.initData)); const hash = p.get("hash"); p.delete("hash");
      const dcs = [...p.entries()].sort(([a], [c]) => (a < c ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
      const hex = [...(await _hm(await _hm(_enc.encode("WebAppData"), BOT), dcs))].map((x) => x.toString(16).padStart(2, "0")).join("");
      if (!hash || hex !== hash || Date.now() / 1000 - Number(p.get("auth_date") || 0) > 7 * 86400) return null; const u = JSON.parse(p.get("user") || "null"); return u?.id ? String(u.id) : null; }
    if (b.webToken) { const [pl, sig] = String(b.webToken).split("."); if (!pl || !sig) return null;
      if (_b64u(await _hm(_enc.encode("web:" + BOT), pl)) !== sig) return null;
      const j = JSON.parse(atob(pl.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((pl.length + 3) % 4))); return j?.id && j.exp > Date.now() / 1000 ? String(j.id) : null; }
  } catch { /* */ }
  return null;
}
const J = (o: any, s: number) => new Response(JSON.stringify(o), { status: s, headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" } });
const deny = () => J({ error: "هذا الجهاز محظور من البوصلة", banned: true }, 403);

const seenDev = new Set<string>();
async function trackDevice(uid: string, did: string, ua: string, ip: string, L: typeof cache) {
  const k = uid + "|" + did; if (seenDev.has(k)) return; seenDev.add(k);
  const r = await rest("user_devices?on_conflict=uid,did", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ uid: Number(uid), did, ua: ua.slice(0, 200), ip }) });
  const ins = await r.json().catch(() => []);
  if (Array.isArray(ins) && ins.length) {
    const c = await rest(`user_devices?select=did&uid=eq.${encodeURIComponent(uid)}`).then((x) => x.json()).catch(() => []);
    const n = Array.isArray(c) ? c.length : 1;
    if (n > 1) log("new_device", { uid, did, ip, detail: `جهاز رقم ${n} • ${UA(ua)}` },
      L.admins.has(uid) ? `{name} دخل من جهاز جديد (جهازه رقم ${n})\n📱 ${UA(ua)}\nإذا مو هو، احذفه من المشرفين.` : undefined);
  } else bg(rest(`user_devices?uid=eq.${encodeURIComponent(uid)}&did=eq.${encodeURIComponent(did)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_at: new Date().toISOString(), ip }) }));
}

const orig = Deno.serve.bind(Deno);
(Deno as any).serve = (...args: any[]) => {
  const i = args.findIndex((a) => typeof a === "function"); const h = args[i];
  if (i < 0) return (orig as any)(...args);
  args[i] = async (req: Request, info: any) => {
    if (req.method === "POST") {
      try {
        try { FN = new URL(req.url).pathname.split("/").filter(Boolean).pop() || FN; } catch { /* */ }
        const ct = req.headers.get("content-type") || ""; let b: any = {};
        const c = req.clone();
        if (ct.includes("json") || ct.includes("text/plain")) b = await c.json().catch(() => ({}));
        else if (ct.includes("form")) { const f = await c.formData(); b = { did: f.get("did"), initData: f.get("initData"), webToken: f.get("webToken"), action: "upload" }; }
        const did = String(b.did || "").slice(0, 80), w = who(b), uid = w.uid, L = await lists(); const vf = uid ? (await verified(b)) === uid : false; const vuid = vf ? uid : null;
        const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45);
        const ua = req.headers.get("user-agent") || "";
        // 1) الحظر
        if (did && L.dids.has(did)) { log("blocked_device", { uid: vuid, did, ip, detail: String(b.action || "") }); return deny(); }
        if (uid && L.uids.has(uid)) {
          if (vf && did && !L.dids.has(did)) { L.dids.add(did); bg(rest("device_bans", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ did, tg_id: Number(uid), at: new Date().toISOString() }) }));
            log("device_caught", { uid: vuid, did, ip, detail: ua.slice(0, 150) }, `انمسك جهاز الحساب المحظور {name} (📱 ${UA(ua)}) وانحظر الجهاز للأبد`); }
          return deny();
        }
        // 2) تسجيل خروج من كل الأجهزة: جلسات الموقع الأقدم من وقت الإلغاء ترفض
        if (uid && w.web && L.rev.has(uid) && w.iat < (L.rev.get(uid) || 0)) return J({ error: "انتهت الجلسة، سجّل دخولك مرة ثانية", relogin: true }, 401);
        // 3) حد الطلبات (المشرفين معفيين)
        const key = vf ? "u" + uid : "i" + (ip || "noip") + "|" + did, act = String(b.action || "");
        const isAdm = vf && !!uid && L.admins.has(uid);
        if (act === "code_login" && (over("C" + (ip || "noip") + "|" + did, 8, 600e3) || over("CI" + (ip || "noip"), 60, 600e3))) { log("code_brute", { did, ip, detail: "code_login" }, `محاولات كثيرة لتخمين رمز الدخول من ${ip || did || "مجهول"}`);
          return J({ error: "محاولات كثيرة، جرّب بعد شوية", rate: true }, 429); }
        if (!isAdm && (over(key, 150) || (!vf && over("I" + (ip || "noip"), 1500)))) { log("rate_limit", { uid: vuid, did, ip, detail: FN + ":" + act }, vuid ? undefined : `طلبات كثيرة جداً من ${ip || did || "مجهول"} على ${FN}`);
          return J({ error: "طلبات كثيرة، استنى دقيقة وارجع", rate: true }, 429); }
        if (SEND.test(act) && !isAdm && (over("s" + key, 25) || over("S" + key, 300, 3600e3))) {
          log("spam", { uid: vuid, did, ip, detail: FN + ":" + act }, `سبام محتمل: ${vuid ? "{name}" : "IP " + ip} يدز هواية (${act})`);
          return J({ error: "دزيت هواية بوقت قصير، استنى شوية", rate: true }, 429); }
        if (act === "register" && over("R" + (ip || did), 4, 3600e3)) { log("reg_flood", { did, ip, detail: String(b.username || "") }, `محاولات تسجيل كثيرة من نفس الجهاز/الشبكة (${ip})`);
          return J({ error: "محاولات تسجيل كثيرة، جرّب بعد ساعة" }, 429); }
        // 4) تتبّع الأجهزة
        if (vf && uid && did) bg(trackDevice(uid, did, ua, ip, L));
        // رفض التسجيل بسبب الاسم ينسجل وينبّه المالك
        if (act === "register") {
          const res: Response = await h(req, info);
          if (res.status === 400) { const t = await res.clone().json().catch(() => ({})); if (/قوائم/.test(t?.error || "")) log("reg_rejected", { did, ip, detail: `${b.name || ""} @${b.username || ""}` }, `محاولة تسجيل باسم مو بالقوائم: «${String(b.name || "").slice(0, 60)}» @${String(b.username || "").slice(0, 40)}`); }
          return res;
        }
      } catch { /* ما نوقف الطلب بسبب خطأ بالفحص */ }
    }
    return h(req, info);
  };
  return (orig as any)(...args);
};
