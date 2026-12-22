import assert from 'node:assert/strict';
import { test } from 'node:test';

const ref = value => ({ value });
globalThis.Vue = { ref, reactive: value => value, computed: fn => ({ get value() { return fn(); } }), nextTick() {} };
const { cleanReplies, QUICK_REPLY_LENGTH, QUICK_REPLY_LIMIT, useQuickReplies } = await import('../docs/quick-replies.js');
const defaults = language => language === 'fa-IR' ? ['سلام', 'بله'] : ['Hello', 'Yes'];
const setup = saved => {
  const replyLanguage = ref('en-US');
  return { replyLanguage, ...useQuickReplies({ replyLanguage, saved, defaults, dialog: ref({ showModal() {}, close() {} }) }) };
};

test('saved phrases are trimmed, unique, and limited', () => {
  assert.deepEqual(cleanReplies([' Hi ', 'Hi', '', 7, null, 'Bye']), ['Hi', 'Bye']);
  assert.deepEqual(cleanReplies('Hi'), []);
  assert.equal(cleanReplies(Array.from({ length: 50 }, (_, index) => `${index}`)).length, QUICK_REPLY_LIMIT);
  assert.equal(Array.from(cleanReplies(['🌱'.repeat(500)])[0]).length, QUICK_REPLY_LENGTH);
});

test('each reply language keeps its own list and falls back to the built-in one', () => {
  const replies = setup({ 'fa-IR': ['من ناشنوا هستم'], 'en-US': 'damaged' });
  assert.deepEqual(replies.quickReplies.value, ['Hello', 'Yes']);
  replies.editQuickReplies();
  replies.removePhrase(replies.phraseRows.value[0].id);
  replies.addPhrase();
  replies.phraseRows.value.at(-1).text = ' I am Deaf ';
  assert.deepEqual(replies.quickReplies.value, ['Hello', 'Yes']);
  replies.savePhrases();
  assert.deepEqual(replies.quickReplies.value, ['Yes', 'I am Deaf']);
  replies.replyLanguage.value = 'fa-IR';
  assert.deepEqual(replies.quickReplies.value, ['من ناشنوا هستم']);
  replies.editQuickReplies();
  replies.resetPhrases();
  replies.savePhrases();
  assert.deepEqual(replies.quickReplies.value, ['سلام', 'بله']);
  assert.deepEqual(Object.keys(replies.customReplies), ['en-US']);
});
