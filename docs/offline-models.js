const SHENAVA_MODEL = 'https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.5/resolve/1ffa079afe0f093ce9074f1a5cebf8b7101d9813/';
const TINY_AVA_MODEL = 'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/32c6b37876370eb3bab73c77fbfb81e54b2c4b48/assets/';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

export const shenavaAssets = {
  cache: 'niusha-rizeh-v1.5',
  urls: [
    'https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@074a32767c4e9a1088355399156372b38ee09354/web/tinyasr.wasm',
    SHENAVA_MODEL + 'shenava-rizeh-v1.5.tzf',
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

const groups = [shenavaAssets, tinyAvaAssets, ortAssets];
export const offlineAssetCount = groups.reduce((total, group) => total + group.urls.length, 0);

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
        const response = await fetch(url, { credentials: 'omit' });
        if (!response.ok) throw new Error('offline_download_error');
        await store.put(url, response);
      }
      report(++completed);
    }
  }
}

export function readOfflineAssets({ cache, urls }) {
  return Promise.all(urls.map(async url => {
    const response = await caches.match(url, { cacheName: cache });
    if (!response) throw new Error('offline_missing');
    return response;
  }));
}
