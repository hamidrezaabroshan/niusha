// Koochik v1.0 uses the pinned browser graph and matching NeMo feature assets.
const MODEL_ORIGIN = 'https://huggingface.co/Reza2kn/Shenava-Koochik-v1.0-ONNX-fp16/resolve/9c0d63563596d2fdd071554c0b0c5807c6ac448c/';
const MODEL_FILE = 'shenava_koochik_1_0_ctc_fixed2005_len_att70_13_fp16_full_io_embedded.onnx';
const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const FFT_SIZE = 512;
const WINDOW = 400;
const HOP = 160;
const MEL_BINS = 80;
const FRAMES = 2005;
const STRIDE_SAMPLES = HOP * 8;
const LOG_GUARD = 2 ** -24;
const hann = Float32Array.from({ length: WINDOW }, (_, index) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * index / (WINDOW - 1)));
const cosine = Float32Array.from({ length: FFT_SIZE / 2 }, (_, index) => Math.cos(-2 * Math.PI * index / FFT_SIZE));
const sine = Float32Array.from({ length: FFT_SIZE / 2 }, (_, index) => Math.sin(-2 * Math.PI * index / FFT_SIZE));
const reversed = Uint16Array.from({ length: FFT_SIZE }, (_, index) => {
  let result = 0;
  for (let bit = 1; bit < FFT_SIZE; bit *= 2) {
    result = result * 2 + (index & 1);
    index >>= 1;
  }
  return result;
});
const float = new Float32Array(1);
const floatBits = new Uint32Array(float.buffer);
let ort;
let session;
let vocabulary;
let melFilters;

