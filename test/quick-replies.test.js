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

test('each place has its own list and keeps lists saved before places existed', () => {
  const lists = { general: ['Hello'], doctor: ['It hurts'] };
  const create = savedPlace => useQuickReplies({
    replyLanguage: ref('en-US'), savedPlace, saved: { 'en-US': ['My own'] },
    defaults: (_language, place) => lists[place], dialog: ref({ showModal() {}, close() {} }),
  });
  assert.equal(create('moon').place.value, 'general');
  const replies = create('doctor');
  assert.deepEqual(replies.quickReplies.value, ['It hurts']);
  replies.editQuickReplies();
  replies.phraseRows.value[0].text = 'My back hurts';
  replies.savePhrases();
  assert.deepEqual(replies.quickReplies.value, ['My back hurts']);
  replies.place.value = 'general';
  assert.deepEqual(replies.quickReplies.value, ['My own']);
});

test('every place has replies in both languages', async () => {
  const { PLACES } = await import('../docs/quick-replies.js');
  const { messages } = await import('../docs/i18n.js');
  for (const { placeNames, placeReplies } of [messages.fa, messages.en]) {
    assert.deepEqual(Object.keys(placeNames), PLACES);
    for (const place of PLACES.slice(1)) assert.deepEqual(cleanReplies(placeReplies[place]), placeReplies[place]);
  }
});
