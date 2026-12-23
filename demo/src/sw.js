// Service worker. Shell: cache first. data/: stale-while-revalidate. build-info.json: network first.
// The cache name carries the build id, so a new build replaces the old cache on activate.
const BUILD = "__BUILT_FROM__";
const CACHE = "iddata-" + BUILD;
// The build fills SCAN with the scan view files and the decoder (wasm), so #/scan works offline after the first visit.
const SCAN = [/*__SCAN_FILES__*/];
const SHELL = ["./", "index.html", "app.css", "app.js", "views.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "data/index.json", "data/build-info.json"].concat(SCAN);

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("iddata-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  const isBuildInfo = url.pathname.endsWith("/data/build-info.json");
  const isData = url.pathname.includes("/data/");
  if (isBuildInfo) {
    e.respondWith(fetch(req, { cache: "no-store" }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; }).catch(() => caches.match(req)));
  } else if (isData) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || new Response("", { status: 504, statusText: "not saved for offline use" });
    }));
  } else {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
  }
});