function half(value) {
  float[0] = value;
  const bits = floatBits[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 127;
  const fraction = bits & 0x7fffff;
  // Log-mel features are finite. Round to the nearest representable half, ties to even.
  if (exponent < -25) return sign;
  if (exponent < -14) {
    const shift = -exponent - 1;
    const mantissa = fraction | 0x800000;
    return sign | ((mantissa + (1 << (shift - 1)) - 1 + ((mantissa >>> shift) & 1)) >>> shift);
  }
  return sign | (((exponent + 15) << 10) + ((fraction + 0xfff + ((fraction >>> 13) & 1)) >>> 13));
}

function features(samples) {
  const frameCount = Math.min(FRAMES, Math.floor(samples.length / HOP) + 1);
  const emphasized = new Float32Array(samples.length);
  emphasized[0] = samples[0];
  for (let index = 1; index < samples.length; index++) {
    emphasized[index] = samples[index] - 0.97 * samples[index - 1];
  }
  const real = new Float32Array(FFT_SIZE);
  const imaginary = new Float32Array(FFT_SIZE);
  const power = new Float32Array(FFT_SIZE / 2 + 1);
  const values = new Uint16Array(MEL_BINS * FRAMES);
  for (let frame = 0; frame < frameCount; frame++) {
    real.fill(0);
    imaginary.fill(0);
    for (let index = 0; index < WINDOW; index++) {
      let sample = frame * HOP - WINDOW / 2 + index;
      if (sample < 0) sample = -sample;
      if (sample >= emphasized.length) sample = 2 * emphasized.length - 2 - sample;
      real[reversed[(FFT_SIZE - WINDOW) / 2 + index]] = emphasized[sample] * hann[index];
    }
    for (let size = 2; size <= FFT_SIZE; size *= 2) {
      const step = size / 2;
      for (let block = 0; block < FFT_SIZE; block += size) {
        for (let offset = 0; offset < step; offset++) {
          const a = block + offset;
          const b = a + step;
          const phase = offset * FFT_SIZE / size;
          const r = real[b] * cosine[phase] - imaginary[b] * sine[phase];
          const i = real[b] * sine[phase] + imaginary[b] * cosine[phase];
          real[b] = real[a] - r;
          imaginary[b] = imaginary[a] - i;
          real[a] += r;
          imaginary[a] += i;
        }
      }
    }
    for (let bin = 0; bin < power.length; bin++) {
      power[bin] = real[bin] ** 2 + imaginary[bin] ** 2;
    }
    for (let mel = 0; mel < MEL_BINS; mel++) {
      const { weights, first, last } = melFilters[mel];
      let sum = 0;
      for (let bin = first; bin <= last; bin++) sum += power[bin] * weights[bin];
      values[mel * FRAMES + frame] = half(Math.log(sum + LOG_GUARD));
    }
  }
  return { values, frameCount };
}

function feeds(values, frameCount) {
  const payload = globalThis.Float16Array ? new globalThis.Float16Array(values.buffer) : values;
  return {
    processed_signal: new ort.Tensor('float16', payload, [1, MEL_BINS, FRAMES]),
    processed_signal_length: new ort.Tensor('int64', BigInt64Array.of(BigInt(frameCount)), [1]),
  };
}

function decode(logits, lengths) {
  const data = logits.data;
  const bits = new Uint16Array(data.buffer, data.byteOffset, data.length);
  const width = logits.dims[2];
  const steps = Math.min(logits.dims[1], Number(lengths.data[0]));
  const words = [];
  let previous = vocabulary.blank_id;
  let startsWord = true;
  for (let step = 0; step < steps; step++) {
    let best = -Infinity;
    let id = 0;
    for (let token = 0; token < width; token++) {
      const bit = bits[step * width + token];
      // Half-float magnitudes sort as unsigned bits, reversed for negative values.
      const score = bit & 0x8000 ? -(bit & 0x7fff) : bit;
      if (score > best) {
        best = score;
        id = token;
      }
    }
    const repeated = id === previous;
    previous = id;
    const piece = vocabulary.tokens[id];
    if (repeated || id === vocabulary.blank_id || !piece || /^<.*>$/.test(piece)) continue;
    const parts = piece.split('▁');
    for (const [index, text] of parts.entries()) {
      if (index > 0) startsWord = true;
      if (!text) continue;
      if (startsWord) words.push({ text, sample: step * STRIDE_SAMPLES });
      else words.at(-1).text += text;
      startsWord = false;
    }
  }
  return words;
}

async function asset(file) {
  const response = await fetch(MODEL_ORIGIN + file, { credentials: 'omit' });
  if (!response.ok) throw new Error('Model asset unavailable');
  return response;
}

async function modelBytes() {
  // The download URL redirects to a temporary CDN URL. Cache under the pinned revision.
  const cache = await globalThis.caches?.open('niusha-shenava-v1').catch(() => undefined);
  const url = MODEL_ORIGIN + MODEL_FILE;
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) return cached.arrayBuffer();
  const response = await asset(MODEL_FILE);
  const saved = cache?.put(url, response.clone()).catch(() => {});
  const bytes = await response.arrayBuffer();
  await saved;
  return bytes;
}

async function load() {
  const runtime = import(RUNTIME + 'ort.all.min.mjs');
  const [module, model, tokens, filters] = await Promise.all([
    runtime,
    modelBytes(),
    asset('tokens.json').then(response => response.json()),
    asset('mel_filters_slaney_80x257.json').then(response => response.json()),
  ]);
  ort = module;
  vocabulary = tokens;
  melFilters = filters.map(weights => ({
    weights, first: weights.findIndex(value => value > 0),
    last: weights.findLastIndex(value => value > 0),
  }));
  ort.env.wasm.wasmPaths = RUNTIME;
  ort.env.wasm.numThreads = 1;
  let adapter;
  try { adapter = await navigator.gpu?.requestAdapter(); } catch { /* CPU fallback */ }
  const providers = adapter?.features.has('shader-f16') ? ['webgpu', 'wasm'] : ['wasm'];
  for (const provider of providers) {
    let candidate;
    try {
      candidate = await ort.InferenceSession.create(model, { executionProviders: [provider] });
      await candidate.run(feeds(new Uint16Array(MEL_BINS * FRAMES), 81));
      session = candidate;
      return;
    } catch (error) {
      await candidate?.release().catch(() => {});
      if (provider === 'wasm') throw error;
    }
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.load) {
      await load();
      self.postMessage({ ready: true });
    } else {
      const { values, frameCount } = features(data.samples);
      const { logits, encoded_lengths: lengths } = await session.run(feeds(values, frameCount));
      self.postMessage({ words: decode(logits, lengths) });
    }
  } catch {
    self.postMessage({ error: true });
  }
};
