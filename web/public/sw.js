// Lets the site open without internet: newest version when online, the last one seen when not.
const CACHE = 'site-10';
const FILES = ['/', '/style.css', '/app.js', '/theme.js', '/store.js', '/calc.js', '/backup.js', '/icons.js', '/icon.svg', '/icon-192.png', '/manifest.webmanifest', '/fonts/font.css',
  '/fonts/plus-jakarta-sans-latin-wght-normal.woff2', '/fonts/plus-jakarta-sans-latin-ext-wght-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (!saved) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    // On a very slow connection, open the saved copy after three seconds.
    return Promise.race([fresh.catch(() => saved), new Promise(r => setTimeout(r, 3000, saved))]);
  })());
});
