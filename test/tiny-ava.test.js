import assert from 'node:assert/strict';
import { test } from 'node:test';

test('offline voice keeps its worker after a cancelled or failed reading and replaces it after a crash', async () => {
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      this.sent = [];
      this.terminated = false;
      workers.push(this);
    }
    postMessage(message) { this.sent.push(message); }
    terminate() { this.terminated = true; }
  };
  const context = {
    createBuffer: (channels, length, sampleRate) => ({ length, sampleRate, copyToChannel() {} }),
  };
  const done = (id, length) => ({ data: { type: 'done', id, audio: new Float32Array(length), sampleRate: 24000 } });
  try {
    const { tinyAvaBuffer } = await import('../docs/tiny-ava.js');

    const stopped = new AbortController();
    const first = tinyAvaBuffer(context, 'سلام', 'fa-IR', stopped.signal);
    const [worker] = workers;
    const firstId = worker.sent[0].id;
    assert.equal(worker.sent[0].voice, 'mana');
    stopped.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.deepEqual(worker.sent[1], { cancel: firstId });
    assert.equal(worker.terminated, false);

    const second = tinyAvaBuffer(context, 'خوبی؟', 'fa-IR', new AbortController().signal, 'parisa');
    const secondId = worker.sent[2].id;
    assert.equal(worker.sent[2].voice, 'parisa');
    // A late result for the cancelled reading is ignored.
    worker.onmessage(done(firstId, 1));
    worker.onmessage(done(secondId, 5));
    assert.equal((await second).length, 5);

    // A voice from another language falls back to that language's default.
    const failing = tinyAvaBuffer(context, 'x', 'en-US', new AbortController().signal, 'parisa');
    assert.equal(worker.sent[3].voice, 'en_f2');
    worker.onmessage({ data: { type: 'error', id: worker.sent[3].id, code: 'ava_unavailable' } });
    await assert.rejects(failing, { message: 'ava_unavailable' });
    assert.equal(workers.length, 1);
    assert.equal(worker.terminated, false);

    const crashed = tinyAvaBuffer(context, 'hello', 'en-US', new AbortController().signal);
    worker.onerror();
    await assert.rejects(crashed, { message: 'ava_unavailable' });
    assert.equal(worker.terminated, true);
    const replaced = tinyAvaBuffer(context, 'again', 'en-US', new AbortController().signal);
    assert.equal(workers.length, 2);
    workers[1].onmessage(done(workers[1].sent[0].id, 3));
    assert.equal((await replaced).length, 3);
  } finally {
    delete globalThis.Worker;
  }
});
