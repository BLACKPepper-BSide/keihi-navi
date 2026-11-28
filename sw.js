const CACHE = 'keihi-navi-v1.1.2-paw-header:' + self.registration.scope;
const ASSETS = ['./','./index.html','./styles.css','./app.js','./manifest.webmanifest','./icon-paw-192.png','./icon-paw-512.png','./icon-paw-maskable-512.png'];
const assetUrls = new Set(ASSETS.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !assetUrls.has(event.request.url)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(event.request) || Response.error();
  }));
});
