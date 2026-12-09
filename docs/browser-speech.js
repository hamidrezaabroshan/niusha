// Browser Web Speech: captions with SpeechRecognition and reading with speechSynthesis.
import { openMicrophone } from './microphone.js';

export const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const CAPTURE_START_TIMEOUT_MS = 12_000;
const CAPTION_RESPONSE_TIMEOUT_MS = 12_000;
// An empty recognizer that ends sooner than this counts as a quick failure. Android ends an
// empty single-utterance session after several seconds of silence, which is not a failure.
const QUICK_END_MS = 1000;
const QUICK_END_LIMIT = 6;
const RECONNECT_DELAY_MAX_MS = 4000;
// Recognizers end after every pause, most often on phones. A replacement normally hears
// audio again within a second, so only say "reconnecting" when it takes longer than this.
const RECONNECT_STATUS_DELAY_MS = 2000;
// Phones report background noise as speech. Only suggest that captions are missing after
// several sessions in a row heard speech and produced no words.
const EMPTY_SPEECH_NOTICE_AFTER = 3;

const agent = () => globalThis.navigator?.userAgent ?? '';
const brands = () => globalThis.navigator?.userAgentData?.brands?.map(({ brand }) => brand) ?? [];

export function isAndroid() {
  return globalThis.navigator?.userAgentData?.platform === 'Android'
    || /Android/i.test(agent())
    // Android Chrome's "Desktop site" mode reports a Linux desktop but keeps the touch screen.
    || (/X11; Linux/.test(agent()) && !/CrOS/.test(agent()) && globalThis.navigator?.maxTouchPoints > 0);
}

// Every browser on iPhone and iPad uses WebKit's recognizer. iPadOS reports a Mac.
function isIos() {
  return /iPhone|iPad|iPod/i.test(agent())
    || (/Macintosh/.test(agent()) && globalThis.navigator?.maxTouchPoints > 1);
}

// Desktop Safari: same engine as iOS.
function isSafari() {
  return /^Apple/.test(globalThis.navigator?.vendor ?? '') && !/Chrome|Chromium|Edg\//.test(agent());
}

// Chromium browsers without Google's speech service report a network error at once.
function lacksSpeechService() {
  return Boolean(globalThis.navigator?.brave) || /OPR\/|Vivaldi/.test(agent())
    || brands().some(brand => brand === 'Brave' || brand === 'Opera');
}

// How Web Speech recognition behaves in this browser.
//   continuous: desktop Chrome and Edge keep one recognizer across pauses. Android, iOS and
//     Safari end a session after each utterance, and their continuous mode repeats or never
//     finalizes results, so they use one utterance per recognizer instead.
//   audioTrack: Chrome 135+ on desktop accepts our own microphone track. Android's system
//     recognizer opens the microphone itself.
//   retryNetwork: desktop browsers and Safari can recover from a brief network error.
//     Android's recognizer and browsers without a speech service cannot.
export function speechPlatform() {
  const android = isAndroid();
  const ios = !android && isIos();
  const safari = !android && !ios && isSafari();
  const mobile = globalThis.navigator?.userAgentData?.mobile === true;
  const name = android ? 'android' : ios ? 'ios' : safari ? 'safari' : 'desktop';
  const noService = lacksSpeechService();
  const chrome = globalThis.navigator?.userAgentData?.brands?.find(({ brand }) => brand === 'Google Chrome');
  const continuous = name === 'desktop' && !mobile;
  return {
    name,
    continuous,
    audioTrack: continuous && !noService && Number.parseInt(chrome?.version, 10) >= 135
      && Boolean(globalThis.navigator?.mediaDevices?.getUserMedia),
    retryNetwork: name !== 'android' && !noService,
    noService,
  };
}

const documentHidden = () => globalThis.document?.visibilityState === 'hidden';

