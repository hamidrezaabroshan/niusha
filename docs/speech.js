import { geminiRequest } from './gemini.js';

export const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const LIVE_SOCKET = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export function browserCaptions(language, callbacks, signal) {
  if (!Recognition) throw new Error('recognition_missing');
  const recognition = new Recognition();
  recognition.lang = language;
  recognition.continuous = true;
  recognition.interimResults = true;
  let restart;
  let stopping = false;
  const stop = () => {
    stopping = true;
    clearTimeout(restart);
    recognition.abort();
  };
  signal.addEventListener('abort', stop, { once: true });
  recognition.onstart = () => { if (!stopping) callbacks.ready(); };
  recognition.onresult = event => {
    if (stopping) return;
    const interim = [];
    for (let index = 0; index < event.results.length; index++) {
      const result = event.results[index];
      if (!result.isFinal) interim.push(result[0].transcript);
      else if (index >= event.resultIndex) callbacks.final(result[0].transcript);
    }
    callbacks.interim(interim.join(' ').trim());
  };
  recognition.onerror = event => {
    if (stopping || event.error === 'no-speech') return;
    const errors = {
      'not-allowed': 'mic_permission',
      'service-not-allowed': 'mic_permission',
      'audio-capture': 'mic_missing',
      'language-not-supported': 'recognition_language',
    };
    callbacks.error(errors[event.error] ?? 'recognition_failed');
  };
  recognition.onend = () => {
    if (stopping) return;
    callbacks.interim('');
    callbacks.connecting();
    restart = setTimeout(start, 250);
  };
  function start() {
    try {
      recognition.start();
    } catch {
      callbacks.error('recognition_failed');
    }
  }
  start();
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
