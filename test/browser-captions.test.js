import test from 'node:test';
import assert from 'node:assert/strict';

test('browser captions retain interrupted speech and drain the final result on stop', async t => {
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const info = t.mock.method(console, 'info', () => {});
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '?debugSpeech=1' } });
  const permission = t.mock.method(Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia() {} },
  }).mediaDevices, 'getUserMedia');
  let engine;
  let starts = 0;
  let stops = 0;
  let aborts = 0;
  globalThis.SpeechRecognition = class {
    constructor() { engine = this; }
    start(...args) {
      assert.deepEqual(args, []);
      starts++;
    }
    stop() { stops++; }
    abort() { aborts++; }
  };
  try {
    const { browserCaptions } = await import('../docs/browser-speech.js');
    const session = new AbortController();
    const captions = [];
    let interim;
    let status;
    const callbacks = {
      ready: () => { status = 'listening'; },
      connecting: value => { status = value ?? 'connecting'; },
      error: assert.fail,
      final: text => captions.push(text),
      interim: text => { interim = text; },
      ended: () => session.abort(),
    };
    const starting = browserCaptions('fa-IR', callbacks, session.signal);
    assert.equal(starts, 1);
    assert.equal(permission.mock.callCount(), 0);
    assert.equal(status, 'micRequesting');
    const finish = await starting;
    engine.onstart();
    assert.equal(status, 'connecting');
    engine.onaudiostart();
    assert.equal(status, 'listening');
    const result = (transcript, isFinal = false) => ({ 0: { transcript }, isFinal });
    const first = result('first', true);
    engine.onresult({ results: [first, result('old guess')] });
    engine.onresult({ results: [first, result('revised words')] });
    assert.equal(interim, 'revised words');
    const previousEngine = engine;
    engine.onaudioend();
    assert.equal(status, 'connecting');
    engine.onerror({ error: 'no-speech' });
    engine.onend();
    previousEngine.onerror({ error: 'not-allowed' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(starts, 2);
    assert.equal(permission.mock.callCount(), 0);
    assert.notEqual(engine, previousEngine);
    previousEngine.onresult({ results: [result('late', true)] });
    previousEngine.onerror({ error: 'not-allowed' });
    engine.onaudiostart();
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
      'restart scheduled', 'start requested', 'audiostart', 'result', 'stop requested', 'result', 'end',
      'session closed',
    ]);
    assert.ok(entries.every(([prefix]) => prefix === '[Niusha Web Speech]'));
    assert.equal(entries[7][2].code, 'no-speech');
    assert.equal(entries[11][2].attempt, 2);
    assert.doesNotMatch(JSON.stringify(entries), /old guess|revised words|last sentence/);

    globalThis.location.search = '';
    t.mock.timers.enable({ apis: ['setTimeout'] });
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
    // Capture ended but the service never dispatched its session end. A delayed final
    // can still arrive before the watchdog replaces the recognizer.
    const endedCapture = engine;
    engine.onaudiostart();
    engine.onaudioend();
    t.mock.timers.tick(1500);
    const previousFinals = [result('without permission', true), result('new final', true)];
    engine.onresult({ resultIndex: 2, results: [...previousFinals, result('delayed final', true)] });
    assert.equal(captions.at(-1), 'delayed final');
    assert.equal(engine, endedCapture);
    t.mock.timers.tick(500);
    t.mock.timers.tick(0);
    assert.equal(starts, 4);
    assert.notEqual(engine, endedCapture);
    quietSession.abort();

    const longSession = new AbortController();
    const longCaptions = [];
    await browserCaptions('fa-IR', { ...callbacks, final: text => longCaptions.push(text) }, longSession.signal);
    const speaking = engine;
    speaking.onaudiostart();
    const initialStops = stops;
    const initialAborts = aborts;
    // Chrome can capture a long silence or part of a sentence without a result update.
    t.mock.timers.tick(13_000);
    speaking.onresult({ resultIndex: 0, results: [result('half a sentence')] });
    t.mock.timers.tick(5000);
    assert.equal(engine, speaking);
    assert.equal(stops, initialStops);
    assert.equal(aborts, initialAborts);
    assert.deepEqual(longCaptions, []);
    speaking.onresult({ resultIndex: 0, results: [result('half a sentence and the rest', true)] });
    assert.deepEqual(longCaptions, ['half a sentence and the rest']);
    longSession.abort();

    // A Chrome start request can stall before the microphone begins capturing.
    const startupSession = new AbortController();
    const startupErrors = [];
    await browserCaptions('fa-IR', {
      ...callbacks,
      error(code) { startupErrors.push(code); startupSession.abort(); },
    }, startupSession.signal);
    const abortsBeforeTimeout = aborts;
    t.mock.timers.tick(20_000);
    assert.equal(status, 'micRequesting');
    assert.deepEqual(startupErrors, []);
    engine.onstart();
    t.mock.timers.tick(11_999);
    assert.equal(status, 'connecting');
    assert.deepEqual(startupErrors, []);
    t.mock.timers.tick(1);
    assert.deepEqual(startupErrors, ['recognition_failed']);
    assert.equal(aborts, abortsBeforeTimeout + 1);
    t.mock.timers.reset();

    t.mock.getter(Object.getPrototypeOf(globalThis.navigator), 'userAgent', () => 'Chrome Android');
    const androidSession = new AbortController();
    const androidCaptions = [];
    await browserCaptions('fa-IR', { ...callbacks, final: text => androidCaptions.push(text) }, androidSession.signal);
    engine.onresult({ results: [result('سلام')] });
    engine.onspeechend?.();
    assert.equal(stops, 1);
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

    const deniedSession = new AbortController();
    const deniedErrors = [];
    await browserCaptions('fa-IR', {
      ...callbacks,
      error(code) { deniedErrors.push(code); deniedSession.abort(); },
    }, deniedSession.signal);
    engine.onerror({ error: 'not-allowed' });
    assert.deepEqual(deniedErrors, ['mic_permission']);

    const awaitingPermission = new AbortController();
    const cancelStart = await browserCaptions('fa-IR', {
      ...callbacks,
      ended: () => awaitingPermission.abort(),
    }, awaitingPermission.signal);
    const abortsBeforeCancel = aborts;
    cancelStart();
    engine.onaudiostart();
    assert.equal(status, 'micRequesting');
    assert.equal(awaitingPermission.signal.aborted, true);
    assert.equal(aborts, abortsBeforeCancel + 1);
    assert.equal(permission.mock.callCount(), 0);
  } finally {
    delete navigator.mediaDevices;
    delete globalThis.SpeechRecognition;
    if (location) Object.defineProperty(globalThis, 'location', location);
    else delete globalThis.location;
  }
});
test('caption lifecycle across platform settings and spoken languages', async t => {
  const cases = [
    ['Windows', 'Windows NT', true],
    ['macOS', 'Macintosh', true],
    ['Linux', 'X11; Linux x86_64', true],
    ['ChromeOS', 'X11; CrOS x86_64', true],
    ['Android', 'Linux; Android 15', false],
    ['iOS', 'iPhone; CPU iPhone OS 18_0', false],
  ];
  let userAgent;
  let engine;
  let attempts = 0;
  let lastInput;
  let stops = 0;
  let aborts = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.getter(Object.getPrototypeOf(navigator), 'userAgent', () => userAgent);
  globalThis.webkitSpeechRecognition = class {
    constructor() { engine = this; }
    start(...inputs) { attempts++; lastInput = inputs; }
    stop() { stops++; }
    abort() { aborts++; }
  };
  try {
    const { browserCaptions } = await import('../docs/browser-speech.js?platform-matrix');
    for (const [platform, agent, continuous] of cases) {
      userAgent = agent;
      for (const [language, first, last] of [
        ['en-US', 'The train', 'The train leaves at seven.'],
        ['fa-IR', 'قطار', 'قطار ساعت هفت حرکت می‌کند.'],
      ]) {
        await t.test(platform + ', ' + language, async () => {
          const session = new AbortController();
          const finals = [];
          const finish = await browserCaptions(language, {
            connecting() {}, ready() {}, interim() {},
            final: text => finals.push(text),
            error: assert.fail,
            ended: () => session.abort(),
          }, session.signal);
          assert.deepEqual(lastInput, []);
          assert.equal(engine.continuous, continuous);
          assert.equal(engine.interimResults, true);
          assert.equal(engine.lang, language);
          engine.onaudiostart();
          const initial = { attempts, stops, aborts };
          t.mock.timers.tick(13_000);
          engine.onresult({ resultIndex: 0, results: [{ 0: { transcript: first }, isFinal: false }] });
          t.mock.timers.tick(5000);
          assert.deepEqual({ attempts, stops, aborts }, initial);
          assert.deepEqual(finals, []);
          engine.onspeechend?.();
          assert.equal(stops, initial.stops);
          engine.onaudioend();
          engine.onresult({ resultIndex: 0, results: [{ 0: { transcript: last }, isFinal: true }] });
          engine.onend();
          assert.deepEqual(finals, [last]);
          t.mock.timers.tick(0);
          assert.equal(attempts, initial.attempts + 1);
          finish();
          engine.onend();
          t.mock.timers.tick(20_000);
          assert.equal(session.signal.aborted, true);
          assert.equal(attempts, initial.attempts + 1);
        });
      }
    }

    await t.test('desktop Chrome passes one microphone track and releases it on stop or cancellation', async subtest => {
      userAgent = 'Windows NT';
      const stopMic = subtest.mock.fn();
      const track = { readyState: 'live', stop: stopMic };
      const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
      const getUserMedia = subtest.mock.fn(async () => stream);
      Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: {
        brands: [{ brand: 'Google Chrome', version: '158' }], mobile: false,
      } });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
      const session = new AbortController();
      try {
        const callbacks = {
          connecting() {}, ready() {}, interim() {}, final() {},
          error: assert.fail,
          ended: () => session.abort(),
        };
        const finish = await browserCaptions('en-US', callbacks, session.signal);
        assert.deepEqual(lastInput, [track]);
        assert.equal(getUserMedia.mock.callCount(), 1);
        engine.onaudiostart();
        engine.onend();
        t.mock.timers.tick(0);
        assert.deepEqual(lastInput, [track]);
        assert.equal(getUserMedia.mock.callCount(), 1);
        assert.equal(stopMic.mock.callCount(), 0);
        engine.onaudiostart();
        finish();
        assert.equal(stopMic.mock.callCount(), 1);
        engine.onend();
        assert.equal(session.signal.aborted, true);
        assert.equal(stopMic.mock.callCount(), 1);

        const waiting = new AbortController();
        const permission = Promise.withResolvers();
        getUserMedia.mock.mockImplementationOnce(() => permission.promise);
        const beforeCancel = attempts;
        const start = browserCaptions('en-US', callbacks, waiting.signal);
        waiting.abort();
        permission.resolve(stream);
        await assert.rejects(start, { name: 'AbortError' });
        assert.equal(stopMic.mock.callCount(), 2);
        assert.equal(attempts, beforeCancel);
      } finally {
        session.abort();
        delete navigator.userAgentData;
        delete navigator.mediaDevices;
      }
    });

    await t.test('Android resumes after words and pauses after an empty attempt', async () => {
      userAgent = 'Linux; Android 15';
      for (const ending of ['no-speech', 'nomatch', 'empty final']) {
        const session = new AbortController();
        const finalCaptions = [];
        const notices = [];
        await browserCaptions('fa-IR', {
          connecting() {}, ready() {}, interim() {},
          final: text => { if (text.trim()) finalCaptions.push(text); },
          error: assert.fail,
          ended(notice) { notices.push(notice); session.abort(); },
        }, session.signal);
        const firstAttempt = attempts;
        const previousStops = stops;
        engine.onaudiostart();
        engine.onspeechend?.();
        engine.onaudioend();
        t.mock.timers.tick(1500);
        engine.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'سلام' }, isFinal: true }] });
        engine.onend();
        t.mock.timers.tick(0);
        assert.equal(attempts, firstAttempt + 1);
        assert.equal(stops, previousStops);
        assert.deepEqual(finalCaptions, ['سلام']);

        engine.onaudiostart();
        engine.onaudioend();
        if (ending === 'no-speech') engine.onerror({ error: ending });
        if (ending === 'nomatch') engine.onnomatch?.();
        if (ending === 'empty final') {
          engine.onresult({ resultIndex: 0, results: [{ 0: { transcript: '  ' }, isFinal: true }] });
        }
        engine.onend();
        t.mock.timers.tick(24_000);
        assert.deepEqual(notices, ['androidRecognitionPaused']);
        assert.deepEqual(finalCaptions, ['سلام']);
        assert.equal(attempts, firstAttempt + 1);
      }
    });

    await t.test('Android reports recognition service errors without reopening the microphone', async () => {
      userAgent = 'Linux; Android 15';
      for (const [serviceError, expected] of [['network', 'recognition_network'], ['aborted', 'recognition_failed']]) {
        const session = new AbortController();
        const errors = [];
        await browserCaptions('en-US', {
          connecting() {}, ready() {}, interim() {}, final() {},
          ended: assert.fail,
          error(code) { errors.push(code); session.abort(); },
        }, session.signal);
        const firstAttempt = attempts;
        engine.onaudiostart();
        engine.onerror({ error: serviceError });
        engine.onend();
        t.mock.timers.tick(5000);
        assert.deepEqual(errors, [expected]);
        assert.equal(attempts, firstAttempt);
      }
    });

    await t.test('empty or missing Chrome results show a notice and keep listening', async () => {
      userAgent = 'Windows NT';
      const session = new AbortController();
      const notices = [];
      const captions = [];
      const diagnostic = [];
      const empty = { isFinal: true };
      const interim = { 0: { transcript: 'The train leaves' }, isFinal: false };
      const final = { 0: { transcript: 'The train leaves at seven.' }, isFinal: true };
      await browserCaptions('en-US', {
        connecting() {}, ready() {}, interim() {},
        final: text => captions.push(text),
        notice: value => notices.push(value),
        diagnostic: (event, details) => { if (event === 'result') diagnostic.push(details); },
        error: assert.fail,
        ended: assert.fail,
      }, session.signal);
      const firstAttempt = attempts;
      const previousStops = stops;
      engine.onaudiostart();
      engine.onspeechstart();
      engine.onresult({ resultIndex: 0, results: [empty] });
      assert.equal(notices.at(-1), 'recognitionNoCaption');
      assert.deepEqual(captions, []);
      assert.equal(diagnostic.at(-1).emptyFinals, 1);
      assert.equal(attempts, firstAttempt);
      assert.equal(stops, previousStops);

      engine.onresult({ resultIndex: 1, results: [empty, interim] });
      assert.equal(notices.at(-1), '');
      engine.onresult({ resultIndex: 1, results: [empty, final] });
      assert.deepEqual(captions, [final[0].transcript]);

      engine.onend();
      t.mock.timers.tick(0);
      engine.onaudiostart();
      t.mock.timers.tick(20_000);
      assert.equal(notices.at(-1), '');
      engine.onspeechstart();
      t.mock.timers.tick(11_999);
      assert.equal(notices.at(-1), '');
      t.mock.timers.tick(1);
      assert.equal(notices.at(-1), 'recognitionNoCaption');
      assert.equal(attempts, firstAttempt + 1);
      assert.equal(stops, previousStops);
      engine.onresult({ resultIndex: 0, results: [final] });
      assert.equal(notices.at(-1), '');
      assert.deepEqual(captions, [final[0].transcript, final[0].transcript]);
      session.abort();
    });

    await t.test('recoverable network errors stop retrying and report network failure', async () => {
      userAgent = 'Windows NT';
      const session = new AbortController();
      const errors = [];
      await browserCaptions('en-US', {
        connecting() {}, ready() {}, interim() {}, final() {},
        error(code) { errors.push(code); session.abort(); },
      }, session.signal);
      const initialAttempts = attempts;
      for (const delay of [250, 500, 1000]) {
        const beforeRetry = attempts;
        engine.onaudiostart();
        engine.onresult({ resultIndex: 0, results: [{ 0: { transcript: '' }, isFinal: true }] });
        engine.onerror({ error: 'network' });
        engine.onend();
        t.mock.timers.tick(delay - 1);
        assert.equal(attempts, beforeRetry);
        t.mock.timers.tick(1);
      }
      assert.equal(attempts, initialAttempts + 3);
      engine.onerror({ error: 'network' });
      t.mock.timers.tick(3000);
      assert.deepEqual(errors, ['recognition_network']);
      assert.equal(attempts, initialAttempts + 3);
    });
  } finally {
    delete globalThis.webkitSpeechRecognition;
  }
});