export async function browserCaptions(language, callbacks, signal) {
  const debug = new URLSearchParams(globalThis.location?.search).get('debugSpeech') === '1';
  const openedAt = performance.now();
  let attempt = 0;
  const log = debug || callbacks.diagnostic ? (event, details, captions) => {
    const entry = { attempt, elapsedMs: Math.round(performance.now() - openedAt), ...details };
    callbacks.diagnostic?.(event, entry, captions);
    if (debug) console.info('[Niusha Web Speech]', event, entry);
  } : undefined;

  if (!Recognition) {
    log?.('unavailable');
    throw new Error('recognition_missing');
  }
  signal.throwIfAborted();
  callbacks.connecting('micRequesting');
  let recognition;
  let endTimer;
  let timer;
  let captureStartTimer;
  let captionTimer;
  let active = false;
  let captureStarted = false;
  let finishing = false;
  let finalCount = 0;
  let pending = '';
  let failures = 0;
  let retryDelay = 0;
  let quickEnds = 0;
  let everCaptured = false;
  let lastAudioEnd;
  let statusTimer;
  let emptySpeechEnds = 0;
  let waitingForPage;
  const platform = speechPlatform();
  const { continuous } = platform;
  // Phones take the microphone away from a page in the background. Desktop browsers keep
  // captioning in a background tab.
  const pageHidden = () => (platform.name === 'android' || platform.name === 'ios') && documentHidden();
  let microphone;
  function releaseMicrophone() {
    for (const track of microphone?.getTracks() ?? []) track.stop();
    microphone = undefined;
  }
  // Keep "listening" through the routine restart after a pause, and say "reconnecting"
  // only when audio does not come back soon.
  function reconnecting() {
    if (!everCaptured) return callbacks.connecting();
    if (statusTimer !== undefined) return;
    statusTimer = setTimeout(() => {
      log?.('reconnect is slow');
      if (!signal.aborted && !finishing) callbacks.connecting('reconnecting');
    }, RECONNECT_STATUS_DELAY_MS);
  }
  function clearStatusTimer() {
    clearTimeout(statusTimer);
    statusTimer = undefined;
  }
  function stopWaitingForPage() {
    if (!waitingForPage) return;
    globalThis.document?.removeEventListener('visibilitychange', waitingForPage);
    waitingForPage = undefined;
  }
  if (platform.audioTrack) {
    // Chrome can detect speech with its default input and still return empty results.
    microphone = await openMicrophone(signal);
    if (signal.aborted) {
      releaseMicrophone();
      signal.throwIfAborted();
    }
  }

  log?.('session opened', {
    language,
    platform: platform.name,
    noService: platform.noService || undefined,
    api: Recognition === globalThis.SpeechRecognition ? 'SpeechRecognition' : 'webkitSpeechRecognition',
    continuous,
    input: microphone ? 'microphone-track' : 'browser-microphone',
    interimResults: true,
  });

  function flush() {
    if (pending) {
      log?.('keeping unfinished caption');
      callbacks.final(pending);
    }
    pending = '';
    callbacks.interim('');
  }

  function showNoCaption() {
    clearTimeout(captionTimer);
    if (!signal.aborted && !finishing) callbacks.notice?.('recognitionNoCaption');
  }

  signal.addEventListener('abort', () => {
    log?.('session closed', { abortingRecognition: active });
    clearTimeout(timer);
    clearTimeout(endTimer);
    clearTimeout(captureStartTimer);
    clearTimeout(captionTimer);
    clearStatusTimer();
    stopWaitingForPage();
    releaseMicrophone();
    flush();
    if (active) recognition.abort();
  }, { once: true });

  function configure() {
    recognition = new Recognition();
    recognition.lang = language;
    recognition.continuous = continuous;
    recognition.interimResults = true;
    if (log) {
      for (const event of ['soundstart', 'soundend', 'speechend']) {
        recognition['on' + event] = () => log(event);
      }
    }

    const engine = recognition;
    // Completed or aborted recognizers can still dispatch events before the next attempt starts.
    let retired = false;
    let hasCaption = false;
    let heardSpeech = false;
    const startedAt = Date.now();
    // A recognizer that ended without a caption may still deliver its final result.
    let acceptLateFinal = false;
    function awaitEnd() {
      if (!active || signal.aborted || finishing) return;
      clearTimeout(captureStartTimer);
      clearTimeout(captionTimer);
      clearTimeout(endTimer);
      // Allow the last result to arrive before giving up on a missing end event.
      endTimer = setTimeout(() => {
        log?.('recycling recognizer', { reason: 'end timed out' });
        retired = true;
        engine.abort();
        handleEnd();
      }, 2000);
    }
    engine.onstart = () => {
      log?.('start');
      if (signal.aborted || finishing || captureStarted) return;
      reconnecting();
      // Start the watchdog after recognition starts so permission prompts can stay open.
      captureStartTimer = setTimeout(() => {
        if (pageHidden()) {
          log?.('recycling recognizer', { reason: 'page hidden' });
          retired = true;
          engine.abort();
          handleEnd();
          return;
        }
        log?.('audio start timed out');
        callbacks.error('recognition_failed');
      }, CAPTURE_START_TIMEOUT_MS);
    };
    engine.onaudiostart = () => {
      log?.('audiostart', lastAudioEnd === undefined ? undefined
        : { gapSinceAudioEndMs: Math.round(performance.now() - lastAudioEnd) });
      if (signal.aborted || finishing) return;
      captureStarted = true;
      everCaptured = true;
      lastAudioEnd = undefined;
      clearTimeout(captureStartTimer);
      clearStatusTimer();
      callbacks.ready();
    };
    engine.onaudioend = () => {
      log?.('audioend');
      lastAudioEnd = performance.now();
      if (signal.aborted || finishing) return;
      reconnecting();
      awaitEnd();
    };
    engine.onspeechstart = () => {
      log?.('speechstart');
      if (signal.aborted || finishing) return;
      heardSpeech = true;
      clearTimeout(captionTimer);
      // Chrome can detect speech and then deliver neither a result nor an error.
      captionTimer = setTimeout(() => {
        log?.('caption response timed out');
        showNoCaption();
      }, CAPTION_RESPONSE_TIMEOUT_MS);
    };
    // On phones a single-utterance session that ends with nothing is usually background
    // noise. Count it at the end of the session instead of showing a notice at once.
    const emptyResult = () => {
      if (continuous) showNoCaption();
      else heardSpeech = true;
    };
    engine.onnomatch = () => {
      log?.('nomatch');
      emptyResult();
    };
    recognition.onresult = ({ resultIndex, results }) => {
      if (!active || signal.aborted) return;
      // Some phone browsers restart or rewrite the result list; follow it rather than wait
      // for indexes that never arrive.
      if (resultIndex < finalCount) finalCount = resultIndex;
      const previousFinalCount = finalCount;
      const finalTexts = callbacks.includeCaptionText?.() ? [] : undefined;
      let emptyFinals = 0;
      while (finalCount < results.length && results[finalCount].isFinal) {
        const text = results[finalCount++][0]?.transcript ?? '';
        if (!text.trim()) {
          emptyFinals++;
          continue;
        }
        hasCaption = true;
        finalTexts?.push(text);
        callbacks.final(text);
      }
      const interim = [];
      for (let index = finalCount; index < results.length; index++) {
        const text = results[index][0]?.transcript.trim();
        if (text) interim.push(text);
      }
      pending = interim.join(' ').trim();
      const newFinals = finalCount - previousFinalCount;
      if (pending || newFinals > emptyFinals) {
        clearTimeout(captionTimer);
        failures = 0;
        emptySpeechEnds = 0;
        callbacks.notice?.('');
      } else if (emptyFinals) {
        emptyResult();
      }
      log?.('result', {
        resultIndex,
        newFinals,
        emptyFinals,
        totalFinals: finalCount,
        interimResults: interim.length,
      }, finalTexts && { final: finalTexts, interim: pending });
      callbacks.interim(pending);
    };
    recognition.onerror = ({ error }) => {
      log?.('error', { code: error, finishing, closed: signal.aborted });
      if (signal.aborted || finishing) return;
      if (error === 'no-speech') return awaitEnd();
      // Resume when the page returns to the foreground.
      if (pageHidden() && error !== 'language-not-supported') return awaitEnd();
      if (error === 'network' && platform.noService) {
        log?.('session failed', { status: 'recognition_browser' });
        callbacks.error('recognition_browser');
        return;
      }
      if (error === 'network' || error === 'aborted') {
        if (!platform.retryNetwork || failures >= 3) {
          callbacks.error(error === 'network' ? 'recognition_network' : 'recognition_failed');
          return;
        }
        retryDelay = 250 * 2 ** failures++;
        return awaitEnd();
      }
      const errors = {
        'not-allowed': 'mic_permission',
        'service-not-allowed': 'recognition_service',
        'audio-capture': 'mic_missing',
        'language-not-supported': 'recognition_language',
      };
      const status = errors[error] ?? 'recognition_failed';
      log?.('session failed', { status });
      callbacks.error(status);
    };
    function handleEnd() {
      log?.('end', { finishing, closed: signal.aborted, totalFinals: finalCount });
      if (!active) return;
      retired = true;
      active = false;
      clearTimeout(endTimer);
      clearTimeout(captureStartTimer);
      clearTimeout(captionTimer);
      if (signal.aborted) return;
      const noCaption = !hasCaption && !pending;
      flush();
      if (finishing) {
        callbacks.ended();
        return;
      }
      acceptLateFinal = noCaption;
      // Silence and empty sessions are normal on Android, where each recognizer hears one
      // utterance. Keep listening, but slow down when recognizers keep ending at once.
      const quick = noCaption && Date.now() - startedAt < QUICK_END_MS;
      quickEnds = quick ? quickEnds + 1 : 0;
      if (quickEnds > QUICK_END_LIMIT) {
        log?.('session failed', { status: 'recognition_failed', quickEnds });
        callbacks.error('recognition_failed');
        return;
      }
      if (quickEnds) retryDelay = Math.max(retryDelay, Math.min(250 * 2 ** (quickEnds - 1), RECONNECT_DELAY_MAX_MS));
      emptySpeechEnds = heardSpeech && noCaption ? emptySpeechEnds + 1 : 0;
      if (emptySpeechEnds >= EMPTY_SPEECH_NOTICE_AFTER && retryDelay === 0) showNoCaption();
      if (pageHidden()) {
        // Restarting in the background fails or is refused; wait until the page is shown.
        retryDelay = 0;
        quickEnds = 0;
        callbacks.connecting('reconnecting');
        log?.('restart waits for page');
        waitingForPage = () => {
          if (pageHidden()) return;
          stopWaitingForPage();
          start();
        };
        globalThis.document.addEventListener('visibilitychange', waitingForPage);
        return;
      }
      reconnecting();
      log?.('restart scheduled', {
        delayMs: retryDelay,
        consecutiveFailures: failures,
        quickEnds,
        caption: !noCaption,
        sinceAudioEndMs: lastAudioEnd === undefined ? undefined : Math.round(performance.now() - lastAudioEnd),
      });
      timer = setTimeout(start, retryDelay);
      retryDelay = 0;
    }
    recognition.onend = handleEnd;
    function lateResult({ resultIndex = 0, results }) {
      if (signal.aborted) return;
      const texts = [];
      for (let index = resultIndex; index < results.length; index++) {
        const text = results[index].isFinal ? results[index][0]?.transcript ?? '' : '';
        if (text.trim()) texts.push(text);
      }
      if (!texts.length) return;
      acceptLateFinal = false;
      log?.('late final result', { finals: texts.length },
        callbacks.includeCaptionText?.() ? { final: texts } : undefined);
      for (const text of texts) callbacks.final(text);
    }
    // Ignore late service events after a replacement recognizer takes ownership, except a
    // final caption from a recognizer that ended without showing any words.
    for (const name of ['onstart', 'onresult', 'onerror', 'onend', 'onaudioend', 'onspeechend',
      'onaudiostart', 'onsoundstart', 'onsoundend', 'onspeechstart', 'onnomatch']) {
      const handle = engine[name];
      if (!handle) continue;
      engine[name] = event => {
        if (engine === recognition && !retired) handle(event);
        else if (name === 'onresult' && acceptLateFinal) lateResult(event);
      };
    }
  }
  function start() {
    if (signal.aborted || finishing) return;
    const audioTrack = microphone?.getAudioTracks()[0];
    if (microphone && audioTrack?.readyState !== 'live') {
      callbacks.error('mic_missing');
      return;
    }
    finalCount = 0;
    captureStarted = false;
    attempt++;
    log?.('start requested', { visibility: globalThis.document?.visibilityState });
    try {
      configure();
      if (audioTrack) recognition.start(audioTrack);
      else recognition.start();
      active = true;
    } catch (error) {
      log?.('start threw', { name: error.name });
      const blocked = error.name === 'NotAllowedError' || error.name === 'SecurityError';
      if (blocked || failures >= 3) {
        callbacks.error(blocked ? 'mic_permission' : 'recognition_failed');
        return;
      }
      // A replacement recognizer can briefly refuse to start while the previous one shuts down.
      timer = setTimeout(start, 250 * 2 ** failures++);
    }
  }
  start();

  return () => {
    if (finishing || signal.aborted) return;
    finishing = true;
    log?.('stop requested', { active });
    clearStatusTimer();
    stopWaitingForPage();
    clearTimeout(timer);
    clearTimeout(captureStartTimer);
    clearTimeout(captionTimer);
    if (!active || !captureStarted) {
      releaseMicrophone();
      return callbacks.ended();
    }
    clearTimeout(endTimer);
    recognition.stop();
    releaseMicrophone();
    // Release the UI even if the service never acknowledges the stop.
    timer = setTimeout(() => {
      log?.('stop timed out');
      callbacks.ended();
    }, 2000);
  };
}

