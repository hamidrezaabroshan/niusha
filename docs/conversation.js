// Conversation turns and the reply draft, with autosave, crash recovery, and named export.
import { AUTOSAVE_INTERVAL } from './config.js';
import { loadRecovery, saveRecovery } from './storage.js';

const { computed, nextTick, ref } = globalThis.Vue;

export function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

// beforeRestore stops listening and live speech before a recovery copy replaces the conversation.
export function useConversation({ t, captionLog, saveDialog, recoveryDialog, beforeRestore }) {
  const turns = ref([]);
  const captions = computed(() => turns.value.filter(turn => turn.side === 'caption'));
  const draft = ref('');
  const recoveryStatus = ref('recoveryIdle');
  const saveStatus = ref('');
  const fileName = ref('');
  const saving = ref(false);
  const canPickFile = typeof globalThis.showSaveFilePicker === 'function';
  let nextTurn = 1;
  let recoveryCopy;
  let recoveryDirty = false;
  let autosaveTimer;

  function addTurn(side, text, id = nextTurn++) {
    if (!text.trim()) return;
    const turn = { id, side, text: text.trim() };
    const index = turns.value.findIndex(existing => existing.id > id);
    if (index === -1) turns.value.push(turn);
    else turns.value.splice(index, 0, turn);
    recoveryDirty = true;
  }

  // Reserve a turn id now so a reply keeps its place when it is added after playback.
  function reserveTurn() {
    return nextTurn++;
  }

  function markChanged() {
    recoveryDirty = true;
  }

  function autoSave() {
    if (recoveryCopy || !recoveryDirty) return true;
    try {
      saveRecovery(turns.value, draft.value);
      recoveryDirty = false;
      recoveryStatus.value = 'recoverySaved';
      return true;
    } catch {
      recoveryStatus.value = 'autosave_error';
      return false;
    }
  }

  function resolveRecovery(restore) {
    if (restore && recoveryCopy) {
      beforeRestore();
      turns.value = recoveryCopy.turns;
      nextTurn = turns.value.reduce((largest, turn) => Math.max(largest, turn.id + 1), 1);
      draft.value = recoveryCopy.draft;
      recoveryStatus.value = 'restored';
    }
    recoveryCopy = undefined;
    recoveryDialog.value.close();
    if (!restore) {
      recoveryDirty = true;
      autoSave();
    }
    nextTick(() => {
      const log = captionLog.value;
      if (log) log.scrollTop = log.scrollHeight;
    });
  }

  function offerRecovery(afterRefresh) {
    try {
      recoveryCopy = loadRecovery();
      if (recoveryCopy) {
        if (afterRefresh) resolveRecovery(true);
        else recoveryDialog.value.showModal();
      }
    } catch {
      recoveryStatus.value = 'recovery_error';
    }
  }

  function startAutosave() {
    autosaveTimer = setInterval(autoSave, AUTOSAVE_INTERVAL);
  }

  function stopAutosave() {
    clearInterval(autosaveTimer);
  }

  function openSave() {
    fileName.value = t('defaultFile');
    saveStatus.value = '';
    saveDialog.value.showModal();
  }

  async function exportConversation() {
    if (saving.value) return;
    const name = fileName.value.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/\.txt$/iu, '').trim();
    if (!name) return;
    const content = turns.value.map(turn => `${t(turn.side === 'caption' ? 'otherSide' : 'reply')}: ${turn.text}`).join('\n\n');
    const blob = new Blob([content + '\n'], { type: 'text/plain;charset=utf-8' });
    saving.value = true;
    try {
      if (canPickFile) {
        const handle = await globalThis.showSaveFilePicker({
          suggestedName: `${name}.txt`,
          types: [{ description: 'UTF-8', accept: { 'text/plain': ['.txt'] } }],
        });
        const file = await handle.createWritable();
        try {
          await file.write(blob);
          await file.close();
        } catch (error) {
          await file.abort().catch(() => {});
          throw error;
        }
        saveStatus.value = 'saved';
      } else {
        downloadFile(blob, `${name}.txt`);
        saveStatus.value = 'downloaded';
      }
      saveDialog.value.close();
    } catch (error) {
      if (error.name === 'AbortError') saveDialog.value.close();
      else saveStatus.value = 'save_error';
    } finally {
      saving.value = false;
    }
  }

  return {
    turns, captions, draft, recoveryStatus, saveStatus, fileName, saving, canPickFile,
    addTurn, reserveTurn, markChanged, autoSave, resolveRecovery, offerRecovery, startAutosave, stopAutosave,
    openSave, exportConversation,
  };
}
