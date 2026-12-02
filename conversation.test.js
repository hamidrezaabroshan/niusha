import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REWRITE_LIMIT, SPEECH_LIMIT } from './docs/config.js';
import { moveSpeechCursor, nextChunk, typingPause } from './docs/speech-text.js';
import { loadRecovery, saveRecovery } from './docs/storage.js';
import worker from './worker.js';

test('live speech breaks at Persian punctuation, pauses, and Unicode limits', () => {
  assert.equal(nextChunk('حالت چطور است؟ خوبم'), 'حالت چطور است؟');
  assert.equal(nextChunk('پاسخ ناتمام'), '');
  assert.equal(nextChunk('پاسخ ناتمام', true), 'پاسخ ناتمام');
  const text = 'مدرسه '.repeat(40) + '🌱';
  const first = nextChunk(text, false, 178);
  assert.ok(first.endsWith(' '));
  assert.ok(Array.from(first).length <= 178);
  assert.equal(nextChunk('🌱'.repeat(181)), '🌱'.repeat(SPEECH_LIMIT));
  assert.ok(typingPause([420, 450, 400]) > typingPause([80, 70, 90]));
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
