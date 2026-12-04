const SHELL = 'niusha-shell-v2-' + self.registration.scope;
const files = ['./','index.html','styles.css','app.js','config.js','gemini.js','i18n.js','microphone.js','offline-models.js','shenava-worker.js','shenava.js','speech-text.js','speech.js','storage.js','tiny-ava.js','tiny-ava-worker.js','vendor/vue-3.5.46.global.prod.js','vendor/vazirmatn.woff2'];
const urls = new Set(files.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache =>
    cache.addAll(files.map(path => new Request(path, { cache: 'reload' })))
  ).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.delete('niusha-shell-v1-' + self.registration.scope).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !urls.has(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(request);
    if (hit) return hit;
    return fetch(request);
  })());
});
