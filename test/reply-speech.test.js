import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the reply queue handles edits, failed playback, retries, and cancellation', async t => {
  const ref = value => ({ value });
  const spoken = [];
  const turns = [];
  globalThis.Vue = { ref };
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = {
    getVoices: () => [{ lang: 'en-US' }],
    speak: utterance => spoken.push(utterance),
    cancel() {},
    resume() {},
  };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.after(() => {
    delete globalThis.Vue;
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  });
  const { useReplySpeech } = await import('../docs/reply-speech.js');
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const setup = (text = '') => {
    spoken.length = turns.length = 0;
    return useReplySpeech({
      mode: ref('browser'), replyLanguage: ref('en-US'), selectedVoice: ref(''), draft: ref(text),
      offlineStatus: ref(''), offlineBlocked: ref(false), keySaved: ref(false), errorCode: error => error.message,
      reserveTurn: () => 1, addTurn: (_side, reply) => turns.push(reply), markChanged() {}, onDraftChange() {},
    });
  };

  await t.test('edits replace queued speech and cancel stale preparation', async () => {
    const reply = setup();
    reply.toggleSpeech();
    reply.changeDraft('First sentence. Send to Alex.');
    spoken[0].onstart();
    reply.changeDraft('First sentence. Send to Sam.');
    spoken[0].onend();
    await settle();
    assert.equal(spoken[1].text, 'Send to Sam.');
    reply.changeDraft('First sentence. Send to Jay.');
    assert.equal(spoken[1].onstart, null);
    assert.equal(spoken[2].text, 'Send to Jay.');
    reply.stopLiveSpeech();
  });

  await t.test('live synthesis retries once and stop cancels a pending retry', async () => {
    const reply = setup();
    reply.toggleSpeech();
    reply.changeDraft('Please try again.');
    spoken[0].onerror();
    await settle();
    t.mock.timers.tick(5000);
    assert.equal(spoken.length, 2);
    spoken[1].onerror();
    await settle();
    t.mock.timers.tick(10_000);
    assert.equal(spoken.length, 2);
    reply.changeDraft('Please try again. Last one.');
    spoken[2].onerror();
    await settle();
    reply.stopLiveSpeech();
    t.mock.timers.tick(10_000);
    assert.equal(spoken.length, 3);
  });

  await t.test('failed manual speech preserves unread text for live playback', async () => {
    const reply = setup('First sentence. Second sentence.');
    reply.toggleSpeech();
    reply.readNow();
    spoken[0].onerror();
    await settle();
    reply.changeDraft('First sentence. Second sentence. New sentence.');
    assert.equal(spoken[1].text, 'First sentence.');
    assert.deepEqual(turns, []);
    reply.stopLiveSpeech();
  });

  await t.test('a browser timeout advances the queue without exporting the uncertain reply', async () => {
    const reply = setup('First sentence. Second sentence.');
    reply.readNow();
    spoken[0].onstart();
    t.mock.timers.tick(20_000);
    await settle();
    assert.deepEqual(turns, []);
    assert.equal(reply.speechError.value, 'speech_timeout');
    assert.equal(spoken[1].text, 'Second sentence.');
    spoken[1].onstart();
    spoken[1].onend();
    await settle();
    assert.deepEqual(turns, ['Second sentence.']);
  });
});
