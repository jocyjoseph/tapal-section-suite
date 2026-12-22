const CACHE_NAME = "tapal-suite-v69";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./doc-capture.css",
  "./manifest.json",
  "./icon_192.png",
  "./icon_512.png",
  "./js/config.js",
  "./js/api.js",
  "./js/postage.js",
  "./js/address.js",
  "./js/address-calls.js",
  "./js/address-print.js",
  "./js/delivery.js",
  "./js/delivery-trip.js",
  "./js/delivery-report.js",
  "./js/delivery-lists.js",
  "./js/delivery-relay.js",
  "./js/delivery-save.js",
  "./js/india-post-validator.js",
  "./js/barcode-engine.js",
  "./js/barcode-scanner.js",
  "./js/doc-capture-store.js",
  "./js/doc-capture.js"
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS).catch(() => {}))
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const reqUrl = new URL(e.request.url);
  if (reqUrl.protocol !== "http:" && reqUrl.protocol !== "https:") return;
  if (reqUrl.hostname.includes("script.google.com") || reqUrl.hostname.includes("script.googleusercontent.com")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && reqUrl.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});