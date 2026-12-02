const RECOVERY_KEY = 'niusha:conversation:v1';
const SETTINGS_KEY = 'niusha:settings:v1';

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

export function loadRecovery() {
  const raw = localStorage.getItem(RECOVERY_KEY);
  if (!raw) return null;
  const copy = JSON.parse(raw);
  if (copy.version !== 1 || typeof copy.draft !== 'string' || !Array.isArray(copy.turns)
      || !copy.turns.every(turn => ['caption', 'reply'].includes(turn.side)
        && typeof turn.text === 'string' && Number.isSafeInteger(turn.id))) {
    throw new Error('recovery_error');
  }
  return copy.turns.length || copy.draft ? copy : null;
}

export function saveRecovery(turns, draft) {
  // One synchronous replacement preserves the previous value if quota is exceeded.
  localStorage.setItem(RECOVERY_KEY, JSON.stringify({ version: 1, turns, draft }));
}

function openKeys() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('niusha-credentials', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keyTransaction(mode, action) {
  const database = await openKeys();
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
