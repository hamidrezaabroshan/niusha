import { DEFAULT_LANGUAGE, LANGUAGES } from './config.js';
import { messages } from './i18n.js';
import { downloadOfflineModels, hasOfflineModels, hasPreviousShenavaModel, offlineAssetCount } from './offline-models.js';
import { matchVoices, Recognition } from './browser-speech.js';
import { browserRecognitionProfile } from './browser-recognition-profile.js';
import { useCaptions } from './captions.js';
import { useConversation } from './conversation.js';
import { useGeminiKey } from './gemini-key.js';
import { useHistory } from './history.js';
import { useKeyboard } from './keyboard.js';
import { ONBOARDING_STEPS, useOnboarding } from './onboarding.js';
import { indicatorState, usePhoneLayout } from './phone-layout.js';
import { PLACES, QUICK_REPLY_LENGTH, QUICK_REPLY_LIMIT, useQuickReplies } from './quick-replies.js';
import { useReplySpeech } from './reply-speech.js';
import { useRewrites } from './rewrites.js';
import { tinyAvaVoices } from './tiny-ava.js';
import { findNewAddress, offerAppInstallation, monitorAppUpdates } from './pwa.js';
import { loadSettings, moveOldStorage, saveSettings } from './storage.js';
import { canVibrate, useVibration } from './vibration.js';
import { createWakeLock } from './wake-lock.js';

const { computed, createApp, nextTick, onMounted, reactive, ref, shallowRef, watch } = globalThis.Vue;
const RESTORE_AFTER_REFRESH = 'coda:restore-after-refresh';

function knownLanguage(language) {
  return Object.hasOwn(LANGUAGES, language) ? language : DEFAULT_LANGUAGE;
}

function interfaceLanguage(savedLocale) {
  if (savedLocale === 'en' || savedLocale === 'fa') return savedLocale;
  const iranTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tehran';
  const persianBrowser = /^fa(?:-|$)/i.test(navigator.language);
  return iranTimeZone || persianBrowser ? 'fa' : 'en';
}

