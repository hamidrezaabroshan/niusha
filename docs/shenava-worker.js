import { readOfflineAssets, shenavaAssets } from './offline-models.js';

let engine;
let session;

function copy(bytes) {
  const address = engine.tinyasr_alloc(bytes.byteLength);
  new Uint8Array(engine.memory.buffer, address, bytes.byteLength).set(bytes);
  return address;
}

function events(address) {
  if (!address) throw new Error('Missing transcription result');
  const memory = new Uint8Array(engine.memory.buffer);
  const end = memory.indexOf(0, address);
  if (end < 0) throw new Error('Invalid transcription result');
  return JSON.parse(new TextDecoder().decode(memory.subarray(address, end)));
}

async function load() {
  const assets = await readOfflineAssets(shenavaAssets);
  const [wasm, weights, vad] = await Promise.all(assets.map(response => response.arrayBuffer()));
  const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
  engine = instance.exports;
  const modelPtr = copy(new Uint8Array(weights));
  const vadPtr = copy(new Uint8Array(vad));
  const error = engine.tinyasr_alloc(256);
  const model = engine.tinyasr_load(modelPtr, weights.byteLength, vadPtr, vad.byteLength, error, 256);
  engine.tinyasr_dealloc(modelPtr, weights.byteLength);
  engine.tinyasr_dealloc(vadPtr, vad.byteLength);
  engine.tinyasr_dealloc(error, 256);
  if (!model) throw new Error('Model initialization failed');
  const language = new TextEncoder().encode('fa\0');
  const langPtr = copy(language);
  session = engine.tinyasr_session_new(model, langPtr, langPtr, engine.tinyasr_clock(), 1, 0);
  engine.tinyasr_dealloc(langPtr, language.length);
  if (!session) throw new Error('Session initialization failed');
}

self.onmessage = async ({ data }) => {
  try {
    if (data.load) {
      await load();
      self.postMessage({ ready: true });
    } else if (data.finish) {
      self.postMessage({ events: events(engine.tinyasr_session_finish(session)), ended: true });
    } else {
      const pcm = data.samples;
      const ptr = copy(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      try {
        self.postMessage({ events: events(engine.tinyasr_session_push(session, ptr, pcm.length)), consumed: pcm.length });
      } finally {
        engine.tinyasr_dealloc(ptr, pcm.byteLength);
      }
    }
  } catch (error) {
    self.postMessage({ error: error.message === 'offline_missing' ? 'offline_missing' : 'shenava_unavailable' });
  }
};
