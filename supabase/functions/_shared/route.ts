// توجيه المحادثات للسيرفر 2 (فرانكفورت):
// أي طلب لجداول chat_* و dm_* (ودوال المحادثات) يروح للسيرفر 2، والباقي يبقى بالسيرفر 1.
// ما يشتغل إلا إذا انحط السر S2_SERVICE_KEY بإعدادات الدوال — بدونه كلشي يبقى مثل ما هو.
const S1 = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const S2 = "https://eclvkilksriermlcabwo.supabase.co";
const K2 = Deno.env.get("S2_SERVICE_KEY") || "";
const RPC2 = new Set(["chat_unread", "cx_topics", "dm_hashes", "dm_me"]);
const base = globalThis.fetch.bind(globalThis);
export const S2_ON = !!(K2 && S1);
if (S2_ON) {
  const pre = S1 + "/rest/v1/";
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!u.startsWith(pre)) return base(input as any, init);
    const rest = u.slice(pre.length), parts = rest.split(/[?/]/), name = parts[0];
    const to2 = name === "rpc" ? RPC2.has(parts[1] || "") : /^(chat_|dm_)/.test(name);
    if (!to2) return base(input as any, init);
    const req = input instanceof Request ? input : null;
    const h = new Headers(init?.headers ?? req?.headers);
    h.set("apikey", K2); if (K2.startsWith("eyJ")) h.set("Authorization", "Bearer " + K2); else h.delete("Authorization");
    return base(S2 + "/rest/v1/" + rest, { method: init?.method ?? req?.method ?? "GET", headers: h, body: init?.body ?? (req ? req.body : undefined), signal: init?.signal ?? req?.signal, ...(req?.body ? { duplex: "half" } : {}) } as any);
  }) as typeof fetch;
}