createApp({
  template: '#interface',
  setup() {
    moveOldStorage();
    const settings = loadSettings();
    const profile = browserRecognitionProfile();
    const androidContinuous = ref(settings.androidContinuous !== false);
    const locale = ref(interfaceLanguage(settings.locale));
    const theme = ref(['light', 'dark'].includes(settings.theme) ? settings.theme : 'system');
    const speechModes = ['shenava', 'browser', 'gemini'];
    const mode = ref(speechModes.includes(settings.mode) ? settings.mode : 'shenava');
    const spoken = ref(mode.value === 'shenava' ? DEFAULT_LANGUAGE :
      mode.value === 'gemini' && settings.spoken === 'auto' ? 'auto' : knownLanguage(settings.spoken));
    const replyLanguage = ref(knownLanguage(settings.replyLanguage));
    const simplifyEnabled = ref(settings.simplifyEnabled === true);
    const correctEnabled = ref(settings.correctEnabled === true);
    const keyboardVisible = ref(settings.keyboardVisible === true);
    const keyboardRotated = ref(false);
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
    const moreDialog = ref(null);
    const { phone, shortScreen, smallScreen } = usePhoneLayout();
    // The More menu closes before its action runs, so an action can open its own dialog.
    function fromMenu(action) {
      moreDialog.value.close();
      action();
    }
    const onboardingDialog = ref(null);
    const {
      onboarded, step, practiceReply, exampleShown, exampleState,
      playExample, goToStep, openOnboarding, onboardingClosed,
    } = useOnboarding({
      settings, dialog: onboardingDialog, exampleText: () => t('exampleCaption'), onDone: () => savePreferences(),
    });
    const showReplyDialog = ref(null);
    const conversationButton = ref(null);
    const installDialog = ref(null);
    const appInstalled = ref(matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    const shellStatus = ref('shellSaving');
    const cardText = ref('');
    const rotated = ref(false);
    function showCard(text) {
      cardText.value = text;
      rotated.value = false;
      showReplyDialog.value.showModal();
    }
    function resizeCaptions(step) {
      captionSize.value = captionSizes[captionSizes.indexOf(captionSize.value) + step];
      nextTick(scrollTranscript);
    }
    // The caption being corrected by hand, if any.
    const captionEdit = reactive({ id: null, text: '' });
    const geminiDialog = ref(null);
    const saveDialog = ref(null);
    const recoveryDialog = ref(null);
    const newConversationDialog = ref(null);
    const historyDialog = ref(null);
    const keepHistory = ref(settings.keepHistory === true);
    // Set when the open conversation could not be kept, so the next press clears it anyway.
    const keepFailed = ref(false);
    let clearing = false;
    // The reply removed by Clear reply, kept until the next edit so it can be put back.
    const clearedReply = ref('');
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
    const speechRates = { rateSlow: 0.75, rateNormal: 1, rateFast: 1.25 };
    const speechRate = ref(Object.values(speechRates).includes(settings.speechRate) ? settings.speechRate : 1);
    const settingsError = ref('');
    const vibrateEnabled = ref(settings.vibrate === true);
    const vibration = useVibration(vibrateEnabled);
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
          stopConversation();
        }
      },
    });
    const {
      turns, editTurn, draft, recoveryStatus, recoveryOptions, selectedRecovery, saveStatus, fileName, exportScope, saving, canPickFile, canExport,
      newTurnsBelow, transcriptResized, scrollTranscript, transcriptScrolled, showNewestTurns,
      addTurn, clearTurns, reserveTurn, markChanged, autoSave, readyForUpdate, resolveRecovery, offerRecovery, startAutosave, stopAutosave,
      openSave, saveTurns, exportConversation, currentConversation,
    } = useConversation({
      t, transcriptLog, saveDialog, recoveryDialog,
      beforeRestore() {
        stopConversation();
      },
      kept: () => keepHistory.value,
      onSaved: () => void keepConversation(),
    });
    const {
      conversations, historyQuery, historyMatches, openedConversation, confirmingDelete, historyError,
      keepConversation, keepRecovered, openHistory, viewConversation, deleteConversations, forgetCurrent,
    } = useHistory({ enabled: keepHistory, current: currentConversation, dialog: historyDialog });
    const conversationDate = ({ startedAt }) => new Date(startedAt).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' });
    const saveEarlier = conversation => openSave(conversation.turns,
      new Date(conversation.startedAt).toLocaleDateString(locale.value, { dateStyle: 'medium' }));
    const {
      listening, listeningError, listeningNotice, hasBrowserLog, includeBrowserLogText, browserLogStatus, interim, detected,
      inputActivity, clearActivity, stopListening, exportBrowserLog, toggleListening,
    } = useCaptions({
      mode, spoken, androidContinuous, offlineStatus, offlineBlocked, keySaved, addTurn, reserveTurn, errorCode,
      isReading: () => voiceStatus.value === 'reading',
    });
    watch(interim, text => { if (text) scrollTranscript(); });
    const {
      voiceStatus, speechError, liveSpeech, speakingText,
      readNow, stopReading, stopLiveSpeech, toggleSpeech, changeDraft, input, compositionStart, compositionEnd,
    } = useReplySpeech({
      mode: replyMode, replyLanguage, selectedVoice, speechRate, draft, offlineStatus, offlineBlocked: replyOfflineBlocked, keySaved, errorCode,
      addTurn, reserveTurn, markChanged, onDraftChange: () => cancelCorrection(),
    });
    watch(() => voiceStatus.value === 'reading', clearActivity, { flush: 'sync' });
    const conversationActive = computed(() => liveSpeech.value
      || !['micOff', 'finishingCaptions'].includes(listening.value));
    watch(conversationActive, createWakeLock());
    const readingActive = computed(() => ['preparing', 'reading'].includes(voiceStatus.value));
    const canReadManually = computed(() => !liveSpeech.value && !readingActive.value && Boolean(draft.value.trim()));
    const captionStatus = computed(() => {
      if (listening.value !== 'listening') return listening.value;
      if (voiceStatus.value === 'reading') return 'listeningWhileReading';
      return inputActivity.value || 'listening';
    });
    watch(captionStatus, vibration.speechChanged);
    watch(listeningError, error => { if (error) vibration.captionsStopped(); });
    watch(vibrateEnabled, () => {
      vibration.preview();
      savePreferences();
    });
    const indicator = computed(() => indicatorState(captionStatus.value));
    const conversationAction = computed(() => {
      if (conversationActive.value) return 'pauseConversation';
      if (listening.value === 'finishingCaptions') return 'finishingCaptions';
      if (offlineBlocked.value) {
        if (offlineStatus.value === 'offlineDownloading') return offlineStatusLabel.value;
        return updatingOfflineModel.value ? 'offlineRetryUpdate' : 'offlineDownload';
      }
      return 'startConversation';
    });
    const actionLabel = computed(() => (phone.value
      && { startConversation: 'startShort', pauseConversation: 'pauseShort' }[conversationAction.value]) || conversationAction.value);
    const conversationBlocked = computed(() => listening.value === 'finishingCaptions'
      || (offlineBlocked.value && ['offlineChecking', 'offlineDownloading'].includes(offlineStatus.value)));
    // The face-to-face panel shows the text being read aloud, or else the latest spoken reply.
    const faceText = computed(() => speakingText.value
      || turns.value.findLast(turn => turn.side === 'reply')?.text || '');
    const displayReply = computed(() => draft.value.trim() || faceText.value);
    const quickRepliesDialog = ref(null);
    const {
      place, customReplies, quickReplies, phraseRows, editQuickReplies, addPhrase, removePhrase, resetPhrases, savePhrases,
    } = useQuickReplies({
      replyLanguage, savedPlace: settings.place, saved: settings.quickReplies, dialog: quickRepliesDialog,
      defaults(language, chosen) {
        const { quickReplies: general, placeReplies } = messages[language === 'fa-IR' ? 'fa' : 'en'];
        return placeReplies[chosen] ?? general;
      },
    });
    const { alternativeKeys, keyboardRows, pressKey } = useKeyboard({ editor, replyLanguage, changeDraft });
    const {
      simplify, correct, simplifiedCaptions,
      cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
    } = useRewrites({ simplifyEnabled, correctEnabled, draft, editor, errorCode, changeDraft });

    function stopConversation() {
      stopLiveSpeech();
      stopListening();
    }

    function changeConversation() {
      if (conversationBlocked.value) return;
      if (conversationActive.value) {
        stopLiveSpeech();
        if (listening.value !== 'micOff') void toggleListening();
      } else if (offlineBlocked.value) {
        void prepareOfflineModels();
      } else {
        toggleSpeech();
        void toggleListening();
      }
    }

    async function startNewConversation() {
      if (clearing) return;
      stopConversation();
      if (!keepFailed.value) {
        clearing = true;
        keepFailed.value = !await keepConversation();
        clearing = false;
        // The dialog now explains the problem. Closing it while saving also cancels.
        if (keepFailed.value || !newConversationDialog.value.open) return;
      }
      cancelSimplification();
      simplifiedCaptions.clear();
      changeDraft('', false);
      clearedReply.value = '';
      clearTurns();
      newConversationDialog.value.close();
      editor.value.focus();
    }

    function saveBeforeClearing() {
      newConversationDialog.value.close();
      openSave();
    }

    function clearReply() {
      const removed = draft.value;
      stopReading();
      changeDraft('', false);
      clearedReply.value = removed;
      editor.value.focus();
    }

    function undoClearReply() {
      changeDraft(clearedReply.value, false);
      editor.value.focus();
    }

    async function stopCurrentReply(event) {
      const dialog = event.currentTarget.closest('dialog');
      stopReading();
      if (event.detail === 0) {
        await nextTick();
        (dialog?.querySelector('button[autofocus]') ?? editor.value)?.focus({ preventScroll: true });
      }
    }

    function addQuickReply(phrase, event) {
      const current = draft.value.trimEnd();
      changeDraft(current ? `${current}\n${phrase}` : phrase);
      const menu = event.currentTarget.closest('details');
      // On a phone, focusing the reply would open the keyboard over the captions.
      if (!menu) return;
      menu.open = false;
      nextTick(() => {
        const input = editor.value;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
    }

    function openCaptionEdit(turn) {
      captionEdit.id = turn.id;
      captionEdit.text = turn.text;
      nextTick(() => document.getElementById('caption-edit')?.focus());
    }

    function closeCaptionEdit(save) {
      const { id, text } = captionEdit;
      if (save && !text.trim()) return;
      if (save && editTurn(id, text)) {
        // A simplified version of the old words no longer matches.
        if (simplify.id === id) cancelSimplification();
        simplifiedCaptions.delete(id);
      }
      captionEdit.id = null;
      nextTick(() => document.getElementById(`edit-caption-${id}`)?.focus({ preventScroll: true }));
    }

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
          vibrate: vibrateEnabled.value, keepHistory: keepHistory.value,
          voices: { ...voiceChoices }, speechRate: speechRate.value,
          androidContinuous: androidContinuous.value, onboarded: onboarded.value,
          quickReplies: { ...customReplies }, place: place.value,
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

    let updateScheduled = false;
    let newAddress;
    function scheduleUpdate() {
      if (updateScheduled) return;
      updateScheduled = true;
      // Allow the current interaction to finish. Recheck on every attempt since
      // speech, a download or a dialog can start while the timer is running.
      let timer;
      function defer() {
        clearTimeout(timer);
        timer = setTimeout(apply, 10_000);
      }
      function apply() {
        if (conversationActive.value || listening.value !== 'micOff' || readingActive.value ||
            turns.value.some(turn => turn.id === captionEdit.id) || saving.value || keyBusy.value || simplify.pending || correct.pending || correct.suggestion ||
            ['offlineChecking', 'offlineDownloading'].includes(offlineStatus.value) ||
            document.querySelector('dialog[open], .quick-replies[open]') ||
            (document.hasFocus() && document.activeElement === editor.value)) {
          defer();
          return;
        }
        if (!readyForUpdate()) {
          defer();
          return;
        }
        if (turns.value.length || draft.value) {
          try { sessionStorage.setItem(RESTORE_AFTER_REFRESH, '1'); }
          catch { defer(); return; }
        }
        if (newAddress) location.replace(newAddress);
        else location.reload();
      }
      for (const type of ['pointerdown', 'keydown', 'input', 'scroll']) {
        addEventListener(type, defer, { capture: true, passive: true });
      }
      defer();
    }

    watch(locale, value => {
      document.documentElement.lang = value;
      document.documentElement.dir = value === 'fa' ? 'rtl' : 'ltr';
      document.title = `${t('name')} · ${t('appTitle')}`;
    }, { immediate: true });
    // The inline script in index.html applies the same theme before the first paint.
    const systemDark = matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
      const dark = theme.value === 'dark' || (theme.value === 'system' && systemDark.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0d1421' : '#f3f6fa');
    }
    systemDark.addEventListener('change', applyTheme);
    watch(theme, applyTheme, { immediate: true });
    watch(draft, () => { clearedReply.value = ''; }, { flush: 'sync' });
    watch(faceToFace, enabled => {
      if (!enabled) keyboardRotated.value = false;
    });
    watch(keyboardVisible, async visible => {
      if (!visible) return;
      await nextTick();
      document.getElementById('keyboard')?.scrollIntoView({ block: 'nearest' });
    });
    watch(mode, (value, previous) => {
      stopConversation();
      listeningError.value = speechError.value = '';
      if (value === 'shenava') spoken.value = DEFAULT_LANGUAGE;
      else if (previous === 'shenava' || (value === 'browser' && spoken.value === 'auto')) {
        spoken.value = lastManualLanguage;
      }
    }, { flush: 'sync' });
    watch(spoken, value => {
      stopConversation();
      listeningError.value = '';
      if (mode.value !== 'shenava' && value !== 'auto') lastManualLanguage = value;
    }, { flush: 'sync' });
    watch(replyLanguage, () => {
      stopConversation();
      speechError.value = '';
      alternativeKeys.value = false;
      updateVoice();
    });
    watch(offlineStatus, async value => {
      if (value !== 'offlineReady' || document.activeElement?.id !== 'setup-title') return;
      await nextTick();
      conversationButton.value?.focus({ preventScroll: true });
    });
    watch(replyMode, stopLiveSpeech, { flush: 'sync' });
    watch([speechRate, place], savePreferences);
    watch(openedConversation, () => { saveStatus.value = ''; });
    watch(keepHistory, enabled => {
      savePreferences();
      // Ask the browser not to remove the conversations when space runs low.
      if (enabled) void navigator.storage?.persist?.().catch(() => {});
      else void forgetCurrent();
      if (!turns.value.length) return;
      markChanged();
      autoSave();
    });
    watch([locale, theme, mode, spoken, androidContinuous, replyLanguage, keyboardVisible, faceToFace, captionSize, simplifyEnabled, correctEnabled], savePreferences);
    watch(voiceChoices, savePreferences, { deep: true });
    watch(customReplies, savePreferences, { deep: true });

    onMounted(async () => {
      new ResizeObserver(transcriptResized).observe(transcriptLog.value);
      monitorAppUpdates(status => { shellStatus.value = status; }, scheduleUpdate);
      void findNewAddress().then(address => {
        newAddress = address;
        if (address) scheduleUpdate();
      });
      void checkOfflineModels();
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
      keepRecovered();
      offerRecovery(afterRefresh);
      // An earlier conversation comes first. Someone who has one does not need the introduction now.
      if (!onboarded.value && !afterRefresh && !recoveryDialog.value.open) openOnboarding();
      startAutosave();
      addEventListener('pagehide', event => {
        autoSave();
        stopConversation();
        cancelCorrection();
        cancelSimplification();
        if (!event.persisted) stopAutosave();
      });
      await loadKeyState();
    });

    return {
      onboardingDialog, ONBOARDING_STEPS, step, practiceReply, exampleShown, exampleState, indicatorState,
      playExample, goToStep, openOnboarding, onboardingClosed,
      phone, shortScreen, smallScreen, indicator, actionLabel, moreDialog, fromMenu,
      t, locale, theme, mode, speechModes, spoken, replyLanguage, simplifyEnabled, correctEnabled, keyboardVisible, keyboardRotated, alternativeKeys,
      faceToFace, faceText, displayReply, showReplyDialog, quickReplies, addQuickReply,
      quickRepliesDialog, phraseRows, editQuickReplies, addPhrase, removePhrase, resetPhrases, savePhrases,
      QUICK_REPLY_LENGTH, QUICK_REPLY_LIMIT, PLACES, place,
      captionSizes, captionSize, newTurnsBelow, transcriptScrolled, showNewestTurns, voiceOptions, selectedVoice,
      keyboardRows, languages, spokenLanguages, languageLabel, turns, draft, editor, transcriptLog, settingsDialog,
      conversationActive, conversationBlocked, conversationAction, conversationButton, changeConversation, captionStatus,
      geminiDialog, saveDialog, recoveryDialog, listening, listeningError, listeningNotice, interim, detected, voiceStatus,
      installDialog, appInstalled, shellStatus, installApp, showCard, cardText, rotated, resizeCaptions,
      captionEdit, openCaptionEdit, closeCaptionEdit,
      offlineStatus, offlineStatusLabel, updatingOfflineModel, downloadedAssets, offlineAssetCount, offlineBlocked, prepareOfflineModels,
      replyMode, speechRates, speechRate,
      speechError, browserReplyFallback, replyOfflineBlocked, browserRecognitionAvailable: Boolean(Recognition),
      androidSpeech: profile.os === 'android', supportsContinuous: profile.continuous, androidContinuous,
      vibrateEnabled, vibrationAvailable: canVibrate(),
      readingActive, speakingText, canReadManually, liveSpeech,
      hasBrowserLog, browserLogStatus, includeBrowserLogText, exportBrowserLog,
      settingsError, recoveryStatus, recoveryOptions, selectedRecovery, saveStatus, fileName, exportScope,
      saving, canPickFile, canExport, keyInput, keySaved,
      keyBusy, keyStatus, simplify, correct, simplifiedCaptions, chooseMode, enableGemini,
      readNow, stopCurrentReply, input, compositionEnd, compositionStart,
      pressKey, cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
      resolveRecovery, openSave, saveTurns, exportConversation, updateKey,
      historyDialog, keepHistory, keepFailed, conversations, historyQuery, historyMatches, openedConversation, confirmingDelete, historyError,
      openHistory, viewConversation, deleteConversations, conversationDate, saveEarlier,
      newConversationDialog, startNewConversation, saveBeforeClearing, clearedReply, clearReply, undoClearReply,
    };
  },
}).mount('#app');
