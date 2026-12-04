const registration = navigator.serviceWorker?.register(new URL('./offline.js', import.meta.url), {
  updateViaCache: 'none',
}).catch(() => null);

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

export async function refreshAppFiles() {
  const installed = await registration;
  const worker = navigator.serviceWorker?.controller ?? installed?.active;
  if (!worker) return false;

  const { port1, port2 } = new MessageChannel();
  return new Promise(resolve => {
    function finish(result) {
      clearTimeout(timer);
      port1.close();
      resolve(result);
    }
    const timer = setTimeout(() => finish(false), 7000);
    port1.onmessage = event => finish(event.data === true);
    try {
      worker.postMessage('refresh-app', [port2]);
    } catch {
      finish(false);
    }
  });
}
