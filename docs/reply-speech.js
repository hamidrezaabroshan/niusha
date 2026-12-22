// Reading the reply aloud: one voice queue shared by Read now and live speech while typing,
// and the draft edits that drive live speech.
import { createAudioPlayer } from './audio-player.js';
import { browserRead, browserVoice } from './browser-speech.js';
import { moveSpeechCursor, nextChunk, typingPause } from './speech-text.js';
import { tinyAvaBuffer } from './tiny-ava.js';

const { ref } = globalThis.Vue;
const LIVE_RETRY_DELAY = 5000;
const LOCAL_ENGLISH_REPLY_LIMIT = 1000;

// onDraftChange runs after each draft edit, before live speech reacts to it.
export function useReplySpeech({
  mode, replyLanguage, selectedVoice, speechRate, draft, offlineStatus, offlineBlocked, keySaved, errorCode,
  addTurn, reserveTurn, markChanged, onDraftChange,
}) {
  const voiceStatus = ref('readingIdle');
  const speechError = ref('');
  const liveSpeech = ref(false);
  const manualPending = ref(false);
  // Text being read aloud now; the face-to-face panel shows it.
  const speakingText = ref('');
  const player = createAudioPlayer();
  const offlinePlayer = createAudioPlayer(tinyAvaBuffer);
  let activePlayback;
  let playbackQueue = [];
  let typingTimer;
  let retryTimer;
  let spokenCursor = 0;
  let lastTypedAt = 0;
  let canRetry = true;
  let recentIntervals = [];
  let composing = false;
  let skipCompositionSpeech = false;

  function refreshPlaybackStatus() {
    manualPending.value = activePlayback?.kind === 'manual' || playbackQueue.some(job => job.kind === 'manual');
    if (!activePlayback) voiceStatus.value = liveSpeech.value ? 'waitingToRead' : 'readingIdle';
  }

  function cancelActivePlayback() {
    const stopped = activePlayback;
    activePlayback = undefined;
    speakingText.value = '';
    stopped.controller.abort();
  }

  function stopPlayback(kind) {
    playbackQueue = kind ? playbackQueue.filter(job => job.kind !== kind) : [];
    if (activePlayback && (!kind || activePlayback.kind === kind)) cancelActivePlayback();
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
        playback.started = true;
        id = reserveTurn();
      }, selectedVoice.value || undefined, speechRate.value);
      if (activePlayback === playback && id !== undefined) {
        addTurn('reply', job.text, id);
        if (speechError.value !== 'speech_timeout') speechError.value = '';
        canRetry = true;
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        speechError.value = errorCode(error, mode.value === 'gemini' ? 'gemini_unavailable' : 'speech_failed');
        // A timeout may already have been audible. Move on without logging or replaying that chunk.
        if (error.message === 'speech_timeout') return;
        const unreadStart = playbackQueue.reduce((start, item) => Math.min(start, item.start), playback.start);
        if (liveSpeech.value) spokenCursor = Math.min(spokenCursor, unreadStart);
        playbackQueue = [];
        if (speechError.value === 'offline_missing') {
          offlineStatus.value = 'offlineNeedsDownload';
          stopLiveSpeech();
        } else if (liveSpeech.value && playback.kind === 'live' && !playback.started && canRetry) {
          // Retry a failed synthesis once. After playback starts, a retry could repeat audible text.
          canRetry = false;
          clearTimeout(typingTimer);
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            speakPending(true);
          }, LIVE_RETRY_DELAY);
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
    clearTimeout(retryTimer);
    retryTimer = undefined;
    spokenCursor = draft.value.length;
    playbackQueue = playbackQueue.filter(job => job.kind !== 'live');
    const useLongReply = mode.value === 'browser' && replyLanguage.value === 'en-US'
      && browserVoice(replyLanguage.value, selectedVoice.value)?.localService;
    let start = 0;
    while (start < draft.value.length) {
      const remaining = draft.value.slice(start);
      const chunk = useLongReply
        ? nextChunk(remaining, true, LOCAL_ENGLISH_REPLY_LIMIT, { splitAtSentence: false })
        : nextChunk(remaining, true);
      queueSpeech(chunk, 'manual', start);
      start += chunk.length;
    }
    refreshPlaybackStatus();
    void playNext();
  }

  function stopReading() {
    spokenCursor = draft.value.length;
    skipCompositionSpeech = composing;
    clearTimeout(typingTimer);
    clearTimeout(retryTimer);
    retryTimer = undefined;
    lastTypedAt = 0;
    canRetry = true;
    recentIntervals = [];
    stopPlayback();
  }

  function stopLiveSpeech() {
    liveSpeech.value = false;
    stopReading();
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
    if (!liveSpeech.value || composing || retryTimer !== undefined) return;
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
    const previous = draft.value;
    if (previous === value) return;
    // Keep recovery positions aligned even during an on-demand reading.
    for (const job of [activePlayback, ...playbackQueue]) {
      if (job) job.start = moveSpeechCursor(previous, value, job.start);
    }
    if (liveSpeech.value && (!typed || !value.startsWith(previous.slice(0, spokenCursor)))) {
      spokenCursor = moveSpeechCursor(previous, value, spokenCursor);
      for (const job of playbackQueue) {
        if (job.kind === 'live') spokenCursor = Math.min(spokenCursor, job.start);
      }
      playbackQueue = playbackQueue.filter(job => job.kind !== 'live');
      if (activePlayback?.kind === 'live' && !activePlayback.started) {
        spokenCursor = Math.min(spokenCursor, activePlayback.start);
        cancelActivePlayback();
        refreshPlaybackStatus();
      }
    }
    draft.value = value;
    markChanged();
    onDraftChange();
    clearTimeout(typingTimer);
    if (!typed) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      spokenCursor = value.length;
      return;
    }
    if (liveSpeech.value) {
      const now = performance.now();
      const elapsed = now - lastTypedAt;
      if (lastTypedAt && elapsed < 4500) recentIntervals = [...recentIntervals.slice(-6), elapsed];
      lastTypedAt = now;
      if (retryTimer === undefined) canRetry = true;
      speakPending();
      if (retryTimer === undefined && draft.value.slice(spokenCursor).trim()) {
        typingTimer = setTimeout(() => speakPending(true), typingPause(recentIntervals));
      }
    }
  }

  function input(event) {
    if (!composing && !event.isComposing) changeDraft(event.target.value);
  }

  function compositionStart() {
    composing = true;
  }

  function compositionEnd(event) {
    composing = false;
    changeDraft(event.target.value, !skipCompositionSpeech);
    skipCompositionSpeech = false;
    if (liveSpeech.value && draft.value.slice(spokenCursor).trim()) {
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => speakPending(true), typingPause(recentIntervals));
    }
  }

  return {
    voiceStatus, speechError, liveSpeech, manualPending, speakingText,
    readNow, stopReading, stopLiveSpeech, toggleSpeech, changeDraft, input, compositionStart, compositionEnd,
  };
}
