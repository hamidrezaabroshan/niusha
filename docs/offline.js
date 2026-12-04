const SHELL = 'niusha-shell-v1-' + self.registration.scope;
const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const files = ['./','index.html','styles.css','app.js','config.js','gemini.js','i18n.js','microphone.js','shenava-worker.js','shenava.js','speech-text.js','speech.js','storage.js','tiny-ava.js','tiny-ava-worker.js','vendor/vue-3.5.46.global.prod.js','vendor/vazirmatn.woff2'];
const urls = new Set(files.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(files)));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || (!urls.has(request.url) && !request.url.startsWith(runtime))) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') await cache.put(request, response.clone());
    return response;
  })());
});
