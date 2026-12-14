// Service worker for the installable games (PWA). Each game page registers it with its own folder as the scope
// (here /zh/blocks/ and /en/blocks/), so every app keeps its own cache.
// - The page: network first (so updates arrive), falling back to the cached copy when offline.
// - Build files under /_astro/ (names change when the content does): cache first. On install, the page's build
//   files are cached ahead, including files they load themselves (e.g. a web worker started by a script).
// - The app's manifest and icons: cached copy first, refreshed in the background.
// - /api/: network only (the games work without it).
const VERSION = "v1";
const SCOPE = new URL(self.registration.scope).pathname;          // e.g. /zh/blocks/
const PREFIX = "allcan-app:" + SCOPE + ":";
const CACHE = PREFIX + VERSION;

const astroRefs = (text) => text.match(/\/_astro\/[A-Za-z0-9._\-]+/g) || [];

async function precache() {
  const cache = await caches.open(CACHE);
  const page = self.registration.scope;
  const res = await fetch(page, { cache: "no-cache" });
  if (!res.ok) return;
  const html = await res.clone().text();
  await cache.put(page, res);
  const urls = new Set(astroRefs(html));
  // files referenced from the page's scripts (two levels is enough for a worker loaded by a script)
  for (let depth = 0; depth < 2; depth++) {
    for (const u of [...urls].filter((u) => u.endsWith(".js"))) {
      try { const r = await fetch(u); if (r.ok) astroRefs(await r.text()).forEach((x) => urls.add(x)); } catch {}
    }
  }
  // the manifest and the icons it lists, plus the apple-touch-icon
  const man = html.match(/rel="manifest" href="([^"]+)"/), apple = html.match(/rel="apple-touch-icon" href="([^"]+)"/);
  if (apple) urls.add(apple[1]);
  if (man) {
    urls.add(man[1]);
    try { const m = await (await fetch(man[1])).json(); (m.icons || []).forEach((i) => urls.add(i.src)); } catch {}
  }
  await Promise.all([...urls].map((u) => cache.add(u).catch(() => {})));
}

self.addEventListener("install", (e) => { e.waitUntil(precache()); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      // this app's older versions, and the cache of the first (blocks-only) version of this worker
      if ((k.startsWith(PREFIX) && k !== CACHE) || k.startsWith("allcan-blocks-")) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && url.pathname === SCOPE) (await caches.open(CACHE)).put(self.registration.scope, res.clone());
        return res;
      } catch {
        return (await caches.match(self.registration.scope, { cacheName: CACHE })) || Response.error();
      }
    })());
    return;
  }
  if (url.pathname.startsWith("/_astro/")) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
    return;
  }
  if (/\.(png|webmanifest)$/.test(url.pathname)) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      const net = fetch(req).then(async (res) => { if (res.ok) (await caches.open(CACHE)).put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })());
  }
});
