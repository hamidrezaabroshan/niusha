const MODEL = 'https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.5/resolve/1ffa079afe0f093ce9074f1a5cebf8b7101d9813/';
const RUNTIME = 'https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@074a32767c4e9a1088355399156372b38ee09354/web/tinyasr.wasm';
let engine;
let session;

async function asset(url, cache, report, expectedSize) {
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) { report(1); return cached.arrayBuffer(); }
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error('Model asset unavailable');
  const save = cache?.put(url, response.clone()).catch(() => {});
  const total = Number(response.headers.get('content-length')) || expectedSize;
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    report(total ? Math.min(received / total, 1) : null);
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  report(1);
  await save;
  return bytes;
}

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
  const cache = await globalThis.caches?.open('niusha-rizeh-v1.5').catch(() => undefined);
  const sizes = [null, 34619127, 2204103];
  const fractions = [0, 0, 0];
  const files = [RUNTIME, MODEL + 'shenava-rizeh-v1.5.tzf', MODEL + 'silero_vad.onnx'];
  const [wasm, weights, vad] = await Promise.all(files.map((url, index) =>
    asset(url, cache, fraction => {
      fractions[index] = fraction;
      const progress = fractions.includes(null) ? null : fractions.reduce((sum, n) => sum + n, 0) / files.length;
      self.postMessage({ progress });
    }, sizes[index])
  ));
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
  } catch {
    self.postMessage({ error: true });
  }
};
