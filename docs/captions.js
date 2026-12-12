// Live captions: starts and stops listening in the selected mode and records browser speech diagnostics.
import { browserCaptions } from './browser-speech.js';
import { downloadFile } from './conversation.js';
import { geminiCaptions } from './gemini-live.js';
import { shenavaCaptions } from './shenava.js';

const { ref, watch } = globalThis.Vue;
const BROWSER_LOG_LIMIT = 1000;

export function useCaptions({ mode, spoken, androidContinuous, offlineStatus, offlineBlocked, keySaved, addTurn, reserveTurn, errorCode, isReading }) {
  const listening = ref('micOff');
  const listeningError = ref('');
  const listeningNotice = ref('');
  const browserLog = [];
  const hasBrowserLog = ref(false);
  const includeBrowserLogText = ref(false);
  const browserLogStatus = ref('');
  const interim = ref('');
  const detected = ref('');
  const inputActivity = ref('');
  let listeningSession;
  let finishCaptions;
  let activityTimer;

  function clearActivity() {
    clearTimeout(activityTimer);
    inputActivity.value = '';
  }

  function stopListening() {
    const session = listeningSession;
    session?.abort();
    listeningSession = undefined;
    finishCaptions = undefined;
    listening.value = 'micOff';
    clearActivity();
    listeningNotice.value = '';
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
    listeningNotice.value = '';
    if (listeningSession && finishCaptions) {
      listening.value = 'finishingCaptions';
      clearActivity();
      return finishCaptions();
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
    interim.value = '';
    listeningSession = session;
    finishCaptions = undefined;
    listening.value = 'connecting';
    const current = action => (...args) => {
      if (listeningSession === session) return action(...args);
    };
    let nativeSpeechEvent = false;
    let microphoneSound = false;
    function indicate(activity) {
      if (listening.value !== 'listening' || isReading()) return;
      inputActivity.value = activity;
    }
    function captionActivity(text) {
      if (!text.trim() || nativeSpeechEvent) return;
      if (mode.value !== 'browser' && !microphoneSound) return;
      indicate('speakingNow');
      clearTimeout(activityTimer);
      activityTimer = setTimeout(() => indicate(microphoneSound ? 'soundDetected' : ''), 1100);
    }
    const callbacks = {
      ended: current(notice => {
        stopListening();
        listeningNotice.value = notice ?? '';
      }),
      ready: current(() => { listening.value = 'listening'; }),
      connecting: current(status => {
        clearActivity();
        nativeSpeechEvent = false;
        listening.value = status ?? 'connecting';
      }),
      notice: current(value => { listeningNotice.value = value; }),
      sound: current(active => {
        microphoneSound = active;
        clearActivity();
        if (active) indicate('soundDetected');
      }),
      speech: current(active => {
        nativeSpeechEvent = true;
        clearActivity();
        if (active) indicate('speakingNow');
      }),
      interim: current(text => { interim.value = text; captionActivity(text); }),
      final: current((text, id) => { addTurn('caption', text, id); captionActivity(text); }),
      reserveFinal: current(reserveTurn),
      detected: current(language => { detected.value = language; }),
      error: current((code, partial = '') => {
        stopListening();
        interim.value = partial;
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
        }, session.signal, androidContinuous.value);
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

  watch(includeBrowserLogText, include => {
    browserLogStatus.value = '';
    if (!include) {
      for (const entry of browserLog) delete entry.captions;
    }
  }, { flush: 'sync' });

  return {
    listening, listeningError, listeningNotice, hasBrowserLog, includeBrowserLogText, browserLogStatus, interim, detected,
    inputActivity, clearActivity, stopListening, exportBrowserLog, toggleListening,
  };
}
