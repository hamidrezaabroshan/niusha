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
