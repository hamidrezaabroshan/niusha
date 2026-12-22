import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const docs = new URL('../docs/', import.meta.url);
// Files the offline shell does not need to cache.
const uncached = new Set(['.nojekyll', 'index.html', 'offline.js', 'sitemap.xml', 'social-preview.png', 'vendor/vazirmatn-OFL.txt', 'vendor/vue-LICENSE.txt']);

test('service worker caches every app file and only files that exist', async () => {
  const source = await readFile(new URL('offline.js', docs), 'utf8');
  const list = source.match(/const paths = \[([\s\S]*?)\];/)[1];
  const cached = [...list.matchAll(/'([^']+)'/g)].map(match => match[1]).filter(path => path !== './');
  const files = (await readdir(docs, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => relative(fileURLToPath(docs), `${entry.parentPath}/${entry.name}`).split(sep).join('/'))
    .filter(path => !uncached.has(path));
  assert.deepEqual([...cached].sort(), files.sort());
});

async function loadWorker(cacheStorage) {
  const handlers = {};
  const scope = 'https://example.org/coda/';
  const worker = {
    registration: { scope },
    addEventListener(type, handler) { handlers[type] = handler; },
    skipWaiting() { worker.skipped = true; },
    clients: { claim() { worker.claimed = true; } },
  };
  const source = await readFile(new URL('offline.js', docs), 'utf8');
  const run = new Function('self', 'caches', 'fetch', source);
  run(worker, cacheStorage, () => { throw new Error('unexpected network request'); });
  function dispatch(type, request) {
    let result;
    handlers[type]({ request, waitUntil(p) { result = p; }, respondWith(p) { result = p; } });
    return result;
  }
  return { scope, worker, dispatch };
}

test('a failed install never activates or removes the working shell or speech models', async () => {
  const removed = [];
  const { dispatch, worker } = await loadWorker({
    open: async () => ({ async addAll() { throw new Error('offline'); } }),
    delete: key => removed.push(key),
  });
  await assert.rejects(dispatch('install'), /offline/);
  assert.equal(worker.skipped, undefined);
  assert.deepEqual(removed, []);
});

test('offline launches use the app root, scoped assets use the installed cache and API calls bypass it', async () => {
  let shell;
  const removed = [];
  const { scope, dispatch, worker } = await loadWorker({
    open(name) {
      shell = name;
      return { addAll(requests) {
        assert.ok(requests.every(request => request.url.startsWith(scope)));
        assert.ok(requests.some(request => request.url === scope));
      } };
    },
    delete: key => removed.push(key),
    match(url, { cacheName }) {
      assert.equal(cacheName, shell);
      return url;
    },
  });
  await dispatch('install');
  assert.equal(worker.skipped, true);
  await dispatch('activate');
  assert.equal(worker.claimed, true);
  assert.ok(removed.length && removed.every(key => /^(niusha|coda)-shell-v/.test(key) && key.endsWith(scope) && key !== shell));
  const get = path => dispatch('fetch', { method: 'GET', mode: 'navigate', url: scope + path });
  assert.equal(await get('index.html?installed'), scope);
  assert.equal(await get('?start'), scope);
  assert.equal(await get('app.js'), scope + 'app.js');
  assert.equal(get('api/rewrite'), undefined);
  assert.equal(dispatch('fetch', { method: 'POST', url: scope }), undefined);
});
