import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REWRITE_LIMIT, SPEECH_LIMIT } from '../docs/config.js';
import {
  downloadOfflineModels, hasOfflineModels, hasPreviousShenavaModel, offlineAssetCount, readOfflineAssets,
  shenavaAssets, tinyAvaAssets, ortAssets,
} from '../docs/offline-models.js';
import { moveSpeechCursor, nextChunk, typingPause } from '../docs/speech-text.js';
import { listRecoveries, saveRecovery } from '../docs/storage.js';
import worker from '../worker.js';

test('live speech waits through ordinary spaces and reads a sentence or a typing pause', () => {
  for (const text of ['سلام ', 'سلام حال شما ', 'سلام حال شما چطور است']) assert.equal(nextChunk(text), '');
  assert.equal(nextChunk('سلام حال شما چطور است؟ خوبم'), 'سلام حال شما چطور است؟');
  assert.equal(nextChunk('این یک جمله است.'), 'این یک جمله است.');
  assert.equal(nextChunk('قیمت 3.14 دلار'), '');
  assert.equal(nextChunk('پاسخ ناتمام', true), 'پاسخ ناتمام');
  assert.ok(typingPause([420, 450, 400]) > typingPause([80, 70, 90]));
  assert.ok(typingPause([80, 70, 90]) >= 1800);
});

test('live speech at the Unicode limit waits for a space and leaves the remainder pending', () => {
  const text = 'مدرسه '.repeat(40) + 'خانه';
  assert.equal(nextChunk(text, false, 178), '');
  const first = nextChunk(text + ' ', false, 178);
  assert.ok(first.endsWith(' '));
  assert.ok(Array.from(first).length <= 178);
  assert.equal(nextChunk('🌱'.repeat(SPEECH_LIMIT + 1)), '');
  assert.equal(nextChunk('🌱'.repeat(SPEECH_LIMIT + 1) + ' '), '🌱'.repeat(SPEECH_LIMIT));
  assert.equal(nextChunk('  سلام ', false, 6), '');
  assert.equal(nextChunk('🌱'.repeat(SPEECH_LIMIT + 1) + '.', false), '🌱'.repeat(SPEECH_LIMIT));
  const pending = 'سلام تهران بزرگ ';
  const chunk = nextChunk(pending, false, 9);
  assert.equal(chunk, 'سلام ');
  assert.equal(pending.slice(chunk.length), 'تهران بزرگ ');
});

function mockModelCaches(t) {
  const stores = new Map();
  const previousCaches = globalThis.caches;
  globalThis.caches = {
    async has(name) { return stores.has(name); },
    async delete(name) { return stores.delete(name); },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const files = stores.get(name);
      return {
        match: async url => files.get(url)?.clone(),
        put: async (url, response) => files.set(url, response),
      };
    },
    async match(url, { cacheName }) {
      return stores.get(cacheName)?.get(url)?.clone();
    },
  };
  t.after(() => {
    if (previousCaches) globalThis.caches = previousCaches;
    else delete globalThis.caches;
  });
  return stores;
}

test('offline model download resumes missing files and both runs use the saved assets', async t => {
  mockModelCaches(t);
  assert.equal(await hasPreviousShenavaModel(), false);
  const failedUrl = shenavaAssets.urls[1];
  let fail = true;
  const fetch = t.mock.method(globalThis, 'fetch', async url =>
    fail && url === failedUrl ? new Response(null, { status: 503 }) : new Response(url)
  );
  const progress = [];
  assert.equal(await hasOfflineModels(), false);
  await assert.rejects(downloadOfflineModels(count => progress.push(count)), /offline_download_error/);
  assert.deepEqual(progress, [1]);
  await assert.rejects(readOfflineAssets(shenavaAssets), /offline_missing/);

  fail = false;
  await downloadOfflineModels(() => {});
  assert.equal(await hasOfflineModels(), true);
  assert.equal(fetch.mock.callCount(), offlineAssetCount + 1);
  await downloadOfflineModels(() => {});
  const assets = await readOfflineAssets(shenavaAssets);
  assert.deepEqual(await Promise.all(assets.map(asset => asset.text())), shenavaAssets.urls);
  assert.equal(fetch.mock.callCount(), offlineAssetCount + 1);
});

