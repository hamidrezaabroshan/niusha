const SHENAVA_MODEL = 'https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.6/resolve/c977a3e83619825a4043643e48f4ce67b40cafc2/';
const TINY_AVA_MODEL = 'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/32c6b37876370eb3bab73c77fbfb81e54b2c4b48/assets/';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

// These caches keep the app's former name, Niusha. Renaming them would make everyone download the
// speech models again. Use a coda- name the next time a model changes.
export const shenavaAssets = {
  cache: 'niusha-rizeh-v1.6',
  urls: [
    'https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@074a32767c4e9a1088355399156372b38ee09354/web/tinyasr.wasm',
    SHENAVA_MODEL + 'shenava-rizeh-v1.6.tzf',
    SHENAVA_MODEL + 'silero_vad.onnx',
  ],
};

export const tinyAvaAssets = {
  cache: 'niusha-tiny-ava-v2-1',
  urls: ['g2p/g2p_encoder.onnx', 'g2p/g2p_decoder.onnx', 'lexicon_en.tsv', 'tiny-ava-v2.onnx']
    .map(path => TINY_AVA_MODEL + path),
};

export const ortAssets = {
  cache: 'niusha-onnx-runtime-1.20.1',
  urls: ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map(path => ORT + path),
};

const previousShenavaCache = 'niusha-rizeh-v1.5';
const groups = [shenavaAssets, tinyAvaAssets, ortAssets];
export const offlineAssetCount = groups.reduce((total, group) => total + group.urls.length, 0);

export function hasPreviousShenavaModel() {
  return caches.has(previousShenavaCache);
}

export async function hasOfflineModels() {
  for (const { cache, urls } of groups) {
    for (const url of urls) {
      if (!await caches.match(url, { cacheName: cache })) return false;
    }
  }
  return true;
}

export async function downloadOfflineModels(report) {
  let completed = 0;
  for (const { cache, urls } of groups) {
    const store = await caches.open(cache);
    for (const url of urls) {
      if (!await store.match(url)) {
        const saved = cache === shenavaAssets.cache
          ? await caches.match(url, { cacheName: previousShenavaCache })
          : undefined;
        const response = saved ?? await fetch(url, { credentials: 'omit' });
        if (!response.ok) throw new Error('offline_download_error');
        await store.put(url, response);
      }
      report(++completed);
    }
  }
  // Leave the previous download available until all current files have been saved.
  await caches.delete(previousShenavaCache).catch(() => {});
}

export function readOfflineAssets({ cache, urls }) {
  return Promise.all(urls.map(async url => {
    const response = await caches.match(url, { cacheName: cache });
    if (!response) throw new Error('offline_missing');
    return response;
  }));
}
