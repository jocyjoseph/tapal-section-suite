const CACHE_NAME = "tapal-suite-v46";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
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
  "./js/delivery-save.js"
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
  if (e.request.url.includes("script.google.com")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
