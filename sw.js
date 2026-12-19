// Network first, so updates show up right away. Offline falls back to the stored copy of this site's own files.
const CACHE = "every-conv-v1";
const FILES = ["./", "index.html", "style.css", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r).then((resp) => { const copy = resp.clone(); caches.open(CACHE).then((c) => c.put(r, copy)); return resp; }).catch(() => caches.match(r).then((m) => m || caches.match("index.html"))));
});
