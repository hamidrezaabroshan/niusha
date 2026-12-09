import test from 'node:test';
import assert from 'node:assert/strict';

// Web Speech behaves differently by browser and system. These tests check the profile chosen
// for each one and the paths that only some browsers take.
test('browser captions adapt to the browser and system', async t => {
  let userAgent;
  let vendor;
  let touchPoints;
  let engine;
  let attempts = 0;
  const proto = Object.getPrototypeOf(navigator);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.getter(proto, 'userAgent', () => userAgent);
  Object.defineProperty(navigator, 'vendor', { configurable: true, get: () => vendor });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => touchPoints });
  const reset = () => {
    userAgent = 'Windows NT';
    vendor = 'Google Inc.';
    touchPoints = 0;
    delete navigator.userAgentData;
    delete navigator.brave;
  };
  globalThis.webkitSpeechRecognition = class {
    constructor() { engine = this; }
    start() { attempts++; }
    stop() {}
    abort() {}
  };
  try {
    const { browserCaptions, speechPlatform } = await import('../docs/browser-speech.js?platform');

    await t.test('profile per browser', () => {
      const cases = [
        ['desktop Chrome', { agent: 'Windows NT Chrome/140' }, { name: 'desktop', continuous: true, retryNetwork: true }],
        ['Android Chrome', { agent: 'Linux; Android 15 Chrome/140' }, { name: 'android', continuous: false, retryNetwork: false }],
        ['Android desktop site', { agent: 'X11; Linux x86_64 Chrome/140', touch: 5 }, { name: 'android', continuous: false }],
        ['Linux desktop', { agent: 'X11; Linux x86_64 Chrome/140' }, { name: 'desktop', continuous: true }],
        ['Chromebook touch', { agent: 'X11; CrOS x86_64 Chrome/140', touch: 10 }, { name: 'desktop', continuous: true }],
        ['iPhone', { agent: 'iPhone; CPU iPhone OS 18_0 Safari', vendor: 'Apple Computer, Inc.' }, { name: 'ios', continuous: false, retryNetwork: true }],
        ['iPad desktop mode', { agent: 'Macintosh; Intel Mac OS X Safari', vendor: 'Apple Computer, Inc.', touch: 5 }, { name: 'ios', continuous: false }],
        ['Mac Safari', { agent: 'Macintosh; Intel Mac OS X Version/18 Safari', vendor: 'Apple Computer, Inc.' }, { name: 'safari', continuous: false }],
        ['Mac Chrome', { agent: 'Macintosh; Intel Mac OS X Chrome/140 Safari', vendor: 'Google Inc.' }, { name: 'desktop', continuous: true }],
        ['Opera', { agent: 'Windows NT Chrome/140 OPR/120' }, { name: 'desktop', noService: true, retryNetwork: false, audioTrack: false }],
      ];
      for (const [label, { agent, vendor: vendorName, touch }, expected] of cases) {
        reset();
        userAgent = agent;
        if (vendorName) vendor = vendorName;
        touchPoints = touch ?? 0;
        const profile = speechPlatform();
        for (const [key, value] of Object.entries(expected)) assert.equal(profile[key], value, `${label} ${key}`);
      }
      reset();
      navigator.brave = {};
      assert.equal(speechPlatform().noService, true, 'Brave');
      reset();
      Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { mobile: true, brands: [] } });
      assert.equal(speechPlatform().continuous, false, 'mobile client hint');
      reset();
    });

    await t.test('a browser without a speech service reports it at once', async () => {
      reset();
      navigator.brave = {};
      const session = new AbortController();
      const errors = [];
      await browserCaptions('en-US', {
        connecting() {}, ready() {}, interim() {}, final() {},
        error(code) { errors.push(code); session.abort(); },
      }, session.signal);
      const before = attempts;
      engine.onerror({ error: 'network' });
      engine.onend();
      t.mock.timers.tick(10_000);
      assert.deepEqual(errors, ['recognition_browser']);
      assert.equal(attempts, before);
      reset();
    });

    await t.test('listening pauses while the page is hidden and resumes when shown', async () => {
      reset();
      userAgent = 'Linux; Android 15';
      const target = new EventTarget();
      let visibility = 'visible';
      Object.defineProperty(target, 'visibilityState', { get: () => visibility });
      globalThis.document = target;
      const session = new AbortController();
      const statuses = [];
      const errors = [];
      const stop = await browserCaptions('fa-IR', {
        connecting: value => statuses.push(value ?? 'connecting'),
        ready: () => statuses.push('listening'),
        interim() {}, final() {},
        error(code) { errors.push(code); session.abort(); },
        ended: () => session.abort(),
      }, session.signal);
      engine.onstart();
      engine.onaudiostart();
      const before = attempts;
      // The phone takes the microphone away when the app goes to the background.
      visibility = 'hidden';
      engine.onerror({ error: 'audio-capture' });
      engine.onend();
      t.mock.timers.tick(30_000);
      assert.equal(attempts, before);
      assert.deepEqual(errors, []);
      assert.equal(statuses.at(-1), 'reconnecting');
      visibility = 'visible';
      target.dispatchEvent(new Event('visibilitychange'));
      assert.equal(attempts, before + 1);
      engine.onstart();
      engine.onaudiostart();
      assert.equal(statuses.at(-1), 'listening');

      // A recognizer that starts while the page is hidden is recycled instead of failing.
      visibility = 'hidden';
      engine.onend();
      visibility = 'visible';
      t.mock.timers.tick(0);
      const restarted = attempts;
      engine.onstart();
      visibility = 'hidden';
      t.mock.timers.tick(12_000);
      assert.deepEqual(errors, []);
      visibility = 'visible';
      target.dispatchEvent(new Event('visibilitychange'));
      assert.equal(attempts, restarted + 1);

      // Stop while waiting for the page ends listening and nothing restarts later.
      engine.onaudiostart();
      visibility = 'hidden';
      engine.onend();
      stop();
      assert.equal(session.signal.aborted, true);
      visibility = 'visible';
      target.dispatchEvent(new Event('visibilitychange'));
      assert.equal(attempts, restarted + 1);
      assert.deepEqual(errors, []);
    });
  } finally {
    delete globalThis.webkitSpeechRecognition;
    delete globalThis.document;
    delete navigator.vendor;
    delete navigator.maxTouchPoints;
    delete navigator.brave;
    t.mock.timers.reset();
  }
});