test('the Shenava upgrade preserves the old cache until the replacement is ready', async t => {
  const stores = mockModelCaches(t);
  const [runtime, weights, vad] = shenavaAssets.urls;
  const oldCache = 'niusha-rizeh-v1.5';
  stores.set(oldCache, new Map([[runtime, new Response(runtime)], ['old weights', new Response('v1.5')]]));
  for (const { cache, urls } of [tinyAvaAssets, ortAssets]) {
    stores.set(cache, new Map(urls.map(url => [url, new Response(url)])));
  }

  let fail = true;
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(await hasPreviousShenavaModel(), true);
    return fail && url === vad ? new Response(null, { status: 503 }) : new Response(url);
  });

  assert.equal(await hasPreviousShenavaModel(), true);
  await assert.rejects(downloadOfflineModels(() => {}), /offline_download_error/);
  assert.equal(await hasPreviousShenavaModel(), true);
  assert.equal(await hasOfflineModels(), false);

  fail = false;
  await downloadOfflineModels(() => {});
  assert.equal(await hasOfflineModels(), true);
  assert.equal(await hasPreviousShenavaModel(), false);
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [weights, vad, vad]);
});

test('editing earlier spoken text preserves the boundary of pending text', () => {
  const previous = 'سلام. هنوز';
  const next = 'درود بر شما. هنوز';
  const cursor = moveSpeechCursor(previous, next, 'سلام.'.length);
  assert.equal(next.slice(cursor), ' هنوز');
  assert.equal(moveSpeechCursor(previous, 'سلام. هنوز هم', 'سلام.'.length), 'سلام.'.length);
  assert.equal(moveSpeechCursor('آ؟', 'جمله ناتمام', 'آ؟'.length), 0);
});

test('a failed autosave preserves the last successful copy and its draft', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let fail = false;
  const storage = {};
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: Object.assign(storage, {
      getItem: key => storage[key],
      setItem: (key, value) => {
        if (fail) throw new DOMException('Storage full', 'QuotaExceededError');
        storage[key] = value;
      },
    }),
  });
  try {
    const turns = [{ id: 1, side: 'caption', text: 'سلام' }, { id: 2, side: 'reply', text: 'درود' }];
    saveRecovery(turns, 'پیش‌نویس', 'first');
    fail = true;
    assert.throws(() => saveRecovery([], 'new draft', 'second'), { name: 'QuotaExceededError' });
    const [copy] = listRecoveries();
    assert.deepEqual(copy.turns, turns);
    assert.equal(copy.draft, 'پیش‌نویس');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});

