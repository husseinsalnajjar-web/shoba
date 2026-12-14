// خريطة الكلية: تنحفظ كاملة على الجهاز من أول فتحة، وبعدها تفتح فوراً وبدون نت
const C = "map-v10";
const FILES = ["./", "./index.html", "./ground.jpg", "./first.jpg", "../icon-192.png",
  "https://cdn.jsdelivr.net/npm/@fontsource-variable/readex-pro@5/index.css"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => {}))))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("map-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const key = req.mode === "navigate" ? "./index.html" : req;
  e.respondWith(caches.open(C).then(c => c.match(key, { ignoreSearch: req.mode === "navigate" }).then(hit => {
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === "opaque")) c.put(key, r.clone()); return r; }).catch(() => hit);
    if (hit) { e.waitUntil(net); return hit; } return net;
  })));
});
