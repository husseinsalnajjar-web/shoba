// خريطة الكلية: تنحفظ كاملة على الجهاز من أول فتحة. الصفحة: من النت أول (حتى توصل التحديثات فوراً) وإذا ماكو نت من المحفوظ
const C = "map-v25";
const FILES = ["./", "./index.html", "./ground.jpg", "./first.jpg", "./jsqr.js", "./manifest.webmanifest", "../i18n.js", "../icon-512.png", "../apple-touch-icon.png", "../icon-192.png",
  "https://cdn.jsdelivr.net/npm/@fontsource-variable/readex-pro@5/index.css"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => {}))))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("map-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  if (req.mode === "navigate") {
    e.respondWith(caches.open(C).then(c => {
      const t = new Promise(res => setTimeout(() => res(null), 3500));
      const net = fetch(req, { cache: "no-store" }).then(r => { if (r && r.ok) c.put("./index.html", r.clone()); return r; }).catch(() => null);
      return Promise.race([net, t]).then(r => r || c.match("./index.html")).then(r => r || net);
    }));
    return;
  }
  e.respondWith(caches.open(C).then(c => c.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone()); return r; }).catch(() => hit);
    if (hit) { e.waitUntil(net); return hit; } return net;
  })));
});
