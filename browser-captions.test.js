import test from 'node:test';
import assert from 'node:assert/strict';

test('browser captions retain interrupted speech and drain the final result on stop', async () => {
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
    const { browserCaptions } = await import('./docs/speech.js');
    const session = new AbortController();
    const captions = [];
    let interim;
    const finish = browserCaptions('fa-IR', {
      ready() {}, connecting() {}, error: assert.fail,
      final: text => captions.push(text),
      interim: text => { interim = text; },
      ended: () => session.abort(),
    }, session.signal);
    const result = (transcript, isFinal = false) => ({ 0: { transcript }, isFinal });
    const first = result('first', true);
    engine.onresult({ results: [first, result('old guess')] });
    engine.onresult({ results: [first, result('revised words')] });
    assert.equal(interim, 'revised words');
    engine.onerror({ error: 'no-speech' });
    engine.onend();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(starts, 2);
    engine.onresult({ results: [result('last')] });
    finish();
    assert.equal(stops, 1);
    engine.onresult({ results: [result('last sentence', true)] });
    engine.onend();
    engine.onresult({ results: [result('stale', true)] });
    assert.deepEqual(captions, ['first', 'revised words', 'last sentence']);
    assert.equal(session.signal.aborted, true);
  } finally {
    delete globalThis.SpeechRecognition;
  }
});