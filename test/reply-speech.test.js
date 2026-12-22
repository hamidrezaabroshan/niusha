import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the reply queue handles edits, failed playback, retries, and cancellation', async t => {
  const ref = value => ({ value });
  const spoken = [];
  const turns = [];
  let localVoice = false;
  globalThis.Vue = { ref };
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = {
    getVoices: () => ['en-US', 'fa-IR'].map(lang => ({ lang, localService: localVoice })),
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
  const setup = (text = '', language = 'en-US', rate = 1) => {
    spoken.length = turns.length = 0;
    return useReplySpeech({
      mode: ref('browser'), replyLanguage: ref(language), selectedVoice: ref(''), speechRate: ref(rate), draft: ref(text),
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

  await t.test('Stop reading cancels current, queued, and pending text but allows new typing', async () => {
    const reply = setup('Existing draft.');
    reply.toggleSpeech();
    assert.equal(spoken.length, 0);
    const draft = 'Existing draft. First live sentence. Queued sentence. Pending words';
    reply.changeDraft(draft);
    spoken[0].onstart();
    assert.equal(reply.speakingText.value, 'First live sentence.');
    reply.compositionStart();
    reply.stopReading();
    await settle();
    const composed = draft + ' typed before stop';
    reply.compositionEnd({ target: { value: composed } });
    t.mock.timers.tick(10_000);
    assert.equal(reply.liveSpeech.value, true);
    assert.equal(reply.speakingText.value, '');
    assert.equal(spoken[0].onstart, null);
    assert.equal(spoken.length, 1);
    assert.deepEqual(turns, []);
    reply.changeDraft(composed + ' New words.');
    assert.equal(spoken[1].text, 'New words.');
    reply.stopLiveSpeech();
  });

  await t.test('a local browser voice reads multiple sentences in one utterance on demand', async () => {
    localVoice = true;
    const text = 'First sentence. Second sentence. Third sentence.';
    const reply = setup(text);
    try {
      reply.readNow();
      assert.deepEqual(spoken.map(utterance => utterance.text), [text]);
      spoken[0].onstart();
      spoken[0].onend();
      await settle();
      assert.deepEqual(turns, [text]);
      assert.equal(reply.manualPending.value, false);
    } finally {
      localVoice = false;
    }
  });

  await t.test('a local Persian voice keeps sentence-sized playback', async () => {
    localVoice = true;
    const sentences = ['قطار آبی ساعت هفت می‌رسد.', 'نزدیک در ورودی منتظر من بمانید.'];
    const text = sentences.join(' ');
    const reply = setup(text, 'fa-IR');
    try {
      reply.readNow();
      for (let index = 0; index < spoken.length; index++) {
        assert.equal(spoken[index].text, sentences[index]);
        spoken[index].onstart();
        spoken[index].onend();
        await settle();
      }
      assert.deepEqual(turns, sentences);
    } finally {
      localVoice = false;
    }
  });

  await t.test('a slower reading speed reaches the voice and gets a longer deadline', async () => {
    const reply = setup('Slow words.', 'en-US', 0.75);
    reply.readNow();
    assert.equal(spoken[0].rate, 0.75);
    spoken[0].onstart();
    t.mock.timers.tick(10_000 + 'Slow words.'.length * 300);
    await settle();
    assert.equal(reply.speechError.value, '');
    spoken[0].onend();
    await settle();
    assert.deepEqual(turns, ['Slow words.']);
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
