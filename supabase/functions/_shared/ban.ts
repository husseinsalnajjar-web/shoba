// حظر الأجهزة الدائمي: كل طلب يحمل بصمة الجهاز (did). إذا الجهاز محظور، أو صاحب الحساب محظور
// (site_bans) نسجّل جهازه بـdevice_bans ونرفض. ينضاف قبل الدالة نفسها فيلف Deno.serve.
const URL_ = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const hdr = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
let cache = { at: 0, dids: new Set<string>(), uids: new Set<string>() };
async function lists() {
  if (Date.now() - cache.at < 60e3) return cache;
  try {
    const [d, u] = await Promise.all([
      fetch(`${URL_}/rest/v1/device_bans?select=did`, { headers: hdr }).then((r) => r.json()),
      fetch(`${URL_}/rest/v1/site_bans?select=tg_id`, { headers: hdr }).then((r) => r.json()),
    ]);
    if (Array.isArray(d) && Array.isArray(u)) cache = { at: Date.now(), dids: new Set(d.map((x: any) => String(x.did))), uids: new Set(u.map((x: any) => String(x.tg_id))) };
  } catch { /* نخلي القائمة القديمة */ }
  return cache;
}
function uidOf(b: any): string | null {
  try { const id = new URLSearchParams(String(b.initData || "")).get("user"); if (id) return String(JSON.parse(id).id); } catch {}
  try { const p = String(b.webToken || "").split(".")[0]; if (p) { const j = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((p.length + 3) % 4))); if (j?.id) return String(j.id); } } catch {}
  return null;
}
const deny = () => new Response(JSON.stringify({ error: "هذا الجهاز محظور من البوصلة", banned: true }), {
  status: 403, headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" } });
const orig = Deno.serve.bind(Deno);
(Deno as any).serve = (...args: any[]) => {
  const i = args.findIndex((a) => typeof a === "function"); const h = args[i];
  if (i < 0) return (orig as any)(...args);
  args[i] = async (req: Request, info: any) => {
    if (req.method === "POST") {
      try {
        const ct = req.headers.get("content-type") || ""; let b: any = {};
        const c = req.clone();
        if (ct.includes("json") || ct.includes("text/plain")) b = await c.json().catch(() => ({}));
        else if (ct.includes("form")) { const f = await c.formData(); b = { did: f.get("did"), initData: f.get("initData"), webToken: f.get("webToken") }; }
        const did = String(b.did || "").slice(0, 80), uid = uidOf(b), L = await lists();
        if (did && L.dids.has(did)) return deny();
        if (uid && L.uids.has(uid)) {
          if (did) { L.dids.add(did); fetch(`${URL_}/rest/v1/device_bans`, { method: "POST", headers: { ...hdr, Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ did, tg_id: Number(uid), at: new Date().toISOString() }) }).catch(() => {}); }
          return deny();
        }
      } catch { /* ما نوقف الطلب بسبب خطأ بالفحص */ }
    }
    return h(req, info);
  };
  return (orig as any)(...args);
};
