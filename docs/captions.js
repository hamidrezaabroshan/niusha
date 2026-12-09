// Live captions: starts and stops listening in the selected mode, keeps the caption log
// scrolled, and records browser speech diagnostics.
import { browserCaptions } from './browser-speech.js';
import { downloadFile } from './conversation.js';
import { geminiCaptions } from './gemini-live.js';
import { shenavaCaptions } from './shenava.js';

const { nextTick, ref, watch } = globalThis.Vue;
const BROWSER_LOG_LIMIT = 1000;

export function useCaptions({ mode, spoken, captionLog, offlineStatus, offlineBlocked, keySaved, addTurn, reserveTurn, errorCode }) {
  const newCaptionsBelow = ref(false);
  const listening = ref('micOff');
  const listeningError = ref('');
  const listeningNotice = ref('');
  const browserLog = [];
  const hasBrowserLog = ref(false);
  const includeBrowserLogText = ref(false);
  const browserLogStatus = ref('');
  const interim = ref('');
  const detected = ref('');
  let listeningSession;
  let finishCaptions;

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
    const callbacks = {
      ended: current(notice => {
        stopListening();
        listeningNotice.value = notice ?? '';
      }),
      ready: current(() => { listening.value = 'listening'; }),
      connecting: current(status => { listening.value = status ?? 'connecting'; }),
      notice: current(value => { listeningNotice.value = value; }),
      interim: current(text => { scrollCaptions(); interim.value = text; }),
      final: current((text, id) => { scrollCaptions(); addTurn('caption', text, id); }),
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

  watch(includeBrowserLogText, include => {
    browserLogStatus.value = '';
    if (!include) {
      for (const entry of browserLog) delete entry.captions;
    }
  }, { flush: 'sync' });

  return {
    newCaptionsBelow, listening, listeningError, listeningNotice, hasBrowserLog, includeBrowserLogText, browserLogStatus, interim, detected,
    captionsScrolled, showNewestCaptions, stopListening, exportBrowserLog, toggleListening,
  };
}