// Voices for a language: exact matches first, then other regions of the same language.
export function matchVoices(voices, language) {
  const code = language.toLowerCase();
  const tag = voice => voice.lang.toLowerCase().replace('_', '-');
  const exact = voices.filter(voice => tag(voice) === code);
  const related = voices.filter(voice => !exact.includes(voice) && tag(voice).split('-')[0] === code.split('-')[0]);
  return [...exact, ...related];
}

export function browserVoice(language, voiceURI) {
  const voices = matchVoices(globalThis.speechSynthesis?.getVoices() ?? [], language);
  return voices.find(voice => voice.voiceURI === voiceURI) ?? voices[0];
}

// Chrome can garbage-collect an utterance that nothing references, and then never reports its end.
const speaking = new Set();

export function browserRead(text, language, signal, started, voiceURI) {
  if (!globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) throw new Error('speech_missing');
  const voice = browserVoice(language, voiceURI);
  if (!voice) throw new Error('voice_missing');
  const synthesis = globalThis.speechSynthesis;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = language;
    speaking.add(utterance);
    let keepAlive;
    let deadline;
    const cleanup = () => {
      speaking.delete(utterance);
      clearInterval(keepAlive);
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
      utterance.onstart = utterance.onend = utterance.onerror = null;
    };
    const cancel = () => {
      cleanup();
      synthesis.cancel();
      reject(signal.reason);
    };
    utterance.onstart = () => { if (!signal.aborted) started(); };
    utterance.onend = () => { cleanup(); resolve(); };
    utterance.onerror = () => { cleanup(); reject(new Error('speech_failed')); };
    signal.addEventListener('abort', cancel, { once: true });
    synthesis.speak(utterance);
    // Chrome's online voices pause after about 15 seconds unless speech is resumed.
    keepAlive = setInterval(() => { if (synthesis.speaking) synthesis.resume(); }, 10_000);
    // If the end is never reported, move on so later text in the queue is still read.
    deadline = setTimeout(() => {
      cleanup();
      synthesis.cancel();
      resolve();
    }, 10_000 + Array.from(text).length * 300);
  });
}
