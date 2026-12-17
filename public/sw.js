// Lets the website open without a connection. It keeps the page files only: never anything from
// the server, so no personal or health information is stored here.
const CACHE = "takehealth-shell-v1";
const HASHED = /^\/assets\/.*-[\w-]{8}\.(js|css|png|jpg|jpeg|svg|woff2?)$/;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("/index.html")).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // The newest page when there is a connection, the saved one when there is not.
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put("/index.html", copy)));
          }
          return res;
        })
        .catch(() => caches.match("/index.html")),
    );
    return;
  }

  // These names change whenever the contents do, so a saved one is never out of date.
  if (HASHED.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) =>
        hit ??
        fetch(request).then((res) => {
          // A missing file is answered with the home page, which must not be saved in its place.
          if (res.ok && !res.headers.get("content-type")?.includes("text/html")) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
          }
          return res;
        }),
      ),
    );
  }
});
