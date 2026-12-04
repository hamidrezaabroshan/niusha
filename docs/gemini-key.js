// The user's saved Gemini API key: Save key, Forget key, and its status.
import { forgetKey, hasKey, saveKey } from './storage.js';

const { ref } = globalThis.Vue;

// beforeForget cancels Gemini work before the saved key is removed.
export function useGeminiKey({ beforeForget }) {
  const keyInput = ref('');
  const keySaved = ref(false);
  const keyBusy = ref(true);
  const keyStatus = ref('');

  async function updateKey(remove = false) {
    if (keyBusy.value) return;
    const value = keyInput.value.trim();
    keyInput.value = '';
    if (!remove && !/^[A-Za-z0-9_-]{10,512}$/.test(value)) {
      keyStatus.value = 'key_invalid';
      return;
    }
    keyBusy.value = true;
    keyStatus.value = 'keyPending';
    try {
      if (remove) {
        beforeForget();
        await forgetKey();
      } else {
        await saveKey(value);
      }
      keySaved.value = !remove;
      keyStatus.value = remove ? 'keyForgotten' : 'keySaved';
    } catch {
      keyStatus.value = 'key_error';
    } finally {
      keyBusy.value = false;
    }
  }

  async function loadKeyState() {
    try {
      keySaved.value = await hasKey();
    } catch {
      keyStatus.value = 'key_error';
    } finally {
      keyBusy.value = false;
    }
  }

  return { keyInput, keySaved, keyBusy, keyStatus, updateKey, loadKeyState };
}
