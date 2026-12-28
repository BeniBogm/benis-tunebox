// Keeps a copy of the app on the phone so it opens without internet.
// Change VERSION whenever any app file changes. Songs are stored elsewhere and are never touched here.
const VERSION = 'ae7e380cf2';
const CACHE = `benis-tunebox-${VERSION}`;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/background.js', 'js/cover.js', 'js/db.js', 'js/editor.js', 'js/extract.js', 'js/player.js', 'js/queue.js',
  'soundtest.html', 'js/soundtest.js',
  'js/stats-screen.js', 'js/stats.js', 'js/trim.js', 'js/ui.js',
  'vendor/mediabunny/mediabunny.min.mjs',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // All or nothing: if one file fails, the old version stays in charge.
    await cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('benis-tunebox-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(event.request, { ignoreSearch: true }) ?? fetch(event.request);
  })());
});
