const RECOVERY_KEY = 'coda:conversation:v1';
const RECOVERY_PREFIX = 'coda:conversation:v2:';
const SETTINGS_KEY = 'coda:settings:v1';
// The app was called Niusha before. Data saved under that name is moved, never dropped.
const OLD_PREFIX = 'niusha:';

export function moveOldStorage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = globalThis[name];
      for (const oldKey of Object.keys(storage).filter(key => key.startsWith(OLD_PREFIX))) {
        const key = 'coda:' + oldKey.slice(OLD_PREFIX.length);
        const value = storage.getItem(oldKey);
        // The tab's recovery entry holds the name of another key.
        if (storage.getItem(key) === null) {
          storage.setItem(key, value.startsWith(OLD_PREFIX) ? 'coda:' + value.slice(OLD_PREFIX.length) : value);
        }
        storage.removeItem(oldKey);
      }
    } catch {
      // Storage is full or blocked. The old copy stays, and the next launch tries again.
    }
  }
}

export function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? {};
  } catch {
    return {};
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function parseRecovery(raw) {
  const copy = JSON.parse(raw);
  if (!copy || ![1, 2].includes(copy.version) || typeof copy.draft !== 'string' || !Array.isArray(copy.turns)
      || !copy.turns.every(turn => turn && ['caption', 'reply'].includes(turn.side)
        && typeof turn.text === 'string' && Number.isSafeInteger(turn.id))) {
    throw new Error('recovery_error');
  }
  return copy.turns.length || copy.draft ? copy : null;
}

export function saveRecovery(turns, draft, revision, details = {}) {
  const key = RECOVERY_PREFIX + revision;
  localStorage.setItem(key, JSON.stringify({ ...details, version: 2, savedAt: Date.now(), turns, draft }));
  return key;
}

export function listRecoveries() {
  const copies = [];
  let invalid = false;
  for (const key of Object.keys(localStorage)) {
    if (key !== RECOVERY_KEY && !key.startsWith(RECOVERY_PREFIX)) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const copy = parseRecovery(raw);
      if (copy) copies.push({ ...copy, key, raw });
    } catch {
      invalid = true;
    }
  }
  if (invalid && !copies.length) throw new Error('recovery_error');
  return copies.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
}

export function removeRecovery({ key, raw }) {
  // Current records are immutable. Older app versions share a mutable recovery key.
  if (key !== RECOVERY_KEY || localStorage.getItem(key) === raw) localStorage.removeItem(key);
}

function openKeys(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function runKeyTransaction(name, mode, action) {
  const database = await openKeys(name);
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('keys', mode);
      const request = action(transaction.objectStore('keys'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

const KEY_DATABASE = 'coda-credentials';
const OLD_KEY_DATABASE = 'niusha-credentials';
let oldKeyMove;

async function moveOldKey() {
  const databases = await indexedDB.databases?.();
  if (databases && !databases.some(({ name }) => name === OLD_KEY_DATABASE)) return;
  const record = await runKeyTransaction(OLD_KEY_DATABASE, 'readonly', store => store.get('gemini'));
  if (record) {
    if (!await runKeyTransaction(KEY_DATABASE, 'readonly', store => store.get('gemini'))) {
      await runKeyTransaction(KEY_DATABASE, 'readwrite', store => store.put(record, 'gemini'));
    }
    // Delete the record itself first, so a forgotten key cannot return if the database is still in use.
    await runKeyTransaction(OLD_KEY_DATABASE, 'readwrite', store => store.delete('gemini'));
  }
  indexedDB.deleteDatabase(OLD_KEY_DATABASE);
}

async function keyTransaction(mode, action) {
  oldKeyMove ??= moveOldKey();
  try {
    await oldKeyMove;
  } catch (error) {
    oldKeyMove = undefined;
    throw error;
  }
  return runKeyTransaction(KEY_DATABASE, mode, action);
}

const getKeyRecord = () => keyTransaction('readonly', store => store.get('gemini'));
export const forgetKey = () => keyTransaction('readwrite', store => store.delete('gemini'));
export const hasKey = async () => Boolean(await getKeyRecord());

export async function saveKey(credential) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(credential);
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
    await keyTransaction('readwrite', store => store.put({ key, iv, ciphertext }, 'gemini'));
  } finally {
    bytes.fill(0);
  }
}

export async function readKey() {
  const record = await getKeyRecord();
  if (!record) throw new Error('key_required');
  const { key, iv, ciphertext } = record;
  const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext));
  try {
    return new TextDecoder().decode(bytes);
  } finally {
    bytes.fill(0);
  }
}
