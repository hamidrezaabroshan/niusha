import test from 'node:test';
import assert from 'node:assert/strict';

// Android Chrome hears one utterance per recognizer. These tests drive a fake recognizer
// through the session endings a phone produces and check that listening stays on.
test('Android browser captions reconnect across silence, late finals and repeated failures', async t => {
  let engine;
  let attempts = 0;
  let stops = 0;
  let aborts = 0;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.getter(Object.getPrototypeOf(navigator), 'userAgent', () => 'Linux; Android 15');
  globalThis.webkitSpeechRecognition = class {
    constructor() { engine = this; }
    start(...inputs) {
      assert.deepEqual(inputs, []);
      attempts++;
    }
    stop() { stops++; }
    abort() { aborts++; }
  };
  const final = transcript => ({ 0: { transcript }, isFinal: true });
  const interim = transcript => ({ 0: { transcript }, isFinal: false });

  function open(browserCaptions, overrides = {}) {
    const session = new AbortController();
    const state = { session, captions: [], statuses: [], ended: [], errors: [], notices: [], events: [] };
    const finish = browserCaptions('fa-IR', {
      connecting: value => state.statuses.push(value ?? 'connecting'),
      ready: () => state.statuses.push('listening'),
      interim() {},
      final: text => state.captions.push(text),
      notice: value => state.notices.push(value),
      diagnostic: (event, details) => state.events.push([event, details]),
      ended(notice) { state.ended.push(notice); session.abort(); },
      error(code) { state.errors.push(code); session.abort(); },
      ...overrides,
    }, session.signal);
    return { state, finish };
  }

  try {
    const { browserCaptions } = await import('../docs/browser-speech.js?android');

    await t.test('silence and empty sessions keep listening and show reconnecting', async () => {
      for (const ending of ['no-speech', 'nomatch', 'empty final', 'no audio']) {
        const { state, finish } = open(browserCaptions);
        await finish;
        engine.onstart();
        engine.onaudiostart();
        assert.equal(state.statuses.at(-1), 'listening');
        const first = attempts;
        // Android closes an empty single-utterance session after several seconds of silence.
        for (let round = 0; round < 10; round++) {
          if (ending !== 'no audio') {
            t.mock.timers.tick(6000);
            engine.onaudioend();
            assert.equal(state.statuses.at(-1), 'reconnecting');
          } else {
            t.mock.timers.tick(6000);
          }
          if (ending === 'no-speech') engine.onerror({ error: 'no-speech' });
          if (ending === 'nomatch') engine.onnomatch();
          if (ending === 'empty final') engine.onresult({ resultIndex: 0, results: [final('  ')] });
          engine.onend();
          assert.equal(state.statuses.at(-1), 'reconnecting');
          t.mock.timers.tick(0);
          assert.equal(attempts, first + round + 1, ending);
          engine.onstart();
          assert.equal(state.statuses.at(-1), 'reconnecting');
          engine.onaudiostart();
          assert.equal(state.statuses.at(-1), 'listening');
        }
        assert.deepEqual(state.ended, []);
        assert.deepEqual(state.errors, []);
        assert.deepEqual(state.captions, []);
        assert.equal(state.session.signal.aborted, false);
        state.session.abort();
      }
    });

    await t.test('speech across a restart is captioned in order and diagnostics show the gap', async () => {
      const { state, finish } = open(browserCaptions);
      await finish;
      engine.onaudiostart();
      engine.onresult({ resultIndex: 0, results: [interim('سلام')] });
      t.mock.timers.tick(1500);
      engine.onaudioend();
      engine.onresult({ resultIndex: 0, results: [final('سلام')] });
      t.mock.timers.tick(300);
      engine.onend();
      const restart = state.events.find(([event]) => event === 'restart scheduled')[1];
      assert.equal(restart.delayMs, 0);
      assert.equal(restart.caption, true);
      assert.equal(typeof restart.sinceAudioEndMs, 'number');
      t.mock.timers.tick(0);
      const second = engine;
      second.onaudiostart();
      const audioStart = state.events.filter(([event]) => event === 'audiostart').at(-1)[1];
      assert.equal(typeof audioStart.gapSinceAudioEndMs, 'number');
      second.onresult({ resultIndex: 0, results: [interim('خوبی')] });
      // The phone ends before the last words become final: keep them.
      second.onend();
      t.mock.timers.tick(0);
      engine.onaudiostart();
      engine.onresult({ resultIndex: 0, results: [final('ممنون')] });
      assert.deepEqual(state.captions, ['سلام', 'خوبی', 'ممنون']);
      const order = state.events.map(([event]) => event)
        .filter(event => ['audioend', 'end', 'restart scheduled', 'audiostart'].includes(event));
      assert.deepEqual(order.slice(0, 5), ['audiostart', 'audioend', 'end', 'restart scheduled', 'audiostart']);
      assert.deepEqual(state.ended, []);
      state.session.abort();
    });

    await t.test('a late final from an empty session is kept once, a duplicate is not', async () => {
      const { state, finish } = open(browserCaptions);
      await finish;
      engine.onaudiostart();
      t.mock.timers.tick(4000);
      engine.onaudioend();
      const empty = engine;
      // The end watchdog replaces the recognizer before the service sends its final result.
      t.mock.timers.tick(2000);
      t.mock.timers.tick(0);
      assert.notEqual(engine, empty);
      empty.onresult({ resultIndex: 0, results: [final('دیر رسید')] });
      empty.onresult({ resultIndex: 0, results: [final('دیر رسید')] });
      assert.deepEqual(state.captions, ['دیر رسید']);
      assert.ok(state.events.some(([event]) => event === 'late final result'));

      // A recognizer that already showed its words cannot add them again later.
      engine.onaudiostart();
      engine.onresult({ resultIndex: 0, results: [interim('بله')] });
      const captioned = engine;
      captioned.onend();
      t.mock.timers.tick(0);
      captioned.onresult({ resultIndex: 0, results: [final('بله')] });
      assert.deepEqual(state.captions, ['دیر رسید', 'بله']);
      state.session.abort();
      // Nothing is added after listening stops.
      empty.onresult({ resultIndex: 0, results: [final('پس از توقف')] });
      assert.deepEqual(state.captions, ['دیر رسید', 'بله']);
    });

    await t.test('a late caption keeps its turn order even after the next recognizer reports', async () => {
      let next = 1;
      const turns = [];
      const { state, finish } = open(browserCaptions, {
        reserveFinal: () => next++,
        final: (text, id = next++) => turns.push({ id, text }),
      });
      await finish;
      const earlier = engine;
      earlier.onaudiostart();
      t.mock.timers.tick(1500);
      earlier.onend();
      t.mock.timers.tick(0);
      engine.onaudiostart();
      engine.onresult({ resultIndex: 0, results: [final('Second')] });
      earlier.onresult({ resultIndex: 0, results: [final('First')] });
      assert.deepEqual(turns, [{ id: 2, text: 'Second' }, { id: 1, text: 'First' }]);
      state.session.abort();
    });

    await t.test('recognizers that end at once back off and then report a failure', async () => {
      const { state, finish } = open(browserCaptions);
      await finish;
      const first = attempts;
      const delays = [];
      for (let round = 0; round < 6; round++) {
        engine.onend();
        const { delayMs } = state.events.filter(([event]) => event === 'restart scheduled').at(-1)[1];
        delays.push(delayMs);
        t.mock.timers.tick(delayMs - 1);
        assert.equal(attempts, first + round);
        t.mock.timers.tick(1);
        assert.equal(attempts, first + round + 1);
      }
      assert.deepEqual(delays, [250, 500, 1000, 2000, 4000, 4000]);
      assert.deepEqual(state.errors, []);
      engine.onend();
      assert.deepEqual(state.errors, ['recognition_failed']);
      t.mock.timers.tick(10_000);
      assert.equal(attempts, first + 6);

      // A normal session resets the count.
      const next = open(browserCaptions);
      await next.finish;
      engine.onend();
      t.mock.timers.tick(250);
      engine.onaudiostart();
      t.mock.timers.tick(6000);
      engine.onend();
      const { delayMs, quickEnds } = next.state.events.filter(([event]) => event === 'restart scheduled').at(-1)[1];
      assert.deepEqual({ delayMs, quickEnds }, { delayMs: 0, quickEnds: 0 });
      next.state.session.abort();
    });

    await t.test('Stop during reconnect cancels the pending restart', async () => {
      for (const phase of ['waiting to restart', 'restarted before audio']) {
        const { state, finish } = open(browserCaptions);
        const stop = await finish;
        engine.onaudiostart();
        engine.onend();
        engine.onaudiostart();
        engine.onend();
        // Second quick end: a 500 ms restart is pending.
        if (phase === 'restarted before audio') t.mock.timers.tick(500);
        const before = { attempts, stops, aborts };
        stop();
        assert.deepEqual(state.ended, [undefined]);
        assert.equal(state.session.signal.aborted, true);
        t.mock.timers.tick(10_000);
        engine.onaudiostart();
        engine.onend();
        t.mock.timers.tick(10_000);
        assert.equal(attempts, before.attempts, phase);
        assert.equal(aborts, before.aborts + (phase === 'restarted before audio' ? 1 : 0), phase);
        assert.deepEqual(state.errors, []);
      }
    });
  } finally {
    delete globalThis.webkitSpeechRecognition;
    t.mock.timers.reset();
  }
});
