import { AUTOSAVE_INTERVAL, DEFAULT_LANGUAGE, LANGUAGES, REWRITE_LIMIT } from './config.js';
import { messages } from './i18n.js';
import { downloadOfflineModels, hasOfflineModels, offlineAssetCount } from './offline-models.js';
import { geminiRequest } from './gemini.js';
import { browserCaptions, browserRead, browserVoice, createAudioPlayer, geminiCaptions, matchVoices, Recognition } from './speech.js';
import { moveSpeechCursor, nextChunk, typingPause } from './speech-text.js';
import { tinyAvaBuffer, tinyAvaVoices } from './tiny-ava.js';
import { offerAppInstallation, refreshAppFiles } from './pwa.js';
import { shenavaCaptions } from './shenava.js';
import { forgetKey, hasKey, loadRecovery, loadSettings, saveKey, saveRecovery, saveSettings } from './storage.js';

const { computed, createApp, nextTick, onMounted, reactive, ref, shallowRef, watch } = globalThis.Vue;
const BROWSER_LOG_LIMIT = 1000;
const LIVE_RETRY_DELAY = 5000;
const RESTORE_AFTER_REFRESH = 'niusha:restore-after-refresh';
const keyboardLayouts = {
  'fa-IR': [
    ['ض ص ث ق ف غ ع ه خ ح ج چ', 'ش س ی ب ل ا ت ن م ک گ', 'ظ ط ز ر ذ د پ و ژ آ', '، . ؟ !'],
    ['۱ ۲ ۳ ۴ ۵ ۶ ۷ ۸ ۹ ۰', 'ء أ إ ؤ ئ ۀ ‌', 'َ ِ ُ ّ ؛ : « »', '+ - / @'],
  ],
  'en-US': [
    ['q w e r t y u i o p', 'a s d f g h j k l', 'z x c v b n m', ', . ? !'],
    ['Q W E R T Y U I O P', 'A S D F G H J K L', 'Z X C V B N M', '1 2 3 4 5 6 7 8 9 0'],
  ],
};

function knownLanguage(language) {
  return Object.hasOwn(LANGUAGES, language) ? language : DEFAULT_LANGUAGE;
}

