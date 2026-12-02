import { geminiRequest } from './gemini.js';

export const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const LIVE_SOCKET = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export function browserCaptions(language, callbacks, signal) {
  if (!Recognition) throw new Error('recognition_missing');
  signal.throwIfAborted();
  const recognition = new Recognition();
  recognition.lang = language;
  recognition.continuous = true;
  recognition.interimResults = true;
  let timer;
  let active = false;
  let finishing = false;
  let finalCount = 0;
  let pending = '';
  let failures = 0;
  let retryDelay = 0;

  function flush() {
    if (pending) callbacks.final(pending);
    pending = '';
    callbacks.interim('');
  }

  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    flush();
    if (active) recognition.abort();
  }, { once: true });

  recognition.onstart = () => {
    if (!signal.aborted && !finishing) callbacks.ready();
  };
  recognition.onresult = ({ results }) => {
    if (signal.aborted) return;
    failures = 0;
    while (finalCount < results.length && results[finalCount].isFinal) {
      callbacks.final(results[finalCount++][0].transcript);
    }
    const interim = [];
    for (let index = finalCount; index < results.length; index++) {
      interim.push(results[index][0].transcript.trim());
    }
    pending = interim.join(' ').trim();
    callbacks.interim(pending);
  };
  recognition.onerror = ({ error }) => {
    if (signal.aborted || finishing || error === 'no-speech') return;
    if ((error === 'network' || error === 'aborted') && ++failures <= 3) {
      retryDelay = 250 * 2 ** (failures - 1);
      return;
    }
    const errors = {
      'not-allowed': 'mic_permission',
      'service-not-allowed': 'mic_permission',
      'audio-capture': 'mic_missing',
      'language-not-supported': 'recognition_language',
    };
    callbacks.error(errors[error] ?? 'recognition_failed');
  };
  recognition.onend = () => {
    active = false;
    if (signal.aborted) return;
    flush();
    if (finishing) {
      callbacks.ended();
      return;
    }
    callbacks.connecting();
    timer = setTimeout(start, retryDelay);
    retryDelay = 0;
  };
  function start() {
    if (signal.aborted || finishing) return;
    finalCount = 0;
    try {
      recognition.start();
      active = true;
    } catch {
      callbacks.error('recognition_failed');
    }
  }
  start();

  return () => {
    if (finishing || signal.aborted) return;
    finishing = true;
    clearTimeout(timer);
    if (!active) return callbacks.ended();
    recognition.stop();
    // Release the UI even if the service never acknowledges the stop.
    timer = setTimeout(callbacks.ended, 2000);
  };
}

export async function geminiCaptions(language, callbacks, signal) {
  if (!navigator.mediaDevices?.getUserMedia || !AudioEngine) throw new Error('mic_missing');
  const context = new AudioEngine();
  let stream;
  let socket;
  let timeout;
  let worklet;
  function stop() {
    clearTimeout(timeout);
    stream?.getTracks().forEach(track => track.stop());
    if (worklet) worklet.port.onmessage = null;
    if (context.state !== 'closed') context.close().catch(() => {});
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    }
    socket?.close();
  }
  signal.addEventListener('abort', stop, { once: true });
  // Resume while the user's click still authorizes audio on browsers with autoplay restrictions.
  const resumed = context.resume();
  resumed.catch(() => {});
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    signal.throwIfAborted();
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => { if (!signal.aborted) callbacks.error('mic_missing'); });
    }
    await resumed;
    await context.audioWorklet.addModule(new URL('./microphone.js', import.meta.url));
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
    timeout = setTimeout(() => callbacks.error('gemini_unavailable'), 15_000);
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
          callbacks.ready();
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
        }
        if (typeof interim?.text === 'string') callbacks.interim(interim.text);
      } catch {
        callbacks.error('gemini_unavailable');
      }
    };
    socket.onclose = socket.onerror = () => {
      if (!signal.aborted) callbacks.error('gemini_unavailable');
    };
  } catch (error) {
    stop();
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw new Error('mic_permission');
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') throw new Error('mic_missing');
    throw error;
  }
}

export function browserVoice(language) {
  const voices = globalThis.speechSynthesis?.getVoices() ?? [];
  const code = language.toLowerCase();
  const base = code.split('-')[0];
  return voices.find(voice => voice.lang.toLowerCase() === code)
    ?? voices.find(voice => voice.lang.toLowerCase().split('-')[0] === base);
}

export function browserRead(text, language, signal, started) {
  if (!globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) throw new Error('speech_missing');
  const voice = browserVoice(language);
  if (!voice) throw new Error('voice_missing');
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = language;
    const cleanup = () => signal.removeEventListener('abort', cancel);
    const cancel = () => {
      globalThis.speechSynthesis.cancel();
      cleanup();
      reject(signal.reason);
    };
    utterance.onstart = () => { if (!signal.aborted) started(); };
    utterance.onend = () => { cleanup(); resolve(); };
    utterance.onerror = () => { cleanup(); reject(new Error('speech_failed')); };
    signal.addEventListener('abort', cancel, { once: true });
    globalThis.speechSynthesis.speak(utterance);
  });
}

export function createGeminiPlayer() {
  let context;
  let resumed;
  return {
    prime() {
      if (!AudioEngine) throw new Error('speech_missing');
      context ??= new AudioEngine();
      resumed = context.resume().then(() => true, () => false);
    },
    async read(text, language, signal, started) {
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
      const bytes = await geminiRequest('tts', { text, language }, signal);
      signal.throwIfAborted();
      const buffer = await context.decodeAudioData(bytes);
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
