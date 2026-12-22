import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listRecoveries, loadSettings, moveOldStorage } from '../docs/storage.js';

function fakeStorage(entries, full = false) {
  const methods = {
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; },
    setItem(key, value) { if (full) throw new Error('full'); this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
  return Object.assign(Object.create(methods), entries);
}
function replace(t, name, value) {
  const before = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name]);
}
const copy = JSON.stringify({ version: 2, savedAt: 5, draft: 'Hello', turns: [] });

test('data saved under the former name is moved without replacing newer data', t => {
  const local = fakeStorage({
    'niusha:settings:v1': '{"locale":"fa"}', 'niusha:conversation:v2:a:1': copy, 'other-app': 'kept',
  });
  const session = fakeStorage({ 'niusha:tab-recovery': 'niusha:conversation:v2:a:1' });
  replace(t, 'localStorage', local);
  replace(t, 'sessionStorage', session);
  moveOldStorage();
  assert.equal(loadSettings().locale, 'fa');
  assert.deepEqual(listRecoveries().map(({ key, draft }) => [key, draft]), [['coda:conversation:v2:a:1', 'Hello']]);
  assert.equal(session['coda:tab-recovery'], 'coda:conversation:v2:a:1');
  assert.deepEqual(Object.keys(local).sort(), ['coda:conversation:v2:a:1', 'coda:settings:v1', 'other-app']);

  local['niusha:settings:v1'] = '{"locale":"en"}';
  moveOldStorage();
  assert.equal(loadSettings().locale, 'fa');
});

test('a full storage keeps the old copy', t => {
  const local = fakeStorage({ 'niusha:conversation:v2:a:1': copy }, true);
  replace(t, 'localStorage', local);
  replace(t, 'sessionStorage', fakeStorage({}));
  moveOldStorage();
  assert.equal(local['niusha:conversation:v2:a:1'], copy);
});
