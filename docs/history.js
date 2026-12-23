// Earlier conversations, kept only on this device and only after the user turns this on.
import { listRecoveries, removeRecovery } from './storage.js';

const { computed, nextTick, ref, shallowRef } = globalThis.Vue;
const DATABASE = 'coda-history';
const STORE = 'conversations';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, action) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

const deviceStore = {
  list: () => transact('readonly', store => store.getAll()),
  put: records => transact('readwrite', store => { for (const record of records) store.put(record); }),
  remove: ids => transact('readwrite', store => { for (const id of ids) store.delete(id); }),
};

const DIGITS = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';

// Arabic and Persian keyboards produce different characters for the same letter or digit.
export function searchable(text) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/gu, '')
    .replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[أإٱ]/gu, 'ا').replace(/[ةۀ]/gu, 'ه')
    .replace(/[۰-۹٠-٩]/gu, digit => DIGITS.indexOf(digit) % 10)
    .replace(/[\s\u200c]+/gu, ' ').trim();
}

export function findConversations(conversations, query) {
  const wanted = searchable(query);
  const matches = [];
  for (const conversation of conversations) {
    const turn = wanted ? conversation.turns.find(({ text }) => searchable(text).includes(wanted)) : conversation.turns[0];
    if (turn) matches.push({ conversation, preview: turn.text });
  }
  return matches;
}

const plainRecord = ({ id, startedAt, turns }) => ({
  id, startedAt, turns: turns.map(({ id: turnId, side, text }) => ({ id: turnId, side, text })),
});

// current() describes the open conversation. It joins the list once a new conversation starts.
export function useHistory({ enabled, current, dialog, store = deviceStore }) {
  const conversations = shallowRef([]);
  const historyQuery = ref('');
  const openedConversation = shallowRef(null);
  // The id waiting for a second press on Delete, or 'all'.
  const confirmingDelete = ref('');
  const historyError = ref('');
  const historyMatches = computed(() => findConversations(conversations.value, historyQuery.value));
  // Saves and deletions run one at a time, so a save already under way cannot undo a later deletion.
  let queue = Promise.resolve();

  function run(action, error) {
    const result = queue.then(action).then(() => {
      if (historyError.value === error) historyError.value = '';
      return true;
    }, () => {
      historyError.value = error;
      return false;
    });
    queue = result;
    return result;
  }

  function keepConversation() {
    const conversation = current();
    if (!enabled.value || !conversation.turns.length) return Promise.resolve(true);
    const record = plainRecord(conversation);
    return run(() => store.put([record]), 'history_error');
  }

  // The last seconds before the app closed may only be in the recovery copy.
  function keepRecovered() {
    if (!enabled.value) return;
    let copies;
    try { copies = listRecoveries(); } catch { return; }
    // Oldest first, so the newest copy of a conversation is the one that stays.
    const records = copies.reverse().filter(copy => copy.kept && copy.conversationId && copy.turns.length)
      .map(copy => plainRecord({ id: copy.conversationId, startedAt: copy.startedAt, turns: copy.turns }));
    if (records.length) void run(() => store.put(records), 'history_error');
  }

  async function loadConversations() {
    await run(async () => {
      const records = await store.list();
      conversations.value = records.filter(({ id }) => id !== current().id).sort((a, b) => b.startedAt - a.startedAt);
    }, 'history_load_error');
  }

  async function focusHeading() {
    await nextTick();
    dialog.value?.querySelector('h2')?.focus();
  }

  async function openHistory() {
    historyQuery.value = '';
    openedConversation.value = null;
    confirmingDelete.value = '';
    dialog.value.showModal();
    await loadConversations();
  }

  function viewConversation(conversation) {
    openedConversation.value = conversation;
    confirmingDelete.value = '';
    return focusHeading();
  }

  async function deleteConversations(ids) {
    confirmingDelete.value = '';
    const removed = await run(() => store.remove(ids), 'history_delete_error');
    if (!removed) return;
    // A recovery copy would otherwise bring a deleted conversation back at the next launch.
    try {
      for (const copy of listRecoveries()) if (ids.includes(copy.conversationId)) removeRecovery(copy);
    } catch {}
    conversations.value = conversations.value.filter(({ id }) => !ids.includes(id));
    openedConversation.value = null;
    await focusHeading();
  }

  // Turning this off takes back the open conversation. Earlier ones stay until the user deletes them.
  function forgetCurrent() {
    const { id } = current();
    return run(() => store.remove([id]), 'history_delete_error');
  }

  return {
    conversations, historyQuery, historyMatches, openedConversation, confirmingDelete, historyError,
    keepConversation, keepRecovered, openHistory, viewConversation, deleteConversations, forgetCurrent,
  };
}
