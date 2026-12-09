import { DEFAULT_LANGUAGE, LANGUAGES } from './config.js';
import { messages } from './i18n.js';
import { downloadOfflineModels, hasOfflineModels, hasPreviousShenavaModel, offlineAssetCount } from './offline-models.js';
import { matchVoices, Recognition } from './browser-speech.js';
import { browserRecognitionProfile } from './browser-recognition-profile.js';
import { useCaptions } from './captions.js';
import { useConversation } from './conversation.js';
import { useGeminiKey } from './gemini-key.js';
import { useKeyboard } from './keyboard.js';
import { useReplySpeech } from './reply-speech.js';
import { useRewrites } from './rewrites.js';
import { tinyAvaVoices } from './tiny-ava.js';
import { offerAppInstallation, refreshAppFiles } from './pwa.js';
import { loadSettings, saveSettings } from './storage.js';

const { computed, createApp, onMounted, reactive, ref, shallowRef, watch } = globalThis.Vue;
const RESTORE_AFTER_REFRESH = 'niusha:restore-after-refresh';

function knownLanguage(language) {
  return Object.hasOwn(LANGUAGES, language) ? language : DEFAULT_LANGUAGE;
}

createApp({
  template: '#interface',
  setup() {
    const settings = loadSettings();
    const locale = ref(settings.locale === 'en' ? 'en' : 'fa');
    const theme = ref(['light', 'dark'].includes(settings.theme) ? settings.theme : 'system');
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
    const editor = ref(null);
    const transcriptLog = ref(null);
    const settingsDialog = ref(null);
    const installDialog = ref(null);
    const appInstalled = ref(matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    const refreshStatus = ref('');
    const geminiDialog = ref(null);
    const saveDialog = ref(null);
    const recoveryDialog = ref(null);
    const installedVoices = shallowRef([]);
    const browserReplyFallback = computed(() => mode.value === 'browser'
      && !matchVoices(installedVoices.value, replyLanguage.value).length);
    const replyMode = computed(() => browserReplyFallback.value ? 'shenava' : mode.value);
    // Chosen voice for each speech mode and reply language, such as voices['browser:fa-IR'].
    const voiceChoices = reactive(settings.voices && typeof settings.voices === 'object' ? { ...settings.voices } : {});
    const voiceOptions = computed(() => {
      if (replyMode.value === 'browser') {
        return matchVoices(installedVoices.value, replyLanguage.value).map(voice => ({
          value: voice.voiceURI, label: voice.localService ? voice.name : `${voice.name} (${t('onlineVoice')})`,
        }));
      }
      if (replyMode.value === 'shenava') {
        return (tinyAvaVoices[replyLanguage.value] ?? []).map(voice => ({ value: voice, label: t(`ava_${voice}`) }));
      }
      return [];
    });
    const selectedVoice = computed({
      get() {
        const choice = voiceChoices[`${replyMode.value}:${replyLanguage.value}`];
        return voiceOptions.value.some(option => option.value === choice) ? choice : '';
      },
      set(value) {
        const key = `${replyMode.value}:${replyLanguage.value}`;
        if (value) voiceChoices[key] = value;
        else delete voiceChoices[key];
      },
    });
    const settingsError = ref('');
    const offlineStatus = ref('offlineChecking');
    const updatingOfflineModel = ref(false);
    const offlineStatusLabel = computed(() => {
      if (!updatingOfflineModel.value) return offlineStatus.value;
      return {
        offlineDownloading: 'offlineUpdating',
        offline_download_error: 'offline_update_error',
      }[offlineStatus.value] ?? offlineStatus.value;
    });
    const downloadedAssets = ref(0);
    const offlineBlocked = computed(() => mode.value === 'shenava' && offlineStatus.value !== 'offlineReady');
    const replyOfflineBlocked = computed(() => replyMode.value === 'shenava' && offlineStatus.value !== 'offlineReady');
    let lastManualLanguage = knownLanguage(settings.manualSpoken ?? settings.spoken);

    // The modules below call into each other only after setup, so later ones are reached through callbacks.
    const { keyInput, keySaved, keyBusy, keyStatus, updateKey, loadKeyState } = useGeminiKey({
      beforeForget() {
        cancelCorrection();
        cancelSimplification();
        if (mode.value === 'gemini') {
          stopListening();
          stopLiveSpeech();
        }
      },
    });
    const {
      turns, draft, recoveryStatus, recoveryOptions, selectedRecovery, saveStatus, fileName, exportScope, saving, canPickFile, canExport,
      newTurnsBelow, scrollTranscript, transcriptScrolled, showNewestTurns,
      addTurn, reserveTurn, markChanged, autoSave, resolveRecovery, offerRecovery, startAutosave, stopAutosave,
      openSave, exportConversation,
    } = useConversation({
      t, transcriptLog, saveDialog, recoveryDialog,
      beforeRestore() {
        stopListening();
        stopLiveSpeech();
      },
    });
    const {
      listening, listeningError, listeningNotice, hasBrowserLog, includeBrowserLogText, browserLogStatus, interim, detected,
      stopListening, exportBrowserLog, toggleListening,
    } = useCaptions({ mode, spoken, offlineStatus, offlineBlocked, keySaved, addTurn, reserveTurn, errorCode });
    watch(interim, text => { if (text) scrollTranscript(); });
    const {
      voiceStatus, speechError, liveSpeech, manualPending, speakingText,
      readNow, stopLiveSpeech, toggleSpeech, changeDraft, input, compositionStart, compositionEnd,
    } = useReplySpeech({
      mode: replyMode, replyLanguage, selectedVoice, draft, offlineStatus, offlineBlocked: replyOfflineBlocked, keySaved, errorCode,
      addTurn, reserveTurn, markChanged, onDraftChange: () => cancelCorrection(),
    });
    // The face-to-face panel shows the text being read aloud, or else the latest spoken reply.
    const faceText = computed(() => speakingText.value
      || turns.value.findLast(turn => turn.side === 'reply')?.text || '');
    const { alternativeKeys, keyboardRows, pressKey } = useKeyboard({ editor, replyLanguage, changeDraft });
    const {
      simplify, correct, simplifiedCaptions,
      cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
    } = useRewrites({ simplifyEnabled, correctEnabled, draft, editor, errorCode, changeDraft });

    async function prepareOfflineModels() {
      if (offlineStatus.value === 'offlineDownloading') return;
      offlineStatus.value = 'offlineDownloading';
      downloadedAssets.value = 0;
      try {
        await downloadOfflineModels(count => { downloadedAssets.value = count; });
        offlineStatus.value = 'offlineReady';
        updatingOfflineModel.value = false;
      } catch {
        offlineStatus.value = 'offline_download_error';
      }
    }

    async function checkOfflineModels() {
      try {
        updatingOfflineModel.value = await hasPreviousShenavaModel();
        if (updatingOfflineModel.value) await prepareOfflineModels();
        else offlineStatus.value = await hasOfflineModels() ? 'offlineReady' : 'offlineNeedsDownload';
      } catch {
        offlineStatus.value = 'offline_download_error';
      }
    }

    function updateVoice() {
      installedVoices.value = globalThis.speechSynthesis?.getVoices() ?? [];
    }

    function savePreferences() {
      try {
        saveSettings({
          locale: locale.value, theme: theme.value, mode: mode.value, spoken: spoken.value, manualSpoken: lastManualLanguage,
          replyLanguage: replyLanguage.value, keyboardVisible: keyboardVisible.value, faceToFace: faceToFace.value, captionSize: captionSize.value,
          voices: { ...voiceChoices },
          simplifyEnabled: simplifyEnabled.value, correctEnabled: correctEnabled.value,
        });
        settingsError.value = '';
      } catch {
        settingsError.value = 'settings_error';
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

    watch(locale, value => {
      document.documentElement.lang = value;
      document.documentElement.dir = value === 'fa' ? 'rtl' : 'ltr';
      document.title = `${t('name')} · ${t('tagline')}`;
    }, { immediate: true });
    // The inline script in index.html applies the same theme before the first paint.
    const systemDark = matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
      const dark = theme.value === 'dark' || (theme.value === 'system' && systemDark.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a1320' : '#101e31');
    }
    systemDark.addEventListener('change', applyTheme);
    watch(theme, applyTheme, { immediate: true });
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
    watch(replyMode, stopLiveSpeech, { flush: 'sync' });
    watch([locale, theme, mode, spoken, replyLanguage, keyboardVisible, faceToFace, captionSize, simplifyEnabled, correctEnabled], savePreferences);
    watch(voiceChoices, savePreferences, { deep: true });

    onMounted(async () => {
      checkOfflineModels();
      addEventListener('online', () => {
        if (updatingOfflineModel.value && offlineStatus.value === 'offline_download_error') prepareOfflineModels();
      });
      updateVoice();
      globalThis.speechSynthesis?.addEventListener('voiceschanged', updateVoice);
      addEventListener('appinstalled', () => { appInstalled.value = true; });
      let afterRefresh = false;
      try {
        afterRefresh = sessionStorage.getItem(RESTORE_AFTER_REFRESH) === '1';
        sessionStorage.removeItem(RESTORE_AFTER_REFRESH);
      } catch {}
      offerRecovery(afterRefresh);
      startAutosave();
      addEventListener('pagehide', event => {
        autoSave();
        stopListening();
        stopLiveSpeech();
        cancelCorrection();
        cancelSimplification();
        if (!event.persisted) stopAutosave();
      });
      await loadKeyState();
    });

    return {
      t, locale, theme, mode, spoken, replyLanguage, simplifyEnabled, correctEnabled, keyboardVisible, alternativeKeys,
      faceToFace, faceText,
      captionSizes, captionSize, newTurnsBelow, transcriptScrolled, showNewestTurns, voiceOptions, selectedVoice,
      keyboardRows, languages, spokenLanguages, languageLabel, turns, draft, editor, transcriptLog, settingsDialog,
      geminiDialog, saveDialog, recoveryDialog, listening, listeningError, listeningNotice, interim, detected, voiceStatus,
      installDialog, appInstalled, refreshStatus, installApp, fullRefresh,
      offlineStatus, offlineStatusLabel, updatingOfflineModel, downloadedAssets, offlineAssetCount, offlineBlocked, prepareOfflineModels,
      speechError, browserReplyFallback, replyOfflineBlocked, browserRecognitionAvailable: Boolean(Recognition),
      androidSpeech: browserRecognitionProfile().os === 'android', liveSpeech,
      hasBrowserLog, browserLogStatus, includeBrowserLogText, exportBrowserLog,
      manualPending, settingsError, recoveryStatus, recoveryOptions, selectedRecovery, saveStatus, fileName, exportScope,
      saving, canPickFile, canExport, keyInput, keySaved,
      keyBusy, keyStatus, simplify, correct, simplifiedCaptions, toggleListening, chooseMode, enableGemini,
      readNow, toggleSpeech, input, compositionEnd, compositionStart,
      pressKey, cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
      resolveRecovery, openSave, exportConversation, updateKey,
    };
  },
}).mount('#app');
