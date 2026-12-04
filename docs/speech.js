import { geminiRequest } from './gemini.js';

export const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
// Chrome can keep a recognizer open that no longer delivers results. Recycle it after this
// long without a result; during silence the restart is harmless.
const RECOGNITION_STALL_MS = 12_000;
// Chrome can also stop updating a long unfinished caption mid-speech without ever finalizing it.
const UNFINISHED_STALL_MS = 4_000;
// Phone browsers handle continuous recognition badly: Android Chrome stops delivering new
// results or rewrites the result list after the first utterance. There, recognize one
// utterance per recognizer and start a new one after each ends.
const phoneBrowser = () => /Android|iPhone|iPad|iPod/i.test(globalThis.navigator?.userAgent ?? '')
  || globalThis.navigator?.userAgentData?.mobile === true;
const LIVE_SOCKET = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export async function openMicrophone(signal, audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true }) {
  signal.throwIfAborted();
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('mic_missing');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    if (signal.aborted) {
      for (const track of stream.getTracks()) track.stop();
      signal.throwIfAborted();
    }
    return stream;
  } catch (error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw new Error('mic_permission');
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') throw new Error('mic_missing');
    throw error;
  }
}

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
  callbacks.connecting('micRequesting');
  try {
    // Ask for site microphone access before handing capture to the speech service.
    const stream = await openMicrophone(signal, true);
    for (const track of stream.getTracks()) track.stop();
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted) log?.('microphone request failed', { code: error.message });
    throw error;
  }
  callbacks.connecting();
  let recognition;
  let endTimer;
  let timer;
  let stallTimer;
  let active = false;
  let finishing = false;
  let finalCount = 0;
  let pending = '';
  let failures = 0;
  let retryDelay = 0;
  const continuous = !phoneBrowser();

  log?.('session opened', {
    language,
    api: Recognition === globalThis.SpeechRecognition ? 'SpeechRecognition' : 'webkitSpeechRecognition',
    continuous,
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

  signal.addEventListener('abort', () => {
    log?.('session closed', { abortingRecognition: active });
    clearTimeout(timer);
    clearTimeout(endTimer);
    clearTimeout(stallTimer);
    flush();
    if (active) recognition.abort();
  }, { once: true });

  function configure() {
    recognition = new Recognition();
    recognition.lang = language;
    recognition.continuous = continuous;
    recognition.interimResults = true;
    if (log) {
      for (const event of ['audiostart', 'soundstart', 'soundend', 'speechstart', 'speechend', 'nomatch']) {
        recognition['on' + event] = () => log(event);
      }
    }

    const engine = recognition;
    // Set when this code aborts the recognizer, so its late events cannot count as failures.
    let retired = false;
    let stopping = false;
    function recycle(reason) {
      if (retired || engine !== recognition || !active || signal.aborted || finishing) return;
      if (reason === 'no results' && pending && !stopping) {
        // Ask the service to finalize the unfinished caption, then replace it if it does not end.
        log?.('finalizing stalled caption');
        stopping = true;
        engine.stop();
        awaitEnd();
        return;
      }
      log?.('recycling recognizer', { reason });
      retired = true;
      engine.abort();
      handleEnd();
    }
    function awaitEnd() {
      if (!active || signal.aborted || finishing) return;
      clearTimeout(endTimer);
      endTimer = setTimeout(() => recycle('end timed out'), 1200);
    }
    function watchForStall() {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => recycle('no results'), pending ? UNFINISHED_STALL_MS : RECOGNITION_STALL_MS);
    }
    // Android Chrome can stay open after the first utterance without capturing another.
    if (/Android/i.test(globalThis.navigator?.userAgent ?? '')) {
      engine.onspeechend = () => {
        if (engine !== recognition || !active || finishing || signal.aborted) return;
        log?.('speechend');
        engine.stop();
        awaitEnd();
      };
    }
    engine.onaudioend = () => { log?.('audioend'); awaitEnd(); };
    recognition.onstart = () => {
      log?.('start');
      if (signal.aborted || finishing) return;
      watchForStall();
      callbacks.ready();
    };
    recognition.onresult = ({ resultIndex, results }) => {
      if (!active || signal.aborted) return;
      failures = 0;
      // Some phone browsers restart or rewrite the result list; follow it rather than wait
      // for indexes that never arrive.
      if (resultIndex < finalCount) finalCount = resultIndex;
      const previousFinalCount = finalCount;
      const finalTexts = callbacks.includeCaptionText?.() ? [] : undefined;
      while (finalCount < results.length && results[finalCount].isFinal) {
        const text = results[finalCount++][0].transcript;
        finalTexts?.push(text);
        callbacks.final(text);
      }
      const interim = [];
      for (let index = finalCount; index < results.length; index++) {
        interim.push(results[index][0].transcript.trim());
      }
      pending = interim.join(' ').trim();
      if (!finishing && !stopping) watchForStall();
      log?.('result', {
        resultIndex,
        newFinals: finalCount - previousFinalCount,
        totalFinals: finalCount,
        interimResults: interim.length,
      }, finalTexts && { final: finalTexts, interim: pending });
      callbacks.interim(pending);
    };
    recognition.onerror = ({ error }) => {
      log?.('error', { code: error, finishing, closed: signal.aborted });
      if (signal.aborted || finishing) return;
      if (error === 'no-speech') return awaitEnd();
      if (error === 'network' || error === 'aborted') {
        if (failures >= 3) {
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
      active = false;
      clearTimeout(endTimer);
      clearTimeout(stallTimer);
      if (signal.aborted) return;
      flush();
      if (finishing) {
        callbacks.ended();
        return;
      }
      callbacks.connecting();
      log?.('restart scheduled', { delayMs: retryDelay, consecutiveFailures: failures });
      timer = setTimeout(start, retryDelay);
      retryDelay = 0;
    }
    recognition.onend = handleEnd;
    // Ignore late service events after a replacement recognizer takes ownership.
    for (const name of ['onstart', 'onresult', 'onerror', 'onend', 'onaudioend', 'onspeechend',
      'onaudiostart', 'onsoundstart', 'onsoundend', 'onspeechstart', 'onnomatch']) {
      const handle = engine[name];
      if (handle) engine[name] = event => { if (engine === recognition && !retired) handle(event); };
    }
  }
  function start() {
    if (signal.aborted || finishing) return;
    finalCount = 0;
    attempt++;
    log?.('start requested', { visibility: globalThis.document?.visibilityState });
    try {
      configure();
      recognition.start();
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
    clearTimeout(timer);
    clearTimeout(stallTimer);
    if (!active) return callbacks.ended();
    clearTimeout(endTimer);
    recognition.stop();
    // Release the UI even if the service never acknowledges the stop.
    timer = setTimeout(() => {
      log?.('stop timed out');
      callbacks.ended();
    }, 2000);
  };
}

export async function geminiCaptions(language, callbacks, signal) {
  if (!AudioEngine) throw new Error('mic_missing');
  const context = new AudioEngine();
  let stream;
  let socket;
  let timeout;
  let worklet;
  let streaming = false;
  let audioEnded = false;
  let finishing = false;
  let finishTimer;
  let pending = '';
  function releaseMicrophone() {
    stream?.getTracks().forEach(track => track.stop());
    if (worklet) worklet.port.onmessage = null;
    if (context.state !== 'closed') context.close().catch(() => {});
    if (!audioEnded && socket?.readyState === WebSocket.OPEN) {
      audioEnded = true;
      socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    }
  }
  function stop() {
    clearTimeout(timeout);
    clearTimeout(finishTimer);
    releaseMicrophone();
    socket?.close();
  }
  function finished() {
    if (signal.aborted) return;
    clearTimeout(finishTimer);
    // Keep words Gemini had not finalized when the stream closed.
    if (pending) callbacks.final(pending);
    pending = '';
    callbacks.interim('');
    callbacks.ended();
  }
  signal.addEventListener('abort', stop, { once: true });
  // Resume while the user's click still authorizes audio on browsers with autoplay restrictions.
  const resumed = context.resume();
  resumed.catch(() => {});
  try {
    callbacks.connecting('micRequesting');
    stream = await openMicrophone(signal);
    signal.throwIfAborted();
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => { if (!signal.aborted) callbacks.error('mic_missing'); });
    }
    await resumed;
    await context.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
    signal.throwIfAborted();
    const { token, setup } = await geminiRequest('live-token', { language }, signal);
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, 'niusha-mic', { channelCount: 1 });
    const silence = context.createGain();
    silence.gain.value = 0;
    silence.connect(context.destination);

    const url = new URL(LIVE_SOCKET);
    url.searchParams.set('access_token', token);
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    timeout = setTimeout(() => { if (!finishing) callbacks.error('gemini_unavailable'); }, 15_000);
    socket.onopen = () => socket.send(JSON.stringify({ setup }));
    socket.onmessage = event => {
      if (signal.aborted) return;
      try {
        const message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data));
        if (message.setupComplete) {
          clearTimeout(timeout);
          worklet.port.onmessage = ({ data }) => {
            if (signal.aborted || socket.readyState !== WebSocket.OPEN) return;
            if (socket.bufferedAmount > 128_000) {
              callbacks.error('gemini_unavailable');
              return;
            }
            const encoded = btoa(String.fromCharCode(...data));
            socket.send(JSON.stringify({ realtimeInput: { audio: { data: encoded, mimeType: 'audio/pcm;rate=16000' } } }));
          };
          source.connect(worklet);
          worklet.connect(silence);
          streaming = true;
          if (!finishing) callbacks.ready();
        }
        const content = message.serverContent;
        if (!content) return;
        const final = content.inputTranscription;
        const interim = content.interimInputTranscription;
        const detected = final?.languageCode ?? final?.detectedLanguageCode
          ?? interim?.languageCode ?? interim?.detectedLanguageCode;
        if (detected) callbacks.detected(detected);
        if (typeof final?.text === 'string') {
          callbacks.final(final.text);
          callbacks.interim('');
          pending = '';
        }
        if (typeof interim?.text === 'string') {
          pending = interim.text.trim();
          callbacks.interim(interim.text);
        }
        if (finishing && typeof final?.text === 'string' && !pending) finished();
      } catch {
        if (finishing) finished();
        else callbacks.error('gemini_unavailable');
      }
    };
    socket.onclose = socket.onerror = () => {
      if (signal.aborted) return;
      if (finishing) finished();
      else callbacks.error('gemini_unavailable');
    };
  } catch (error) {
    stop();
    throw error;
  }

  // Stop capture, then give Gemini a moment to transcribe the audio it already received.
  return () => {
    if (finishing || signal.aborted) return;
    finishing = true;
    releaseMicrophone();
    if (!streaming || !audioEnded) {
      finished();
      return;
    }
    finishTimer = setTimeout(finished, pending ? 3000 : 1000);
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

async function geminiBuffer(context, text, language, signal) {
  const bytes = await geminiRequest('tts', { text, language }, signal);
  signal.throwIfAborted();
  return context.decodeAudioData(bytes);
}

export function createAudioPlayer(loadBuffer = geminiBuffer) {
  let context;
  let resumed;
  return {
    prime() {
      if (!AudioEngine) throw new Error('speech_missing');
      context ??= new AudioEngine();
      resumed = context.resume().then(() => true, () => false);
    },
    async read(text, language, signal, started, voice) {
      if (!context) throw new Error('audio_blocked');
      if (context.state !== 'running') {
        let timeout;
        try {
          const ready = await Promise.race([resumed, new Promise(resolve => {
            timeout = setTimeout(() => resolve(false), 1200);
          })]);
          signal.throwIfAborted();
          if (!ready) throw new Error('audio_blocked');
        } finally {
          clearTimeout(timeout);
        }
      }
      const buffer = await loadBuffer(context, text, language, signal, voice);
      signal.throwIfAborted();
      await new Promise((resolve, reject) => {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        function cancel() {
          source.stop();
          reject(signal.reason);
        }
        source.onended = () => {
          signal.removeEventListener('abort', cancel);
          source.disconnect();
          resolve();
        };
        signal.addEventListener('abort', cancel, { once: true });
        source.start();
        started();
      });
    },
  };
}
