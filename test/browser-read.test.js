import assert from 'node:assert/strict';
import { test } from 'node:test';

test('browser reading moves on when Chrome never reports the end of an utterance', async t => {
  const spoken = [];
  let cancels = 0;
  let resumes = 0;
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = {
    speaking: false,
    getVoices: () => [{ lang: 'en-US', voiceURI: 'en' }, { lang: 'fa-IR', voiceURI: 'dara' }, { lang: 'fa_IR', voiceURI: 'nava' }],
    speak(utterance) { this.speaking = true; spoken.push(utterance); },
    cancel() { this.speaking = false; cancels++; },
    resume() { resumes++; },
  };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { browserRead } = await import('../docs/browser-speech.js');
    let started = 0;
    const reading = browserRead('سلام دوست من', 'fa-IR', new AbortController().signal, () => started++);
    spoken[0].onstart();
    t.mock.timers.tick(10_000);
    assert.equal(resumes, 1);
    // The deadline releases the queue and reports unconfirmed completion.
    const timedOut = assert.rejects(reading, /speech_timeout/);
    t.mock.timers.tick(10_000);
    await timedOut;
    assert.equal(started, 1);
    assert.equal(cancels, 1);
    assert.equal(spoken[0].onend, null);

    assert.equal(spoken[0].voice.voiceURI, 'dara');
    const next = browserRead('ادامه', 'fa-IR', new AbortController().signal, () => {}, 'nava');
    assert.equal(spoken[1].voice.voiceURI, 'nava');
    spoken[1].onend();
    await next;
    assert.equal(cancels, 1);

    const stop = new AbortController();
    const stopped = browserRead('متن طولانی', 'fa-IR', stop.signal, () => {});
    stop.abort();
    await assert.rejects(stopped, { name: 'AbortError' });
    assert.equal(cancels, 2);
  } finally {
    t.mock.timers.reset();
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  }
});
