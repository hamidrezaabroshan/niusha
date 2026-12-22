import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the phone layout follows the visible height but ignores pinch zoom', async t => {
  const target = values => Object.assign(new EventTarget(), values);
  const query = target({ matches: true });
  const viewport = target({ height: 640, scale: 1 });
  const root = { classes: new Set(), height: '' };
  globalThis.Vue = { ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }) };
  globalThis.matchMedia = () => query;
  globalThis.visualViewport = viewport;
  globalThis.document = { documentElement: {
    style: { setProperty: (_name, value) => { root.height = value; } },
    classList: { toggle: (name, on) => { if (on) root.classes.add(name); else root.classes.delete(name); } },
  } };
  t.after(() => {
    for (const name of ['Vue', 'matchMedia', 'visualViewport', 'document']) delete globalThis[name];
  });
  const { indicatorState, usePhoneLayout } = await import('../docs/phone-layout.js');
  const { phone, shortScreen } = usePhoneLayout();
  assert.deepEqual([phone.value, shortScreen.value, root.height, root.classes.has('phone')], [true, false, '640px', true]);

  const resize = values => {
    Object.assign(viewport, values);
    viewport.dispatchEvent(new Event('resize'));
  };
  resize({ height: 320, scale: 2 });
  assert.equal(root.height, '640px');
  resize({ height: 360, scale: 1 });
  assert.deepEqual([shortScreen.value, root.height], [true, '360px']);

  query.matches = false;
  query.dispatchEvent(new Event('change'));
  assert.deepEqual([phone.value, shortScreen.value, root.classes.has('phone')], [false, false, false]);

  assert.deepEqual(['micOff', 'connecting', 'reconnecting', 'listening', 'listeningWhileReading', 'soundDetected', 'speakingNow']
    .map(indicatorState), ['off', 'busy', 'busy', 'ready', 'ready', 'sound', 'speech']);
});
