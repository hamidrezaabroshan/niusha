import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canVibrate, useVibration } from '../docs/vibration.js';

test('vibrates for new speech after a quiet spell and for stopped captions, only when turned on', t => {
  const patterns = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const device = { maxTouchPoints: 5, vibrate: pattern => patterns.push(pattern) };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: device });
  t.after(() => Object.defineProperty(globalThis, 'navigator', descriptor));
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const enabled = { value: true };
  const { speechChanged, captionsStopped } = useVibration(enabled);

  speechChanged('speakingNow', 'listening');
  assert.equal(patterns.length, 1);
  speechChanged('listening', 'speakingNow');
  t.mock.timers.tick(2000);
  speechChanged('speakingNow', 'listening');
  assert.equal(patterns.length, 1);
  speechChanged('listening', 'speakingNow');
  t.mock.timers.tick(5000);
  speechChanged('soundDetected', 'listening');
  assert.equal(patterns.length, 1);
  speechChanged('speakingNow', 'soundDetected');
  assert.equal(patterns.length, 2);
  captionsStopped();
  assert.deepEqual(patterns.at(-1), [400, 150, 400]);

  enabled.value = false;
  captionsStopped();
  assert.equal(patterns.length, 3);
  device.maxTouchPoints = 0;
  assert.equal(canVibrate(), false);
});
