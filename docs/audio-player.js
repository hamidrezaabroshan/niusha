// Plays synthesized speech through Web Audio; Gemini TTS by default.
import { geminiRequest } from './gemini.js';

const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;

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
