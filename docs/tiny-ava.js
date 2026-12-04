let worker;
let sequence = 0;

export async function tinyAvaBuffer(context, text, language, signal, progress) {
  signal.throwIfAborted();
  if (!['fa-IR', 'en-US'].includes(language)) throw new Error('voice_missing');
  worker ??= new Worker(new URL('./tiny-ava-worker.js', import.meta.url));
  const engine = worker;
  const id = ++sequence;
  const result = await new Promise((resolve, reject) => {
    function discard(reason) {
      engine.terminate();
      if (worker === engine) worker = undefined;
      reject(reason);
    }
    const abort = () => discard(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    engine.onerror = () => {
      signal.removeEventListener('abort', abort);
      discard(new Error('ava_unavailable'));
    };
    engine.onmessage = ({ data }) => {
      if (data.type === 'status') progress?.(data.progress);
      if (data.id !== id || !['done', 'error'].includes(data.type)) return;
      signal.removeEventListener('abort', abort);
      engine.onmessage = engine.onerror = null;
      if (data.type === 'error') discard(new Error('ava_unavailable'));
      else resolve(data);
    };
    engine.postMessage({ type: 'speak', id, text, voice: language === 'fa-IR' ? 'mana' : 'en_f2' });
  });
  signal.throwIfAborted();
  const buffer = context.createBuffer(1, result.audio.length, result.sampleRate);
  buffer.copyToChannel(result.audio, 0);
  return buffer;
}
