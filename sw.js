// Keeps a copy of the app on the phone so it opens without internet.
// Change VERSION whenever any app file changes. Songs are stored elsewhere and are never touched here.
const VERSION = '6d3c593448';
const CACHE = `benis-tunebox-${VERSION}`;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/background.js', 'js/bass.js', 'js/cover.js', 'js/db.js', 'js/editor.js', 'js/extract.js', 'js/player.js', 'js/queue.js', 'js/shared-screen.js', 'js/shared.js',
  'js/stats-screen.js', 'js/stats.js', 'js/trim.js', 'js/ui.js', 'js/update.js',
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
  const cover = url.pathname.match(/\/cover\/([\w-]+)$/);
  if (cover) return event.respondWith(songCover(cover[1]));
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(event.request, { ignoreSearch: true }) ?? fetch(event.request);
  })());
});

// The lock screen wants covers at a normal address, but they only exist on this phone.
async function songCover(id) {
  const cover = await new Promise(resolve => {
    const request = indexedDB.open('benis-tunebox');
    request.onupgradeneeded = () => request.transaction.abort();      // nothing saved yet: do not make an empty one
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const ask = db.transaction('covers').objectStore('covers').get(id);
        ask.onsuccess = () => resolve(ask.result);
        ask.onerror = () => resolve(null);
      } catch { resolve(null); }
      db.close();       // waits for the answer first
    };
  });
  if (!cover) return new Response(null, { status: 404 });
  return new Response(cover.buffer, { headers: { 'Content-Type': cover.type, 'Cache-Control': 'no-store' } });
}
