let worker;
let sequence = 0;
// Requests waiting for the current worker, by id.
const requests = new Map();

function startWorker() {
  const engine = new Worker(new URL('./tiny-ava-worker.js', import.meta.url));
  engine.onmessage = ({ data }) => {
    if (!['done', 'error'].includes(data.type)) return;
    const request = requests.get(data.id);
    requests.delete(data.id);
    if (data.type === 'error') request?.reject(new Error(data.code));
    else request?.resolve(data);
  };
  // Only a crashed worker is replaced: a new one must load the voice model again.
  engine.onerror = () => {
    engine.terminate();
    if (worker === engine) worker = undefined;
    for (const request of requests.values()) request.reject(new Error('ava_unavailable'));
    requests.clear();
  };
  return engine;
}

export async function tinyAvaBuffer(context, text, language, signal) {
  signal.throwIfAborted();
  if (!['fa-IR', 'en-US'].includes(language)) throw new Error('voice_missing');
  worker ??= startWorker();
  const engine = worker;
  const id = ++sequence;
  const result = await new Promise((resolve, reject) => {
    const abort = () => {
      if (!requests.delete(id)) return;
      // Keep the worker and its loaded model; it skips or discards this request.
      engine.postMessage({ cancel: id });
      reject(signal.reason);
    };
    const settle = action => value => {
      signal.removeEventListener('abort', abort);
      action(value);
    };
    requests.set(id, { resolve: settle(resolve), reject: settle(reject) });
    signal.addEventListener('abort', abort, { once: true });
    engine.postMessage({ id, text, voice: language === 'fa-IR' ? 'mana' : 'en_f2' });
  });
  signal.throwIfAborted();
  const buffer = context.createBuffer(1, result.audio.length, result.sampleRate);
  buffer.copyToChannel(result.audio, 0);
  return buffer;
}
