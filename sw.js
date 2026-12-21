// Warehouse in Paphos – service worker: offline shell + push notifications.
const CACHE = "wp-v30";
const SHELL = ["./", "index.html", "styles.css", "app.js", "config.js", "manifest.webmanifest", "icons/icon-192.png", "icons/favicon.png", "icons/header.svg", "vendor/supabase-2.120.1.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first for our own files (so updates arrive at once), cache as fallback when offline.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.endsWith("/version.json")) return;
  e.respondWith(
    (e.request.mode === "navigate" ? fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }) : fetch(e.request, { cache: "no-cache" })).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Europlumb's Warehouse in Paphos", body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    let title = d.title || "Europlumb's Warehouse in Paphos";
    let body = d.body || "";
    let count = 1;
    if (d.kind === "move" && !d.edit) {
      // Join several moves from the same person into one notification: "3 new moves from Agapios".
      const old = await self.registration.getNotifications({ tag: d.tag });
      if (old.length) {
        count = (old[0].data && old[0].data.count || 1) + 1;
        title = `${count} new moves from ${d.from}`;
        body = `Latest: ${body}`;
      }
    }
    await self.registration.showNotification(title, {
      body, tag: d.tag || undefined, renotify: true,
      icon: "icons/icon-192.png", badge: "icons/favicon.png",
      requireInteraction: d.kind === "low" || d.kind === "odd",
      data: { count, kind: d.kind },
    });
    const wins = await self.clients.matchAll({ type: "window" });
    wins.forEach((w) => w.postMessage({ type: "refresh" }));
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) { w.postMessage({ type: "refresh" }); return w.focus(); } }
    return self.clients.openWindow("./");
  })());
});