test('independent tabs recover their own drafts and can select an older copy', async t => {
  const storage = {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const ref = value => ({ value });
  globalThis.Vue = { ref, shallowRef: ref, computed: fn => ({ get value() { return fn(); } }), nextTick: fn => fn() };
  t.after(() => {
    delete globalThis.Vue;
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  const { useConversation } = await import('../docs/conversation.js');
  const dialog = ref({ showModal() {}, close() {} });
  const tab = () => useConversation({ transcriptLog: ref(null), recoveryDialog: dialog, beforeRestore() {} });
  const first = tab();
  const second = tab();
  first.offerRecovery(false);
  second.offerRecovery(false);
  first.addTurn('caption', 'First tab');
  first.draft.value = 'First draft';
  assert.equal(first.autoSave(), true);
  second.draft.value = 'Second draft';
  second.markChanged();
  assert.equal(second.autoSave(), true);

  const restored = tab();
  restored.offerRecovery(false);
  assert.equal(restored.recoveryOptions.value.length, 2);
  restored.selectedRecovery.value = restored.recoveryOptions.value.find(copy => copy.preview === 'First draft').key;
  // A later autosave from the first tab stays recoverable when an older copy is restored.
  first.draft.value = 'Edited first draft';
  first.markChanged();
  assert.equal(first.autoSave(), true);
  restored.resolveRecovery(true);
  assert.equal(restored.draft.value, 'First draft');
  assert.equal(restored.turns.value[0].text, 'First tab');
  assert.deepEqual(listRecoveries().map(copy => copy.draft).sort(), ['Edited first draft', 'First draft', 'Second draft']);
});

test('a new conversation removes the old recovery copy and keeps later turns separate', async t => {
  const storage = {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const ref = value => ({ value });
  globalThis.Vue = { ref, shallowRef: ref, computed: fn => ({ get value() { return fn(); } }), nextTick: fn => fn() };
  t.after(() => {
    delete globalThis.Vue;
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  const { useConversation } = await import('../docs/conversation.js');
  const conversation = useConversation({ transcriptLog: ref(null) });
  conversation.addTurn('caption', 'Private words');
  assert.equal(conversation.autoSave(), true);
  const [{ id }] = conversation.turns.value;
  conversation.clearTurns();
  assert.deepEqual(conversation.turns.value, []);
  assert.deepEqual(listRecoveries(), []);
  assert.ok(!JSON.stringify(storage).includes('Private words'));
  conversation.addTurn('caption', 'Next person');
  assert.notEqual(conversation.turns.value[0].id, id);
});

test('one ordered conversation can be exported together or by speaker', async t => {
  const ref = value => ({ value });
  globalThis.Vue = { ref, shallowRef: ref, computed: fn => ({ get value() { return fn(); } }), nextTick: fn => fn() };
  const files = [];
  globalThis.showSaveFilePicker = async ({ suggestedName }) => ({
    createWritable: async () => ({
      async write(blob) { files.push([suggestedName, await blob.text()]); },
      async close() {},
    }),
  });
  t.after(() => {
    delete globalThis.Vue;
    delete globalThis.showSaveFilePicker;
  });
  const { useConversation } = await import('../docs/conversation.js');
  const log = { scrollHeight: 420, scrollTop: 0, clientHeight: 200 };
  const conversation = useConversation({
    transcriptLog: ref(log), saveDialog: ref({ showModal() {}, close() {} }),
    t: key => ({ defaultFile: 'Conversation', otherSide: 'Other person', reply: 'Your reply' })[key],
  });
  conversation.transcriptScrolled();
  conversation.addTurn('caption', 'Did you get my message?');
  const replyId = conversation.reserveTurn();
  conversation.addTurn('caption', 'I sent it yesterday.');
  conversation.addTurn('reply', 'Yes, I got it.', replyId);
  conversation.draft.value = 'An unfinished reply';
  assert.equal(conversation.newTurnsBelow.value, true);
  conversation.showNewestTurns();
  assert.equal(log.scrollTop, log.scrollHeight);
  assert.deepEqual(conversation.turns.value.map(turn => turn.side), ['caption', 'reply', 'caption']);

  const [heard] = conversation.turns.value;
  assert.equal(conversation.editTurn(heard.id, '   '), false);
  assert.equal(conversation.editTurn(999, 'Unknown turn'), false);
  assert.equal(heard.text, 'Did you get my message?');
  assert.equal(conversation.editTurn(heard.id, ' Did you get my massage? '), true);
  assert.equal(heard.text, 'Did you get my massage?');
  assert.equal(conversation.editTurn(heard.id, 'Did you get my message?'), true);

  conversation.openSave();
  assert.equal(conversation.exportScope.value, 'all');
  await conversation.exportConversation();
  conversation.openSave();
  conversation.exportScope.value = 'caption';
  conversation.fileName.value = 'Captions';
  await conversation.exportConversation();
  conversation.openSave();
  conversation.exportScope.value = 'reply';
  conversation.fileName.value = 'Replies';
  await conversation.exportConversation();

  assert.deepEqual(files, [
    ['Conversation.txt', 'Other person: Did you get my message?\n\nYour reply: Yes, I got it.\n\nOther person: I sent it yesterday.\n'],
    ['Captions.txt', 'Other person: Did you get my message?\n\nOther person: I sent it yesterday.\n'],
    ['Replies.txt', 'Your reply: Yes, I got it.\n'],
  ]);
  assert.equal(conversation.turns.value.length, 3);
  assert.equal(conversation.draft.value, 'An unfinished reply');
});

const env = { PAGES_ORIGIN: 'https://example.github.io' };
const api = (operation, body, origin = env.PAGES_ORIGIN) => new Request(`https://coda.example/api/${operation}`, {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Gemini-Key': 'synthetic_test_key' },
  body: JSON.stringify(body),
});

test('Worker validates the origin, route, and text limit before using Gemini', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected call'); });
  const untrusted = await worker.fetch(api('correct', { text: 'سلام' }, 'https://untrusted.example'), env);
  const missing = api('correct', { text: 'سلام' });
  missing.headers.delete('Origin');
  const withoutOrigin = await worker.fetch(missing, env);
  const sameOrigin = await worker.fetch(api('correct', {}, new URL(missing.url).origin), env);
  const oversized = await worker.fetch(api('correct', { text: 'آ'.repeat(REWRITE_LIMIT + 1) }), env);
  const unknown = await worker.fetch(api('arbitrary', {}), env);
  const preflight = await worker.fetch(new Request('https://coda.example/api/correct', {
    method: 'OPTIONS', headers: { Origin: env.PAGES_ORIGIN },
  }), env);
  assert.equal(untrusted.status, 403);
  assert.equal(withoutOrigin.status, 403);
  assert.notEqual(sameOrigin.status, 403);
  assert.equal(untrusted.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(oversized.status, 413);
  assert.equal(unknown.status, 404);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), env.PAGES_ORIGIN);
  assert.equal(upstream.mock.callCount(), 0);
});

test('Worker sends bounded text, emits binary TTS, and constrains Live tokens to captioning', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', (url, request) => {
    assert.equal(request.headers['x-goog-api-key'], 'synthetic_test_key');
    assert.ok(!url.includes('synthetic_test_key'));
    if (url.endsWith('/auth_tokens')) return Response.json({ name: 'auth_tokens/test-token' });
    if (url.endsWith('/interactions')) return Response.json({
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'UklGRg==' }] }],
    });
    return Response.json({ candidates: [{ content: { parts: [{ text: 'درود' }] } }] });
  });
  const rewrite = await worker.fetch(api('correct', { text: 'سلام', context: 'private unrelated turn' }), env);
  assert.deepEqual(await rewrite.json(), { text: 'درود' });
  assert.ok(!upstream.mock.calls[0].arguments[1].body.includes('private unrelated turn'));
  assert.match(rewrite.headers.get('Cache-Control'), /no-store/);
  const speech = await worker.fetch(api('tts', { text: 'سلام', language: 'fa-IR' }), env);
  assert.equal(speech.headers.get('Content-Type'), 'audio/wav');
  assert.equal(await speech.text(), 'RIFF');
  assert.equal(JSON.parse(upstream.mock.calls[1].arguments[1].body).store, false);
  const live = await worker.fetch(api('live-token', { language: 'auto' }), env);
  const liveRequest = JSON.parse(upstream.mock.calls[2].arguments[1].body);
  assert.equal(liveRequest.uses, 1);
  assert.deepEqual(liveRequest.bidiGenerateContentSetup.inputAudioTranscription.languageCodes, []);
  assert.deepEqual(liveRequest.bidiGenerateContentSetup.generationConfig.responseModalities, ['TEXT']);
  assert.deepEqual((await live.json()).setup, liveRequest.bidiGenerateContentSetup);
});
