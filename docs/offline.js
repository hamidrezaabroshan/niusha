// Service worker: caches the app shell for offline launch. Keep this filename:
// installed copies check this URL for updates.

const start = new URL(self.registration.scope);
// Increment for every app release. The previous shell stays intact if installation fails.
const release = 23;
const shellCache = 'coda-shell-v' + release + '-' + start.href;
const paths = [
  './', 'app.js', 'audio-player.js', 'browser-recognition-profile.js', 'browser-speech.js', 'captions.js', 'config.js', 'conversation.js',
  'gemini.js', 'gemini-key.js', 'gemini-live.js', 'history.js', 'i18n.js', 'keyboard.js', 'microphone.js', 'pcm-worklet.js', 'vibration.js',
  'offline-models.js', 'onboarding.js', 'phone-layout.js', 'pwa.js', 'quick-replies.js', 'reply-speech.js', 'rewrites.js', 'shenava.js', 'shenava-worker.js',
  'speech-text.js', 'storage.js', 'styles.css', 'tiny-ava.js', 'tiny-ava-worker.js', 'manifest.webmanifest', 'icon-192.png',
  'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'vendor/vue-3.5.46.global.prod.js', 'vendor/vazirmatn.woff2', 'wake-lock.js',
];
const urls = new Set(paths.map(path => new URL(path, start).href));

async function refreshShell() {
  const cache = await caches.open(shellCache);
  // One atomic batch. Never overwrite a working shell with an incomplete download.
  await cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })));
}

self.addEventListener('install', event => {
  event.waitUntil(refreshShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    for (let version = 1; version < release; version++) {
      // Releases up to 20 used the app's former name.
      const name = version <= 20 ? 'niusha' : 'coda';
      await caches.delete(name + '-shell-v' + version + '-' + start.href);
    }
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const appNavigation = request.mode === 'navigate' && url.origin === start.origin
    && (url.pathname === start.pathname || url.pathname === start.pathname + 'index.html');
  if (!appNavigation && !urls.has(url.href)) return;

  event.respondWith((async () => {
    const hit = await caches.match(appNavigation ? start.href : url.href, { cacheName: shellCache });
    return hit ?? fetch(request);
  })());
});
