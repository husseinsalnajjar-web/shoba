// Service worker: يحفظ واجهة التطبيق حتى يفتح بسرعة وبدون إنترنت
const CACHE = "shoba-v1";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // البيانات والخادم: دائماً من الشبكة (التطبيق نفسه يحفظ آخر نسخة)
  if (url.hostname.endsWith("supabase.co") || url.hostname.endsWith("telegram.org")) return;
  // الصفحة: الشبكة أولاً حتى تصل التحديثات، والمحفوظ عند انقطاع النت
  if (req.mode === "navigate" || (url.origin === location.origin && url.pathname.endsWith("/index.html"))) {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put("./index.html", c)); return r; })
      .catch(() => caches.match("./index.html")));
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
