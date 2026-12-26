// Service worker: يحفظ واجهة التطبيق حتى يفتح فوراً وبدون انتظار، ويحدّث بالخلفية بصمت
const CACHE = "shoba-v119";
// صور المحادثة (الصور والملصقات وصور الأعضاء) تنحفظ بذاكرة الجهاز وتبقى حتى لو تحدّث التطبيق
const MEDIA = "shoba-media-v1", MEDIA_MAX = 2500;
// المكتبات والخط (Supabase، تيليكرام، خط Readex): تنحفظ بالجهاز وتبقى، وتتحدث بالخلفية
const LIB = "shoba-lib-v1";
const LIBS = ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js", "https://telegram.org/js/telegram-web-app.js", "https://cdn.jsdelivr.net/npm/@fontsource-variable/readex-pro@5/index.css"];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png", "./map-ground.jpg", "./map-first.jpg", "./i18n.js", "./sounds/ok.mp3", "./intro/it.webp", "./intro/uob.webp", "./intro/entry.webp", "./intro/entry-ground.webp", "./intro/entry-soft.webp", "./intro/entry-bg.jpg", "./intro/campus.webp", "./intro/terrain.webp"];
// ملفات Claude v3 المنفصلة تنحفظ ويه الواجهة (سطر منفصل حتى الدمج ويه أي فرع يغيّر رقم الكاش يمشي بدون تعارض)
SHELL.push("./claude-v3.css", "./claude-v3.js");
self.addEventListener("install", (e) => {
  e.waitUntil(Promise.all([caches.open(CACHE).then((c) => c.addAll(SHELL)), caches.open(LIB).then((c) => Promise.all(LIBS.map((u) => c.match(u).then((h) => h || c.add(u).catch(() => {})))))]).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== MEDIA && k !== LIB).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // صور المحادثة: من ذاكرة الجهاز فوراً، وتنجاب من النت مرة وحدة بس
  if (url.hostname.endsWith("supabase.co") && !req.headers.has("range")) {
    const p = url.pathname, q = url.searchParams;
    const isAv = p.endsWith("/functions/v1/chatx") && q.has("avm");
    const isStk = p.endsWith("/functions/v1/chatx") && q.has("p") && q.has("u");
    const isImg = p.endsWith("/functions/v1/chat") && q.has("f") && !q.has("dl") && (req.destination === "image" || req.headers.get("x-warm") === "1");
    const isTvT = p.endsWith("/functions/v1/tvx") && q.get("t") === "1";
    const isPub = p.includes("/storage/v1/object/public/files/");
    // صور وملفات الإعلانات والملازم والمحادثات: تنحفظ بجهاز الطالب أول مرة، وبعدها تفتح فوراً بدون نت
    const isAnn = p.endsWith("/functions/v1/api") && q.has("cm");
    const isFile = p.endsWith("/functions/v1/chat") && q.has("f");
    if (isAv || isStk || isImg || isPub || isTvT || isAnn || isFile) { e.respondWith(mediaHit(req, isAv ? 3 * 864e5 : 0, e)); return; }
  }
  // المكتبات والخطوط: من الجهاز فوراً، ونحدّثها بالخلفية
  if (url.hostname === "cdn.jsdelivr.net" || (url.hostname === "telegram.org" && url.pathname.startsWith("/js/"))) {
    e.respondWith(caches.open(LIB).then((c) => c.match(req).then((hit) => {
      const net = fetch(req).then((r) => { if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone()); return r; }).catch(() => hit);
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; } return net; })));
    return;
  }
  // البيانات والخادم: دائماً من الشبكة (التطبيق نفسه يحفظ آخر نسخة ويحدّثها بالخلفية)
  if (url.hostname.endsWith("supabase.co") || url.hostname.endsWith("telegram.org")) return;
  // «مكتب القسم» (office/) واجهة منفصلة: من الشبكة دائماً، وما تختلط بكاش تطبيق الطلاب
  if (url.origin === location.origin && url.pathname.includes("/office/")) return;
  // الخريطة العامة (map/): صفحة منفصلة بكاشها الخاص، تشتغل بدون نت بعد أول فتحة
  if (url.origin === location.origin && url.pathname.includes("/map/")) {
    e.respondWith(caches.open("shoba-map-v1").then((c) => c.match(req, { ignoreSearch: true }).then((hit) => {
      const net = fetch(req).then((r) => { if (r && r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      if (hit) { e.waitUntil(net); return hit; } return net;
    })));
    return;
  }
  // الصفحة: Stale-While-Revalidate — تفتح فوراً من الكاش وتجلب التحديث بالخلفية بدون ما يحس المستخدم
  if (req.mode === "navigate" || (url.origin === location.origin && (url.pathname.endsWith("/index.html") || url.pathname.endsWith("/")))) {
    e.respondWith(caches.open(CACHE).then((cache) => cache.match("./index.html").then((cached) => {
      const net = fetch(req, { cache: "no-cache" }).then((r) => {
        if (r && r.ok) {
          const prevTag = cached && (cached.headers.get("etag") || cached.headers.get("last-modified"));
          const nextTag = r.headers.get("etag") || r.headers.get("last-modified");
          cache.put("./index.html", r.clone());
          if (cached && prevTag && nextTag && prevTag !== nextTag) {
            self.clients.matchAll({ type: "window" }).then((cs) => cs.forEach((c) => c.postMessage({ type: "SW_UPDATED" }))).catch(() => {});
          }
        }
        return r;
      }).catch(() => cached);
      if (cached) { e.waitUntil(net); return cached; }
      return net;
    })));
    return;
  }
  // ملفات التطبيق المنفصلة (js/css): تفتح فوراً من المحفوظ وتتحدّث بالخلفية، حتى أي تعديل يوصل بدون ما ننسى نغيّر رقم الكاش
  if (url.origin === location.origin && /\.(js|css)$/.test(url.pathname) && !url.pathname.endsWith("/sw.js")) {
    e.respondWith(caches.open(CACHE).then((cache) => cache.match(req, { ignoreSearch: true }).then((hit) => {
      const net = fetch(req, { cache: "no-cache" }).then((r) => { if (r && r.ok) cache.put(req, r.clone()); return r; }).catch(() => hit);
      if (hit) { e.waitUntil(net); return hit; }
      return net;
    })));
    return;
  }
  // الخطوط والأيقونات والمكتبات: من المحفوظ أولاً
  if (url.origin === location.origin || url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok || r.type === "opaque") { const c = r.clone(); caches.open(CACHE).then((x) => x.put(req, c)); }
      return r;
    })));
  }
});
async function mediaHit(req, maxAge, e) {
  const key = req.url, cache = await caches.open(MEDIA);
  const hit = await cache.match(key);
  const net = () => fetch(key, { mode: "cors", credentials: "omit" }).then(async (r) => {
    // الصور والملصقات والملفات (PDF، صوت، فيديو صغير) لحد 25MB للملف الواحد
    if (r && r.ok && +(r.headers.get("content-length") || 0) < 25e6) {
      const b = await r.clone().blob();
      if (b.size && b.size < 25e6) { const h = { "content-type": r.headers.get("content-type") || "application/octet-stream", "x-at": String(Date.now()), "access-control-allow-origin": "*" };
        const cd = r.headers.get("content-disposition"); if (cd) h["content-disposition"] = cd;
        await cache.put(key, new Response(b, { headers: h })); trim(cache); }
    }
    return r;
  });
  if (hit) {
    if (maxAge) { const d = +(hit.headers.get("x-at") || 0); if (Date.now() - d > maxAge) e.waitUntil(net().catch(() => {})); }
    return hit;
  }
  return net().catch(() => fetch(req));
}
let _trimT = 0;
function trim(cache) { clearTimeout(_trimT); _trimT = setTimeout(async () => { try { const ks = await cache.keys(); for (let i = 0; i < ks.length - MEDIA_MAX; i++) await cache.delete(ks[i]); } catch (_) {} }, 3000); }
// تطبيق الطلاب يسأل قبل ما يفتح «مكتب القسم»: هالنسخة تعرف تتركه يمر
self.addEventListener("message", (e) => { if (e.data && e.data.type === "OFFICE_PING" && e.ports && e.ports[0]) e.ports[0].postMessage({ ok: 1 }); });
// إشعارات الموبايل
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  // التطبيق مفتوح قدامك: ما نطلع إشعار (تشوف الجديد داخل التطبيق)
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    if (cs.some((c) => c.visibilityState === "visible" && c.focused)) return;
    return self.registration.showNotification(d.title || "البوصلة", {
      body: d.body || "", icon: "icon-192.png", dir: "rtl", lang: "ar", image: d.image, data: { url: d.url || "./" },
    });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  // أمان: الإشعار يفتح بس صفحات التطبيق نفسه أو روابط https، وأي شي ثاني يرجع للرئيسية
  if (!url.startsWith(self.registration.scope) && !url.startsWith("https://")) url = self.registration.scope;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope) && "focus" in c) { try { c.postMessage({ open: url }); } catch (_) {} return c.focus(); }
    return clients.openWindow(url);
  }));
});