function downloadFile(blob, name) {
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

createApp({
  template: '#interface',
  setup() {
    const settings = loadSettings();
    const locale = ref(settings.locale === 'en' ? 'en' : 'fa');
    const mode = ref(['browser', 'gemini', 'shenava'].includes(settings.mode) ? settings.mode : 'shenava');
    const spoken = ref(mode.value === 'shenava' ? DEFAULT_LANGUAGE :
      mode.value === 'gemini' && settings.spoken === 'auto' ? 'auto' : knownLanguage(settings.spoken));
    const replyLanguage = ref(knownLanguage(settings.replyLanguage));
    const simplifyEnabled = ref(settings.simplifyEnabled === true);
    const correctEnabled = ref(settings.correctEnabled === true);
    const keyboardVisible = ref(settings.keyboardVisible !== false);
    const faceToFace = ref(settings.faceToFace === true);
    const captionSizes = ['normal', 'large', 'xlarge'];
    const captionSize = ref(captionSizes.includes(settings.captionSize) ? settings.captionSize : 'normal');
    const newCaptionsBelow = ref(false);
    const alternativeKeys = ref(false);
    const t = key => messages[locale.value][key] ?? key;
    const errorCode = (error, fallback) => Object.hasOwn(messages.en, error?.message) ? error.message : fallback;
    const languageLabel = language => {
      if (Object.hasOwn(LANGUAGES, language)) return t(language);
      try {
        return new Intl.DisplayNames([locale.value], { type: 'language' }).of(language);
      } catch {
        return language;
      }
    };
    const languages = Object.keys(LANGUAGES);
    const spokenLanguages = computed(() => mode.value === 'shenava' ? [DEFAULT_LANGUAGE] : languages);
    const keyboardRows = computed(() => keyboardLayouts[replyLanguage.value][Number(alternativeKeys.value)]
      .map(row => row.split(' ')));
    const turns = ref([]);
    const captions = computed(() => turns.value.filter(turn => turn.side === 'caption'));
    const draft = ref('');
    // Text being read aloud now; the face-to-face panel shows it, or else the latest spoken reply.
    const speakingText = ref('');
    const faceText = computed(() => speakingText.value
      || turns.value.findLast(turn => turn.side === 'reply')?.text || '');
    const editor = ref(null);
    const captionLog = ref(null);
    const settingsDialog = ref(null);
    const installDialog = ref(null);
    const appInstalled = ref(matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    const refreshStatus = ref('');
    const geminiDialog = ref(null);
    const saveDialog = ref(null);
    const recoveryDialog = ref(null);
    const listening = ref('micOff');
    const listeningError = ref('');
    const browserLog = [];
    const hasBrowserLog = ref(false);
    const includeBrowserLogText = ref(false);
    const browserLogStatus = ref('');
    const interim = ref('');
    const detected = ref('');
    const voiceStatus = ref('readingIdle');
    const speechError = ref('');
    const browserVoiceAvailable = ref(false);
    const installedVoices = shallowRef([]);
    // Chosen voice for each speech mode and reply language, such as voices['browser:fa-IR'].
    const voiceChoices = reactive(settings.voices && typeof settings.voices === 'object' ? { ...settings.voices } : {});
    const voiceOptions = computed(() => {
      if (mode.value === 'browser') {
        return matchVoices(installedVoices.value, replyLanguage.value).map(voice => ({
          value: voice.voiceURI, label: voice.localService ? voice.name : `${voice.name} (${t('onlineVoice')})`,
        }));
      }
      if (mode.value === 'shenava') {
        return (tinyAvaVoices[replyLanguage.value] ?? []).map(voice => ({ value: voice, label: t(`ava_${voice}`) }));
      }
      return [];
    });
    const selectedVoice = computed({
      get() {
        const choice = voiceChoices[`${mode.value}:${replyLanguage.value}`];
        return voiceOptions.value.some(option => option.value === choice) ? choice : '';
      },
      set(value) {
        const key = `${mode.value}:${replyLanguage.value}`;
        if (value) voiceChoices[key] = value;
        else delete voiceChoices[key];
      },
    });
    const liveSpeech = ref(false);
    const manualPending = ref(false);
    const settingsError = ref('');
    const recoveryStatus = ref('recoveryIdle');
    const saveStatus = ref('');
    const fileName = ref('');
    const saving = ref(false);
    const canPickFile = typeof globalThis.showSaveFilePicker === 'function';
    const keyInput = ref('');
    const keySaved = ref(false);
    const keyBusy = ref(true);
    const keyStatus = ref('');
    const simplify = reactive({ pending: false, id: null, error: '' });
    const correct = reactive({ pending: false, suggestion: '', error: '' });
    const simplifiedCaptions = reactive(new Map());
    const player = createAudioPlayer();
    const offlinePlayer = createAudioPlayer(tinyAvaBuffer);
    const offlineStatus = ref('offlineChecking');
    const downloadedAssets = ref(0);
    const offlineBlocked = computed(() => mode.value === 'shenava' && offlineStatus.value !== 'offlineReady');
    let nextTurn = 1;
    let recoveryCopy;
    let recoveryDirty = false;
    let autosaveTimer;
    let listeningSession;
    let finishCaptions;
    let simplifyRequest;
    let correctRequest;
    let lastManualLanguage = knownLanguage(settings.manualSpoken ?? settings.spoken);
    let activePlayback;
    let playbackQueue = [];
    let typingTimer;
    let spokenCursor = 0;
    let lastTypedAt = 0;
    // After a failed live reading, wait before requesting the same text again.
    let liveRetryAt = 0;
    let recentIntervals = [];
    let composing = false;

    async function prepareOfflineModels() {
      if (offlineStatus.value === 'offlineDownloading') return;
      offlineStatus.value = 'offlineDownloading';
      downloadedAssets.value = 0;
      try {
        await downloadOfflineModels(count => { downloadedAssets.value = count; });
        offlineStatus.value = 'offlineReady';
      } catch {
        offlineStatus.value = 'offline_download_error';
      }
    }

    function updateVoice() {
      installedVoices.value = globalThis.speechSynthesis?.getVoices() ?? [];
      browserVoiceAvailable.value = Boolean(browserVoice(replyLanguage.value));
    }

    function savePreferences() {
      try {
        saveSettings({
          locale: locale.value, mode: mode.value, spoken: spoken.value, manualSpoken: lastManualLanguage,
          replyLanguage: replyLanguage.value, keyboardVisible: keyboardVisible.value, faceToFace: faceToFace.value, captionSize: captionSize.value,
          voices: { ...voiceChoices },
          simplifyEnabled: simplifyEnabled.value, correctEnabled: correctEnabled.value,
        });
        settingsError.value = '';
      } catch {
        settingsError.value = 'settings_error';
      }
    }

    function addTurn(side, text, id = nextTurn++) {
      if (!text.trim()) return;
      const turn = { id, side, text: text.trim() };
      const index = turns.value.findIndex(existing => existing.id > id);
      if (index === -1) turns.value.push(turn);
      else turns.value.splice(index, 0, turn);
      recoveryDirty = true;
    }

    function scrollCaptions() {
      const log = captionLog.value;
      if (!log) return;
      // Keep the reader's place when they scrolled back, and offer a way to jump to the newest text.
      if (log.scrollHeight - log.scrollTop - log.clientHeight > 100) {
        newCaptionsBelow.value = true;
        return;
      }
      nextTick(() => { log.scrollTop = log.scrollHeight; });
    }

    function captionsScrolled() {
      const log = captionLog.value;
      if (log && log.scrollHeight - log.scrollTop - log.clientHeight <= 100) newCaptionsBelow.value = false;
    }

    function showNewestCaptions() {
      const log = captionLog.value;
      newCaptionsBelow.value = false;
      if (log) log.scrollTop = log.scrollHeight;
    }

    function stopListening() {
      const session = listeningSession;
      session?.abort();
      listeningSession = undefined;
      finishCaptions = undefined;
      listening.value = 'micOff';
      interim.value = '';
      detected.value = '';
    }

    function recordBrowserDiagnostic(event, details, captions) {
      if (browserLog.length >= BROWSER_LOG_LIMIT) browserLog.shift();
      browserLog.push({ time: new Date().toISOString(), event, details, captions });
      hasBrowserLog.value = true;
    }

    async function exportBrowserLog(copy) {
      if (!browserLog.length) return;
      browserLogStatus.value = '';
      const lines = browserLog.map(({ time, event, details, captions }) =>
        `${time} ${event} ${JSON.stringify({ ...details, captions: includeBrowserLogText.value ? captions : undefined })}`);
      const content = ['Niusha browser speech diagnostics', ...lines, ''].join('\n');
      try {
        if (copy) {
          await navigator.clipboard.writeText(content);
          browserLogStatus.value = 'browserLogCopied';
        } else {
          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
          downloadFile(blob, 'niusha-browser-speech-log.txt');
          browserLogStatus.value = 'browserLogDownloading';
        }
      } catch {
        browserLogStatus.value = copy ? 'browserLogCopyError' : 'browserLogDownloadError';
      }
    }

    async function toggleListening() {
      listeningError.value = '';
      if (listeningSession && finishCaptions) {
        listening.value = 'finishingCaptions';
        finishCaptions();
        return;
      }
      if (listeningSession) {
        stopListening();
        return;
      }
      if (offlineBlocked.value) return;
      if (!globalThis.isSecureContext) {
        listeningError.value = 'mic_insecure';
        return;
      }
      const session = new AbortController();
      listeningSession = session;
      finishCaptions = undefined;
      listening.value = 'connecting';
      const current = action => value => { if (listeningSession === session) action(value); };
      const callbacks = {
        ended: current(stopListening),
        ready: current(() => { listening.value = 'listening'; }),
        connecting: current(status => { listening.value = status ?? 'connecting'; }),
        interim: current(text => { scrollCaptions(); interim.value = text; }),
        final: current(text => { scrollCaptions(); addTurn('caption', text); }),
        detected: current(language => { detected.value = language; }),
        error: current(code => {
          stopListening();
          if (code === 'offline_missing') offlineStatus.value = 'offlineNeedsDownload';
          listeningError.value = code;
        }),
      };
      try {
        if (mode.value === 'browser') {
          browserLogStatus.value = '';
          const finish = await browserCaptions(spoken.value, {
            ...callbacks,
            diagnostic: recordBrowserDiagnostic,
            includeCaptionText: () => includeBrowserLogText.value,
          }, session.signal);
          if (listeningSession === session) finishCaptions = finish;
        } else if (mode.value === 'shenava') {
          const finish = await shenavaCaptions(callbacks, session.signal);
          if (listeningSession === session) finishCaptions = finish;
        } else {
          if (!keySaved.value) throw new Error('key_required');
          const finish = await geminiCaptions(spoken.value, callbacks, session.signal);
          if (listeningSession === session) finishCaptions = finish;
        }
      } catch (error) {
        const fallback = {
          browser: 'recognition_failed', shenava: 'shenava_unavailable', gemini: 'gemini_unavailable',
        };
        callbacks.error(errorCode(error, fallback[mode.value]));
      }
    }

    function chooseMode(next) {
      if (mode.value === next) return;
      if (next === 'gemini') geminiDialog.value.showModal();
      else mode.value = next;
    }

    function enableGemini() {
      mode.value = 'gemini';
      geminiDialog.value.close();
    }

    function refreshPlaybackStatus() {
      manualPending.value = activePlayback?.kind === 'manual' || playbackQueue.some(job => job.kind === 'manual');
      if (!activePlayback) voiceStatus.value = liveSpeech.value ? 'waitingToRead' : 'readingIdle';
    }

    function stopPlayback(kind) {
      playbackQueue = kind ? playbackQueue.filter(job => job.kind !== kind) : [];
      if (activePlayback && (!kind || activePlayback.kind === kind)) {
        const stopped = activePlayback;
        activePlayback = undefined;
        speakingText.value = '';
        stopped.controller.abort();
      }
      refreshPlaybackStatus();
      if (playbackQueue.length) void playNext();
    }

    async function playNext() {
      if (activePlayback || !playbackQueue.length) return;
      const job = playbackQueue.shift();
      const controller = new AbortController();
      const playback = { ...job, controller };
      activePlayback = playback;
      refreshPlaybackStatus();
      voiceStatus.value = 'preparing';
      let id;
      try {
        const read = mode.value === 'shenava' ? offlinePlayer.read : mode.value === 'gemini' ? player.read : browserRead;
        await read(job.text, replyLanguage.value, controller.signal, () => {
          if (activePlayback !== playback) return;
          voiceStatus.value = 'reading';
          speakingText.value = job.text;
          id = nextTurn++;
        }, selectedVoice.value || undefined);
        if (activePlayback === playback && id !== undefined) addTurn('reply', job.text, id);
      } catch (error) {
        if (!controller.signal.aborted) {
          speechError.value = errorCode(error, mode.value === 'gemini' ? 'gemini_unavailable' : 'speech_failed');
          // Return unread live text to the draft's pending part so it is read on the next try.
          const unread = [playback, ...playbackQueue].filter(item => item.kind === 'live');
          if (unread.length && liveSpeech.value) {
            spokenCursor = Math.min(spokenCursor, ...unread.map(item => item.start));
            liveRetryAt = performance.now() + LIVE_RETRY_DELAY;
          }
          playbackQueue = [];
          if (speechError.value === 'offline_missing') {
            offlineStatus.value = 'offlineNeedsDownload';
            stopLiveSpeech();
          }
        }
      } finally {
        if (activePlayback === playback) {
          activePlayback = undefined;
          speakingText.value = '';
          refreshPlaybackStatus();
          if (playbackQueue.length) void playNext();
        }
      }
    }

    function queueSpeech(text, kind, start) {
      if (/[^\s\p{P}]/u.test(text)) playbackQueue.push({ text: text.trim(), kind, start });
    }

    function speechReady() {
      if (offlineBlocked.value) return false;
      speechError.value = '';
      try {
        if (mode.value === 'gemini') {
          if (!keySaved.value) throw new Error('key_required');
          player.prime();
        } else if (mode.value === 'shenava') {
          offlinePlayer.prime();
        } else {
          if (!globalThis.speechSynthesis) throw new Error('speech_missing');
          if (!browserVoice(replyLanguage.value)) throw new Error('voice_missing');
        }
        return true;
      } catch (error) {
        speechError.value = errorCode(error, 'speech_failed');
        return false;
      }
    }

    function readNow() {
      if (manualPending.value) {
        stopPlayback('manual');
        return;
      }
      if (!draft.value.trim() || !speechReady()) return;
      clearTimeout(typingTimer);
      spokenCursor = draft.value.length;
      playbackQueue = playbackQueue.filter(job => job.kind !== 'live');
      let remaining = draft.value;
      while (remaining) {
        const chunk = nextChunk(remaining, true);
        queueSpeech(chunk, 'manual');
        remaining = remaining.slice(chunk.length);
      }
      refreshPlaybackStatus();
      void playNext();
    }

    function stopLiveSpeech() {
      liveSpeech.value = false;
      clearTimeout(typingTimer);
      lastTypedAt = 0;
      liveRetryAt = 0;
      recentIntervals = [];
      stopPlayback();
    }

    function toggleSpeech() {
      if (liveSpeech.value) {
        stopLiveSpeech();
      } else if (speechReady()) {
        spokenCursor = draft.value.length;
        liveSpeech.value = true;
        refreshPlaybackStatus();
      }
    }

    function speakPending(flush = false) {
      if (!liveSpeech.value || composing || performance.now() < liveRetryAt) return;
      let pending = draft.value.slice(spokenCursor);
      let chunk = nextChunk(pending, flush);
      while (chunk) {
        queueSpeech(chunk, 'live', spokenCursor);
        spokenCursor += chunk.length;
        pending = pending.slice(chunk.length);
        chunk = nextChunk(pending, flush);
      }
      void playNext();
    }

    function changeDraft(value, typed = true) {
      if (draft.value === value) return;
      if (liveSpeech.value) {
        spokenCursor = moveSpeechCursor(draft.value, value, spokenCursor);
        // Keep each unread live chunk's start aligned with the edited draft.
        for (const job of [activePlayback, ...playbackQueue]) {
          if (job?.kind === 'live') job.start = moveSpeechCursor(draft.value, value, job.start);
        }
      }
      draft.value = value;
      recoveryDirty = true;
      cancelCorrection();
      clearTimeout(typingTimer);
      if (!typed) {
        spokenCursor = value.length;
        return;
      }
      if (liveSpeech.value) {
        const now = performance.now();
        const elapsed = now - lastTypedAt;
        if (lastTypedAt && elapsed < 4500) recentIntervals = [...recentIntervals.slice(-6), elapsed];
        lastTypedAt = now;
        speakPending();
        const pause = Math.max(typingPause(recentIntervals), liveRetryAt - now);
        if (draft.value.slice(spokenCursor).trim()) typingTimer = setTimeout(() => speakPending(true), pause);
      }
    }

    function input(event) {
      if (!composing && !event.isComposing) changeDraft(event.target.value);
    }

    function compositionEnd(event) {
      composing = false;
      changeDraft(event.target.value);
      if (liveSpeech.value && draft.value.slice(spokenCursor).trim()) {
        clearTimeout(typingTimer);
        typingTimer = setTimeout(() => speakPending(true), typingPause(recentIntervals));
      }
    }

    function pressKey(key) {
      const element = editor.value;
      let start = element.selectionStart;
      const end = element.selectionEnd;
      if (key === 'Backspace') {
        if (start === end && start > 0) {
          const graphemes = [...new Intl.Segmenter(replyLanguage.value, { granularity: 'grapheme' })
            .segment(element.value.slice(0, start))];
          start = graphemes.at(-1)?.index ?? 0;
        }
        key = '';
      }
      element.setRangeText(key, start, end, 'end');
      changeDraft(element.value);
      element.focus({ preventScroll: true });
    }

    function cancelSimplification() {
      simplifyRequest?.abort();
      simplifyRequest = undefined;
      simplify.pending = false;
      simplify.error = '';
    }

    function cancelCorrection() {
      correctRequest?.abort();
      correctRequest = undefined;
      correct.pending = false;
      correct.suggestion = '';
      correct.error = '';
    }

    async function simplifyCaption(turn) {
      if (!simplifyEnabled.value) return;
      cancelSimplification();
      simplify.id = turn.id;
      if (Array.from(turn.text).length > REWRITE_LIMIT) {
        simplify.error = 'too_long';
        return;
      }
      const request = new AbortController();
      simplifyRequest = request;
      simplify.pending = true;
      try {
        const { text } = await geminiRequest('simplify', { text: turn.text }, request.signal);
        if (simplifyRequest === request) simplifiedCaptions.set(turn.id, text);
      } catch (error) {
        if (simplifyRequest === request) simplify.error = errorCode(error, 'gemini_unavailable');
      } finally {
        if (simplifyRequest === request) {
          simplify.pending = false;
          simplifyRequest = undefined;
        }
      }
    }

    async function correctReply() {
      if (!correctEnabled.value || !draft.value.trim()) return;
      cancelCorrection();
      if (Array.from(draft.value).length > REWRITE_LIMIT) {
        correct.error = 'too_long';
        return;
      }
      const request = new AbortController();
      correctRequest = request;
      correct.pending = true;
      try {
        const { text } = await geminiRequest('correct', { text: draft.value }, request.signal);
        if (correctRequest === request) correct.suggestion = text;
      } catch (error) {
        if (correctRequest === request) correct.error = errorCode(error, 'gemini_unavailable');
      } finally {
        if (correctRequest === request) {
          correct.pending = false;
          correctRequest = undefined;
        }
      }
    }

    function applySuggestion() {
      changeDraft(correct.suggestion, false);
      correct.suggestion = '';
      editor.value.focus();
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

    async function installApp() {
      const prompted = await offerAppInstallation().catch(() => false);
      if (!prompted) installDialog.value.showModal();
    }

    async function fullRefresh() {
      if (refreshStatus.value === 'refreshingApp') return;
      refreshStatus.value = 'refreshingApp';
      if (!await refreshAppFiles()) {
        refreshStatus.value = 'refreshAppError';
        return;
      }
      if (!autoSave()) {
        refreshStatus.value = 'refreshSaveError';
        return;
      }
      try {
        sessionStorage.setItem(RESTORE_AFTER_REFRESH, '1');
      } catch {
        // The recovery prompt can restore the conversation without session storage.
      }
      location.reload();
    }

    function resolveRecovery(restore) {
      if (restore && recoveryCopy) {
        stopListening();
        stopLiveSpeech();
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
          cancelCorrection();
          cancelSimplification();
          if (mode.value === 'gemini') {
            stopListening();
            stopLiveSpeech();
          }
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

    watch(locale, value => {
      document.documentElement.lang = value;
      document.documentElement.dir = value === 'fa' ? 'rtl' : 'ltr';
      document.title = `${t('name')} · ${t('tagline')}`;
    }, { immediate: true });
    watch(includeBrowserLogText, include => {
      browserLogStatus.value = '';
      if (!include) {
        for (const entry of browserLog) delete entry.captions;
      }
    }, { flush: 'sync' });
    watch(mode, (value, previous) => {
      stopListening();
      stopLiveSpeech();
      listeningError.value = speechError.value = '';
      if (value === 'shenava') spoken.value = DEFAULT_LANGUAGE;
      else if (previous === 'shenava' || (value === 'browser' && spoken.value === 'auto')) {
        spoken.value = lastManualLanguage;
      }
    }, { flush: 'sync' });
    watch(spoken, value => {
      stopListening();
      listeningError.value = '';
      if (mode.value !== 'shenava' && value !== 'auto') lastManualLanguage = value;
    }, { flush: 'sync' });
    watch(replyLanguage, () => {
      stopLiveSpeech();
      speechError.value = '';
      alternativeKeys.value = false;
      updateVoice();
    });
    watch(simplifyEnabled, enabled => { if (!enabled) cancelSimplification(); });
    watch(correctEnabled, enabled => { if (!enabled) cancelCorrection(); });
    watch([locale, mode, spoken, replyLanguage, keyboardVisible, faceToFace, captionSize, simplifyEnabled, correctEnabled], savePreferences);
    watch(voiceChoices, savePreferences, { deep: true });

    onMounted(async () => {
      hasOfflineModels().then(ready => {
        offlineStatus.value = ready ? 'offlineReady' : 'offlineNeedsDownload';
      }).catch(() => { offlineStatus.value = 'offline_download_error'; });
      updateVoice();
      globalThis.speechSynthesis?.addEventListener('voiceschanged', updateVoice);
      addEventListener('appinstalled', () => { appInstalled.value = true; });
      let afterRefresh = false;
      try {
        afterRefresh = sessionStorage.getItem(RESTORE_AFTER_REFRESH) === '1';
        sessionStorage.removeItem(RESTORE_AFTER_REFRESH);
      } catch {}
      try {
        recoveryCopy = loadRecovery();
        if (recoveryCopy) {
          if (afterRefresh) resolveRecovery(true);
          else recoveryDialog.value.showModal();
        }
      } catch {
        recoveryStatus.value = 'recovery_error';
      }
      autosaveTimer = setInterval(autoSave, AUTOSAVE_INTERVAL);
      addEventListener('pagehide', event => {
        autoSave();
        stopListening();
        stopLiveSpeech();
        cancelCorrection();
        cancelSimplification();
        if (!event.persisted) clearInterval(autosaveTimer);
      });
      try {
        keySaved.value = await hasKey();
      } catch {
        keyStatus.value = 'key_error';
      } finally {
        keyBusy.value = false;
      }
    });

    return {
      t, locale, mode, spoken, replyLanguage, simplifyEnabled, correctEnabled, keyboardVisible, alternativeKeys,
      faceToFace, faceText,
      captionSizes, captionSize, newCaptionsBelow, captionsScrolled, showNewestCaptions, voiceOptions, selectedVoice,
      keyboardRows, languages, spokenLanguages, languageLabel, turns, captions, draft, editor, captionLog, settingsDialog,
      geminiDialog, saveDialog, recoveryDialog, listening, listeningError, interim, detected, voiceStatus,
      installDialog, appInstalled, refreshStatus, installApp, fullRefresh,
      offlineStatus, downloadedAssets, offlineAssetCount, offlineBlocked, prepareOfflineModels,
      speechError, browserVoiceAvailable, browserRecognitionAvailable: Boolean(Recognition), liveSpeech,
      hasBrowserLog, browserLogStatus, includeBrowserLogText, exportBrowserLog,
      manualPending, settingsError, recoveryStatus, saveStatus, fileName, saving, canPickFile, keyInput, keySaved,
      keyBusy, keyStatus, simplify, correct, simplifiedCaptions, toggleListening, chooseMode, enableGemini,
      readNow, toggleSpeech, input, compositionEnd, compositionStart: () => { composing = true; },
      pressKey, cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
      resolveRecovery, openSave, exportConversation, updateKey,
    };
  },
}).mount('#app');
