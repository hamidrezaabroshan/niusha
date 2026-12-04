import test from 'node:test';
import assert from 'node:assert/strict';

test('browser captions retain interrupted speech and drain the final result on stop', async t => {
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const info = t.mock.method(console, 'info', () => {});
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '?debugSpeech=1' } });
  const permission = t.mock.method(Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia() {} },
  }).mediaDevices, 'getUserMedia');
  const releaseMic = t.mock.fn();
  permission.mock.mockImplementation(async () => ({ getTracks: () => [{ stop: releaseMic }] }));
  let engine;
  let starts = 0;
  let stops = 0;
  globalThis.SpeechRecognition = class {
    constructor() { engine = this; }
    start() { starts++; }
    stop() { stops++; }
    abort() {}
  };
  try {
    const { browserCaptions } = await import('../docs/browser-speech.js');
    const session = new AbortController();
    const captions = [];
    let interim;
    const callbacks = {
      ready() {}, connecting() {}, error: assert.fail,
      final: text => captions.push(text),
      interim: text => { interim = text; },
      ended: () => session.abort(),
    };
    const starting = browserCaptions('fa-IR', callbacks, session.signal);
    assert.deepEqual(permission.mock.calls[0].arguments, [{ audio: true }]);
    assert.equal(starts, 0);
    const finish = await starting;
    assert.equal(releaseMic.mock.callCount(), 1);
    engine.onstart();
    engine.onaudiostart();
    const result = (transcript, isFinal = false) => ({ 0: { transcript }, isFinal });
    const first = result('first', true);
    engine.onresult({ results: [first, result('old guess')] });
    engine.onresult({ results: [first, result('revised words')] });
    assert.equal(interim, 'revised words');
    const previousEngine = engine;
    engine.onaudioend();
    engine.onerror({ error: 'no-speech' });
    engine.onend();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(starts, 2);
    assert.equal(permission.mock.callCount(), 1);
    assert.notEqual(engine, previousEngine);
    previousEngine.onresult({ results: [result('late', true)] });
    previousEngine.onerror({ error: 'not-allowed' });
    engine.onresult({ results: [result('last')] });
    finish();
    assert.equal(stops, 1);
    engine.onresult({ results: [result('last sentence', true)] });
    engine.onend();
    engine.onresult({ results: [result('stale', true)] });
    assert.deepEqual(captions, ['first', 'revised words', 'last sentence']);
    assert.equal(session.signal.aborted, true);

    const entries = info.mock.calls.map(call => call.arguments);
    const events = entries.map(([, event]) => event);
    assert.deepEqual(events, [
      'session opened', 'start requested', 'start', 'audiostart',
      'result', 'result', 'audioend', 'error', 'end', 'keeping unfinished caption',
      'restart scheduled', 'start requested', 'result', 'stop requested', 'result', 'end',
      'session closed',
    ]);
    assert.ok(entries.every(([prefix]) => prefix === '[Niusha Web Speech]'));
    assert.equal(entries[7][2].code, 'no-speech');
    assert.equal(entries[11][2].attempt, 2);
    assert.doesNotMatch(JSON.stringify(entries), /old guess|revised words|last sentence/);

    globalThis.location.search = '';
    const quietSession = new AbortController();
    let includeCaptionText = false;
    const capturedText = [];
    await browserCaptions('fa-IR', {
      ...callbacks,
      includeCaptionText: () => includeCaptionText,
      diagnostic: (event, details, text) => { if (event === 'result') capturedText.push(text); },
    }, quietSession.signal);
    engine.onresult({ results: [result('without permission', true)] });
    includeCaptionText = true;
    engine.onresult({ results: [result('without permission', true), result('new final', true), result('in progress')] });
    assert.deepEqual(capturedText, [undefined, { final: ['new final'], interim: 'in progress' }]);
    // Capture ended but the service never dispatched its session end.
    engine.onaudioend();
    await new Promise(resolve => setTimeout(resolve, 1300));
    assert.equal(starts, 4);
    assert.equal(captions.at(-1), 'in progress');
    quietSession.abort();

    // A recognizer that stops delivering results is replaced, and its own abort errors never end the session.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const stalledSession = new AbortController();
    const stalledCaptions = [];
    await browserCaptions('fa-IR', { ...callbacks, final: text => stalledCaptions.push(text) }, stalledSession.signal);
    for (let cycle = 0; cycle < 5; cycle++) {
      const stalled = engine;
      stalled.onstart();
      if (cycle === 0) stalled.onresult({ results: [result('half a sentence')] });
      for (let second = 0; second < 12; second++) t.mock.timers.tick(1000);
      stalled.onerror({ error: 'aborted' });
      stalled.onend();
      t.mock.timers.tick(0);
      assert.notEqual(engine, stalled);
    }
    assert.equal(stalledSession.signal.aborted, false);
    assert.deepEqual(stalledCaptions, ['half a sentence']);
    // An unfinished caption that stops updating is finalized within seconds, well before the silence limit.
    const speaking = engine;
    speaking.onstart();
    speaking.onresult({ results: [result('long unfinished')] });
    for (let second = 0; second < 6; second++) t.mock.timers.tick(1000);
    assert.notEqual(engine, speaking);
    assert.deepEqual(stalledCaptions, ['half a sentence', 'long unfinished']);
    stalledSession.abort();
    t.mock.timers.reset();

    t.mock.getter(Object.getPrototypeOf(globalThis.navigator), 'userAgent', () => 'Chrome Android');
    const androidSession = new AbortController();
    const androidCaptions = [];
    await browserCaptions('fa-IR', { ...callbacks, final: text => androidCaptions.push(text) }, androidSession.signal);
    engine.onresult({ results: [result('سلام')] });
    engine.onspeechend();
    assert.equal(stops, 4); // Two more from finalizing the stalled captions above.
    engine.onresult({ results: [result('سلام', true)] });
    engine.onend();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(engine.continuous, false);
    engine.onresult({ resultIndex: 0, results: [result('خوبی؟', true)] });
    // A rewritten result list keeps producing captions instead of going silent.
    engine.onresult({ resultIndex: 0, results: [result('ممنون', true)] });
    androidSession.abort();
    assert.deepEqual(androidCaptions, ['سلام', 'خوبی؟', 'ممنون']);
    assert.equal(info.mock.callCount(), entries.length);

    const startsBeforeDenied = starts;
    permission.mock.mockImplementationOnce(async () => { throw new DOMException('', 'NotAllowedError'); });
    await assert.rejects(browserCaptions('fa-IR', callbacks, new AbortController().signal), { message: 'mic_permission' });
    assert.equal(starts, startsBeforeDenied);

    const awaitingPermission = new AbortController();
    const latePermission = Promise.withResolvers();
    permission.mock.mockImplementationOnce(() => latePermission.promise);
    const cancelledStart = browserCaptions('fa-IR', callbacks, awaitingPermission.signal);
    awaitingPermission.abort();
    latePermission.resolve({ getTracks: () => [{ stop: releaseMic }] });
    await assert.rejects(cancelledStart, { name: 'AbortError' });
    assert.equal(starts, startsBeforeDenied);
    assert.equal(releaseMic.mock.callCount(), 5);
  } finally {
    delete navigator.mediaDevices;
    delete globalThis.SpeechRecognition;
    if (location) Object.defineProperty(globalThis, 'location', location);
    else delete globalThis.location;
  }
});