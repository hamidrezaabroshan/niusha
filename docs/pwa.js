let installPrompt;
addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});

export async function offerAppInstallation() {
  if (!installPrompt) return false;
  const prompt = installPrompt;
  installPrompt = undefined;
  await prompt.prompt();
  return true;
}

// Registration checks for a new worker on launch. Also support long-lived tabs,
// installed apps returning from the background and first launches with no network.
export function monitorAppUpdates(onStatus, onUpdate) {
  const workers = navigator.serviceWorker;
  if (!workers) {
    onStatus('shellUnavailable');
    return;
  }
  let controller = workers.controller;
  let registration;
  let checking = false;
  let retry = false;
  let lastCheck = 0;
  function controlled() {
    const next = workers.controller;
    if (!next || next === controller) return;
    const replaced = Boolean(controller);
    controller = next;
    onStatus('shellReady');
    if (replaced) onUpdate();
  }
  workers.addEventListener('controllerchange', controlled);
  if (controller) onStatus('shellReady');

  async function check(force = false) {
    if (checking) {
      if (force) retry = true;
      return;
    }
    if (!force && Date.now() - lastCheck < 60_000) return;
    checking = true;
    lastCheck = Date.now();
    try {
      registration ??= await workers.register(new URL('./offline.js', import.meta.url), {
        updateViaCache: 'none',
      });
      // register() can return the existing registration without fetching the script.
      if (workers.controller && !registration.installing) await registration.update();
      const installing = registration.installing;
      if (installing) {
        installing.addEventListener('statechange', () => {
          if (installing.state === 'redundant' && !workers.controller) {
            registration = undefined;
            onStatus('shellUnavailable');
          }
        });
      }
      controlled();
    } catch {
      registration = undefined;
      if (!workers.controller) onStatus('shellUnavailable');
    } finally {
      checking = false;
      if (retry) {
        retry = false;
        void check(true);
      }
    }
  }
  void check(true);
  addEventListener('online', () => check(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void check();
  });
  setInterval(() => {
    if (!document.hidden && navigator.onLine) void check();
  }, 15 * 60_000);
}

// The site moves from /niusha/ to /coda/ when the repository is renamed. Installed copies keep
// opening the old address from their cache, so they look for the new one and move there.
// Both addresses share one origin, so saved data and speech models stay available.
export async function findNewAddress() {
  if (!location.pathname.startsWith('/niusha/')) return undefined;
  try {
    const address = new URL('/coda/', location.origin);
    const response = await fetch(new URL('manifest.webmanifest', address), { cache: 'no-store' });
    return response.ok && (await response.json()).name === 'Coda' ? address.href : undefined;
  } catch {
    return undefined;
  }
}
