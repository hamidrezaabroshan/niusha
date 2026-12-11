// Service worker: caches the app shell for offline launch. Keep this filename:
// installed copies check this URL for updates.

const start = new URL(self.registration.scope);
const shellCache = 'niusha-shell-v12-' + start.href;
const paths = [
  './', 'app.js', 'audio-player.js', 'browser-recognition-profile.js', 'browser-speech.js', 'captions.js', 'config.js', 'conversation.js',
  'gemini.js', 'gemini-key.js', 'gemini-live.js', 'i18n.js', 'keyboard.js', 'microphone.js', 'pcm-worklet.js',
  'offline-models.js', 'pwa.js', 'reply-speech.js', 'rewrites.js', 'shenava.js', 'shenava-worker.js',
  'speech-text.js', 'storage.js', 'styles.css', 'tiny-ava.js', 'tiny-ava-worker.js', 'manifest.webmanifest', 'icon-192.png',
  'icon-512.png', 'vendor/vue-3.5.46.global.prod.js', 'vendor/vazirmatn.woff2',
];
const urls = new Set(paths.map(path => new URL(path, start).href));
let refreshing;
let refreshedAt = 0;

function refreshShell() {
  if (refreshing) return refreshing;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  refreshing = (async () => {
    const cache = await caches.open(shellCache);
    // Cache.addAll publishes the new files together after all requests succeed.
    await cache.addAll([...urls].map(url => new Request(url, { cache: 'reload', signal: controller.signal })));
    refreshedAt = Date.now();
  })().finally(() => {
    clearTimeout(timer);
    refreshing = undefined;
  });
  return refreshing;
}

self.addEventListener('install', event => {
  event.waitUntil(refreshShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.delete('niusha-shell-v1-' + start.href),
    caches.delete('niusha-shell-v2-' + start.href),
    caches.delete('niusha-shell-v3-' + start.href),
    caches.delete('niusha-shell-v4-' + start.href),
    caches.delete('niusha-shell-v5-' + start.href),
    caches.delete('niusha-shell-v6-' + start.href),
    caches.delete('niusha-shell-v7-' + start.href),
    caches.delete('niusha-shell-v8-' + start.href),
    caches.delete('niusha-shell-v9-' + start.href),
    caches.delete('niusha-shell-v10-' + start.href),
    caches.delete('niusha-shell-v11-' + start.href),
  ]).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (event.data !== 'refresh-app' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil(refreshShell().then(
    () => port.postMessage(true),
    () => port.postMessage(false)
  ));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const appNavigation = request.mode === 'navigate' && url.origin === start.origin
    && (url.pathname === start.pathname || url.pathname === start.pathname + 'index.html');
  if (!appNavigation && !urls.has(url.href)) return;

  event.respondWith((async () => {
    // A manual refresh has already fetched the files immediately before reloading.
    if (appNavigation && Date.now() - refreshedAt > 2000) {
      await refreshShell().catch(() => {});
    }
    const hit = await caches.match(appNavigation ? start.href : url.href, { cacheName: shellCache });
    return hit ?? fetch(request);
  })());
});
