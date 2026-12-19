// ConcreteCare Terreno — Offline-First Service Worker
const CACHE_NAME = "cc-terreno-shell-v15";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/db.js",
  "/sync.js",
  "/manifest.json",
  "/icon.svg",
  "/logo.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never cache API sync calls
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Only handle GET requests for our own origin
  if (event.request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  // App shell: Cache-First with background refresh when online
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => cached || caches.match("/index.html"));

      return cached || networkFetch;
    })
  );
});
