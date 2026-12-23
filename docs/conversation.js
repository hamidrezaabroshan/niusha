// Conversation turns and the reply draft, with autosave, crash recovery, and named export.
import { AUTOSAVE_INTERVAL } from './config.js';
import { listRecoveries, removeRecovery, saveRecovery } from './storage.js';

const { computed, nextTick, ref, shallowRef } = globalThis.Vue;
const TAB_RECOVERY_KEY = 'coda:tab-recovery';

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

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
// kept tells whether earlier conversations stay on this device. onSaved runs after each recovery copy.
export function useConversation({ t, transcriptLog, saveDialog, recoveryDialog, beforeRestore, kept = () => false, onSaved = () => {} }) {
  const turns = ref([]);
  const newTurnsBelow = ref(false);
  const draft = ref('');
  const recoveryStatus = ref('recoveryIdle');
  const saveStatus = ref('');
  const fileName = ref('');
  const exportScope = ref('all');
  // An earlier conversation being saved as a file, or null for the open one.
  const savedTurns = shallowRef(null);
  const saveTurns = computed(() => savedTurns.value ?? turns.value);
  const exportTurns = computed(() => exportScope.value === 'all'
    ? saveTurns.value : saveTurns.value.filter(turn => turn.side === exportScope.value));
  const canExport = computed(() => exportTurns.value.length > 0);
  const saving = ref(false);
  const canPickFile = typeof globalThis.showSaveFilePicker === 'function';
  const recoveryOptions = ref([]);
  const selectedRecovery = ref('');
  // A new document gets its own writer even when a browser duplicates sessionStorage.
  const recoveryId = newId();
  let conversationId = newId();
  let startedAt = 0;
  let nextTurn = 1;
  let recoveryCopies = [];
  let restoredCopy;
  let savedCopy;
  let recoveryRevision = 0;
  let recoveryDirty = false;
  let autosaveTimer;
  let followingTranscript = true;
  let lastScrollTop = 0;

  function transcriptScrolled() {
    const log = transcriptLog.value;
    if (!log) return;
    lastScrollTop = log.scrollTop;
    followingTranscript = log.scrollHeight - log.scrollTop - log.clientHeight <= 48;
    if (followingTranscript) newTurnsBelow.value = false;
  }

  function showNewestTurns() {
    const log = transcriptLog.value;
    followingTranscript = true;
    newTurnsBelow.value = false;
    if (log) {
      log.scrollTop = log.scrollHeight;
      lastScrollTop = log.scrollTop;
    }
  }

  // Opening a keyboard shrinks the log. Keep the live caption in view for a reader who was following it.
  function transcriptResized() {
    if (followingTranscript) showNewestTurns();
  }

  function scrollTranscript() {
    const log = transcriptLog.value;
    if (!log) return;
    // A caption can arrive between a scroll update and delivery of its scroll event.
    if (log.scrollTop < lastScrollTop) transcriptScrolled();
    // Keep the reader's place when they scrolled back.
    if (!followingTranscript) {
      newTurnsBelow.value = true;
      return;
    }
    nextTick(() => {
      if (log.scrollTop < lastScrollTop) transcriptScrolled();
      if (followingTranscript) showNewestTurns();
      else newTurnsBelow.value = true;
    });
  }

  function addTurn(side, text, id = nextTurn++) {
    if (!text.trim()) return;
    const turn = { id, side, text: text.trim() };
    if (!turns.value.length) startedAt = Date.now();
    const index = turns.value.findIndex(existing => existing.id > id);
    if (index === -1) turns.value.push(turn);
    else turns.value.splice(index, 0, turn);
    recoveryDirty = true;
    scrollTranscript();
  }

  // Turn ids keep counting, so late results for old turns cannot match a new one.
  function clearTurns() {
    turns.value = [];
    conversationId = newId();
    saveStatus.value = '';
    recoveryDirty = true;
    autoSave();
    nextTick(showNewestTurns);
  }

  // Reserve a turn id now so a reply keeps its place when it is added after playback.
  function reserveTurn() {
    return nextTurn++;
  }

  function editTurn(id, text) {
    const turn = turns.value.find(existing => existing.id === id);
    const next = text.trim();
    if (!turn || !next || turn.text === next) return false;
    turn.text = next;
    recoveryDirty = true;
    return true;
  }

  function markChanged() {
    recoveryDirty = true;
  }

  function autoSave() {
    if (recoveryCopies.length || !recoveryDirty) return true;
    let key;
    try {
      key = saveRecovery(turns.value, draft.value, `${recoveryId}:${++recoveryRevision}`, {
        conversationId, startedAt, kept: kept(),
      });
    } catch {
      recoveryStatus.value = 'autosave_error';
      return false;
    }
    recoveryDirty = false;
    recoveryStatus.value = 'recoverySaved';
    try { sessionStorage.setItem(TAB_RECOVERY_KEY, key); } catch {}
    // Replace a previous copy only once the new revision is durable.
    for (const copy of [savedCopy, restoredCopy]) {
      if (copy) {
        try { removeRecovery(copy); } catch {}
      }
    }
    savedCopy = { key };
    restoredCopy = undefined;
    onSaved();
    return true;
  }

  // An automatic update must only restore this tab's most recent saved revision.
  function readyForUpdate() {
    if (recoveryCopies.length || !autoSave()) return false;
    if (!turns.value.length && !draft.value) return true;
    try {
      return Boolean(savedCopy && sessionStorage.getItem(TAB_RECOVERY_KEY) === savedCopy.key
        && localStorage.getItem(savedCopy.key));
    } catch {
      return false;
    }
  }

  function resolveRecovery(restore) {
    const recoveryCopy = recoveryCopies.find(copy => copy.key === selectedRecovery.value);
    recoveryCopies = [];
    recoveryOptions.value = [];
    recoveryDialog.value.close();
    if (restore && recoveryCopy) {
      beforeRestore();
      turns.value = recoveryCopy.turns;
      nextTurn = turns.value.reduce((largest, turn) => Math.max(largest, turn.id + 1), 1);
      draft.value = recoveryCopy.draft;
      conversationId = recoveryCopy.conversationId ?? newId();
      startedAt = recoveryCopy.startedAt ?? recoveryCopy.savedAt ?? Date.now();
      restoredCopy = recoveryCopy;
      recoveryDirty = true;
      if (autoSave()) recoveryStatus.value = 'restored';
    }
    nextTick(showNewestTurns);
  }

  function offerRecovery(afterRefresh) {
    try {
      recoveryCopies = listRecoveries();
      if (!recoveryCopies.length) return;
      let preferred;
      try { preferred = sessionStorage.getItem(TAB_RECOVERY_KEY); } catch {}
      selectedRecovery.value = recoveryCopies.find(copy => copy.key === preferred)?.key ?? recoveryCopies[0].key;
      recoveryOptions.value = recoveryCopies.map(({ key, savedAt, turns, draft }) => ({
        key, savedAt, preview: Array.from(draft.trim() || turns.at(-1)?.text || '').slice(0, 60).join(''),
      }));
      if (afterRefresh && (selectedRecovery.value === preferred || (recoveryCopies.length === 1 && recoveryCopies[0].version === 1))) {
        resolveRecovery(true);
      }
      else recoveryDialog.value.showModal();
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

  const currentConversation = () => ({ id: conversationId, startedAt, turns: turns.value });

  function openSave(earlier = null, date = '') {
    savedTurns.value = earlier;
    fileName.value = date ? `${t('defaultFile')} ${date}` : t('defaultFile');
    exportScope.value = 'all';
    saveStatus.value = '';
    saveDialog.value.showModal();
  }

  async function exportConversation() {
    if (saving.value || !canExport.value) return;
    const name = fileName.value.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/\.txt$/iu, '').trim();
    if (!name) return;
    const content = exportTurns.value.map(turn => `${t(turn.side === 'caption' ? 'otherSide' : 'reply')}: ${turn.text}`).join('\n\n');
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
    turns, editTurn, draft, recoveryStatus, recoveryOptions, selectedRecovery, saveStatus, fileName, exportScope, saving, canPickFile, canExport,
    newTurnsBelow, transcriptResized, scrollTranscript, transcriptScrolled, showNewestTurns,
    addTurn, clearTurns, reserveTurn, markChanged, autoSave, readyForUpdate, resolveRecovery, offerRecovery, startAutosave, stopAutosave,
    openSave, saveTurns, exportConversation, currentConversation,
  };
}
