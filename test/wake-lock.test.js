import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the screen lock follows the conversation and returns after the page was hidden', async t => {
  const page = new EventTarget();
  page.visibilityState = 'visible';
  const locks = [];
  let refuse = false;
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.document = page;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: {
    async request() {
      if (refuse) throw new DOMException('Battery saver', 'NotAllowedError');
      const lock = new EventTarget();
      lock.release = async () => { lock.released = true; lock.dispatchEvent(new Event('release')); };
      locks.push(lock);
      return lock;
    },
  } } });
  t.after(() => {
    delete globalThis.document;
    Object.defineProperty(globalThis, 'navigator', previousNavigator);
  });
  const { createWakeLock } = await import('../docs/wake-lock.js');
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const show = async state => {
    page.visibilityState = state;
    page.dispatchEvent(new Event('visibilitychange'));
    await settle();
  };
  const keepAwake = createWakeLock();
  await show('visible');
  assert.equal(locks.length, 0);

  await keepAwake(true);
  assert.equal(locks.length, 1);
  await locks[0].release();
  await show('hidden');
  assert.equal(locks.length, 1);
  await show('visible');
  assert.equal(locks.length, 2);
  await keepAwake(false);
  assert.equal(locks[1].released, true);
  await show('visible');
  assert.equal(locks.length, 2);

  // Pausing while the request is pending must not leave the screen locked on.
  const pending = keepAwake(true);
  keepAwake(false);
  await pending;
  assert.equal(locks[2].released, true);

  refuse = true;
  await keepAwake(true);
  assert.equal(locks.length, 3);
  delete navigator.wakeLock;
  await keepAwake(true);
});
