// Keeps the screen on during a conversation. The browser drops the lock whenever the page is
// hidden, so it is requested again when the page returns. Unsupported browsers are left alone.
export function createWakeLock() {
  let wanted = false;
  let requesting = false;
  let lock;

  async function acquire() {
    if (!wanted || lock || requesting || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    requesting = true;
    try {
      const acquired = await navigator.wakeLock.request('screen');
      if (!wanted) {
        await acquired.release();
        return;
      }
      lock = acquired;
      acquired.addEventListener('release', () => { if (lock === acquired) lock = undefined; });
    } catch {
      // Refused, for example in battery saver. The conversation works without it.
    } finally {
      requesting = false;
    }
  }

  document.addEventListener('visibilitychange', acquire);

  return function keepAwake(active) {
    wanted = active;
    if (active) return acquire();
    const held = lock;
    lock = undefined;
    return held?.release().catch(() => {});
  };
}
