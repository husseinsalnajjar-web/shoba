// Supabase Edge Function (السيرفر 2 — فرانكفورت): mirror
// يستقبل من السيرفر 1 نسخة الطلاب والمشرفين، ونقل بيانات المحادثات. محمي بالرمز s2_secret.
import { createClient } from "npm:@supabase/supabase-js@2";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const KEYS: Record<string, string> = { students: "tg_id" };
let SEC = "", SEC_AT = 0;
async function secret() {
  if (SEC && Date.now() - SEC_AT < 60e3) return SEC;
  const { data } = await db.from("settings").select("value").eq("key", "s2_secret").maybeSingle();
  SEC = data?.value || ""; SEC_AT = Date.now(); return SEC;
}
Deno.serve(async (req) => {
  let b: any = {};
  try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const s = await secret();
  if (!s || b.secret !== s) return json({ error: "unauthorized" }, 401);
  const t = String(b.table || "");
  if (!(t in KEYS) && t !== "admins" && !/^(chat_|dm_)[a-z_]+$/.test(t)) return json({ error: "table not allowed" }, 400);
  if (b.action === "del") {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean);
    if (ids.length && KEYS[t]) await db.from(t).delete().in(KEYS[t], ids);
    return json({ ok: true, deleted: ids.length });
  }
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (t === "admins") { // جدول صغير: ننسخه كامل كل مرة
    await db.from("admins").delete().gte("updated_at", "1970-01-01");
    if (rows.length) { const { error } = await db.from("admins").insert(rows); if (error) return json({ error: error.message }, 500); }
    return json({ ok: true, n: rows.length });
  }
  if (!rows.length) return json({ ok: true, n: 0 });
  const q = KEYS[t] ? db.from(t).upsert(rows, { onConflict: KEYS[t] }) : db.from(t).upsert(rows);
  const { error } = await q;
  if (error) return json({ error: error.message }, 500);
  if (b.seq && Array.isArray(b.seq)) for (const x of b.seq) await db.rpc("set_seq", { s: String(x.s), v: Number(x.v) });
  return json({ ok: true, n: rows.length });
});
