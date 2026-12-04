import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REWRITE_LIMIT, SPEECH_LIMIT } from '../docs/config.js';
import { downloadOfflineModels, hasOfflineModels, offlineAssetCount, readOfflineAssets, shenavaAssets } from '../docs/offline-models.js';
import { moveSpeechCursor, nextChunk, typingPause } from '../docs/speech-text.js';
import { loadRecovery, saveRecovery } from '../docs/storage.js';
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

test('offline model download resumes missing files and both runs use the saved assets', async t => {
  const stores = new Map();
  const previousCaches = globalThis.caches;
  globalThis.caches = {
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
  let raw;
  let fail = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => raw,
      setItem: (_key, value) => {
        if (fail) throw new DOMException('Storage full', 'QuotaExceededError');
        raw = value;
      },
    },
  });
  try {
    const turns = [{ id: 1, side: 'caption', text: 'سلام' }, { id: 2, side: 'reply', text: 'درود' }];
    saveRecovery(turns, 'پیش‌نویس');
    fail = true;
    assert.throws(() => saveRecovery([], 'new draft'), { name: 'QuotaExceededError' });
    assert.deepEqual(loadRecovery(), { version: 1, turns, draft: 'پیش‌نویس' });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});

const env = { PAGES_ORIGIN: 'https://example.github.io' };
const api = (operation, body, origin = env.PAGES_ORIGIN) => new Request(`https://niusha.example/api/${operation}`, {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Gemini-Key': 'synthetic_test_key' },
  body: JSON.stringify(body),
});

test('Worker validates the origin, route, and text limit before using Gemini', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected call'); });
  const untrusted = await worker.fetch(api('correct', { text: 'سلام' }, 'https://untrusted.example'), env);
  const oversized = await worker.fetch(api('correct', { text: 'آ'.repeat(REWRITE_LIMIT + 1) }), env);
  const unknown = await worker.fetch(api('arbitrary', {}), env);
  const preflight = await worker.fetch(new Request('https://niusha.example/api/correct', {
    method: 'OPTIONS', headers: { Origin: env.PAGES_ORIGIN },
  }), env);
  assert.equal(untrusted.status, 403);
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
