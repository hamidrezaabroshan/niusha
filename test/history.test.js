import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.Vue = {
  computed: get => ({ get value() { return get(); } }), nextTick: async () => {},
  ref: value => ({ value }), shallowRef: value => ({ value }),
};
const { findConversations, searchable, useHistory } = await import('../docs/history.js');

const turn = (id, text, side = 'caption') => ({ id, side, text });

function setup(t, { enabled = true, recoveries = {} } = {}) {
  const storage = Object.assign(Object.create({
    getItem(key) { return this[key] ?? null; }, removeItem(key) { delete this[key]; },
  }), recoveries);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : delete globalThis.localStorage);
  const records = new Map();
  const store = {
    list: async () => [...records.values()],
    put: async items => { for (const item of items) records.set(item.id, structuredClone(item)); },
    remove: async ids => { for (const id of ids) records.delete(id); },
  };
  const open = { id: 'now', startedAt: 30, turns: [turn(1, 'Current')] };
  const keep = { value: enabled };
  const history = useHistory({
    enabled: keep, current: () => open, store, dialog: { value: { showModal() {}, querySelector: () => null } },
  });
  return { history, keep, open, records, storage, store };
}

test('search treats Persian and Arabic letters, digits and half-spaces alike', () => {
  assert.equal(searchable('كتاب‌هاي ۱۲٣'), searchable('کتاب های 123'));
  const conversations = [{ id: 'a', turns: [turn(1, 'Hello'), turn(2, 'نوبت شما ساعت ۵ است')] }, { id: 'b', turns: [turn(1, 'Bye')] }];
  assert.deepEqual(findConversations(conversations, 'ساعت 5').map(match => [match.conversation.id, match.preview]), [['a', 'نوبت شما ساعت ۵ است']]);
  assert.deepEqual(findConversations(conversations, ' ').map(match => match.preview), ['Hello', 'Bye']);
});

test('nothing is kept until the user turns it on', async t => {
  const copy = JSON.stringify({ version: 2, savedAt: 1, draft: '', turns: [turn(1, 'Old')], conversationId: 'old', startedAt: 1, kept: true });
  const { history, records } = setup(t, { enabled: false, recoveries: { 'coda:conversation:v2:a:1': copy } });
  history.keepRecovered();
  assert.equal(await history.keepConversation(), true);
  assert.equal(records.size, 0);
});

test('earlier conversations are listed newest first without the open one', async t => {
  const { history, open, records } = setup(t);
  await history.keepConversation();
  open.turns.push(turn(2, 'More'));
  await history.keepConversation();
  assert.equal(records.get('now').turns.length, 2);
  records.set('a', { id: 'a', startedAt: 10, turns: [turn(1, 'A')] });
  records.set('b', { id: 'b', startedAt: 20, turns: [turn(1, 'B')] });
  await history.openHistory();
  assert.deepEqual(history.conversations.value.map(({ id }) => id), ['b', 'a']);
  await history.forgetCurrent();
  assert.deepEqual([...records.keys()], ['a', 'b']);
});

test('a deleted conversation cannot return from its recovery copy or a save under way', async t => {
  const copy = id => JSON.stringify({ version: 2, savedAt: 1, draft: '', turns: [turn(1, id)], conversationId: id, startedAt: 1, kept: id !== 'private' });
  const { history, records, storage } = setup(t, { recoveries: {
    'coda:conversation:v2:a:1': copy('a'), 'coda:conversation:v2:b:1': copy('b'), 'coda:conversation:v2:c:1': copy('private'),
  } });
  history.keepRecovered();
  await history.deleteConversations(['a']);
  assert.deepEqual([...records.keys()], ['b']);
  assert.deepEqual(Object.keys(storage), ['coda:conversation:v2:b:1', 'coda:conversation:v2:c:1']);
});

test('a failed save is reported and cleared by the next good one', async t => {
  const { history, store } = setup(t);
  const { put } = store;
  store.put = async () => { throw new Error('full'); };
  assert.equal(await history.keepConversation(), false);
  assert.equal(history.historyError.value, 'history_error');
  store.put = put;
  assert.equal(await history.keepConversation(), true);
  assert.equal(history.historyError.value, '');
});
