// Keeps the app shell available offline. API calls always go to the network so scores stay live.
// The page and other files: network first, the cached copy when offline or when the network answers with an
// error. Built files under /assets/ have the content's hash in their names, so they come from the cache first
// and are kept in a cache of their own, which drops the files the current build no longer uses.
const SHELL = 'courtside-shell-v3';
// Where the app lives: '/' on Vercel, '/courtside/' on GitHub Pages. Every path below is under it.
const BASE = new URL(self.registration.scope).pathname;
const at = (path) => BASE + String(path).replace(/^\//, '');
const ASSETS = 'courtside-assets-v1';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll([BASE, at('manifest.webmanifest'), at('apple-touch-icon.png')])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Built file names (Game-B1x2y3z4.js) mentioned in a page or script.
const ASSET_NAME = /[\w.-]+-[\w-]{8}\.(?:js|css|png|svg|woff2?)/g;
const namesIn = (text) => new Set(text.match(ASSET_NAME) || []);

// After a fresh copy of the page: keep the files it loads and every file its scripts mention (the lazy
// pages and their shared pieces), and delete the rest, which belong to earlier builds.
async function pruneAssets(html) {
  const keep = namesIn(html);
  const cache = await caches.open(ASSETS);
  for (const name of [...keep].filter((n) => n.endsWith('.js'))) {
    let res = await cache.match(at(`assets/${name}`));
    if (!res) {
      res = await fetch(at(`assets/${name}`)).catch(() => null);
      if (!res?.ok) return; // can't tell what this build uses; leave everything
      await cache.put(at(`assets/${name}`), res.clone());
    }
    for (const n of namesIn(await res.clone().text())) keep.add(n);
  }
  if (keep.size < 2) return;
  for (const req of await cache.keys()) {
    const name = new URL(req.url).pathname.split('/').pop();
    if (!keep.has(name)) await cache.delete(req);
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || !url.pathname.startsWith(BASE)) return;
  if (url.pathname.startsWith(at('assets/'))) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              e.waitUntil(caches.open(ASSETS).then((c) => c.put(e.request, copy)));
            }
            return res;
          })
      )
    );
    return;
  }
  const page = e.request.mode === 'navigate';
  // The page always asks GitHub past the HTTP cache (it says to keep pages 10 minutes), so a release shows at once.
  e.respondWith(
    (page ? fetch(e.request.url, { cache: 'no-store', credentials: 'same-origin' }) : fetch(e.request))
      .then((res) => {
        if (!res.ok) return caches.match(e.request).then((r) => r || res);
        const copy = res.clone();
        e.waitUntil(caches.open(SHELL).then((c) => c.put(e.request, copy)));
        if (page) {
          const html = res.clone();
          e.waitUntil(html.text().then(pruneAssets).catch(() => {}));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match(BASE)))
  );
});

// Push notifications from api/scoreboard?push=tick (lib/push.js): { title, body, url, tag }.
self.addEventListener('push', (e) => {
  let msg = {};
  try {
    msg = e.data ? e.data.json() : {};
  } catch {
    msg = { title: 'Courtside', body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(msg.title || 'Courtside', {
      body: msg.body || '',
      tag: msg.tag,
      icon: at('icon-192.png'),
      badge: at('icon-192.png'),
      data: { url: msg.url || '/' },
    })
  );
});

// Tapping one opens its game: in the open app if there is one, else a fresh launch.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // Game links come as '/#/nfl/game/1', from the app's own folder.
  const url = new URL(at(e.notification.data?.url || ''), self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const win = list[0];
      if (win) {
        await win.focus();
        try {
          await win.navigate(url);
        } catch {
          win.postMessage({ type: 'open', url });
        }
        return;
      }
      return self.clients.openWindow(url);
    })
  );
});
