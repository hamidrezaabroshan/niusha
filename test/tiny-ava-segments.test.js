import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

async function loadWorker() {
  const source = await readFile(new URL('../docs/tiny-ava-worker.js', import.meta.url), 'utf8');
  const context = vm.createContext({ self: {}, postMessage() {}, TextEncoder, TextDecoder });
  vm.runInContext(source, context);
  // Copy results out of the worker's realm so assertions compare plain arrays.
  const plain = fn => (...args) => JSON.parse(JSON.stringify(fn(...args)));
  vm.runInContext('enLex = new Map()', context);
  return {
    splitSegments: plain(context.splitSegments), groupWords: plain(context.groupWords),
    englishToWords: plain(context.englishToWords), splitLangSpans: plain(context.splitLangSpans),
  };
}

test('offline English speech preserves numbers and reads standalone digits in the selected language', async () => {
  const { englishToWords, splitLangSpans, splitSegments } = await loadWorker();
  assert.deepEqual(englishToWords('Meet at 5'), englishToWords('Meet at five'));
  assert.notDeepEqual(englishToWords('Take 2 tablets'), englishToWords('Take 9 tablets'));
  assert.deepEqual(englishToWords('3.50'), englishToWords('three point five zero'));
  assert.deepEqual(englishToWords('۱٬۲۰۵'), englishToWords('one thousand two hundred five'));
  assert.deepEqual(englishToWords('7:05'), englishToWords('seven oh five'));
  assert.deepEqual(splitLangSpans('۱۲', 'en'), [['en', '۱۲']]);
  assert.deepEqual(splitSegments('۳.۵ kg'), ['۳.۵ kg']);
});

test('offline voice reads long text in short parts', async () => {
  const { splitSegments, groupWords } = await loadWorker();
  const words = Array.from({ length: 30 }, (_, index) => `کلمه${index}`);
  const segments = splitSegments(words.join(' '));
  assert.deepEqual(segments.map(segment => segment.split(' ').length), [14, 14, 2]);
  assert.ok(segments[0].endsWith(','));
  assert.equal(segments.join(' ').replace(/,/g, ''), words.join(' '));

  assert.deepEqual(splitSegments('سلام، خوبی؟ من خوبم. 3.5 kg'), ['سلام,', 'خوبی?', 'من خوبم.', '3.5 kg']);
  assert.deepEqual(splitSegments('... !'), []);

  const groups = groupWords('یک دو سه چهار پنج شش هفت هشت', 6, 48);
  assert.deepEqual(groups, ['یک دو سه چهار پنج شش', 'هفت هشت']);
  assert.ok(groupWords('ا'.repeat(30) + ' ' + 'ب'.repeat(30), 6, 48).length === 2);
});
